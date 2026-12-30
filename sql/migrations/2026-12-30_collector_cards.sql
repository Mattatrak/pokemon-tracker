-- Page Collectionneurs : le nombre de cartes et les trois plus belles images de chaque personne, pour sa carte dans la
-- liste. Seulement les profils publics qui partagent leur collection : rien de plus que ce que get_cards_public montre.
-- À exécuter une fois dans l'éditeur SQL de Supabase. Peut être relancée sans risque.
-- Sans elle, la page marche : pas de nombre de cartes, et l'éventail montre les dernières cartes ajoutées.

create or replace function public.get_collector_cards(p_target_ids uuid[])
returns table (
    user_id uuid,
    card_count integer,
    best_images text[]
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
    if auth.uid() is null then
        return;
    end if;

    -- Même limite que get_collector_trade_signals
    if array_length(p_target_ids, 1) > 50 then
        raise exception 'trop de cibles (max 50)';
    end if;

    return query
    select
        p.id,
        coalesce((select sum(c.quantity) from public.cards c where c.user_id = p.id), 0)::integer,
        array(
            select c.image
            from public.cards c
            where c.user_id = p.id
              and c.image is not null and c.image <> ''
            group by c.image
            order by max(coalesce(c.manual_value, c.market_value, 0)) desc, c.image
            limit 3
        )
    from public.profiles p
    where p.id = any(p_target_ids)
      and p.is_public = true
      and p.collection_visible = true;
end;
$$;

revoke all on function public.get_collector_cards(uuid[]) from public, anon;
grant execute on function public.get_collector_cards(uuid[]) to authenticated;

-- Pour revenir en arrière : drop function public.get_collector_cards(uuid[]);
