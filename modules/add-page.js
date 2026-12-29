// Page Ajouter : accueil, ajout en un geste (« + ») et comptoir des cartes ajoutées - Pokémon Tracker
// La recherche et ses résultats sont dans cards.js. Styles : css/add-page.css
// Dépend de : supabaseClient/allCollectionCards/performCardAdd/applyCollectionChange (tracker.js), recordValueSnapshot
// (stats.js), cards.js, getQuickAddDefaults/loadAddCardModal/getSetOwnedCount/getSetTotalCount/celebrateSetComplete/
// ensureStoredLogosLoaded (progression.js), allWishlistItems/wishlistPriceMap/renderWishlistsUI (wishlist.js), utils.js
// Etat possédé : trayEntries (cartes ajoutées depuis l'arrivée sur la page), mode d'obtention du « + »

const ADD_HOW_KEY = 'addPageHow'; // 'pack' ou 'achat', gardé d'une fois sur l'autre
const TRAY_FAN_SIZE = 8;
const HOME_WISHES = 12;

// ===== CE QUE LE « + » ENREGISTRE =====

function getAddHow() {
    return (localStorage.getItem(ADD_HOW_KEY) || getQuickAddDefaults().acquisitionType) === 'achat' ? 'achat' : 'pack';
}

function setAddHow(how) {
    localStorage.setItem(ADD_HOW_KEY, how);
    renderAddHow();
}

function renderAddHow() {
    const how = getAddHow();
    document.querySelectorAll('[data-add-how]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.addHow === how)));
    document.getElementById('add-how-hint').hidden = how !== 'achat';
}

// Finition la plus courante de la carte. Achetée : au prix du marché, comme la fenêtre d'ajout le propose.
function getPlusValues(card, how, condition) {
    const finishes = buildFinishOptionsFromCard(card).map(option => option.value);
    const finish = finishes.includes('normal') ? 'normal' : finishes[0] || 'normal';
    const price = getMarketValueForFinish(card, finish) || 0;
    return { condition, quantity: 1, acquisitionType: how, purchasePrice: how === 'pack' ? 0 : price, finish, price };
}

// Départ de la fenêtre d'ajout ouverte depuis cette page (progression.js)
function getAddPageDefaults(card) {
    const price = getSearchResultPrice(card);
    return { ...getQuickAddDefaults(), quantity: 1, acquisitionType: getAddHow(), date: null, prefillPrice: price > 0 ? price.toFixed(2) : '' };
}

// ===== COMPTOIR =====

let trayEntries = []; // { cardId, name, image, price, quantity, rowId, before }, la plus récente à la fin
let trayQueue = Promise.resolve(); // un enregistrement à la fois : deux touches rapides feraient deux lignes
let trayPending = 0;

function queueTrayTask(task) {
    trayPending++;
    trayQueue = trayQueue.then(task).catch(error => console.error(error)).then(async () => {
        trayPending--;
        if (trayPending === 0) await recordValueSnapshot();
    }).catch(error => console.error(error));
    return trayQueue;
}

// À appeler avant applyCollectionChange() : on garde la ligne d'avant, pour pouvoir revenir en arrière
function linkTrayEntry(entry, row) {
    entry.rowId = row.id;
    entry.before = allCollectionCards.find(card => card.id === row.id) || null;
}

function plusCard(cardId) {
    const wish = findHomeWish(cardId);
    const known = getCatalogueCard(cardId);
    const how = getAddHow();
    const entry = {
        cardId,
        name: known?.name || wish?.name || '',
        image: wish?.image || (known?.image ? `${known.image}/high.webp` : known?._localImage || ''),
        price: known ? getSearchResultPrice(known) : wishlistPriceMap[cardId] || 0,
        quantity: 1
    };
    trayEntries.push(entry);
    renderTray();
    rememberCurrentSearch();

    // Le compteur et le comptoir répondent tout de suite, l'enregistrement suit
    return queueTrayTask(async () => {
        if (entry.removed) return;
        const setId = getSetIdFromTcgdexId(cardId);
        const ownedBefore = getSetOwnedCount(setId);
        let row;
        try {
            const card = await loadCatalogueCard(cardId);
            if (!card?.set) throw new Error(`Fiche indisponible : ${cardId}`);
            const { price, ...values } = getPlusValues(card, how, getQuickAddDefaults().condition || 'NM');
            // Photo mise par l'utilisateur sur son souhait : reprise telle quelle
            const customImage = wish?.image?.includes('/storage/v1/object/public/card-images/') ? wish.image : card._localImage || null;
            row = (await performCardAdd(card, { ...values, customImage, customDate: null })).row;
            entry.price = price;
            if (row) linkTrayEntry(entry, row);
        } catch (error) {
            trayEntries = trayEntries.filter(other => other !== entry);
            renderTray();
            showMessage(`${entry.name || 'La carte'} n'a pas été ajoutée, réessaie`, 'error');
            throw error;
        }
        renderTray();
        await applyCollectionChange({ saved: [row] });
        if (allWishlistItems.some(item => item.tcgdex_id === cardId)) renderWishlistsUI(); // le souhait est marqué comme possédé
        const total = getSetTotalCount(setId);
        if (total > 0 && ownedBefore < total && getSetOwnedCount(setId) >= total) celebrateSetComplete(setId);
    });
}

// Carte ajoutée depuis la fenêtre ouverte sur cette page (progression.js), avant applyCollectionChange()
function putOnTray(card, quantity, row, finish) {
    const entry = { cardId: card.id, name: card.name, image: row.image || '', price: getMarketValueForFinish(card, finish) || 0, quantity };
    linkTrayEntry(entry, row);
    trayEntries.push(entry);
    renderTray();
    rememberCurrentSearch();
}

// Ce qu'il faut écrire pour défaire un ajout : null si la ligne doit disparaître
function getTrayUndo(row, entry) {
    const quantity = Number(row.quantity || 1) - entry.quantity;
    if (quantity <= 0) return null;
    const { before } = entry;
    // Le prix payé était une moyenne avec la nouvelle carte. S'il y a eu d'autres changements depuis, on n'y touche pas.
    if (!before || Number(before.quantity || 1) !== quantity) return { quantity };
    return { quantity, purchase_price: before.purchase_price, acquisition_type: before.acquisition_type };
}

function undoLastTrayCard() {
    const entry = trayEntries.pop();
    if (!entry) return;
    entry.removed = true;
    renderTray();

    return queueTrayTask(async () => {
        const row = entry.rowId && allCollectionCards.find(card => card.id === entry.rowId);
        if (!row) return; // pas encore enregistrée, ou déjà supprimée ailleurs
        const payload = getTrayUndo(row, entry);
        const cards = supabaseClient.from('cards');
        const { data, error } = await (payload ? cards.update(payload) : cards.delete()).eq('id', row.id).select();
        if (error) {
            entry.removed = false;
            trayEntries.push(entry);
            renderTray();
            showMessage(`${entry.name} n'a pas été enlevée, réessaie`, 'error');
            throw error;
        }
        await applyCollectionChange(payload ? { saved: data } : { removed: [row.id] });
    });
}

function renderTray() {
    const tray = document.getElementById('add-tray');
    const count = trayEntries.reduce((sum, entry) => sum + entry.quantity, 0);
    const value = trayEntries.reduce((sum, entry) => sum + entry.price * entry.quantity, 0);
    tray.hidden = count === 0;
    document.body.classList.toggle('has-add-tray', count > 0);
    refreshAddCounters();
    if (count === 0) return;

    if (!tray.firstElementChild) {
        tray.innerHTML = `
            <div class="add-tray-fan" aria-hidden="true"></div>
            <p role="status"><strong></strong><small></small></p>
            <button type="button" data-tray-undo>Enlever<span>la dernière</span></button>`;
    }
    // Seules les nouvelles cartes sont créées : les autres ne rejouent pas leur arrivée
    const fan = tray.querySelector('.add-tray-fan');
    const shown = trayEntries.slice(-TRAY_FAN_SIZE);
    [...fan.children].forEach(el => { if (!shown.includes(el.entry)) el.remove(); });
    shown.forEach((entry, i) => {
        if (fan.children[i]?.entry === entry) return;
        const el = document.createElement(entry.image ? 'img' : 'span');
        if (entry.image) Object.assign(el, { src: entry.image, alt: '' });
        el.entry = entry;
        fan.insertBefore(el, fan.children[i] || null);
    });
    tray.querySelector('strong').textContent = `${plural(count, 'carte')} ajoutée${count > 1 ? 's' : ''}`;
    tray.querySelector('small').textContent = value > 0 ? formatPrice(value) : '';
}

// « + » devient « +2 » sur les cartes posées au comptoir
function refreshAddCounters() {
    const counts = new Map();
    trayEntries.forEach(entry => counts.set(entry.cardId, (counts.get(entry.cardId) || 0) + entry.quantity));
    document.querySelectorAll('#tab-add .add-item-plus').forEach(button => {
        const count = counts.get(button.closest('[data-card-id]').dataset.cardId) || 0;
        const text = count ? `+${count}` : '+';
        if (button.textContent !== text) button.textContent = text;
        button.classList.toggle('is-added', count > 0);
    });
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
        id: wish.tcgdex_id, name: wish.name, image: wish.image, place: `n° ${wish.number}, ${wish.series}`, price: wishlistPriceMap[wish.tcgdex_id] || 0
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
        refreshAddCounters();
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
    if (trayPending === 0) trayEntries = [];
    renderTray();
    renderAddHow();
    const input = document.getElementById('card-search');
    if (!input.value.trim()) renderAddHome();
    // Au téléphone, le clavier cacherait la page
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) input.focus({ preventScroll: true });
    if (window.matchMedia('(min-width: 769px)').matches) input.placeholder = 'Un nom, une extension, un illustrateur ou un numéro (25/165)';
}

// La recherche qui a mené à une carte mérite d'être retrouvée, pas chaque mot tapé en route
function rememberCurrentSearch() {
    const term = document.getElementById('card-search').value.trim();
    if (term.length >= 2 && !document.getElementById('add-results').hidden) recordRecentCatalogueSearch(term);
}

// ===== FENÊTRE D'AJOUT =====

function pageCard(cardId) {
    const wish = findHomeWish(cardId);
    const card = getCatalogueCard(cardId) || { id: cardId, name: wish?.name, localId: wish?.number };
    return wish ? { ...card, wish } : card;
}

function openPageCard(cardId) {
    const card = pageCard(cardId);
    loadAddCardModal(card, { fromPage: true, wish: card.wish || null });
}

// Voisine dans la page, pour précédente, suivante et le glissement
function addPageSibling(cardId, direction) {
    const ids = [...document.querySelectorAll('#tab-add [data-card-id]')].filter(el => !el.closest('[hidden]')).map(el => el.dataset.cardId);
    const index = ids.indexOf(cardId);
    return index !== -1 && ids[index + direction] ? pageCard(ids[index + direction]) : null;
}

document.addEventListener('click', event => {
    const button = event.target.closest?.('#tab-add button, #add-tray button');
    if (!button) return;
    const { dataset } = button;
    const cardId = button.closest('[data-card-id]')?.dataset.cardId;
    const input = document.getElementById('card-search');
    if ('cardAdd' in dataset) plusCard(cardId);
    else if ('cardOpen' in dataset) openPageCard(cardId);
    else if ('trayUndo' in dataset) undoLastTrayCard();
    else if (dataset.addHow) setAddHow(dataset.addHow);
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
window.refreshAddCounters = refreshAddCounters;
window.openAddPage = openAddPage;
window.getAddPageDefaults = getAddPageDefaults;
window.putOnTray = putOnTray;
window.addPageSibling = addPageSibling;
window.trayIdle = () => trayQueue;

// Export pour les tests unitaires (Vitest) uniquement.
export { plusCard, undoLastTrayCard, putOnTray, getTrayUndo, pickHomeWishes, renderTray };
