-- Tirage du soir : une ligne par soir, avec les cartes tirées et la préférée. Le tournoi se déduit de cet historique.
-- Table privée : chaque compte ne voit et n'ajoute que ses lignes. Rien n'est ajouté aux profils publics.
-- À exécuter une fois dans l'éditeur SQL de Supabase. Peut être relancée sans risque.

begin;

create table if not exists public.evening_draws (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    created_at timestamptz not null default now(),
    -- Soir concerné sur l'appareil (jusqu'à 4 h du matin, c'est encore la veille)
    drawn_on date not null,
    tournament integer not null check (tournament between 1 and 100000),
    round integer not null check (round between 1 and 100),
    -- Identifiants TCGdex des cartes tirées
    cards text[] not null check (cardinality(cards) between 2 and 5 and array_to_string(cards, ' ') !~ '[<>"`]'),
    winner text not null check (winner = any (cards)),
    -- Gardés pour les championnes qui ont quitté la collection
    winner_name text not null check (char_length(winner_name) between 1 and 200 and winner_name !~ '[<>]'),
    winner_image text check (char_length(winner_image) <= 500 and winner_image ~ '^https://' and winner_image !~ '[<>"`]'),
    champion boolean not null default false
);

-- Un seul tirage par soir, même avec deux appareils
create unique index if not exists evening_draws_day on public.evening_draws (user_id, drawn_on);

alter table public.evening_draws enable row level security;

revoke all on public.evening_draws from anon, authenticated;
grant select, insert on public.evening_draws to authenticated;

drop policy if exists "own evening draws" on public.evening_draws;
create policy "own evening draws" on public.evening_draws
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

commit;

-- Rend la table visible tout de suite pour l'application
notify pgrst, 'reload schema';

-- Contrôle : doit renvoyer true.
select relrowsecurity as protection_active from pg_class where oid = 'public.evening_draws'::regclass;
