// Mode « J'ouvre un booster » - Pokémon Tracker
// Trois étapes, une adresse chacune pour que Retour fonctionne : #/booster (extension), #/booster/<set> (tirage),
// #/booster/<set>/bilan, puis #/booster/<set>/fin une fois les cartes ajoutées.
// #/booster/historique et #/booster/historique/<id> : ouvertures passées, rendues par modules/booster-history.js.
// Dépend de : allCollectionCards/performCardAdd/applyCollectionChange/refreshCollection (tracker.js),
// allTcgdexSeries/ensureTcgdexSeriesLoaded/ensureStoredLogosLoaded/resolveCachedLogoUrl/fetchSetCardList/
// fetchSetCardDetail/computeAvailableFinishModes/cardHasFinishVariant/celebrateSetComplete (progression.js),
// isPocketCardId (card-search.js), getStoredImageFilenames (storage.js), recordValueSnapshot (stats.js), utils.js
// Etat possédé : tirages en cours (gardés tant que la page n'est pas rechargée), cartes des sets déjà ouverts

const BOOSTER_DETAIL_CONCURRENCY = 8;
const BOOSTER_RECENT_SETS = 4;

const boosterPulls = new Map(); // setId -> Map(clé carte + finition -> quantité)
const boosterSets = new Map(); // setId -> { cards, details: Map(id -> fiche), pending: Map(id -> promesse), complete }
let boosterStoredImages = null;
let boosterFinish = 'normal';
let boosterFilter = 'all';
let boosterQuery = '';
let boosterScrollBeforeSearch = 0;
let boosterCurrentSetId = null;
let boosterSaving = false;
let boosterAddedCount = 0;
let boosterStickyObserver = null;
const boosterPendingOpenings = new Map(); // setId -> ouverture dont une partie des cartes reste à ajouter
let boosterUnsavedOpenings = []; // cartes ajoutées, mais ouverture refusée par la base : proposée à nouveau

// ===== CALCULS =====

const boosterKey = (cardId, finish) => `${cardId}|${finish}`;

function parseBoosterKey(key) {
    const separator = key.indexOf('|');
    return { cardId: key.slice(0, separator), finish: key.slice(separator + 1) };
}

// Un numéro (« 25 », « 025 », « 25/165 ») place la carte exacte en premier ; sinon recherche dans le nom.
function matchBoosterCards(cards, query) {
    const text = normalizeForMatch(query).replace(/\s*\/.*$/, '');
    if (!text) return { cards, exact: null };
    if (/^\d+$/.test(text)) {
        const number = String(Number(text));
        const plain = card => (/^\d+$/.test(card.localId) ? String(Number(card.localId)) : '');
        const exact = cards.find(card => plain(card) === number) || null;
        const others = cards.filter(card => card !== exact && plain(card).startsWith(number));
        return { cards: exact ? [exact, ...others] : others, exact };
    }
    const found = cards.filter(card =>
        normalizeForMatch(card.name).includes(text) || normalizeForMatch(card.localId).startsWith(text));
    return { cards: found, exact: found.length === 1 ? found[0] : null };
}

// items : [{ card, finish, quantity }]. ownedIds : identifiants déjà en collection, toutes finitions confondues
// (même règle que le pourcentage d'un set dans Progression).
function computeBoosterRecap(items, ownedIds) {
    const recap = { count: 0, value: 0, unpriced: 0, best: null, fresh: [], doubles: [] };
    const byCard = new Map();
    items.forEach(({ card, finish, quantity }) => {
        const price = getMarketValueForFinish(card, finish) || 0;
        recap.count += quantity;
        recap.value += price * quantity;
        if (!price) recap.unpriced += quantity;
        if (!recap.best || price > recap.best.price) recap.best = { card, finish, price };
        const entry = byCard.get(card.id) || { card, quantity: 0 };
        entry.quantity += quantity;
        byCard.set(card.id, entry);
    });
    byCard.forEach(({ card, quantity }) => {
        const isNew = !ownedIds.has(card.id);
        if (isNew) recap.fresh.push(card);
        const extra = quantity - (isNew ? 1 : 0);
        if (extra > 0) recap.doubles.push({ card, quantity: extra });
    });
    recap.doubleCount = recap.doubles.reduce((sum, d) => sum + d.quantity, 0);
    return recap;
}

// Ligne d'historique pour les cartes qui viennent d'être ajoutées. previous : début du même tirage, quand un
// premier essai n'a pas pu tout ajouter. ownedIds : collection avant l'ajout.
function buildBoosterOpening(previous, { setId, setName, items, ownedIds, origin }) {
    const recap = computeBoosterRecap(items, ownedIds);
    const cards = items.map(({ card, finish, quantity }) => ({
        id: card.id, name: card.name || '', number: card.localId || '', image: card.image || '',
        finish, quantity, price: getMarketValueForFinish(card, finish) || 0
    }));
    return {
        id: previous?.id || newBoosterId(),
        opened_at: previous?.opened_at || new Date().toISOString(),
        set_id: setId,
        set_name: setName,
        ...boosterOriginColumns(origin),
        value: Math.round(((previous?.value || 0) + recap.value) * 100) / 100,
        fresh_count: (previous?.fresh_count || 0) + recap.fresh.length,
        cards: [...(previous?.cards || []), ...cards]
    };
}

// Derniers sets dont une carte a été ajoutée depuis un booster, du plus récent au plus ancien
function getRecentBoosterSetIds(cards, limit = BOOSTER_RECENT_SETS) {
    const ids = [...cards]
        .filter(card => card.tcgdex_id && card.acquisition_type === 'pack')
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .map(card => getSetIdFromTcgdexId(card.tcgdex_id));
    return [...new Set(ids)].slice(0, limit);
}

// ===== DONNÉES =====

function findBoosterSet(setId) {
    for (const series of allTcgdexSeries) {
        const set = (series.sets || []).find(s => s.id === setId);
        if (set) return set;
    }
    return null;
}

const getBoosterPull = setId => boosterPulls.get(setId) || new Map();
const getOwnedIds = () => new Set(allCollectionCards.map(card => card.tcgdex_id).filter(Boolean));

async function loadBoosterSet(setId) {
    if (!boosterSets.has(setId)) {
        const [cards, stored] = await Promise.all([fetchSetCardList(setId), boosterStoredImages || getStoredImageFilenames()]);
        boosterStoredImages = stored;
        if (cards.length === 0) return null;
        boosterSets.set(setId, { cards, details: new Map(), pending: new Map(), complete: false });
    }
    return boosterSets.get(setId);
}

// Fiche complète, demandée une seule fois. Un échec n'est pas retenu : sans elle, la carte serait enregistrée
// sans série ni prix.
function loadBoosterDetail(set, card) {
    if (set.details.has(card.id)) return Promise.resolve(set.details.get(card.id));
    if (!set.pending.has(card.id)) {
        set.pending.set(card.id, fetchSetCardDetail(card).then(detail => {
            if (!detail?.set) throw new Error(`Fiche TCGdex indisponible : ${card.id}`);
            set.details.set(card.id, detail);
            return detail;
        }).finally(() => set.pending.delete(card.id)));
    }
    return set.pending.get(card.id);
}

// Les cartes s'affichent tout de suite ; raretés et finitions arrivent ensuite
async function loadBoosterDetails(setId, set) {
    if (set.complete || set.loading) return;
    set.loading = true;
    const queue = [...set.cards];
    await Promise.all(Array.from({ length: BOOSTER_DETAIL_CONCURRENCY }, async () => {
        while (queue.length > 0) await loadBoosterDetail(set, queue.shift()).catch(() => {});
    }));
    set.loading = false;
    set.complete = true;
    if (getBoosterRoute().step === 'draw' && boosterCurrentSetId === setId) renderBoosterFilters(set);
}

async function getBoosterItems(set, pull) {
    return Promise.all([...pull].map(async ([key, quantity]) => {
        const { cardId, finish } = parseBoosterKey(key);
        const card = await loadBoosterDetail(set, set.cards.find(c => c.id === cardId));
        return { key, card, finish, quantity };
    }));
}

// ===== AFFICHAGE =====

function getBoosterRoute() {
    const [, page, setId, step] = window.location.hash.replace('#', '').split('/');
    if (page !== 'booster') return { step: null };
    if (!setId) return { step: 'sets' };
    if (setId === 'historique') return step ? { step: 'opening', openingId: step } : { step: 'history' };
    return { setId: decodeURIComponent(setId), step: { bilan: 'recap', fin: 'done' }[step] || 'draw' };
}

const boosterHash = (setId, step) => `#/booster/${encodeURIComponent(setId)}${step ? `/${step}` : ''}`;
const plural = (count, one, many = `${one}s`) => `${count} ${count > 1 ? many : one}`;
const boosterNoImage = name => `<span class="booster-noimg">${escapeHtml(name || '')}</span>`;

function boosterImage(card, { size = 'low', lazy = true } = {}) {
    let url = card.image ? `${card.image}/${size}.webp` : '';
    if (!url && boosterStoredImages?.has(`${sanitizeForPath(card.id)}.jpg`)) {
        url = supabaseClient.storage.from('card-images').getPublicUrl(getTcgdexImagePath(card.id)).data.publicUrl;
    }
    if (!url) return boosterNoImage(card.name);
    return `<img src="${escapeHtml(url)}" alt="" data-name="${escapeHtml(card.name || '')}"${lazy ? ' loading="lazy"' : ''}>`;
}

function boosterLogo(set) {
    const url = set && resolveCachedLogoUrl(set.id, set.logo, { host: false });
    return url ? `<img src="${escapeHtml(url)}" alt="" loading="lazy" data-logo>` : '<i class="ti ti-cards" aria-hidden="true"></i>';
}

// Image absente chez TCGdex : autre format pour un logo, autre langue pour une carte, puis un repli lisible
function handleBoosterImageError(event) {
    const img = event.target;
    if (img.tagName !== 'IMG') return;
    if (!img.dataset.retried) {
        img.dataset.retried = '1';
        const next = 'logo' in img.dataset ? img.src.replace(/\.webp$/, '.png') : img.src.replace('/fr/', '/en/');
        if (next !== img.src) { img.src = next; return; }
    }
    img.outerHTML = 'logo' in img.dataset ? '<i class="ti ti-cards" aria-hidden="true"></i>' : boosterNoImage(img.dataset.name);
}

function boosterHeader(backHash, title, { logo = '', hint = '', end = '' } = {}) {
    return `
        <div class="booster-header">
            <a class="booster-back" href="${backHash}" aria-label="Retour"><i class="ti ti-arrow-left" aria-hidden="true"></i></a>
            ${logo ? `<span class="booster-header-logo">${logo}</span>` : ''}
            <div><h1>${title}</h1>${hint ? `<p>${hint}</p>` : ''}</div>
            ${end ? `<span class="booster-header-end">${end}</span>` : ''}
        </div>`;
}

const boosterLoading = '<div class="booster-message"><span class="loading"></span></div>';
const boosterError = text => `
    <div class="booster-message"><p>${text}</p>
        <button type="button" data-action="retry"><i class="ti ti-refresh" aria-hidden="true"></i> Réessayer</button>
    </div>`;

async function renderBooster() {
    const root = document.getElementById('booster-root');
    const route = getBoosterRoute();
    if (!root || !route.step) return;
    bindBoosterEvents(root);
    // Pendant le tirage, la barre du bas laisse sa place au bouton de l'étape
    document.body.classList.toggle('booster-focus', route.step === 'draw' || route.step === 'recap');

    const isCurrent = () => {
        const now = getBoosterRoute();
        return now.step === route.step && now.setId === route.setId && now.openingId === route.openingId;
    };
    if (route.step === 'history' || route.step === 'opening') return showBoosterHistory(root, route, isCurrent);

    const ready = route.step === 'sets' ? allTcgdexSeries.length > 0 : boosterSets.has(route.setId);
    if (!ready) root.innerHTML = boosterHeader(route.setId ? '#/booster' : '#/add', 'Ouvrir un booster') + boosterLoading;

    try {
        await Promise.all([ensureTcgdexSeriesLoaded(), ensureStoredLogosLoaded()]);
        if (route.step === 'sets') {
            if (isCurrent()) renderBoosterSets(root);
            return;
        }
        const set = await loadBoosterSet(route.setId);
        if (!isCurrent()) return;
        if (!set) {
            root.innerHTML = boosterHeader('#/booster', 'Ouvrir un booster') +
                '<div class="booster-message"><p>Les cartes de cette extension ne sont pas encore disponibles.</p></div>';
            return;
        }
        if (route.step === 'draw') return renderBoosterDraw(root, route.setId, set);
        if (route.step === 'done' && boosterAddedCount > 0) return renderBoosterDone(root, route.setId);
        if (route.step === 'done' || getBoosterPull(route.setId).size === 0) return window.location.replace(boosterHash(route.setId));

        root.innerHTML = boosterHeader(boosterHash(route.setId), 'Bilan du tirage') + boosterLoading;
        // Sans l'historique, le bilan reste utilisable : seuls les produits déjà entamés ne sont pas proposés
        const [items] = await Promise.all([
            getBoosterItems(set, getBoosterPull(route.setId)),
            loadBoosterOpenings().catch(error => console.error('Historique des boosters :', error))
        ]);
        if (isCurrent()) renderBoosterRecap(root, route.setId, items);
    } catch (error) {
        console.error('Mode booster :', error);
        if (isCurrent()) {
            root.innerHTML = boosterHeader(route.step === 'recap' ? boosterHash(route.setId) : route.setId ? '#/booster' : '#/add', 'Ouvrir un booster') +
                boosterError('TCGdex ne répond pas. Ton tirage est gardé.');
        }
    }
}

async function showBoosterHistory(root, route, isCurrent) {
    const back = route.step === 'opening' ? boosterHash('historique') : '#/booster';
    root.innerHTML = boosterHeader(back, 'Mes ouvertures') + boosterLoading;
    try {
        await Promise.all([
            loadBoosterOpenings(),
            // Noms d'extension à jour et images hébergées chez nous : utiles, mais pas indispensables
            ensureTcgdexSeriesLoaded().catch(() => {}),
            boosterStoredImages || getStoredImageFilenames().then(stored => { boosterStoredImages = stored; }).catch(() => {})
        ]);
        if (!isCurrent()) return;
        if (route.step === 'opening') renderBoosterOpening(root, route.openingId);
        else renderBoosterHistory(root);
    } catch (error) {
        console.error('Historique des boosters :', error);
        if (isCurrent()) root.innerHTML = boosterHeader(back, 'Mes ouvertures') + boosterError('Impossible de charger tes ouvertures.');
    }
}

// --- Étape 1 : l'extension ---

function boosterSetTile(set, href = boosterHash(set.id)) {
    return `
        <a class="booster-set" href="${href}">
            <span class="booster-set-logo">${boosterLogo(set)}</span>
            <strong>${escapeHtml(set.name || '')}</strong>
            <small>${plural(set.cardCount?.total || 0, 'carte')}</small>
        </a>`;
}

function renderBoosterSets(root) {
    const recent = getRecentBoosterSetIds(allCollectionCards).map(findBoosterSet).filter(Boolean);
    root.innerHTML = `
        ${boosterHeader('#/add', 'Quelle extension ?', { end: '<a class="booster-link-btn" href="#/booster/historique">Mes ouvertures</a>' })}
        ${recent.length > 0 ? `<h2>Tes dernières</h2><div class="booster-sets">${recent.map(set => boosterSetTile(set)).join('')}</div>` : ''}
        <div class="booster-sets-title">
            <h2>Toutes les extensions</h2>
            <input type="search" id="booster-set-search" placeholder="Chercher une extension" aria-label="Chercher une extension" autocomplete="off">
        </div>
        <div id="booster-all-sets"></div>`;
    renderBoosterSetList();
}

function renderBoosterSetList() {
    document.getElementById('booster-all-sets').innerHTML = boosterSetListHtml(document.getElementById('booster-set-search').value, setId => boosterHash(setId));
}

// Toutes les extensions, série par série. hrefOf : adresse ouverte par une tuile (aussi utilisé par modules/finder.js)
function boosterSetListHtml(search, hrefOf) {
    const query = normalizeForMatch(search);
    return allTcgdexSeries.map(series => {
        const inSeries = normalizeForMatch(series.name).includes(query);
        const sets = (series.sets || [])
            .filter(set => set.cardCount?.total > 0 && !isPocketCardId(set.id) && (inSeries || normalizeForMatch(set.name).includes(query)))
            .reverse(); // la plus récente d'abord
        return sets.length > 0 ? `<h3>${escapeHtml(series.name || '')}</h3><div class="booster-sets">${sets.map(set => boosterSetTile(set, hrefOf(set.id))).join('')}</div>` : '';
    }).join('') || '<div class="booster-message"><p>Aucune extension à ce nom.</p></div>';
}

// --- Étape 2 : le tirage ---

function renderBoosterDraw(root, setId, set) {
    if (boosterCurrentSetId !== setId) {
        boosterCurrentSetId = setId;
        boosterFinish = 'normal';
        boosterFilter = 'all';
    }
    boosterQuery = '';
    const info = findBoosterSet(setId);
    root.innerHTML = `
        ${boosterHeader('#/booster', 'Tes cartes tirées', { logo: boosterLogo(info), hint: `${escapeHtml(info?.name || '')} · un appui = un exemplaire` })}
        <div class="booster-tools">
            <input type="search" id="booster-search" placeholder="Numéro ou nom" aria-label="Numéro ou nom de la carte" autocomplete="off" enterkeyhint="done">
            <div class="booster-filters" id="booster-filters"></div>
        </div>
        <div class="booster-cards" id="booster-cards"></div>
        <div class="booster-bar" id="booster-tray"></div>`;
    watchBoosterTools(root);
    renderBoosterFilters(set);
    renderBoosterCards(set);
    renderBoosterTray(set);
    loadBoosterDetails(setId, set);
}

// La barre de recherche ne prend un fond qu'une fois collée en haut, quand l'en-tête a quitté l'écran
function watchBoosterTools(root) {
    boosterStickyObserver?.disconnect();
    const tools = root.querySelector('.booster-tools');
    boosterStickyObserver = new IntersectionObserver(([entry]) => {
        tools.classList.toggle('stuck', !entry.isIntersecting);
    }, { rootMargin: `-${parseInt(getComputedStyle(tools).top, 10) || 0}px 0px 0px` });
    boosterStickyObserver.observe(root.querySelector('.booster-header'));
}

function renderBoosterFilters(set) {
    const container = document.getElementById('booster-filters');
    if (!container) return;
    const group = (label, action, current, options) => `
        <div class="view-toggle" role="group" aria-label="${label}">${options.map(([value, text]) => `
            <button type="button" class="view-toggle-btn${value === current ? ' active' : ''}" data-action="${action}" data-value="${escapeHtml(value)}" aria-pressed="${value === current}">${escapeHtml(text)}</button>`).join('')}
        </div>`;
    const finishes = [...computeAvailableFinishModes([...set.details.values()])];
    container.innerHTML =
        group('Afficher', 'filter', boosterFilter, [['all', 'Toutes'], ['missing', 'Manquantes'], ...(set.complete ? [['rare', 'Rares']] : [])]) +
        (set.complete
            ? (finishes.length > 1 ? group('Finition de la carte', 'finish', boosterFinish, finishes) : '')
            : '<span class="booster-hint">Chargement des finitions…</span>');
}

function boosterCardQuantity(cardId) {
    let quantity = 0;
    getBoosterPull(boosterCurrentSetId).forEach((count, key) => { if (parseBoosterKey(key).cardId === cardId) quantity += count; });
    return quantity;
}

function boosterCardHtml(card, set, ownedIds) {
    const quantity = boosterCardQuantity(card.id);
    const owned = ownedIds.has(card.id);
    const detail = set.details.get(card.id);
    const unavailable = boosterFinish !== 'normal' && detail && !cardHasFinishVariant(detail, boosterFinish);
    const label = `${card.name}, numéro ${card.localId}${owned ? ', possédée' : ''}${quantity ? `, tirée ${quantity} fois` : ''}`;
    return `
        <button type="button" class="booster-card${quantity ? ' pulled' : ''}${unavailable ? ' unavailable' : ''}" data-action="pull" data-id="${escapeHtml(card.id)}" aria-label="${escapeHtml(label)}">
            <span class="booster-card-img">${boosterImage(card)}${owned ? '<span class="booster-owned">Possédée</span>' : ''}</span>
            ${quantity ? `<span class="booster-qty">${quantity}</span>` : ''}
            <span class="booster-card-label"><b>${escapeHtml(card.localId)}</b> ${escapeHtml(card.name)}</span>
        </button>`;
}

function renderBoosterCards(set) {
    const ownedIds = getOwnedIds();
    let { cards } = matchBoosterCards(set.cards, boosterQuery);
    if (boosterFilter === 'missing') cards = cards.filter(card => !ownedIds.has(card.id));
    if (boosterFilter === 'rare') {
        cards = cards.filter(card => !['commune', 'peu commune', 'common', 'uncommon'].includes(normalizeForMatch(set.details.get(card.id)?.rarity)));
    }
    document.getElementById('booster-cards').innerHTML = cards.map(card => boosterCardHtml(card, set, ownedIds)).join('') ||
        '<div class="booster-message"><p>Aucune carte ne correspond.</p></div>';
}

// Remplace une seule vignette, en gardant son image déjà chargée
function refreshBoosterCard(set, cardId) {
    const old = document.querySelector(`#booster-cards [data-id="${CSS.escape(cardId)}"]`);
    if (!old) return;
    const holder = document.createElement('div');
    holder.innerHTML = boosterCardHtml(set.cards.find(c => c.id === cardId), set, getOwnedIds());
    const fresh = holder.firstElementChild;
    const oldImg = old.querySelector('img');
    if (oldImg) fresh.querySelector('img, .booster-noimg').replaceWith(oldImg);
    const hadFocus = document.activeElement === old;
    old.replaceWith(fresh);
    if (hadFocus) fresh.focus({ preventScroll: true });
}

function renderBoosterTray(set, { scrollToEnd = false } = {}) {
    const tray = document.getElementById('booster-tray');
    const pull = getBoosterPull(boosterCurrentSetId);
    const count = [...pull.values()].reduce((sum, quantity) => sum + quantity, 0);
    if (count === 0) {
        tray.innerHTML = '<div class="booster-bar-row"><div><strong>Aucune carte pour l\'instant</strong><small>Touche une carte ou tape son numéro</small></div></div>';
        return;
    }
    const thumbs = [...pull].map(([key, quantity]) => {
        const { cardId, finish } = parseBoosterKey(key);
        const card = set.cards.find(c => c.id === cardId);
        return `
            <button type="button" class="booster-thumb" data-action="unpull" data-key="${escapeHtml(key)}" aria-label="Retirer ${escapeHtml(card.name)}">
                ${boosterImage(card, { lazy: false })}
                ${finish !== 'normal' ? `<em title="${escapeHtml(finish)}">${escapeHtml(finish.charAt(0).toUpperCase())}</em>` : ''}
                ${quantity > 1 ? `<b>×${quantity}</b>` : ''}
            </button>`;
    }).join('');
    tray.innerHTML = `
        <div class="booster-thumbs">${thumbs}</div>
        <div class="booster-bar-row">
            <div><strong>${plural(count, 'carte')}</strong><small>Touche une vignette pour la retirer</small></div>
            <button type="button" class="btn-primary" data-action="recap">Voir le bilan</button>
        </div>`;
    if (scrollToEnd) tray.firstElementChild.scrollLeft = tray.firstElementChild.scrollWidth;
}

async function pullBoosterCard(cardId, { fromKeyboard = false } = {}) {
    const setId = boosterCurrentSetId;
    const finish = boosterFinish;
    const set = boosterSets.get(setId);
    const card = set?.cards.find(c => c.id === cardId);
    if (!card || boosterSaving) return;

    if (finish !== 'normal' && !cardHasFinishVariant(set.details.get(cardId) || {}, finish)) {
        showMessage(`${card.name} n'existe pas dans cette finition`, 'error');
        return;
    }
    if (!boosterPulls.has(setId)) boosterPulls.set(setId, new Map());
    const pull = boosterPulls.get(setId);
    const key = boosterKey(cardId, finish);
    pull.set(key, (pull.get(key) || 0) + 1);

    if (boosterQuery) {
        const input = document.getElementById('booster-search');
        input.value = '';
        boosterQuery = '';
        renderBoosterCards(set);
        window.scrollTo({ top: boosterScrollBeforeSearch, behavior: 'instant' });
        if (fromKeyboard) input.focus({ preventScroll: true });
    } else {
        refreshBoosterCard(set, cardId);
    }
    renderBoosterTray(set, { scrollToEnd: true });
}

function unpullBoosterCard(key) {
    const pull = getBoosterPull(boosterCurrentSetId);
    if (boosterSaving || !pull.has(key)) return;
    if (pull.get(key) > 1) pull.set(key, pull.get(key) - 1);
    else pull.delete(key);
    if (pull.size === 0) boosterPendingOpenings.delete(boosterCurrentSetId);
    const set = boosterSets.get(boosterCurrentSetId);
    refreshBoosterCard(set, parseBoosterKey(key).cardId);
    renderBoosterTray(set);
}

function searchBoosterCards(value) {
    if (!boosterQuery && value) boosterScrollBeforeSearch = window.scrollY;
    const cleared = boosterQuery && !value;
    boosterQuery = value;
    renderBoosterCards(boosterSets.get(boosterCurrentSetId));
    window.scrollTo({ top: cleared ? boosterScrollBeforeSearch : 0, behavior: 'instant' });
}

function submitBoosterSearch() {
    if (!boosterQuery.trim()) return;
    const { cards, exact } = matchBoosterCards(boosterSets.get(boosterCurrentSetId).cards, boosterQuery);
    if (exact) pullBoosterCard(exact.id, { fromKeyboard: true });
    else showMessage(cards.length > 0 ? 'Plusieurs cartes possibles : touche la bonne' : 'Aucune carte trouvée', 'error');
}

// --- Étape 3 : le bilan ---

function renderBoosterRecap(root, setId, items) {
    const ownedIds = getOwnedIds();
    const recap = computeBoosterRecap(items, ownedIds);
    const info = findBoosterSet(setId);
    const total = getSetTotalCount(setId) || boosterSets.get(setId).cards.length;
    const before = Math.min(getSetOwnedCount(setId), total);
    const after = Math.min(before + recap.fresh.length, total);
    const percent = count => Math.round((count / total) * 100);
    const mini = (card, note = '') => `<div class="booster-mini">${boosterImage(card)}<span>${escapeHtml(card.name)}</span>${note}</div>`;

    root.innerHTML = `
        ${boosterHeader(boosterHash(setId), 'Bilan du tirage')}
        <div class="booster-recap">
            <div class="booster-best">
                ${boosterImage(recap.best.card, { size: 'high', lazy: false })}
                <div><small>${recap.best.price > 0 ? 'Ta plus belle carte' : 'Dans ton tirage'}</small>
                    <strong>${escapeHtml(recap.best.card.name)}</strong>
                    ${recap.best.price > 0 ? `<span>${formatPrice(recap.best.price)}</span>` : ''}</div>
            </div>
            <div>
                <div class="booster-value"><small>Valeur estimée du tirage</small><strong>${formatPrice(recap.value)}</strong>
                    ${recap.unpriced > 0 ? `<small>${plural(recap.unpriced, 'carte')} sans prix connu</small>` : ''}</div>
                <div class="booster-counts">
                    <div><strong>${recap.fresh.length}</strong> ${recap.fresh.length > 1 ? 'nouvelles' : 'nouvelle'}</div>
                    <div><strong>${recap.doubleCount}</strong> ${recap.doubleCount > 1 ? 'doubles' : 'double'}</div>
                </div>
                <div class="booster-progress">
                    <p><strong>${escapeHtml(info?.name || '')}</strong><span>${percent(before)} % → <strong>${percent(after)} %</strong></span></p>
                    <div class="booster-progress-bar"><i style="width:${(before / total) * 100}%"></i><b style="width:${((after - before) / total) * 100}%"></b></div>
                    <small>${after} cartes sur ${total}${after < total ? `, encore ${total - after} à trouver` : ' : set complet !'}</small>
                </div>
                <div class="booster-origin" id="booster-origin"></div>
            </div>
        </div>
        ${recap.fresh.length > 0 ? `<h2>Nouvelles dans ta collection</h2><div class="booster-minis">${recap.fresh.map(card => mini(card)).join('')}</div>` : ''}
        ${recap.doubles.length > 0 ? `<h2>Doubles</h2><div class="booster-minis">${recap.doubles.map(({ card, quantity }) =>
            mini(card, quantity > 1 ? `<span>×${quantity}</span>` : '')).join('')}</div>` : ''}
        <div class="booster-bar booster-actions">
            <a class="booster-link-btn" href="${boosterHash(setId)}">Modifier</a>
            <button type="button" class="btn-primary" data-action="save"${boosterSaving ? ' disabled' : ''}>${recap.count > 1 ? `Ajouter les ${recap.count} cartes` : 'Ajouter la carte'}</button>
        </div>`;
    renderBoosterOriginForm(document.getElementById('booster-origin'), getBoosterOrigin(setId), { currentId: boosterPendingOpenings.get(setId)?.id });
}

// Note l'ouverture dans l'historique. Un refus de la base ne remet pas en cause les cartes, déjà ajoutées.
async function noteBoosterOpening(opening) {
    try {
        await saveBoosterOpening(opening);
        return true;
    } catch (error) {
        console.error('Historique des boosters :', error);
        return false;
    }
}

async function retryUnsavedOpenings(button) {
    button.disabled = true;
    const results = await Promise.all(boosterUnsavedOpenings.map(async opening => ({ opening, saved: await noteBoosterOpening(opening) })));
    boosterUnsavedOpenings = results.filter(r => !r.saved).map(r => r.opening);
    if (boosterUnsavedOpenings.length > 0) showMessage('Toujours impossible de noter l\'ouverture, réessaie plus tard', 'error');
    else showMessage('Ouverture notée dans l\'historique', 'success');
    if (getBoosterRoute().step === 'done') renderBooster();
}

// Enregistre les cartes une par une. Chaque carte réussie quitte le tirage : après une coupure, un nouvel essai
// n'ajoute que celles qui manquent.
async function saveBoosterPull(button) {
    const { setId, step } = getBoosterRoute();
    const set = boosterSets.get(setId);
    const pull = boosterPulls.get(setId);
    if (boosterSaving || step !== 'recap' || !set || !pull?.size) return;
    boosterSaving = true;
    button.disabled = true;

    const ownedBefore = getSetOwnedCount(setId);
    const entries = [...pull];
    const rows = [];
    const items = [];
    const ownedIds = getOwnedIds();
    let added = 0;
    let failed = 0;
    try {
        for (const [index, [key, quantity]] of entries.entries()) {
            button.textContent = `Ajout ${index + 1}/${entries.length}…`;
            const { cardId, finish } = parseBoosterKey(key);
            try {
                const card = await loadBoosterDetail(set, set.cards.find(c => c.id === cardId));
                const { row } = await performCardAdd(card, {
                    condition: 'NM', quantity, acquisitionType: 'pack', purchasePrice: 0, customImage: null, customDate: null, finish
                });
                rows.push(row);
                items.push({ card, finish, quantity });
                pull.delete(key);
                added += quantity;
            } catch (error) {
                console.error('Ajout depuis un booster :', error);
                failed += quantity;
            }
        }
        if (added > 0) {
            const opening = buildBoosterOpening(boosterPendingOpenings.get(setId), {
                setId, setName: findBoosterSet(setId)?.name || '', items, ownedIds, origin: getBoosterOrigin(setId)
            });
            const saved = await noteBoosterOpening(opening);
            if (failed > 0) {
                boosterPendingOpenings.set(setId, opening);
            } else {
                boosterPendingOpenings.delete(setId);
                boosterOrigins.delete(setId);
                if (!saved) boosterUnsavedOpenings.push(opening);
            }
            // Une ligne non renvoyée par la base : on relit la collection plutôt que d'en oublier une
            await (rows.every(Boolean) ? applyCollectionChange({ saved: rows }) : refreshCollection());
            await recordValueSnapshot();
        }
    } catch (error) {
        console.error('Mise à jour après un booster :', error);
    } finally {
        boosterSaving = false;
    }

    const now = getBoosterRoute();
    const stillHere = now.step === 'recap' && now.setId === setId;
    if (failed > 0) {
        showMessage(`${added > 0 ? `${plural(added, 'carte ajoutée', 'cartes ajoutées')}, ` : ''}${plural(failed, 'carte')} en échec : réessaie`, 'error');
        if (stillHere) renderBooster();
        return;
    }
    boosterAddedCount = added;
    if (stillHere) window.location.replace(boosterHash(setId, 'fin'));
    else showMessage(plural(added, 'carte ajoutée', 'cartes ajoutées'), 'success');

    const total = getSetTotalCount(setId);
    if (total > 0 && ownedBefore < total && getSetOwnedCount(setId) >= total) celebrateSetComplete(setId);
}

function renderBoosterDone(root, setId) {
    const name = escapeHtml(findBoosterSet(setId)?.name || '');
    root.innerHTML = `
        <div class="booster-done">
            <span class="booster-done-icon"><i class="ti ti-check" aria-hidden="true"></i></span>
            <h1>${plural(boosterAddedCount, 'carte ajoutée', 'cartes ajoutées')}</h1>
            ${boosterUnsavedOpenings.length > 0
                ? '<p>Tes cartes sont bien dans ta collection, mais l\'ouverture n\'a pas pu être notée dans l\'historique.</p><button type="button" data-action="history-retry">Réessayer de la noter</button>'
                : '<p>L\'ouverture est notée dans ton historique.</p>'}
            <a class="booster-link-btn primary" href="${boosterHash(setId)}">Ouvrir un autre booster ${name}</a>
            <a class="booster-link-btn" href="#/booster">Choisir une autre extension</a>
            <a class="booster-link-btn" href="#/booster/historique">Voir mes ouvertures</a>
            <a class="booster-link-btn" href="#/collection">Voir ma collection</a>
        </div>`;
}

// ===== ÉVÈNEMENTS =====

const BOOSTER_ACTIONS = {
    pull: el => pullBoosterCard(el.dataset.id),
    unpull: el => unpullBoosterCard(el.dataset.key),
    recap: () => { window.location.hash = boosterHash(boosterCurrentSetId, 'bilan'); },
    save: el => saveBoosterPull(el),
    retry: () => renderBooster(),
    'history-retry': el => retryUnsavedOpenings(el),
    filter: el => { boosterFilter = el.dataset.value; refreshBoosterView(); },
    finish: el => { boosterFinish = el.dataset.value; refreshBoosterView(); }
};

function refreshBoosterView() {
    const set = boosterSets.get(boosterCurrentSetId);
    renderBoosterFilters(set);
    renderBoosterCards(set);
}

function bindBoosterEvents(root) {
    if (root.dataset.bound) return;
    root.dataset.bound = 'true';
    root.addEventListener('click', event => {
        const el = event.target.closest('[data-action]');
        if (el) (BOOSTER_ACTIONS[el.dataset.action] || BOOSTER_HISTORY_ACTIONS[el.dataset.action])?.(el);
    });
    root.addEventListener('input', event => {
        if (event.target.id === 'booster-search') searchBoosterCards(event.target.value);
        if (event.target.id === 'booster-set-search') renderBoosterSetList();
        handleBoosterHistoryInput(event.target);
    });
    root.addEventListener('keydown', event => {
        if (event.key === 'Enter' && event.target.id === 'booster-search') submitBoosterSearch();
    });
    root.addEventListener('error', handleBoosterImageError, true);
}

// ===== Exports window (modules chargés indépendamment, cf fin de tracker.js) =====
window.renderBooster = renderBooster;
// Pour modules/booster-history.js
window.boosterHash = boosterHash;
window.boosterHeader = boosterHeader;
window.boosterImage = boosterImage;
window.boosterPlural = plural;
window.findBoosterSet = findBoosterSet;
// Pour modules/finder.js
window.boosterSetListHtml = boosterSetListHtml;

// Pour les tests (Vitest)
export { matchBoosterCards, computeBoosterRecap, getRecentBoosterSetIds, getBoosterRoute, pullBoosterCard, saveBoosterPull, renderBooster };
