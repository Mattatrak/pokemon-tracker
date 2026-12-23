-- Historique des boosters : une ligne par ouverture enregistrée depuis le mode « J'ouvre un booster ».
-- Table privée : chaque compte ne voit et ne modifie que ses lignes. Rien n'est ajouté aux profils publics.
-- À exécuter une fois dans l'éditeur SQL de Supabase. Peut être relancée sans risque.

begin;

create table if not exists public.booster_openings (
    -- L'application choisit l'identifiant : renvoyer la même ouverture après une coupure ne crée pas de doublon
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    opened_at timestamptz not null default now(),
    set_id text not null check (char_length(set_id) between 1 and 40),
    set_name text not null default '' check (char_length(set_name) <= 120),
    boosters integer not null default 1 check (boosters between 1 and 999),
    -- Provenance : les ouvertures d'un même produit (ETB, coffret…) partagent product_id
    source text not null default 'single' check (source in ('single', 'etb', 'coffret', 'upc', 'display', 'autre')),
    product_id uuid,
    product_name text check (char_length(product_name) <= 80),
    product_price numeric(10, 2) check (product_price >= 0),
    product_boosters integer check (product_boosters between 1 and 999),
    -- Valeur et cartes telles qu'au jour de l'ouverture : elles ne suivent pas les prix
    value numeric(10, 2) not null default 0 check (value >= 0),
    fresh_count integer not null default 0 check (fresh_count >= 0),
    cards jsonb not null default '[]'::jsonb check (jsonb_typeof(cards) = 'array' and pg_column_size(cards) < 1000000)
);

create index if not exists booster_openings_user_date on public.booster_openings (user_id, opened_at desc);

alter table public.booster_openings enable row level security;

revoke all on public.booster_openings from anon;
grant select, insert, update, delete on public.booster_openings to authenticated;

drop policy if exists "own booster openings" on public.booster_openings;
create policy "own booster openings" on public.booster_openings
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

commit;

-- Rend la table visible tout de suite pour l'application
notify pgrst, 'reload schema';

-- Contrôle : doit renvoyer true.
select relrowsecurity as protection_active from pg_class where oid = 'public.booster_openings'::regclass;
