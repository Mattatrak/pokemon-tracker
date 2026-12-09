-- Audit 2026-12, lot 4 : fermer les droits trop ouverts sur les donnees partagees.
-- Avant : la cle anon (publique) suffisait pour lire, modifier et effacer tout card_price_history, et
-- pour envoyer ou ecraser n'importe quel fichier du bucket card-images.
-- Apres : historique en lecture et ajout seulement pour les connectes (les purges passent par la
-- service_role) ; envoi d'images pour les connectes ; remplacement d'un fichier existant reserve aux
-- admins ; taille et types limites. La lecture publique des images est inchangee.

begin;

drop policy if exists "Allow all access card_price_history" on public.card_price_history;

alter table public.card_price_history drop constraint if exists card_price_history_value_range;
alter table public.card_price_history
    add constraint card_price_history_value_range
    check (market_value > 0 and market_value < 100000) not valid;

drop policy if exists "Allow public uploads to card-images" on storage.objects;
drop policy if exists "Allow public update of card-images" on storage.objects;
drop policy if exists "card-images insert authenticated" on storage.objects;
drop policy if exists "card-images update admin" on storage.objects;

create policy "card-images insert authenticated" on storage.objects
    for insert to authenticated
    with check (bucket_id = 'card-images');

create policy "card-images update admin" on storage.objects
    for update to authenticated
    using (bucket_id = 'card-images' and public.is_admin())
    with check (bucket_id = 'card-images' and public.is_admin());

update storage.buckets
   set file_size_limit = 2097152,
       allowed_mime_types = array['image/jpeg', 'image/webp', 'image/png']
 where id = 'card-images';

commit;
