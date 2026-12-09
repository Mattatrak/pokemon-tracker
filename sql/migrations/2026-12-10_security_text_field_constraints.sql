-- Audit sécurité 2026-12 (lot 1, constat C1) : défense en profondeur côté base.
--
-- Contexte : plusieurs colonnes texte libres sont affichées dans le profil public d'un AUTRE
-- utilisateur (number, condition, finish, rarity, cardmarket_id, couleur de liste). Le client les
-- échappe/valide désormais à l'affichage, mais n'importe quel utilisateur peut écrire directement
-- dans sa propre ligne via l'API : la base doit donc refuser les valeurs manifestement hostiles.
--
-- Choix délibérément PERMISSIFS (leçon de 2026-09-04b : une contrainte trop stricte avait bloqué
-- l'ajout de toute carte sans image) :
--   - NULL et '' toujours autorisés ;
--   - on n'interdit que les caractères nécessaires à une injection HTML/attribut (< > " `), pas de
--     liste blanche de valeurs réelles (les cartes ont des numéros comme TG01/TG30, SWSH001...) ;
--   - pas de contrainte sur name/series (apostrophes légitimes : Farfetch'd, etc.).
--
-- NOT VALID : la contrainte s'applique aux NOUVELLES écritures sans scanner les lignes existantes,
-- donc cette migration ne peut pas échouer à cause de données déjà en base. Étape 2 ci-dessous :
-- repérer d'éventuelles lignes hors format, puis VALIDATE.
--
-- Idempotente (drop constraint if exists avant chaque add).

-- ---------- 1. Contraintes ----------

alter table public.cards drop constraint if exists cards_safe_text_fields;
alter table public.cards
  add constraint cards_safe_text_fields
  check (
    coalesce(number, '')    !~ '[<>"`]' and char_length(coalesce(number, ''))    <= 30
    and coalesce(condition, '') !~ '[<>"`]' and char_length(coalesce(condition, '')) <= 20
    and coalesce(finish, '')    !~ '[<>"`]' and char_length(coalesce(finish, ''))    <= 40
    and coalesce(rarity, '')    !~ '[<>"`]' and char_length(coalesce(rarity, ''))    <= 60
  ) not valid;

alter table public.cards drop constraint if exists cards_cardmarket_id_format;
alter table public.cards
  add constraint cards_cardmarket_id_format
  check (cardmarket_id is null or cardmarket_id::text ~ '^[0-9]{0,12}$') not valid;

alter table public.wishlist drop constraint if exists wishlist_cardmarket_id_format;
alter table public.wishlist
  add constraint wishlist_cardmarket_id_format
  check (cardmarket_id is null or cardmarket_id::text ~ '^[0-9]{0,12}$') not valid;

alter table public.wishlists drop constraint if exists wishlists_color_format;
alter table public.wishlists
  add constraint wishlists_color_format
  check (color is null or color = '' or color ~ '^#[0-9A-Fa-f]{6}$') not valid;

-- ---------- 2. Contrôle des lignes existantes (à lancer, lecture seule) ----------
-- Chaque requête doit renvoyer 0 ligne. Sinon : corriger ces lignes (update ... set col = null ou valeur
-- propre) AVANT l'étape 3.
--
--   select id, number, condition, finish, rarity from public.cards
--    where coalesce(number,'') ~ '[<>"`]' or char_length(coalesce(number,'')) > 30
--       or coalesce(condition,'') ~ '[<>"`]' or char_length(coalesce(condition,'')) > 20
--       or coalesce(finish,'') ~ '[<>"`]' or char_length(coalesce(finish,'')) > 40
--       or coalesce(rarity,'') ~ '[<>"`]' or char_length(coalesce(rarity,'')) > 60;
--   select id, cardmarket_id from public.cards    where cardmarket_id is not null and cardmarket_id::text !~ '^[0-9]{0,12}$';
--   select id, cardmarket_id from public.wishlist where cardmarket_id is not null and cardmarket_id::text !~ '^[0-9]{0,12}$';
--   select id, color from public.wishlists        where color is not null and color <> '' and color !~ '^#[0-9A-Fa-f]{6}$';

-- ---------- 3. Validation (après nettoyage éventuel) ----------
-- alter table public.cards     validate constraint cards_safe_text_fields;
-- alter table public.cards     validate constraint cards_cardmarket_id_format;
-- alter table public.wishlist  validate constraint wishlist_cardmarket_id_format;
-- alter table public.wishlists validate constraint wishlists_color_format;
