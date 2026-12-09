-- Type du Pokémon (ex. "Électrique", "Feu, Vol") sur les cartes de la wishlist, pour teinter la fiche
-- détail (halo, liseré, scan d'ouverture) comme celle de la collection (modules/wishlist-detail.js).
-- Même format que cards.type. Nullable : null = type inconnu, la fiche retombe sur l'or de l'appli.
-- RLS : aucune policy à toucher, la colonne suit celles de la table (chacun ne lit/écrit que ses lignes).

alter table public.wishlist
    add column if not exists type text;

-- Rattrapage des lignes existantes : le type est une propriété de la carte, pas de l'utilisateur, donc
-- on le reprend de n'importe quelle ligne de cards qui a le même tcgdex_id. Les cartes absentes de toute
-- collection restent à null et se complètent toutes seules à la première ouverture de leur fiche.
update public.wishlist w
set type = (
    select c.type
    from public.cards c
    where c.tcgdex_id = w.tcgdex_id
      and c.type is not null
      and c.type <> 'N/A'
    limit 1
)
where w.type is null
  and w.tcgdex_id is not null;
