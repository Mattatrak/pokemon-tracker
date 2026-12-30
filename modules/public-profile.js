// Profil public (Phase 3) - Pokémon Tracker
// Dépend de: supabaseClient (tracker.js), escapeHtml/sortRaritiesByTier/buildRarityFilterRowHtml/
// getRarityGroupKey/getRarityIconHtml/renderFinishBadge/getTypesIconsHtml/getCardmarketUrl (utils.js),
// renderGridCardHtml/runCardDetailMorphTransition (card-grid-renderer.js), getDuplicateCardsWithQuantity (collection.js) —
// réutilisés en lecture seule (générateurs HTML purs / calcul pur). getDuplicateCardsWithQuantity applique la même définition
// métier du doublon que le filtre "Doublons" de la Collection propriétaire (aucune donnée SQL
// supplémentaire, aucune nouvelle notion "à l'échange" persistée, cf audit du 2026-08-12) pour la
// section "Doublons à l'échange" et le match associé. cardmarket_id exposé par
// get_cards_public/get_wishlist_items_public depuis 2026-08-09
// (sql/migrations/2026-08-09_public_surfaces_cardmarket_id.sql). computeWishlistMatch (Ticket 2,
// modules/collector-match.js, module pur sans effet de bord) pour le bloc "Correspondances avec toi".
// Route #/user/<username>, gérée par getTabIdFromHash()/activateTabContent() dans tracker.js (tabId
// "tab-user-profile"). Lecture seule stricte : n'interroge jamais cards/wishlist/wishlists directement,
// uniquement la vue profiles_public et les fonctions get_cards_public/get_wishlists_public/
// get_wishlist_items_public validées en Phase 2 (RLS + colonnes explicitement limitées côté SQL).
// Exception assumée : card_price_history est lue en direct (comme modules/wishlist.js le fait déjà côté
// propriétaire) — ce n'est pas une table privée, aucune colonne user_id, cache de prix partagé.
// Etat dédié à cette vue, jamais écrit depuis les globals personnels (allCollectionCards/allWishlists/
// allWishlistItems, cf tracker.js/wishlist.js) : les données publiques affichées ici (viewedPublicCards/
// viewedPublicWishlistItems/...) appartiennent à un autre utilisateur, les mélanger à l'état personnel
// serait une vraie fuite de confiance au moindre bug. Seule exception volontaire (Ticket 2) :
// profileMatchesB LIT allCollectionCards (déjà garanti chargé au moment de loadPublicProfile, cf init()
// dans modules/auth.js) en lecture seule, jamais écrit depuis ce fichier, et currentUserProfile
// (modules/profile.js) pour détecter la consultation de son propre profil.
// Etat possédé : viewedPublicProfile, viewedPublicCards, publicCollectionSort, publicCollectionRarityFilterValues,
// profileMatchesB, hasReciprocalTrade

let viewedPublicProfile = null;

// Collection publique tierce (lecture seule). Jamais lu/écrit dans allCollectionCards : source unique
// = get_cards_public(owner_id), déjà appelé une fois dans loadPublicProfile() pour les stats d'en-tête,
// son résultat est conservé ici plutôt que requêté une seconde fois pour la grille.
let viewedPublicCards = [];
let publicCollectionSort = 'value-desc';
let publicCollectionRarityFilterValues = new Set();

// Pagination de la grille collection publique (même principe que COLLECTION_PAGE_SIZE, collection.js) :
// trouvée manquante ici lors d'un diagnostic de lenteur réel (724 cartes/~3000 <img> injectées d'un
// coup pour un profil de 1780 cartes - la vraie cause du ralentissement constaté sur ces pages, pas
// les View Transitions). publicCollectionDisplayLimit repart à PUBLIC_COLLECTION_PAGE_SIZE à chaque
// nouveau profil chargé et à chaque filtre/tri/recherche changé (filterPublicCollectionAndDisplay).
const PUBLIC_COLLECTION_PAGE_SIZE = 60;
let publicCollectionDisplayLimit = PUBLIC_COLLECTION_PAGE_SIZE;

// Wishlist publique tierce (lecture seule). Sources : get_wishlists_public/get_wishlist_items_public
// (Phase 2). viewedPublicWishlistPriceMap vient de card_price_history en lecture directe : ce n'est
// PAS une table privée (pas de colonne user_id, cache de prix marché partagé entre tous les comptes,
// cf. modules/wishlist.js:loadWishlistPrices qui fait exactement la même chose côté propriétaire) —
// aucune donnée liée à un utilisateur particulier n'y est lue.
let viewedPublicWishlists = [];
let viewedPublicWishlistItems = [];
let viewedPublicWishlistPriceMap = {};
let viewedPublicWishlistExpandedIds = new Set();

// Correspondances Wishlist/Collection (Ticket 2, modules/collector-match.js) — dérivées à 100% de
// globals déjà chargés (allCollectionCards, cf tracker.js) et des données publiques ci-dessus, aucune
// requête dédiée. profileMatchesB = sa wishlist trouvée dans MES doublons réellement échangeables
// (Phase 5, P5-1 : corrigé pour ne plus lire ma collection brute, cf loadPublicProfile - un exemplaire
// unique ne doit jamais générer de signal d'échange).
// profileMatchesA (ma wishlist ∩ sa collection BRUTE, non restreinte aux doublons) a existé un temps
// dans ce fichier mais retiré en Phase 5 (P5-1, audit demandé) : son seul consommateur était
// renderProfileMatchSection ci-dessous, où il se présentait de façon ambiguë comme une correspondance
// d'échange alors qu'il ne l'était pas (comptait aussi mes cartes en un seul exemplaire chez lui). La
// même direction ("ma wishlist trouvée chez lui"), correctement restreinte au surplus échangeable, est
// déjà couverte par profileDuplicateMatches - pas de perte d'information utile, juste une ambiguïté en
// moins. À réintroduire uniquement si un futur usage explicitement non lié à l'échange en a besoin.
let profileMatchesB = [];
// Signal "Pour moi" ∩ "Pour lui" (Phase 5, P5-1) : true si profileDuplicateMatches ET profileMatchesB
// (les deux tableaux déjà restreints au surplus échangeable) ont chacun au moins une correspondance.
// Affiché en badge "Match réciproque" dans la section Opportunités d'échange (P5-4).
let hasReciprocalTrade = false;

// Doublons à l'échange (V1 simplifiée, cf audit du 2026-08-12) : dérivés à 100% de viewedPublicCards
// via getDuplicateCardsWithQuantity (modules/collection.js, même définition métier que le filtre
// "Doublons" de la Collection propriétaire — pas de deuxième définition). Aucune donnée persistée,
// aucune requête dédiée. profileDuplicateMatches = doublons du profil consulté qui sont dans MA
// wishlist (allWishlistItems), calculé via computeWishlistMatch existant (modules/collector-match.js)
// en substituant quantity par duplicateQuantity — le principe "1 exemplaire principal + N doublons"
// s'applique aussi au matching (cf audit : 3 possédées = 2 potentiellement échangeables, pas 3).
let viewedPublicDuplicateCards = [];
let profileDuplicateMatches = [];

// Audit webdesign 2026-09 (Focus échange, item "Fusion des sections") : replié par défaut, jamais
// affiché d'emblée - c'est le tiroir "+ N autres doublons sans correspondance" qui remplace l'ancienne
// section séparée "Ses doublons disponibles" (toujours visible, redondante avec Opportunités
// d'échange). Booléen simple (pas un Set) : un seul tiroir par page profil consultée.
let tradeDuplicatesDrawerExpanded = false;

// Raretés jamais retenues comme "doublon à l'échange" (trop communes pour être un vrai signal
// d'échange, cf demande utilisateur du 2026-08-12) : Commune, Peu commune, Holo (rare de base).
// Comparaison par clé de groupe (getRarityGroupKey, utils.js) plutôt que par texte brut : couvre
// toutes les variantes de libellé TCGdex d'une même rareté (ex "Rare Holo"/"Holo Rare"/"Holographique"
// -> même groupe holo.webp). N'affecte QUE cette section et son matching : le filtre "Doublons" de la
// Collection propriétaire (modules/collection.js, getDuplicateCardsWithQuantity) reste inchangé et
// sans notion d'exclusion — l'exclusion est appliquée ici, en amont, sur les données déjà chargées.
const DUPLICATE_SECTION_EXCLUDED_RARITY_GROUPS = new Set(['commune.webp', 'peu-commune.webp', 'holo.webp']);

function getPublicDuplicateEligibleCards(cards) {
    return (cards || []).filter(c => !DUPLICATE_SECTION_EXCLUDED_RARITY_GROUPS.has(getRarityGroupKey(c.rarity)));
}

function getUsernameFromHash() {
    const route = window.location.hash.replace('#', '');
    if (!route.startsWith('/user/')) return null;
    const raw = route.slice('/user/'.length);
    try { return decodeURIComponent(raw); } catch { return raw; }
}

// Echappe les caractères spéciaux ILIKE (% _ \) : un username saisi directement dans l'URL par un
// visiteur ne doit jamais pouvoir agir comme joker de recherche lors de la résolution.
function escapePublicUsernameIlike(value) {
    return value.replace(/[%_\\]/g, '\\$&');
}

// formatPublicMemberSince déplacée dans modules/utils.js (audit bundle 2026-09) : collectors.js
// (toujours chargé, widget Dashboard) l'utilise aussi et ne doit pas dépendre de ce module,
// désormais chargé à la demande.

function renderPublicProfileNotFound(container) {
    container.innerHTML = `
        <div class="user-profile-notfound">
            <i class="ti ti-user-question" aria-hidden="true"></i>
            <p>Profil introuvable ou privé</p>
        </div>
    `;
}

function renderPublicProfileError(container) {
    container.innerHTML = `
        <div class="user-profile-notfound">
            <i class="ti ti-wifi-off" aria-hidden="true"></i>
            <p>Impossible de charger ce profil</p>
            <button type="button" class="btn-primary" onclick="loadPublicProfile(getUsernameFromHash())">Réessayer</button>
        </div>
    `;
}

// VT4 (cf roadmap technique animations premium) : contexte préparé par un clic normal sur une carte
// Collecteur (modules/collectors.js#handleCollectorProfileClick), pour permettre à loadPublicProfile()
// de rendre un shell d'identité immédiatement, avant tout aller-retour réseau, et à tracker.js de
// choisir la transition 'profile-open' plutôt que 'navigation' (VT2) pour CETTE navigation précise.
// Associé explicitement à la route cible exacte (targetHash) : un clic sur A puis une navigation qui
// finit ailleurs (B, ou un retour en arrière) ne doit jamais laisser les données de A s'appliquer par
// erreur. Consommé une seule fois par loadPublicProfile() (jamais réutilisé), quel que soit le
// résultat (succès, erreur, profil introuvable) - tracker.js ne fait que le consulter (peek), jamais
// le vider lui-même.
let pendingCollectorProfileContext = null;

// Appelée uniquement par modules/collectors.js, sur un clic normal (même onglet, bouton gauche, sans
// modificateur) : aucune donnée ici ne vient d'un nouvel appel réseau, uniquement ce que la liste
// Collecteurs affiche déjà (avatar_url/pseudo/username/created_at).
function prepareCollectorProfileTransition(targetHash, profile) {
    pendingCollectorProfileContext = { targetHash, profile };
}

// Lecture seule (ne consomme pas) : utilisée par tracker.js pour décider du type de View Transition
// avant même d'appeler renderTab(), et par loadPublicProfile() pour savoir si un shell est pertinent.
// window.location.hash est déjà la valeur cible au moment où hashchange se déclenche - pas besoin de
// reconstruire/re-encoder quoi que ce soit ici.
function getPendingCollectorProfileContext(targetHash) {
    return (pendingCollectorProfileContext && pendingCollectorProfileContext.targetHash === targetHash)
        ? pendingCollectorProfileContext
        : null;
}

// Bloc identité (avatar + pseudo + username + ancienneté) : extrait de renderPublicProfileShell pour
// être réutilisé tel quel par le shell d'entrée (VT4, renderPublicProfileEntryShell ci-dessous) - même
// markup/classes exactement, donc aucun saut visuel de design quand les vraies données remplacent le
// shell (seules les sections qui suivent ce bloc changent).
function renderPublicProfileIdentityHeader(profile) {
    // Même raison qu'ailleurs (profile.js) : avatar_url est un champ contrôlable par l'utilisateur
    // consulté, jamais faire confiance à sa valeur brute dans un attribut HTML.
    const avatarHtml = profile.avatar_url
        ? `<img src="${escapeHtml(profile.avatar_url)}" alt="" class="user-profile-avatar">`
        : `<span class="user-profile-avatar user-profile-avatar-fallback"><i class="ti ti-user" aria-hidden="true"></i></span>`;

    return `
        <div class="user-profile-header">
            ${avatarHtml}
            <div class="user-profile-identity">
                <div class="user-profile-pseudo">${escapeHtml(profile.pseudo || profile.username)}</div>
                <div class="user-profile-username">@${escapeHtml(profile.username)}</div>
                ${profile.created_at ? `<div class="user-profile-member-since">${formatPublicMemberSince(profile.created_at)}</div>` : ''}
            </div>
        </div>
    `;
}

// Shell immédiat (VT4) : identité déjà connue (avatar/pseudo/username/ancienneté), rien d'autre -
// aucune statistique/donnée inventée (cartes, wishlist, doublons...), qui reste au chargement normal
// ci-dessous. Rendu de façon strictement synchrone, avant le premier await de loadPublicProfile().
function renderPublicProfileEntryShell(container, profile) {
    container.innerHTML = `
        ${renderPublicProfileIdentityHeader(profile)}
        <p class="dashboard-empty-text" style="padding:2rem 0; text-align:center;">Chargement...</p>
    `;
}

async function loadPublicProfile(username) {
    const container = document.getElementById('user-profile-content');
    if (!container) return;

    viewedPublicProfile = null;
    viewedPublicCards = [];
    publicCollectionSort = 'value-desc';
    publicCollectionRarityFilterValues = new Set();
    publicCollectionDisplayLimit = PUBLIC_COLLECTION_PAGE_SIZE;
    viewedPublicWishlists = [];
    viewedPublicWishlistItems = [];
    viewedPublicWishlistPriceMap = {};
    viewedPublicWishlistExpandedIds = new Set();
    profileMatchesB = [];
    viewedPublicDuplicateCards = [];
    profileDuplicateMatches = [];
    hasReciprocalTrade = false;
    tradeDuplicatesDrawerExpanded = false;

    if (!username) {
        pendingCollectorProfileContext = null; // jamais laissé traîner si la route finit sans username valide
        renderPublicProfileNotFound(container);
        return;
    }

    // VT4 : contexte Collecteur consommé ici, une seule fois, qu'il soit utilisé ou non ci-dessous.
    const shellCtx = getPendingCollectorProfileContext(window.location.hash);
    pendingCollectorProfileContext = null;

    if (shellCtx) {
        renderPublicProfileEntryShell(container, shellCtx.profile);
    } else {
        container.innerHTML = '<p class="dashboard-empty-text" style="padding:3rem 0; text-align:center;">Chargement...</p>';
    }

    const { data: profile, error } = await supabaseClient
        .from('profiles_public')
        .select('id, username, pseudo, avatar_url, created_at, is_public, collection_visible, wishlist_visible')
        .ilike('username', escapePublicUsernameIlike(username))
        .maybeSingle();

    // Navigation vers une autre route/un autre profil pendant le chargement : ce résultat est obsolète
    if (getUsernameFromHash() !== username) return;

    if (error) {
        console.error('Erreur chargement profil public:', error);
        renderPublicProfileError(container);
        return;
    }
    if (!profile) {
        renderPublicProfileNotFound(container);
        return;
    }

    let cardCount = 0;
    let collectionValue = 0;
    if (profile.collection_visible) {
        const { data: cards, error: cardsError } = await supabaseClient.rpc('get_cards_public', { p_user_id: profile.id });
        if (cardsError) {
            console.error('Erreur chargement collection publique:', cardsError);
            if (getUsernameFromHash() === username) renderPublicProfileError(container);
            return;
        }
        if (cards) {
            viewedPublicCards = cards;
            cardCount = cards.reduce((sum, c) => sum + Number(c.quantity || 0), 0);
            collectionValue = cards.reduce((sum, c) => sum + Number(c.quantity || 0) * Number(c.market_value || 0), 0);
            viewedPublicDuplicateCards = getDuplicateCardsWithQuantity(getPublicDuplicateEligibleCards(viewedPublicCards));
        }
    }

    let wishlistCount = 0;
    if (profile.wishlist_visible) {
        try {
            await loadPublicWishlistData(profile.id);
        } catch (wishlistError) {
            console.error('Erreur chargement souhaits publics:', wishlistError);
            if (getUsernameFromHash() === username) renderPublicProfileError(container);
            return;
        }
        wishlistCount = viewedPublicWishlistItems.length;
    }

    if (getUsernameFromHash() !== username) return;

    // Jamais pour son propre profil public (comparaison avec soi-même n'a aucun sens) : currentUserProfile
    // (modules/profile.js) est déjà chargé à ce stade (loadUserProfile() awaité avant tout dans init()).
    const isSelf = currentUserProfile && currentUserProfile.id === profile.id;
    if (!isSelf) {
        if (profile.collection_visible) {
            // quantity substituée par duplicateQuantity (surplus au-delà de l'exemplaire principal) :
            // computeWishlistMatch ne lit que .quantity, aucune modification de cette fonction requise.
            const ownedCardsA = viewedPublicDuplicateCards.map(c => ({ ...c, quantity: c.duplicateQuantity }));
            profileDuplicateMatches = computeWishlistMatch(allWishlistItems, ownedCardsA);
            // Audit webdesign 2026-09 (F-Focus, quick wins "Vignette enrichie" + "Tri par valeur") :
            // condition/finish/market_value ne sont pas recopiés par computeWishlistMatch (hors scope
            // de ce module pur, cf son en-tête) - rattachés ici depuis la carte source (celle de
            // ownedCardId, même carte que celle qu'ouvre le clic sur la vignette), puis triés par
            // valeur décroissante : la carte qui vaut vraiment la peine d'être proposée en premier,
            // pas l'ordre brut du tableau source.
            enrichAndSortMatches(profileDuplicateMatches, ownedCardsA);
        }
        if (profile.wishlist_visible) {
            // "Pour lui" (Phase 5, P5-1) : mes doublons réellement échangeables ∩ sa wishlist - même
            // pipeline symétrique que profileDuplicateMatches ci-dessus (même filtre de raretés
            // getPublicDuplicateEligibleCards, même substitution quantity -> duplicateQuantity), pour
            // éviter deux définitions différentes d'une opportunité d'échange. AVANT : lisait
            // allCollectionCards brut, ce qui comptait aussi mes exemplaires uniques comme échangeables
            // - incorrect (cf audit Phase 5).
            const myDuplicateCards = getDuplicateCardsWithQuantity(getPublicDuplicateEligibleCards(allCollectionCards));
            const ownedCardsB = myDuplicateCards.map(c => ({ ...c, quantity: c.duplicateQuantity }));
            profileMatchesB = computeWishlistMatch(viewedPublicWishlistItems, ownedCardsB);
            enrichAndSortMatches(profileMatchesB, ownedCardsB);
        }

        // Match réciproque : les deux signaux ("Pour moi" = profileDuplicateMatches, "Pour lui" =
        // profileMatchesB) sont déjà restreints au surplus échangeable à ce stade - hasPotentialTrade
        // n'a plus qu'à vérifier qu'aucun des deux n'est vide (modules/collector-match.js).
        hasReciprocalTrade = hasPotentialTrade(profileDuplicateMatches, profileMatchesB);
    }

    viewedPublicProfile = { ...profile, cardCount, collectionValue, wishlistCount };
    renderPublicProfileShell(container, viewedPublicProfile);
}

async function loadPublicWishlistData(ownerId) {
    const [{ data: lists, error: listsError }, { data: items, error: itemsError }] = await Promise.all([
        supabaseClient.rpc('get_wishlists_public', { p_user_id: ownerId }),
        supabaseClient.rpc('get_wishlist_items_public', { p_user_id: ownerId })
    ]);
    if (listsError || itemsError) throw listsError || itemsError;
    viewedPublicWishlists = lists || [];
    viewedPublicWishlistItems = items || [];

    if (viewedPublicWishlists.length > 0) {
        viewedPublicWishlistExpandedIds.add(viewedPublicWishlists[0].id);
    }

    await loadPublicWishlistPrices();
}

// Lecture directe de card_price_history : table partagée, pas de colonne user_id, mêmes garanties
// que loadWishlistPrices() (modules/wishlist.js) côté propriétaire — pas une exception de sécurité.
async function loadPublicWishlistPrices() {
    viewedPublicWishlistPriceMap = {};
    const uniqueIds = [...new Set(viewedPublicWishlistItems.filter(i => i.tcgdex_id).map(i => i.tcgdex_id))];
    if (uniqueIds.length === 0) return;

    const { data, error } = await fetchPriceHistory(uniqueIds, {
        since: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString()
    });

    if (error || !data) return;

    data.forEach(row => {
        if (!(row.tcgdex_id in viewedPublicWishlistPriceMap)) {
            viewedPublicWishlistPriceMap[row.tcgdex_id] = Number(row.market_value) || 0;
        }
    });
}

function renderPublicProfileShell(container, profile) {
    // Calculé avant l'injection (audit webdesign 2026-09, quick win "Mini sommaire d'ancres") : il
    // faut savoir si la section Échange a quelque chose à montrer AVANT de construire le sommaire,
    // puisque renderProfileMatchSection peut renvoyer '' (aucun match, aucun doublon). Le résultat est
    // réinjecté tel quel plus bas, jamais recalculé une 2e fois.
    const matchSectionHtml = renderProfileMatchSection(profile);
    const anchors = [];
    if (matchSectionHtml) anchors.push({ target: 'user-profile-trade-section', icon: 'ti-repeat', label: 'Échange' });
    if (profile.wishlist_visible) anchors.push({ target: 'user-profile-wishlist-section', icon: 'ti-star', label: 'Souhaits' });
    if (profile.collection_visible) anchors.push({ target: 'user-profile-collection-section', icon: 'ti-cards', label: 'Collection' });

    container.innerHTML = `
        ${renderPublicProfileIdentityHeader(profile)}

        <div class="user-profile-stats">
            ${profile.collection_visible ? `
                <div class="user-profile-stat">
                    <div class="user-profile-stat-value">${profile.cardCount}</div>
                    <div class="user-profile-stat-label">Cartes</div>
                </div>
                <div class="user-profile-stat">
                    <div class="user-profile-stat-value">${formatPrice(profile.collectionValue)}</div>
                    <div class="user-profile-stat-label">Valeur collection</div>
                </div>
            ` : ''}
            ${profile.wishlist_visible ? `
                <div class="user-profile-stat">
                    <div class="user-profile-stat-value">${profile.wishlistCount}</div>
                    <div class="user-profile-stat-label">Souhaits</div>
                </div>
            ` : ''}
        </div>

        ${anchors.length > 1 ? renderPublicProfileAnchorNav(anchors) : ''}

        ${matchSectionHtml}

        <div class="user-profile-sections">
            ${!profile.collection_visible ? `
                <div class="user-profile-section">
                    <div class="user-profile-section-title"><i class="ti ti-cards" aria-hidden="true"></i> Collection</div>
                    <p class="user-profile-section-placeholder user-profile-section-locked"><i class="ti ti-lock" aria-hidden="true"></i> Collection privée</p>
                </div>
            ` : ''}
            ${!profile.wishlist_visible ? `
                <div class="user-profile-section">
                    <div class="user-profile-section-title"><i class="ti ti-star" aria-hidden="true"></i> Souhaits</div>
                    <p class="user-profile-section-placeholder user-profile-section-locked"><i class="ti ti-lock" aria-hidden="true"></i> Souhaits privés</p>
                </div>
            ` : ''}
        </div>

        ${profile.wishlist_visible ? `
            <div class="user-profile-section user-profile-wishlist-browser" id="user-profile-wishlist-section">
                <div class="user-profile-section-title"><i class="ti ti-star" aria-hidden="true"></i> Souhaits</div>
                <div id="public-wishlist-lists"></div>
            </div>
        ` : ''}


        ${profile.collection_visible ? `
            <div class="user-profile-section user-profile-collection-browser" id="user-profile-collection-section">
                <div class="user-profile-section-title"><i class="ti ti-cards" aria-hidden="true"></i> Collection</div>
                <div class="catalogue-toolbar">
                    <div class="input-with-icon">
                        <i class="ti ti-search" aria-hidden="true"></i>
                        <input type="search" id="public-collection-search" placeholder="Rechercher..." oninput="debouncedFilterPublicCollectionAndDisplay()">
                    </div>
                    <div class="catalogue-toolbar-actions">
                        <select id="public-collection-series-filter" onchange="filterPublicCollectionAndDisplay()">
                            <option value="">Toutes les séries</option>
                        </select>
                        <select class="catalogue-sort-select" onchange="setPublicCollectionSort(this.value)">
                            <option value="value-desc">Trier : Valeur (haut → bas)</option>
                            <option value="value-asc">Trier : Valeur (bas → haut)</option>
                            <option value="name-asc">Trier : Nom (A → Z)</option>
                            <option value="series-asc">Trier : Série (A → Z)</option>
                        </select>
                    </div>
                </div>
                <div class="rarity-filter-row" id="public-collection-rarity-row"></div>
                <div class="collection-display-case">
                    <div class="collection-grid" id="public-collection-grid"></div>
                </div>
                <div class="load-more-row" id="public-collection-load-more-row" style="display: none;">
                    <button class="filter-toggle-btn" id="public-collection-load-more-btn" onclick="loadMorePublicCollectionCards()"></button>
                </div>
            </div>
        ` : ''}
    `;

    // Survol holographique (retour utilisateur 2026-09, meme mecanique que la Galerie Collection
    // personnelle, card-grid-renderer.js) : un seul point d'ecoute delegue sur tout le conteneur du
    // profil, couvre a la fois la grille de collection et celle des doublons a l'echange sans
    // rattachement separe pour chacune.
    initHoloGridEffect(container);

    if (profile.collection_visible) {
        populatePublicCollectionSeriesFilter();
        renderPublicCollectionRarityRow();
        renderPublicCollectionGrid();
    }

    if (profile.wishlist_visible) {
        renderPublicWishlistLists();
    }
}

// Sommaire d'ancres (audit webdesign 2026-09, quick win "Mini sommaire") : seulement les sections
// réellement présentes (jamais plus de 3 : Échange/Wishlist/Collection), affiché uniquement s'il y a
// au moins 2 cibles - sauter vers l'unique section d'une page n'a aucun intérêt. IMPORTANT : jamais de
// <a href="#id">, cette route (#/user/<username>) est gérée par le hash-router de l'app
// (tracker.js#getTabIdFromHash/hashchange) - changer location.hash ici serait interprété comme une
// tentative de navigation. scrollToPublicProfileAnchor() fait un scrollIntoView JS pur à la place.
function renderPublicProfileAnchorNav(anchors) {
    return `
        <nav class="user-profile-anchor-nav">
            ${anchors.map(a => `
                <button type="button" class="user-profile-anchor-pill" onclick="scrollToPublicProfileAnchor('${a.target}')">
                    <i class="ti ${a.icon}" aria-hidden="true"></i> ${a.label}
                </button>
            `).join('')}
        </nav>
    `;
}

function scrollToPublicProfileAnchor(targetId) {
    document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Bloc "Échange" (Phase 5, P5-4 - anciennement "Correspondances avec toi" ; fusionné avec l'ancienne
// section séparée "Ses doublons disponibles" - audit webdesign 2026-09, "cœur de la demande initiale").
// Retourne '' si rien à montrer du tout : ni correspondance, ni doublon disponible (isSelf déjà filtré
// en amont via profileDuplicateMatches/profileMatchesB/viewedPublicDuplicateCards laissés vides dans
// loadPublicProfile) - pas de section vide sur les profils sans opportunité ni doublon.
// Toujours affichée dépliée pour les correspondances (l'ancien résumé replié + détail à double-clic a
// été retiré : ce bloc EST déjà le détail, pas une redite d'un résumé au-dessus) - titres de groupe
// génériques ("il"/"tu") plutôt que le pseudo répété partout, décision produit explicite.
function renderProfileMatchSection(profile) {
    const hasMatches = profileDuplicateMatches.length > 0 || profileMatchesB.length > 0;
    const remainingDuplicates = getRemainingTradeDuplicates();
    if (!hasMatches && remainingDuplicates.length === 0) return '';

    // Une seule direction présente -> le groupe occupe toute la largeur (grid-column: 1/-1) plutôt que
    // de laisser une colonne vide à côté (la grille 2 colonnes de .trade-opportunity-groups ne s'adapte
    // pas seule au nombre d'enfants réels).
    const onlyOneDirection = profileDuplicateMatches.length === 0 || profileMatchesB.length === 0;
    const groupClass = onlyOneDirection ? 'user-profile-match-group user-profile-match-group-full' : 'user-profile-match-group';

    // Groupe A - "Pour moi" : ses doublons échangeables qui correspondent à ma wishlist. Flèche ↓ +
    // couleur "for-me" (audit webdesign 2026-09, quick win "Titres directionnels") : même vocabulaire
    // visuel que renderCollectorSignalBadges (collectors.js) pour ce même signal, plutôt qu'un titre
    // générique qui demande une seconde de réflexion ("qui est il, qui est tu ?").
    const groupA = profileDuplicateMatches.length > 0 ? `
        <div class="${groupClass}">
            <div class="user-profile-match-group-title user-profile-match-group-title-for-me"><i class="ti ti-arrow-down" aria-hidden="true"></i> Ce qu'il peut te proposer</div>
            <div class="wishlist-thumb-grid">${profileDuplicateMatches.map(m => renderProfileMatchThumb(m, `showPublicCardDetail(${m.ownedCardId})`)).join('')}</div>
        </div>
    ` : '';

    // Groupe B - "Pour lui" : mes doublons échangeables qui correspondent à sa wishlist. Flèche ↑ +
    // couleur "for-them", symétrique du groupe A.
    const groupB = profileMatchesB.length > 0 ? `
        <div class="${groupClass}">
            <div class="user-profile-match-group-title user-profile-match-group-title-for-them"><i class="ti ti-arrow-up" aria-hidden="true"></i> Ce que tu peux lui proposer</div>
            <div class="wishlist-thumb-grid">${profileMatchesB.map(m => renderProfileMatchThumb(m, `showPublicWishlistItemDetail(${m.wishlistItemId})`)).join('')}</div>
        </div>
    ` : '';

    // Bandeau plein largeur (audit webdesign 2026-09, "[L] Bandeau Match réciproque repensé") : c'est
    // le signal le plus fort de toute la page (deux collections qui se complètent), il ne peut plus
    // se contenter du même traitement visuel qu'un simple libellé de section (l'ancienne pastille
    // .trade-reciprocal-badge, retirée). Toujours en tête de section, avant même le titre "Échange".
    const reciprocalBannerHtml = hasReciprocalTrade ? `
        <div class="trade-reciprocal-banner">
            <i class="ti ti-repeat" aria-hidden="true"></i>
            <span>Vous avez chacun quelque chose qui intéresse l'autre — un vrai match réciproque.</span>
        </div>
    ` : '';

    return `
        <div class="user-profile-section user-profile-match-section" id="user-profile-trade-section">
            ${reciprocalBannerHtml}
            <div class="user-profile-match-header">
                <div class="user-profile-section-title"><i class="ti ti-repeat" aria-hidden="true"></i> Échange</div>
            </div>
            ${hasMatches ? `
                <div class="trade-opportunity-groups">
                    ${groupA}
                    ${groupB}
                </div>
            ` : ''}
            ${renderTradeDuplicatesDrawer(remainingDuplicates)}
        </div>
    `;
}

// Doublons de sa collection (viewedPublicDuplicateCards) qui n'apparaissent pas déjà dans le groupe A
// (déjà montrés, avec le contexte "correspond à ta wishlist" en plus) - c'est cette liste qui, avant
// la fusion, formait la section séparée "Ses doublons disponibles" en entier (donc en partie déjà
// visible plus haut, sans lien apparent entre les deux blocs).
function getRemainingTradeDuplicates() {
    const matchedOwnedCardIds = new Set(profileDuplicateMatches.map(m => m.ownedCardId));
    return viewedPublicDuplicateCards.filter(c => !matchedOwnedCardIds.has(c.id));
}

// Tiroir replié par défaut (tradeDuplicatesDrawerExpanded) : la queue naturelle de la section Échange
// plutôt qu'un deuxième bloc toujours visible - jamais dupliqué à l'écran par défaut, visible sur
// demande uniquement. Rendu riche (renderGridCardHtml, rareté/état/finition) plutôt que les vignettes
// nues de renderProfileMatchThumb : ces cartes n'ont justement PAS de correspondance avec la wishlist,
// donc pas de contexte d'échange à afficher, seulement "voici ce qu'il a en trop".
function renderTradeDuplicatesDrawer(remaining) {
    if (remaining.length === 0) return '';

    if (!tradeDuplicatesDrawerExpanded) {
        const count = remaining.length;
        return `
            <button type="button" class="trade-duplicates-drawer-toggle" onclick="toggleTradeDuplicatesDrawer()">
                <i class="ti ti-chevron-down" aria-hidden="true"></i>
                + ${count} autre${count > 1 ? 's' : ''} double${count > 1 ? 's' : ''} sans correspondance dans tes souhaits
            </button>
        `;
    }

    return `
        <button type="button" class="trade-duplicates-drawer-toggle trade-duplicates-drawer-toggle-expanded" onclick="toggleTradeDuplicatesDrawer()">
            <i class="ti ti-chevron-up" aria-hidden="true"></i> Masquer les doubles sans correspondance
        </button>
        <div class="collection-display-case trade-duplicates-drawer-grid">
            <div class="collection-grid">${renderPublicDuplicateCardsHtml(remaining)}</div>
        </div>
    `;
}

// Remplace uniquement le nœud de la section Échange (id stable posé par renderProfileMatchSection) -
// initHoloGridEffect(container) est délégué sur un ancêtre commun (posé une seule fois par
// renderPublicProfileShell), donc les nouvelles cartes du tiroir restent couvertes sans ré-attachement.
function toggleTradeDuplicatesDrawer() {
    tradeDuplicatesDrawerExpanded = !tradeDuplicatesDrawerExpanded;
    const section = document.getElementById('user-profile-trade-section');
    if (section) section.outerHTML = renderProfileMatchSection(viewedPublicProfile);
}

// Rattache condition/finish/market_value à chaque match (mutation en place) depuis la carte source
// correspondant à ownedCardId - même carte que celle qu'ouvre le clic sur la vignette
// (showPublicCardDetail côté groupe A, ou allCollectionCards côté groupe B), donc l'état affiché sur
// la vignette est toujours celui de la fiche qu'elle ouvre réellement. Trie ensuite par market_value
// décroissant (audit webdesign 2026-09, quick win "Tri par valeur") : la carte la plus intéressante à
// proposer apparaît en premier, pas au hasard de l'ordre d'itération de computeWishlistMatch.
function enrichAndSortMatches(matches, sourceCards) {
    const byId = new Map(sourceCards.map(c => [c.id, c]));
    matches.forEach(m => {
        const src = byId.get(m.ownedCardId);
        if (src) {
            m.condition = src.condition;
            m.finish = src.finish;
            m.market_value = Number(src.market_value) || 0;
        }
    });
    matches.sort((a, b) => (b.market_value || 0) - (a.market_value || 0));
}

// Miniature de carte matchée : réutilise les classes visuelles de la wishlist publique. Clic ->
// rouvre la même fiche détail publique que les sections Collection/Wishlist plus bas sur cette page
// (showPublicCardDetail/showPublicWishlistItemDetail, déjà en lecture seule, aucune fonction
// propriétaire) — jamais une troisième fiche détail dédiée. condition/finish (audit webdesign
// 2026-09, quick win "Vignette enrichie") : même badge que la grille Collection perso
// (renderGridCardHtml, card-grid-renderer.js) - .condition-badge-grid + renderFinishBadge - pour que
// les deux infos qui comptent le plus pour décider d'un échange soient visibles sans ouvrir la fiche.
function renderProfileMatchThumb(match, onclickExpr) {
    const conditionClass = (match.condition || '').toLowerCase();
    return `
        <div class="wishlist-thumb-wrap">
            <div class="collection-card wishlist-thumb-card" onclick="${onclickExpr}" title="${escapeHtml(match.name)}">
                ${match.image
                    ? `<img src="${escapeHtml(match.image)}" alt="${escapeHtml(match.name)}" loading="lazy" onerror="this.style.display='none'">`
                    : '<div class="collection-card-noimg"><i class="ti ti-photo-off" aria-hidden="true"></i></div>'
                }
                ${match.multiple ? `<div class="qty-badge" title="Possédée en plusieurs exemplaires">×${match.ownedQty}</div>` : ''}
                <div class="collection-card-overlay">
                    <div class="collection-card-name">${escapeHtml(match.name)}</div>
                    <div class="collection-card-set">${escapeHtml(match.series || '')}</div>
                    ${match.condition ? `<span class="condition-badge-grid ${escapeHtml(conditionClass)}">${escapeHtml(match.condition)}</span>` : ''}
                    ${renderFinishBadge(match.finish, 'condition-badge-grid finish-badge', 12)}
                </div>
            </div>
        </div>
    `;
}

function populatePublicCollectionSeriesFilter() {
    const select = document.getElementById('public-collection-series-filter');
    if (!select) return;
    const series = [...new Set(viewedPublicCards.map(c => c.series).filter(Boolean))].sort();
    select.innerHTML = '<option value="">Toutes les séries</option>' + series.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
}

function renderPublicCollectionRarityRow() {
    const row = document.getElementById('public-collection-rarity-row');
    if (!row) return;
    const rarities = sortRaritiesByTier([...new Set(viewedPublicCards.map(c => c.rarity).filter(Boolean))]);
    row.innerHTML = buildRarityFilterRowHtml(rarities, publicCollectionRarityFilterValues, 'setPublicCollectionRarityFilter', 20);
}

function setPublicCollectionRarityFilter(value) {
    if (value === '') {
        publicCollectionRarityFilterValues.clear();
    } else if (publicCollectionRarityFilterValues.has(value)) {
        publicCollectionRarityFilterValues.delete(value);
    } else {
        publicCollectionRarityFilterValues.add(value);
    }
    renderPublicCollectionRarityRow();
    filterPublicCollectionAndDisplay();
}

function setPublicCollectionSort(value) {
    publicCollectionSort = value;
    filterPublicCollectionAndDisplay();
}

// Repart toujours à la première page (comme filterAndDisplay(), collection.js) : recherche/série/tri/
// rareté changés doivent réafficher depuis publicCollectionDisplayLimit initial, jamais garder la
// pagination d'un filtre précédent.
function filterPublicCollectionAndDisplay() {
    publicCollectionDisplayLimit = PUBLIC_COLLECTION_PAGE_SIZE;
    renderPublicCollectionGrid();
}

// Wrapper stable (une seule instance debounce(), pas recréée à chaque frappe - sinon plus de mémoire du
// timeoutId précédent, le debounce ne servirait à rien). Initialisation paresseuse au premier appel
// plutôt qu'un `debounce(...)` direct au chargement du module : debounce() vient de utils.js (autre
// script), et résoudre un nom cross-module au chargement (pas à l'appel) a déjà causé un ReferenceError
// en prod par le passé (chunking Vite non déterministe, cf commit dd1ae64/applySearchFilters) - même
// précaution ici.
let _debouncedFilterPublicCollectionAndDisplay = null;
function debouncedFilterPublicCollectionAndDisplay() {
    if (!_debouncedFilterPublicCollectionAndDisplay) {
        _debouncedFilterPublicCollectionAndDisplay = debounce(filterPublicCollectionAndDisplay, 250);
    }
    _debouncedFilterPublicCollectionAndDisplay();
}

function loadMorePublicCollectionCards() {
    publicCollectionDisplayLimit += PUBLIC_COLLECTION_PAGE_SIZE;
    renderPublicCollectionGrid();
}

function getFilteredSortedPublicCollection() {
    const searchTerm = (document.getElementById('public-collection-search')?.value || '').toLowerCase();
    const seriesFilter = document.getElementById('public-collection-series-filter')?.value || '';

    let filtered = viewedPublicCards;
    if (searchTerm) {
        filtered = filtered.filter(c =>
            (c.name || '').toLowerCase().includes(searchTerm) ||
            (c.series || '').toLowerCase().includes(searchTerm)
        );
    }
    if (seriesFilter) {
        filtered = filtered.filter(c => c.series === seriesFilter);
    }
    if (publicCollectionRarityFilterValues.size > 0) {
        filtered = filtered.filter(c => publicCollectionRarityFilterValues.has(getRarityGroupKey(c.rarity)));
    }

    const sorted = [...filtered];
    switch (publicCollectionSort) {
        case 'value-asc':
            sorted.sort((a, b) => (Number(a.market_value || 0) * Number(a.quantity || 1)) - (Number(b.market_value || 0) * Number(b.quantity || 1)));
            break;
        case 'name-asc':
            sorted.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'fr'));
            break;
        case 'series-asc':
            sorted.sort((a, b) => (a.series || '').localeCompare(b.series || '', 'fr'));
            break;
        case 'value-desc':
        default:
            sorted.sort((a, b) => (Number(b.market_value || 0) * Number(b.quantity || 1)) - (Number(a.market_value || 0) * Number(a.quantity || 1)));
    }
    return sorted;
}

// Section "Doublons à l'échange" (V1 simplifiée, cf audit du 2026-08-12) : aucune nouvelle fiche
// détail, clic -> showPublicCardDetail existant (card.id reste un id valide de viewedPublicCards,
// getDuplicateCardsWithQuantity ne fait que sélectionner une carte représentative par groupe). Le badge
// affiche duplicateQuantity (surplus au-delà de l'exemplaire principal), jamais quantity brute — cf audit
// "3 exemplaires = 2 doublons potentiels, pas 3". Rendu partagé avec renderPublicCollectionGrid, cf
// card-grid-renderer.js (Phase 3). Paramètre explicite (pas viewedPublicDuplicateCards implicite) depuis
// la fusion webdesign 2026-09 : appelé sur le sous-ensemble "sans correspondance" du tiroir
// (getRemainingTradeDuplicates), plus sur la collection complète.
function renderPublicDuplicateCardsHtml(cards) {
    return cards.map(card => renderGridCardHtml(card, {
        detailFn: 'showPublicCardDetail',
        badgeMode: 'duplicate',
        holoEffect: true
    })).join('');
}

// Rendu partagé avec la grille personnelle (renderCollectionGrid, collection.js), cf
// card-grid-renderer.js (Phase 3). Pas d'icône d'obtention ici (acquisition_type absent de
// get_cards_public, volontairement non exposé) ni de placeholder d'upload au clic (aucune écriture
// possible sur un profil public) : options par défaut de renderGridCardHtml, pas besoin de les passer.
function renderPublicCollectionGrid() {
    const grid = document.getElementById('public-collection-grid');
    if (!grid) return;

    const filtered = getFilteredSortedPublicCollection();
    const page = filtered.slice(0, publicCollectionDisplayLimit);

    if (filtered.length === 0) {
        grid.innerHTML = '<div class="collection-grid-empty"><i class="ti ti-search-off" aria-hidden="true"></i> Aucune carte trouvée</div>';
        updatePublicCollectionLoadMoreRow(0, 0);
        return;
    }

    grid.innerHTML = page.map(card => renderGridCardHtml(card, {
        detailFn: 'showPublicCardDetail',
        holoEffect: true
    })).join('');
    updatePublicCollectionLoadMoreRow(filtered.length, page.length);
}

function updatePublicCollectionLoadMoreRow(totalCount, shownCount) {
    const row = document.getElementById('public-collection-load-more-row');
    const btn = document.getElementById('public-collection-load-more-btn');
    if (!row || !btn) return;

    const remaining = totalCount - shownCount;
    if (remaining > 0) {
        row.style.display = 'flex';
        btn.textContent = `Charger plus (${remaining} restante${remaining > 1 ? 's' : ''})`;
    } else {
        row.style.display = 'none';
    }
}

// ===== FICHES (lecture seule) =====
// Même fenêtre que nos cartes (card-sheet.js), avec ses cartes ou ses souhaits sur l'étagère. Ni modification, ni prix
// d'achat, ni date : get_cards_public ne les donne pas. Tout vient d'un AUTRE utilisateur : textes échappés.

const publicWishDetails = new Map(); // id TCGdex -> carte TCGdex : ses souhaits n'ont ni type, ni rareté, ni numéro

const isOwnPublicProfile = () => !!(currentUserProfile && viewedPublicProfile && currentUserProfile.id === viewedPublicProfile.id);
const publicCardKey = card => `card-${card.id}`;
const publicWishKey = item => `wish-${item.id}`;
const publicWishNumber = item => publicWishDetails.get(item.tcgdex_id)?.localId || (item.tcgdex_id || '').split('-').pop();

function openPublicShelfItem(key, options) {
    const [kind, id] = key.split('-');
    if (kind === 'card') renderPublicCardDetail(Number(id), options);
    else renderPublicWishDetail(Number(id), options);
}

function showPublicCardDetail(cardId, event) {
    // Les cartes comme la page les montre ; toutes si celle-ci ne passe pas les filtres (ouverte depuis les doublons)
    const filtered = getFilteredSortedPublicCollection();
    const cards = filtered.some(card => card.id === cardId) ? filtered : viewedPublicCards;
    useGuestShelf({
        label: 'Sa collection',
        items: cards.map(card => ({ key: publicCardKey(card), number: card.number, name: card.name, image: card.image || '', missing: null })),
        open: openPublicShelfItem
    });
    runCardDetailMorphTransition(event, () => renderPublicCardDetail(cardId));
}

function showPublicWishlistItemDetail(itemId, event) {
    const items = viewedPublicWishlists.flatMap(list => viewedPublicWishlistItems.filter(item => item.wishlist_id === list.id));
    useGuestShelf({
        label: 'Ses souhaits',
        items: items.map(item => ({ key: publicWishKey(item), number: publicWishNumber(item), name: item.name, image: item.image || '', missing: null })),
        open: openPublicShelfItem
    });
    runCardDetailMorphTransition(event, () => renderPublicWishDetail(itemId));
}

// key : carte ou souhait visé par « Ajouter aux souhaits », sans objet sur son propre profil
function publicActionsHtml(card, key) {
    return `${isOwnPublicProfile() ? '' : missingWishlistButtonHtml(card.tcgdex_id || '', true, `wishPublicCard('${key}')`)}
        <a class="sheet-btn" href="${getCardmarketUrl(card.cardmarket_id, card.name)}" target="_blank" rel="noopener noreferrer">Cardmarket</a>`;
}

function publicOriginHtml(illustrator, number, rarity) {
    const known = rarity && rarity !== 'N/A' ? rarity : '';
    return (illustrator ? sheetFact('Illustrée par', escapeHtml(illustrator)) : '')
        + (number ? sheetFact(known ? 'Numéro et rareté' : 'Numéro', `${escapeHtml(number)}${known ? `, ${escapeHtml(known)} ${getRarityIconHtml(known, 16)}` : ''}`) : '');
}

const publicTypeFact = type => type && type !== 'N/A' ? sheetFact('Type', `${getTypesIconsHtml(type, 20)} ${escapeHtml(type)}`) : '';

function publicImageHtml(card, enter) {
    return sheetImageHtml(card.image, card.name, getGridNoImageHtml(), 'this.outerHTML=getGridNoImageHtml()', enter, card.series_logo || getSeriesLogoUrl(card.tcgdex_id));
}

function buildPublicCardHtml(card, { enter = false } = {}) {
    const quantity = Number(card.quantity || 1);
    const value = Number(card.market_value || 0);
    const condition = CONDITION_LABELS[sanitizeConditionKey(card.condition)];
    return sheetLayoutHtml({
        name: card.name,
        series: card.series || '',
        image: card.image,
        card: publicImageHtml(card, enter),
        price: `<div data-reveal>
                <div class="sheet-price-row"><span class="sheet-value">${formatPrice(value)}</span></div>
                ${quantity > 1 ? `<small>Valeur totale : ${formatPrice(value * quantity)} (×${quantity})</small>` : ''}
            </div>
            ${card.tcgdex_id ? sheetChartHtml() + (card.finish && card.finish !== 'normal' ? otherFinishHint : cardmarketHint) : ''}`,
        origin: publicOriginHtml(card.illustrator, card.number, card.rarity),
        facts: publicTypeFact(card.type)
            + sheetFact('Finition', escapeHtml(getFinishLabel(card.finish) || 'Normale'))
            + (card.condition ? sheetFact('État', `${condition ? `${condition} (${escapeHtml(card.condition)})` : escapeHtml(card.condition)}`) : ''),
        mine: quantity > 1 ? `<div><small>Quantité</small><b>${quantity} exemplaires</b></div>` : '',
        actions: publicActionsHtml(card, publicCardKey(card))
    });
}

function publicWishFactsHtml(item) {
    const list = viewedPublicWishlists.find(l => l.id === item.wishlist_id);
    return publicTypeFact((publicWishDetails.get(item.tcgdex_id)?.types || []).join(', '))
        + (list ? sheetFact('Liste', `${escapeHtml(list.icon || '⭐')} ${escapeHtml(list.name)}`) : '');
}

function publicWishOriginHtml(item) {
    const detail = publicWishDetails.get(item.tcgdex_id);
    return publicOriginHtml(detail?.illustrator, publicWishNumber(item), detail?.rarity);
}

function buildPublicWishHtml(item, { enter = false } = {}) {
    const price = Number(viewedPublicWishlistPriceMap[item.tcgdex_id] || 0);
    return sheetLayoutHtml({
        name: item.name,
        series: item.series || '',
        image: item.image,
        card: publicImageHtml(item, enter),
        price: `<div data-reveal><div class="sheet-price-row">${price > 0 ? `<span class="sheet-value">${formatPrice(price)}</span>` : '<small>Prix non disponible</small>'}</div></div>
            ${item.tcgdex_id ? sheetChartHtml() + cardmarketHint : ''}`,
        origin: publicWishOriginHtml(item),
        facts: publicWishFactsHtml(item),
        mine: '',
        actions: publicActionsHtml(item, publicWishKey(item))
    });
}

function renderPublicCardDetail(cardId, options) {
    const card = viewedPublicCards.find(c => c.id === cardId);
    if (!card) return;
    drawCardSheet(setCardSheetMode(), buildPublicCardHtml(card, options), {
        guestKey: publicCardKey(card), tcgdexId: card.tcgdex_id, setName: card.series, type: card.type, hasChart: !!card.tcgdex_id
    });
}

async function renderPublicWishDetail(itemId, options) {
    const item = viewedPublicWishlistItems.find(i => i.id === itemId);
    if (!item) return;
    const key = publicWishKey(item);
    drawCardSheet(setCardSheetMode(), buildPublicWishHtml(item, options), {
        guestKey: key, tcgdexId: item.tcgdex_id, setName: item.series, type: (publicWishDetails.get(item.tcgdex_id)?.types || []).join(', '), hasChart: !!item.tcgdex_id
    });

    // Type, rareté et illustrateur se posent dès que TCGdex répond
    if (!item.tcgdex_id || publicWishDetails.has(item.tcgdex_id)) return;
    const basic = { id: item.tcgdex_id };
    const detail = await fetchSetCardDetail(basic);
    if (detail === basic) return;
    publicWishDetails.set(item.tcgdex_id, detail);
    if (!isGuestShown(key)) return;
    const modalCard = document.getElementById('card-detail-card');
    modalCard.querySelector('.sheet-facts').innerHTML = publicWishFactsHtml(item);
    modalCard.querySelector('.sheet-origin').innerHTML = publicWishOriginHtml(item);
    const color = getTypeAccentColor((detail.types || []).join(', '));
    if (color) modalCard.style.setProperty('--card-landing-color', color);
}

// Ouvre notre choix de liste avec la carte d'un autre : seulement ce qui sert à un souhait, jamais sa quantité, son état
// ou son identifiant. Le bouton de la fiche se met à jour après l'ajout (refreshMissingCardWish, wishlist.js).
function wishPublicCard(key) {
    const card = viewedPublicCards.find(c => publicCardKey(c) === key) || viewedPublicWishlistItems.find(i => publicWishKey(i) === key);
    if (!card) return;
    const detail = publicWishDetails.get(card.tcgdex_id);
    openWishlistPicker({
        tcgdex_id: card.tcgdex_id || null,
        name: card.name,
        series: card.series,
        number: card.number || publicWishNumber(card),
        rarity: card.rarity || detail?.rarity,
        type: card.type || (detail?.types || []).join(', '),
        image: card.image,
        series_logo: card.series_logo || null,
        cardmarket_id: card.cardmarket_id || null
    });
}

// Rendu des listes de wishlist publiques. Réutilise les classes visuelles de la wishlist propriétaire
// (.wishlist-list-card, .wishlist-thumb-grid, .collection-card wishlist-thumb-card, ...) — purement
// CSS, aucune fonction de modules/wishlist.js appelée. Pattern de navigation identique à l'existant
// (cartes de listes repliables/dépliables au clic sur l'en-tête) plutôt qu'une nouvelle UX : la
// première liste est ouverte par défaut (même comportement que loadWishlists()), les autres au clic.
// Ni renommer/supprimer/déplacer/"Je l'ai !" : uniquement un chevron pour replier/déplier.
function renderPublicWishlistLists() {
    const container = document.getElementById('public-wishlist-lists');
    if (!container) return;

    if (viewedPublicWishlistItems.length === 0) {
        container.innerHTML = '<p class="user-profile-section-placeholder">Cette liste ne contient encore aucune carte.</p>';
        return;
    }

    container.innerHTML = viewedPublicWishlists.map(list => {
        const items = viewedPublicWishlistItems.filter(i => i.wishlist_id === list.id);
        const listValue = items.reduce((sum, i) => sum + (viewedPublicWishlistPriceMap[i.tcgdex_id] || 0), 0);
        const isExpanded = viewedPublicWishlistExpandedIds.has(list.id);
        const icon = list.icon || '⭐';
        const color = sanitizeHexColor(list.color);

        const thumbsHtml = items.map(item => {
            const price = viewedPublicWishlistPriceMap[item.tcgdex_id] || 0;
            return `
                <div class="wishlist-thumb-wrap">
                    <div class="collection-card wishlist-thumb-card" onclick="showPublicWishlistItemDetail(${item.id}, event)" title="${escapeHtml(item.name)}">
                        ${item.image
                            ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" loading="lazy" onerror="this.style.display='none'">`
                            : '<div class="collection-card-noimg"><i class="ti ti-photo-off" aria-hidden="true"></i></div>'
                        }
                        ${price > 0 ? `<div class="price-badge${isHighRarityCard(item.rarity) ? ' price-badge-foil' : ''}">${formatPrice(price)}</div>` : ''}
                        <div class="collection-card-overlay">
                            <div class="collection-card-name">${escapeHtml(item.name)}</div>
                            <div class="collection-card-set">${escapeHtml(item.series || '')}</div>
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        return `
            <div class="wishlist-list-card">
                <div class="wishlist-list-card-header" onclick="togglePublicWishlistSection(${list.id})">
                    <span class="wishlist-list-icon" style="background:${color}22; color:${color};">${escapeHtml(icon)}</span>
                    <div class="wishlist-list-card-title">
                        <span class="wishlist-list-name">${escapeHtml(list.name)}</span>
                        <span class="wishlist-count-badge">${items.length} carte${items.length > 1 ? 's' : ''}</span>
                        ${listValue > 0 ? `<span class="wishlist-list-value">${formatPrice(listValue)}</span>` : ''}
                    </div>
                    <div class="wishlist-list-card-actions">
                        <i class="ti ti-chevron-right wishlist-chevron ${isExpanded ? 'expanded' : ''}" aria-hidden="true"></i>
                    </div>
                </div>
                <div class="wishlist-list-card-body" style="display:${isExpanded ? 'block' : 'none'};">
                    ${items.length === 0
                        ? '<p class="empty-state">Cette liste ne contient encore aucune carte.</p>'
                        : `<div class="wishlist-thumb-grid">${thumbsHtml}</div>`}
                </div>
            </div>
        `;
    }).join('');
}

function togglePublicWishlistSection(listId) {
    if (viewedPublicWishlistExpandedIds.has(listId)) {
        viewedPublicWishlistExpandedIds.delete(listId);
    } else {
        viewedPublicWishlistExpandedIds.add(listId);
    }
    renderPublicWishlistLists();
}

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.viewedPublicProfile = viewedPublicProfile;
window.viewedPublicCards = viewedPublicCards;
window.publicCollectionSort = publicCollectionSort;
window.publicCollectionRarityFilterValues = publicCollectionRarityFilterValues;
window.getUsernameFromHash = getUsernameFromHash;
window.prepareCollectorProfileTransition = prepareCollectorProfileTransition;
window.getPendingCollectorProfileContext = getPendingCollectorProfileContext;
window.loadPublicProfile = loadPublicProfile;
window.renderProfileMatchSection = renderProfileMatchSection;
window.scrollToPublicProfileAnchor = scrollToPublicProfileAnchor;
window.toggleTradeDuplicatesDrawer = toggleTradeDuplicatesDrawer;
window.setPublicCollectionSort = setPublicCollectionSort;
// Appelées par le HTML généré, leur nom étant passé en texte (buildRarityFilterRowHtml, detailFn)
window.setPublicCollectionRarityFilter = setPublicCollectionRarityFilter;
window.showPublicCardDetail = showPublicCardDetail;
window.filterPublicCollectionAndDisplay = filterPublicCollectionAndDisplay;
window.debouncedFilterPublicCollectionAndDisplay = debouncedFilterPublicCollectionAndDisplay;
window.loadMorePublicCollectionCards = loadMorePublicCollectionCards;
window.renderPublicDuplicateCardsHtml = renderPublicDuplicateCardsHtml;
window.wishPublicCard = wishPublicCard;
window.togglePublicWishlistSection = togglePublicWishlistSection;
window.showPublicWishlistItemDetail = showPublicWishlistItemDetail;

export { buildPublicCardHtml, buildPublicWishHtml };
