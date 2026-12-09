# PokéTracker

Application web de suivi d'une collection de cartes Pokémon, installable sur mobile et ordinateur (PWA).
Chaque utilisateur a son compte ; les données sont enregistrées dans Supabase.

## Fonctionnalités

- **Collection** : ajout depuis le catalogue [TCGdex](https://tcgdex.dev) (nom, illustrateur, série ou numéro),
  état, finition, quantité et prix payé ; vues grille, tableau, classeur et récap.
- **Souhaits** : plusieurs listes, fiche détaillée par carte.
- **Progression** : cartes possédées et manquantes par série, coût estimé pour terminer un set.
- **Statistiques** : valeur de la collection (prix Cardmarket fournis par TCGdex) et évolution.
- **Collectionneurs** : profils publics, doublons échangeables et correspondances entre comptes.
- **Import / export** : CSV et sauvegarde complète JSON.
- **Thèmes de couleurs** au choix dans le profil.

## Technique

JavaScript sans framework, [Vite](https://vite.dev) pour le build, Supabase (authentification, base,
stockage, Edge Functions), tests avec Vitest, hébergement sur GitHub Pages.

## Développement local

Prérequis : Node.js 22 (la version utilisée par la CI).

```bash
npm install
npm run dev        # serveur de développement
npm test           # tests
npm run icons      # régénère la police d'icônes réduite (après l'ajout d'une icône)
npm run build      # build de production dans dist/
npm run preview    # sert dist/ pour vérifier le build
```

L'application se connecte au projet Supabase défini en tête de `tracker.js` (URL et clé `anon`, publique par
nature : l'accès aux données est protégé par les règles RLS de la base).

Pour brancher un autre projet Supabase, noter que `sql/migrations/` ne contient que les évolutions : le
schéma initial des tables n'est pas dans le dépôt.

## Organisation

| Dossier | Contenu |
|---|---|
| `index.html`, `login.html` | Les deux pages de l'application |
| `tracker.js`, `modules/` | Logique de l'application |
| `styles.css`, `css/`, `components/` | Styles et thèmes |
| `data/changelog.js` | Version et nouveautés affichées à l'utilisateur |
| `public/` | Fichiers copiés tels quels (images, manifeste, service worker) |
| `supabase/functions/` | Fonctions serveur : rafraîchissement des prix, purge de l'historique |
| `sql/migrations/` | Migrations SQL, à appliquer à la main dans Supabase |
| `.github/workflows/` | Tests, déploiement et sauvegardes |

## Documentation

- [RELEASE.md](RELEASE.md) : mise en ligne, retour arrière, fonctions serveur.
- [BACKUP.md](BACKUP.md) : sauvegardes chiffrées et restauration.
