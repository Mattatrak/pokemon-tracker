-- Cartes vendues ou échangées : une ligne par vente ou par échange.
-- Table privée : chaque compte ne voit et ne modifie que ses lignes. Rien n'est ajouté aux profils publics.
-- Deux fonctions : enregistrer un départ (retire les cartes données ET l'écrit dans l'historique, ou rien du tout)
-- et l'annuler (remet les cartes données, retire les cartes reçues).
-- À exécuter une fois dans l'éditeur SQL de Supabase. Peut être relancée sans risque.

begin;

create table if not exists public.card_exits (
    -- L'application choisit l'identifiant : renvoyer la même vente après une coupure ne la compte pas deux fois
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    created_at timestamptz not null default now(),
    done_on date not null default current_date,
    kind text not null check (kind in ('sale', 'trade')),
    -- Vente : prix total. Échange : complément, positif s'il est reçu, négatif s'il est donné.
    cash numeric(10, 2) not null default 0 check (kind = 'trade' or cash >= 0),
    -- Prix payé et valeur par exemplaire, tels qu'au jour du départ. given garde aussi la ligne complète (row).
    given jsonb not null default '[]'::jsonb check (jsonb_typeof(given) = 'array' and pg_column_size(given) < 1000000),
    -- card_id : ligne de la collection une fois la carte ajoutée, null tant qu'elle ne l'est pas
    received jsonb not null default '[]'::jsonb check (jsonb_typeof(received) = 'array' and pg_column_size(received) < 1000000)
);

create index if not exists card_exits_user_date on public.card_exits (user_id, done_on desc);

alter table public.card_exits enable row level security;

revoke all on public.card_exits from anon;
grant select, insert, update, delete on public.card_exits to authenticated;

drop policy if exists "own card exits" on public.card_exits;
create policy "own card exits" on public.card_exits
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

-- p_given : [{ "card_id", "quantity", "value" }]. Tout est annulé si un exemplaire manque.
create or replace function public.record_card_exit(p_id uuid, p_kind text, p_done_on date, p_cash numeric, p_given jsonb, p_received jsonb)
returns public.card_exits
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_exit public.card_exits;
    v_item jsonb;
    v_card public.cards;
    v_quantity integer;
    v_given jsonb := '[]'::jsonb;
begin
    select * into v_exit from public.card_exits where id = p_id and user_id = auth.uid();
    if found then return v_exit; end if;

    if jsonb_typeof(p_given) is distinct from 'array' or jsonb_array_length(p_given) = 0 then
        raise exception 'card_exit_empty';
    end if;

    for v_item in select value from jsonb_array_elements(p_given) loop
        v_quantity := (v_item ->> 'quantity')::integer;
        select * into v_card from public.cards
            where id::text = v_item ->> 'card_id' and user_id = auth.uid()
            for update;
        if not found or v_quantity is null or v_quantity < 1 or coalesce(v_card.quantity, 1) < v_quantity then
            raise exception 'card_exit_quantity';
        end if;

        v_given := v_given || jsonb_build_array(jsonb_build_object(
            'card_id', v_card.id, 'tcgdex_id', v_card.tcgdex_id, 'name', v_card.name, 'series', v_card.series,
            'number', v_card.number, 'image', v_card.image, 'condition', v_card.condition, 'finish', v_card.finish,
            'quantity', v_quantity, 'paid', coalesce(v_card.purchase_price, 0),
            'value', coalesce((v_item ->> 'value')::numeric, 0), 'row', to_jsonb(v_card) - 'user_id'
        ));

        if coalesce(v_card.quantity, 1) = v_quantity then
            delete from public.cards where id = v_card.id;
        else
            update public.cards set quantity = coalesce(quantity, 1) - v_quantity where id = v_card.id;
        end if;
    end loop;

    insert into public.card_exits (id, kind, done_on, cash, given, received)
    values (p_id, p_kind, p_done_on, p_cash, v_given, coalesce(p_received, '[]'::jsonb))
    returning * into v_exit;
    return v_exit;
end;
$$;

-- Renvoie le nombre d'exemplaires reçus qui n'étaient plus dans la collection (revendus ou supprimés depuis).
create or replace function public.undo_card_exit(p_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_exit public.card_exits;
    v_item jsonb;
    v_card public.cards;
    v_quantity integer;
    v_missing integer := 0;
    v_columns text;
begin
    select * into v_exit from public.card_exits where id = p_id and user_id = auth.uid() for update;
    if not found then raise exception 'card_exit_unknown'; end if;

    -- Cartes reçues : retirées, et le prix moyen de la ligne redevient celui des autres exemplaires
    for v_item in select value from jsonb_array_elements(v_exit.received) where value ->> 'card_id' is not null loop
        v_quantity := coalesce((v_item ->> 'quantity')::integer, 1);
        select * into v_card from public.cards c
            where c.user_id = auth.uid() and c.tcgdex_id is not distinct from v_item ->> 'tcgdex_id' and c.name = v_item ->> 'name'
              and (c.id::text = v_item ->> 'card_id'
                   or (c.condition = v_item ->> 'condition' and coalesce(c.finish, 'normal') = coalesce(v_item ->> 'finish', 'normal')))
            order by (c.id::text = v_item ->> 'card_id') desc
            limit 1 for update;
        if not found then
            v_missing := v_missing + v_quantity;
        elsif coalesce(v_card.quantity, 1) <= v_quantity then
            v_missing := v_missing + v_quantity - coalesce(v_card.quantity, 1);
            delete from public.cards where id = v_card.id;
        else
            update public.cards set
                quantity = v_card.quantity - v_quantity,
                purchase_price = greatest(0, round((coalesce(v_card.purchase_price, 0) * v_card.quantity
                    - coalesce((v_item ->> 'paid')::numeric, 0) * v_quantity)::numeric / (v_card.quantity - v_quantity), 4))
            where id = v_card.id;
        end if;
    end loop;

    -- Colonnes de la table, sauf l'identifiant (redonné par la base), le propriétaire et les colonnes calculées
    select string_agg(quote_ident(attname), ', ') into v_columns
        from pg_catalog.pg_attribute
        where attrelid = 'public.cards'::regclass and attnum > 0 and not attisdropped
          and attgenerated = '' and attidentity <> 'a' and attname not in ('id', 'user_id');

    -- Cartes données : remises sur leur ligne si elle existe encore, sinon recréées à l'identique
    for v_item in select value from jsonb_array_elements(v_exit.given) loop
        v_quantity := (v_item ->> 'quantity')::integer;
        select * into v_card from public.cards c
            where c.user_id = auth.uid() and c.tcgdex_id is not distinct from v_item ->> 'tcgdex_id' and c.name = v_item ->> 'name'
              and (c.id::text = v_item ->> 'card_id'
                   or (c.condition = v_item ->> 'condition' and coalesce(c.finish, 'normal') = coalesce(v_item ->> 'finish', 'normal')))
            order by (c.id::text = v_item ->> 'card_id') desc
            limit 1 for update;
        if found then
            update public.cards set
                quantity = coalesce(v_card.quantity, 1) + v_quantity,
                purchase_price = round((coalesce(v_card.purchase_price, 0) * coalesce(v_card.quantity, 1)
                    + coalesce((v_item ->> 'paid')::numeric, 0) * v_quantity)::numeric / (coalesce(v_card.quantity, 1) + v_quantity), 4)
            where id = v_card.id;
        else
            execute format('insert into public.cards (%1$s) select %1$s from jsonb_populate_record(null::public.cards, $1)', v_columns)
                using (v_item -> 'row') || jsonb_build_object('quantity', v_quantity);
        end if;
    end loop;

    delete from public.card_exits where id = p_id;
    return v_missing;
end;
$$;

revoke all on function public.record_card_exit(uuid, text, date, numeric, jsonb, jsonb) from public, anon;
revoke all on function public.undo_card_exit(uuid) from public, anon;
grant execute on function public.record_card_exit(uuid, text, date, numeric, jsonb, jsonb) to authenticated;
grant execute on function public.undo_card_exit(uuid) to authenticated;

commit;

-- Rend la table et les fonctions visibles tout de suite pour l'application
notify pgrst, 'reload schema';

-- Contrôle : doit renvoyer true.
select relrowsecurity as protection_active from pg_class where oid = 'public.card_exits'::regclass;
