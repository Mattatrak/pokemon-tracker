-- Audit 2026-12-23 (C5) : chaque ajout de carte enregistrait le prix du jour sans date. Ces points n'etaient
-- jamais lus (tendances, courbes) ni purges.
-- 1. Un point recu sans date (ancienne version de l'app encore ouverte) prend l'heure actuelle.
-- 2. Les points recents retrouvent leur date : ils ont ete enregistres avec la moyenne 1 jour (id suivant,
--    datee de la veille) et la moyenne 7 jours (id d'apres, 6 jours plus tot).
-- 3. Les autres ont perdu ces voisins, deja purges : ils ont plus de 34 jours et auraient du l'etre aussi.
-- A executer une fois dans l'editeur SQL de Supabase. La suppression de l'etape 3 est definitive.

begin;

create or replace function public.card_price_history_set_date()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.recorded_at is null then
        new.recorded_at := now() at time zone 'utc';
    end if;
    return new;
end;
$$;

drop trigger if exists card_price_history_set_date on public.card_price_history;
create trigger card_price_history_set_date
    before insert on public.card_price_history
    for each row execute function public.card_price_history_set_date();

update public.card_price_history as p
set recorded_at = hier.recorded_at + interval '1 day'
from public.card_price_history as hier
join public.card_price_history as semaine
    on semaine.id = hier.id + 1 and semaine.tcgdex_id = hier.tcgdex_id
where p.recorded_at is null
  and hier.id = p.id + 1
  and hier.tcgdex_id = p.tcgdex_id
  and hier.recorded_at - semaine.recorded_at between interval '5 days 23 hours' and interval '6 days 1 hour';

delete from public.card_price_history where recorded_at is null;

commit;

-- Controle : doit renvoyer 0.
select count(*) as points_sans_date from public.card_price_history where recorded_at is null;
