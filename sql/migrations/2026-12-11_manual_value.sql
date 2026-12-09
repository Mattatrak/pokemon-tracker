-- Prix manuel "ma valeur" : quand il est renseigné, il remplace le prix TCGdex dans les totaux, y compris
-- sur le profil public. market_value continue d'être rafraîchi sans toucher à manual_value.

begin;

alter table public.cards add column if not exists manual_value numeric;

alter table public.cards drop constraint if exists cards_manual_value_range;
alter table public.cards add constraint cards_manual_value_range
    check (manual_value > 0 and manual_value < 100000);

-- Même signature qu'avant (sql/migrations/2026-08-09_public_surfaces_cardmarket_id.sql) : les droits
-- d'exécution sont conservés.
create or replace function public.get_cards_public(p_user_id uuid)
returns table (
    user_id uuid,
    id bigint,
    tcgdex_id text,
    name text,
    number text,
    series text,
    series_logo text,
    series_symbol text,
    image text,
    rarity text,
    type text,
    illustrator text,
    condition text,
    finish text,
    quantity integer,
    market_value numeric,
    cardmarket_id text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
    select
        c.user_id,
        c.id,
        c.tcgdex_id,
        c.name,
        c.number,
        c.series,
        c.series_logo,
        c.series_symbol,
        c.image,
        c.rarity,
        c.type,
        c.illustrator,
        c.condition,
        c.finish,
        c.quantity,
        coalesce(c.manual_value, c.market_value),
        c.cardmarket_id
    from public.cards c
    join public.profiles p on p.id = c.user_id
    where c.user_id = p_user_id
      and p.is_public = true
      and p.collection_visible = true;
$$;

commit;
