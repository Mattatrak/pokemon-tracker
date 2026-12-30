// Recherche de la page Chercher : résultats au fil de la frappe, filtres et tri - Pokémon Tracker
// L'ajout en un geste, le comptoir et l'accueil de la page sont dans add-page.js. Styles : css/add-page.css
// Dépend de: supabaseClient/API_BASE/API_EN/allCollectionCards (tracker.js), utils.js, storage.js, card-search.js,
// refreshWishStars/renderAddHome (add-page.js)

let lastSearchResults = [];

// ===== RECHERCHE DE CARTES (TCGdex) =====

function showSearchResultsSkeleton() {
    document.getElementById('search-results').innerHTML = Array.from({ length: 6 }, () => `
        <div class="add-item" aria-hidden="true">
            <div class="skeleton add-item-skeleton"></div>
            <div class="skeleton" style="height:14px; width:70%; margin-top:10px;"></div>
        </div>
    `).join('');
}

let searchRequestId = 0;

// ===== CHARGEMENT DES FICHES À LA DEMANDE =====
// La liste TCGdex ne donne que id/nom/numéro/image : rareté, set et prix n'existent que dans la fiche
// complète. Avant, TOUTES les fiches des résultats étaient téléchargées (322 requêtes pour "Pikachu",
// 24 cartes affichées). Désormais : fiches des seules cartes affichées (+ la page suivante en
// avance), 8 requêtes à la fois, cache pour la session, annulation quand une nouvelle recherche
// démarre. Les tris/filtres qui ont besoin de toutes les fiches (prix, rareté, série) les chargent
// à ce moment-là, pas avant.
const CATALOGUE_DETAIL_CONCURRENCY = 8;
const CATALOGUE_REQUEST_TIMEOUT_MS = 15000;
const catalogueDetailCache = new Map(); // id TCGdex -> fiche complète
let catalogueController = null;         // annule les requêtes de la recherche précédente
let catalogueAllLoaded = false;         // vrai quand toutes les fiches de la recherche sont chargées
let catalogueRenderToken = 0;           // invalide un rendu devenu obsolète
let catalogueStoredFilenames = null;    // images déjà hébergées (une lecture par recherche, au besoin)

// fetchWithTimeout() ignore son délai quand on lui donne un signal : on combine donc les deux ici.
function catalogueRequestSignal(signal) {
    if (typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function') {
        return AbortSignal.any([signal, AbortSignal.timeout(CATALOGUE_REQUEST_TIMEOUT_MS)]);
    }
    return signal;
}

// Fiche FR, sinon EN, sinon rien (null) : l'appelant garde alors la version "brève" de la liste.
async function fetchCatalogueCardDetail(id, signal) {
    for (const base of [API_BASE, API_EN]) {
        try {
            const response = await fetchWithTimeout(`${base}/cards/${id}`, { signal: catalogueRequestSignal(signal) });
            const detail = await response.json();
            if (detail && !detail.status) return detail;
        } catch (error) {
            if (signal.aborted) throw error;
        }
    }
    return null;
}

// Remplace les versions brèves par les fiches complètes déjà en cache.
function resolveCatalogueCards(cards) {
    return cards.map(card => catalogueDetailCache.get(card.id) || card);
}

// Charge les fiches manquantes de `cards` (8 à la fois), puis les met en cache. Silencieux si la
// recherche est annulée en cours de route : l'appelant compare son jeton avant d'utiliser le résultat.
async function loadCatalogueDetails(cards, signal) {
    const pending = cards.filter(c => c.id && !catalogueDetailCache.has(c.id));
    let next = 0;
    const worker = async () => {
        while (next < pending.length && !signal.aborted) {
            const card = pending[next++];
            try {
                const detail = await fetchCatalogueCardDetail(card.id, signal);
                if (detail) catalogueDetailCache.set(card.id, detail);
            } catch {
                return;
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(CATALOGUE_DETAIL_CONCURRENCY, pending.length) }, worker));

    // Pour les cartes sans image TCGdex, vérifier si on en a déjà une stockée nous-mêmes
    if (signal.aborted) return;
    const needsLocalImage = cards.some(c => {
        const resolved = catalogueDetailCache.get(c.id);
        return resolved && !resolved.image && resolved._localImage === undefined;
    });
    if (!needsLocalImage) return;
    if (!catalogueStoredFilenames) catalogueStoredFilenames = await getStoredImageFilenames();
    for (const card of cards) {
        const resolved = catalogueDetailCache.get(card.id);
        if (!resolved || resolved.image || resolved._localImage !== undefined) continue;
        if (catalogueStoredFilenames.has(`${sanitizeForPath(card.id)}.jpg`)) {
            const { data } = supabaseClient.storage.from('card-images').getPublicUrl(getTcgdexImagePath(card.id));
            resolved._localImage = data.publicUrl;
        } else {
            resolved._localImage = null;
        }
    }
}

// Appelée par tracker.js quand le champ de recherche est vidé : plus aucune requête ne doit partir.
function cancelCatalogueSearch() {
    searchRequestId++;
    catalogueRenderToken++;
    if (catalogueController) catalogueController.abort();
    catalogueController = null;
    catalogueFiltersPromise = null;
    closeCatalogueFilterPicker();
}

// Suggestion touchée sur l'accueil de la page : même recherche que si elle avait été tapée
function runSuggestedCatalogueSearch(term) {
    document.getElementById('card-search').value = term;
    searchCards();
}

// Recherches recentes (retour utilisateur 2026-09, "on pourrait ajouter les recherches recentes")
// : localStorage, meme convention que les autres preferences d'affichage de ce projet
// (dashboardWidgetOrder...) - jamais synchronise entre appareils, pas critique. Plus recent en
// premier, dedupliqué insensible a la casse (retaper "pikachu" apres "Pikachu" fait juste remonter
// l'entree existante en tete plutot que d'avoir les deux versions cote a cote).
const CATALOGUE_RECENT_SEARCHES_KEY = 'catalogueRecentSearches';
const CATALOGUE_RECENT_SEARCHES_MAX = 6;

function getRecentCatalogueSearches() {
    try {
        const stored = JSON.parse(localStorage.getItem(CATALOGUE_RECENT_SEARCHES_KEY) || '[]');
        return Array.isArray(stored) ? stored.filter(t => typeof t === 'string' && t.trim()) : [];
    } catch (e) { return []; } // stockage corrompu, repli sur aucun historique
}

function recordRecentCatalogueSearch(term) {
    const recent = getRecentCatalogueSearches().filter(t => t.toLowerCase() !== term.toLowerCase());
    recent.unshift(term);
    localStorage.setItem(CATALOGUE_RECENT_SEARCHES_KEY, JSON.stringify(recent.slice(0, CATALOGUE_RECENT_SEARCHES_MAX)));
}

function catalogueSearchNoResultsHtml(search) {
    return `
        <div class="app-empty-state catalogue-search-empty">
            <svg class="app-empty-icon" viewBox="0 0 100 100" aria-hidden="true">
                <circle cx="44" cy="44" r="28" fill="none" stroke="currentColor" stroke-width="3"/>
                <line x1="64" y1="64" x2="86" y2="86" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
                <line x1="34" y1="44" x2="54" y2="44" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
            </svg>
            <div class="app-empty-title">Aucune carte trouvée</div>
            <p class="app-empty-text">Rien ne correspond à « ${escapeHtml(search)} ». Vérifie l'orthographe, ou tape le numéro écrit en bas de la carte.</p>
        </div>
    `;
}

// Cartes brèves de TCGdex pour plusieurs requêtes ({ lang, params }), dédupliquées, sans Pokémon Pocket (audit
// 2026-12-23, C2 : elles n'existent pas en papier). failed : au moins une requête n'a pas abouti.
async function fetchCatalogueBriefs(requests, signal) {
    const settled = await Promise.allSettled(requests.map(({ base, params }) =>
        fetchWithTimeout(`${base}/cards?${params}`, { signal: catalogueRequestSignal(signal) }).then(r => {
            if (r.status >= 500) throw new Error(`TCGdex ${r.status}`);
            return r.json();
        })
    ));
    const cards = new Map();
    settled.forEach(result => {
        if (result.status !== 'fulfilled' || !Array.isArray(result.value)) return;
        result.value.forEach(card => {
            if (!cards.has(card.id) && !isPocketCardId(card.id)) cards.set(card.id, card);
        });
    });
    return { cards: [...cards.values()], failed: settled.some(r => r.status === 'rejected') };
}

function catalogueCardSearchFields(card) {
    const set = catalogueSetIndex?.get(getSetIdFromTcgdexId(card.id));
    return { name: card.name, sets: set?.names, number: card.localId, totals: set?.totals };
}

// Requêtes TCGdex pour un seul mot de la recherche (cf card-search.js) : large, le tri fin se fait chez nous.
function catalogueAnchorRequests(anchor, nameValues) {
    const values = [];
    if (nameValues.length > 0) values.push(['name', nameValues.join('|')]);
    if (anchor.type === 'number') {
        // « eq: » suivi d'une liste compare le numéro exact ; sans lui, « 25 » ramène aussi 125 et 250.
        values.push(['localId', `eq:${[...new Set([1, 2, 3].map(size => anchor.value.padStart(size, '0')))].join('|')}|${anchor.value}`]);
    } else if (anchor.type === 'code') {
        values.push(['localId', anchor.value]);
    }
    const setIds = [...(catalogueSetIndex || [])]
        .filter(([, set]) => set.names.some(name => normalizeSearchText(name).includes(anchor.value)))
        .map(([id]) => id)
        .filter(id => !isPocketCardId(id));
    if (setIds.length > 0) values.push(['set', setIds.join('|')]);
    return values.flatMap(([field, value]) => [API_BASE, API_EN].map(base => ({ base, params: `${field}=${encodeURIComponent(value)}` })));
}

// { cards, failed, approximate } : approximate quand seules des cartes au nom proche existent (faute de frappe).
async function findCatalogueCards(search, signal) {
    await ensureCatalogueSets(signal);
    const query = parseCardSearch(search);
    const anchor = getSearchAnchor(query);
    if (!anchor) return { cards: [], failed: false, approximate: false };

    // L’illustrateur n’est pas dans la liste brève : cherché à part, avec le texte complet (trois lettres au moins).
    const illustratorRequests = search.length < 3 || /\d/.test(search) ? [] : [API_BASE, API_EN]
        .map(base => ({ base, params: `illustrator=${encodeURIComponent(search)}` }));
    // Une seule lettre (« N ») : nom exact, sinon presque tout le catalogue correspondrait.
    const nameValues = anchor.type === 'number' ? []
        : anchor.value.length === 1 ? [`eq:${anchor.value.toUpperCase()}`]
            : getAccentVariants(anchor.value);

    const [main, byIllustrator] = await Promise.all([
        fetchCatalogueBriefs(catalogueAnchorRequests(anchor, nameValues), signal),
        fetchCatalogueBriefs(illustratorRequests, signal)
    ]);
    let matches = filterCardsByQuery(main.cards, query, catalogueCardSearchFields);
    // « 25/1 » en route vers « 25/165 » : les extensions dont le total commence ainsi
    if (matches.length === 0 && query.total) matches = filterCardsByQuery(main.cards, query, catalogueCardSearchFields, { partialTotal: true });
    const ids = new Set(matches.map(c => c.id));
    const cards = [...matches, ...byIllustrator.cards.filter(c => !ids.has(c.id))];
    const failed = main.failed || byIllustrator.failed;
    const fragments = anchor.type === 'text' ? getFuzzyFragments(anchor.value) : [];
    if (cards.length > 0 || failed || fragments.length === 0) return { cards, failed, approximate: false };

    const near = await fetchCatalogueBriefs(catalogueAnchorRequests(anchor, fragments.flatMap(getAccentVariants)), signal);
    return { cards: filterCardsByQuery(near.cards, query, catalogueCardSearchFields, { fuzzy: true }), failed: near.failed, approximate: true };
}

// Toutes les cartes d'une extension. TCGdex renvoie aussi les extensions voisines (« me02 » ramène « me02.5 »).
async function findCatalogueSetCards(setId, signal) {
    await ensureCatalogueSets(signal);
    const { cards, failed } = await fetchCatalogueBriefs([API_BASE, API_EN].map(base => ({ base, params: `set=${encodeURIComponent(setId)}` })), signal);
    return { cards: cards.filter(card => getSetIdFromTcgdexId(card.id) === setId), failed, approximate: false };
}

// recordHistory=false au fil de la frappe : sinon « s », « st », « sta » finiraient dans les recherches récentes.
// setId : extension touchée sur l'accueil de la page, son nom seul en ramènerait parfois plusieurs.
async function searchCards({ recordHistory = true, setId = null } = {}) {
    const search = document.getElementById('card-search').value.trim();
    if (!search) return;

    if (recordHistory) recordRecentCatalogueSearch(search);

    cancelCatalogueSearch();
    const myRequestId = searchRequestId;
    const controller = new AbortController();
    catalogueController = controller;

    // Les résultats précédents restent en place, estompés, jusqu'aux nouveaux : la page ne saute pas à chaque lettre
    const container = document.getElementById('search-results');
    if (!isCatalogueShown() || !container.querySelector('[data-card-id]')) {
        resetCatalogueResultsChrome();
        showSearchResultsSkeleton();
    }
    container.classList.add('is-refreshing');
    setCatalogueShown(true);

    try {
        const { cards, failed, approximate } = await (setId ? findCatalogueSetCards(setId, controller.signal) : findCatalogueCards(search, controller.signal));

        // Une recherche plus récente a déjà démarré entre-temps : on abandonne celle-ci
        if (myRequestId !== searchRequestId) return;

        if (cards.length === 0) {
            resetCatalogueResultsChrome();
            // Des appels ont échoué : on ne sait pas si la carte existe, ne pas dire qu'elle est introuvable
            if (failed) showCatalogueSearchError('Le catalogue TCGdex ne répond pas, réessaie dans un instant');
            else container.innerHTML = catalogueSearchNoResultsHtml(search);
            return;
        }

        catalogueStoredFilenames = null;
        setCatalogueNote(approximate ? `Rien d'exact pour « ${search} », voici les noms les plus proches` : '');
        await displaySearchResults(cards, controller.signal, setId ? null : parseCardSearch(search).total);
    } catch (error) {
        if (myRequestId !== searchRequestId) return;
        console.error(error);
        showCatalogueSearchError('Erreur lors de la recherche');
    } finally {
        if (myRequestId === searchRequestId) container.classList.remove('is-refreshing');
    }
}

function showCatalogueSearchError(text) {
    resetCatalogueResultsChrome();
    document.getElementById('search-results').innerHTML = `
        <div class="app-empty-state catalogue-search-empty">
            <p class="app-empty-text">${escapeHtml(text)}</p>
            <button type="button" class="catalogue-load-more-btn" onclick="searchCards({ recordHistory: false })">Réessayer</button>
        </div>`;
}

// L'accueil de la page (add-page.js) ou les résultats, jamais les deux
const isCatalogueShown = () => !document.getElementById('add-results').hidden;

function setCatalogueShown(shown) {
    document.getElementById('add-results').hidden = !shown;
    document.getElementById('add-home').hidden = shown;
}

function setCatalogueNote(text) {
    const note = document.getElementById('catalogue-results-note');
    note.textContent = text;
    note.hidden = !text;
}

// Compteur, filtres, extensions et « Charger plus » décrivent les résultats affichés : ils partent avec eux.
function resetCatalogueResultsChrome() {
    lastFilteredResults = [];
    document.getElementById('catalogue-results-count').textContent = '';
    document.getElementById('catalogue-load-more-row').style.display = 'none';
    document.getElementById('catalogue-set-row').innerHTML = '';
    setCatalogueNote('');
    setCatalogueToolsVisible(false);
}

function showCatalogueSearchReady() {
    resetCatalogueResultsChrome();
    document.getElementById('search-results').innerHTML = '';
    setCatalogueShown(false);
    window.renderAddHome();
}

// `briefs` : la liste brève de TCGdex. Rien n'est téléchargé de plus ici : applySearchFilters() charge
// seulement les fiches de la première page.
async function displaySearchResults(briefs, signal, printedTotal) {
    lastSearchResults = resolveCatalogueCards(briefs);
    catalogueAllLoaded = false;
    resetSearchFilters();
    renderCatalogueSetRow(printedTotal);
    setCatalogueToolsVisible(lastSearchResults.length > CATALOGUE_TOOLS_FROM);
    await applySearchFilters(signal);
}

// ===== « 25/165 » : QUELLE EXTENSION ? =====
// Plusieurs extensions partagent le même total : leurs logos permettent de garder la bonne d'un geste.

let catalogueSetChoice = null;

function catalogueSetLogoHtml(id, name, logo) {
    const url = resolveCachedLogoUrl(id, logo, { host: false });
    return url ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(name)}" loading="lazy" onerror="this.outerHTML='<span>' + this.alt.replace(/</g, '&lt;') + '</span>'">` : `<span>${escapeHtml(name)}</span>`;
}

function renderCatalogueSetRow(printedTotal) {
    catalogueSetChoice = null;
    const ids = printedTotal ? [...new Set(lastSearchResults.map(card => getSetIdFromTcgdexId(card.id)))] : [];
    document.getElementById('catalogue-set-row').innerHTML = ids.length < 2 ? '' : `
        <p>${ids.length} extensions correspondent, touche la tienne :</p>
        <div class="add-sets">${ids.map(id => {
            const set = catalogueSetIndex?.get(id);
            return `<button type="button" class="add-set" data-set-choice="${escapeHtml(id)}" aria-pressed="false">${catalogueSetLogoHtml(id, set?.names[0] || id, set?.logo)}</button>`;
        }).join('')}</div>`;
}

function chooseCatalogueSet(setId) {
    catalogueSetChoice = catalogueSetChoice === setId ? null : setId;
    document.querySelectorAll('[data-set-choice]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.setChoice === catalogueSetChoice)));
    applySearchFilters();
}

// ===== FILTRES (rareté, série) : bouton « Ajouter un filtre » + puces, comme la page Collection =====
// Même fonctionnement et mêmes classes CSS que modules/collection.js (« + Ajouter un filtre »), mais
// logique propre : les valeurs proposées viennent des fiches complètes de la recherche, chargées au
// premier besoin (ensureCatalogueFiltersReady). Clics gérés par délégation (data-cf-*), sans onclick.
const CATALOGUE_FILTER_TYPES = [
    { key: 'rarity', label: 'Rareté' },
    { key: 'series', label: 'Série' }
];
const CATALOGUE_FILTER_SEARCH_THRESHOLD = 10;

let catalogueFilters = { rarity: null, series: null };
let catalogueFilterOptions = { rarity: [], series: [] };
let catalogueFilterPickerKey = null;   // null = étape 1 (choix du type), sinon étape 2 (valeurs)
let catalogueFilterPickerSearch = '';
let catalogueFiltersPromise = null;    // partagée : un seul chargement même si plusieurs le demandent

const CATALOGUE_TOOLS_FROM = 6; // en dessous, tout se voit d'un coup d'œil : ni tri ni filtre

function setCatalogueToolsVisible(visible) {
    document.getElementById('catalogue-tools').hidden = !visible;
    if (!visible) {
        document.getElementById('catalogue-filter-chips').innerHTML = '';
        closeCatalogueFilterPicker();
    }
}

// Nouvelle recherche : plus aucun filtre, plus aucune option (les anciennes ne vaudraient plus rien).
function resetSearchFilters() {
    catalogueFilters = { rarity: null, series: null };
    catalogueFilterOptions = { rarity: [], series: [] };
    closeCatalogueFilterPicker();
    renderCatalogueFilterChips();
}

function renderCatalogueFilterChips() {
    const chips = document.getElementById('catalogue-filter-chips');
    const addBtn = document.getElementById('catalogue-add-filter-btn');
    if (!chips) return;
    const active = CATALOGUE_FILTER_TYPES.filter(def => catalogueFilters[def.key]);
    chips.innerHTML = active.map(def => `
        <span class="collection-filter-chip">
            ${escapeHtml(def.label)} : ${escapeHtml(catalogueFilters[def.key])}
            <button type="button" class="collection-filter-chip-remove" data-cf-remove="${def.key}" aria-label="Retirer le filtre ${escapeHtml(def.label)}">×</button>
        </span>
    `).join('');
    if (addBtn) addBtn.disabled = active.length === CATALOGUE_FILTER_TYPES.length;
}

function applyCatalogueFilter(key, value) {
    catalogueFilters[key] = value;
    closeCatalogueFilterPicker();
    renderCatalogueFilterChips();
    applySearchFilters();
}

function removeCatalogueFilter(key) {
    catalogueFilters[key] = null;
    renderCatalogueFilterChips();
    applySearchFilters();
}

// Charge toutes les fiches de la recherche (une seule fois), puis calcule les valeurs proposables.
function ensureCatalogueFiltersReady() {
    if (catalogueAllLoaded) return Promise.resolve();
    if (!catalogueController || lastSearchResults.length === 0) return Promise.resolve();
    if (!catalogueFiltersPromise) {
        const controller = catalogueController;
        const myRequestId = searchRequestId;
        catalogueFiltersPromise = (async () => {
            await loadCatalogueDetails(lastSearchResults, controller.signal);
            if (myRequestId !== searchRequestId || controller.signal.aborted) return;
            lastSearchResults = resolveCatalogueCards(lastSearchResults);
            catalogueAllLoaded = true;
            populateSearchFilters(lastSearchResults);
        })().finally(() => { catalogueFiltersPromise = null; });
    }
    return catalogueFiltersPromise;
}

function populateSearchFilters(cards) {
    catalogueFilterOptions = {
        rarity: sortRaritiesByTier([...new Set(cards.map(c => c.rarity).filter(Boolean))]),
        series: [...new Set(cards.map(c => c.set?.name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'))
    };
    if (catalogueFilterPickerKey) renderCatalogueFilterPicker();
}

function isCatalogueFilterPickerOpen() {
    const picker = document.getElementById('catalogue-filter-picker');
    return !!picker && picker.classList.contains('active');
}

function openCatalogueFilterPicker() {
    const btn = document.getElementById('catalogue-add-filter-btn');
    if (!btn || btn.disabled) return;
    catalogueFilterPickerKey = null;
    catalogueFilterPickerSearch = '';
    renderCatalogueFilterPicker();
    const picker = document.getElementById('catalogue-filter-picker');
    // Mobile : le CSS en fait un panneau fixe en bas d'écran, il ne doit dépendre d'aucun parent de la page
    if (window.matchMedia('(max-width: 640px)').matches) document.body.appendChild(picker);
    picker.classList.add('active');
    btn.setAttribute('aria-expanded', 'true');
    // Même repositionnement simple que la Collection : à droite du bouton, bascule si ça déborde.
    picker.classList.remove('align-right');
    if (picker.getBoundingClientRect().right > window.innerWidth - 8) picker.classList.add('align-right');
}

function closeCatalogueFilterPicker() {
    const picker = document.getElementById('catalogue-filter-picker');
    if (picker) {
        picker.classList.remove('active', 'align-right');
        const home = document.querySelector('#catalogue-tools .collection-add-filter-wrap');
        if (home && picker.parentElement !== home) home.appendChild(picker);
    }
    const btn = document.getElementById('catalogue-add-filter-btn');
    if (btn) btn.setAttribute('aria-expanded', 'false');
    catalogueFilterPickerKey = null;
    catalogueFilterPickerSearch = '';
}

function showCatalogueFilterValues(key) {
    catalogueFilterPickerKey = key;
    catalogueFilterPickerSearch = '';
    renderCatalogueFilterPicker();
    // Les valeurs viennent de toutes les fiches : on les charge maintenant si ce n'est pas déjà fait.
    ensureCatalogueFiltersReady().then(() => {
        if (catalogueFilterPickerKey === key) renderCatalogueFilterPicker();
    });
}

function renderCatalogueFilterPicker() {
    const picker = document.getElementById('catalogue-filter-picker');
    if (!picker) return;

    if (!catalogueFilterPickerKey) {
        const available = CATALOGUE_FILTER_TYPES.filter(def => !catalogueFilters[def.key]);
        picker.innerHTML = `
            <div class="cf-picker-header"><span>Ajouter un filtre</span></div>
            <div class="cf-picker-body">
                ${available.length > 0 ? available.map(def => `
                    <button type="button" class="cf-picker-row" data-cf-type="${def.key}">
                        <span>${escapeHtml(def.label)}</span>
                        <i class="ti ti-chevron-right" aria-hidden="true"></i>
                    </button>
                `).join('') : '<p class="cf-picker-empty">Tous les filtres disponibles sont déjà actifs</p>'}
            </div>`;
        return;
    }

    const def = CATALOGUE_FILTER_TYPES.find(d => d.key === catalogueFilterPickerKey);
    const options = catalogueFilterOptions[catalogueFilterPickerKey];
    const loading = !catalogueAllLoaded;
    picker.innerHTML = `
        <div class="cf-picker-header cf-picker-header-nav">
            <button type="button" class="cf-picker-back" data-cf-back aria-label="Retour"><i class="ti ti-chevron-left" aria-hidden="true"></i></button>
            <span>${escapeHtml(def.label)}</span>
        </div>
        ${!loading && options.length > CATALOGUE_FILTER_SEARCH_THRESHOLD ? `
            <div class="cf-picker-search">
                <input type="search" id="catalogue-filter-search" placeholder="Rechercher..." autocomplete="off">
            </div>` : ''}
        <div class="cf-picker-body cf-picker-scroll" id="catalogue-filter-values">${renderCatalogueFilterValueRows(loading)}</div>`;
}

// Seulement les lignes de valeurs : réécrites à chaque frappe de la recherche sans perdre le focus du champ.
function renderCatalogueFilterValueRows(loading = !catalogueAllLoaded) {
    if (loading) return '<p class="cf-picker-empty"><span class="loading"></span> Chargement des cartes…</p>';
    const term = catalogueFilterPickerSearch.trim().toLowerCase();
    const rows = catalogueFilterOptions[catalogueFilterPickerKey].filter(v => !term || v.toLowerCase().includes(term));
    if (rows.length === 0) return '<p class="cf-picker-empty">Aucun résultat</p>';
    return rows.map(value => `
        <button type="button" class="cf-picker-row" data-cf-value="${escapeHtml(value)}"><span>${escapeHtml(value)}</span></button>
    `).join('');
}

// Un seul jeu d'écouteurs pour tout le sélecteur et les puces (le HTML est réécrit en permanence).
document.addEventListener('click', (e) => {
    const target = e.target;
    if (!target.closest) return;

    const setBtn = target.closest('[data-set-choice]');
    if (setBtn) { chooseCatalogueSet(setBtn.dataset.setChoice); return; }
    if (target.closest('#catalogue-add-filter-btn')) {
        if (isCatalogueFilterPickerOpen()) closeCatalogueFilterPicker();
        else openCatalogueFilterPicker();
        return;
    }
    const typeBtn = target.closest('[data-cf-type]');
    if (typeBtn) { showCatalogueFilterValues(typeBtn.dataset.cfType); return; }
    if (target.closest('[data-cf-back]')) { catalogueFilterPickerKey = null; renderCatalogueFilterPicker(); return; }
    const valueBtn = target.closest('[data-cf-value]');
    if (valueBtn) { applyCatalogueFilter(catalogueFilterPickerKey, valueBtn.dataset.cfValue); return; }
    const removeBtn = target.closest('[data-cf-remove]');
    if (removeBtn) { removeCatalogueFilter(removeBtn.dataset.cfRemove); return; }

    // Clic ailleurs : ferme le sélecteur sans toucher aux filtres.
    if (isCatalogueFilterPickerOpen() && !target.closest('#catalogue-filter-picker')) closeCatalogueFilterPicker();
});

document.addEventListener('input', (e) => {
    if (e.target.id !== 'catalogue-filter-search') return;
    catalogueFilterPickerSearch = e.target.value;
    const list = document.getElementById('catalogue-filter-values');
    if (list) list.innerHTML = renderCatalogueFilterValueRows();
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isCatalogueFilterPickerOpen()) {
        closeCatalogueFilterPicker();
        document.getElementById('catalogue-add-filter-btn')?.focus();
    }
});

// Lue à chaque recherche et à chaque « Charger plus », jamais gardée : la fenêtre peut changer de taille.
function getCataloguePageSize() {
    return window.matchMedia('(min-width: 961px)').matches ? 24 : 12;
}

let lastFilteredResults = [];
let catalogueVisibleCount = getCataloguePageSize();

// Tri, filtres, puis rendu de la page visible. Seuls le tri par prix et les filtres rareté/série ont
// besoin de TOUTES les fiches ; tout le reste (tri par set ou nom, pagination) s'appuie sur la
// liste brève et ne charge que les fiches affichées.
async function applySearchFilters(signal) {
    const myToken = ++catalogueRenderToken;
    const activeSignal = signal || (catalogueController && catalogueController.signal);
    if (!activeSignal) return;
    const myRequestId = searchRequestId;
    const stale = () => myToken !== catalogueRenderToken || myRequestId !== searchRequestId || activeSignal.aborted;

    const rarityFilter = catalogueFilters.rarity;
    const seriesFilter = catalogueFilters.series;
    const needsAllDetails = !!rarityFilter || !!seriesFilter || CATALOGUE_SORTS_NEEDING_DETAILS.has(activeSort);

    if (needsAllDetails && !catalogueAllLoaded) {
        showCatalogueLoading('Chargement de toutes les cartes…');
        await ensureCatalogueFiltersReady();
        if (stale()) return;
    }

    if (CATALOGUE_SORTS_BY_RELEASE.has(activeSort) && !catalogueSetRanks) {
        await ensureCatalogueSets(activeSignal);
        if (stale()) return;
    }

    let filtered = lastSearchResults;
    if (rarityFilter) {
        filtered = filtered.filter(c => c.rarity === rarityFilter);
    }
    if (seriesFilter) {
        filtered = filtered.filter(c => c.set?.name === seriesFilter);
    }
    if (catalogueSetChoice) filtered = filtered.filter(c => getSetIdFromTcgdexId(c.id) === catalogueSetChoice);
    filtered = sortSearchResults(filtered);

    catalogueVisibleCount = getCataloguePageSize();
    await renderCataloguePage(filtered, activeSignal, stale);
}

// Affiche la page tout de suite (nom, image, extension), puis la complète une fois les fiches arrivées (prix), et
// prépare la suivante en arrière-plan.
async function renderCataloguePage(filtered, signal, stale) {
    const visible = filtered.slice(0, catalogueVisibleCount);
    updateCatalogueResultsInfo(filtered.length);
    renderSearchResults(resolveCatalogueCards(visible));
    updateCatalogueLoadMoreButton(filtered.length);
    document.getElementById('search-results').classList.remove('is-refreshing');

    await loadCatalogueDetails(visible, signal);
    if (stale()) return;

    lastSearchResults = resolveCatalogueCards(lastSearchResults);
    lastFilteredResults = resolveCatalogueCards(filtered);

    renderSearchResults(lastFilteredResults.slice(0, catalogueVisibleCount));

    // Anticipe "Charger plus" : fiches de la page suivante en arrière-plan (8 à la fois), sans bloquer.
    const upcoming = lastFilteredResults.slice(catalogueVisibleCount, catalogueVisibleCount + getCataloguePageSize());
    loadCatalogueDetails(upcoming, signal).then(() => {
        if (!stale()) preloadNextCatalogueBatch(resolveCatalogueCards(lastFilteredResults));
    });
}

function showCatalogueLoading(text) {
    document.getElementById('search-results').innerHTML = `<p class="catalogue-loading-note"><span class="loading"></span> ${text}</p>`;
}

async function loadMoreCatalogueResults() {
    const btn = document.getElementById('catalogue-load-more-btn');
    if (btn) btn.disabled = true;
    const myToken = ++catalogueRenderToken;
    const myRequestId = searchRequestId;
    const signal = catalogueController && catalogueController.signal;
    if (!signal) return;
    const stale = () => myToken !== catalogueRenderToken || myRequestId !== searchRequestId || signal.aborted;

    catalogueVisibleCount += getCataloguePageSize();
    await renderCataloguePage(lastFilteredResults, signal, stale);
    if (btn) btn.disabled = false;
}

// Anticipe le prochain "Charger plus de résultats" : précharge les images de la page suivante
// pendant que la page actuelle s'affiche (même URL /high.webp que renderSearchResults, cf ci-dessus).
function preloadNextCatalogueBatch(results) {
    const nextBatch = results.slice(catalogueVisibleCount, catalogueVisibleCount + getCataloguePageSize());
    preloadImages(nextBatch.map(c => c.image ? `${c.image}/high.webp` : (c._localImage || null)));
}

function updateCatalogueLoadMoreButton(totalCount) {
    const row = document.getElementById('catalogue-load-more-row');
    if (!row) return;
    const remaining = totalCount - catalogueVisibleCount;
    if (remaining > 0) {
        row.style.display = 'flex';
        document.getElementById('catalogue-load-more-btn').textContent = `Charger plus de résultats (${remaining} restante${remaining > 1 ? 's' : ''})`;
    } else {
        row.style.display = 'none';
    }
}

// ===== UNE CARTE DE LA PAGE =====

const catalogueCardImage = card => (card.image ? `${card.image}/high.webp` : (card._localImage || ''));

function catalogueCardPlace(card) {
    const setName = card.set?.name || catalogueSetIndex?.get(getSetIdFromTcgdexId(card.id))?.names[0] || '';
    return `n° ${card.localId || '?'}${setName ? `, ${setName}` : ''}`; // le numéro d'abord : la fin peut être coupée
}

const catalogueItemImageHtml = (image, name) => (image
    ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(name || '')}" loading="lazy" onerror="handleTcgdexImgError(this, '<div class=&quot;no-image-placeholder&quot;><i class=&quot;ti ti-photo-off&quot; aria-hidden=&quot;true&quot;></i></div>')">`
    : '<div class="no-image-placeholder"><i class="ti ti-photo-off" aria-hidden="true"></i></div>');

// Le prix mène à Cardmarket. Fiche pas encore chargée : rien, plutôt qu'un lien qui changerait sous le doigt.
function catalogueItemPriceHtml({ name, price, cardmarketId }) {
    if (!(price > 0) && !cardmarketId) return '';
    return `<a href="${getCardmarketUrl(cardmarketId, name)}" target="_blank" rel="noopener noreferrer" data-price-link aria-label="${price > 0 ? `${formatPrice(price)}, voir` : 'Voir'} ${escapeHtml(name)} sur Cardmarket">${price > 0 ? formatPrice(price) : 'Voir le prix'} <i class="ti ti-external-link" aria-hidden="true"></i></a>`;
}

// { id, name, image, place, price, cardmarketId }. Aussi utilisée pour les souhaits de l'accueil (add-page.js), qui gère les touches.
function catalogueItemHtml({ id, name, image, place, price, cardmarketId }) {
    return `
        <article class="add-item" data-card-id="${escapeHtml(id)}">
            <button type="button" class="add-item-open" data-card-open aria-label="${escapeHtml(name)}, voir la fiche">${catalogueItemImageHtml(image, name)}</button>
            <span class="owned-badge" data-owned-id="${escapeHtml(id)}"></span>
            <button type="button" class="add-item-wish" data-page-wish="${escapeHtml(id)}" aria-label="${escapeHtml(name)} dans mes souhaits"></button>
            <strong>${escapeHtml(name)}</strong>
            <small>${escapeHtml(place)}</small>
            <div class="add-item-price">${catalogueItemPriceHtml({ name, price, cardmarketId })}</div>
        </article>`;
}

const catalogueResultHtml = card => catalogueItemHtml({
    id: card.id, name: card.name || '?', image: catalogueCardImage(card), place: catalogueCardPlace(card), price: getSearchResultPrice(card), cardmarketId: card.pricing?.cardmarket?.idProduct
});

// Mêmes cartes qu'avant : on complète sans recréer les images, elles clignoteraient
function fillCatalogueItem(item, card) {
    const priceHtml = catalogueItemPriceHtml({ name: card.name || '?', price: getSearchResultPrice(card), cardmarketId: card.pricing?.cardmarket?.idProduct });
    const slot = item.querySelector('.add-item-price');
    if (priceHtml && slot.priceHtml !== priceHtml) slot.innerHTML = slot.priceHtml = priceHtml;
    item.querySelector('small').textContent = catalogueCardPlace(card);
    const image = catalogueCardImage(card);
    if (image && !item.querySelector('.add-item-open img')) item.querySelector('.add-item-open').innerHTML = catalogueItemImageHtml(image, card.name);
}

function renderSearchResults(cards) {
    const container = document.getElementById('search-results');
    if (cards.length === 0) {
        container.innerHTML = '<p class="catalogue-loading-note">Aucune carte ne correspond aux filtres</p>';
        return;
    }
    const shown = [...container.querySelectorAll('[data-card-id]')];
    if (shown.length > 0 && shown.length <= cards.length && shown.every((item, i) => item.dataset.cardId === cards[i].id)) {
        shown.forEach((item, i) => fillCatalogueItem(item, cards[i]));
        container.insertAdjacentHTML('beforeend', cards.slice(shown.length).map(catalogueResultHtml).join(''));
    } else {
        container.innerHTML = cards.map(catalogueResultHtml).join('');
    }
    refreshOwnedBadges();
    window.refreshWishStars();
}

// Badge « Tu l'as ×2 » (audit 2026-12-23, A1) : publishCollection() (tracker.js) repasse après chaque ajout ou retrait.
function refreshOwnedBadges() {
    const slots = document.querySelectorAll('.owned-badge');
    if (slots.length === 0) return;
    const quantities = new Map();
    allCollectionCards.forEach(c => {
        if (c.tcgdex_id) quantities.set(c.tcgdex_id, (quantities.get(c.tcgdex_id) || 0) + Number(c.quantity || 1));
    });
    slots.forEach(slot => {
        const quantity = quantities.get(slot.dataset.ownedId);
        slot.textContent = quantity ? `Tu l'as${quantity > 1 ? ` ×${quantity}` : ''}` : '';
    });
}

// Ce qu'on sait d'une carte de la page : sa fiche complète si elle est arrivée, sinon la version brève
function getCatalogueCard(id) {
    return catalogueDetailCache.get(id) || lastSearchResults.find(card => card.id === id) || null;
}

// Fiche complète, indispensable pour enregistrer la carte. null si TCGdex ne répond pas.
async function loadCatalogueCard(id) {
    if (!catalogueDetailCache.has(id)) await loadCatalogueDetails([{ id }], new AbortController().signal);
    return catalogueDetailCache.get(id) || null;
}

// ===== TRI =====
// Côté client, sur les résultats déjà trouvés par searchCards().

let activeSort = 'recent-desc';

function getSearchResultPrice(card) {
    if (card.pricing?.cardmarket?.avg) return card.pricing.cardmarket.avg;
    if (card.pricing?.cardmarket?.['avg-holo']) return card.pricing.cardmarket['avg-holo'];
    return 0;
}

// Tris qui ont besoin de TOUTES les fiches (prix et rareté ne sont pas dans la liste brève).
const CATALOGUE_SORTS_NEEDING_DETAILS = new Set(['price-desc', 'price-asc', 'rarity-desc']);
// Tris par date de sortie : la liste des sets suffit (cf ensureCatalogueSets).
const CATALOGUE_SORTS_BY_RELEASE = new Set(['recent-desc', 'old-asc']);

// Listes des sets (FR et EN), chargées une fois par session. catalogueSetRanks : rang de sortie (la liste TCGdex est
// classée par date, vérifié : 1996 -> 2025). catalogueSetIndex : noms et totaux, pour chercher par série ou « 199/165 ».
// En cas d'échec, le tri retombe sur l'ordre des identifiants et la recherche sur le nom et le numéro.
let catalogueSetRanks = null;
let catalogueSetIndex = null;
let catalogueLatestSets = []; // accueil de la page : dernières extensions, la plus récente d'abord
async function ensureCatalogueSets(signal) {
    if (catalogueSetRanks && catalogueSetIndex) return;
    const [french, english] = await Promise.all([API_BASE, API_EN].map(async base => {
        try {
            const response = await fetchWithTimeout(`${base}/sets`, { signal: catalogueRequestSignal(signal) });
            const sets = await response.json();
            return Array.isArray(sets) ? sets : null;
        } catch {
            return null; // Réessayé à la prochaine recherche : rien à signaler à l'utilisateur.
        }
    }));
    if (english) catalogueSetRanks = new Map(english.map((set, index) => [set.id, index]));
    if (!french || !english) return;
    catalogueSetIndex = new Map();
    [...french, ...english].forEach(set => {
        const entry = catalogueSetIndex.get(set.id) || { names: [], totals: [], logo: null };
        entry.names.push(set.name);
        entry.logo ||= set.logo || null;
        entry.totals.push(set.cardCount?.official, set.cardCount?.total);
        catalogueSetIndex.set(set.id, entry);
    });
    catalogueLatestSets = pickLatestSets(french, catalogueSetRanks);
}

// Les vraies extensions : ni Pocket, ni promos, ni petites séries (énergies, McDonald's)
function pickLatestSets(sets, ranks, limit = 10) {
    return sets
        .filter(set => ranks.has(set.id) && !isPocketCardId(set.id) && set.cardCount?.official >= 60 && !/promo/i.test(set.name))
        .sort((a, b) => ranks.get(b.id) - ranks.get(a.id))
        .slice(0, limit);
}

async function getLatestCatalogueSets() {
    await ensureCatalogueSets(new AbortController().signal);
    return catalogueLatestSets;
}

// Tri pur (testé) : ne touche ni au DOM ni à l'état global, tout arrive en paramètres.
function sortCatalogueCards(cards, mode, setRanks = new Map()) {
    const setIdOf = c => getSetIdFromTcgdexId(c.id) || '';
    const numberOf = c => String(c.localId || '');
    const collator = (x, y) => x.localeCompare(y, undefined, { numeric: true });
    const byId = (a, b) => collator(setIdOf(a), setIdOf(b)) || collator(numberOf(a), numberOf(b));
    // Les sets inconnus (absents de la liste) passent toujours en dernier, quel que soit le sens.
    const rankOf = c => (setRanks.has(setIdOf(c)) ? setRanks.get(setIdOf(c)) : null);
    const byRelease = direction => (a, b) => {
        const ra = rankOf(a);
        const rb = rankOf(b);
        if (ra === null && rb === null) return byId(a, b);
        if (ra === null) return 1;
        if (rb === null) return -1;
        return (ra - rb) * direction || collator(numberOf(a), numberOf(b));
    };
    const rarityRank = c => {
        const file = RARITY_ICON_MAP[normalizeForMatch(c.rarity || '')];
        // "Promo" est une provenance, pas une rareté (cf isHighRarityCard, utils.js) : classée avec les inconnues.
        return file && file !== 'promo.webp' ? RARITY_ORDER.indexOf(file) : -1;
    };

    const sorted = [...cards];
    switch (mode) {
        case 'name-asc':
            return sorted.sort((a, b) => (a.name || '').localeCompare(b.name || '') || byId(a, b));
        case 'price-desc':
            return sorted.sort((a, b) => getSearchResultPrice(b) - getSearchResultPrice(a) || byId(a, b));
        case 'price-asc':
            // Une carte sans prix n'est pas "la moins chère" : elle passe après les cartes qui en ont un.
            return sorted.sort((a, b) => {
                const pa = getSearchResultPrice(a);
                const pb = getSearchResultPrice(b);
                if (!pa && !pb) return byId(a, b);
                if (!pa) return 1;
                if (!pb) return -1;
                return pa - pb || byId(a, b);
            });
        case 'rarity-desc':
            return sorted.sort((a, b) => rarityRank(b) - rarityRank(a) || getSearchResultPrice(b) - getSearchResultPrice(a) || byId(a, b));
        case 'recent-desc':
            return sorted.sort(byRelease(-1));
        case 'old-asc':
            return sorted.sort(byRelease(1));
        default:
            // Par identifiant de set puis numéro : ne demande aucune fiche complète
            return sorted.sort(byId);
    }
}

function sortSearchResults(cards) {
    return sortCatalogueCards(cards, activeSort, catalogueSetRanks || undefined);
}

function updateCatalogueResultsInfo(count) {
    document.getElementById('catalogue-results-count').textContent = plural(count, 'carte');
}

function setSearchSort(value) {
    activeSort = value;
    applySearchFilters();
}

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.searchCards = searchCards;
window.refreshOwnedBadges = refreshOwnedBadges;
window.runSuggestedCatalogueSearch = runSuggestedCatalogueSearch;
window.showCatalogueSearchReady = showCatalogueSearchReady;
window.cancelCatalogueSearch = cancelCatalogueSearch;
window.loadMoreCatalogueResults = loadMoreCatalogueResults;
window.setSearchSort = setSearchSort;
window.findCatalogueCards = findCatalogueCards; // modules/exits.js
// modules/add-page.js
window.catalogueItemHtml = catalogueItemHtml;
window.catalogueItemImageHtml = catalogueItemImageHtml; // et wish-page.js
window.catalogueItemPriceHtml = catalogueItemPriceHtml;
window.catalogueSetLogoHtml = catalogueSetLogoHtml;
window.getCatalogueCard = getCatalogueCard;
window.loadCatalogueCard = loadCatalogueCard;
window.getLatestCatalogueSets = getLatestCatalogueSets;
window.getSearchResultPrice = getSearchResultPrice;
window.getRecentCatalogueSearches = getRecentCatalogueSearches;
window.recordRecentCatalogueSearch = recordRecentCatalogueSearch;

// Export pour les tests unitaires (Vitest) uniquement : purement additif, aucun effet navigateur.
export { sortCatalogueCards, pickLatestSets, renderSearchResults };
