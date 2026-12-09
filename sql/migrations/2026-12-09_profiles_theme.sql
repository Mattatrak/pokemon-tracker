-- Thème de couleurs choisi par l'utilisateur (modules/theme.js, css/theme-palettes.css).
-- Colonne nullable : null = palette or par défaut. Pas de contrainte sur les valeurs, la liste des
-- thèmes vit côté client (THEMES dans modules/theme.js) et une valeur inconnue y est ignorée.
-- RLS : aucune policy à toucher, la mise à jour de sa propre ligne profiles est déjà autorisée
-- (même chemin que pseudo/avatar_url). La colonne n'est pas exposée par les vues publiques.

alter table public.profiles
    add column if not exists theme text;
