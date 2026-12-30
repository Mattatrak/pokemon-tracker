// Totaux de la collection, historique de valeur et variations de prix - Pokémon Tracker
// Dépend de: supabaseClient/allCollectionCards (tracker.js), renderStatsCharts (stats-render.js)

function getCollectionTotals() {
    const total = allCollectionCards.reduce((sum, card) => sum + Number(card.quantity || 1), 0);
    const value = allCollectionCards.reduce((sum, card) => sum + (getCardValue(card) * Number(card.quantity || 1)), 0);
    const spent = allCollectionCards.reduce((sum, card) => sum + (Number(card.purchase_price || 0) * Number(card.quantity || 1)), 0);

    return { total, value, spent };
}

async function recordValueSnapshot() {
    // Audit 2026-12 : sans collection chargee avec succes, un total de 0 (ou partiel) serait enregistre dans
    // value_history et fausserait les courbes.
    if (!window.collectionLoaded) return;
    const { total, value, spent } = getCollectionTotals();
    const { error } = await supabaseClient.from('value_history').insert([{
        total_value: value,
        total_cards: total,
        total_spent: spent
    }]);
    if (error) console.error('Erreur enregistrement historique valeur:', error);

    // Redessinée seulement si elle est affichée ; sinon elle le sera à la prochaine visite
    if (document.getElementById('tab-stats').classList.contains('active')) {
        markStatsDirty();
        renderStatsCharts();
    }
}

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
window.getCollectionTotals = getCollectionTotals;
window.recordValueSnapshot = recordValueSnapshot;
window.getPriceMovements = getPriceMovements;
window.resetPriceMovements = resetPriceMovements;
window.showTopMoversModal = showTopMoversModal;
window.closeTopMoversModal = closeTopMoversModal;
