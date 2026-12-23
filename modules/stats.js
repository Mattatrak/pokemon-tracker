// Widget "valeur totale" (hero card, affiché sur tous les onglets) - Pokémon Tracker
// Dépend de: supabaseClient (tracker.js), allCollectionCards (tracker.js), renderStatsCharts (stats-render.js), Chart
// Etat possédé : heroSparklineChart

function updateStats() {
    const total = allCollectionCards.reduce((sum, card) => sum + Number(card.quantity || 1), 0);
    const value = allCollectionCards.reduce((sum, card) => sum + (getCardValue(card) * Number(card.quantity || 1)), 0);
    const spent = allCollectionCards.reduce((sum, card) => sum + (Number(card.purchase_price || 0) * Number(card.quantity || 1)), 0);

    document.getElementById('total-cards').textContent = total;
    document.getElementById('total-spent').textContent = formatPrice(spent);
    document.getElementById('hero-total-value').textContent = formatPrice(value);

    return { total, value, spent };
}

async function recordValueSnapshot() {
    // Audit 2026-12 : sans collection chargee avec succes, un total de 0 (ou partiel) serait enregistre dans
    // value_history et fausserait les courbes.
    if (!window.collectionLoaded) return;
    const { total, value, spent } = updateStats();
    const { error } = await supabaseClient.from('value_history').insert([{
        total_value: value,
        total_cards: total,
        total_spent: spent
    }]);
    if (error) console.error('Erreur enregistrement historique valeur:', error);

    // On ne recalcule les graphiques (coûteux : plusieurs requêtes + Chart.js) que si l'onglet est
    // réellement affiché. renderHeroValueCard() rejoint ce garde-fou (perf, audit bundle 2026-09-01) :
    // ses cibles (hero-total-value/hero-sparkline/hero-fluctuation) vivent exclusivement dans le hero
    // Statistiques, la calculer/dessiner sur un onglet invisible (ex: apres l'ajout d'une carte depuis
    // le Dashboard) ne servait a rien d'autre qu'a charger Chart.js pour de bon.
    if (document.getElementById('tab-stats').classList.contains('active')) {
        renderStatsCharts();
        renderHeroValueCard();
    }
}

const heroSparklineCharts = {};

// Variations de prix de la collection sur les `days` derniers jours (cf. summarizePriceMovements, utils.js) : null si
// aucune carte n'a de prix assez ancien ou si la lecture échoue. Toutes les pages passent par ici ; la lecture est
// partagée entre les blocs d'une même page tant que la collection et les prix ne changent pas.
const priceMovementsCache = new Map();
const PRICE_MOVEMENTS_TTL_MS = 5 * 60 * 1000;

function resetPriceMovements() {
    priceMovementsCache.clear();
}

function getPriceMovements(days) {
    const cards = allCollectionCards;
    const key = cards.map(c => `${c.id}:${c.quantity}:${c.finish || ''}`).join('|');
    const cached = priceMovementsCache.get(days);
    if (cached && cached.key === key && Date.now() - cached.at < PRICE_MOVEMENTS_TTL_MS) return cached.promise;

    const entry = { key, at: Date.now(), promise: null };
    entry.promise = loadPriceMovements(cards, days).then(result => {
        if (!result && priceMovementsCache.get(days) === entry) priceMovementsCache.delete(days);
        return result;
    });
    priceMovementsCache.set(days, entry);
    return entry.promise;
}

async function loadPriceMovements(cards, days) {
    const ids = [...new Set(cards.filter(c => c.tcgdex_id && (!c.finish || c.finish === 'normal')).map(c => c.tcgdex_id))];
    if (ids.length === 0) return null;

    const dayMs = 24 * 60 * 60 * 1000;
    // Marge avant la période, pour y trouver le prix de référence même après des jours sans rafraîchissement
    const since = new Date(Date.now() - (days + Math.max(days, 2)) * dayMs).toISOString();
    const { data, error } = await fetchPriceHistory(ids, { since });
    if (error || !data) {
        console.error('Erreur lecture des variations de prix:', error);
        return null;
    }
    return summarizePriceMovements(cards, data, days * dayMs);
}

async function renderHeroValueCard() {
    const { value } = updateStats();

    const { data: recentDesc, error } = await supabaseClient
        .from('value_history')
        .select('*')
        .order('recorded_at', { ascending: false })
        .limit(200);

    const fluctEl = document.getElementById('hero-fluctuation');

    if (error || !recentDesc || recentDesc.length === 0) {
        if (fluctEl) fluctEl.textContent = '';
        return;
    }

    const data = recentDesc.slice().reverse(); // remis en ordre chronologique (ascendant)

    // Mini-graphique en fond (sparkline) — dupliqué sur chaque page qui affiche la carte valeur.
    // Note perf (audit 2026-09-01) : ces canvas vivent dans le hero de l'onglet Statistiques, et
    // renderHeroValueCard() est appelee sans condition des le login (auth.js) - Chart.js se charge
    // donc quasi systematiquement a la connexion, quel que soit l'onglet actif. Comportement de
    // dessin inchange ici (pas touche, deja ainsi avant le chargement a la demande) : seul le
    // chargement du SCRIPT Chart.js devient asynchrone/non bloquant au lieu d'un <script> bloquant.
    const sparklineCanvasIds = ['hero-sparkline', 'collection-hero-sparkline'].filter(id => document.getElementById(id));
    if (sparklineCanvasIds.length > 0) await ensureChartLoaded();

    sparklineCanvasIds.forEach(canvasId => {
        const canvas = document.getElementById(canvasId);

        const values = data.map(d => Number(d.total_value));
        const trendUp = values[values.length - 1] >= values[0];

        if (heroSparklineCharts[canvasId]) heroSparklineCharts[canvasId].destroy();
        heroSparklineCharts[canvasId] = new Chart(canvas, {
            type: 'line',
            data: {
                labels: values.map((_, i) => i),
                datasets: [{
                    data: values,
                    borderColor: trendUp ? '#7ED9A7' : '#ff6b6b',
                    backgroundColor: trendUp ? 'rgba(74, 222, 128, 0.15)' : 'rgba(255, 107, 107, 0.12)',
                    borderWidth: 2,
                    fill: true,
                    tension: 0.3,
                    pointRadius: 0
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: false,
                plugins: { legend: { display: false }, tooltip: { enabled: false } },
                scales: {
                    x: { display: false },
                    y: { display: false }
                }
            }
        });
    });

    // Variation sur les dernières 24h (prix marché uniquement)
    const fluctuation = await getPriceMovements(1);
    if (fluctEl) {
        if (!fluctuation) {
            fluctEl.textContent = '';
            fluctEl.className = 'hero-fluctuation';
        } else {
            const sign = fluctuation.delta > 0 ? '+' : '';
            fluctEl.textContent = `${sign}${formatPrice(fluctuation.delta)} (24h)`;
            fluctEl.className = 'hero-fluctuation ' + (fluctuation.delta > 0 ? 'positive' : fluctuation.delta < 0 ? 'negative' : 'neutral');
        }
    }
}

// ===== TOP 10 VARIATIONS (24H) =====

async function showTopMoversModal() {
    const content = document.getElementById('top-movers-content');
    const render = (bodyHtml) => {
        content.innerHTML = `
            <button class="modal-close" onclick="closeTopMoversModal()">✕</button>
            <div class="modal-scroll">
                <div class="modal-title" style="margin-bottom: 1rem;">Plus grosses variations (24h)</div>
                ${bodyHtml}
            </div>
        `;
    };
    const message = (text) => `<p style="text-align: center; color: var(--slate); padding: 1rem;">${text}</p>`;

    render(message('Chargement...'));
    document.getElementById('top-movers-overlay').classList.add('active');

    const movements = await getPriceMovements(1);
    if (!movements) return render(message('Pas assez d\'historique de prix pour comparer sur 24h.'));
    if (movements.movers.length === 0) return render(message('Aucun prix n\'a bougé en 24h.'));

    render(movements.movers.slice(0, 10).map(m => `
        <div class="mover-row">
            <span class="mover-name">${escapeHtml(m.name)} <span class="mover-number">#${escapeHtml(m.number)}</span></span>
            <span class="mover-delta ${m.delta > 0 ? 'positive' : 'negative'}"><span style="color: var(--slate);">${formatPrice(m.value)}</span> (${m.delta > 0 ? '+' : ''}${formatPrice(m.delta)})</span>
        </div>
    `).join(''));
}

function closeTopMoversModal() {
    document.getElementById('top-movers-overlay').classList.remove('active');
}

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.updateStats = updateStats;
window.recordValueSnapshot = recordValueSnapshot;
window.heroSparklineCharts = heroSparklineCharts;
window.getPriceMovements = getPriceMovements;
window.resetPriceMovements = resetPriceMovements;
window.renderHeroValueCard = renderHeroValueCard;
window.showTopMoversModal = showTopMoversModal;
window.closeTopMoversModal = closeTopMoversModal;
