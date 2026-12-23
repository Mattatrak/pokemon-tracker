// Liste « À trouver » - Pokémon Tracker
// Cartes manquantes des sets ou objectifs choisis (source « goal:<id> », modules/goals.js) et souhaits, à cocher en bourse ou en boutique, même sans réseau.
// Adresses : #/a-trouver (liste), /set/<id> (ajoute un set), /seul/<id> (uniquement ce set), /sets (choix d'un set),
// /bilan (prix payé), /fin (cartes ajoutées).
// Dépend de : allCollectionCards/performCardAdd/applyCollectionChange/refreshCollection (tracker.js),
// allWishlistItems/wishlistPriceMap/loadWishlists (wishlist.js), fetchSetCardList/fetchSetCardDetail/
// ensureTcgdexSeriesLoaded/ensureStoredLogosLoaded/celebrateSetComplete (progression.js), getStoredImageFilenames
// (storage.js), recordValueSnapshot (stats.js), boosterHeader/boosterPlural/boosterSetListHtml/findBoosterSet
// (booster.js), utils.js
// Etat possédé : finderState (choix et cartes cochées) et finderData (cartes, prix, souhaits), tous deux copiés dans
// localStorage : c'est ce qui permet de rouvrir la liste sans réseau.

const FINDER_STATE_KEY = 'finderState';
const FINDER_DATA_KEY = 'finderData';
const FINDER_IMAGE_CACHE = 'poketracker-finder-images'; // même nom dans public/sw.js, qui ne doit pas le vider
const FINDER_WISHES = 'wish';
const FINDER_CONCURRENCY = 8;
const FINDER_STARTED_SETS = 3;
const FINDER_FRESH_MS = 24 * 60 * 60 * 1000; // TCGdex met ses prix à jour une fois par jour
const FINDER_MAX_PRICES = [[0, 'Tous les prix'], [1, 'Moins de 1 €'], [5, 'Moins de 5 €'], [20, 'Moins de 20 €']];

const readFinderStorage = (key, fallback) => {
    try {
        return { ...fallback, ...JSON.parse(localStorage.getItem(key)) };
    } catch {
        return fallback;
    }
};
const emptyFinderState = () => ({ sources: null, view: 'list', max: 0, found: [], paid: '' });
const emptyFinderData = () => ({ sets: {}, wishes: [], owned: [], at: 0 });

let finderState = readFinderStorage(FINDER_STATE_KEY, emptyFinderState());
let finderData = readFinderStorage(FINDER_DATA_KEY, emptyFinderData());
let finderQuery = '';
let finderSaving = false;
let finderResult = null;
let finderBackHash = '#/wishlist';
let finderFromList = false;
const finderLoading = new Map(); // setId -> { done, total }
const finderFailed = new Set();

function writeFinderStorage(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
        console.error('Liste À trouver non gardée sur cet appareil :', error);
    }
}

const saveFinderState = () => writeFinderStorage(FINDER_STATE_KEY, finderState);
const saveFinderData = () => writeFinderStorage(FINDER_DATA_KEY, finderData);

// Ouverte sans avoir pu charger la collection (window.finderOffline, cf auth.js), ou coupure en cours de route
const isFinderOffline = () => window.finderOffline === true || navigator.onLine === false;
const hasFinderData = () => finderData.at > 0;

function clearFinder() {
    finderState = emptyFinderState();
    finderData = emptyFinderData();
    localStorage.removeItem(FINDER_STATE_KEY);
    localStorage.removeItem(FINDER_DATA_KEY);
    globalThis.caches?.delete(FINDER_IMAGE_CACHE).catch(() => {});
}

// ===== CALCULS =====

// Un souhait déjà possédé reste cherché (deuxième exemplaire), mais ne compte pas dans les manquantes du set
function computeFinderGroups(data, { sources, max }, query = '') {
    const owned = new Set(data.owned);
    const wished = new Set(data.wishes.map(card => card.id));
    const cards = new Map();
    sources.filter(source => source !== FINDER_WISHES).forEach(setId => {
        const set = data.sets[setId];
        set?.cards.filter(card => !owned.has(card.id)).forEach(card => cards.set(card.id, { setId, setName: set.name, ...card })); // carte d'un objectif : son propre set
    });
    if (sources.includes(FINDER_WISHES)) {
        data.wishes.forEach(card => { if (!cards.has(card.id)) cards.set(card.id, card); });
    }

    const text = normalizeForMatch(query).replace(/\s*\/.*$/, '');
    const matches = card => {
        if (!text) return true;
        if (/^\d+$/.test(text) && /^\d+$/.test(card.number)) return Number(card.number) === Number(text) || String(Number(card.number)).startsWith(text) || card.number.startsWith(text);
        return normalizeForMatch(card.name).includes(text) || normalizeForMatch(card.number).startsWith(text);
    };

    const groups = new Map();
    cards.forEach(card => {
        if ((max > 0 && !(card.price > 0 && card.price < max)) || !matches(card)) return;
        if (!groups.has(card.setId)) groups.set(card.setId, { setId: card.setId, name: card.setName, cards: [] });
        groups.get(card.setId).cards.push({ ...card, wish: wished.has(card.id), owned: owned.has(card.id) });
    });
    return [...groups.values()]
        .map(group => ({ ...group, cards: group.cards.sort((a, b) => a.number.localeCompare(b.number, 'fr', { numeric: true })) }))
        .sort((a, b) => b.cards.length - a.cards.length);
}

// Vide ou illisible : null, chaque carte garde alors son prix repère. 0 est accepté (échange, cadeau).
function parseFinderPaid(value) {
    const text = String(value).replace(/[\s€]/g, '').replace(',', '.');
    const paid = text === '' ? NaN : Number(text);
    return paid >= 0 && paid < 100000 ? Math.round(paid * 100) / 100 : null;
}

// Répartit le montant payé selon les prix repères, au centime près : la somme des parts est exactement le montant.
function splitFinderPaid(cards, paid) {
    if (paid === null) return cards.map(card => card.price || 0);
    const total = cards.reduce((sum, card) => sum + (card.price || 0), 0);
    let weight = 0;
    let given = 0;
    return cards.map(card => {
        weight += total > 0 ? (card.price || 0) / total : 1 / cards.length;
        const share = Math.round(paid * 100 * weight) - given;
        given += share;
        return share / 100;
    });
}

function finderListText(groups) {
    return ['Je cherche :', ...groups.map(group => `${group.name} : ${group.cards.map(card => card.number).join(', ')}`)].join('\n');
}

// Sets les plus avancés : proposés d'office
function getStartedSetIds(ownedIds, limit = FINDER_STARTED_SETS) {
    const counts = new Map();
    ownedIds.forEach(id => {
        const setId = getSetIdFromTcgdexId(id);
        counts.set(setId, (counts.get(setId) || 0) + 1);
    });
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([setId]) => setId);
}

// ===== DONNÉES =====

const finderSources = () => finderState.sources || [...getStartedSetIds(finderData.owned, 1), FINDER_WISHES];

const isFinderGoal = source => source.startsWith('goal:');

function finderSetName(setId) {
    if (isFinderGoal(setId)) return getGoalName(setId.slice(5)) || finderData.sets[setId]?.name || 'Objectif';
    return findBoosterSet(setId)?.name || finderData.sets[setId]?.name ||
        allCollectionCards.find(card => card.tcgdex_id && getSetIdFromTcgdexId(card.tcgdex_id) === setId)?.series || setId;
}

// Recopie la collection et les souhaits déjà chargés par l'application
function syncFinderData() {
    if (window.finderOffline) return;
    finderData.owned = [...new Set(allCollectionCards.map(card => card.tcgdex_id).filter(Boolean))];
    const wishes = new Map();
    allWishlistItems.filter(item => item.tcgdex_id).forEach(item => wishes.set(item.tcgdex_id, {
        id: item.tcgdex_id, number: String(item.number || ''), name: item.name || '', rarity: item.rarity || '',
        price: wishlistPriceMap[item.tcgdex_id] || 0, image: item.image || '',
        setId: getSetIdFromTcgdexId(item.tcgdex_id), setName: item.series || ''
    }));
    finderData.wishes = [...wishes.values()];
    finderData.at = Date.now();
    saveFinderData();
}

async function fetchFinderSet(setId) {
    const list = isFinderGoal(setId) ? await fetchGoalCards(setId.slice(5)) : await fetchSetCardList(setId);
    if (!list) return null;
    if (list.length === 0) throw new Error(`Aucune carte pour ${setId}`);
    const stored = list.every(card => card.image) ? null : await getStoredImageFilenames();
    const storedImage = id => (stored?.has(`${sanitizeForPath(id)}.jpg`)
        ? supabaseClient.storage.from('card-images').getPublicUrl(getTcgdexImagePath(id)).data.publicUrl : '');
    const progress = finderLoading.get(setId);
    progress.total = list.length;

    let complete = true;
    const cards = new Array(list.length);
    const queue = [...list.entries()];
    await Promise.all(Array.from({ length: FINDER_CONCURRENCY }, async () => {
        while (queue.length > 0) {
            const [index, card] = queue.shift();
            const detail = await fetchSetCardDetail(card);
            if (!detail.set) complete = false; // fiche indisponible : la carte reste listée, sans prix
            cards[index] = {
                id: card.id, number: String(card.localId), name: card.name || '', rarity: detail.rarity || '',
                price: extractCardmarketPrice(detail) || 0, image: card.image || storedImage(card.id),
                ...(card.setId && { setId: card.setId, setName: card.setName })
            };
            progress.done++;
            showFinderProgress();
        }
    }));
    return { name: finderSetName(setId), at: complete ? Date.now() : 0, cards };
}

async function loadFinderSet(setId) {
    if (finderLoading.has(setId) || isFinderOffline()) return;
    if (Date.now() - (finderData.sets[setId]?.at || 0) < FINDER_FRESH_MS) return;
    finderLoading.set(setId, { done: 0, total: 0 });
    finderFailed.delete(setId);
    showFinderProgress();
    try {
        const set = await fetchFinderSet(setId);
        if (set) {
            finderData.sets[setId] = set;
            saveFinderData();
        } else {
            removeFinderSource(setId); // objectif supprimé sur un autre appareil
        }
    } catch (error) {
        console.error('Liste À trouver :', error);
        if (!finderData.sets[setId]) finderFailed.add(setId);
    } finally {
        finderLoading.delete(setId);
    }
    if (getFinderRoute().step === 'list') {
        renderFinderSources();
        renderFinderList();
    }
    showFinderProgress();
}

// keepSource : la source reste choisie, mais ses cartes seront relues (objectif modifié)
function removeFinderSource(source, { keepSource = false } = {}) {
    delete finderData.sets[source];
    saveFinderData();
    if (keepSource || !finderState.sources?.includes(source)) return;
    finderState.sources = finderState.sources.filter(other => other !== source);
    saveFinderState();
}

async function loadFinderSets() {
    // Un set qu'on ne suit plus n'encombre pas le téléphone
    const kept = new Set([...finderSources(), ...getStartedSetIds(finderData.owned)]);
    Object.keys(finderData.sets).forEach(setId => { if (!kept.has(setId)) delete finderData.sets[setId]; });
    for (const setId of finderSources()) if (setId !== FINDER_WISHES) await loadFinderSet(setId);
    saveFinderImages();
}

// ===== IMAGES =====

function finderImageUrl(image, size = 'low') {
    if (!image) return '';
    if (/\/(low|high)\.webp$/.test(image)) return image.replace(/(low|high)\.webp$/, `${size}.webp`);
    return /\.\w{3,4}$/.test(image) ? image : `${image}/${size}.webp`;
}

let finderImagesRunning = false;

// Garde les vignettes de la liste pour les afficher sans réseau, et retire celles qui n'y sont plus
async function saveFinderImages() {
    if (finderImagesRunning || isFinderOffline() || !globalThis.caches) return;
    finderImagesRunning = true;
    try {
        const cache = await caches.open(FINDER_IMAGE_CACHE);
        const wanted = new Set(computeFinderGroups(finderData, { sources: finderSources(), max: 0 })
            .flatMap(group => group.cards).map(card => finderImageUrl(card.image)).filter(Boolean));
        const saved = new Set((await cache.keys()).map(request => request.url));
        await Promise.all([...saved].filter(url => !wanted.has(url)).map(url => cache.delete(url)));
        const queue = [...wanted].filter(url => !saved.has(url));
        await Promise.all(Array.from({ length: 4 }, async () => {
            while (queue.length > 0 && !isFinderOffline()) {
                const url = queue.shift();
                const response = await fetch(url).catch(() => null);
                if (response?.ok) await cache.put(url, response);
            }
        }));
    } catch (error) {
        console.error('Vignettes de la liste À trouver :', error);
    } finally {
        finderImagesRunning = false;
    }
}

// En data: et non en blob:, que la règle de sécurité de la page refuse
async function readSavedFinderImage(url) {
    const response = await globalThis.caches?.match(url, { cacheName: FINDER_IMAGE_CACHE }).catch(() => null);
    if (!response) return null;
    const blob = await response.blob();
    return new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
    });
}

const finderNoImage = '<span class="finder-noimg"><i class="ti ti-photo-off" aria-hidden="true"></i></span>';

function finderImage(card, { size = 'low', lazy = true } = {}) {
    const url = finderImageUrl(card.image, size);
    return url ? `<img src="${escapeHtml(url)}" alt=""${lazy ? ' loading="lazy"' : ''}>` : finderNoImage;
}

async function handleFinderImageError(event) {
    const img = event.target;
    if (img.tagName !== 'IMG' || img.closest('.booster-set')) return;
    const tried = img.dataset.tried;
    img.dataset.tried = 'saved';
    const saved = tried ? null : await readSavedFinderImage(img.src.replace('/high.webp', '/low.webp'));
    if (saved) img.src = saved;
    else img.outerHTML = finderNoImage;
}

// ===== AFFICHAGE =====

const FINDER_HASH = '#/a-trouver';
const FINDER_STEPS = { sets: 'sets', set: 'add', seul: 'only', bilan: 'recap', fin: 'done' };

function getFinderRoute() {
    const [, page, step, setId] = window.location.hash.replace('#', '').split('/');
    if (page !== 'a-trouver') return { step: null };
    return { step: FINDER_STEPS[step] || 'list', setId: setId ? decodeURIComponent(setId) : null };
}

const finderOfflineBar = () => (isFinderOffline()
    ? `<p class="finder-offline"><i class="ti ti-wifi-off" aria-hidden="true"></i> Sans réseau${finderData.at ? ` : liste du ${new Date(finderData.at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}${window.finderOffline ? ' <button type="button" data-action="reload">Réessayer</button>' : ''}</p>`
    : '');

async function renderFinder() {
    const root = document.getElementById('finder-root');
    const { step, setId } = getFinderRoute();
    if (!root || !step) return;
    bindFinderEvents(root);
    document.body.classList.toggle('finder-focus', step === 'list' || step === 'recap');
    if (step !== 'recap') finderFromList = step === 'list';

    if (step === 'add' || step === 'only') {
        syncFinderData();
        const sources = step === 'only' ? [setId] : [...new Set([...finderSources(), setId])];
        finderState = { ...finderState, sources, max: step === 'only' ? 0 : finderState.max };
        if (step === 'only') finderBackHash = isFinderGoal(setId) ? `#/objectifs/${encodeURIComponent(setId.slice(5))}` : '#/progression';
        finderQuery = '';
        saveFinderState();
        return window.location.replace(FINDER_HASH);
    }
    if (step === 'sets') return renderFinderSets(root);
    if (step === 'recap') return finderState.found.length > 0 ? renderFinderRecap(root) : window.location.replace(FINDER_HASH);
    if (step === 'done') return finderResult ? renderFinderDone(root) : window.location.replace(FINDER_HASH);

    syncFinderData();
    renderFinderHome(root);
    // Sans attendre : la liste est déjà utilisable, les prix d'un nouveau set arrivent ensuite
    loadFinderSets();
}

// --- Liste ---

function renderFinderHome(root) {
    const toggle = (value, label) => `<button type="button" class="view-toggle-btn${finderState.view === value ? ' active' : ''}" data-action="view" data-value="${value}" aria-pressed="${finderState.view === value}">${label}</button>`;
    root.innerHTML = `
        ${boosterHeader(finderBackHash, 'À trouver', { end: '<button type="button" class="booster-link-btn" data-action="copy">Copier la liste</button>' })}
        ${finderOfflineBar()}
        <div class="finder-tools">
            <div class="booster-chips scroll" id="finder-sources"></div>
            <div class="finder-search">
                <input type="search" id="finder-search" value="${escapeHtml(finderQuery)}" placeholder="Numéro ou nom" aria-label="Numéro ou nom de la carte" autocomplete="off">
                <div class="view-toggle" role="group" aria-label="Affichage">${toggle('list', 'Liste')}${toggle('numbers', 'Numéros')}</div>
            </div>
            <div class="booster-chips scroll" id="finder-prices">${FINDER_MAX_PRICES.map(([max, label]) =>
                `<button type="button" class="booster-chip" data-action="max" data-value="${max}" aria-pressed="${finderState.max === max}">${label}</button>`).join('')}</div>
        </div>
        <p class="finder-progress" id="finder-progress" role="status"></p>
        <div id="finder-list"></div>
        <div class="booster-bar" id="finder-tray" hidden></div>`;
    renderFinderSources();
    renderFinderList();
    renderFinderTray();
    showFinderProgress();
}

function renderFinderSources() {
    const container = document.getElementById('finder-sources');
    if (!container) return;
    const active = finderSources();
    const owned = new Set(finderData.owned);
    const chip = (source, label, count) =>
        `<button type="button" class="booster-chip" data-action="source" data-value="${escapeHtml(source)}" aria-pressed="${active.includes(source)}">${label}${count === null ? '' : ` <small>${count}</small>`}</button>`;
    const setIds = [...new Set([...active.filter(source => source !== FINDER_WISHES), ...getStartedSetIds(finderData.owned)])];
    container.innerHTML =
        chip(FINDER_WISHES, '<i class="ti ti-star" aria-hidden="true"></i> Souhaits', finderData.wishes.length) +
        setIds.map(setId => {
            const cards = finderData.sets[setId]?.cards;
            return chip(setId, escapeHtml(finderSetName(setId)), cards ? cards.filter(card => !owned.has(card.id)).length : null);
        }).join('') +
        (isFinderOffline() ? '' : `<a class="booster-chip" href="${FINDER_HASH}/sets"><i class="ti ti-plus" aria-hidden="true"></i> Un set</a>`);
}

const isFinderFound = id => finderState.found.some(card => card.id === id);
const finderPrice = card => (card.price > 0 ? formatPrice(card.price) : '?');

function finderRowHtml(card) {
    const found = isFinderFound(card.id);
    const details = [card.wish ? '<i class="ti ti-star-filled" aria-hidden="true"></i> Souhait' : '', card.owned ? 'déjà possédée' : escapeHtml(card.rarity)].filter(Boolean).join(', ');
    return `
        <div class="finder-row${found ? ' found' : ''}" data-id="${escapeHtml(card.id)}">
            <button type="button" class="finder-thumb" data-action="zoom" aria-label="Voir ${escapeHtml(card.name)} en grand">${finderImage(card)}</button>
            <button type="button" class="finder-check" data-action="toggle" aria-pressed="${found}">
                <span class="finder-number">${escapeHtml(card.number)}</span>
                <span class="finder-name"><strong>${escapeHtml(card.name)}</strong><small>${details}</small></span>
                <span class="finder-price">${finderPrice(card)}</span>
                <span class="finder-tick"><i class="ti ti-check" aria-hidden="true"></i></span>
            </button>
        </div>`;
}

function finderNumberHtml(card) {
    const found = isFinderFound(card.id);
    return `<button type="button" class="finder-num${card.wish ? ' wish' : ''}${found ? ' found' : ''}" data-id="${escapeHtml(card.id)}" data-action="toggle" aria-pressed="${found}" aria-label="${escapeHtml(`${card.number} ${card.name}`)}">${escapeHtml(card.number)}</button>`;
}

const getFinderGroups = () => computeFinderGroups(finderData, { sources: finderSources(), max: finderState.max }, finderQuery);

function finderEmptyText() {
    const sources = finderSources();
    if (sources.length === 0) return 'Choisis un set ou tes souhaits.';
    if (sources.some(source => finderLoading.has(source))) return '';
    if (finderQuery || finderState.max) return 'Aucune carte à trouver avec ces filtres.';
    if (isFinderOffline() && sources.some(source => source !== FINDER_WISHES && !finderData.sets[source])) return 'Ce set n\'a pas été ouvert avant la coupure : il s\'affichera au retour du réseau.';
    return 'Rien à trouver ici.';
}

function renderFinderList() {
    const container = document.getElementById('finder-list');
    if (!container) return;
    const failed = finderSources().filter(source => finderFailed.has(source));
    const groups = getFinderGroups();
    const empty = groups.length === 0 && failed.length === 0 ? finderEmptyText() : '';
    container.innerHTML =
        failed.map(setId => `<div class="booster-message"><p>Impossible de charger ${escapeHtml(finderSetName(setId))}.</p><button type="button" data-action="retry"><i class="ti ti-refresh" aria-hidden="true"></i> Réessayer</button></div>`).join('') +
        groups.map(group => `
            <h2 class="finder-group"><span>${escapeHtml(group.name)}</span><small>${boosterPlural(group.cards.length, 'carte')}</small></h2>
            ${finderState.view === 'list'
                ? `<div class="finder-rows">${group.cards.map(finderRowHtml).join('')}</div>`
                : `<div class="finder-nums">${group.cards.map(finderNumberHtml).join('')}</div>`}`).join('') +
        (empty ? `<div class="booster-message"><p>${empty}</p></div>` : '');
}

function showFinderProgress() {
    const el = document.getElementById('finder-progress');
    if (!el) return;
    const [setId, progress] = [...finderLoading][0] || [];
    el.textContent = setId ? `Chargement de ${finderSetName(setId)}${progress.total ? ` : ${progress.done} cartes sur ${progress.total}` : ''}` : '';
}

const finderFoundValue = () => finderState.found.reduce((sum, card) => sum + (card.price || 0), 0);

function renderFinderTray() {
    const tray = document.getElementById('finder-tray');
    if (!tray) return;
    const count = finderState.found.length;
    tray.hidden = count === 0;
    tray.innerHTML = count === 0 ? '' : `
        <div class="booster-bar-row">
            <div aria-live="polite"><strong>${boosterPlural(count, 'carte trouvée', 'cartes trouvées')}</strong><small>Prix repère : ${formatPrice(finderFoundValue())}</small></div>
            <button type="button" class="btn-primary" data-action="recap">Terminer</button>
        </div>`;
}

function toggleFinderCard(id) {
    if (finderSaving) return;
    if (isFinderFound(id)) {
        finderState.found = finderState.found.filter(card => card.id !== id);
    } else {
        const card = getFinderGroups().flatMap(group => group.cards).find(c => c.id === id);
        if (!card) return;
        finderState.found.push(card);
    }
    saveFinderState();
    const found = isFinderFound(id);
    document.querySelectorAll(`#finder-list [data-id="${CSS.escape(id)}"]`).forEach(el => {
        el.classList.toggle('found', found);
        (el.querySelector('.finder-check') || el).setAttribute('aria-pressed', found);
    });
    renderFinderTray();
}

function openFinderZoom(id) {
    const card = getFinderGroups().flatMap(group => group.cards).find(c => c.id === id);
    if (!card) return;
    document.getElementById('finder-root').insertAdjacentHTML('beforeend', `
        <div class="finder-zoom" role="dialog" aria-modal="true" aria-label="${escapeHtml(card.name)}" data-action="zoom-close">
            ${finderImage(card, { size: isFinderOffline() ? 'low' : 'high', lazy: false })}
            <p><strong>${escapeHtml(card.name)}</strong><br>${escapeHtml(card.setName)}, n° ${escapeHtml(card.number)}, ${card.price > 0 ? formatPrice(card.price) : 'prix inconnu'}</p>
            <button type="button" class="btn-primary" data-action="zoom-toggle" data-id="${escapeHtml(id)}">${isFinderFound(id) ? 'Finalement non' : 'Je l\'ai trouvée'}</button>
        </div>`);
    document.querySelector('.finder-zoom button').focus({ preventScroll: true });
}

const closeFinderZoom = () => document.querySelector('.finder-zoom')?.remove();

async function copyFinderList() {
    const groups = getFinderGroups();
    if (groups.length === 0) return showMessage('Aucune carte à copier', 'error');
    try {
        await navigator.clipboard.writeText(finderListText(groups));
        showMessage('Liste copiée, prête à coller dans un message', 'success');
    } catch (error) {
        console.error('Copie de la liste À trouver :', error);
        showMessage('Ton navigateur a refusé la copie', 'error');
    }
}

// --- Choix d'un set ---

async function renderFinderSets(root) {
    const title = boosterHeader(FINDER_HASH, 'Quel set compléter ?');
    if (allTcgdexSeries.length === 0) root.innerHTML = `${title}<div class="booster-message"><span class="loading"></span></div>`;
    try {
        await Promise.all([ensureTcgdexSeriesLoaded(), ensureStoredLogosLoaded()]);
    } catch (error) {
        console.error('Liste À trouver :', error);
        if (getFinderRoute().step === 'sets') root.innerHTML = `${title}<div class="booster-message"><p>TCGdex ne répond pas.</p><button type="button" data-action="retry"><i class="ti ti-refresh" aria-hidden="true"></i> Réessayer</button></div>`;
        return;
    }
    if (getFinderRoute().step !== 'sets') return;
    root.innerHTML = `
        ${title}
        <input type="search" id="finder-set-search" class="finder-set-search" placeholder="Chercher un set" aria-label="Chercher un set" autocomplete="off">
        <div id="finder-all-sets">${finderSetListHtml('')}</div>`;
}

const finderSetListHtml = query => boosterSetListHtml(query, setId => `${FINDER_HASH}/set/${encodeURIComponent(setId)}`);

// --- Bilan ---

function renderFinderRecap(root) {
    const count = finderState.found.length;
    root.innerHTML = `
        ${boosterHeader(FINDER_HASH, boosterPlural(count, 'carte trouvée', 'cartes trouvées'))}
        ${finderOfflineBar()}
        <div class="finder-recap">
            ${finderState.found.map(card => `
                <div class="finder-row">
                    <span class="finder-thumb">${finderImage(card)}</span>
                    <span class="finder-name"><strong>${escapeHtml(card.name)}</strong><small>${escapeHtml(card.setName)}, n° ${escapeHtml(card.number)}</small></span>
                    <span class="finder-price">${finderPrice(card)}</span>
                    <button type="button" class="finder-remove" data-action="remove" data-id="${escapeHtml(card.id)}" aria-label="Retirer ${escapeHtml(card.name)}"><i class="ti ti-x" aria-hidden="true"></i></button>
                </div>`).join('')}
            <label class="finder-paid" for="finder-paid">Prix payé pour le tout</label>
            <input type="text" id="finder-paid" inputmode="decimal" autocomplete="off" value="${escapeHtml(finderState.paid)}" placeholder="${formatPrice(finderFoundValue())}">
            <small>Facultatif. Le montant est réparti selon les prix repères ; sans montant, chaque carte garde le sien.</small>
        </div>
        <div class="booster-bar booster-actions">
            <button type="button" class="btn-primary" data-action="save"${finderSaving ? ' disabled' : ''}>${isFinderOffline() ? 'Garder pour plus tard' : 'Ajouter à ma collection'}</button>
        </div>`;
}

function removeFinderFound(id) {
    if (finderSaving) return;
    finderState.found = finderState.found.filter(card => card.id !== id);
    saveFinderState();
    renderFinder();
}

// Retire les cartes trouvées de toutes les listes de souhaits. Renvoie le nombre de cartes retirées, null en cas d'échec.
async function removeFoundWishes(ids) {
    const items = allWishlistItems.filter(item => ids.includes(item.tcgdex_id));
    if (items.length === 0) return 0;
    const { error } = await supabaseClient.from('wishlist').delete().in('id', items.map(item => item.id));
    if (error) {
        console.error('Souhaits trouvés non retirés :', error);
        return null;
    }
    markStatsDirty();
    await loadWishlists();
    return new Set(items.map(item => item.tcgdex_id)).size;
}

// Chaque carte ajoutée quitte aussitôt la liste gardée sur l'appareil : après une coupure, un nouvel essai n'ajoute
// que celles qui manquent.
async function saveFinderFound(button) {
    if (finderSaving || finderState.found.length === 0) return;
    if (isFinderOffline()) {
        finderResult = { kept: finderState.found.length };
        return window.location.replace(`${FINDER_HASH}/fin`);
    }
    const paid = parseFinderPaid(finderState.paid);
    if (paid === null && finderState.paid.trim()) return showMessage('Le prix payé n\'est pas lisible', 'error');

    finderSaving = true;
    button.disabled = true;
    const cards = [...finderState.found];
    const shares = splitFinderPaid(cards, paid);
    const setIds = [...new Set(cards.map(card => card.setId))];
    const before = new Map(setIds.map(setId => [setId, getSetOwnedCount(setId)]));
    const rows = [];
    const added = [];
    let unpaid = 0;
    let wishes = 0;
    try {
        for (const [index, card] of cards.entries()) {
            button.textContent = `Ajout ${index + 1}/${cards.length}…`;
            try {
                const detail = await fetchSetCardDetail({ id: card.id });
                if (!detail?.set) throw new Error(`Fiche TCGdex indisponible : ${card.id}`);
                const { row } = await performCardAdd(detail, {
                    condition: 'NM', quantity: 1, acquisitionType: 'achat', purchasePrice: shares[index],
                    // Image hébergée chez nous (photo ajoutée à un souhait) : reprise telle quelle
                    customImage: card.image?.includes('/storage/v1/object/public/card-images/') ? card.image : null,
                    customDate: null, finish: 'normal'
                });
                rows.push(row);
                added.push(card);
                finderState.found = finderState.found.filter(c => c.id !== card.id);
            } catch (error) {
                console.error('Ajout depuis la liste À trouver :', error);
                unpaid += shares[index];
            }
            saveFinderState();
        }
        // Le reste à payer suit les cartes en échec
        finderState.paid = finderState.found.length > 0 && paid !== null ? unpaid.toFixed(2).replace('.', ',') : '';
        saveFinderState();
        if (added.length > 0) {
            // Une ligne non renvoyée par la base : on relit la collection plutôt que d'en oublier une
            await (rows.every(Boolean) ? applyCollectionChange({ saved: rows }) : refreshCollection());
            await recordValueSnapshot();
            wishes = await removeFoundWishes(added.map(card => card.id));
        }
    } catch (error) {
        console.error('Mise à jour après la liste À trouver :', error);
    } finally {
        finderSaving = false;
    }
    syncFinderData();

    const failed = finderState.found.length;
    const stillHere = getFinderRoute().step === 'recap';
    if (wishes === null) showMessage('Tes cartes sont ajoutées, mais tes souhaits n\'ont pas pu être mis à jour', 'error');
    if (failed > 0) {
        showMessage(`${added.length > 0 ? `${boosterPlural(added.length, 'carte ajoutée', 'cartes ajoutées')}, ` : ''}${boosterPlural(failed, 'carte')} en échec : réessaie`, 'error');
        if (stillHere) renderFinder();
        return;
    }
    finderResult = {
        added: added.length, wishes: wishes || 0,
        sets: setIds.map(setId => ({ name: finderSetName(setId), before: before.get(setId), after: getSetOwnedCount(setId), total: finderSetTotal(setId) }))
            .filter(set => set.total > 0 && set.after > set.before)
    };
    if (stillHere) window.location.replace(`${FINDER_HASH}/fin`);
    else showMessage(boosterPlural(added.length, 'carte ajoutée', 'cartes ajoutées'), 'success');
    setIds.forEach(setId => {
        const total = getSetTotalCount(setId);
        if (total > 0 && before.get(setId) < total && getSetOwnedCount(setId) >= total) celebrateSetComplete(setId);
    });
}

const finderSetTotal = setId => getSetTotalCount(setId) || finderData.sets[setId]?.cards.length || 0;

function renderFinderDone(root) {
    const { kept, added, wishes, sets } = finderResult;
    const lines = kept
        ? ['Tes cartes cochées restent sur cet appareil. Au retour du réseau, rouvre la liste et touche « Terminer » pour les ajouter.']
        : [...sets.map(set => `${escapeHtml(set.name)} passe de ${set.before} à ${set.after} cartes sur ${set.total}.`),
            wishes ? `${boosterPlural(wishes, 'souhait retiré', 'souhaits retirés')} de tes listes.` : ''].filter(Boolean);
    root.innerHTML = `
        <div class="booster-done">
            <span class="booster-done-icon"><i class="ti ti-check" aria-hidden="true"></i></span>
            <h1>${kept ? 'C\'est gardé' : boosterPlural(added, 'carte ajoutée', 'cartes ajoutées')}</h1>
            <p>${lines.join('<br>')}</p>
            <a class="booster-link-btn primary" href="${FINDER_HASH}">Revenir à la liste</a>
            ${kept ? '' : '<a class="booster-link-btn" href="#/collection">Voir ma collection</a>'}
        </div>`;
}

// Bouton d'accès de la page Souhaits : rappelle les cartes trouvées qui restent à ajouter
function renderFinderEntry() {
    const note = document.getElementById('finder-entry-note');
    const count = finderState.found.length;
    if (note) note.textContent = count > 0 ? `${boosterPlural(count, 'carte trouvée', 'cartes trouvées')} à ajouter à ta collection` : 'Tes manquantes et tes souhaits, à cocher en bourse ou en boutique';
}

// ===== ÉVÈNEMENTS =====

function toggleFinderSource(source) {
    const sources = finderSources();
    finderState.sources = sources.includes(source) ? sources.filter(s => s !== source) : [...sources, source];
    saveFinderState();
    const chip = document.querySelector(`#finder-sources [data-value="${CSS.escape(source)}"]`);
    chip?.setAttribute('aria-pressed', finderState.sources.includes(source));
    renderFinderList();
    loadFinderSets();
}

function setFinderOption(el, key, value) {
    finderState[key] = value;
    saveFinderState();
    el.parentElement.querySelectorAll('button').forEach(button => {
        button.setAttribute('aria-pressed', button === el);
        if (key === 'view') button.classList.toggle('active', button === el);
    });
    renderFinderList();
}

const FINDER_ACTIONS = {
    source: el => toggleFinderSource(el.dataset.value),
    view: el => setFinderOption(el, 'view', el.dataset.value),
    max: el => setFinderOption(el, 'max', Number(el.dataset.value)),
    toggle: el => toggleFinderCard(el.closest('[data-id]').dataset.id),
    zoom: el => openFinderZoom(el.closest('[data-id]').dataset.id),
    'zoom-close': closeFinderZoom,
    'zoom-toggle': el => { toggleFinderCard(el.dataset.id); closeFinderZoom(); },
    copy: copyFinderList,
    recap: () => { window.location.hash = `${FINDER_HASH}/bilan`; },
    remove: el => removeFinderFound(el.dataset.id),
    save: el => saveFinderFound(el),
    retry: () => renderFinder(),
    reload: () => window.location.reload()
};

function bindFinderEvents(root) {
    if (root.dataset.bound) return;
    root.dataset.bound = 'true';
    root.addEventListener('click', event => {
        // Depuis le bilan, Retour retrouve la liste là où on l'avait laissée
        if (event.target.closest('.booster-back') && getFinderRoute().step === 'recap' && finderFromList) {
            event.preventDefault();
            window.history.back();
            return;
        }
        const el = event.target.closest('[data-action]');
        if (el) FINDER_ACTIONS[el.dataset.action]?.(el);
    });
    root.addEventListener('input', event => {
        if (event.target.id === 'finder-search') { finderQuery = event.target.value; renderFinderList(); }
        if (event.target.id === 'finder-paid') { finderState.paid = event.target.value; saveFinderState(); }
        if (event.target.id === 'finder-set-search') document.getElementById('finder-all-sets').innerHTML = finderSetListHtml(event.target.value);
    });
    root.addEventListener('error', handleFinderImageError, true);
    document.addEventListener('keydown', event => { if (event.key === 'Escape') closeFinderZoom(); });
    // La coupure ou le retour du réseau change le bandeau et le bouton d'enregistrement
    ['online', 'offline'].forEach(type => window.addEventListener(type, () => {
        const { step } = getFinderRoute();
        if (!finderSaving && (step === 'list' || step === 'recap')) renderFinder();
    }));
}

// ===== Exports window (modules chargés indépendamment, cf fin de tracker.js) =====
window.renderFinder = renderFinder;
window.renderFinderEntry = renderFinderEntry;
window.hasFinderData = hasFinderData;
window.clearFinder = clearFinder;
// Pour modules/exits.js
window.finderImageUrl = finderImageUrl;
window.parseFinderPaid = parseFinderPaid;
window.splitFinderPaid = splitFinderPaid;
// Pour modules/goals.js
window.removeFinderSource = removeFinderSource;

// Pour les tests (Vitest)
export { computeFinderGroups, parseFinderPaid, splitFinderPaid, finderListText, getStartedSetIds, finderImageUrl, getFinderRoute, renderFinder, saveFinderFound };
