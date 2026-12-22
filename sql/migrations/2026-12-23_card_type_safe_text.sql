-- Audit sécurité 2026-12-23 : cards.type était absent de cards_safe_text_fields (2026-12-10) alors qu'il sert
-- à construire l'icône affichée sur le profil public d'un autre utilisateur.
-- Même choix permissif : seuls les caractères d'injection (< > " `) sont refusés. NOT VALID : ne s'applique
-- qu'aux nouvelles écritures, la migration ne peut pas échouer sur des données existantes.

alter table public.cards drop constraint if exists cards_safe_type;
alter table public.cards
  add constraint cards_safe_type
  check (coalesce(type, '') !~ '[<>"`]' and char_length(coalesce(type, '')) <= 80) not valid;

-- Contrôle des lignes existantes (lecture seule) : doit renvoyer 0 ligne.
--   select id, user_id, type from public.cards
--    where coalesce(type,'') ~ '[<>"`]' or char_length(coalesce(type,'')) > 80;
-- Puis, après nettoyage éventuel :
--   alter table public.cards validate constraint cards_safe_type;
