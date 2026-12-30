// Profil public (Phase 3) - Pokémon Tracker
// Dépend de: supabaseClient (tracker.js), escapeHtml/sortRaritiesByTier/buildRarityFilterRowHtml/
// getRarityGroupKey/getRarityIconHtml/renderFinishBadge/getTypesIconsHtml/getCardmarketUrl (utils.js),
// initHoloGridEffect/runCardDetailMorphTransition (card-grid-renderer.js), profileAvatarHtml/getProfileBestImages (profile.js), getDuplicateCardsWithQuantity (collection.js) —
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
// profileMatchesB, publicProfileTab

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
// Doublons à l'échange (V1 simplifiée, cf audit du 2026-08-12) : dérivés à 100% de viewedPublicCards
// via getDuplicateCardsWithQuantity (modules/collection.js, même définition métier que le filtre
// "Doublons" de la Collection propriétaire — pas de deuxième définition). Aucune donnée persistée,
// aucune requête dédiée. profileDuplicateMatches = doublons du profil consulté qui sont dans MA
// wishlist (allWishlistItems), calculé via computeWishlistMatch existant (modules/collector-match.js)
// en substituant quantity par duplicateQuantity — le principe "1 exemplaire principal + N doublons"
// s'applique aussi au matching (cf audit : 3 possédées = 2 potentiellement échangeables, pas 3).
let viewedPublicDuplicateCards = [];
let profileDuplicateMatches = [];

// Ses doubles qui ne sont pas dans mes souhaits, repliés sous les échanges possibles
let tradeDuplicatesDrawerExpanded = false;

let publicProfileTab = 'collection'; // onglet ouvert : 'collection', 'wishes' ou 'trade'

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

function renderPublicProfileNotFound(container) {
    container.innerHTML = `
        <div class="public-empty">
            <i class="ti ti-user-question" aria-hidden="true"></i>
            <p>Profil introuvable ou privé</p>
        </div>
    `;
}

function renderPublicProfileError(container) {
    container.innerHTML = `
        <div class="public-empty">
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
function prepareCollectorProfileTransition(targetHash, profile, tab = 'collection') {
    pendingCollectorProfileContext = { targetHash, profile, tab };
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

// La carte de collectionneur, comme dans « Mon profil » (profile-sheet.css). Sans les chiffres tant qu'ils ne sont pas
// chargés : c'est aussi ce qui s'affiche dès qu'on touche quelqu'un dans la liste.
function publicProfileCardHtml(profile) {
    const name = profile.pseudo || profile.username;
    const counts = [
        profile.collection_visible ? `<b>${profile.cardCount}</b> carte${profile.cardCount > 1 ? 's' : ''}` : '',
        profile.wishlist_visible ? `<b>${profile.wishlistCount}</b> souhait${profile.wishlistCount > 1 ? 's' : ''}` : ''
    ].filter(Boolean).join(', ');
    const since = profile.created_at ? new Date(profile.created_at).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }) : '';
    return `
        <a class="public-back" href="#/collectors"><i class="ti ti-chevron-left" aria-hidden="true"></i>Collectionneurs</a>
        <div class="profile-card">
            <div class="profile-card-avatar">${profileAvatarHtml(profile, 104)}</div>
            <div class="profile-card-text">
                <h2 style="--length:${name.length}">${escapeHtml(name)}</h2>
                ${counts ? `<p>${counts}</p>` : ''}
                ${profile.collectionValue > 0 ? `<p><b>${formatPrice(profile.collectionValue)}</b> de cartes</p>` : ''}
                ${since ? `<p><span class="is-long">Collectionne depuis</span><span class="is-short">Depuis</span> ${since}</p>` : ''}
            </div>
            <div class="profile-card-fan" aria-hidden="true">${getProfileBestImages(viewedPublicCards).map(src => `<img src="${escapeHtml(src)}" alt="" onerror="this.remove()">`).join('')}</div>
        </div>`;
}

function renderPublicProfileEntryShell(container, profile) {
    container.innerHTML = `${publicProfileCardHtml(profile)}<p class="public-empty">Chargement…</p>`;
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
    profileMatchesB = [];
    viewedPublicDuplicateCards = [];
    profileDuplicateMatches = [];
    tradeDuplicatesDrawerExpanded = false;

    if (!username) {
        pendingCollectorProfileContext = null; // jamais laissé traîner si la route finit sans username valide
        renderPublicProfileNotFound(container);
        return;
    }

    // VT4 : contexte Collecteur consommé ici, une seule fois, qu'il soit utilisé ou non ci-dessous.
    const shellCtx = getPendingCollectorProfileContext(window.location.hash);
    pendingCollectorProfileContext = null;

    publicProfileTab = shellCtx?.tab || 'collection';
    if (shellCtx) {
        renderPublicProfileEntryShell(container, shellCtx.profile);
    } else {
        container.innerHTML = '<p class="public-empty">Chargement…</p>';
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

function publicTabsHtml() {
    const trades = profileDuplicateMatches.length + profileMatchesB.length;
    const tab = (id, label) => `<button type="button" data-tab="${id}" onclick="showPublicProfileTab('${id}')">${label}</button>`;
    return tab('collection', 'Collection') + tab('wishes', 'Souhaits')
        + (isOwnPublicProfile() ? '' : tab('trade', `Échange${trades ? `<em>${trades}</em>` : ''}`));
}

function renderPublicProfileShell(container, profile) {
    const locked = text => `<p class="public-empty"><i class="ti ti-lock" aria-hidden="true"></i>${text}</p>`;
    // Sa collection est privée mais pas ses souhaits : autant ouvrir sur ce qui se voit
    if (publicProfileTab === 'collection' && !profile.collection_visible && profile.wishlist_visible) publicProfileTab = 'wishes';

    container.innerHTML = `
        ${publicProfileCardHtml(profile)}
        <div class="collection-bar public-bar">
            <div class="collection-views" role="group" aria-label="Ce que tu regardes">${publicTabsHtml()}</div>
            ${profile.collection_visible ? `
                <div class="public-tools" id="public-tools">
                    <div class="collection-search input-with-icon">
                        <i class="ti ti-search" aria-hidden="true"></i>
                        <input type="search" id="public-collection-search" placeholder="Chercher" aria-label="Chercher une carte" oninput="debouncedFilterPublicCollectionAndDisplay()">
                    </div>
                    <label class="collection-sort">
                        <select aria-label="Trier" onchange="setPublicCollectionSort(this.value)">
                            <option value="value-desc">Plus chères</option>
                            <option value="value-asc">Moins chères</option>
                            <option value="name-asc">Nom</option>
                            <option value="series-asc">Série</option>
                        </select>
                        <i class="ti ti-chevron-down" aria-hidden="true"></i>
                    </label>
                    <button type="button" class="collection-tool" id="public-filters-btn" onclick="togglePublicFilters()" aria-expanded="false" aria-controls="public-filters" aria-label="Filtres"><i class="ti ti-adjustments-horizontal" aria-hidden="true"></i><span>Filtres</span></button>
                </div>` : ''}
        </div>

        <div data-pane="collection">${profile.collection_visible ? `
            <div class="public-filters" id="public-filters" hidden>
                <select id="public-collection-series-filter" aria-label="Série" onchange="filterPublicCollectionAndDisplay()"></select>
                <div class="rarity-filter-row" id="public-collection-rarity-row"></div>
            </div>
            <div class="public-grid" id="public-collection-grid"></div>
            <div class="load-more-row" id="public-collection-load-more-row" style="display: none;">
                <button class="filter-toggle-btn" id="public-collection-load-more-btn" onclick="loadMorePublicCollectionCards()"></button>
            </div>` : locked('Cette collection est privée.')}
        </div>
        <div data-pane="wishes">${profile.wishlist_visible ? publicWishesHtml() : locked('Ces souhaits sont privés.')}</div>
        <div data-pane="trade">${isOwnPublicProfile() ? '' : publicTradeHtml(profile)}</div>
    `;

    initHoloGridEffect(container);
    if (profile.collection_visible) {
        populatePublicCollectionSeriesFilter();
        renderPublicCollectionRarityRow();
        renderPublicCollectionGrid();
    }
    showPublicProfileTab(publicProfileTab);
}

function showPublicProfileTab(tab) {
    publicProfileTab = tab;
    const container = document.getElementById('user-profile-content');
    container.querySelectorAll('[data-pane]').forEach(pane => { pane.hidden = pane.dataset.pane !== tab; });
    container.querySelectorAll('[data-tab]').forEach(button => {
        button.classList.toggle('active', button.dataset.tab === tab);
        button.setAttribute('aria-pressed', button.dataset.tab === tab);
    });
    const tools = document.getElementById('public-tools');
    if (tools) tools.hidden = tab !== 'collection';
}

function togglePublicFilters() {
    const panel = document.getElementById('public-filters');
    panel.hidden = !panel.hidden;
    document.getElementById('public-filters-btn').setAttribute('aria-expanded', !panel.hidden);
}

// Une carte, avec son numéro et son prix dessous : la même dans les trois onglets. open : appel fait au toucher,
// construit avec un identifiant numérique, jamais avec un texte de l'autre compte.
function publicTileHtml({ image, name, number, price, quantity = 1, condition, finish }, open) {
    const state = condition && condition.toLowerCase() !== 'nm' ? condition : ''; // « NM » est le cas courant
    return `
        <button type="button" class="public-tile" onclick="${open}" title="${escapeHtml(name)}">
            <span class="collection-card collection-card-holo">
                ${image ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(name)}" loading="lazy" onerror="this.outerHTML=getGridNoImageHtml()">` : getGridNoImageHtml()}
                <span class="collection-card-holo-sheen"></span><span class="collection-card-holo-glare"></span>
                ${quantity > 1 ? `<span class="qty-badge">×${quantity}</span>` : ''}
            </span>
            <span class="public-tile-info">
                <span>${escapeHtml([number, state].filter(Boolean).join(', '))} ${renderFinishBadge(finish, 'condition-badge-grid finish-badge', 12)}</span>
                ${price > 0 ? `<b>${formatPrice(price)}</b>` : ''}
            </span>
        </button>`;
}

const publicOwnedTileHtml = (card, quantity) => publicTileHtml({ ...card, quantity, price: Number(card.market_value || 0) }, `showPublicCardDetail(${Number(card.id)}, event)`);

function publicTradeHtml(profile) {
    const name = escapeHtml(profile.pseudo || profile.username);
    const others = getRemainingTradeDuplicates();
    const block = (title, text, tiles) => `<section><h2>${title}</h2><p>${text}</p><div class="public-grid">${tiles}</div></section>`;
    const tiles = (matches, open) => matches.map(m => publicTileHtml({ ...m, quantity: m.ownedQty, price: m.market_value }, open(m))).join('');
    const mine = profileDuplicateMatches.length ? block('Pour toi', 'Ses doubles qui sont dans tes souhaits', tiles(profileDuplicateMatches, m => `showPublicCardDetail(${Number(m.ownedCardId)}, event)`)) : '';
    const theirs = profileMatchesB.length ? block(`Pour ${name}`, 'Tes doubles qui sont dans ses souhaits', tiles(profileMatchesB, m => `showPublicWishlistItemDetail(${Number(m.wishlistItemId)}, event)`)) : '';
    return `
        ${mine || theirs
            ? `<div class="public-trades">${mine}${theirs}</div>`
            : `<p class="public-empty"><i class="ti ti-repeat" aria-hidden="true"></i>Pas encore d'échange possible avec ${name}. Mets en souhait les cartes que tu cherches, elles apparaîtront ici si ${name} les a en double.</p>`}
        <div id="public-duplicates">${renderTradeDuplicatesDrawer(others)}</div>`;
}

function getRemainingTradeDuplicates() {
    const matchedOwnedCardIds = new Set(profileDuplicateMatches.map(m => m.ownedCardId));
    return viewedPublicDuplicateCards.filter(c => !matchedOwnedCardIds.has(c.id));
}

function renderTradeDuplicatesDrawer(cards) {
    if (cards.length === 0) return '';
    const many = cards.length > 1;
    return `
        <button type="button" class="public-more" onclick="toggleTradeDuplicatesDrawer()" aria-expanded="${tradeDuplicatesDrawerExpanded}">
            ${tradeDuplicatesDrawerExpanded ? 'Masquer ses autres doubles' : `Voir ${many ? `ses ${cards.length} autres doubles` : 'son autre double'}`}
        </button>
        ${tradeDuplicatesDrawerExpanded ? `<div class="public-grid">${cards.map(card => publicOwnedTileHtml(card, card.duplicateQuantity)).join('')}</div>` : ''}`;
}

function toggleTradeDuplicatesDrawer() {
    tradeDuplicatesDrawerExpanded = !tradeDuplicatesDrawerExpanded;
    document.getElementById('public-duplicates').innerHTML = renderTradeDuplicatesDrawer(getRemainingTradeDuplicates());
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
            m.number = src.number;
            m.market_value = Number(src.market_value) || 0;
        }
    });
    matches.sort((a, b) => (b.market_value || 0) - (a.market_value || 0));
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
            sorted.sort((a, b) => Number(a.market_value || 0) - Number(b.market_value || 0));
            break;
        case 'name-asc':
            sorted.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'fr'));
            break;
        case 'series-asc':
            sorted.sort((a, b) => (a.series || '').localeCompare(b.series || '', 'fr'));
            break;
        case 'value-desc':
        default:
            sorted.sort((a, b) => Number(b.market_value || 0) - Number(a.market_value || 0));
    }
    return sorted;
}

function renderPublicCollectionGrid() {
    const grid = document.getElementById('public-collection-grid');
    if (!grid) return;

    const filtering = publicCollectionRarityFilterValues.size > 0 || !!document.getElementById('public-collection-series-filter')?.value;
    document.getElementById('public-filters-btn')?.classList.toggle('active', filtering);

    const filtered = getFilteredSortedPublicCollection();
    const page = filtered.slice(0, publicCollectionDisplayLimit);

    if (filtered.length === 0) {
        grid.innerHTML = '<p class="public-empty">Aucune carte trouvée.</p>';
        updatePublicCollectionLoadMoreRow(0, 0);
        return;
    }

    grid.innerHTML = page.map(card => publicOwnedTileHtml(card, Number(card.quantity || 1))).join('');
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

// Ses listes l'une sous l'autre, toutes ouvertes
function publicWishesHtml() {
    const lists = viewedPublicWishlists
        .map(list => ({ list, items: viewedPublicWishlistItems.filter(item => item.wishlist_id === list.id) }))
        .filter(({ items }) => items.length > 0);
    if (lists.length === 0) return '<p class="public-empty">Aucun souhait pour l\'instant.</p>';

    const priceOf = item => viewedPublicWishlistPriceMap[item.tcgdex_id] || 0;
    return lists.map(({ list, items }) => {
        const value = items.reduce((sum, item) => sum + priceOf(item), 0);
        return `
            <div class="collectors-title-row">
                <h2>${escapeHtml(list.icon || '⭐')} ${escapeHtml(list.name)}</h2>
                <span>${items.length} carte${items.length > 1 ? 's' : ''}${value > 0 ? `, ${formatPrice(value)}` : ''}</span>
            </div>
            <div class="public-grid">${items.map(item => publicTileHtml({ image: item.image, name: item.name, number: publicWishNumber(item), price: priceOf(item) }, `showPublicWishlistItemDetail(${Number(item.id)}, event)`)).join('')}</div>`;
    }).join('');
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
window.showPublicProfileTab = showPublicProfileTab;
window.togglePublicFilters = togglePublicFilters;
window.toggleTradeDuplicatesDrawer = toggleTradeDuplicatesDrawer;
window.setPublicCollectionSort = setPublicCollectionSort;
// Appelées par le HTML généré, leur nom étant passé en texte (buildRarityFilterRowHtml, detailFn)
window.setPublicCollectionRarityFilter = setPublicCollectionRarityFilter;
window.showPublicCardDetail = showPublicCardDetail;
window.filterPublicCollectionAndDisplay = filterPublicCollectionAndDisplay;
window.debouncedFilterPublicCollectionAndDisplay = debouncedFilterPublicCollectionAndDisplay;
window.loadMorePublicCollectionCards = loadMorePublicCollectionCards;
window.wishPublicCard = wishPublicCard;
window.showPublicWishlistItemDetail = showPublicWishlistItemDetail;

export { buildPublicCardHtml, buildPublicWishHtml, loadPublicProfile };
