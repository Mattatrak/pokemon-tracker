// Changelog produit - Pokémon Tracker
// Source de vérité unique pour la version affichée à l'utilisateur (page #/changelog, popup "Nouveautés").
// Distinct des jetons techniques DEPLOY_VERSION (sw.js) et ?v=... (index.html), qui servent uniquement au
// cache-busting déploiement et n'ont pas vocation à être vus par l'utilisateur - cf workflow de release
// documenté dans sw.js. Bumper APP_VERSION et ajouter une entrée ici à chaque version publiée.
//
// Types autorisés pour changes[].type : 'new' | 'improved' | 'fixed' | 'fix' | 'security' | 'removed'.
// CHANGELOG est trié du plus récent au plus ancien : toujours insérer les nouvelles versions en tête.

const APP_VERSION = '1.19.0';

const CHANGELOG = [
    {
        version: '1.19.0',
        date: '2026-12-30 21:43',
        title: 'Ta collection en chiffres',
        changes: [
            { type: 'new', text: 'La page Statistiques est refaite en trois onglets : Collection, Valeur et Mois par mois.' },
            { type: 'new', text: 'Chaque rareté est représentée par ta plus belle carte, avec le nombre que tu en as.' },
            { type: 'new', text: 'Touche un mois pour voir combien de cartes tu as ajoutées, ce que tu as dépensé et tes plus belles cartes de ce mois-là.' },
            { type: 'improved', text: 'Tes records, les hausses et les baisses montrent l\'image des cartes. Toucher une carte ouvre sa fiche, toucher une série l\'ouvre dans Progression.' },
            { type: 'improved', text: 'Les graphiques en lignes fines suivent la couleur de ton thème.' },
            { type: 'removed', text: 'Le nombre de sets complets et de souhaits ne sont plus répétés ici : ils restent dans Progression et Souhaits.' }
        ]
    },
    {
        version: '1.18.0',
        date: '2026-12-30 21:24',
        title: 'Collectionneurs, les échanges d\'un coup d\'œil',
        changes: [
            { type: 'new', text: 'Chaque collectionneur a sa carte, avec ses plus belles cartes en éventail. Ceux avec qui tu peux échanger sont en premier, avec le nombre de cartes pour toi et pour eux.' },
            { type: 'improved', text: 'Un profil s\'ouvre directement sur sa collection, avec trois onglets : Collection, Souhaits et Échange. Toucher la ligne d\'échange dans la liste ouvre le bon onglet.' },
            { type: 'improved', text: 'Dans un profil, les filtres par série et par rareté sont repliés derrière un bouton, et un lien ramène à la liste.' },
            { type: 'fixed', text: 'Chercher quelqu\'un avec « @ » devant son identifiant le trouve bien.' }
        ]
    },
    {
        version: '1.17.0',
        date: '2026-12-30 21:06',
        title: 'Mon profil, à tes couleurs',
        changes: [
            { type: 'new', text: 'Mon profil s\'ouvre sur ta carte de collectionneur : ton avatar, ton pseudo, tes chiffres et tes plus belles cartes.' },
            { type: 'improved', text: 'Les thèmes se choisissent sur des miniatures du site, avec ce que veut dire leur nom. La fenêtre et le site changent de couleur dès que tu en touches une.' },
            { type: 'improved', text: 'Les réglages du pseudo, de l\'avatar et du profil public sont repliés en bas. Les options de partage n\'apparaissent que si ton profil est visible.' },
            { type: 'new', text: 'Un bouton copie le lien de ton profil public.' }
        ]
    },
    {
        version: '1.16.0',
        date: '2026-12-30 20:36',
        title: 'Ma Collection, comme un vrai classeur',
        changes: [
            { type: 'new', text: 'Le Classeur ressemble à un vrai : couverture à la couleur de ton thème, anneaux en métal, pages perforées et pochettes en plastique, avec tes cartes seules à l\'intérieur.' },
            { type: 'new', text: 'Sur téléphone, la page du classeur suit ton doigt quand tu la tournes. Sur ordinateur, elle pivote autour des anneaux.' },
            { type: 'new', text: 'Une croix vide d\'un coup chaque champ de recherche.' },
            { type: 'improved', text: 'Sur téléphone, la recherche de Ma Collection est toujours visible, et le clavier se range quand tu touches ailleurs.' },
            { type: 'improved', text: 'Le Récap commence par tes plus belles cartes, avec de grands titres et des lignes fines. Le Tableau est plus léger, lui aussi.' },
            { type: 'fixed', text: 'Sur téléphone, une carte touchée ne reste plus agrandie.' },
            { type: 'fixed', text: 'Sur une fenêtre étroite, le classeur et ses flèches tiennent dans la page.' }
        ]
    },
    {
        version: '1.15.0',
        date: '2026-12-30 18:40',
        title: 'Accueil, plus net',
        changes: [
            { type: 'improved', text: 'La valeur de ta collection s\'affiche en grand dans un bandeau plus court, avec tes cartes, tes séries, tes dépenses et tes souhaits sur une seule ligne. Touche un chiffre pour ouvrir sa page.' },
            { type: 'improved', text: 'Les blocs ont un fond uni, un contour fin et des titres plus grands, dans les couleurs du thème que tu as choisi.' },
            { type: 'improved', text: 'Sur téléphone, « Chercher » et « J\'ouvre un booster » tiennent sur une ligne : tes cartes arrivent plus vite à l\'écran.' },
            { type: 'improved', text: 'Sur ordinateur, le tirage du soir se place à côté de ton objectif, et tu vois cinq hausses de prix au lieu de trois.' }
        ]
    },
    {
        version: '1.14.0',
        date: '2026-12-30 17:30',
        title: 'Progression, plus nette',
        changes: [
            { type: 'new', text: 'Les sets que tu n\'as pas commencés sont sur la page Progression, repliés sous chaque série. Ouvre-en un pour voir ses cartes et mettre celles qui te plaisent en souhait.' },
            { type: 'new', text: 'Sur téléphone, glisse vers la droite dans un set pour revenir à tous tes sets.' },
            { type: 'improved', text: 'Sur téléphone, la page Progression s\'ouvre directement sur tes sets, avec tes plus belles cartes en éventail. La vitrine de cartes se retrouve à l\'intérieur de chaque set.' },
            { type: 'improved', text: 'Des contours fins autour des séries et des sets, une ligne d\'avancement plus nette et des boutons arrondis, comme sur la page Souhaits.' },
            { type: 'fixed', text: 'Sur téléphone, le bouton « Filtrer » d\'un set ne se déplace plus pendant le chargement des cartes.' }
        ]
    },
    {
        version: '1.13.0',
        date: '2026-12-30 15:30',
        title: 'Souhaits, en plus sobre',
        changes: [
            { type: 'improved', text: 'La page Souhaits quitte son mur en bois pour un fond uni et des lignes fines. Le nom de la liste et son total s\'affichent en grand, juste au-dessus des cartes.' },
            { type: 'improved', text: 'Dans « Mon achat », tes cartes choisies se montrent en éventail au-dessus du total.' }
        ]
    },
    {
        version: '1.12.0',
        date: '2026-12-30 14:00',
        title: 'La nouvelle page Progression',
        changes: [
            { type: 'new', text: 'Une vitrine ouvre la page : tes plus belles cartes du set que tu suis, sous les projecteurs, et celles qui te manquent dans l\'ombre.' },
            { type: 'improved', text: 'Chaque série a son bloc, et tes sets y sont dans des tuiles qui s\'éclairent à mesure que tu les complètes.' },
            { type: 'improved', text: 'Sur chaque carte manquante, une étoile pour la mettre en souhait et un « + » pour l\'ajouter. Toucher la carte ouvre sa fiche, avec le prix.' },
            { type: 'improved', text: 'Les cartes secrètes ont leur propre partie, et quand tu descends, le nom du set et le choix entre toutes, manquantes et possédées restent en haut.' }
        ]
    },
    {
        version: '1.11.0',
        date: '2026-12-30 01:30',
        title: 'La nouvelle page Souhaits',
        changes: [
            { type: 'new', text: '« Mon achat » : touche le « + » des cartes que tu veux acheter, la page fait le total et t\'ouvre chacune sur Cardmarket.' },
            { type: 'improved', text: 'Tes souhaits s\'affichent en grand dès l\'ouverture, sur un mur en bois éclairé. Tes listes sont en onglets et chaque prix ouvre Cardmarket.' },
            { type: 'improved', text: 'Les cartes déjà obtenues sont rangées en bas de la page, à part de celles que tu cherches encore.' }
        ]
    },
    {
        version: '1.10.1',
        date: '2026-12-30 00:45',
        title: 'Un menu « Plus » plus clair',
        changes: [
            { type: 'improved', text: 'Sur téléphone, « Plus » s\'ouvre depuis le bas, avec de grandes tuiles pour Progression, Statistiques et Collectionneurs. Glisse vers le bas pour le fermer.' }
        ]
    },
    {
        version: '1.10.0',
        date: '2026-12-30 00:30',
        title: 'La page Chercher',
        changes: [
            { type: 'new', text: 'La page Ajouter devient Chercher : touche une carte pour ouvrir sa fiche, avec son prix, sa courbe et le bouton Cardmarket.' },
            { type: 'new', text: 'Une étoile sur chaque carte la met dans tes souhaits, ou l\'en retire. Si tu as plusieurs listes, elle reprend la dernière choisie.' },
            { type: 'improved', text: 'Les prix sont plus gros dans les résultats, et un toucher ouvre la carte sur Cardmarket.' },
            { type: 'removed', text: 'Le « + » et les cartes posées en bas de l\'écran. Pour ajouter une carte, ouvre sa fiche, puis « Je l\'ai ». Pour un lot, utilise « J\'ouvre un booster ».' }
        ]
    },
    {
        version: '1.9.1',
        date: '2026-12-29 23:50',
        title: 'Plus de place quand tu écris',
        changes: [
            { type: 'improved', text: 'Sur téléphone, la barre du bas s\'efface tant que le clavier est ouvert.' },
            { type: 'improved', text: 'Sur la page Ajouter, faire défiler les cartes range le clavier.' }
        ]
    },
    {
        version: '1.9.0',
        date: '2026-12-29 23:30',
        title: 'La page Ajouter repensée',
        changes: [
            { type: 'new', text: 'Le « + » sur une carte l\'ajoute d\'un seul geste. Choisis en haut si tes cartes viennent d\'un booster ou d\'un achat.' },
            { type: 'new', text: 'Tes cartes ajoutées se posent en bas de l\'écran, avec leur total. Une erreur ? Enlève la dernière.' },
            { type: 'new', text: 'Tape le numéro écrit sur la carte, comme 25/165. Si plusieurs extensions ont le même total, touche le logo de la tienne.' },
            { type: 'improved', text: 'À l\'arrivée, tu retrouves tes dernières recherches, les dernières extensions et les cartes de tes souhaits.' },
            { type: 'improved', text: 'Les résultats s\'affichent plus vite, et toucher une carte ouvre la même fenêtre d\'ajout que partout ailleurs.' },
            { type: 'fixed', text: 'Sur un profil public, le filtre par série et le tri de la collection sont de retour.' }
        ]
    },
    {
        version: '1.8.3',
        date: '2026-12-29 23:00',
        title: 'La nouvelle fiche chez les autres collectionneurs',
        changes: [
            { type: 'improved', text: 'Sur un profil public, les cartes et les souhaits s\'ouvrent dans la nouvelle fiche, avec la courbe de prix. Glisse pour passer d\'une carte à l\'autre.' },
            { type: 'new', text: 'Tu peux ajouter à tes souhaits une carte repérée dans ceux d\'un autre collectionneur.' }
        ]
    },
    {
        version: '1.8.2',
        date: '2026-12-29 22:30',
        title: 'Les souhaits passent à la nouvelle fiche',
        changes: [
            { type: 'improved', text: 'La fiche d\'un souhait a le même style que celles de ta collection, avec tes souhaits qui défilent en bas.' },
            { type: 'improved', text: 'Quand tu as trouvé une carte souhaitée, tu choisis aussi sa finition, son état et le nombre d\'exemplaires.' },
            { type: 'fixed', text: 'Le logo de la série est de retour sur la carte.' }
        ]
    },
    {
        version: '1.8.1',
        date: '2026-12-29 22:00',
        title: 'Un ajout plus vivant',
        changes: [
            { type: 'improved', text: 'Quand tu ajoutes une carte manquante, elle s\'allume et réagit à tes choix : reflets selon la finition, exemplaires empilés.' },
            { type: 'new', text: 'La fenêtre d\'ajout indique la place de la carte dans ton set : « Ta 32e carte sur 207 ».' },
            { type: 'improved', text: 'Sur téléphone, fermer une fenêtre en la tirant vers le bas est plus fluide : elle suit ton élan, et un petit geste rapide suffit. Tu peux tirer depuis n\'importe où, dans toutes les fenêtres.' },
            { type: 'fixed', text: 'Sur iPhone, la date d\'acquisition ne déborde plus de l\'écran.' }
        ]
    },
    {
        version: '1.8.0',
        date: '2026-12-29 12:30',
        title: 'Nouvelle fiche de carte',
        changes: [
            { type: 'new', text: 'La fiche d\'une carte change : la carte au centre, ses infos reliées à son bord.' },
            { type: 'new', text: 'En bas de la fiche, ta collection défile : touche une carte pour l\'ouvrir. Tu peux aussi afficher tout le set, avec celles qui te manquent en gris.' },
            { type: 'new', text: 'Une carte manquante a sa fiche : son prix, et de quoi l\'ajouter à ta collection ou à tes souhaits.' },
            { type: 'improved', text: 'Modifier ou ajouter une carte suit le même style : la carte reste en place, les choix se font en un toucher.' },
            { type: 'improved', text: 'Le prix que tu as payé est tracé sur la courbe.' },
            { type: 'improved', text: 'Sur téléphone, glisse le doigt n\'importe où sur la fiche : de côté pour changer de carte, vers le bas pour fermer.' }
        ]
    },
    {
        version: '1.7.0',
        date: '2026-12-29 12:00',
        title: 'Il y a un an',
        changes: [
            { type: 'new', text: 'L\'Accueil te rappelle les cartes ajoutées ou les boosters ouverts il y a six mois, un an ou plus, jour pour jour. Les autres jours, rien ne change.' }
        ]
    },
    {
        version: '1.6.0',
        date: '2026-12-28 23:55',
        title: 'Nouvelle page de connexion',
        changes: [
            { type: 'new', text: 'Tes cartes défilent derrière la page de connexion.' },
            { type: 'new', text: 'L\'appareil te reconnaît : il ne demande plus que ton mot de passe.' },
            { type: 'new', text: 'Un bouton « Afficher » permet de vérifier le mot de passe tapé.' }
        ]
    },
    {
        version: '1.5.2',
        date: '2026-12-28 23:30',
        title: 'Petites corrections d\'affichage',
        changes: [
            { type: 'fixed', text: 'Souhaits : sur téléphone, le prix ne recouvre plus le badge « Obtenue », remplacé par une coche.' },
            { type: 'fixed', text: 'Statistiques : le graphique mensuel montre aussi les mois sans ajout.' },
            { type: 'improved', text: 'Statistiques : « Par type » compte toutes tes cartes, avec une ligne pour celles qui n\'ont pas de type.' },
            { type: 'improved', text: 'Ajouter : le nombre de cartes trouvées ne s\'affiche plus deux fois.' }
        ]
    },
    {
        version: '1.5.1',
        date: '2026-12-24 19:00',
        title: 'Tirage du soir plus pratique',
        changes: [
            { type: 'new', text: 'Glisse une carte vers la gauche pour voir la suivante, vers la droite pour revenir.' },
            { type: 'fixed', text: 'Dans l\'appli iPhone, le bouton du tirage n\'est plus caché par la barre du bas.' },
            { type: 'fixed', text: 'La carte la plus rare du tirage arrive bien en dernier.' }
        ]
    },
    {
        version: '1.5.0',
        date: '2026-12-24 18:00',
        title: 'Le tirage du soir',
        changes: [
            { type: 'new', text: 'Chaque soir, ouvre un booster de 5 cartes de ta collection et garde ta préférée. Les communes et peu communes n\'y sont pas.' },
            { type: 'new', text: 'Tes préférées s\'affrontent de tour en tour, jusqu\'à la championne de ta collection.' },
            { type: 'new', text: 'Dans l\'appli iPhone, un rappel à l\'heure de ton choix, seulement si tu n\'as pas encore joué. Il demande d\'installer la nouvelle version de l\'appli.' },
            { type: 'improved', text: 'Sur l\'Accueil, le tirage du soir prend la place de la carte du jour.' }
        ]
    },
    {
        version: '1.4.0',
        date: '2026-12-24 12:00',
        title: 'Objectifs par Pokémon ou illustrateur',
        changes: [
            { type: 'new', text: 'Suis toutes les cartes d\'un Pokémon ou d\'un illustrateur, avec la même progression que pour une extension. Tu peux ne compter qu\'à partir d\'une série.' },
            { type: 'new', text: 'Tes objectifs sont réunis en haut de Progression, et tu choisis celui de l\'Accueil. Ils sont les mêmes sur tous tes appareils.' },
            { type: 'new', text: 'Les cartes manquantes d\'un objectif s\'ouvrent dans la liste « À trouver ».' }
        ]
    },
    {
        version: '1.3.0',
        date: '2026-12-24 00:00',
        title: 'Cartes vendues et échangées',
        changes: [
            { type: 'new', text: 'Bouton « Vendue ou échangée » sur la fiche d\'une carte : note le prix de vente, ou les cartes données et reçues. Les cartes reçues entrent directement dans ta collection.' },
            { type: 'new', text: 'Historique des ventes et des échanges depuis Ma collection, avec le gain ou la perte. Chaque ligne peut être annulée.' }
        ]
    },
    {
        version: '1.2.0',
        date: '2026-12-23 23:00',
        title: 'Boosters, liste « À trouver » et nouvel Accueil',
        changes: [
            { type: 'new', text: 'J\'ouvre un booster : choisis le set, touche les cartes tirées et ajoute-les toutes d\'un coup. L\'historique garde chaque ouverture, avec sa provenance et son prix.' },
            { type: 'new', text: 'À trouver : tes cartes manquantes et tes souhaits à cocher en bourse ou en boutique. La liste reste affichée si le réseau coupe. Accès depuis Souhaits ou depuis la page d\'un set.' },
            { type: 'new', text: 'Ajout en un clic depuis les résultats de recherche, avec un badge « Déjà ×2 » sur les cartes que tu possèdes.' },
            { type: 'new', text: 'Fiche d\'une carte : glisse pour passer à la suivante, affiche-la en plein écran et change la quantité avec − et +.' },
            { type: 'new', text: 'Ajoute ta propre image à une carte souhaitée.' },
            { type: 'new', text: 'Dix nouveaux thèmes de couleurs et un nouveau logo.' },
            { type: 'improved', text: 'Accueil allégé, avec des accès directs pour ajouter une carte ou ouvrir un booster.' },
            { type: 'improved', text: 'Ma collection : cartes mieux dégagées, avec leurs infos sous l\'image.' },
            { type: 'improved', text: 'Page Ajouter : filtres plus simples, et tri par date de sortie, prix ou rareté.' },
            { type: 'improved', text: 'Page d\'un set sur téléphone : finition et rareté rangées derrière « Filtrer », pour voir les cartes plus vite.' },
            { type: 'improved', text: 'Textes les plus petits agrandis.' },
            { type: 'fix', text: 'Les filtres de rareté d\'un set et des profils publics fonctionnent de nouveau, tout comme la fiche des cartes d\'un profil.' },
            { type: 'fix', text: 'Le prix d\'achat est conservé quand tu ajoutes un exemplaire d\'une carte déjà possédée.' },
            { type: 'fix', text: 'Chiffres et prix plus fiables dans l\'Accueil, les Statistiques et les Souhaits.' }
        ]
    },

    {
        version: '1.1.0',
        date: '2026-12-09 12:00',
        title: 'Thèmes de couleurs, classeur et récap',
        changes: [
            { type: 'new', text: 'Choix du thème de couleurs depuis Mon profil : 10 palettes inspirées de dégradés japonais (Kohaku, Hinoki, Akane, Benihana, Shiso, Fuji, Ruri, Seiji, Koke, Sumi) en plus de l\'or d\'origine. Le thème est enregistré sur ton compte et suit sur tous tes appareils, y compris sur la page de connexion.' },
            { type: 'new', text: 'Vue classeur depuis la collection' },
            { type: 'new', text: 'Vue récap depuis la collection' },
            { type: 'new', text: 'Affichage des doublons échangeables dans la page collectionneur' },
            { type: 'new', text: 'Ajout du prix pour finir un set + vue sur Dashboard' },
            { type: 'improved', text: 'La fenêtre Mon profil est plus large et tient sans défilement sur ordinateur.' },
            { type: 'improved', text: 'Les graphiques de la page Statistiques suivent le thème choisi.' },
            { type: 'improved', text: 'Améliorations du système de navigation' },
            { type: 'improved', text: 'Améliorations visuelles globales.' },
            { type: 'improved', text: 'Améliorations globales des performances du site.' },
            { type: 'improved', text: 'Améliorations du système de doublons/échanges.' }
        ]
    },

    {
        version: '1.0.1',
        date: '2026-08-12 02:00',
        title: 'Patch correctif mobile',
        changes: [
            { type: 'new', text: 'L\'affichage des résultats d\'une recherche de cartes depuis le menu ajouter s\'ouvre maintenant en mode tableau par défaut sur mobile.' },
            { type: 'fix', text: 'Comportement du scroll lorsqu\'une fenêtre est ouverte.' },
            { type: 'fix', text: 'Correctif alignement de la page wishlist pour mobile.' },
            { type: 'fix', text: 'Correctifs divers sur la page d\'ajout pour mobile.' },
            { type: 'fix', text: 'Correctifs sur le mécanisme de fermeture des fenêtre sur mobile.' },
            { type: 'improved', text: 'Améliorations visuelles de la page collectionneurs pour mobile.' },
            { type: 'improved', text: 'Améliorations visuelles de la page wishlist pour mobile.' },
                    ]
    },

    {
        version: '1.0.0',
        date: '2026-08-11 21:00',
        title: 'Première version publique',
        changes: [
            { type: 'new', text: 'Gestion complète de la collection : ajout depuis le catalogue TCGdex (recherche par nom, illustrateur, série ou numéro), suivi par état, finition, prix et quantité.' },
            { type: 'new', text: 'Liste de souhaits avec fiche détail dédiée et correspondances automatiques entre wishlist et collection.' },
            { type: 'new', text: 'Suivi de progression par série avec vue détaillée des cartes possédées et manquantes.' },
            { type: 'new', text: 'Statistiques et tableau de bord : valeur de la collection, évolution, cartes favorites.' },
            { type: 'new', text: 'Profils publics et page Collectionneurs pour découvrir et suivre d\'autres utilisateurs.' },
            { type: 'new', text: 'Import/export CSV et JSON de la collection.' },
            { type: 'new', text: 'Page d\'administration pour repérer et corriger les cartes sans image.' },
            { type: 'improved', text: 'Filtres de la page Collection dynamiques et navigation repensée pour mobile.' },
            { type: 'improved', text: 'Interface responsive, optimisée aussi bien sur ordinateur que sur mobile.' },
            { type: 'security', text: 'Isolation complète des données entre comptes (chaque utilisateur ne voit que sa propre collection).' }
        ]
    },
];

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.APP_VERSION = APP_VERSION;
window.CHANGELOG = CHANGELOG;
