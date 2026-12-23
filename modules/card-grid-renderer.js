// Rendu de carte partagé (Phase 3) + mécanique du morph View Transitions grille->détail (Phase 4),
// cf roadmap technique - Pokémon Tracker
// Dépend de: escapeHtml/renderFinishBadge/getRarityIconHtml (utils.js), getCollectionUploadPlaceholder (card-detail.js)
//
// Extraction pure du HTML de "carte en grille" (image + badges + overlay), jusqu'ici dupliqué
// quasi à l'identique dans 3 endroits : renderCollectionGrid (collection.js), et
// renderPublicCollectionGrid / renderPublicDuplicateCardsHtml (public-profile.js). Aucun changement
// visuel voulu, sauf un : l'échappement HTML est désormais appliqué uniformément dans les 3 contextes,
// y compris la collection perso (qui ne l'appliquait pas avant - la donnée y est réputée fiable, mais
// rien ne justifie de la traiter différemment des contextes publics ici).
//
// Volontairement PAS pensé pour Progression/Wishlist/Dashboard/future Vue Classeur : ces rendus ont
// des layouts réellement différents (bouton d'ajout rapide, résolution d'image en cascade, badges
// propres...), cf audit Phase 3 - les y forcer aurait ajouté des options que seul un appelant utilise.

// Icône statique affichée en cas d'erreur/absence d'image, pour les contextes en lecture seule
// (aucun upload possible : grilles publiques). Le contexte Collection perso a son propre fallback
// cliquable (getCollectionUploadPlaceholder, card-detail.js), passé via l'option imageFallback.
function getGridNoImageHtml() {
    return '<div class="collection-card-noimg"><i class="ti ti-photo-off" aria-hidden="true"></i></div>';
}

// Résolveur par défaut de l'image de la fiche cible : couvre card-detail-overlay ET
// public-card-detail-overlay (jamais les deux actifs en même temps), inchangé depuis Phase 4.
function defaultResolveModalImg() {
    return document.querySelector('.modal-overlay.active .modal-image');
}

// Mécanique générique du morph View Transitions grille -> fiche détail (Phase 4, cf roadmap
// technique), partagée par showCardDetail (card-detail.js), showPublicCardDetail
// (public-profile.js) et openWishlistItemDetail (wishlist-detail.js, VT3) : seule la mécanique est
// ici, chaque contexte garde sa propre fonction de rendu (renderFn) et son propre modal.
//
// resolveModalImg (VT3, cf roadmap technique animations premium) : résout l'image de la fiche APRÈS
// renderFn() (le DOM de la fiche vient d'être inséré, à l'intérieur du même updateFn) - paramètre
// optionnel, par défaut defaultResolveModalImg ci-dessus, donc les appelants existants
// (Collection/Classeur/Récap/profil public) n'ont rien à changer. Seule la Wishlist, dont l'overlay
// et la classe d'image diffèrent (#wishlist-detail-overlay .wishlist-detail-image), passe un
// résolveur dédié - le nom partagé ('card-detail-morph') reste, lui, commun : les overlays sont
// mutuellement exclusifs (jamais deux ouverts à la fois), aucun risque de collision réelle.
//
// Retombe directement sur renderFn() sans transition si : API non supportée (Firefox à ce jour, cf
// mémoire firefox-wishlist-gpu-flicker), pas d'event (réouverture après édition, clic hors grille type
// renderProfileMatchThumb), ou pas d'image source (carte sans image / placeholder affiché) — dans tous
// les cas, aucun comportement ne dépend de la transition, seulement du rendu qu'elle enrobe.
//
// VT1 (cf roadmap technique animations premium) : consomme désormais runViewTransition
// (modules/view-transitions.js) au lieu d'appeler document.startViewTransition() directement -
// support/reduced-motion/concurrence gérés une seule fois pour tout le projet, ce fichier ne garde
// que ce qui lui est propre (quel élément nommer, quand nettoyer).
//
// Impact à l'atterrissage (retour utilisateur 2026-09, mockup "Ouverture avec impact" validé - morph
// jugé "trop plat") : classe .is-landing posée sur .modal-card une fois la fiche arrivée (flash +
// anneau, cf #card-detail-card.is-landing::after et consorts, styles.css), en plus du rebond ajouté sur
// l'animation-timing-function du groupe de transition (::view-transition-group(card-detail-morph),
// styles.css). Résolu via resolveModalImg().closest('.modal-card') plutôt qu'un ID en dur : couvre les
// 3 fiches (carte, carte publique, wishlist) sans dupliquer cette fonction ni leur markup.
// Interrupteur du morph de deplacement grille <-> fiche (retour utilisateur 2026-12 : "enlever l'animation
// qui fait se deplacer la carte, ca cree des bugs visuels avec l'animation du scan"). false = la fiche
// s'ouvre/se ferme par la seule entree CSS classique de .modal-card (fondu + scale), puis scan et
// cascade des infos. Lu a l'ouverture ET a la fermeture (card-detail.js, wishlist-detail.js) : le
// repasser a true rend tout le morph View Transitions tel qu'il etait, rien d'autre a changer.
window.CARD_DETAIL_MORPH_ENABLED = false;

function runCardDetailMorphTransition(event, renderFn, resolveModalImg = defaultResolveModalImg) {
    const sourceImg = event?.currentTarget?.querySelector('img');
    // Desactive sur mobile (retour utilisateur, essai bottom sheet 2026-08-18) : le morph d'image entre
    // en concurrence avec le slide-up CSS du bottom sheet (styles.css, @media max-width:768px), jugee
    // plus propre sans lui - deja le cas de facto pour showPublicWishlistItemDetail (public-profile.js),
    // seul appelant qui n'a jamais utilise ce morph, prefere par l'utilisateur au comparatif. Desktop
    // inchange (le morph grille -> fiche y reste l'effet voulu).
    const isMobile = window.matchMedia('(max-width: 768px)').matches;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Rejoue l'animation à chaque ouverture (retrait avant réajout + reflow forcé) plutôt que de
    // compter sur 'animationend' pour la retirer : la fiche est recréée à chaque fois (innerHTML), la
    // classe ne survit donc jamais d'une ouverture à l'autre - mais rien n'empêchait déjà .is-landing
    // d'être présente sur LE MÊME élément si un appelant rouvrait sans passer par cleanup (garde-fou).
    const triggerLanding = () => {
        if (reducedMotion) return;
        const modalImg = resolveModalImg();
        const modalCard = modalImg ? modalImg.closest('.modal-card') : null;
        if (!modalCard) return;
        modalCard.classList.remove('is-landing');
        void modalCard.offsetWidth;
        modalCard.classList.add('is-landing');
    };

    // Apparition echelonnee des infos de la fiche APRES le scan (retour utilisateur 2026-12 : "j'aimais
    // bien que les informations apparaissent apres le scan", cf maquette) : .is-revealing, posee juste
    // apres renderFn() (donc avant le premier affichage de la fiche), masque puis fait apparaitre un a un
    // les enfants de .modal-main-col / .wishlist-detail-info-col (styles.css). Retiree apres 1.4s :
    // la classe est sur .modal-card, qui survit a un re-rendu de la fiche (edition) - sans ce retrait,
    // chaque re-rendu rejouerait la cascade. Pas de classe sous reduced-motion (infos visibles direct).
    const armReveal = () => {
        if (reducedMotion) return;
        const modalImg = resolveModalImg();
        const modalCard = modalImg ? modalImg.closest('.modal-card') : null;
        if (!modalCard) return;
        // .is-landing d'une ouverture precedente survit sur .modal-card (le nouveau innerHTML est rendu
        // sous elle) : sans ce retrait, le scan/halo demarrait des le rendu, puis une 2e fois quand
        // triggerLanding() la repose (retour utilisateur 2026-12 : "le scan se lance deux fois").
        modalCard.classList.remove('is-landing');
        modalCard.classList.remove('is-revealing');
        void modalCard.offsetWidth;
        modalCard.classList.add('is-revealing');
        window.setTimeout(() => modalCard.classList.remove('is-revealing'), 2600);
    };

    // Decale d'un ratio de --motion-duration-normal, jamais synchrone - meme raisonnement que le
    // decalage sur .ready plus bas, applique ici a l'entree CSS classique de .modal-card (fondu +
    // scale desktop, glissement bottom sheet mobile) plutot qu'au morph VT. triggerLanding() synchrone
    // demarrait le flash EXACTEMENT quand la fiche commence tout juste a apparaitre/glisser depuis le
    // bas - il avait quasiment fini de s'estomper (0.5s) avant que la fiche soit reellement visible a
    // l'ecran (retour utilisateur : "c'est volontaire de ne pas avoir mis le flash sur mobile ?" - non,
    // oubli : la classe se posait bien, juste au mauvais moment). 0.9 (pas d'overshoot a compenser ici,
    // contrairement au ratio VT ci-dessous) plutot que 1 : demarre juste avant la fin de l'entree pour
    // eviter un flash perceptiblement en retard sur une fiche deja immobile.
    // parseFloat seul ne suffit pas : en build de prod, un optimiseur CSS (cssnano ou equivalent, cf
    // Vite) reecrit souvent "450ms" en ".45s" (plus court) - repere via toString() sur le devtools plus
    // que verifie dans les sources, mais confirme en pratique (retour utilisateur, meme diagnostic que
    // la question mobile ci-dessus : le flash arrivait "immediatement" car .45 pris pour des ms donnait
    // un delai quasi nul). "ms" explicite sinon on considere que c'est des secondes.
    const scheduleLanding = (delayRatio) => {
        const raw = getComputedStyle(document.documentElement).getPropertyValue('--motion-duration-normal').trim();
        const value = parseFloat(raw);
        const durationMs = Number.isNaN(value) ? 450 : (raw.endsWith('ms') ? value : value * 1000);
        window.setTimeout(triggerLanding, durationMs * delayRatio);
    };

    if (!window.CARD_DETAIL_MORPH_ENABLED || typeof document.startViewTransition !== 'function' || !sourceImg || isMobile) {
        renderFn();
        armReveal();
        scheduleLanding(0.4);
        return;
    }

    sourceImg.style.viewTransitionName = 'card-detail-morph';

    const cleanup = () => {
        sourceImg.style.viewTransitionName = '';
        const modalImg = resolveModalImg();
        if (modalImg) modalImg.style.viewTransitionName = '';
    };

    const transition = runViewTransition('card-detail', () => {
        // La grille reste rendue derrière l'overlay (recouverte, pas masquée) : sans ce retrait, le
        // nom resterait porté par sourceImg ET modalImg en même temps dans l'état "new" capturé par
        // le navigateur - deux éléments réellement visibles avec le même view-transition-name, ce qui
        // fait skipper toute la transition sans animation (cause du bug d'ouverture sans morph visible).
        sourceImg.style.viewTransitionName = '';
        renderFn();
        armReveal();
        const modalImg = resolveModalImg();
        if (modalImg) modalImg.style.viewTransitionName = 'card-detail-morph';
    });

    if (!transition) {
        // reduced-motion / API indisponible (Firefox) : runViewTransition a déjà exécuté renderFn()
        // directement en synchrone, aucune transition réelle n'a eu lieu - repli sur la même entrée
        // CSS classique que la branche mobile ci-dessus (fondu + scale, .modal-card), même décalage.
        cleanup();
        scheduleLanding(0.9);
        return;
    }

    // Décalé sur .ready (DOM/pseudo-éléments prêts, l'animation démarre) plutôt que sur .finished
    // (retour utilisateur : "l'effet arrive un peu tard après la carte") - .finished ne résout qu'une
    // fois l'animation ENTIÈREMENT terminée, mais l'overshoot (cubic-bezier(0.34, 1.56, 0.64, 1),
    // styles.css) est déjà visuellement à l'arrêt bien avant sa fin technique. 0.78 (plus bas que le
    // 0.9 des entrées CSS classiques ci-dessus) pour compenser cet overshoot, propre au morph VT.
    // .catch() ne doit PAS rester silencieux (contrairement à runViewTransition, qui a ses propres
    // raisons documentées de laisser passer un .ready rejeté sans repli) : Chrome rejette .ready avec
    // "Transition was aborted" dès que le document n'est pas visible au moment du morph (onglet
    // arrière-plan, ou verifie en debug via document.visibilityState) - sans repli ici, la fiche
    // s'affichait quand meme normalement (renderFn tourne en synchrone dans l'updateFn, peu importe le
    // sort de la transition) mais le flash/eclats ne se declenchaient jamais. Repli sur le meme ratio
    // que les entrees CSS classiques (0.9) : pas d'overshoot a compenser dans ce cas, la transition
    // n'a de toute facon pas anime.
    transition.ready.then(() => scheduleLanding(0.78)).catch(() => scheduleLanding(0.9));

    transition.finished.finally(cleanup);
}

// Scan d'ouverture de la fiche (2026-12 : remplace les 7 eclats en etoile, puis le simple reflet) : un seul <span> statique partage par les 3 fiches
// (carte/carte publique/wishlist), pose dans le cadre de l'image. Tout le rendu et l'animation sont en
// CSS (.card-landing-sheen, styles.css), declenches par .is-landing comme le halo existant. Toujours dans
// le DOM mais invisible au repos (trait repousse hors du cadre, aucune animation hors .is-landing).
function getCardLandingSheenHtml() {
    return '<span class="card-landing-sheen" aria-hidden="true"></span>';
}

window.getCardLandingSheenHtml = getCardLandingSheenHtml;

// Badge en haut à droite de la carte : soit la quantité possédée (masqué si 1 seul exemplaire), soit
// le nombre de doublons échangeables (toujours affiché, jamais les deux en même temps - un seul appelant
// utilise chaque mode).
function renderGridCardBadge(card, badgeMode) {
    if (badgeMode === 'duplicate') {
        return `<div class="qty-badge" title="Doubles disponibles">↔ ${card.duplicateQuantity}</div>`;
    }
    const qty = Number(card.quantity || 1);
    return qty > 1 ? `<div class="qty-badge">×${qty}</div>` : '';
}

// L'event de clic est toujours passé en 2e argument à detailFn (ex: showCardDetail(id, event)) : sert
// à showCardDetail pour retrouver l'image source du morph View Transitions (Phase 4, card-detail.js) —
// showPublicCardDetail(cardId) l'ignore simplement, aucune fonction n'est obligée de l'utiliser.
// data-card-id (VT1, cf roadmap technique animations premium) : rend la racine adressable par id
// réel, pour que closeCardDetail() (card-detail.js) puisse retrouver la carte source à la fermeture
// (fermeture symétrique fiche -> grille) sans dépendre d'une référence DOM gardée pendant l'ouverture.
//
// Plafond du delai de cascade (.card-stagger-in, css/motion-components.css) : au-dela de cet index,
// toutes les cartes partagent le meme delai maximal plutot que de continuer a grimper - sur une
// collection dense (700+ cartes), sans plafond la dernière carte attendrait plusieurs secondes avant
// meme de commencer son animation. Seules les premières lignes visibles à l'écran profitent vraiment
// de la cascade, le reste apparaît en bloc juste après.
const GRID_STAGGER_CAP = 24;

// options :
//   detailFn          - nom de la fonction globale appelée au clic ('showCardDetail' | 'showPublicCardDetail')
//   badgeMode         - 'quantity' (défaut, ×N si qty>1) | 'duplicate' (↔N, toujours affiché)
//   imageFallback     - 'static' (défaut, icône non cliquable) | 'upload' (placeholder cliquable, écriture possible)
//   showAcquisitionIcon - true pour afficher l'icône booster/achat (absente des vues publiques, acquisition_type non exposé)
//   staggerIndex      - position de la carte dans le rendu courant (0-based) : si fourni, ajoute
//                       .card-stagger-in + le delai correspondant (plafonne a GRID_STAGGER_CAP).
//                       Absent par defaut - opt-in par appelant (Galerie Collection uniquement pour
//                       l'instant, cf renderCollectionGrid), pas applique aux grilles publiques/
//                       Classeur sans decision explicite pour elles.
//   holoEffect        - false par defaut. true ajoute la classe + les calques du survol holographique
//                       (retour utilisateur 2026-09, cf initHoloGridEffect plus bas) - opt-in explicite
//                       par appelant, comme staggerIndex. Actif sur la Galerie Collection
//                       (renderCollectionGrid) et les grilles du profil public (renderPublicCollectionGrid/
//                       renderPublicDuplicateCardsHtml, public-profile.js - retour utilisateur 2026-09).
//                       Jamais le Classeur (binder-view.js), deja dense, pas le lieu d'un effet de mise
//                       en avant.
//   infoBelow         - false par defaut. true laisse l'illustration entiere et place nom, prix, numero, serie,
//                       quantite et rarete SOUS la carte (Galerie Collection uniquement).
function renderGridCardHtml(card, options) {
    const { detailFn, badgeMode = 'quantity', imageFallback = 'static', showAcquisitionIcon = false, staggerIndex = null, holoEffect = false, infoBelow = false } = options;

    const qty = Number(card.quantity || 1);
    const lineTotal = getCardValue(card) * qty;
    const conditionClass = (card.condition || '').toLowerCase();
    const staggerClass = staggerIndex === null ? '' : ' card-stagger-in';
    const staggerStyle = staggerIndex === null
        ? ''
        : ` style="--card-stagger-delay: calc(var(--motion-stagger-fast) * ${Math.min(staggerIndex, GRID_STAGGER_CAP)})"`;

    const fallbackCall = imageFallback === 'upload'
        ? `getCollectionUploadPlaceholder(${card.id}, 'full')`
        : 'getGridNoImageHtml()';
    const fallbackHtml = imageFallback === 'upload'
        ? getCollectionUploadPlaceholder(card.id, 'full')
        : getGridNoImageHtml();

    let acquisitionHtml = '';
    if (showAcquisitionIcon) {
        const icon = card.acquisition_type === 'pack' ? '<i class="ti ti-gift" aria-hidden="true"></i>' : '<i class="ti ti-shopping-bag" aria-hidden="true"></i>';
        const title = card.acquisition_type === 'pack' ? 'Sortie d\'un booster' : 'Achetée';
        acquisitionHtml = `<span class="acquisition-icon" title="${title}">${icon}</span>`;
    }

    const holoClass = holoEffect ? ' collection-card-holo' : '';
    const holoLayersHtml = holoEffect
        ? '<div class="collection-card-holo-sheen"></div><div class="collection-card-holo-glare"></div>'
        : '';
    // Effet foil (retour utilisateur 2026-09, audit design) : dégradé chromatique statique sur le
    // badge de prix des cartes de rareté élevée (isHighRarityCard, utils.js) - repère les pépites au
    // premier coup d'œil dans une grille dense, sans dépendre du survol.
    const priceFoilClass = isHighRarityCard(card.rarity) ? ' price-badge-foil' : '';

    if (infoBelow) {
        // « NM » est le cas courant : seul un etat different merite d'etre signale.
        const conditionHtml = card.condition && conditionClass !== 'nm'
            ? `<span class="condition-badge-grid ${escapeHtml(conditionClass)}">${escapeHtml(card.condition)}</span>`
            : '';
        const rarityIcon = getRarityIconHtml(card.rarity, 16);
        return `
        <div class="collection-card collection-card--info-below${staggerClass}${holoClass}" data-card-id="${card.id}"${staggerStyle} onclick="${detailFn}(${card.id}, event)">
            <div class="collection-card-art">
                ${card.image
                    ? `<img src="${escapeHtml(card.image)}" alt="${escapeHtml(card.name)}" loading="lazy" onerror="this.outerHTML=${fallbackCall}">`
                    : fallbackHtml
                }
                ${holoLayersHtml}
            </div>
            <div class="collection-card-info">
                <div class="collection-card-info-row">
                    <div class="collection-card-info-name">${escapeHtml(card.name)}</div>
                    <div class="collection-card-info-price">${formatPrice(lineTotal)}${manualValueMarkHtml(card)}</div>
                </div>
                <div class="collection-card-info-row">
                    <div class="collection-card-info-set" title="${escapeHtml(card.series)}">#${escapeHtml(card.number)} · ${escapeHtml(card.series)}</div>
                    <div class="collection-card-info-meta">
                        ${conditionHtml}
                        ${renderFinishBadge(card.finish, 'condition-badge-grid finish-badge', 12)}
                        ${qty > 1 ? `<span>×${qty}</span>` : ''}
                        ${rarityIcon ? `<span class="collection-card-info-rarity" title="${escapeHtml(card.rarity)}">${rarityIcon}</span>` : ''}
                    </div>
                </div>
            </div>
        </div>
    `;
    }

    return `
        <div class="collection-card${staggerClass}${holoClass}" data-card-id="${card.id}"${staggerStyle} onclick="${detailFn}(${card.id}, event)">
            ${card.image
                ? `<img src="${escapeHtml(card.image)}" alt="${escapeHtml(card.name)}" loading="lazy" onerror="this.outerHTML=${fallbackCall}">`
                : fallbackHtml
            }
            ${holoLayersHtml}
            ${renderGridCardBadge(card, badgeMode)}
            <div class="price-badge${priceFoilClass}">${formatPrice(lineTotal)}${manualValueMarkHtml(card)}</div>
            <div class="set-rarity-badge-row">
                ${card.series_symbol ? `<img src="${escapeHtml(card.series_symbol)}" class="set-symbol-badge" alt="" title="${escapeHtml(card.series)}" onerror="this.remove()">` : ''}
                ${getRarityIconHtml(card.rarity) ? `<div class="rarity-badge-corner" title="${escapeHtml(card.rarity)}">${getRarityIconHtml(card.rarity, 18)}</div>` : ''}
            </div>
            <div class="collection-card-overlay">
                <div class="collection-card-name">${escapeHtml(card.name)}</div>
                <div class="collection-card-set">${card.series_logo ? `<img src="${escapeHtml(card.series_logo)}" class="series-logo-inline" alt="" onerror="this.remove()">` : ''}${escapeHtml(card.series)} · #${escapeHtml(card.number)}</div>
                <span class="condition-badge-grid ${escapeHtml(conditionClass)}">${escapeHtml(card.condition)}</span>
                ${renderFinishBadge(card.finish, 'condition-badge-grid finish-badge', 12)}
                ${acquisitionHtml}
            </div>
        </div>
    `;
}

// Survol holographique (retour utilisateur 2026-09, mockup "Carte Holographique" valide) : incline
// la carte et fait suivre un reflet prismatique au curseur, comme un vrai film holo qu'on incline
// entre les mains - remplace deux tentatives precedentes (halo dore, reflet de vitrine) restees trop
// plates pour se voir sur une vignette de 190px, celle-ci reagit en temps reel au lieu d'etre un
// calque statique.
//
// Delegation sur le CONTENEUR de grille (pas un listener par carte) : une grille peut afficher
// jusqu'a 60 cartes + "Charger plus" en ajoute d'autres - un mousemove global, un closest() par
// evenement, est negligeable comparé a 60+ listeners recrees a chaque re-rendu. Attache UNE seule
// fois par conteneur (dataset.holoBound), le mousemove reevalue closest() a chaque appel donc suit
// les re-rendus (insertAdjacentHTML/innerHTML) sans jamais avoir besoin d'etre reattache.
//
// mouseout (bubbles) plutot que mouseleave (ne bubble pas) pour detecter la sortie d'UNE carte
// precise tout en restant delegue sur le conteneur - mouseleave sur le conteneur ne se declencherait
// qu'en quittant la grille entiere, pas en passant d'une carte a l'autre.
//
// Desactive entierement sur tactile (hover:none, pas de curseur a suivre en continu) et sous
// prefers-reduced-motion - la carte garde alors sa seule elevation au survol deja existante
// (.collection-card:hover, styles.css).
function initHoloGridEffect(container) {
    if (!container || container.dataset.holoBound) return;
    if (!window.matchMedia('(hover: hover)').matches || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    container.dataset.holoBound = 'true';

    // Chaque carte porte aussi .card-stagger-in (entree en cascade, motion-components.css) dont
    // l'animation "motion-enter" a fill-mode:both - elle continue donc de VERROUILLER transform sur
    // translateY(0) bien apres la fin de l'animation (both = tient sa valeur finale indefiniment tant
    // que la classe/animation reste appliquee), avec une priorite superieure a un style inline (retour
    // utilisateur : diagnostic console a montre transformInline correct mais transformComputed reste
    // matrix identite - c'est exactement cette signature). Sans retirer la classe une fois l'entree
    // terminee, initHoloGridEffect calcule un transform juste, jamais rendu. Delegue comme les 2 autres
    // listeners ci-dessous : animationend bubble, un seul point d'ecoute suffit pour toute la grille.
    container.addEventListener('animationend', (e) => {
        if (e.animationName === 'motion-enter') e.target.classList.remove('card-stagger-in');
    });

    const TILT_MAX_DEG = 16; // remonte de 10 a 16 (retour utilisateur : "l'inclinaison ne fonctionne pas sur la galerie") - une carte de 190px traversee par un mouvement de souris normal ne laisse que quelques dizaines de ms de survol reel par carte, un angle trop discret n'a pas le temps de se voir

    container.addEventListener('mousemove', (e) => {
        const card = e.target.closest('.collection-card-holo');
        if (!card) return;
        // Transition rapide pendant le suivi (posee ici, pas dans le CSS de base) : la transition
        // lente de "retour au neutre" (mouseout ci-dessous) restait active pendant tout le survol, et
        // se relançait a chaque mousemove sans jamais rattraper sa cible sur une petite carte traversee
        // en un mouvement de souris rapide - la carte semblait immobile alors que la logique tournait
        // bien (verifie : transform recalcule correctement a chaque event, juste jamais rendu a temps).
        card.style.transition = 'transform 0.12s ease-out';
        const rect = card.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width;
        const y = (e.clientY - rect.top) / rect.height;
        const rotateY = (x - 0.5) * TILT_MAX_DEG;
        const rotateX = (0.5 - y) * TILT_MAX_DEG;
        // translateY(-3px) reprend la meme elevation que .collection-card:hover (styles.css) - sans
        // elle, cet inline style (qui gagne toujours sur la regle :hover) supprimerait l'elevation
        // existante des que la souris bouge, pas seulement l'angle.
        card.style.transform = `perspective(700px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) translateY(-3px) scale(1.05)`;
        card.style.setProperty('--holo-x', `${x * 100}%`);
        card.style.setProperty('--holo-y', `${y * 100}%`);
        card.style.setProperty('--holo-glare', `${x * 100}%`);
        card.classList.add('is-holo-active');
    });

    container.addEventListener('mouseout', (e) => {
        const card = e.target.closest('.collection-card-holo');
        if (!card || card.contains(e.relatedTarget)) return;
        // Transition lente seulement ici, au relachement (cf commentaire ci-dessus) : donne l'impression
        // d'une carte qui "retombe" doucement, contrairement au suivi qui doit rester instantane.
        card.style.transition = 'transform 0.5s cubic-bezier(0.23, 1, 0.32, 1)';
        card.style.transform = '';
        card.classList.remove('is-holo-active');
    });
}

window.getGridNoImageHtml = getGridNoImageHtml;
window.initHoloGridEffect = initHoloGridEffect;
window.renderGridCardHtml = renderGridCardHtml;
window.runCardDetailMorphTransition = runCardDetailMorphTransition;
