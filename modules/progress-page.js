// Page Progression : la vitrine (cartes vedettes d'une extension) et la liste des extensions commencées - Pokémon Tracker
// L'intérieur d'une extension (cartes, filtres, ajouts) est dans progression.js. Styles : css/progress-page.css
// Dépend de : allCollectionCards (tracker.js), allTcgdexSeries/currentProgressionSetId/resolveCachedLogoUrl/fetchSetCardList/
// fetchSetCardDetail/openSetProgression/setProgressionFilter/computeProgressionKpiData (progression.js), getPinnedGoal/
// goalPercent/renderGoalSection/openGoalSet (goals.js), dashboardFindBestObjectiveAuto (dashboard.js), resetShelfMode/
// openShelfItem (card-sheet.js), allWishlistItems (wishlist.js), utils.js

const SHOWCASE_KEY = 'showcase:';
const SHOWCASE_FRESH_MS = 7 * 24 * 60 * 60 * 1000;
const SHOWCASE_KEPT = 8; // cartes les plus chères retenues par extension
const SHOWCASE_SHOWN = 5;
const SHOWCASE_LOOKUP = 60; // fiches demandées au plus quand l'extension n'a jamais été ouverte
const SHOWCASE_BATCH = 10;

const setTotal = set => set.cardCount?.total || set.cardCount?.official || 0;

function findProgressSet(setId) {
    for (const series of allTcgdexSeries) {
        const set = (series.sets || []).find(candidate => candidate.id === setId);
        if (set) return set;
    }
    return null;
}

const ownedRowsOf = setId => allCollectionCards.filter(card => card.tcgdex_id && getSetIdFromTcgdexId(card.tcgdex_id) === setId);

// Lumière d'une extension : la couleur de type de sa carte vedette
const toneStyle = type => {
    const color = getTypeAccentColor(type);
    return color ? `--tone: ${color}` : '';
};

// ===== CARTES VEDETTES =====

function readShowcase(setId) {
    try {
        const saved = JSON.parse(localStorage.getItem(SHOWCASE_KEY + setId));
        return Array.isArray(saved?.cards) ? saved : null;
    } catch {
        return null;
    }
}

// Appelé dès que les fiches d'une extension sont connues (fetchSetCardsDetailed)
function saveShowcase(setId, cards) {
    const top = cards
        .filter(card => card.image)
        .map(card => ({ id: card.id, localId: card.localId, name: card.name, image: card.image, type: (card.types || []).join(', '), price: getMarketValueForFinish(card, 'normal') || 0 }))
        .filter(card => card.price > 0)
        .sort((a, b) => b.price - a.price)
        .slice(0, SHOWCASE_KEPT);
    if (top.length === 0) return;
    try {
        localStorage.setItem(SHOWCASE_KEY + setId, JSON.stringify({ at: Date.now(), cards: top }));
    } catch {
        // Stockage plein ou indisponible : la vitrine sera recalculée
    }
}

// Extension jamais ouverte : les fiches des secrètes suffisent, ce sont presque toujours les plus chères
const showcaseLoading = new Map();
function loadShowcase(set) {
    const saved = readShowcase(set.id);
    if (saved && Date.now() - saved.at < SHOWCASE_FRESH_MS) return Promise.resolve(false);
    if (!showcaseLoading.has(set.id)) {
        showcaseLoading.set(set.id, (async () => {
            const list = await fetchSetCardList(set.id);
            const official = set.cardCount?.official || 0;
            const secrets = list.filter(card => isSecretCard(card.localId, official));
            const pool = (secrets.length >= SHOWCASE_SHOWN ? secrets : list).slice(-SHOWCASE_LOOKUP);
            const details = [];
            for (let i = 0; i < pool.length; i += SHOWCASE_BATCH) {
                details.push(...await Promise.all(pool.slice(i, i + SHOWCASE_BATCH).map(fetchSetCardDetail)));
            }
            saveShowcase(set.id, details);
            return true;
        })().catch(error => {
            console.error('Cartes vedettes indisponibles:', error);
            return false;
        }).finally(() => showcaseLoading.delete(set.id)));
    }
    return showcaseLoading.get(set.id);
}

// Numéro au-delà du total officiel, ou d'une galerie (TG01, GG12)
function isSecretCard(localId, official) {
    const number = Number(localId);
    return official > 0 && (!Number.isFinite(number) || number > official);
}

// La plus chère que tu possèdes au centre, puis les plus chères de l'extension en s'éloignant.
function pickShowcase(top, ownedRows) {
    const cards = new Map(top.map(card => [card.id, { ...card, row: null }]));
    ownedRows.filter(row => row.image).forEach(row => {
        const known = cards.get(row.tcgdex_id);
        const price = getCardValue(row) || known?.price || 0;
        if (known?.row && known.price >= price) return;
        cards.set(row.tcgdex_id, { id: row.tcgdex_id, localId: row.number, name: row.name, image: '', type: row.type || known?.type || '', price, row });
    });
    const sorted = [...cards.values()].sort((a, b) => b.price - a.price);
    const center = sorted.find(card => card.row) || sorted[0];
    return center ? [center, ...sorted.filter(card => card !== center)].slice(0, SHOWCASE_SHOWN) : [];
}

function showcaseCardHtml(card, place) {
    const src = escapeHtml(card.row ? card.row.image : `${card.image}/high.webp`);
    const wished = !card.row && allWishlistItems.some(item => item.tcgdex_id === card.id);
    return `
        <button type="button" class="showcase-card is-${place}${card.row ? '' : ' is-missing'}" data-showcase="${escapeHtml(card.id)}">
            <img src="${src}" alt="${escapeHtml(card.name)}" loading="lazy" onerror="handleTcgdexImgError(this, () => this.closest('button').remove())">
            <img src="${src}" alt="" class="showcase-reflection" loading="lazy" onerror="handleTcgdexImgError(this, () => this.remove())">
            ${card.row ? '' : `<span><b>${escapeHtml(card.localId)}</b>${wished ? 'En souhait' : 'À trouver'}</span>`}
        </button>`;
}

let showcaseHtml = '';
let showcaseCards = [];

function drawShowcase(setId) {
    const slot = document.getElementById('progress-cards');
    showcaseCards = pickShowcase(readShowcase(setId)?.cards || [], ownedRowsOf(setId));
    const [center, left, right, farLeft, farRight] = showcaseCards;
    const html = [[farLeft, 'far-left'], [left, 'left'], [center, 'center'], [right, 'right'], [farRight, 'far-right']]
        .map(([card, place]) => (card ? showcaseCardHtml(card, place) : '')).join('');
    if (html !== showcaseHtml) slot.innerHTML = showcaseHtml = html; // identique : ne pas recréer les images
    document.getElementById('progress-stage').style.cssText = toneStyle(center?.type);
}

function openShowcaseCard(id) {
    const card = showcaseCards.find(candidate => candidate.id === id);
    if (!card) return;
    resetShelfMode('progression-cards-grid'); // l'étagère montre l'extension
    openShelfItem(card.row
        ? { key: id, rowId: card.row.id }
        : { key: id, missing: { id, name: card.name, localId: card.localId, image: card.image } }, true);
}

// ===== VITRINE =====

// L'extension mise en avant : l'objectif de l'Accueil, sinon la plus avancée, sinon une extension terminée
function getFeaturedSet() {
    const pinned = getPinnedGoal();
    const goalSet = pinned?.kind === 'set' ? findProgressSet(pinned.target) : null;
    if (goalSet) return goalSet;
    const best = dashboardFindBestObjectiveAuto();
    if (best) return findProgressSet(best.setId);
    const started = allCollectionCards.find(card => card.tcgdex_id && findProgressSet(getSetIdFromTcgdexId(card.tcgdex_id)));
    return started ? findProgressSet(getSetIdFromTcgdexId(started.tcgdex_id)) : null;
}

function setProgressCount(owned, total) {
    const pct = goalPercent(owned, total);
    document.getElementById('progress-count').textContent = `${owned} / ${total}`;
    document.getElementById('progress-reminder-count').textContent = `${owned} / ${total}`;
    document.getElementById('progression-set-progress-text').textContent = `cartes, ${pct} %`;
    document.getElementById('progress-line').style.width = `${pct}%`;
}

function drawProgressStage(set, logoUrl = resolveCachedLogoUrl(set.id, set.logo)) {
    const stage = document.getElementById('progress-stage');
    const logo = document.getElementById('progression-set-logo');
    const reminderLogo = document.getElementById('progress-reminder-logo');
    stage.hidden = false;
    stage.classList.add('is-ready');
    stage.classList.toggle('has-logo', !!logoUrl);
    document.getElementById('progression-set-title').textContent = set.name;
    document.getElementById('progress-reminder-name').textContent = set.name;
    [logo, reminderLogo].forEach(img => {
        img.hidden = !logoUrl;
        if (logoUrl && img.getAttribute('src') !== logoUrl) img.src = logoUrl;
    });
    logo.onerror = () => { logo.hidden = reminderLogo.hidden = true; stage.classList.remove('has-logo'); };
    watchProgressStage();
    setProgressCount(getSetOwnedCount(set.id), getSetTotalCount(set.id));
    drawShowcase(set.id);
}

// Rappel du set dans le bandeau des filtres, dès que la vitrine est sortie de l'écran
let stageObserver = null;
function watchProgressStage() {
    if (stageObserver || !('IntersectionObserver' in window)) return;
    stageObserver = new IntersectionObserver(([entry]) => {
        document.getElementById('progress-tools').classList.toggle('is-stuck', !entry.isIntersecting);
    }, { rootMargin: '-70px 0px 0px' });
    stageObserver.observe(document.getElementById('progress-stage'));
}

function goalNoteText(set) {
    const pinned = getPinnedGoal();
    if (pinned?.kind !== 'set' || pinned.target !== set.id) return getSetOwnedCount(set.id) < setTotal(set) ? 'Ton set le plus avancé' : 'Set terminé';
    if (!pinned.deadline) return 'Ton objectif';
    const date = new Date(`${pinned.deadline}T00:00:00`);
    const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
    return `Ton objectif pour le ${date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year })}`;
}

let featuredSetId = null;

function drawFeaturedSet() {
    const set = getFeaturedSet();
    featuredSetId = set?.id || null;
    document.getElementById('progress-stage').hidden = !set;
    if (!set) return;
    drawProgressStage(set);
    const missing = Math.max(0, setTotal(set) - getSetOwnedCount(set.id));
    const button = document.getElementById('progress-missing-btn');
    button.hidden = missing === 0;
    button.textContent = missing === 1 ? 'Voir la manquante' : `Voir les ${missing} manquantes`;
    document.getElementById('progress-goal-note').textContent = goalNoteText(set);
    if (window.matchMedia('(max-width: 768px)').matches) return; // pas de vitrine ici sur téléphone (progress-page.css)
    loadShowcase(set).then(changed => {
        if (changed && featuredSetId === set.id && !currentProgressionSetId) drawShowcase(set.id);
    });
}

function openFeaturedSet(filter = 'all') {
    const set = findProgressSet(featuredSetId);
    if (!set) return;
    openSetProgression(set.id, set.name, resolveCachedLogoUrl(set.id, set.logo), { filter });
    if (filter !== 'all') document.getElementById('progress-tools').scrollIntoView();
}

// ===== LISTE DES EXTENSIONS =====

const emptyProgressHtml = `
    <div class="app-empty-state">
        <svg class="app-empty-icon" viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="42" fill="none" stroke="currentColor" stroke-width="3"/>
            <line x1="10" y1="50" x2="90" y2="50" stroke="currentColor" stroke-width="3"/>
            <circle cx="50" cy="50" r="13" fill="none" stroke="currentColor" stroke-width="3"/>
            <circle cx="50" cy="50" r="4" fill="currentColor"/>
        </svg>
        <div class="app-empty-title">Aucun set commencé</div>
        <p class="app-empty-text">Ajoute ta première carte pour commencer à suivre ta progression.</p>
        <button class="filter-toggle-btn app-empty-cta" onclick="navigateToTab('tab-add')"><i class="ti ti-search" aria-hidden="true"></i> Chercher une carte</button>
    </div>`;

function progressCellHtml(set, rows) {
    const total = setTotal(set);
    const owned = new Set(rows.map(row => row.tcgdex_id)).size;
    const pct = goalPercent(owned, total);
    const best = rows.reduce((top, row) => (row.type && (!top || getCardValue(row) > getCardValue(top)) ? row : top), null);
    const logoUrl = resolveCachedLogoUrl(set.id, set.logo);
    const logo = logoUrl
        ? `<img src="${escapeHtml(logoUrl)}" class="progression-set-logo" alt="" loading="lazy" onerror="handleTcgdexImgError(this, (img) => img.remove())">`
        : `<span class="progress-cell-upload" onclick="event.preventDefault(); event.stopPropagation(); document.getElementById('proglogo-${escapeHtml(set.id)}').click()" title="Ajouter un logo"><i class="ti ti-tag" aria-hidden="true"></i></span>`;
    const input = logoUrl ? '' : `<input type="file" id="proglogo-${escapeHtml(set.id)}" data-set="${escapeHtml(set.id)}" accept="image/*" hidden onchange="handleProgressionSeriesLogoUpload(event, this.dataset.set)">`;
    return `
        <div class="progress-slot">
            <a class="progress-cell${pct === 100 ? ' is-complete' : ''}" href="#/progression" data-set="${escapeHtml(set.id)}" onclick="openGoalSet(event)" style="--done: ${pct / 100}; ${toneStyle(best?.type)}">
                ${logo}
                <strong>${escapeHtml(set.name || '')}</strong>
                <span class="progress-cell-count"><span>${owned} / ${total}</span><b>${pct} %</b></span>
                <span class="progress-line"><span style="width: ${pct}%"></span></span>
            </a>${input}
        </div>`;
}

// Sets non commencés d'une série, les plus récents d'abord. Pocket n'existe pas en vraies cartes
const DIGITAL_SERIES = 'tcgp';
const openNewSets = new Set(); // séries dépliées, gardées quand la liste est redessinée

function newSetsOf(series) {
    if (series.id === DIGITAL_SERIES) return [];
    const owned = new Set(allCollectionCards.filter(card => card.tcgdex_id).map(card => getSetIdFromTcgdexId(card.tcgdex_id)));
    return (series.sets || []).filter(set => !owned.has(set.id) && setTotal(set) > 0).reverse();
}

const setCountText = count => `${count} set${count > 1 ? 's' : ''}`;

function newSetCellHtml(set) {
    const logoUrl = resolveCachedLogoUrl(set.id, set.logo, { host: false }); // logo copié chez nous seulement à l'ouverture du set
    const total = setTotal(set);
    return `
        <a class="progress-cell is-new${logoUrl ? '' : ' no-logo'}" href="#/progression" data-set="${escapeHtml(set.id)}" onclick="openGoalSet(event)">
            ${logoUrl ? `<img src="${escapeHtml(logoUrl)}" class="progression-set-logo" alt="" loading="lazy" onerror="this.parentElement.classList.add('no-logo'); this.remove()">` : ''}
            <strong>${escapeHtml(set.name || '')}</strong>
            <span>${total} carte${total > 1 ? 's' : ''}</span>
        </a>`;
}

const newSetsHtml = (series, label) => `
    <details class="progress-new" data-series="${escapeHtml(series.id)}">
        <summary>${label}<i class="ti ti-chevron-down" aria-hidden="true"></i></summary>
        <div class="progress-cells"></div>
    </details>`;

// Les tuiles ne sont créées qu'au dépliage : il y a près de 200 sets
function toggleNewSets(details) {
    const { series: id } = details.dataset;
    if (!details.open) return openNewSets.delete(id);
    openNewSets.add(id);
    const cells = details.querySelector('.progress-cells');
    const series = allTcgdexSeries.find(candidate => candidate.id === id);
    if (series && !cells.children.length) cells.innerHTML = newSetsOf(series).map(newSetCellHtml).join('');
}

// Tes cartes les plus chères en éventail, la première au-dessus : sur téléphone, la page n'a pas de vitrine
const HEAD_CARDS = 4;

function headCards() {
    const seen = new Set();
    return allCollectionCards
        .filter(card => card.image && card.tcgdex_id)
        .sort((a, b) => getCardValue(b) - getCardValue(a))
        .filter(card => !seen.has(card.tcgdex_id) && seen.add(card.tcgdex_id))
        .slice(0, HEAD_CARDS);
}

function progressHeadHtml(status, cardCount) {
    const cards = headCards();
    const fan = cards.reverse().map((card, i) =>
        `<img src="${escapeHtml(card.image)}" alt="" loading="lazy" style="--turn: ${i - (cards.length - 1) / 2}" onerror="this.remove()">`).join('');
    return `
        <div class="progress-title progress-head" style="${toneStyle(cards.at(-1)?.type)}">
            <h2>Mes sets</h2>
            <span>${status}</span>
            <span class="progress-head-cards">${cardCount} carte${cardCount > 1 ? 's' : ''}</span>
            <div class="progress-fan" aria-hidden="true">${fan}</div>
        </div>`;
}

let progressListHtml = '';

// Rendu sans appel réseau : après le chargement, et à chaque changement de la collection
function renderProgressionSeriesList() {
    const container = document.getElementById('progression-series-list');
    if (!container) return;
    if (!currentProgressionSetId) drawFeaturedSet();
    renderGoalSection();

    const rowsBySet = new Map();
    allCollectionCards.forEach(card => {
        if (!card.tcgdex_id) return;
        const setId = getSetIdFromTcgdexId(card.tcgdex_id);
        if (!rowsBySet.has(setId)) rowsBySet.set(setId, []);
        rowsBySet.get(setId).push(card);
    });
    const started = allTcgdexSeries
        .map(series => ({ series, sets: (series.sets || []).filter(set => rowsBySet.has(set.id)) }))
        .filter(entry => entry.sets.length > 0);

    let html = emptyProgressHtml;
    if (started.length > 0) {
        const { inProgress, completed } = computeProgressionKpiData();
        const cardCount = started.reduce((sum, { sets }) => sum + sets.reduce((n, set) => n + new Set(rowsBySet.get(set.id).map(row => row.tcgdex_id)).size, 0), 0);
        html = `
            ${progressHeadHtml(`${inProgress} en cours${completed > 0 ? `, ${completed} terminé${completed > 1 ? 's' : ''}` : ''}`, cardCount)}
            ${started.map(({ series, sets }) => {
                const fresh = newSetsOf(series).length;
                const owned = sets.reduce((sum, set) => sum + new Set(rowsBySet.get(set.id).map(row => row.tcgdex_id)).size, 0);
                return `
                    <section class="progress-era">
                        <header><h3>${escapeHtml(series.name || '')}</h3><span>${sets.length} set${sets.length > 1 ? 's' : ''}, ${owned} carte${owned > 1 ? 's' : ''}</span></header>
                        <div class="progress-cells">${sets.map(set => progressCellHtml(set, rowsBySet.get(set.id))).join('')}</div>
                        ${fresh > 0 ? newSetsHtml(series, `${setCountText(fresh)} à commencer`) : ''}
                    </section>`;
            }).join('')}`;
    }
    const others = allTcgdexSeries
        .filter(series => !started.some(entry => entry.series === series))
        .map(series => ({ series, count: newSetsOf(series).length }))
        .filter(entry => entry.count > 0);
    const othersHtml = others.length === 0 ? '' : `
        <section class="progress-era">
            <header><h3>${started.length > 0 ? 'Autres séries' : 'Toutes les séries'}</h3><span>Pas encore commencées</span></header>
            ${others.map(({ series, count }) => newSetsHtml(series, `${escapeHtml(series.name || '')}<span>${setCountText(count)}</span>`)).join('')}
        </section>`;

    if (html + othersHtml === progressListHtml && container.querySelector('.progress-cells, .app-empty-state')) return;
    progressListHtml = html + othersHtml;
    container.innerHTML = html;
    document.getElementById('progression-other-series').innerHTML = othersHtml;
    document.querySelectorAll('.progress-new').forEach(details => {
        if (!openNewSets.has(details.dataset.series)) return;
        details.open = true;
        toggleNewSets(details);
    });
}

// Carte ajoutée ou retirée depuis la liste (tracker.js)
function refreshProgressHome() {
    if (currentProgressionSetId || allTcgdexSeries.length === 0) return;
    if (document.getElementById('tab-progression')?.classList.contains('active')) renderProgressionSeriesList();
}

document.addEventListener('click', event => {
    const card = event.target.closest?.('[data-showcase]');
    if (card) openShowcaseCard(card.dataset.showcase);
});

// « toggle » ne remonte pas dans la page : écouté en phase de capture
document.addEventListener('toggle', event => {
    if (event.target.matches?.('.progress-new')) toggleNewSets(event.target);
}, true);

window.saveShowcase = saveShowcase;
window.isSecretCard = isSecretCard;
window.drawShowcase = drawShowcase;
window.drawProgressStage = drawProgressStage;
window.setProgressCount = setProgressCount;
window.openFeaturedSet = openFeaturedSet;
window.renderProgressionSeriesList = renderProgressionSeriesList;
window.refreshProgressHome = refreshProgressHome;

export { pickShowcase, isSecretCard, saveShowcase, renderProgressionSeriesList };
