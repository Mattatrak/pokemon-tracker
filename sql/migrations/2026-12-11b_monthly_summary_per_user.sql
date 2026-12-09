-- Historique mensuel : une ligne par mois ET par compte. L'ancienne contrainte d'unicité sur le seul mois datait
-- d'avant le multi-utilisateur : dès qu'un compte avait sa ligne, les autres ne pouvaient plus créer la leur.

begin;

alter table public.monthly_summary drop constraint if exists monthly_summary_month_key;

alter table public.monthly_summary drop constraint if exists monthly_summary_user_month_key;
alter table public.monthly_summary
    add constraint monthly_summary_user_month_key unique (user_id, month);

commit;
