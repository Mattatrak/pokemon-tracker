// Objectifs de collection - Pokémon Tracker
// Un objectif suit une extension, un Pokémon ou un illustrateur. La liste est en tête de Progression, l'un d'eux
// peut être affiché sur l'Accueil. Adresses : #/objectifs (vers la liste), /nouveau (choix), /nouveau/<pokemon|illustrateur>/<cible>
// (séries à compter), /<id> (cartes de l'objectif), /<id>/modifier.
// Dépend de : allCollectionCards/navigateToTab (tracker.js), allTcgdexSeries/ensureTcgdexSeriesLoaded/
// resolveCachedLogoUrl/runSetProgressionMorphTransition/addFromProgression/renderProgressionObjectiveControl
// (progression.js), dashboardFindBestObjectiveAuto/dashboardComputeSetProgress/dashboardRerenderWidgetBody
// (dashboard.js), boosterHeader/boosterPlural/findBoosterSet (booster.js), newBoosterId (booster-history.js),
// finderImageUrl/removeFinderSource (finder.js), getStoredImageFilenames (storage.js), fetchAllRows
// (import-export.js), showConfirmModal (ui.js), utils.js, data/pokemon-names.js (chargé à la demande)
// Etat possédé : objectifs du compte (goals) et cartes du catalogue pour chacun (goalCards)

const GOALS_HASH = '#/objectifs';
const GOAL_KINDS = { pokemon: 'pokemon', illustrateur: 'illustrator' }; // mot de l'adresse -> valeur en base
const GOAL_PINNED_KEY = 'pinnedGoal'; // copie de l'objectif de l'Accueil, affichée avant la réponse de la base
const GOAL_LEGACY_PIN_KEY = 'dashboardPinnedObjective'; // extension épinglée avant la table, propre à l'appareil
const GOAL_CARDS_KEY = 'goalCards:';
const GOAL_CARDS_FRESH_MS = 24 * 60 * 60 * 1000;
const GOAL_RETRY_MS = 30 * 1000;
const GOAL_PAGE_SIZE = 60;
const GOAL_PICK_LIMIT = 40;

let goals = null; // null tant que la base n'a pas répondu
let goalsPromise = null;
let goalsError = null; // { error, at }
let goalSaving = false;
const goalCards = new Map(); // clé -> { at, cards }
const goalCardsLoading = new Map();
const goalCardsFailed = new Map(); // clé -> heure de l'échec
let goalView = { id: null, filter: 'all', limit: GOAL_PAGE_SIZE };
let goalPicker = { kind: 'pokemon', query: '' };
let goalScope = null; // { key, all, from } : séries choisies dans le formulaire
let goalStoredImages = null;
let pokemonNames = null;
let illustratorNames = null;

// ===== CALCULS =====

const goalKey = goal => `${goal.kind}:${goal.target}`;

// Arrondi au plus proche, mais jamais 100 % tant qu'il manque une carte
function goalPercent(owned, total) {
    if (total === 0) return 0;
    return owned >= total ? 100 : Math.min(99, Math.round((owned / total) * 100));
}

// Séries de la plus récente à la plus ancienne (ordre d'allTcgdexSeries) ; dans une série, la dernière extension d'abord
function getGoalSetPositions(series) {
    const positions = new Map();
    series.forEach((serie, index) => (serie.sets || []).forEach((set, order) =>
        positions.set(set.id, { index, order, serie, name: set.name })));
    return positions;
}

function selectGoalCards(cards, fromSeries, series) {
    const positions = getGoalSetPositions(series);
    const last = fromSeries ? series.findIndex(serie => serie.id === fromSeries) : -1;
    const position = card => positions.get(getSetIdFromTcgdexId(card.id));
    return cards
        .filter(card => last < 0 || (position(card)?.index ?? Infinity) <= last)
        .sort((a, b) => {
            const [pa, pb] = [position(a), position(b)];
            return (pa?.index ?? 999) - (pb?.index ?? 999) || (pb?.order ?? 0) - (pa?.order ?? 0) ||
                a.id.localeCompare(b.id, 'fr', { numeric: true });
        });
}

// Pokémon cité dans le nom d'une carte (« Pikachu de Sacha », « Dracaufeu-ex ») : le nom le plus long l'emporte
const pokemonWords = name => normalizeForMatch(name).replace(/[^a-z0-9♀♂]+/g, ' ').trim();
function countOwnedPokemon(cards, names) {
    const byFirstWord = new Map();
    names.forEach((name, index) => {
        const words = pokemonWords(name);
        const first = words.split(' ')[0];
        if (!byFirstWord.has(first)) byFirstWord.set(first, []);
        byFirstWord.get(first).push({ words, dex: index + 1 });
    });
    const owned = new Map(); // numéro du Pokédex -> cartes différentes
    cards.forEach(card => {
        const words = pokemonWords(card.name);
        const found = words.split(' ').flatMap(word => byFirstWord.get(word) || [])
            .filter(candidate => ` ${words} `.includes(` ${candidate.words} `))
            .sort((a, b) => b.words.length - a.words.length)[0];
        if (!found) return;
        if (!owned.has(found.dex)) owned.set(found.dex, new Map());
        owned.get(found.dex).set(card.tcgdex_id || card.id, card);
    });
    return owned;
}

function getGoalRoute() {
    const parts = window.location.hash.replace('#', '').split('/').map(part => {
        try { return decodeURIComponent(part); } catch { return ''; }
    });
    if (parts[1] !== 'objectifs') return { step: null };
    if (parts[2] === 'nouveau') return GOAL_KINDS[parts[3]] && parts[4] ? { step: 'scope', kind: GOAL_KINDS[parts[3]], target: parts[4] } : { step: 'pick' };
    if (!parts[2]) return { step: 'none' };
    return { step: parts[3] === 'modifier' ? 'edit' : 'goal', id: parts[2] };
}

const goalHash = goal => `${GOALS_HASH}/${encodeURIComponent(goal.id)}`;
const newGoalHash = (kind, target) => `${GOALS_HASH}/nouveau/${kind === 'pokemon' ? 'pokemon' : 'illustrateur'}/${encodeURIComponent(target)}`;

// ===== OBJECTIFS DU COMPTE =====

function readGoalStorage(key) {
    try {
        return JSON.parse(localStorage.getItem(key));
    } catch {
        return null;
    }
}

function writeGoalStorage(key, value) {
    try {
        if (value) localStorage.setItem(key, JSON.stringify(value));
        else localStorage.removeItem(key);
    } catch (error) {
        console.error('Objectif non gardé sur cet appareil :', error);
    }
}

function getLegacyPin() {
    const legacy = readGoalStorage(GOAL_LEGACY_PIN_KEY);
    return typeof legacy?.setId === 'string'
        ? { kind: 'set', target: legacy.setId, name: legacy.setId, deadline: legacy.deadline || null, pinned: true } : null;
}

function setGoals(rows) {
    goals = [...rows].sort((a, b) => Number(b.pinned) - Number(a.pinned) || new Date(a.created_at) - new Date(b.created_at));
    writeGoalStorage(GOAL_PINNED_KEY, goals.find(goal => goal.pinned) || null);
}

// L'extension épinglée avant l'arrivée de la table rejoint le compte, sauf si un autre appareil en a déjà épinglé un
async function adoptLegacyPin(rows) {
    const legacy = getLegacyPin();
    if (!legacy) return rows;
    let result = rows;
    if (!rows.some(goal => goal.pinned) && !rows.some(goal => goalKey(goal) === goalKey(legacy))) {
        const { data, error } = await supabaseClient.from('collection_goals')
            .insert({ ...legacy, name: findBoosterSet(legacy.target)?.name || legacy.name }).select().single();
        if (error) {
            console.error('Ancien objectif épinglé non repris :', error);
            return rows;
        }
        result = [...rows, data];
    }
    localStorage.removeItem(GOAL_LEGACY_PIN_KEY);
    return result;
}

async function loadGoals() {
    if (goals) return goals;
    if (!goalsPromise) {
        goalsPromise = fetchAllRows('collection_goals').then(adoptLegacyPin).then(rows => {
            goalsError = null;
            setGoals(rows);
        }).catch(error => {
            console.error('Objectifs :', error);
            goalsError = { error, at: Date.now() };
            throw error;
        }).finally(() => { goalsPromise = null; });
    }
    await goalsPromise;
    return goals;
}

// Pour l'affichage : charge en arrière-plan, puis redessine ce qui montre des objectifs
function wantGoals() {
    if (goals || goalsPromise || (goalsError && Date.now() - goalsError.at < GOAL_RETRY_MS)) return;
    loadGoals().then(refreshGoalViews, refreshGoalViews);
}

const getPinnedGoal = () => (goals ? goals.find(goal => goal.pinned) || null : readGoalStorage(GOAL_PINNED_KEY) || getLegacyPin());
const findSetGoal = setId => {
    const pinned = getPinnedGoal();
    return (goals || (pinned ? [pinned] : [])).find(goal => goal.kind === 'set' && goal.target === setId) || null;
};

function clearGoals() {
    localStorage.removeItem(GOAL_PINNED_KEY);
    localStorage.removeItem(GOAL_LEGACY_PIN_KEY);
}

const isGoalTableMissing = error => ['PGRST205', '42P01'].includes(error?.code);
const goalErrorText = error => (isGoalTableMissing(error)
    ? 'Le script SQL des objectifs n\'a pas encore été lancé' : 'Impossible d\'enregistrer, réessaie');

// Une seule écriture à la fois. Renvoie false après un message si elle n'a pas abouti.
async function runGoalWrite(write) {
    if (goalSaving) return false;
    goalSaving = true;
    try {
        await loadGoals();
        await write();
        return true;
    } catch (error) {
        console.error('Objectif non enregistré :', error);
        showMessage(goalErrorText(error), 'error');
        return false;
    } finally {
        goalSaving = false;
        refreshGoalViews();
    }
}

async function insertGoal(fields) {
    const existing = goals.find(goal => goalKey(goal) === goalKey(fields));
    if (existing) return existing;
    const { data, error } = await supabaseClient.from('collection_goals').insert({ id: newBoosterId(), ...fields }).select().single();
    if (error?.code === '23505') { // créé entre-temps sur un autre appareil
        goals = null;
        return (await loadGoals()).find(goal => goalKey(goal) === goalKey(fields));
    }
    if (error) throw error;
    setGoals([...goals, data]);
    return data;
}

async function changeGoal(id, fields) {
    const { data, error } = await supabaseClient.from('collection_goals').update(fields).eq('id', id).select().single();
    if (error) throw error;
    setGoals(goals.map(goal => (goal.id === id ? data : goal)));
}

// id null : plus aucun objectif sur l'Accueil, qui reprend le choix automatique
async function changePinnedGoal(id) {
    const current = goals.find(goal => goal.pinned);
    if (current?.id === id) return;
    // Sans passer par l'identifiant connu ici : un autre appareil a pu en épingler un depuis
    const { error } = await supabaseClient.from('collection_goals').update({ pinned: false }).eq('pinned', true);
    if (error) throw error;
    setGoals(goals.map(goal => ({ ...goal, pinned: false })));
    if (id) await changeGoal(id, { pinned: true });
}

async function eraseGoal(id) {
    const { error } = await supabaseClient.from('collection_goals').delete().eq('id', id);
    if (error) throw error;
    const goal = goals.find(other => other.id === id);
    setGoals(goals.filter(other => other.id !== id));
    localStorage.removeItem(GOAL_CARDS_KEY + goalKey(goal));
    removeFinderSource(`goal:${id}`);
}

// --- Extension ouverte dans Progression ---

const pinSetGoal = () => runGoalWrite(async () => {
    const goal = await insertGoal({ kind: 'set', target: currentProgressionSetId, name: findBoosterSet(currentProgressionSetId)?.name || currentProgressionSetId });
    await changePinnedGoal(goal.id);
});

const removeSetGoal = () => runGoalWrite(async () => {
    const goal = findSetGoal(currentProgressionSetId);
    if (goal) await eraseGoal(goal.id);
});

const changeSetGoalDeadline = deadline => runGoalWrite(async () => {
    const goal = findSetGoal(currentProgressionSetId);
    if (goal && (goal.deadline || null) !== (deadline || null)) await changeGoal(goal.id, { deadline: deadline || null });
});

const unpinGoal = () => runGoalWrite(() => changePinnedGoal(null));

// ===== CARTES DU CATALOGUE =====

async function fetchGoalCatalogue(goal) {
    const filter = goal.kind === 'pokemon' ? 'dexId' : 'illustrator';
    const response = await fetchWithTimeout(`${API_BASE}/cards?${filter}=eq:${encodeURIComponent(goal.target)}`);
    const list = await response.json();
    if (!Array.isArray(list)) throw new Error(`Réponse TCGdex inattendue pour ${goalKey(goal)}`);
    return list.filter(card => !isPocketCardId(card.id))
        .map(card => ({ id: card.id, number: String(card.localId), name: card.name || '', image: card.image || '' }));
}

async function loadGoalCards(goal) {
    const key = goalKey(goal);
    const saved = goalCards.get(key) || readGoalStorage(GOAL_CARDS_KEY + key);
    const usable = Array.isArray(saved?.cards) ? saved : null;
    if (usable) goalCards.set(key, usable);
    if (usable && Date.now() - usable.at < GOAL_CARDS_FRESH_MS) return usable.cards;
    if (!goalCardsLoading.has(key)) {
        goalCardsLoading.set(key, fetchGoalCatalogue(goal).then(cards => {
            const entry = { at: Date.now(), cards };
            goalCards.set(key, entry);
            goalCardsFailed.delete(key);
            if (goal.id) writeGoalStorage(GOAL_CARDS_KEY + key, entry);
            return cards;
        }).catch(error => {
            console.error('Cartes de l\'objectif :', error);
            goalCardsFailed.set(key, Date.now());
            if (usable) return usable.cards; // celles d'hier valent mieux qu'une erreur
            throw error;
        }).finally(() => goalCardsLoading.delete(key)));
    }
    return goalCardsLoading.get(key);
}

const hasGoalFailed = goal => Date.now() - (goalCardsFailed.get(goalKey(goal)) || 0) < GOAL_RETRY_MS;

// Cartes comptées par un objectif, null tant qu'elles ne sont pas là (elles sont alors demandées en arrière-plan)
function getGoalCards(goal) {
    const entry = goalCards.get(goalKey(goal));
    if (entry && allTcgdexSeries.length > 0) return selectGoalCards(entry.cards, goal.from_series, allTcgdexSeries);
    if (!goalCardsLoading.has(goalKey(goal)) && !hasGoalFailed(goal)) {
        Promise.all([loadGoalCards(goal), ensureTcgdexSeriesLoaded()]).then(() => {
            if (allTcgdexSeries.length === 0) throw new Error('Séries TCGdex absentes');
            refreshGoalViews();
        }).catch(error => {
            console.error('Objectif :', error);
            goalCardsFailed.set(goalKey(goal), Date.now());
            refreshGoalViews();
        });
    }
    return null;
}

const getOwnedCardIds = () => new Set(allCollectionCards.map(card => card.tcgdex_id).filter(Boolean));

function getGoalProgress(goal, ownedIds = getOwnedCardIds()) {
    const cards = getGoalCards(goal);
    if (!cards) return null;
    const owned = cards.filter(card => ownedIds.has(card.id)).length;
    return { owned, total: cards.length, pct: cards.length > 0 ? owned / cards.length : 0 };
}

// Pour la liste « À trouver ». null : l'objectif n'existe plus
async function fetchGoalCards(goalId) {
    const goal = (await loadGoals()).find(other => other.id === goalId);
    if (!goal) return null;
    const [cards] = await Promise.all([loadGoalCards(goal), ensureTcgdexSeriesLoaded()]);
    return selectGoalCards(cards, goal.from_series, allTcgdexSeries).map(card => {
        const setId = getSetIdFromTcgdexId(card.id);
        return { id: card.id, localId: card.number, name: card.name, image: card.image, setId, setName: findBoosterSet(setId)?.name || setId };
    });
}

const getGoalName = goalId => goals?.find(goal => goal.id === goalId)?.name || '';

// ===== AFFICHAGE =====

function getGoalScopeText(goal) {
    const serie = goal.from_series && allTcgdexSeries.find(other => other.id === goal.from_series);
    return serie ? `depuis ${serie.name}` : 'toutes les séries';
}

const goalBar = pct => `<span class="goal-bar${pct === 100 ? ' done' : ''}"><span style="width:${pct}%"></span></span>`;
const goalNoImage = '<span class="goal-noimg"><i class="ti ti-photo-off" aria-hidden="true"></i></span>';

function goalImage(card, ownedRow) {
    let url = finderImageUrl(ownedRow?.image || card.image);
    if (!url && goalStoredImages?.has(`${sanitizeForPath(card.id)}.jpg`)) {
        url = supabaseClient.storage.from('card-images').getPublicUrl(getTcgdexImagePath(card.id)).data.publicUrl;
    }
    return url ? `<img src="${escapeHtml(url)}" alt="" loading="lazy">` : goalNoImage;
}

// Une carte possédée si possible, sinon la première qui a une image
function goalFace(cards) {
    const rows = new Map(allCollectionCards.map(row => [row.tcgdex_id, row]));
    const card = cards.find(c => rows.has(c.id) && (c.image || rows.get(c.id).image)) || cards.find(c => c.image);
    return card ? goalImage(card, rows.get(card.id)) : goalNoImage;
}

// Tout ce qui affiche un objectif et se trouve à l'écran ; le reste se redessine à sa prochaine ouverture
function refreshGoalViews() {
    markDashboardDirty();
    if (document.getElementById('tab-dashboard')?.classList.contains('active')) dashboardRerenderWidgetBody('objective');
    if (document.getElementById('tab-progression')?.classList.contains('active')) {
        if (allTcgdexSeries.length > 0) renderGoalSection();
        if (currentProgressionSetId) renderProgressionObjectiveControl();
    }
    refreshGoalPage();
    renderGoalResults(); // « Déjà suivi » dans le choix d'un nouvel objectif, s'il est ouvert
}

// --- En tête de Progression ---

function goalRowHtml({ face, name, pinned, details, pct, attributes }) {
    return `
        <a class="goal-row" ${attributes}>
            <span class="goal-face">${face}</span>
            <span class="goal-text">
                <strong>${escapeHtml(name)}${pinned ? ' <i class="ti ti-pin-filled" role="img" aria-label="Affiché sur l\'Accueil"></i>' : ''}</strong>
                <small>${details}</small>${pct === null ? '' : goalBar(pct)}
            </span>
            ${pct === null ? '' : `<span class="goal-pct">${pct}%</span>`}
        </a>`;
}

function setGoalRowHtml(goal, automatic = false) {
    const progress = dashboardComputeSetProgress(goal.target);
    const logo = progress ? resolveCachedLogoUrl(goal.target, progress.logo) : '';
    return goalRowHtml({
        face: logo ? `<img src="${escapeHtml(logo)}" class="progression-goal-logo" alt="">` : '<i class="ti ti-cards" aria-hidden="true"></i>',
        name: progress?.setName || goal.name,
        pinned: goal.pinned,
        details: progress ? `${progress.owned}/${progress.total} cartes, ${automatic ? 'ton extension la plus avancée' : 'extension'}` : 'Extension introuvable',
        pct: progress ? goalPercent(progress.owned, progress.total) : null,
        attributes: `href="#/progression" data-set="${escapeHtml(goal.target)}" onclick="openGoalSet(event)"`
    });
}

function cardGoalRowHtml(goal, ownedIds) {
    const progress = getGoalProgress(goal, ownedIds);
    return goalRowHtml({
        face: progress ? goalFace(getGoalCards(goal)) : '<i class="ti ti-cards" aria-hidden="true"></i>',
        name: goal.name,
        pinned: goal.pinned,
        details: progress ? `${progress.owned}/${progress.total} cartes, ${escapeHtml(getGoalScopeText(goal))}`
            : hasGoalFailed(goal) ? 'Progression indisponible, TCGdex ne répond pas' : 'Chargement…',
        pct: progress ? goalPercent(progress.owned, progress.total) : null,
        attributes: `href="${goalHash(goal)}"`
    });
}

function renderGoalSection() {
    const container = document.getElementById('progression-goals');
    if (!container) return;
    bindGoalImageErrors(container);
    wantGoals();
    const pinned = getPinnedGoal();
    const list = goals || (pinned ? [pinned] : []);
    // Rien d'épinglé : l'Accueil montre l'extension la plus avancée, la liste aussi
    const best = pinned ? null : dashboardFindBestObjectiveAuto();
    const automatic = best && !findSetGoal(best.setId) ? { kind: 'set', target: best.setId, name: best.setName } : null;
    const ownedIds = getOwnedCardIds();
    container.innerHTML = `
        <h2 class="goal-title">Mes objectifs</h2>
        ${automatic ? setGoalRowHtml(automatic, true) : ''}
        ${list.map(goal => (goal.kind === 'set' ? setGoalRowHtml(goal) : cardGoalRowHtml(goal, ownedIds))).join('')}
        ${!goals && goalsError ? `<p class="goal-error">${isGoalTableMissing(goalsError.error) ? goalErrorText(goalsError.error) : 'Impossible de charger tes objectifs, réessaie dans un instant'}.</p>` : ''}
        <a class="goal-add" href="${GOALS_HASH}/nouveau"><i class="ti ti-plus" aria-hidden="true"></i> Nouvel objectif</a>`;
}

function openGoalSet(event) {
    event.preventDefault();
    const setId = event.currentTarget.dataset.set;
    const set = findBoosterSet(setId);
    if (set) runSetProgressionMorphTransition(event, setId, set.name, resolveCachedLogoUrl(setId, set.logo));
}

// --- Pages ---

const goalLoading = '<div class="booster-message"><span class="loading"></span></div>';
const goalLoadError = text => `<div class="booster-message"><p>${text}</p><button type="button" data-action="retry"><i class="ti ti-refresh" aria-hidden="true"></i> Réessayer</button></div>`;

function refreshGoalPage() {
    if (document.getElementById('tab-goals')?.classList.contains('active') && getGoalRoute().step === 'goal') renderGoals();
}

async function renderGoals() {
    const root = document.getElementById('goals-root');
    const route = getGoalRoute();
    if (!root || !route.step) return;
    bindGoalEvents(root);
    if (route.step === 'none') { // la liste est en tête de Progression, où une extension a pu rester ouverte
        if (currentProgressionSetId) backToSeriesProgress();
        return window.location.replace('#/progression');
    }
    if (route.step === 'pick') return renderGoalPicker(root);

    const hash = window.location.hash;
    if (!goals) {
        root.innerHTML = boosterHeader(GOALS_HASH, 'Objectif') + goalLoading;
        try {
            await loadGoals();
        } catch (error) {
            if (window.location.hash === hash) root.innerHTML = boosterHeader(GOALS_HASH, 'Objectif') + goalLoadError(isGoalTableMissing(error) ? `${goalErrorText(error)}.` : 'Impossible de charger tes objectifs.');
            return;
        }
        if (window.location.hash !== hash) return;
    }
    if (route.step === 'scope') {
        const existing = goals.find(goal => goalKey(goal) === goalKey(route));
        return existing ? window.location.replace(goalHash(existing)) : renderGoalScope(root, { kind: route.kind, target: route.target }, hash);
    }
    const goal = goals.find(other => other.id === route.id && other.kind !== 'set');
    if (!goal) return window.location.replace(GOALS_HASH);
    if (route.step === 'edit') return renderGoalScope(root, goal, hash);
    return renderGoalPage(root, goal, hash);
}

// --- Choix du Pokémon ou de l'illustrateur ---

async function loadGoalNames() {
    if (!pokemonNames) pokemonNames = (await import('../data/pokemon-names.js')).default;
    if (goalPicker.kind === 'illustrator' && !illustratorNames) {
        const list = await (await fetchWithTimeout(`${API_BASE}/illustrators`)).json();
        if (!Array.isArray(list)) throw new Error('Liste des illustrateurs TCGdex inattendue');
        // Quelques noms mal saisis chez TCGdex contiennent des guillemets
        illustratorNames = list.filter(name => typeof name === 'string' && name.trim() && !/[<>"`]/.test(name));
    }
}

async function renderGoalPicker(root) {
    const { kind, query } = goalPicker;
    const toggle = (value, label) => `<button type="button" class="view-toggle-btn${kind === value ? ' active' : ''}" data-action="kind" data-value="${value}" aria-pressed="${kind === value}">${label}</button>`;
    const label = kind === 'pokemon' ? 'Nom du Pokémon' : 'Nom de l\'illustrateur';
    root.innerHTML = `
        ${boosterHeader(GOALS_HASH, 'Nouvel objectif')}
        <div class="view-toggle goal-kind" role="group" aria-label="Type d'objectif">${toggle('pokemon', 'Un Pokémon')}${toggle('illustrator', 'Un illustrateur')}</div>
        <input type="search" id="goal-search" value="${escapeHtml(query)}" placeholder="${label}" aria-label="${label}" autocomplete="off">
        <div id="goal-results">${goalLoading}</div>`;
    wantGoals();
    try {
        await loadGoalNames();
    } catch (error) {
        console.error('Noms pour un nouvel objectif :', error);
        if (document.getElementById('goal-results') && goalPicker.kind === kind) document.getElementById('goal-results').innerHTML = goalLoadError('Impossible de charger la liste.');
        return;
    }
    renderGoalResults();
}

function renderGoalResults() {
    const container = document.getElementById('goal-results');
    if (!container || !pokemonNames) return;
    const { kind, query } = goalPicker;
    if (kind === 'illustrator' && !illustratorNames) return;
    const search = pokemonWords(query);
    let owned; // cible -> cartes possédées
    let all;
    if (kind === 'pokemon') {
        owned = new Map([...countOwnedPokemon(allCollectionCards, pokemonNames)].map(([dex, cards]) => [String(dex), [...cards.values()]]));
        all = pokemonNames.map((name, index) => ({ target: String(index + 1), name }));
    } else {
        owned = new Map();
        const cards = new Map(allCollectionCards.filter(card => card.illustrator).map(card => [card.tcgdex_id || card.id, card]));
        cards.forEach(card => owned.set(card.illustrator, [...(owned.get(card.illustrator) || []), card]));
        all = illustratorNames.map(name => ({ target: name, name }));
    }
    const count = item => owned.get(item.target)?.length || 0;
    const number = Number(query.trim());
    const found = search === '' ? all.filter(count).sort((a, b) => count(b) - count(a))
        : all.filter(item => pokemonWords(item.name).includes(search) || (kind === 'pokemon' && number > 0 && item.target === String(number)))
            .sort((a, b) => Number(pokemonWords(b.name).startsWith(search)) - Number(pokemonWords(a.name).startsWith(search)));
    const row = item => {
        const cards = owned.get(item.target) || [];
        const followed = goals?.some(goal => goal.kind === kind && goal.target === item.target);
        const face = cards.find(card => card.image);
        return `
            <a class="goal-row" href="${newGoalHash(kind, item.target)}">
                <span class="goal-face">${face ? goalImage(face, face) : '<i class="ti ti-cards" aria-hidden="true"></i>'}</span>
                <span class="goal-text"><strong>${escapeHtml(item.name)}</strong><small>${[kind === 'pokemon' ? `n° ${item.target}` : '', cards.length > 0 ? `${boosterPlural(cards.length, 'carte')} dans ta collection` : ''].filter(Boolean).join(', ')}</small></span>
                ${followed ? '<small>Déjà suivi</small>' : '<i class="ti ti-chevron-right" aria-hidden="true"></i>'}
            </a>`;
    };
    container.innerHTML = `
        ${search === '' && found.length > 0 ? '<h2>Déjà dans ta collection</h2>' : ''}
        ${found.slice(0, GOAL_PICK_LIMIT).map(row).join('')}
        ${found.length > GOAL_PICK_LIMIT ? '<p class="goal-hint">Précise ta recherche pour voir les autres.</p>' : ''}
        ${found.length === 0 ? `<p class="goal-hint">${search === '' ? 'Cherche un nom pour commencer.' : 'Aucun nom ne correspond.'}</p>` : ''}`;
}

// --- Séries à compter ---

async function renderGoalScope(root, goal, hash) {
    const back = goal.id ? goalHash(goal) : `${GOALS_HASH}/nouveau`;
    root.innerHTML = boosterHeader(back, escapeHtml(goal.name || (goal.kind === 'illustrator' ? goal.target : 'Nouvel objectif'))) + goalLoading;
    let cards;
    let name = goal.name;
    try {
        const [list, names] = await Promise.all([
            loadGoalCards(goal), goal.kind === 'pokemon' ? import('../data/pokemon-names.js') : null, ensureTcgdexSeriesLoaded()
        ]);
        cards = list;
        name ||= names ? names.default[Number(goal.target) - 1] : goal.target;
    } catch (error) {
        console.error('Séries de l\'objectif :', error);
        if (window.location.hash === hash) root.innerHTML = boosterHeader(back, 'Nouvel objectif') + goalLoadError('TCGdex ne répond pas.');
        return;
    }
    if (window.location.hash !== hash) return;
    if (!name || cards.length === 0) {
        root.innerHTML = boosterHeader(back, escapeHtml(name || 'Nouvel objectif')) + '<div class="booster-message"><p>Aucune carte dans le catalogue français.</p></div>';
        return;
    }
    const positions = getGoalSetPositions(allTcgdexSeries);
    const present = new Set(cards.map(card => positions.get(getSetIdFromTcgdexId(card.id))?.serie.id));
    const series = allTcgdexSeries.filter(serie => present.has(serie.id));
    if (goalScope?.key !== hash) {
        goalScope = { key: hash, all: !goal.from_series, from: goal.from_series || (series[1] || series[0])?.id || null };
    }
    goalScope.goal = { ...goal, name };
    goalScope.cards = cards;
    goalScope.series = series;
    drawGoalScope(root, back);
}

function drawGoalScope(root = document.getElementById('goals-root'), back = root.querySelector('.booster-back').getAttribute('href')) {
    const { goal, cards, series, all, from } = goalScope;
    const ownedIds = getOwnedCardIds();
    const recent = selectGoalCards(cards, from, allTcgdexSeries);
    const chosen = all ? cards : recent;
    const owned = chosen.filter(card => ownedIds.has(card.id)).length;
    const option = (value, title, hint, count) => `
        <button type="button" class="goal-option" data-action="scope" data-value="${value}" aria-pressed="${all === (value === 'all')}">
            <span><strong>${title}</strong><small>${hint}</small></span><strong>${count}</strong>
        </button>`;
    root.innerHTML = `
        ${boosterHeader(back, escapeHtml(goal.name))}
        <div class="goal-form">
            <h2>Quelles cartes veux-tu suivre ?</h2>
            ${option('all', 'Toutes les séries', 'De 1999 à aujourd\'hui', cards.length)}
            ${series.length > 1 ? option('from', 'À partir d\'une série', 'Pour un objectif plus court', recent.length) : ''}
            ${all ? '' : `
                <label for="goal-from">Première série</label>
                <select id="goal-from">${series.map(serie => `<option value="${escapeHtml(serie.id)}"${serie.id === from ? ' selected' : ''}>${escapeHtml(serie.name)}${serie.releaseDate ? ` (${escapeHtml(String(serie.releaseDate).slice(0, 4))})` : ''}</option>`).join('')}</select>`}
            <div class="goal-sum" aria-live="polite"><div><strong>Ton objectif</strong><strong>${owned}/${chosen.length} cartes</strong></div>${goalBar(goalPercent(owned, chosen.length))}</div>
            <button type="button" class="btn-primary" data-action="save"${goalSaving ? ' disabled' : ''}>${goal.id ? 'Enregistrer' : 'Créer l\'objectif'}</button>
        </div>`;
}

async function saveGoalScope(button) {
    const { goal, all, from, key } = goalScope;
    const from_series = all ? null : from;
    button.disabled = true;
    let saved = goal;
    const done = await runGoalWrite(async () => {
        if (goal.id) {
            await changeGoal(goal.id, { from_series });
            removeFinderSource(`goal:${goal.id}`, { keepSource: true }); // ses cartes ne sont plus les mêmes
        } else {
            saved = await insertGoal({ kind: goal.kind, target: goal.target, name: goal.name, from_series });
        }
    });
    if (window.location.hash !== key) return;
    if (!done) {
        if (button.isConnected) button.disabled = false;
        return;
    }
    goalScope = null;
    showMessage(goal.id ? 'Objectif modifié' : 'Objectif créé', 'success');
    window.location.replace(goalHash(saved));
}

// --- Cartes d'un objectif ---

async function renderGoalPage(root, goal, hash) {
    if (goalView.id !== goal.id) goalView = { id: goal.id, filter: 'all', limit: GOAL_PAGE_SIZE };
    const title = boosterHeader(GOALS_HASH, escapeHtml(goal.name));
    if (!goalCards.has(goalKey(goal)) || allTcgdexSeries.length === 0) {
        root.innerHTML = title + goalLoading;
        try {
            await Promise.all([loadGoalCards(goal), ensureTcgdexSeriesLoaded()]);
        } catch {
            if (window.location.hash === hash) root.innerHTML = title + goalLoadError('TCGdex ne répond pas.') + goalDeleteHtml;
            return;
        }
        if (window.location.hash !== hash) return;
    }
    const cards = getGoalCards(goal);
    const rows = new Map(allCollectionCards.filter(card => card.tcgdex_id).map(card => [card.tcgdex_id, card]));
    const owned = cards.filter(card => rows.has(card.id));
    const pct = goalPercent(owned.length, cards.length);
    const { filter, limit } = goalView;
    const shown = filter === 'all' ? cards : cards.filter(card => rows.has(card.id) === (filter === 'owned'));
    const chip = (value, label, count) => `<button type="button" class="booster-chip" data-action="filter" data-value="${value}" aria-pressed="${filter === value}">${label} <small>${count}</small></button>`;

    root.innerHTML = `
        ${title}
        <div class="goal-lead">
            <span class="goal-face">${goalFace(cards)}</span>
            <div><strong>${pct}%</strong><small>${owned.length} sur ${boosterPlural(cards.length, 'carte')}, ${escapeHtml(getGoalScopeText(goal))}</small>${goalBar(pct)}</div>
        </div>
        <div class="goal-tools">
            <button type="button" data-action="pin" aria-pressed="${goal.pinned}"><i class="ti ti-pin${goal.pinned ? '-filled' : ''}" aria-hidden="true"></i> ${goal.pinned ? 'Sur l\'Accueil' : 'Mettre sur l\'Accueil'}</button>
            ${owned.length < cards.length ? `<a href="#/a-trouver/seul/${encodeURIComponent(`goal:${goal.id}`)}"><i class="ti ti-search" aria-hidden="true"></i> À trouver</a>` : ''}
            <a href="${goalHash(goal)}/modifier"><i class="ti ti-edit" aria-hidden="true"></i> Modifier</a>
        </div>
        <div class="booster-chips" role="group" aria-label="Afficher">${chip('all', 'Toutes', cards.length)}${chip('missing', 'Manquantes', cards.length - owned.length)}${chip('owned', 'Possédées', owned.length)}</div>
        ${goalGridHtml(goal, cards, shown.slice(0, limit), rows) || `<div class="booster-message"><p>${filter === 'missing' ? 'Tu les as toutes !' : 'Aucune carte ici pour l\'instant.'}</p></div>`}
        ${shown.length > limit ? `<button type="button" class="goal-more" data-action="more">Voir ${boosterPlural(shown.length - limit, 'autre carte', 'autres cartes')}</button>` : ''}
        ${goalDeleteHtml}`;
    if (!goalStoredImages && cards.some(card => !card.image)) loadGoalStoredImages();
}

const goalDeleteHtml = '<div class="booster-delete"><button type="button" data-action="delete">Supprimer cet objectif</button><small>Tes cartes ne bougent pas.</small></div>';

function goalGridHtml(goal, cards, shown, rows) {
    const positions = getGoalSetPositions(allTcgdexSeries);
    const place = card => positions.get(getSetIdFromTcgdexId(card.id));
    const serieName = card => place(card)?.serie.name || 'Autres';
    const totals = new Map();
    cards.forEach(card => {
        const total = totals.get(serieName(card)) || { all: 0, owned: 0 };
        total.all++;
        if (rows.has(card.id)) total.owned++;
        totals.set(serieName(card), total);
    });
    const groups = new Map();
    shown.forEach(card => groups.set(serieName(card), [...(groups.get(serieName(card)) || []), card]));
    return [...groups].map(([name, list]) => `
        <h2 class="goal-serie"><span>${escapeHtml(name)}</span><small>${totals.get(name).owned}/${totals.get(name).all}</small></h2>
        <div class="goal-grid">${list.map(card => {
            const row = rows.get(card.id);
            const where = `${place(card)?.name || ''}, n° ${card.number}`;
            return `
                <button type="button" class="goal-card${row ? '' : ' missing'}" data-action="card" data-id="${escapeHtml(card.id)}" aria-label="${escapeHtml(`${card.name}, ${where}, ${row ? 'possédée' : 'manquante'}`)}">
                    <span class="goal-card-image">${goalImage(card, row)}${row ? '<i class="ti ti-check" aria-hidden="true"></i>' : ''}</span>
                    ${goal.kind === 'illustrator' ? `<strong>${escapeHtml(card.name)}</strong>` : ''}<small>${escapeHtml(where)}</small>
                </button>`;
        }).join('')}</div>`).join('');
}

async function loadGoalStoredImages() {
    try {
        goalStoredImages = await getStoredImageFilenames();
        refreshGoalPage();
    } catch (error) {
        goalStoredImages = new Set();
        console.error('Images hébergées non lues :', error);
    }
}

async function deleteGoalFromPage() {
    const { id } = getGoalRoute();
    if (!await showConfirmModal('Supprimer cet objectif ? Tes cartes ne bougent pas.', 'Supprimer')) return;
    const hash = window.location.hash;
    if (await runGoalWrite(() => eraseGoal(id))) {
        showMessage('Objectif supprimé', 'success');
        if (window.location.hash === hash) window.location.replace(GOALS_HASH);
    }
}

// ===== ÉVÈNEMENTS =====

const GOAL_ACTIONS = {
    kind: el => { goalPicker = { kind: el.dataset.value, query: '' }; renderGoalPicker(document.getElementById('goals-root')); },
    scope: el => { goalScope.all = el.dataset.value === 'all'; drawGoalScope(); },
    save: saveGoalScope,
    filter: el => { goalView = { ...goalView, filter: el.dataset.value, limit: GOAL_PAGE_SIZE }; renderGoals(); },
    more: () => { goalView.limit += GOAL_PAGE_SIZE; renderGoals(); },
    pin: async () => {
        const { id } = getGoalRoute();
        const pinned = goals.find(goal => goal.id === id)?.pinned;
        if (await runGoalWrite(() => changePinnedGoal(pinned ? null : id))) showMessage(pinned ? 'Retiré de l\'Accueil' : 'Affiché sur l\'Accueil', 'success');
    },
    card: el => {
        const row = allCollectionCards.find(card => card.tcgdex_id === el.dataset.id);
        if (row) showCardDetail(row.id);
        else addFromProgression(el.dataset.id, null);
    },
    delete: deleteGoalFromPage,
    retry: () => { goalCardsFailed.clear(); renderGoals(); }
};

function bindGoalImageErrors(root) {
    if (root.dataset.bound) return false;
    root.dataset.bound = 'true';
    root.addEventListener('error', event => {
        if (event.target.tagName === 'IMG') event.target.outerHTML = goalNoImage;
    }, true);
    return true;
}

function bindGoalEvents(root) {
    if (!bindGoalImageErrors(root)) return;
    root.addEventListener('click', event => {
        const el = event.target.closest('[data-action]');
        if (el) GOAL_ACTIONS[el.dataset.action]?.(el);
    });
    root.addEventListener('input', event => {
        if (event.target.id !== 'goal-search') return;
        goalPicker.query = event.target.value;
        renderGoalResults();
    });
    root.addEventListener('change', event => {
        if (event.target.id !== 'goal-from') return;
        goalScope.from = event.target.value;
        drawGoalScope();
        document.getElementById('goal-from').focus({ preventScroll: true });
    });
}

// ===== Exports window (modules chargés indépendamment, cf fin de tracker.js) =====
window.renderGoals = renderGoals;
window.renderGoalSection = renderGoalSection;
window.refreshGoalPage = refreshGoalPage;
window.openGoalSet = openGoalSet;
window.wantGoals = wantGoals;
window.getPinnedGoal = getPinnedGoal;
window.findSetGoal = findSetGoal;
window.getGoalProgress = getGoalProgress;
window.getGoalCards = getGoalCards;
window.hasGoalFailed = hasGoalFailed;
window.goalHash = goalHash;
window.goalFace = goalFace;
window.goalPercent = goalPercent;
window.pinSetGoal = pinSetGoal;
window.removeSetGoal = removeSetGoal;
window.changeSetGoalDeadline = changeSetGoalDeadline;
window.unpinGoal = unpinGoal;
window.fetchGoalCards = fetchGoalCards;
window.getGoalName = getGoalName;
window.clearGoals = clearGoals;
window.resetGoals = () => { goals = null; }; // après une restauration (import-export.js)

// Pour les tests (Vitest)
export { goalPercent, selectGoalCards, countOwnedPokemon, getGoalRoute, loadGoals, getPinnedGoal, renderGoals, renderGoalSection, pinSetGoal, unpinGoal, fetchGoalCards };
