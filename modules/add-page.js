// Page Chercher (onglet tab-add) : accueil, fiche d'une carte trouvée et étoile des souhaits - Pokémon Tracker
// La recherche et ses résultats sont dans cards.js. Styles : css/add-page.css
// Dépend de : allCollectionCards (tracker.js), cards.js, usePageShelf/openShelfItem (card-sheet.js), getQuickAddDefaults/
// ensureStoredLogosLoaded/wishFromTcgdexCard (progression.js), allWishlists/allWishlistItems/wishlistPriceMap/insertWish/
// removeWishRows/getQuickWishlist/openWishlistPicker (wishlist.js), utils.js

const HOME_WISHES = 12;

// ===== ÉTOILE : METTRE EN SOUHAIT =====

const wishPending = new Map(); // id de carte -> état visé, le temps de l'enregistrement
const freshWishes = new Set(); // souhaits ajoutés depuis cette page : ils se retirent sans confirmation

const wishRows = cardId => allWishlistItems.filter(item => item.tcgdex_id === cardId);
const isWished = cardId => wishPending.get(cardId) ?? wishRows(cardId).length > 0;

function pageWishButtonHtml(cardId) {
    return `<button type="button" class="sheet-btn sheet-wish-toggle" data-page-wish="${escapeHtml(cardId)}"></button>`;
}

function refreshWishStars() {
    document.querySelectorAll('[data-page-wish]').forEach(button => {
        const on = isWished(button.dataset.pageWish);
        if (button.getAttribute('aria-pressed') === String(on)) return;
        button.classList.toggle('is-popping', on && button.hasAttribute('aria-pressed')); // pas au premier affichage
        button.setAttribute('aria-pressed', String(on));
        const label = button.classList.contains('sheet-btn') ? `<span class="sheet-wide">${on ? 'Dans tes souhaits' : 'Ajouter aux souhaits'}</span><span class="wish-short">Souhaits</span>` : '';
        button.innerHTML = `<i class="ti ti-star${on ? '-filled' : ''}" aria-hidden="true"></i>${label}`;
    });
}

async function toggleWish(cardId) {
    if (wishPending.has(cardId)) return;
    const rows = wishRows(cardId);
    if (rows.length > 0 && !rows.every(row => freshWishes.has(row.id))
        && !await showConfirmModal(`Retirer ${rows[0].name} de tes souhaits ?`, 'Retirer')) return;
    if (wishPending.has(cardId)) return;

    // L'étoile répond tout de suite, l'enregistrement suit
    wishPending.set(cardId, rows.length === 0);
    refreshWishStars();
    try {
        if (rows.length > 0) await removeWishRows(rows.map(row => row.id));
        else await addPageWish(cardId);
    } finally {
        wishPending.delete(cardId);
        refreshWishStars();
    }
}

async function addPageWish(cardId) {
    const home = findHomeWish(cardId);
    const card = await loadCatalogueCard(cardId);
    if (!card?.set) {
        showMessage('La carte n\'a pas été ajoutée à tes souhaits, réessaie', 'error');
        return;
    }
    const wish = { ...wishFromTcgdexCard(card), ...(home?.image ? { image: home.image } : {}) };
    rememberCurrentSearch();

    const list = getQuickWishlist();
    if (!list) {
        openWishlistPicker(wish); // plusieurs listes et aucune déjà choisie, ou pas encore de liste
        return;
    }
    const row = await insertWish(wish, list.id);
    if (!row) return;
    freshWishes.add(row.id);
    showMessage(`Ajoutée à ${list.name}`, 'success', allWishlists.length > 1
        ? { label: 'Changer', run: () => openWishlistPicker(wish, { moveId: row.id }) }
        : null);
}

// ===== FICHE D'UNE CARTE =====

const pageCardIds = () => [...document.querySelectorAll('#tab-add [data-card-id]')].filter(el => !el.closest('[hidden]')).map(el => el.dataset.cardId);

// Les cartes que la page montre, pour l'étagère, les flèches et le glissement
function getPageShelf() {
    const owned = new Map(allCollectionCards.map(card => [card.tcgdex_id, card]));
    return pageCardIds().map(id => {
        const row = owned.get(id);
        const wish = row ? null : wishRows(id).find(item => item.id === findHomeWish(id)?.id);
        const card = getCatalogueCard(id) || { id, name: wish?.name || findHomeWish(id)?.name || '?', localId: findHomeWish(id)?.number };
        return {
            key: id,
            number: row?.number || card.localId || '?',
            name: row?.name || card.name,
            image: row?.image || wish?.image || (card.image ? `${card.image}/low.webp` : card._localImage || ''),
            rowId: row?.id,
            wishId: wish?.id,
            missing: row || wish ? null : card
        };
    });
}

function openPageCard(cardId) {
    rememberCurrentSearch();
    usePageShelf({ label: document.getElementById('add-results').hidden ? 'Tes souhaits' : 'Résultats', items: getPageShelf });
    openShelfItem(getPageShelf().find(item => item.key === cardId), true);
}

// Départ de la fenêtre d'ajout ouverte depuis une fiche de cette page (progression.js)
function getAddPageDefaults(card) {
    const price = getSearchResultPrice(card);
    return { ...getQuickAddDefaults(), quantity: 1, date: null, prefillPrice: price > 0 ? price.toFixed(2) : '' };
}

// ===== ACCUEIL DE LA PAGE =====

let homeHtml = '';
let homeWishes = [];
let homeSets = null;

const findHomeWish = cardId => (document.getElementById('add-home').hidden ? null : homeWishes.find(wish => wish.tcgdex_id === cardId) || null);

// Souhaits pas encore possédés, les plus récents d'abord, une fois chacun
function pickHomeWishes(items, collection, limit = HOME_WISHES) {
    const skip = new Set(collection.map(card => card.tcgdex_id));
    return items.filter(item => {
        if (!item.tcgdex_id || skip.has(item.tcgdex_id)) return false;
        skip.add(item.tcgdex_id);
        return true;
    }).slice(0, limit);
}

function addHomeHtml() {
    const recent = getRecentCatalogueSearches();
    const sets = homeSets === null
        ? Array.from({ length: 6 }, () => '<span class="add-set skeleton"></span>').join('')
        : homeSets.map(set => `<button type="button" class="add-set" data-open-set="${escapeHtml(set.id)}" data-name="${escapeHtml(set.name)}">${catalogueSetLogoHtml(set.id, set.name, set.logo)}</button>`).join('');
    const wishes = homeWishes.map(wish => catalogueItemHtml({
        id: wish.tcgdex_id, name: wish.name, image: wish.image, place: `n° ${wish.number}, ${wish.series}`,
        price: wishlistPriceMap[wish.tcgdex_id] || 0, cardmarketId: wish.cardmarket_id
    })).join('');
    return `
        ${recent.length > 0 ? `<div class="add-recent" aria-label="Recherches récentes">${recent.map(term => `<button type="button" data-recent="${escapeHtml(term)}">${escapeHtml(term)}</button>`).join('')}</div>` : ''}
        ${sets ? `<h2>Dernières extensions</h2><div class="add-sets">${sets}</div>` : ''}
        ${wishes ? `<div class="add-home-title"><h2>Tu les cherches</h2><a href="#/wishlist">Mes souhaits</a></div><div class="add-grid">${wishes}</div>` : ''}`;
}

async function renderAddHome() {
    const root = document.getElementById('add-home');
    const draw = () => {
        const html = addHomeHtml();
        if (html !== homeHtml) root.innerHTML = homeHtml = html; // identique : ne pas recréer les images
        refreshOwnedBadges();
        refreshWishStars();
    };
    homeWishes = pickHomeWishes(allWishlistItems, allCollectionCards);
    draw();
    if (homeSets?.length) return;
    await ensureStoredLogosLoaded().catch(() => {});
    homeSets = await getLatestCatalogueSets(); // vide si TCGdex ne répond pas : réessayé à la prochaine visite
    draw();
}

// À chaque arrivée sur la page (tracker.js)
function openAddPage() {
    freshWishes.clear();
    const input = document.getElementById('card-search');
    if (!input.value.trim()) renderAddHome();
    refreshWishStars();
    // Au téléphone, le clavier cacherait la page
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) input.focus({ preventScroll: true });
    if (window.matchMedia('(min-width: 769px)').matches) input.placeholder = 'Un nom, une extension, un illustrateur ou un numéro (25/165)';
}

// La recherche qui a mené à une carte mérite d'être retrouvée, pas chaque mot tapé en route
function rememberCurrentSearch() {
    const term = document.getElementById('card-search').value.trim();
    if (term.length >= 2 && !document.getElementById('add-results').hidden) recordRecentCatalogueSearch(term);
}

document.addEventListener('click', event => {
    const target = event.target.closest?.('#tab-add button, #tab-add [data-price-link], [data-page-wish]');
    if (!target) return;
    const { dataset } = target;
    const input = document.getElementById('card-search');
    if (dataset.pageWish) toggleWish(dataset.pageWish);
    else if ('priceLink' in dataset) rememberCurrentSearch(); // le lien s'ouvre tout seul
    else if ('cardOpen' in dataset) openPageCard(target.closest('[data-card-id]').dataset.cardId);
    else if (dataset.recent) runSuggestedCatalogueSearch(dataset.recent);
    else if (dataset.openSet) {
        input.value = dataset.name;
        searchCards({ recordHistory: false, setId: dataset.openSet });
        window.scrollTo({ top: 0 });
    } else if ('clearSearch' in dataset) {
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
    }
});

// Faire défiler les cartes range le clavier : il cachait la moitié des résultats
document.addEventListener('touchmove', event => {
    const input = document.getElementById('card-search');
    if (document.activeElement === input && event.target.closest?.('#add-results, #add-home')) input.blur();
}, { passive: true });

window.renderAddHome = renderAddHome;
window.refreshWishStars = refreshWishStars;
window.pageWishButtonHtml = pageWishButtonHtml;
window.openAddPage = openAddPage;
window.getAddPageDefaults = getAddPageDefaults;

// Export pour les tests unitaires (Vitest) uniquement.
export { toggleWish, openPageCard, getPageShelf, pickHomeWishes };
