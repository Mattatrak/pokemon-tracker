-- Objectifs de collection : un Pokémon, un illustrateur ou une extension, avec celui affiché sur l'Accueil.
-- Table privée : chaque compte ne voit et ne modifie que ses lignes. Rien n'est ajouté aux profils publics.
-- À exécuter une fois dans l'éditeur SQL de Supabase. Peut être relancée sans risque.

begin;

create table if not exists public.collection_goals (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    created_at timestamptz not null default now(),
    kind text not null check (kind in ('pokemon', 'illustrator', 'set')),
    -- Numéro national du Pokémon, nom de l'illustrateur ou identifiant TCGdex de l'extension
    target text not null check (char_length(target) between 1 and 100 and target !~ '[<>"`]'),
    name text not null check (char_length(name) between 1 and 100 and name !~ '[<>"`]'),
    -- Identifiant TCGdex de la première série comptée, null pour toutes
    from_series text check (char_length(from_series) <= 50 and from_series !~ '[<>"`]'),
    deadline date,
    pinned boolean not null default false
);

create unique index if not exists collection_goals_target on public.collection_goals (user_id, kind, target);
-- Un seul objectif sur l'Accueil
create unique index if not exists collection_goals_pinned on public.collection_goals (user_id) where pinned;

alter table public.collection_goals enable row level security;

revoke all on public.collection_goals from anon;
grant select, insert, update, delete on public.collection_goals to authenticated;

drop policy if exists "own collection goals" on public.collection_goals;
create policy "own collection goals" on public.collection_goals
    for all to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

commit;

-- Rend la table visible tout de suite pour l'application
notify pgrst, 'reload schema';

-- Contrôle : doit renvoyer true.
select relrowsecurity as protection_active from pg_class where oid = 'public.collection_goals'::regclass;
