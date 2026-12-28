// Recherche + aperçu + ajout onglet "Ajouter" - Pokémon Tracker
// Dépend de: supabaseClient/API_BASE/API_EN (tracker.js), utils.js, storage.js, card-search.js,
// allCollectionCards/performCardAdd/refreshCollection/recordValueSnapshot (tracker.js)
// Etat possédé : selectedCard, lastSearchResults, customPreviewImage, searchRequestId, currentMarketValue,
// catalogueViewUserSet

// Ex-let converties en propriétés window (ticket V2 Vite, type="module") : lues/écrites depuis
// d'autres fichiers (wishlist.js, public-profile.js, tracker.js), une déclaration locale isolerait
// ce fichier de leurs écritures/lectures. Toute autre ligne de ce fichier qui fait "nom = valeur"
// plus loin continue de cibler ces mêmes propriétés window sans autre changement.
window.selectedCard = null;
window.lastSearchResults = [];
window.customPreviewImage = null; // URL Supabase Storage une fois uploadée

window.currentMarketValue = 0;    // Valeur marché (CardMarket) de la carte actuellement sélectionnée

// Devient true dès que l'utilisateur clique explicitement sur un bouton grille/liste
// (setCatalogueView) : au-delà, on ne réapplique plus jamais le défaut mobile automatique
// pour respecter son choix pour le reste de la session (cf displaySearchResults).
let catalogueViewUserSet = false;

// ===== RECHERCHE DE CARTES (TCGdex) =====

function showSearchResultsSkeleton() {
    const container = document.getElementById('search-results');
    const rowsHtml = Array.from({ length: 4 }).map(() => `
        <div class="skeleton-row">
            <div class="skeleton" style="width:50px; height:70px; flex-shrink:0;"></div>
            <div style="flex:1;">
                <div class="skeleton" style="height:14px; width:60%; margin-bottom:8px;"></div>
                <div class="skeleton" style="height:11px; width:40%;"></div>
            </div>
        </div>
    `).join('');
    container.innerHTML = rowsHtml;
    container.classList.add('active');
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
    setCatalogueFilterRowVisible(false);
    closeCardPreview();
    // La recherche annulée ne passera plus par son finally : réactiver le bouton ici.
    const btn = document.getElementById('search-btn');
    if (btn && btn.disabled) {
        btn.disabled = false;
        btn.innerHTML = '<i class="ti ti-search" aria-hidden="true"></i> Rechercher';
    }
}

// Suggestions cliquables de l'etat "avant recherche" (audit design 2026-09, cf app-empty-state dans
// index.html) : simple raccourci, remplit le champ et relance la meme recherche que si l'utilisateur
// l'avait tapee lui-meme.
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

// Markup identique au bloc statique d'index.html (#search-results) - reutilise ici pour y revenir
// apres une recherche effacee (input vide, cf tracker.js), plutot que de dupliquer une 3e fois ce
// HTML ou de laisser un panneau vide sans le message/les suggestions.
function catalogueSearchReadyHtml() {
    const recent = getRecentCatalogueSearches();
    // Exemples fixes tant qu'aucune recherche n'a encore ete faite sur cet appareil (premiere visite) -
    // le panneau ne doit jamais rester sans suggestions du tout.
    const chipTerms = recent.length > 0 ? recent : ['Pikachu', 'Dracaufeu-ex', '151', 'Nuit Noire'];
    const chipsLabel = recent.length > 0 ? 'Recherches récentes' : 'Essaie par exemple';

    return `
        <div class="app-empty-state catalogue-search-empty">
            <svg class="app-empty-icon" viewBox="0 0 100 100" aria-hidden="true">
                <circle cx="44" cy="44" r="28" fill="none" stroke="currentColor" stroke-width="3"/>
                <line x1="64" y1="64" x2="86" y2="86" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
            </svg>
            <div class="app-empty-title">Prêt à chercher</div>
            <p class="app-empty-text">Un nom, une série ou un numéro suffisent.</p>
            <div class="catalogue-search-suggestions-label">${chipsLabel}</div>
            <div class="catalogue-search-suggestions">
                ${chipTerms.map(term => `<button type="button" class="catalogue-search-chip" onclick="runSuggestedCatalogueSearch('${term.replace(/'/g, "\\'")}')">${escapeHtml(term)}</button>`).join('')}
            </div>
        </div>
    `;
}

// Etat "recherche sans resultat" (audit design 2026-09) : distinct de catalogueSearchReadyHtml
// ci-dessus - ne doit jamais laisser croire qu'aucune recherche n'a encore ete lancee alors qu'une
// vraie recherche vient d'echouer.
function catalogueSearchNoResultsHtml(search) {
    return `
        <div class="app-empty-state catalogue-search-empty">
            <svg class="app-empty-icon" viewBox="0 0 100 100" aria-hidden="true">
                <circle cx="44" cy="44" r="28" fill="none" stroke="currentColor" stroke-width="3"/>
                <line x1="64" y1="64" x2="86" y2="86" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
                <line x1="34" y1="44" x2="54" y2="44" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
            </svg>
            <div class="app-empty-title">Aucune carte trouvée</div>
            <p class="app-empty-text">Rien ne correspond à « ${escapeHtml(search)} ». Vérifie l'orthographe ou essaie un autre terme.</p>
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
    const matches = filterCardsByQuery(main.cards, query, catalogueCardSearchFields);
    const ids = new Set(matches.map(c => c.id));
    const cards = [...matches, ...byIllustrator.cards.filter(c => !ids.has(c.id))];
    const failed = main.failed || byIllustrator.failed;
    const fragments = anchor.type === 'text' ? getFuzzyFragments(anchor.value) : [];
    if (cards.length > 0 || failed || fragments.length === 0) return { cards, failed, approximate: false };

    const near = await fetchCatalogueBriefs(catalogueAnchorRequests(anchor, fragments.flatMap(getAccentVariants)), signal);
    return { cards: filterCardsByQuery(near.cards, query, catalogueCardSearchFields, { fuzzy: true }), failed: near.failed, approximate: true };
}

// recordHistory=false pour la recherche automatique "au fil de la frappe" (tracker.js, debounce sur
// l'input) : sinon chaque fragment tape ("s", "st", "sta"...) se retrouvait enregistre comme une
// recherche a part entiere des que l'utilisateur marquait une pause de 350ms, polluant "Recherches
// recentes" de bouts de mots (retour utilisateur avec capture d'ecran, 2026-09). Seule une recherche
// deliberement validee (Entree, bouton Rechercher, clic sur une suggestion/illustrateur) doit compter.
async function searchCards({ recordHistory = true } = {}) {
    const search = document.getElementById('card-search').value.trim();
    if (!search) {
        showMessage('Saisis un nom, une série, un numéro ou un illustrateur', 'error');
        return;
    }

    if (recordHistory) recordRecentCatalogueSearch(search);

    cancelCatalogueSearch();
    resetCatalogueResultsChrome();
    const myRequestId = searchRequestId;
    const controller = new AbortController();
    catalogueController = controller;

    const btn = document.getElementById('search-btn');
    btn.disabled = true;
    btn.innerHTML = '<span class="loading"></span>Recherche...';

    showSearchResultsSkeleton();

    try {
        const { cards: merged, failed, approximate } = await findCatalogueCards(search, controller.signal);

        // Une recherche plus récente a déjà démarré entre-temps : on abandonne celle-ci
        if (myRequestId !== searchRequestId) return;

        // Aucun résultat alors que des appels ont échoué : on ne sait pas si la carte existe, ne pas dire qu'elle
        // est introuvable.
        if (merged.length === 0 && failed) {
            showMessage('Le catalogue TCGdex ne répond pas, réessaie dans un instant', 'error');
            showCatalogueSearchReady();
            return;
        }

        if (merged.length === 0) {
            showMessage('Aucune carte trouvée', 'error');
            setCatalogueHasResults(false);
            document.getElementById('search-results').innerHTML = catalogueSearchNoResultsHtml(search);
            return;
        }

        catalogueStoredFilenames = null;
        await displaySearchResults(merged, controller.signal);
        if (myRequestId !== searchRequestId) return;
        // Le nombre de cartes est déjà affiché au-dessus des résultats
        if (approximate) showMessage(`Rien d'exact pour « ${search} » : voici les cartes au nom le plus proche`, 'success');
    } catch (error) {
        if (myRequestId !== searchRequestId) return;
        showMessage('Erreur lors de la recherche', 'error');
        console.error(error);
        showCatalogueSearchReady();
    } finally {
        if (myRequestId === searchRequestId) {
            btn.disabled = false;
            btn.innerHTML = '<i class="ti ti-search" aria-hidden="true"></i> Rechercher';
        }
    }
}

// En-tête, compteur, filtres et « Charger plus » décrivent les résultats affichés : ils partent avec eux.
function resetCatalogueResultsChrome() {
    lastFilteredResults = [];
    document.getElementById('catalogue-results-label').textContent = '';
    document.getElementById('catalogue-results-count').textContent = '';
    document.getElementById('catalogue-load-more-row').style.display = 'none';
    setCatalogueFilterRowVisible(false);
}

// Bannière compacte tant que des résultats sont à l'écran (cf #tab-add.has-results, styles.css). Gardée
// pendant le chargement d'une nouvelle recherche, pour que la page ne saute pas à chaque frappe.
function setCatalogueHasResults(hasResults) {
    document.getElementById('tab-add').classList.toggle('has-results', hasResults);
}

function showCatalogueSearchReady() {
    resetCatalogueResultsChrome();
    setCatalogueHasResults(false);
    const container = document.getElementById('search-results');
    container.classList.remove('active');
    container.innerHTML = catalogueSearchReadyHtml();
}

function searchByIllustrator() {
    if (!selectedCard?.illustrator) return;
    document.getElementById('card-search').value = selectedCard.illustrator;
    searchCards();
}

// `briefs` : la liste brève de TCGdex. Rien n'est téléchargé de plus ici : applySearchFilters() charge
// seulement les fiches de la première page.
async function displaySearchResults(briefs, signal) {
    // Défaut vue liste sur mobile (grille illisible à cette largeur, cf audit) : seulement tant que
    // l'utilisateur n'a jamais cliqué lui-même sur un bouton grille/liste (catalogueViewUserSet).
    // Même seuil que getCataloguePageSize() plus bas dans ce fichier (cohérence mobile/desktop).
    if (!catalogueViewUserSet && window.matchMedia('(max-width: 960px)').matches) {
        setCatalogueView('list', false);
    }

    lastSearchResults = resolveCatalogueCards(briefs);
    catalogueAllLoaded = false;
    setCatalogueHasResults(true);
    resetSearchFilters();
    setCatalogueFilterRowVisible(true);
    await applySearchFilters(signal);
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

function setCatalogueFilterRowVisible(visible) {
    const row = document.getElementById('catalogue-filter-row');
    if (row) row.hidden = !visible;
    if (!visible) closeCatalogueFilterPicker();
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
    // Mobile : le CSS en fait un panneau fixe collé en bas d'écran, mais .catalogue-grid-col (flou
    // d'arrière-plan) devient alors son repère à la place de l'écran et le panneau sort de la vue. On le
    // sort donc de la grille le temps de l'ouverture (remis à sa place à la fermeture).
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
        const home = document.querySelector('#catalogue-filter-row .collection-add-filter-wrap');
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
                <input type="text" id="catalogue-filter-search" placeholder="Rechercher..." autocomplete="off">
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

// Desktop (>960px, cf .catalogue-scene) affiche plus de résultats par page grâce à la densité de
// grille retrouvée sans sélection ; mobile garde 8 pour éviter une liste trop longue. Lue à chaque
// reset/clic "Charger plus", jamais mise en cache : un resize entre-temps s'applique naturellement
// à la prochaine évaluation, sans listener dédié.
function getCataloguePageSize() {
    return window.matchMedia('(min-width: 961px)').matches ? 24 : 8;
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
    filtered = sortSearchResults(filtered);

    catalogueVisibleCount = getCataloguePageSize();
    await renderCataloguePage(filtered, activeSignal, stale);
}

// Charge les fiches de la page visible, l'affiche, puis prépare la suivante en arrière-plan.
async function renderCataloguePage(filtered, signal, stale) {
    const visible = filtered.slice(0, catalogueVisibleCount);
    await loadCatalogueDetails(visible, signal);
    if (stale()) return;

    lastSearchResults = resolveCatalogueCards(lastSearchResults);
    lastFilteredResults = resolveCatalogueCards(filtered);

    updateCatalogueResultsInfo(lastFilteredResults.length);
    renderSearchResults(lastFilteredResults.slice(0, catalogueVisibleCount));
    updateCatalogueLoadMoreButton(lastFilteredResults.length);

    // Anticipe "Charger plus" : fiches de la page suivante en arrière-plan (8 à la fois), sans bloquer.
    const upcoming = lastFilteredResults.slice(catalogueVisibleCount, catalogueVisibleCount + getCataloguePageSize());
    loadCatalogueDetails(upcoming, signal).then(() => {
        if (!stale()) preloadNextCatalogueBatch(resolveCatalogueCards(lastFilteredResults));
    });
}

function showCatalogueLoading(text) {
    const container = document.getElementById('search-results');
    container.innerHTML = `<p class="catalogue-loading-note"><span class="loading"></span> ${text}</p>`;
    container.classList.add('active');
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

// Badge « Déjà ×2 » des résultats et des cartes liées (audit 2026-12-23, A1). Le HTML pose un emplacement vide, rempli
// ici : publishCollection() (tracker.js) repasse après chaque ajout ou retrait, sans refaire la liste.
function ownedBadgeSlotHtml(cardId) {
    return `<span class="owned-badge" data-owned-id="${escapeHtml(cardId || '')}"></span>`;
}

function refreshOwnedBadges() {
    const slots = document.querySelectorAll('.owned-badge');
    if (slots.length === 0) return;
    const quantities = new Map();
    allCollectionCards.forEach(c => {
        if (c.tcgdex_id) quantities.set(c.tcgdex_id, (quantities.get(c.tcgdex_id) || 0) + Number(c.quantity || 1));
    });
    slots.forEach(slot => {
        const quantity = quantities.get(slot.dataset.ownedId);
        slot.textContent = quantity ? `Déjà ×${quantity}` : '';
    });
}

function renderSearchResults(cards) {
    const container = document.getElementById('search-results');

    if (cards.length === 0) {
        container.innerHTML = '<p style="text-align: center; padding: 1.5rem; color: #999;">Aucune carte ne correspond aux filtres</p>';
        container.classList.add('active');
        return;
    }

    container.innerHTML = cards.map(card => {
        const imageUrl = card.image ? `${card.image}/high.webp` : (card._localImage || '');
        const setName = card.set?.name || card.set?.id || 'N/A';
        const cardNumber = card.localId || '?';
        const logoUrl = card.set?.logo ? `${card.set.logo}.webp` : '';
        const imgHtml = imageUrl
            ? `<img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(card.name)}" class="search-result-img" onerror="handleTcgdexImgError(this, '<div class=&quot;no-image-placeholder small&quot;><i class=&quot;ti ti-photo-off&quot; aria-hidden=&quot;true&quot;></i></div>')">`
            : '<div class="no-image-placeholder small"><i class="ti ti-photo-off" aria-hidden="true"></i></div>';

        let price = 0;
        if (card.pricing?.cardmarket?.avg) {
            price = card.pricing.cardmarket.avg;
        } else if (card.pricing?.cardmarket?.['avg-holo']) {
            price = card.pricing.cardmarket['avg-holo'];
        }

        return `
            <div class="search-result-item" onclick="onSearchResultClick(${JSON.stringify(card).replace(/"/g, '&quot;')}, this)">
                ${imgHtml}
                <div class="search-result-info">
                    <div class="search-result-text">
                        <div class="search-result-name">${escapeHtml(card.name || '?')}</div>
                        <div class="search-result-set">${escapeHtml(setName)} - #${escapeHtml(cardNumber)}</div>
                        <div class="search-result-meta">
                            ${price > 0 ? `<div class="search-result-price">${formatPrice(price)}</div>` : ''}
                            ${ownedBadgeSlotHtml(card.id)}
                        </div>
                    </div>
                    ${logoUrl ? `<img src="${escapeHtml(logoUrl)}" class="search-result-series-logo" alt="" onerror="handleSealLogoError(this)">` : ''}
                </div>
            </div>
        `;
    }).join('');
    refreshOwnedBadges();
    container.classList.add('active');
}

// ===== APERCU DE CARTE =====

let selectionToken = 0;

// Transition en deux temps : si une carte était déjà affichée, on atténue l'ancien contenu
// (~90ms) avant de remplacer les données dans le DOM, puis on fait entrer le nouveau contenu.
// selectedCard est mis à jour immédiatement (synchrone) pour que le reste de l'app (ajout,
// double-clic rapide...) travaille toujours sur la bonne carte, même pendant la transition visuelle.
function selectCard(card) {
    const myToken = ++selectionToken;
    const hadPreviousCard = !!selectedCard;
    selectedCard = card;
    customPreviewImage = null;
    document.getElementById('search-results').classList.remove('active');

    const imageEl = document.querySelector('.preview-image');
    const detailsEl = document.querySelector('.preview-details');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (hadPreviousCard && !reduceMotion) {
        imageEl.classList.remove('card-swap-enter');
        detailsEl.classList.remove('card-swap-enter');
        imageEl.classList.add('card-swap-exit');
        detailsEl.classList.add('card-swap-exit');

        setTimeout(() => {
            // Une sélection plus récente a pris le relais entre-temps : on abandonne celle-ci
            if (myToken !== selectionToken) return;
            imageEl.classList.remove('card-swap-exit');
            detailsEl.classList.remove('card-swap-exit');
            applyCardToPreview(card);
            replaySelectionEntrance(imageEl);
            replaySelectionEntrance(detailsEl);
        }, 90);
    } else {
        applyCardToPreview(card);
        if (!reduceMotion) {
            replaySelectionEntrance(imageEl);
            replaySelectionEntrance(detailsEl);
        }
    }
}

// Audit 2026-12-23 (C4) : la fiche d'une recherche précédente ne doit pas rester à côté des nouveaux résultats, son
// bouton « Ajouter » porterait sur l'ancienne carte. selectionToken annule aussi une transition en cours.
function closeCardPreview() {
    selectionToken++;
    document.getElementById('card-preview').classList.remove('active');
    selectedCard = null;
    customPreviewImage = null;
    currentMarketValue = 0;
}

function applyCardToPreview(card) {
    // Vérifier si cette carte est déjà dans la collection (par identifiant TCGdex)
    const duplicateAlert = document.getElementById('preview-duplicate-alert');
    const ownedRows = card.id ? allCollectionCards.filter(c => c.tcgdex_id === card.id) : [];
    if (ownedRows.length > 0) {
        const totalQty = ownedRows.reduce((sum, r) => sum + Number(r.quantity || 1), 0);
        const conditionsCount = {};
        ownedRows.forEach(r => {
            conditionsCount[r.condition] = (conditionsCount[r.condition] || 0) + Number(r.quantity || 1);
        });
        const conditionsText = Object.entries(conditionsCount).map(([cond, qty]) => `${cond} ×${qty}`).join(', ');

        duplicateAlert.innerHTML = `<span class="duplicate-alert-badge"><i class="ti ti-copy" aria-hidden="true"></i> Tu en as déjà ${totalQty} (${conditionsText})</span>`;
        duplicateAlert.style.display = 'block';
    } else {
        duplicateAlert.style.display = 'none';
        duplicateAlert.innerHTML = '';
    }

    const imageUrl = card.image ? `${card.image}/high.webp` : '';
    const previewImageContainer = document.querySelector('.preview-image');
    // Même source que le logo du breadcrumb (#preview-series-logo plus bas) : sceau incliné sur le coin
    // de l'image, visible uniquement dans la modale mobile (.mobile-add-overlay-card, cf styles.css) -
    // sur la page Ajouter desktop, le logo reste uniquement dans le breadcrumb (retour utilisateur,
    // 2026-08-18 : "on a oublié d'appliquer le logo sur le modal d'ajout de carte").
    const previewSealLogoUrl = card.set?.logo ? `${card.set.logo}.webp` : '';
    const previewSealHtml = previewSealLogoUrl
        ? `<img src="${previewSealLogoUrl}" class="modal-series-seal preview-image-seal" alt="" onerror="handleSealLogoError(this)">`
        : '';

    document.getElementById('card-finish').innerHTML = buildFinishOptionsHtml(card, 'normal');

    if (imageUrl) {
        previewImageContainer.innerHTML = `<div class="preview-image-frame"><img id="preview-img" src="" alt="Carte">${previewSealHtml}</div>`;
        const img = document.getElementById('preview-img');
        img.onerror = function() {
            handleTcgdexImgError(img, showPreviewUploadPlaceholder);
        };
        img.src = imageUrl;
    } else if (card._localImage) {
        // Déjà su depuis la liste de recherche : pas besoin de re-vérifier
        customPreviewImage = card._localImage;
        previewImageContainer.innerHTML = `
            <div class="preview-image-frame">
                <img src="${card._localImage}" alt="Carte" style="cursor: pointer;" onclick="document.getElementById('preview-upload-input-2').click()">
                ${previewSealHtml}
            </div>
            <input type="file" id="preview-upload-input-2" accept="image/*" style="display:none" onchange="handlePreviewImageUpload(event)">
        `;
    } else {
        // TCGdex n'a pas d'image : on vérifie si on en a déjà une nous-mêmes (upload précédent)
        showPreviewUploadPlaceholder();
        checkExistingImage(card.id).then(existingUrl => {
            // On vérifie que la carte n'a pas changé entre temps
            if (existingUrl && selectedCard === card) {
                customPreviewImage = existingUrl;
                previewImageContainer.innerHTML = `
                    <div class="preview-image-frame">
                        <img src="${existingUrl}" alt="Carte" style="cursor: pointer;" onclick="document.getElementById('preview-upload-input-2').click()">
                        ${previewSealHtml}
                    </div>
                    <input type="file" id="preview-upload-input-2" accept="image/*" style="display:none" onchange="handlePreviewImageUpload(event)">
                `;
            }
        });
    }

    document.getElementById('preview-name').textContent = card.name || '-';
    document.getElementById('preview-set-text').textContent = card.set?.name || '-';
    const totalCards = card.set?.cardCount?.official || card.set?.cardCount?.total;
    document.getElementById('preview-number').textContent = card.localId
        ? (totalCards ? `${card.localId}/${totalCards}` : card.localId)
        : '-';

    const favStarEl = document.getElementById('preview-favorite-star');
    if (favStarEl) {
        if (card.id) {
            favStarEl.style.display = 'inline-flex';
            favStarEl.onclick = () => toggleFavorite(card.id, favStarEl);
            applyFavoriteButtonState(favStarEl, isFavorite(card.id));
        } else {
            favStarEl.style.display = 'none';
        }
    }

    let types = 'N/A';
    if (card.types && Array.isArray(card.types)) {
        types = card.types.join(', ');
    }
    document.getElementById('preview-type').innerHTML = `${getTypesIconsHtml(types)} ${types}`;

    const illustratorEl = document.getElementById('preview-illustrator');
    illustratorEl.textContent = card.illustrator || '-';
    illustratorEl.classList.toggle('preview-info-value-clickable', !!card.illustrator);

    document.getElementById('preview-rarity').innerHTML = `${getRarityIconHtml(card.rarity)} ${card.rarity || '-'}`;
    document.getElementById('preview-rarity-badge').innerHTML = card.rarity
        ? `${getRarityIconHtml(card.rarity)} ${card.rarity}`
        : '';

    let price = 0;
    let avg30 = 0;
    if (card.pricing?.cardmarket?.avg) {
        price = card.pricing.cardmarket.avg;
        avg30 = card.pricing.cardmarket.avg30 || 0;
    } else if (card.pricing?.cardmarket?.['avg-holo']) {
        price = card.pricing.cardmarket['avg-holo'];
        avg30 = card.pricing.cardmarket['avg30-holo'] || 0;
    }
    currentMarketValue = price;
    document.getElementById('card-value').value = price > 0 ? price.toFixed(2) : '';

    // Le bloc de prix reste toujours affiché : c'est le seul endroit où le prix apparaît sur la fiche, donc
    // sans prix il dit « Prix indisponible » au lieu de disparaître.
    const priceBigEl = document.getElementById('preview-price-big');
    const trendEl = document.getElementById('preview-price-trend');
    const captionEl = document.getElementById('preview-price-caption');
    priceBigEl.classList.toggle('is-unavailable', !(price > 0));
    priceBigEl.textContent = price > 0 ? formatPrice(price) : 'Prix indisponible';
    captionEl.hidden = true;
    if (price > 0) {
        if (avg30 > 0) {
            const deltaPct = ((price - avg30) / avg30) * 100;
            const shownPct = Math.abs(deltaPct).toFixed(1);
            const isStable = Number(shownPct) === 0;
            trendEl.textContent = isStable ? 'stable' : `${deltaPct > 0 ? '▲' : '▼'} ${shownPct}%`;
            trendEl.className = 'hero-fluctuation ' + (isStable ? 'neutral' : deltaPct > 0 ? 'positive' : 'negative');
            captionEl.hidden = false;
        } else {
            trendEl.textContent = '';
            trendEl.className = 'hero-fluctuation';
        }
    } else {
        trendEl.textContent = '';
        trendEl.className = 'hero-fluctuation';
    }

    const cardmarketLink = document.getElementById('preview-cardmarket-link');
    cardmarketLink.href = getCardmarketUrl(card.pricing?.cardmarket?.idProduct, card.name);
    cardmarketLink.style.display = '';

    // Réinitialiser le mode d'obtention à "Achetée" par défaut pour chaque nouvelle carte
    resetAddPanelPurchaseDetails();

    document.getElementById('card-preview').classList.add('active');

    resetRelatedCardsBlock(card);
}

// ===== CARTES LIÉES (même set / même illustrateur que la carte sélectionnée) =====
// Comble le vide sous la fiche "collante" sans jamais faire doublon avec la recherche en cours -
// contrairement à un simple "autres éditions de ce Pokémon" (qu'une recherche par nom montre déjà),
// le set et l'illustrateur ne sont jamais des axes déjà couverts par ce que l'utilisateur a tapé.

let relatedCardsMode = 'set';
let relatedCardsToken = 0;
let relatedCardsCache = { set: null, illustrator: null };
const RELATED_CARDS_LIMIT = 6;

function resetRelatedCardsBlock(card) {
    relatedCardsMode = 'set';
    relatedCardsCache = { set: null, illustrator: null };

    const block = document.getElementById('related-cards-block');
    const setTab = document.querySelector('.related-cards-tab[data-mode="set"]');
    const illustratorTab = document.querySelector('.related-cards-tab[data-mode="illustrator"]');
    if (!block) return;

    if (!card?.id || !card.set?.id) {
        block.style.display = 'none';
        return;
    }

    block.style.display = '';
    setTab?.classList.add('active');
    illustratorTab?.classList.remove('active');
    if (illustratorTab) illustratorTab.disabled = !card.illustrator;

    loadRelatedCards(card);
}

function setRelatedCardsMode(mode) {
    if (mode === relatedCardsMode || !selectedCard) return;
    if (mode === 'illustrator' && !selectedCard.illustrator) return;

    relatedCardsMode = mode;
    document.querySelectorAll('.related-cards-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === mode));
    loadRelatedCards(selectedCard);
}

async function loadRelatedCards(card) {
    const myToken = ++relatedCardsToken;
    const mode = relatedCardsMode;
    const listEl = document.getElementById('related-cards-list');
    const titleEl = document.getElementById('related-cards-title');
    if (!listEl || !titleEl) return;

    if (relatedCardsCache[mode]) {
        renderRelatedCardsList(relatedCardsCache[mode], card);
        return;
    }

    listEl.innerHTML = '<div class="related-cards-loading"><span class="loading"></span></div>';
    titleEl.textContent = '';

    try {
        let briefCards = [];
        if (mode === 'set') {
            const res = await fetchWithTimeout(`${API_BASE}/sets/${card.set.id}`);
            const data = await res.json();
            briefCards = (data.cards || []).filter(c => c.id !== card.id);
        } else {
            const encoded = encodeURIComponent(card.illustrator);
            const settled = await Promise.allSettled([
                fetchWithTimeout(`${API_BASE}/cards?illustrator=${encoded}`).then(r => r.json()),
                fetchWithTimeout(`${API_EN}/cards?illustrator=${encoded}`).then(r => r.json()),
            ]);
            const seen = new Set();
            settled.forEach(r => {
                if (r.status !== 'fulfilled' || !Array.isArray(r.value)) return;
                r.value.forEach(c => {
                    if (c.id !== card.id && !seen.has(c.id) && !isPocketCardId(c.id)) { seen.add(c.id); briefCards.push(c); }
                });
            });
        }

        if (myToken !== relatedCardsToken) return; // sélection/onglet plus récent entre-temps

        // TCGdex ne renvoie que des objets brefs (id/localId/name/image) sur ces deux endpoints -
        // même limitation que la recherche principale (cf displaySearchResults) : détail complet
        // (prix/rareté) récupéré uniquement pour les quelques cartes réellement affichées, jamais pour
        // tout le lot (un set fait jusqu'à ~250 cartes).
        const shownBrief = briefCards.slice(0, RELATED_CARDS_LIMIT);
        // Même chargement que la grille : repli FR -> EN, puis images stockées par nous (_localImage).
        await loadCatalogueDetails(shownBrief, new AbortController().signal);
        const enriched = resolveCatalogueCards(shownBrief);

        if (myToken !== relatedCardsToken) return;

        relatedCardsCache[mode] = { total: briefCards.length, cards: enriched };
        renderRelatedCardsList(relatedCardsCache[mode], card);
    } catch (error) {
        if (myToken !== relatedCardsToken) return;
        console.error('Erreur chargement cartes liées:', error);
        listEl.innerHTML = '<p class="related-cards-empty">Impossible de charger ces cartes pour le moment.</p>';
    }
}

function renderRelatedCardsList(result, card) {
    const listEl = document.getElementById('related-cards-list');
    const titleEl = document.getElementById('related-cards-title');
    const mode = relatedCardsMode;
    const { total, cards } = result;

    titleEl.textContent = mode === 'set'
        ? `${total} autre${total > 1 ? 's' : ''} carte${total > 1 ? 's' : ''} dans ${card.set?.name || 'ce set'}`
        : `${total} autre${total > 1 ? 's' : ''} carte${total > 1 ? 's' : ''} de ${card.illustrator}`;

    if (cards.length === 0) {
        listEl.innerHTML = '<p class="related-cards-empty">Rien d\'autre à montrer ici.</p>';
        return;
    }

    listEl.innerHTML = cards.map(c => {
        const imageUrl = c.image ? `${c.image}/low.webp` : (c._localImage || '');
        let price = 0;
        if (c.pricing?.cardmarket?.avg) price = c.pricing.cardmarket.avg;
        else if (c.pricing?.cardmarket?.['avg-holo']) price = c.pricing.cardmarket['avg-holo'];

        return `
            <div class="related-card-row" onclick="onSearchResultClick(${JSON.stringify(c).replace(/"/g, '&quot;')}, this)">
                ${imageUrl
                    ? `<img src="${imageUrl}" alt="" class="related-card-thumb" loading="lazy" onerror="this.outerHTML='<div class=&quot;related-card-thumb related-card-thumb-empty&quot;><i class=&quot;ti ti-photo-off&quot; aria-hidden=&quot;true&quot;></i></div>'">`
                    : '<div class="related-card-thumb related-card-thumb-empty"><i class="ti ti-photo-off" aria-hidden="true"></i></div>'
                }
                <div class="related-card-info">
                    <div class="related-card-name">${escapeHtml(c.name || '?')}</div>
                    <div class="related-card-set">${mode === 'set' ? (c.localId ? '#' + c.localId : '') : escapeHtml(c.set?.name || '')}</div>
                </div>
                ${ownedBadgeSlotHtml(c.id)}
                ${price > 0 ? `<div class="related-card-price">${formatPrice(price)}</div>` : ''}
            </div>
        `;
    }).join('');
    refreshOwnedBadges();
}

// Rejoue l'animation d'entrée CSS (.card-swap-enter) sur un élément après un changement de
// sélection de carte : reflow forcé pour redémarrer même si la classe était déjà présente
// (sélections rapides successives -> la dernière gagne, pas d'accumulation).
function replaySelectionEntrance(el) {
    if (!el) return;
    el.classList.remove('card-swap-enter');
    void el.offsetWidth;
    el.classList.add('card-swap-enter');
}

function showPreviewUploadPlaceholder() {
    const previewImageContainer = document.querySelector('.preview-image');
    previewImageContainer.innerHTML = `
        <div class="no-image-placeholder large upload-placeholder" onclick="document.getElementById('preview-upload-input').click()">
            <i class="ti ti-photo-off" aria-hidden="true"></i>
            <span class="upload-btn-pill"><i class="ti ti-upload" aria-hidden="true"></i> Choisir une image</span>
            <span class="upload-hint">PNG, JPG ou WEBP (max 5MB)</span>
        </div>
        <input type="file" id="preview-upload-input" accept="image/*" style="display:none" onchange="handlePreviewImageUpload(event)">
    `;
}

async function handlePreviewImageUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    const previewImageContainer = document.querySelector('.preview-image');
    previewImageContainer.innerHTML = '<div class="no-image-placeholder large"><span class="loading"></span><br>Envoi...</div>';

    try {
        const publicUrl = await uploadImageToStorage(file, selectedCard?.id);
        customPreviewImage = publicUrl;

        const previewSealLogoUrl = selectedCard?.set?.logo ? `${selectedCard.set.logo}.webp` : '';
        const previewSealHtml = previewSealLogoUrl
            ? `<img src="${previewSealLogoUrl}" class="modal-series-seal preview-image-seal" alt="" onerror="handleSealLogoError(this)">`
            : '';

        previewImageContainer.innerHTML = `
            <div class="preview-image-frame">
                <img src="${publicUrl}" alt="Carte" style="cursor: pointer;" onclick="document.getElementById('preview-upload-input-2').click()">
                ${previewSealHtml}
            </div>
            <input type="file" id="preview-upload-input-2" accept="image/*" style="display:none" onchange="handlePreviewImageUpload(event)">
        `;
        showMessage('Image envoyée sur Supabase !', 'success');
    } catch (error) {
        showMessage('Erreur lors de l\'envoi de l\'image', 'error');
        console.error(error);
        showPreviewUploadPlaceholder();
    }
}

// ===== AJOUT ONGLET "AJOUTER" =====

async function addCard() {
    const card = selectedCard; // une nouvelle recherche pendant l'envoi vide selectedCard
    if (!card) {
        showMessage('Sélectionne une carte', 'error');
        return;
    }

    const condition = document.getElementById('card-condition').value;
    const finish = document.getElementById('card-finish').value;
    const quantity = parseInt(document.getElementById('card-quantity').value) || 1;
    const acquisitionType = document.getElementById('card-acquisition').value;
    const purchasePrice = acquisitionType === 'pack'
        ? 0
        : (parseFloat(document.getElementById('card-value').value) || 0);
    const customDate = document.getElementById('card-date-added').value || null;

    // Capturés avant performCardAdd()/refreshCollection() (qui mettent à jour allCollectionCards) :
    // c'est la comparaison ownedBefore/ownedAfter, une fois l'ajout confirmé, qui détecte qu'un set
    // vient de passer à 100% (cf appel à celebrateSetComplete plus bas). selectedCard.id (pas
    // .tcgdex_id) : c'est le résultat brut de recherche TCGdex (cf onSearchResultClick), qui n'est
    // renommé en colonne tcgdex_id qu'à l'écriture en base par performCardAdd (tracker.js, card.id).
    const addedCardSetId = card.id ? getSetIdFromTcgdexId(card.id) : null;
    const setOwnedBefore = addedCardSetId ? getSetOwnedCount(addedCardSetId) : 0;

    const addBtn = document.querySelector('.add-panel-submit');
    const originalBtnText = addBtn.textContent;
    addBtn.disabled = true;

    let result;
    try {
        result = await performCardAdd(card, {
            condition,
            quantity,
            acquisitionType,
            purchasePrice,
            customImage: customPreviewImage,
            customDate,
            finish
        });
    } catch (error) {
        addBtn.disabled = false;
        addBtn.innerHTML = originalBtnText;
        showMessage('Erreur lors de l\'ajout à la collection', 'error');
        console.error(error);
        return;
    }

    addBtn.disabled = false;
    addBtn.innerHTML = originalBtnText;

    showCardAdded(card.name, quantity);

    // Le champ de recherche reste rempli : les résultats affichés en dessous en dépendent (en-tête,
    // compteur, tri, filtres relus à partir de lui) et on peut ainsi enchaîner une autre carte de la même
    // liste. En revanche la carte ajoutée n'est plus "sélectionnée" : la fiche est fermée.
    document.querySelectorAll('.search-result-item.selected').forEach(item => item.classList.remove('selected'));
    document.getElementById('card-quantity').value = '1';
    document.getElementById('card-condition').value = 'NM';
    document.getElementById('card-finish').innerHTML = '<option value="normal">Normale</option>';
    document.getElementById('card-value').value = '';
    const cardDateInput = document.getElementById('card-date-added');
    if (cardDateInput._flatpickr) cardDateInput._flatpickr.clear();
    resetAddPanelPurchaseDetails();
    closeCardPreview();

    // Uniquement après un ajout Collection réellement réussi (jamais dans le catch ci-dessus) : la
    // modale mobile doit rester ouverte avec les champs conservés en cas d'erreur. closeMobileAddPanel()
    // ne dépend pas de selectedCard, donc fonctionne même après sa remise à null juste au-dessus.
    if (isMobileAddPanelOpen()) closeMobileAddPanel();

    await applyCollectionChange({ saved: [result.row] });
    await recordValueSnapshot();

    // Détection de complétion APRÈS refreshCollection() (allCollectionCards à jour) : ne se déclenche
    // que sur une vraie transition <100% -> 100%, jamais sur un ajout à un set déjà complet (result.merged
    // notamment - le compte de cartes distinctes ne bouge alors pas, ownedAfter === ownedBefore).
    if (addedCardSetId) {
        const total = getSetTotalCount(addedCardSetId);
        if (total > 0 && setOwnedBefore < total) {
            const setOwnedAfter = getSetOwnedCount(addedCardSetId);
            if (setOwnedAfter >= total) celebrateSetComplete(addedCardSetId);
        }
    }
}

// ===== PHASE 2 CATALOGUE : bascule fiche consultation / formulaire d'ajout =====
// Purement visuel (classes CSS) : ne lit ni n'écrit aucune donnée, n'altère pas
// selectCard()/addCard(). Les champs du formulaire restent dans le DOM en permanence
// pour que addCard() continue de les trouver, qu'ils soient repliés ou non.

function toggleAddPanel(show) {
    const expand = document.getElementById('catalogue-add-expand');
    const toggleBtn = document.getElementById('add-panel-toggle');
    if (!expand) return;
    const next = typeof show === 'boolean' ? show : !expand.classList.contains('open');
    expand.classList.toggle('open', next);
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(next));
}

// Grand desktop (>=1920px, cf mockup) : le panneau "Ajouter à ma collection" reste
// déplié par défaut pour remplir la fiche, au lieu de nécessiter un clic.
function isAddPanelDefaultOpen() {
    return window.matchMedia('(min-width: 1920px)').matches;
}

if (isAddPanelDefaultOpen()) toggleAddPanel(true);

// Résumé de l'en-tête du panneau (replié ou non) : ce qui sera ajouté si on clique sur "Ajouter".
function updateAddPanelSummary() {
    const el = document.getElementById('add-panel-summary');
    const finishSelect = document.getElementById('card-finish');
    if (!el || !finishSelect) return;
    const condition = document.getElementById('card-condition').value;
    const finish = finishSelect.options[finishSelect.selectedIndex]?.text || '';
    const quantity = parseInt(document.getElementById('card-quantity').value, 10) || 1;
    const acquisition = document.getElementById('card-acquisition').value === 'pack' ? 'Booster' : 'Achetée';
    el.textContent = [condition, finish, `×${quantity}`, acquisition].filter(Boolean).join(' · ');
}

document.addEventListener('input', (e) => { if (e.target.closest && e.target.closest('.add-panel')) updateAddPanelSummary(); });
document.addEventListener('change', (e) => { if (e.target.closest && e.target.closest('.add-panel')) updateAddPanelSummary(); });

function stepAddQuantity(delta) {
    const input = document.getElementById('card-quantity');
    if (!input) return;
    const min = Number(input.min) || 1;
    const max = Number(input.max) || 100;
    const next = Math.min(max, Math.max(min, (parseInt(input.value, 10) || min) + delta));
    input.value = next;
    updateAddPanelSummary();
}

// Audit webdesign 2026-09, quick win "Champs achat masqués" : Prix d'achat/Date d'acquisition
// n'ont plus de sens sur "Sortie d'un booster" (purchasePrice forcé à 0 dans performCardAdd,
// cf. le calcul plus bas dans ce fichier) - repliés derrière "+ Détails d'achat" dans ce cas,
// toujours révélables manuellement (revealAddPanelPurchaseDetails) pour le cas rare où
// l'utilisateur veut quand même noter un prix/une date sur un pack.
function handleAddPanelAcquisitionChange() {
    const isPack = document.getElementById('card-acquisition').value === 'pack';
    document.getElementById('purchase-price-group').style.display = isPack ? 'none' : '';
    document.getElementById('purchase-date-group').style.display = isPack ? 'none' : '';
    document.getElementById('add-panel-purchase-toggle-btn').style.display = isPack ? '' : 'none';
}

function revealAddPanelPurchaseDetails() {
    document.getElementById('purchase-price-group').style.display = '';
    document.getElementById('purchase-date-group').style.display = '';
    document.getElementById('add-panel-purchase-toggle-btn').style.display = 'none';
}

// Remet le panneau d'ajout dans son état par défaut (Obtention = "achat", champs visibles) - appelé
// à chaque nouvelle carte sélectionnée (applyCardToPreview) et après chaque ajout réussi
// (performAddToCollection), remplace les affectations manuelles dupliquées à ces deux endroits.
function resetAddPanelPurchaseDetails() {
    document.getElementById('card-acquisition').value = 'achat';
    document.getElementById('purchase-price-group').style.display = '';
    document.getElementById('purchase-date-group').style.display = '';
    document.getElementById('add-panel-purchase-toggle-btn').style.display = 'none';
    updateAddPanelSummary();
}

function markResultSelected(el) {
    document.querySelectorAll('.search-result-item.selected').forEach(item => item.classList.remove('selected'));
    el.classList.add('selected');
}

function onSearchResultClick(card, el) {
    selectCard(card);
    markResultSelected(el);
    toggleAddPanel(isAddPanelDefaultOpen());

    // openMobileAddPanel() est déjà défensive (no-op si >960px ou déjà ouverte) : rien à vérifier ici.
    openMobileAddPanel();
}

// ===== PHASE 3 CATALOGUE : tri, vue grille/liste, filtres avancés =====
// Filtrage/tri purement côté client sur lastSearchResults (déjà chargé par searchCards()).
// N'appelle ni ne modifie addCard()/selectCard()/performCardAdd() : aucune donnée persistée
// n'est lue ni écrite ici.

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
        const entry = catalogueSetIndex.get(set.id) || { names: [], totals: [] };
        entry.names.push(set.name);
        entry.totals.push(set.cardCount?.official, set.cardCount?.total);
        catalogueSetIndex.set(set.id, entry);
    });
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
    const label = document.getElementById('catalogue-results-label');
    const countEl = document.getElementById('catalogue-results-count');
    const query = document.getElementById('card-search').value.trim();
    if (label) {
        if (query) {
            const escaped = query.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            label.innerHTML = `Résultats pour : <span class="catalogue-toolbar-query-highlight">${escaped}</span>`;
        } else {
            label.textContent = '';
        }
    }
    if (countEl) countEl.textContent = query ? `${count} carte${count !== 1 ? 's' : ''} trouvée${count !== 1 ? 's' : ''}` : '';
}

function setSearchSort(value) {
    activeSort = value;
    applySearchFilters();
}

// isUserAction=false réservé au défaut mobile automatique (displaySearchResults) : ne marque pas
// catalogueViewUserSet, pour que ce défaut puisse continuer à s'appliquer tant que l'utilisateur n'a
// pas lui-même cliqué sur un bouton grille/liste (onclick="setCatalogueView('grid'|'list')", sans
// second argument, garde donc isUserAction=true).
function setCatalogueView(mode, isUserAction = true) {
    if (isUserAction) catalogueViewUserSet = true;
    const grid = document.getElementById('search-results');
    if (grid) grid.classList.toggle('list-view', mode === 'list');
    document.querySelectorAll('.catalogue-view-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === mode);
    });
}

// ===== MODALE MOBILE "AJOUTER" (<=960px) =====
// Déplace physiquement .catalogue-sheet-sticky (même nœud, formulaire inclus) entre .catalogue-sheet-col
// (desktop) et #mobile-add-overlay-card (modale mobile) : un seul formulaire, jamais recréé/dupliqué,
// aucun ID dupliqué, aucun listener rajouté sur les champs (tout est déjà en onclick inline sur les
// éléments déplacés, donc conservé automatiquement par le déplacement).

function isMobileAddPanelViewport() {
    return window.matchMedia('(max-width: 960px)').matches;
}

function isMobileAddPanelOpen() {
    const overlay = document.getElementById('mobile-add-overlay');
    return !!overlay && overlay.classList.contains('active');
}

// Le popup flatpickr est positionné en absolute par rapport à l'input au moment de l'ouverture : un
// changement de parent pendant qu'il est ouvert le laisserait mal ancré, d'où la fermeture préalable
// systématique avant tout déplacement de nœud (ouverture comme fermeture de la modale).
function closeCardDateFlatpickr() {
    const input = document.getElementById('card-date-added');
    if (input && input._flatpickr) input._flatpickr.close();
}

function openMobileAddPanel() {
    if (!isMobileAddPanelViewport()) return;
    if (isMobileAddPanelOpen()) return;

    const sheet = document.querySelector('.catalogue-sheet-sticky');
    const overlayCard = document.getElementById('mobile-add-overlay-card');
    const overlay = document.getElementById('mobile-add-overlay');
    if (!sheet || !overlayCard || !overlay) return;

    closeCardDateFlatpickr();
    overlayCard.appendChild(sheet);
    overlay.classList.add('active'); // verrou de scroll générique : cf syncModalScrollLock (tracker.js)
}

function closeMobileAddPanel() {
    if (!isMobileAddPanelOpen()) return;

    closeCardDateFlatpickr();
    document.getElementById('mobile-add-overlay').classList.remove('active');

    const sheet = document.querySelector('.catalogue-sheet-sticky');
    const desktopSlot = document.querySelector('.catalogue-sheet-col');
    if (sheet && desktopSlot) desktopSlot.appendChild(sheet);
}

// Un seul listener resize, débouncé, installé une fois au chargement du script (pas de duplication
// possible). N'agit que si le viewport franchit réellement le seuil 960px depuis le dernier passage
// (mobileAddPanelWasMobile sert de mémoire) : ne rerend jamais le formulaire, ne rappelle jamais
// selectCard(), s'appuie uniquement sur openMobileAddPanel()/closeMobileAddPanel() déjà défensives.
let mobileAddPanelWasMobile = isMobileAddPanelViewport();
let mobileAddPanelResizeTimer = null;
window.addEventListener('resize', () => {
    clearTimeout(mobileAddPanelResizeTimer);
    mobileAddPanelResizeTimer = setTimeout(() => {
        const isMobileNow = isMobileAddPanelViewport();
        if (isMobileNow === mobileAddPanelWasMobile) return;
        mobileAddPanelWasMobile = isMobileNow;

        if (isMobileNow) {
            if (selectedCard) openMobileAddPanel();
        } else {
            closeMobileAddPanel();
        }
    }, 150);
});

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.catalogueViewUserSet = catalogueViewUserSet;
window.showSearchResultsSkeleton = showSearchResultsSkeleton;
window.searchRequestId = searchRequestId;
window.searchCards = searchCards;
window.refreshOwnedBadges = refreshOwnedBadges;
window.runSuggestedCatalogueSearch = runSuggestedCatalogueSearch;
window.showCatalogueSearchReady = showCatalogueSearchReady;
window.catalogueSearchReadyHtml = catalogueSearchReadyHtml;
window.catalogueSearchNoResultsHtml = catalogueSearchNoResultsHtml;
window.searchByIllustrator = searchByIllustrator;
window.applySearchFilters = applySearchFilters;
window.cancelCatalogueSearch = cancelCatalogueSearch;
window.loadMoreCatalogueResults = loadMoreCatalogueResults;
window.selectionToken = selectionToken;
window.showPreviewUploadPlaceholder = showPreviewUploadPlaceholder;
window.handlePreviewImageUpload = handlePreviewImageUpload;
window.addCard = addCard;
window.toggleAddPanel = toggleAddPanel;
window.stepAddQuantity = stepAddQuantity;
window.handleAddPanelAcquisitionChange = handleAddPanelAcquisitionChange;
window.revealAddPanelPurchaseDetails = revealAddPanelPurchaseDetails;
window.onSearchResultClick = onSearchResultClick;
window.setSearchSort = setSearchSort;
window.setCatalogueView = setCatalogueView;
window.isMobileAddPanelOpen = isMobileAddPanelOpen;
window.openMobileAddPanel = openMobileAddPanel;
window.closeMobileAddPanel = closeMobileAddPanel;
window.setRelatedCardsMode = setRelatedCardsMode;
window.findCatalogueCards = findCatalogueCards; // modules/exits.js

// Export pour les tests unitaires (Vitest) uniquement : purement additif, aucun effet navigateur.
export { sortSearchResults, sortCatalogueCards };
