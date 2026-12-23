// Historique des boosters - Pokémon Tracker
// #/booster/historique (liste) et #/booster/historique/<id> (une ouverture), plus le formulaire de provenance
// partagé avec le bilan du tirage.
// Dépend de : boosterHeader/boosterImage/findBoosterSet/boosterPlural/boosterHash (booster.js),
// fetchAllRows (import-export.js), showConfirmModal (ui.js), supabaseClient (tracker.js), utils.js
// Etat possédé : ouvertures chargées, provenance en cours de saisie par extension, filtres de la liste

const BOOSTER_SOURCES = {
    single: { label: 'Booster seul' },
    etb: { label: 'ETB', name: 'ex. ETB 151', inside: 9 },
    coffret: { label: 'Coffret', name: 'ex. Coffret Dracaufeu', inside: 4 },
    upc: { label: 'UPC', name: 'ex. UPC Mew', inside: 16 },
    display: { label: 'Display', name: 'ex. Display Nuit Noire', inside: 36 },
    autre: { label: 'Autre', name: 'ex. tripack, lot, cadeau', inside: 3 }
};
const BOOSTER_MAX_COUNT = 999;

let boosterOpenings = null; // null tant que la base n'a pas répondu
let boosterOpeningsLoading = null;
const boosterOrigins = new Map(); // setId -> provenance saisie dans le bilan
let boosterOriginForm = null; // { container, origin, currentId, onChange } : formulaire affiché
let boosterHistorySet = 'all';
let boosterHistorySource = 'all';

// ===== CALCULS =====

const newBoosterOrigin = () => ({ source: 'single', product_id: null, product_name: '', product_price: null, product_boosters: null, boosters: 1, joined: false });

// crypto.randomUUID n'existe pas hors contexte sécurisé (site servi en http, certaines webviews)
function newBoosterId() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function parseBoosterPrice(value) {
    const price = Number.parseFloat(String(value).replace(/\s/g, '').replace(',', '.'));
    return price > 0 && price < 100000 ? Math.round(price * 100) / 100 : null;
}

function parseBoosterCount(value) {
    const count = Number.parseInt(value, 10);
    return count >= 1 && count <= BOOSTER_MAX_COUNT ? count : null;
}

// Prix payé pour cette ouverture : tout le prix, ou la part des boosters ouverts s'ils viennent d'un produit
// plus grand. null = inconnu (jamais 0, qui ferait passer le booster pour gratuit).
function getBoosterPaid({ source, product_price: price, product_boosters: inside, boosters }) {
    if (price === null || price === undefined || price === '') return null;
    if (source === 'single' || (source === 'autre' && !inside)) return Number(price);
    return inside ? (Number(price) * boosters) / inside : null;
}

const getBoosterSourceName = opening => opening.product_name || BOOSTER_SOURCES[opening.source]?.label || '';

// Produits entamés : il y reste des boosters. exceptProductId évite de proposer à une ouverture son propre produit.
function getStartedBoosterProducts(openings, exceptProductId = null) {
    const products = new Map();
    [...openings].sort((a, b) => new Date(b.opened_at) - new Date(a.opened_at)).forEach(opening => {
        if (!opening.product_id || !opening.product_boosters || opening.product_id === exceptProductId) return;
        if (!products.has(opening.product_id)) products.set(opening.product_id, { ...opening, left: opening.product_boosters });
        products.get(opening.product_id).left -= opening.boosters;
    });
    return [...products.values()].filter(product => product.left > 0);
}

function summarizeBoosterOpenings(openings) {
    const summary = { boosters: 0, value: 0, paid: 0, paidCount: 0, best: null };
    openings.forEach(opening => {
        const paid = getBoosterPaid(opening);
        summary.boosters += opening.boosters;
        summary.value += Number(opening.value) || 0;
        if (paid !== null) { summary.paid += paid; summary.paidCount++; }
        const card = getBestBoosterCards(opening)[0];
        if (card?.price > 0 && (!summary.best || card.price > summary.best.card.price)) summary.best = { card, opening };
    });
    return summary;
}

const getBestBoosterCards = opening => [...(opening.cards || [])].sort((a, b) => (b.price || 0) - (a.price || 0));
const countBoosterCards = opening => (opening.cards || []).reduce((sum, card) => sum + (card.quantity || 1), 0);

// Colonnes de la base correspondant à la provenance saisie
function boosterOriginColumns(origin) {
    const single = origin.source === 'single';
    if (!single && !origin.product_id) origin.product_id = newBoosterId();
    return {
        source: origin.source,
        product_id: single ? null : origin.product_id,
        product_name: single ? null : origin.product_name.trim() || null,
        product_price: origin.product_price,
        product_boosters: single ? null : origin.product_boosters,
        boosters: origin.boosters
    };
}

// ===== DONNÉES =====

function loadBoosterOpenings({ force = false } = {}) {
    if (boosterOpenings && !force) return Promise.resolve(boosterOpenings);
    boosterOpeningsLoading = boosterOpeningsLoading || fetchAllRows('booster_openings')
        .then(rows => { boosterOpenings = rows; return rows; })
        .finally(() => { boosterOpeningsLoading = null; });
    return boosterOpeningsLoading;
}

// Même identifiant = même ouverture : un nouvel essai la complète au lieu d'en créer une autre
async function saveBoosterOpening(opening) {
    const { data, error } = await supabaseClient.from('booster_openings').upsert(opening).select().single();
    if (error) throw error;
    if (boosterOpenings) boosterOpenings = [...boosterOpenings.filter(o => o.id !== data.id), data];
    return data;
}

async function updateBoosterOrigin(opening, origin) {
    const { boosters, ...product } = boosterOriginColumns(origin);
    // Même produit que d'autres ouvertures : son nom et son prix changent pour toutes
    const shared = product.product_id && product.product_id === opening.product_id
        && boosterOpenings.some(o => o.id !== opening.id && o.product_id === product.product_id);
    if (shared) {
        const { error } = await supabaseClient.from('booster_openings').update(product).eq('product_id', product.product_id);
        if (error) throw error;
    }
    const { data, error } = await supabaseClient.from('booster_openings').update({ ...product, boosters }).eq('id', opening.id).select().single();
    if (error) throw error;
    boosterOpenings = boosterOpenings.map(o => {
        if (o.id === data.id) return data;
        return shared && o.product_id === product.product_id ? { ...o, ...product } : o;
    });
}

// ===== PROVENANCE (bilan et détail) =====

function getBoosterOrigin(setId) {
    if (!boosterOrigins.has(setId)) boosterOrigins.set(setId, newBoosterOrigin());
    return boosterOrigins.get(setId);
}

// currentId : ouverture en cours de modification (absent dans le bilan)
function renderBoosterOriginForm(container, origin, { currentId = null, ownProductId = null, onChange = () => {} } = {}) {
    boosterOriginForm = { container, origin, currentId, ownProductId, onChange };
    const single = origin.source === 'single';
    const kind = BOOSTER_SOURCES[origin.source];
    const products = getStartedBoosterProducts((boosterOpenings || []).filter(o => o.id !== currentId), ownProductId);
    const showProducts = products.length > 0 && (origin.joined || (!origin.product_id && !origin.product_name));
    container.innerHTML = `
        <div class="booster-origin-wide">
            <span class="booster-origin-label">D'où vient-il ?</span>
            <div class="booster-chips" role="group" aria-label="Provenance">${Object.entries(BOOSTER_SOURCES).map(([value, { label }]) => `
                <button type="button" class="booster-chip" data-action="source" data-value="${value}" aria-pressed="${value === origin.source}">${label}</button>`).join('')}
            </div>
        </div>
        ${showProducts ? `
        <div class="booster-origin-wide">
            <span class="booster-origin-label">Ou continue un produit déjà ouvert</span>
            <div class="booster-products">${products.map(product => `
                <button type="button" class="booster-product" data-action="product" data-id="${escapeHtml(product.product_id)}" aria-pressed="${origin.joined && origin.product_id === product.product_id}">
                    <span>${escapeHtml(getBoosterSourceName(product))}</span>
                    <small>reste ${boosterPlural(product.left, 'booster')}</small>
                </button>`).join('')}
            </div>
        </div>` : ''}
        ${single || origin.joined ? '' : `
        <div class="booster-origin-wide">
            <label for="booster-product-name">Lequel ?</label>
            <input type="text" id="booster-product-name" maxlength="80" autocomplete="off" placeholder="${kind.name}" value="${escapeHtml(origin.product_name)}">
        </div>`}
        <div>
            <span class="booster-origin-label">Boosters ouverts</span>
            <div class="booster-stepper">
                <button type="button" data-action="fewer" aria-label="Un booster de moins">−</button>
                <strong id="booster-count" aria-live="polite">${origin.boosters}</strong>
                <button type="button" data-action="more" aria-label="Un booster de plus">+</button>
            </div>
        </div>
        ${single || origin.joined ? '' : `
        <div>
            <label for="booster-product-inside">Boosters dedans</label>
            <input type="text" id="booster-product-inside" inputmode="numeric" maxlength="3" autocomplete="off" placeholder="ex. ${kind.inside}" value="${origin.product_boosters || ''}">
        </div>`}
        ${origin.joined ? '' : `
        <div>
            <label for="booster-product-price">${single ? 'Prix payé en tout' : 'Prix du produit'}</label>
            <input type="text" id="booster-product-price" inputmode="decimal" maxlength="10" autocomplete="off" placeholder="Facultatif" value="${origin.product_price === null ? '' : String(origin.product_price).replace('.', ',')}">
        </div>`}
        <p class="booster-origin-share" id="booster-origin-share"></p>`;
    renderBoosterShare();
}

function renderBoosterShare() {
    const { origin, currentId } = boosterOriginForm;
    const { product_boosters: inside, boosters } = origin;
    const paid = getBoosterPaid(origin);
    const others = (boosterOpenings || []).filter(o => o.product_id && o.product_id === origin.product_id && o.id !== currentId);
    const opened = others.reduce((sum, o) => sum + o.boosters, boosters);
    let text = '';
    if (origin.source !== 'single') {
        if (inside && opened > inside) text = `Ça fait ${opened} boosters notés pour un produit qui en contient ${inside} : vérifie les nombres.`;
        else if (paid === null) text = 'Avec le prix et le nombre de boosters, la part de cette ouverture se calcule toute seule.';
        else if (inside) text = `${boosters} sur ${inside} : ${formatPrice(paid)} comptés pour cette ouverture`;
    }
    document.getElementById('booster-origin-share').textContent = text;
}

function changeBoosterOrigin(changes, { redraw = false } = {}) {
    const { container, origin, currentId, ownProductId, onChange } = boosterOriginForm;
    Object.assign(origin, changes);
    if (redraw) renderBoosterOriginForm(container, origin, { currentId, ownProductId, onChange });
    else {
        document.getElementById('booster-count').textContent = origin.boosters;
        renderBoosterShare();
    }
    onChange();
}

function chooseBoosterSource(source) {
    const { origin, ownProductId } = boosterOriginForm;
    if (source === origin.source && !origin.joined) return;
    // Quitter un produit repris, ou passer à « Booster seul » : le prix du produit ne concerne plus ce booster
    const reset = origin.joined || source === 'single';
    changeBoosterOrigin({
        source, joined: false,
        ...(reset ? { product_name: '', product_price: null, product_boosters: null, product_id: null } : {}),
        // Une ouverture déjà notée garde son produit quand on corrige seulement le type
        ...(source !== 'single' && ownProductId && !origin.joined ? { product_id: ownProductId } : {})
    }, { redraw: true });
}

function chooseBoosterProduct(productId) {
    const { origin } = boosterOriginForm;
    if (origin.joined && origin.product_id === productId) {
        changeBoosterOrigin({ ...newBoosterOrigin(), boosters: origin.boosters }, { redraw: true });
        return;
    }
    const product = boosterOpenings.find(o => o.product_id === productId);
    changeBoosterOrigin({
        source: product.source, product_id: productId, product_name: product.product_name || '',
        product_price: product.product_price, product_boosters: product.product_boosters, joined: true
    }, { redraw: true });
}

function stepBoosterCount(delta) {
    const { origin } = boosterOriginForm;
    changeBoosterOrigin({ boosters: Math.min(BOOSTER_MAX_COUNT, Math.max(1, origin.boosters + delta)) });
}

const BOOSTER_ORIGIN_INPUTS = {
    'booster-product-name': value => ({ product_name: value }),
    'booster-product-inside': value => ({ product_boosters: parseBoosterCount(value) }),
    'booster-product-price': value => ({ product_price: parseBoosterPrice(value) })
};

function handleBoosterHistoryInput(target) {
    if (BOOSTER_ORIGIN_INPUTS[target.id]) changeBoosterOrigin(BOOSTER_ORIGIN_INPUTS[target.id](target.value));
    if (target.id === 'booster-history-source') {
        boosterHistorySource = target.value;
        renderBoosterHistoryList();
    }
}

// ===== LISTE DES OUVERTURES =====

const boosterDate = (value, options) => new Date(value).toLocaleDateString('fr-FR', options);
const capitalize = text => text.charAt(0).toUpperCase() + text.slice(1);
const boosterOpeningTitle = opening =>
    `${escapeHtml(findBoosterSet(opening.set_id)?.name || opening.set_name || opening.set_id)}${opening.boosters > 1 ? ` × ${opening.boosters}` : ''}`;
const boosterPaidText = opening => {
    const paid = getBoosterPaid(opening);
    return paid === null ? 'Prix non noté' : `payé ${formatPrice(paid)}`;
};

function renderBoosterHistory(root) {
    if (boosterOpenings.length === 0) {
        root.innerHTML = `
            ${boosterHeader('#/booster', 'Mes ouvertures')}
            <div class="booster-done">
                <span class="booster-pack" aria-hidden="true"></span>
                <h1>Aucune ouverture pour l'instant</h1>
                <p>Ton prochain booster apparaîtra ici, avec ses cartes et sa plus belle trouvaille.</p>
                <a class="booster-link-btn primary" href="#/booster">Ouvrir un booster</a>
            </div>`;
        return;
    }
    root.innerHTML = `
        ${boosterHeader('#/booster', 'Mes ouvertures', { end: '<a class="booster-link-btn" href="#/booster">Ouvrir</a>' })}
        <div class="booster-history-filters" id="booster-history-filters"></div>
        <div id="booster-history-list"></div>`;
    renderBoosterHistoryList();
}

function renderBoosterHistoryList() {
    const setIds = [...new Set([...boosterOpenings].sort((a, b) => new Date(b.opened_at) - new Date(a.opened_at)).map(o => o.set_id))];
    if (!setIds.includes(boosterHistorySet)) boosterHistorySet = 'all';
    const sources = Object.keys(BOOSTER_SOURCES).filter(source => boosterOpenings.some(o => o.source === source));
    if (!sources.includes(boosterHistorySource)) boosterHistorySource = 'all';

    const setName = id => findBoosterSet(id)?.name || boosterOpenings.find(o => o.set_id === id).set_name || id;
    const chip = (value, text) => `<button type="button" class="booster-chip" data-action="history-set" data-value="${escapeHtml(value)}" aria-pressed="${value === boosterHistorySet}">${escapeHtml(text)}</button>`;
    const filters = document.getElementById('booster-history-filters');
    const scroll = filters.firstElementChild?.scrollLeft || 0;
    filters.innerHTML = `
        ${setIds.length > 1 ? `<div class="booster-chips scroll" role="group" aria-label="Extension">${chip('all', 'Toutes')}${setIds.map(id => chip(id, setName(id))).join('')}</div>` : ''}
        ${sources.length > 1 ? `<select id="booster-history-source" aria-label="Provenance">
            <option value="all">Toutes les provenances</option>
            ${sources.map(source => `<option value="${source}"${source === boosterHistorySource ? ' selected' : ''}>${BOOSTER_SOURCES[source].label}</option>`).join('')}
        </select>` : ''}`;
    if (filters.firstElementChild) filters.firstElementChild.scrollLeft = scroll;

    const openings = boosterOpenings
        .filter(o => (boosterHistorySet === 'all' || o.set_id === boosterHistorySet) && (boosterHistorySource === 'all' || o.source === boosterHistorySource))
        .sort((a, b) => new Date(b.opened_at) - new Date(a.opened_at));
    const list = document.getElementById('booster-history-list');
    if (openings.length === 0) {
        list.innerHTML = '<div class="booster-message"><p>Aucune ouverture avec ces filtres.</p></div>';
        return;
    }

    const { boosters, value, paid, paidCount, best } = summarizeBoosterOpenings(openings);
    const missing = openings.length - paidCount;
    let month = '';
    list.innerHTML = `
        <div class="booster-summary">
            <div><strong>${boosters}</strong><span>${boosters > 1 ? 'boosters' : 'booster'}</span></div>
            <div><strong>${formatPrice(value)}</strong><span>de cartes tirées</span></div>
            <div><strong>${paidCount > 0 ? formatPrice(paid) : '–'}</strong><span>dépensés${paidCount > 0 && missing > 0 ? `, ${missing} prix ${missing > 1 ? 'manquants' : 'manquant'}` : ''}</span></div>
        </div>
        ${best ? `<p class="booster-summary-best">Ta plus belle carte : <strong>${escapeHtml(best.card.name)}</strong>, ${formatPrice(best.card.price)}, le ${boosterDate(best.opening.opened_at, { day: 'numeric', month: 'long' })}.</p>` : ''}
        ${openings.map(opening => {
            const current = capitalize(boosterDate(opening.opened_at, { month: 'long', year: 'numeric' }));
            const heading = current === month ? '' : `<h2>${current}</h2>`;
            month = current;
            return heading + boosterOpeningRow(opening);
        }).join('')}`;
}

function boosterOpeningRow(opening) {
    const paid = getBoosterPaid(opening);
    const count = countBoosterCards(opening);
    return `
        <a class="booster-opening" href="${boosterHash('historique', opening.id)}">
            <span class="booster-fan" aria-hidden="true">${getBestBoosterCards(opening).slice(0, 3).map(card => boosterImage(card)).join('')}</span>
            <span class="booster-opening-text">
                <strong>${boosterOpeningTitle(opening)}</strong>
                <span>${capitalize(boosterDate(opening.opened_at, { weekday: 'long', day: 'numeric', month: 'long' }))}</span>
                <span>${escapeHtml(getBoosterSourceName(opening))}</span>
                <span>${boosterPlural(count, 'carte')}, ${boosterPlural(opening.fresh_count, 'nouvelle')}</span>
            </span>
            <span class="booster-opening-value">
                <strong${paid !== null && Number(opening.value) > paid ? ' class="up"' : ''}>${formatPrice(opening.value)}</strong>
                <span>${boosterPaidText(opening)}</span>
            </span>
        </a>`;
}

// ===== UNE OUVERTURE =====

function renderBoosterOpening(root, openingId) {
    const opening = boosterOpenings.find(o => o.id === openingId);
    if (!opening) return window.location.replace(boosterHash('historique'));
    const cards = getBestBoosterCards(opening);
    const best = cards[0];
    const count = countBoosterCards(opening);
    root.innerHTML = `
        ${boosterHeader(boosterHash('historique'), boosterOpeningTitle(opening), { hint: boosterDate(opening.opened_at, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) })}
        <div class="booster-recap">
            ${best ? `<div class="booster-best">
                ${boosterImage(best, { size: 'high', lazy: false })}
                <div>${best.price > 0 ? '<small>La plus belle carte</small>' : ''}<strong>${escapeHtml(best.name)}</strong>
                    ${best.price > 0 ? `<span>${formatPrice(best.price)}</span>` : ''}</div>
            </div>` : ''}
            <div>
                <div class="booster-value"><small>Valeur le jour de l'ouverture</small><strong>${formatPrice(opening.value)}</strong></div>
                <div class="booster-counts">
                    <div><strong>${count}</strong> ${count > 1 ? 'cartes' : 'carte'}</div>
                    <div><strong>${opening.fresh_count}</strong> ${opening.fresh_count > 1 ? 'nouvelles' : 'nouvelle'}</div>
                </div>
                <div class="booster-origin" id="booster-origin"></div>
                <button type="button" class="btn-primary booster-origin-save" id="booster-origin-save" data-action="origin-save" data-id="${escapeHtml(opening.id)}" hidden>Enregistrer</button>
            </div>
        </div>
        <h2>${count > 1 ? `Les ${count} cartes` : 'La carte'}</h2>
        <div class="booster-minis">${cards.map(card => `
            <div class="booster-mini">${boosterImage(card)}<span>${escapeHtml(card.name)}</span>${card.quantity > 1 ? `<span>×${card.quantity}</span>` : ''}</div>`).join('')}
        </div>
        <div class="booster-delete">
            <button type="button" data-action="opening-delete" data-id="${escapeHtml(opening.id)}">Supprimer cette ouverture</button>
            <small>Tes cartes restent dans ta collection.</small>
        </div>`;
    const origin = { ...newBoosterOrigin() };
    ['source', 'product_id', 'product_boosters', 'boosters'].forEach(key => { origin[key] = opening[key]; });
    origin.product_name = opening.product_name || '';
    origin.product_price = opening.product_price === null ? null : Number(opening.product_price);
    renderBoosterOriginForm(document.getElementById('booster-origin'), origin, {
        currentId: opening.id, ownProductId: opening.product_id,
        onChange: () => { document.getElementById('booster-origin-save').hidden = false; }
    });
}

async function saveBoosterOriginChanges(button) {
    const opening = boosterOpenings.find(o => o.id === button.dataset.id);
    const { origin } = boosterOriginForm;
    if (!opening || button.disabled) return;
    button.disabled = true;
    try {
        await updateBoosterOrigin(opening, { ...origin });
        showMessage('Ouverture mise à jour', 'success');
        if (button.isConnected) renderBoosterOpening(document.getElementById('booster-root'), opening.id);
    } catch (error) {
        console.error('Modification d\'une ouverture :', error);
        showMessage('Modification impossible, réessaie', 'error');
        button.disabled = false;
    }
}

async function deleteBoosterOpening(button) {
    const { id } = button.dataset;
    if (!await showConfirmModal('Supprimer cette ouverture de l\'historique ? Tes cartes restent dans ta collection.', 'Supprimer')) return;
    button.disabled = true;
    const { data, error } = await supabaseClient.from('booster_openings').delete().eq('id', id).select('id');
    if (error || data.length === 0) {
        if (error) console.error('Suppression d\'une ouverture :', error);
        showMessage('Suppression impossible, réessaie', 'error');
        button.disabled = false;
        return;
    }
    boosterOpenings = boosterOpenings.filter(o => o.id !== id);
    showMessage('Ouverture supprimée, tes cartes sont toujours là', 'success');
    if (button.isConnected) window.location.replace(boosterHash('historique'));
}

const BOOSTER_HISTORY_ACTIONS = {
    source: el => chooseBoosterSource(el.dataset.value),
    product: el => chooseBoosterProduct(el.dataset.id),
    fewer: () => stepBoosterCount(-1),
    more: () => stepBoosterCount(1),
    'history-set': el => { boosterHistorySet = el.dataset.value; renderBoosterHistoryList(); },
    'origin-save': el => saveBoosterOriginChanges(el),
    'opening-delete': el => deleteBoosterOpening(el)
};

// ===== Exports window (modules chargés indépendamment, cf fin de tracker.js) =====
window.BOOSTER_HISTORY_ACTIONS = BOOSTER_HISTORY_ACTIONS;
window.newBoosterId = newBoosterId;
window.boosterOrigins = boosterOrigins;
window.getBoosterOrigin = getBoosterOrigin;
window.boosterOriginColumns = boosterOriginColumns;
window.renderBoosterOriginForm = renderBoosterOriginForm;
window.handleBoosterHistoryInput = handleBoosterHistoryInput;
window.loadBoosterOpenings = loadBoosterOpenings;
window.saveBoosterOpening = saveBoosterOpening;
window.renderBoosterHistory = renderBoosterHistory;
window.renderBoosterOpening = renderBoosterOpening;

// Pour les tests (Vitest)
export { getBoosterPaid, getStartedBoosterProducts, summarizeBoosterOpenings, parseBoosterPrice, boosterOriginColumns };
