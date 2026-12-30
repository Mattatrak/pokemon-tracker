// Page Statistiques : trois onglets, Collection, Valeur et Mois par mois - Pokémon Tracker
// Dépend de: supabaseClient/allCollectionCards/statsRenderVersion/markStatsDirty/navigateToTab (tracker.js),
// getCollectionTotals/getPriceMovements (stats.js), showCardDetail (card-detail.js), openSetProgression (progression.js),
// CONDITION_LABELS (card-sheet.js), Chart (chargé à la demande), utils.js. Styles : css/stats-page.css
// Etat possédé : statsView, valueHistoryRows, valueHistoryRange, valueHistoryChart, statsSelectedMonth, statsAllSeries

const STATS_SERIES_LIMIT = 8;

let statsView = 'collection';
const statsShownVersions = {}; // onglet -> version des données affichées (statsRenderVersion)
let valueHistoryRows = [];
let valueHistoryRange = 30;
let valueHistoryChart = null;
let statsSelectedMonth = null;
let statsAllSeries = false;

const cardQuantity = card => Number(card.quantity || 1);
const plural = (count, word) => `${word}${count > 1 ? 's' : ''}`;

// ===== Calculs =====

// Exemplaires par clé (série, illustrateur, état…), du plus grand au plus petit
function countCardsBy(cards, getKey, getAmount = cardQuantity) {
    const totals = new Map();
    cards.forEach(card => {
        const key = getKey(card);
        if (key) totals.set(key, (totals.get(key) || 0) + getAmount(card));
    });
    return [...totals.entries()].sort((a, b) => b[1] - a[1]);
}

const seriesKey = card => (card.series && card.series !== 'N/A' ? card.series : null);

// Une entrée par rareté, de la plus rare à la plus commune, avec sa plus belle carte (la plus chère qui a une image).
// Les libellés qui partagent une icône ("Rare Holo", "Holo Rare") comptent ensemble, sous le plus courant ; les
// promos puis les raretés inconnues ferment la marche.
function computeRarityShowcase(cards) {
    const groups = new Map();
    cards.forEach(card => {
        const known = card.rarity && card.rarity !== 'N/A' && normalizeForMatch(card.rarity) !== 'none';
        const key = known ? getRarityGroupKey(card.rarity) : '';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(card);
    });
    const rank = key => (key === 'promo.webp' ? -1 : key ? (RARITY_ORDER.includes(key) ? RARITY_ORDER.indexOf(key) : -2) : -3);
    return [...groups.entries()].sort(([a], [b]) => rank(b) - rank(a)).map(([key, group]) => ({
        label: key ? countCardsBy(group, card => card.rarity)[0][0] : 'Sans rareté',
        count: group.reduce((sum, card) => sum + cardQuantity(card), 0),
        card: [...group].sort((a, b) => Boolean(b.image) - Boolean(a.image) || getCardValue(b) - getCardValue(a))[0]
    }));
}

function computeStatsRecords(cards) {
    const best = (list, score) => list.reduce((top, card) => (!top || score(card) > score(top) ? card : top), null);
    const records = [];
    const add = (label, card, value) => { if (card) records.push({ label, card, value }); };

    const priciest = best(cards.filter(card => getCardValue(card) > 0), getCardValue);
    add('La plus chère', priciest, priciest && formatPrice(getCardValue(priciest)));

    const oldest = best(cards.filter(card => getMonthKey(card.created_at)), card => -new Date(card.created_at));
    add('La plus ancienne', oldest, oldest && new Date(oldest.created_at).toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' }));

    const paid = best(cards.filter(card => Number(card.purchase_price) > 0), card => Number(card.purchase_price));
    add('Achetée le plus cher', paid, paid && formatPrice(Number(paid.purchase_price)));

    // Une collection sans doublon n'a pas de carte « en plus d'exemplaires »
    const repeated = best(cards.filter(card => cardQuantity(card) > 1), cardQuantity);
    add('En plus d\'exemplaires', repeated, repeated && `${cardQuantity(repeated)} fois`);

    const [illustrator] = countCardsBy(cards, card => card.illustrator);
    if (illustrator) {
        const [name, count] = illustrator;
        const card = best(cards.filter(c => c.illustrator === name), c => (c.image ? 1e9 : 0) + getCardValue(c));
        records.push({ label: 'Illustrateur favori', card, value: `${count} ${plural(count, 'carte')}`, name });
    }
    return records;
}

// Cartes avec un prix payé et un prix actuel, de la plus forte hausse (en %) à la plus forte baisse
function computeRoiCandidates() {
    return allCollectionCards
        // Sans prix actuel connu, pas de variation : ce serait une fausse perte de 100 %
        .filter(c => Number(c.purchase_price) > 0 && getCardValue(c) > 0)
        .map(c => {
            const purchase = Number(c.purchase_price);
            const gainAmount = (getCardValue(c) - purchase) * cardQuantity(c);
            return { id: c.id, gainPercent: ((getCardValue(c) - purchase) / purchase) * 100, gainAmount };
        })
        .sort((a, b) => b.gainPercent - a.gainPercent);
}

function formatMonthLabel(monthKey) {
    const [year, month] = monthKey.split('-').map(Number);
    const label = new Date(year, month - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    return label.charAt(0).toUpperCase() + label.slice(1);
}

// "juil.", et "janv. 26" pour situer l'année
function formatShortMonthLabel(monthKey) {
    const [year, month] = monthKey.split('-').map(Number);
    const label = new Date(year, month - 1, 1).toLocaleDateString('fr-FR', { month: 'short' });
    return month === 1 ? `${label} ${String(year).slice(-2)}` : label;
}

// ===== Morceaux communs =====

const statsTitleHtml = (title, note = '') => `<div class="stats-title"><h2>${title}</h2>${note ? `<span>${note}</span>` : ''}</div>`;

const statsImageHtml = card => (card.image
    ? `<img src="${escapeHtml(card.image)}" alt="" loading="lazy" decoding="async">`
    : '<span class="stats-no-image" aria-hidden="true"><i class="ti ti-photo-off"></i></span>');

// Une ligne fine par entrée. icon null : pas de colonne d'icône. `series` : la ligne ouvre ce set dans Progression.
function statsBarsHtml(rows, format = String) {
    const max = Math.max(...rows.map(row => row.amount));
    return rows.map(({ label, amount, icon = '', series }) => {
        const inner = `${icon === null ? '' : `<span class="stats-line-icon">${icon}</span>`}
            <span class="stats-line-name">${escapeHtml(label)}<i style="--part:${max > 0 ? (amount / max) * 100 : 0}%"></i></span>
            <b>${format(amount)}</b>`;
        return series
            ? `<button type="button" class="stats-line stats-line-series" data-series="${escapeHtml(series)}">${inner}</button>`
            : `<div class="stats-line${icon === null ? ' no-icon' : ''}">${inner}</div>`;
    }).join('');
}

function statsSeriesRows(getAmount) {
    const logos = new Map();
    allCollectionCards.forEach(card => {
        if (card.series_logo && !logos.has(card.series)) logos.set(card.series, card.series_logo);
    });
    return countCardsBy(allCollectionCards, seriesKey, getAmount).map(([series, amount]) => ({
        label: series, amount, series,
        icon: logos.has(series) ? `<img src="${escapeHtml(logos.get(series))}" alt="" loading="lazy" onerror="this.remove()">` : ''
    }));
}

function statsMoversHtml(movers, emptyText) {
    const rows = movers.map(({ id, delta }) => ({ card: allCollectionCards.find(c => c.id === id), delta })).filter(row => row.card);
    if (rows.length === 0) return `<p class="stats-empty">${emptyText}</p>`;
    return rows.map(({ card, delta }) => `
        <button type="button" class="stats-row" data-card="${card.id}">
            ${statsImageHtml(card)}
            <span class="stats-row-text"><em>${escapeHtml(card.name)}</em>${escapeHtml(seriesKey(card) || `n° ${card.number}`)}</span>
            <b class="${delta > 0 ? 'positive' : 'negative'}">${describePriceChange(delta).text}</b>
        </button>`).join('');
}

// ===== Onglet Collection =====

function renderStatsCollection(panel) {
    const rarities = computeRarityShowcase(allCollectionCards);
    // Sept raretés tiennent sur une ligne ; au-delà de neuf, deux lignes équilibrées
    const columns = rarities.length > 9 ? Math.ceil(rarities.length / 2) : Math.max(rarities.length, 6);
    const series = statsSeriesRows();
    const shownSeries = statsAllSeries ? series : series.slice(0, STATS_SERIES_LIMIT);
    const types = computeTypeBreakdown(allCollectionCards).rows.map(({ label, count, other }) => ({
        label, amount: count, icon: other ? '' : getTypeIconHtml(label, 24)
    }));
    const conditions = countCardsBy(allCollectionCards, card => String(card.condition || 'NM').toUpperCase())
        .map(([code, amount]) => ({ label: CONDITION_LABELS[code.toLowerCase()] || code, amount, icon: null }));

    panel.innerHTML = `
        ${statsTitleHtml('Tes raretés', 'représentées par ta plus belle carte de chacune')}
        <div class="stats-rarities" style="--columns:${columns}">${rarities.map(({ label, count, card }) => `
            <button type="button" data-card="${card.id}">
                ${statsImageHtml(card)}
                <b>${count}</b>
                <span>${getRarityIconHtml(label, 18)}${escapeHtml(label)}</span>
            </button>`).join('')}
        </div>
        ${statsTitleHtml('Tes records')}
        <div class="stats-records">${computeStatsRecords(allCollectionCards).map(({ label, card, value, name }) => `
            <button type="button" data-card="${card.id}">
                ${statsImageHtml(card)}
                <span class="stats-record-text">${label}<b>${value}</b><em>${escapeHtml(name || card.name)}</em></span>
            </button>`).join('')}
        </div>
        <div class="stats-columns">
            <section>
                ${statsTitleHtml('Par série')}
                ${shownSeries.length ? statsBarsHtml(shownSeries) : '<p class="stats-empty">Aucune série renseignée.</p>'}
                ${series.length > shownSeries.length ? `<button type="button" class="stats-more" data-all-series>Voir les ${series.length} séries</button>` : ''}
            </section>
            <section>
                ${statsTitleHtml('Par type')}
                ${statsBarsHtml(types)}
                ${statsTitleHtml('Par état')}
                ${statsBarsHtml(conditions)}
            </section>
        </div>`;
}

// ===== Onglet Valeur =====

async function renderStatsValue(panel) {
    const { total, value, spent } = getCollectionTotals();
    const gains = computeRoiCandidates().map(({ id, gainAmount }) => ({ id, delta: gainAmount })).sort((a, b) => b.delta - a.delta);
    const range = (days, label) => `<button type="button" class="${days === valueHistoryRange ? 'active' : ''}" aria-pressed="${days === valueHistoryRange}" data-range="${days}" onclick="setValueHistoryRange(${days})">${label}</button>`;

    if (valueHistoryChart) { valueHistoryChart.destroy(); valueHistoryChart = null; }
    panel.innerHTML = `
        <div class="stats-value-top">
            <div><strong>${formatPrice(value)}</strong><p id="stats-value-change"></p></div>
            <div class="stats-ranges" role="group" aria-label="Période de la courbe">${range(7, '7 jours')}${range(30, '30 jours')}${range(0, 'Tout')}</div>
        </div>
        <div class="stats-curve"><canvas id="value-history-chart" role="img" aria-label="Évolution de la valeur de ta collection"></canvas></div>
        <div class="stats-figures">
            <div><b>${formatPrice(spent)}</b>dépensés</div>
            <div><b>${formatPrice(total > 0 ? value / total : 0)}</b>par carte en moyenne</div>
        </div>
        <div class="stats-movers">
            <section>${statsTitleHtml('Cette semaine')}<div id="stats-week"><p class="stats-empty">Chargement…</p></div></section>
            <section>${statsTitleHtml('Hausses', 'depuis l\'achat')}${statsMoversHtml(gains.filter(c => c.delta >= 0.005).slice(0, 3), 'Aucune hausse pour l\'instant.')}</section>
            <section>${statsTitleHtml('Baisses', 'depuis l\'achat')}${statsMoversHtml(gains.filter(c => c.delta <= -0.005).slice(-3).reverse(), 'Aucune baisse pour l\'instant.')}</section>
        </div>
        ${statsTitleHtml('Valeur par série')}
        ${statsBarsHtml(statsSeriesRows(card => getCardValue(card) * cardQuantity(card)).filter(row => row.amount > 0).slice(0, STATS_SERIES_LIMIT), formatPrice) || '<p class="stats-empty">Aucun prix connu.</p>'}`;

    await Promise.all([renderStatsWeek(), loadValueHistory().then(renderValueHistoryChart)]);
}

// Les trois cartes dont le prix a le plus bougé en 7 jours (même calcul que l'Accueil)
async function renderStatsWeek() {
    const movements = await getPriceMovements(7);
    const container = document.getElementById('stats-week');
    if (!container) return;
    container.innerHTML = statsMoversHtml((movements?.movers || []).slice(0, 3), movements
        ? 'Aucun prix n\'a bougé.'
        : 'Il faut au moins 7 jours d\'historique de prix.');
}

async function loadValueHistory() {
    // Les 500 relevés les plus récents, remis dans l'ordre chronologique
    const { data, error } = await supabaseClient.from('value_history').select('*').order('recorded_at', { ascending: false }).limit(500);
    if (error) console.error('Erreur lecture historique valeur:', error);
    valueHistoryRows = (!error && data) ? data.slice().reverse() : [];
}

function setValueHistoryRange(days) {
    valueHistoryRange = days;
    document.querySelectorAll('.stats-ranges button').forEach(button => {
        const active = Number(button.dataset.range) === days;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
    });
    return renderValueHistoryChart();
}

let valueHistoryDraw = 0;
async function renderValueHistoryChart() {
    const draw = ++valueHistoryDraw;
    const cutoff = valueHistoryRange > 0 ? Date.now() - valueHistoryRange * 24 * 60 * 60 * 1000 : 0;
    const rows = valueHistoryRows.filter(row => new Date(row.recorded_at).getTime() >= cutoff);
    const changeEl = document.getElementById('stats-value-change');
    if (!changeEl) return;

    if (valueHistoryChart) { valueHistoryChart.destroy(); valueHistoryChart = null; }
    const curve = document.querySelector('.stats-curve');
    curve.hidden = rows.length < 2;
    if (rows.length < 2) {
        changeEl.textContent = 'La courbe apparaîtra après quelques jours de relevés.';
        return;
    }

    const values = rows.map(row => Number(row.total_value));
    const { trend, text } = describePriceChange(values[values.length - 1] - values[0]);
    const period = valueHistoryRange > 0 ? `en ${valueHistoryRange} jours` : 'depuis le début';
    // La valeur totale bouge aussi avec les ajouts et les suppressions, pas seulement avec les prix
    changeEl.innerHTML = `<b class="${trend}">${text}</b> ${period}, ajouts compris`;

    await ensureChartLoaded();
    const canvas = document.getElementById('value-history-chart');
    if (!canvas || draw !== valueHistoryDraw) return; // un tracé plus récent est passé devant

    const styles = getComputedStyle(document.documentElement);
    const gold = styles.getPropertyValue('--gold').trim();
    const slate = styles.getPropertyValue('--slate').trim();
    const softRgb = styles.getPropertyValue('--accent-soft-rgb').trim();
    const labels = rows.map(row => new Date(row.recorded_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }));
    // Une date par jour au plus (plusieurs relevés le même jour), assez espacées pour ne pas se chevaucher
    const gap = Math.ceil(labels.length / (window.innerWidth <= 768 ? 4 : 7));
    const ticks = new Set();
    let lastTick = -Infinity;
    labels.forEach((label, i) => {
        if (label !== labels[i - 1] && i - lastTick >= gap) { ticks.add(i); lastTick = i; }
    });

    valueHistoryChart = new Chart(canvas, {
        type: 'line',
        data: {
            labels,
            datasets: [{
                data: values, borderColor: gold, borderWidth: 2, tension: 0.3, pointRadius: 0, pointHitRadius: 12, fill: 'start',
                backgroundColor: ({ chart: { ctx, chartArea } }) => {
                    if (!chartArea) return 'transparent';
                    const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                    gradient.addColorStop(0, `rgba(${softRgb}, 0.3)`);
                    gradient.addColorStop(1, `rgba(${softRgb}, 0)`);
                    return gradient;
                }
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            animation: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? false : { duration: 500 },
            plugins: { legend: { display: false }, tooltip: { displayColors: false, callbacks: { label: ctx => formatPrice(ctx.parsed.y) } } },
            scales: {
                y: { grace: '12%', border: { display: false }, grid: { color: 'rgba(255, 255, 255, 0.06)' }, ticks: { color: slate, maxTicksLimit: 4, callback: v => `${Math.round(v).toLocaleString('fr-FR')} €` } },
                x: { border: { display: false }, grid: { display: false }, ticks: { color: slate, autoSkip: false, maxRotation: 0, callback: (_, i) => (ticks.has(i) ? labels[i] : null) } }
            }
        }
    });
}

// ===== Onglet Mois par mois =====

function renderStatsMonths(panel) {
    const totals = computeMonthlyTotals(allCollectionCards);
    const known = [...totals.keys()];
    if (known.length === 0) {
        panel.innerHTML = '<p class="stats-empty">Tes cartes n\'ont pas de date d\'ajout.</p>';
        return;
    }
    const last = known[known.length - 1];
    const currentMonth = getMonthKey(new Date());
    const months = listMonthKeys(known[0], last > currentMonth ? last : currentMonth);
    if (!months.includes(statsSelectedMonth)) statsSelectedMonth = last;
    const max = Math.max(...known.map(month => totals.get(month).cards));

    panel.innerHTML = `
        <div class="stats-months" style="--count:${months.length}">${months.map(month => {
            const count = totals.get(month)?.cards || 0;
            return `<button type="button" data-month="${month}" aria-label="${formatMonthLabel(month)} : ${count} ${plural(count, 'carte')}">
                <b>${count || ''}</b><i style="--part:${count / max}"></i><span>${formatShortMonthLabel(month)}</span></button>`;
        }).join('')}</div>
        <div id="stats-month"></div>`;
    renderStatsMonth(totals);
    const strip = panel.querySelector('.stats-months');
    strip.scrollLeft = strip.scrollWidth; // les mois récents d'abord
}

function renderStatsMonth(totals = computeMonthlyTotals(allCollectionCards)) {
    document.querySelectorAll('.stats-months button').forEach(button => {
        const active = button.dataset.month === statsSelectedMonth;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
    });
    const { cards, spent, value } = totals.get(statsSelectedMonth) || { cards: 0, spent: 0, value: 0 };
    const best = allCollectionCards.filter(card => getMonthKey(card.created_at) === statsSelectedMonth)
        .sort((a, b) => getCardValue(b) - getCardValue(a)).slice(0, 8);
    document.getElementById('stats-month').innerHTML = `
        ${statsTitleHtml(formatMonthLabel(statsSelectedMonth))}
        ${cards === 0 ? '<p class="stats-empty">Aucune carte ajoutée ce mois-là.</p>' : `
        <div class="stats-figures">
            <div><b>${cards}</b>${plural(cards, 'carte')} ${plural(cards, 'ajoutée')}</div>
            <div><b>${formatPrice(spent)}</b>dépensés</div>
            <div><b>${formatPrice(value)}</b>de valeur aujourd'hui</div>
        </div>
        ${statsTitleHtml('Tes plus belles cartes du mois')}
        <div class="stats-month-cards">${best.map(card => `<button type="button" data-card="${card.id}" aria-label="${escapeHtml(card.name)}">${statsImageHtml(card)}</button>`).join('')}</div>`}`;
}

// ===== Page =====

function renderStatsFigures() {
    const { total } = getCollectionTotals();
    const different = new Set(allCollectionCards.map(card => card.tcgdex_id || `${card.series}|${card.number}|${card.name}`)).size;
    const series = countCardsBy(allCollectionCards, seriesKey).length;
    const illustrators = countCardsBy(allCollectionCards, card => card.illustrator).length;
    document.getElementById('stats-figures').innerHTML = `
        <div><strong>${total}</strong> <span>${plural(total, 'carte')}</span></div>
        <div><strong>${different}</strong> <span>${plural(different, 'différente')}</span></div>
        <div><strong>${series}</strong> <span>séries</span></div>
        <div class="collection-spent"><strong>${illustrators}</strong> <span>${plural(illustrators, 'illustrateur')}</span></div>`;
}

const STATS_VIEWS = { collection: renderStatsCollection, value: renderStatsValue, months: renderStatsMonths };

// Dessine l'onglet ouvert si la collection a changé depuis son dernier affichage ; les autres attendent leur ouverture
async function renderStatsCharts() {
    const view = statsView;
    const version = statsRenderVersion;
    if (statsShownVersions[view] === version) return;
    statsShownVersions[view] = version; // posé avant l'attente, pour ne pas dessiner deux fois en même temps

    try {
        renderStatsFigures();
        const panel = document.getElementById(`stats-view-${view}`);
        if (allCollectionCards.length === 0) {
            panel.innerHTML = '<p class="stats-empty">Tes statistiques apparaîtront dès ta première carte. <a href="#/add">Chercher une carte</a></p>';
        } else {
            await STATS_VIEWS[view](panel);
        }
    } catch (error) {
        console.error('Erreur lors du rendu des statistiques:', error);
        if (statsShownVersions[view] === version) delete statsShownVersions[view]; // une prochaine visite réessaiera
    }
}

function showStatsView(view) {
    statsView = view;
    document.querySelectorAll('[data-stats-view]').forEach(button => {
        const active = button.dataset.statsView === view;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
    });
    Object.keys(STATS_VIEWS).forEach(name => { document.getElementById(`stats-view-${name}`).hidden = name !== view; });
    return renderStatsCharts();
}

function openStatsSeries(series) {
    const card = allCollectionCards.find(c => c.series === series && c.tcgdex_id);
    const setId = card && getSetIdFromTcgdexId(card.tcgdex_id);
    if (!setId) return;
    navigateToTab('tab-progression');
    openSetProgression(setId, series, card.series_logo || '');
}

document.getElementById('tab-stats')?.addEventListener('click', event => {
    const target = event.target.closest('[data-card], [data-series], [data-month], [data-all-series]');
    if (!target) return;
    const { card, series, month } = target.dataset;
    if (card) showCardDetail(Number(card));
    else if (series) openStatsSeries(series);
    else if (month) { statsSelectedMonth = month; renderStatsMonth(); }
    else { statsAllSeries = true; renderStatsCollection(document.getElementById('stats-view-collection')); }
});

// La courbe est un canvas : ses couleurs ne suivent pas le thème toutes seules
window.addEventListener('themechange', () => { if (valueHistoryChart) renderValueHistoryChart(); });

window.renderStatsCharts = renderStatsCharts;
window.showStatsView = showStatsView;
window.setValueHistoryRange = setValueHistoryRange;

// Pour les tests (Vitest)
export { computeRoiCandidates, computeRarityShowcase, computeStatsRecords };
