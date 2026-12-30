// Listes de souhaits : données, prix et fenêtres de liste (la page est dans wish-page.js) - Pokémon Tracker
// Dépend de: supabaseClient/API_BASE/API_EN/performCardAdd/refreshCollection/recordValueSnapshot/allCollectionCards (tracker.js),
// showConfirmModal (ui.js), showMessage (utils.js), renderWishlistsUI (wish-page.js)
// Etat possédé : allWishlists, allWishlistItems, wishlistPriceMap, wishlistPriceSignalMap, wishlistEditResolve

// window.x plutôt que let (ticket V2 Vite, type="module") pour allWishlists/allWishlistItems/
// wishlistPriceMap : lus depuis import-export.js/wishlist-detail.js/stats-render.js/dashboard.js/
// public-profile.js aussi. Les autres restent 100% locales à ce fichier, gardées en let normal.
window.allWishlists = [];
window.allWishlistItems = [];
window.wishlistPriceMap = {};
// window.x (ticket V2 Vite) : lu depuis wishlist-detail.js aussi (fiche détail item, P2-4).
window.wishlistPriceSignalMap = {};
let wishlistEditResolve = null;

const WISHLIST_ICON_PRESET = ['🔥', '🌿', '⭐', '💧', '⚡', '🌙', '🎃', '🍀', '🎯', '💎'];
// Désaturées ~20-35% (audit webdesign 2026-09, quick win "Désaturation légère") par rapport à
// l'original : ces 8 pastilles étaient le point le plus saturé de l'app (s=79-100%) alors que le
// reste de la palette tourne autour de s=55-65% (--gold, --positive) - même teinte/luminosité
// conservées, juste ramenées dans le même registre visuel sobre que le reste du site.
const WISHLIST_COLOR_PRESET = [
    { key: 'gold', hex: '#D2A351' },
    { key: 'teal', hex: '#519591' },
    { key: 'purple', hex: '#C58AF2' },
    { key: 'red', hex: '#D26751' },
    { key: 'blue', hex: '#5F91E3' },
    { key: 'pink', hex: '#E07BA9' },
    { key: 'green', hex: '#70AE78' },
    { key: 'slate', hex: '#8A93A6' }
];

// Duree de fraicheur (ms) en dessous de laquelle renderTab (tracker.js) saute un rechargement
// automatique de l'onglet Souhaits - lue depuis tracker.js via window.WISHLIST_RELOAD_STALE_MS
// (export plus bas), jamais dupliquee en dur la-bas.
window.WISHLIST_RELOAD_STALE_MS = 15000;

// Horodatage du dernier chargement reussi, lu par renderTab (tracker.js) pour eviter un refetch+
// rebuild complet de la grille a chaque simple visite de l'onglet (cf WISHLIST_RELOAD_STALE_MS
// juste au-dessus, tracker.js#renderTab pour l'usage). Mis a jour ici, dans loadWishlists()
// elle-meme (jamais dans les call sites) : ainsi les rafraichissements explicites apres mutation
// (moveWishlistItem, renameWishlist, deleteWishlist(Item)...) restent toujours
// a jour, seul l'appel automatique de renderTab decide de sauter ou non un chargement.
window.wishlistLastLoadedAt = 0;

// Serialise les appels concurrents (audit senior 2026-09, "race sur loadWishlists") : pull-to-refresh,
// changement d'onglet et une mutation (deleteWishlistItem, moveWishlistItem...) peuvent tous appeler
// loadWishlists() à quelques ms d'intervalle. Sans verrou, deux Promise.all() en vol en même temps se
// résolvent dans un ordre non garanti par le réseau - le plus lent écrase l'état (potentiellement plus
// récent, si sa propre écriture vient tout juste d'être commit) posé par le plus rapide, perte
// silencieuse d'une mutation. Une simple queue de profondeur 1 (chaque appel attend que le précédent
// soit terminé avant de lancer son propre fetch) plutôt qu'un verrou "laisser tomber si déjà en cours"
// (cf quantityChangeInProgress, tracker.js) : plusieurs appelants font un `await loadWishlists()`
// juste après leur propre écriture et ont besoin d'un vrai rechargement frais, pas d'un résultat
// partagé potentiellement antérieur à leur propre mutation.
let wishlistLoadChain = Promise.resolve();

function loadWishlists() {
    const run = wishlistLoadChain.then(() => loadWishlistsSequenced());
    // Un échec dans un maillon ne doit jamais bloquer la chaîne pour les appels suivants - chaque
    // appelant gère déjà ses propres erreurs (aucun try/catch nécessaire ici).
    wishlistLoadChain = run.catch(() => {});
    return run;
}

async function loadWishlistsSequenced() {
    const [wishlistsRes, itemsRes] = await Promise.all([
        supabaseClient.from('wishlists').select('*').order('created_at', { ascending: true }),
        supabaseClient.from('wishlist').select('*').order('created_at', { ascending: false })
    ]);

    // En cas d'échec, on garde ce qui est déjà affiché : vider les listes ferait croire qu'elles ont disparu.
    const loadError = wishlistsRes.error || itemsRes.error;
    if (loadError) {
        console.error('Erreur chargement souhaits:', loadError);
        showMessage('Impossible de charger tes listes de souhaits, vérifie ta connexion', 'error');
        return;
    }

    allWishlists = wishlistsRes.data || [];
    allWishlistItems = itemsRes.data || [];

    await loadWishlistPrices();

    renderWishlistsUI();
    markDashboardDirty();
    window.refreshWishStars?.();
    window.wishlistLastLoadedAt = Date.now();
}

// Signal de prix Wishlist (Phase 2, ticket P2-4, cf audit du 2026-08-14) : position du prix actuel
// dans l'historique réellement disponible (méthode B — la seule robuste à l'espacement irrégulier des
// observations, card_price_history n'étant alimentée que par des déclencheurs ad hoc, jamais un cron).
// Seuils délibérément conservateurs, faute de volume réel documenté pour calibrer autrement : ≥3
// observations ET ≥5 jours d'étalement avant d'afficher quoi que ce soit — sous ce seuil, silence,
// jamais un badge "historique insuffisant" qui encombrerait chaque carte peu suivie. Aucune requête
// supplémentaire : réutilise `rows`, déjà l'historique complet (pas juste le dernier prix) que
// loadWishlistPrices() récupère et jetait jusqu'ici.
function buildWishlistPriceSignals(rows) {
    const grouped = {};
    rows.forEach(row => {
        if (!grouped[row.tcgdex_id]) grouped[row.tcgdex_id] = [];
        grouped[row.tcgdex_id].push(row);
    });

    const signals = {};
    Object.keys(grouped).forEach(id => {
        // rows est déjà trié recorded_at desc (requête de loadWishlistPrices) : obs[0] = prix courant.
        const obs = grouped[id];
        const prices = obs.map(o => Number(o.market_value) || 0).filter(p => p > 0);
        if (prices.length < 3) return;

        const dates = obs.map(o => new Date(o.recorded_at).getTime()).filter(t => !isNaN(t));
        if (dates.length === 0) return;
        const spreadDays = (Math.max(...dates) - Math.min(...dates)) / 86400000;
        if (spreadDays < 5) return;

        const currentPrice = prices[0];
        const minPrice = Math.min(...prices);
        const maxPrice = Math.max(...prices);
        if (maxPrice === minPrice) return; // aucune variation observée, rien à signaler

        const range = maxPrice - minPrice;
        const nearLow = currentPrice <= minPrice + range * 0.1;
        const nearHigh = currentPrice >= maxPrice - range * 0.1;
        if (!nearLow && !nearHigh) return; // ni bas ni haut : pas de signal plutôt qu'un signal flou

        const type = nearLow ? 'low' : 'high';
        const preciseWindow = spreadDays >= 25; // assez proche de 30j pour l'annoncer explicitement
        const wording = type === 'low'
            ? (preciseWindow ? 'Prix bas par rapport aux 30 derniers jours' : 'Proche de son plus bas observé récemment')
            : (preciseWindow ? 'Prix élevé par rapport aux 30 derniers jours' : 'Proche de son plus haut observé récemment');

        signals[id] = { type, wording, count: prices.length, spreadDays: Math.round(spreadDays) };
    });

    return signals;
}

// Dernier prix marché connu par carte, via card_price_history (table partagée entre comptes, cf.
// mémoire rls_migration_progress) — la wishlist ne stocke pas de prix, seulement tcgdex_id.
async function loadWishlistPrices() {
    const uniqueIds = [...new Set(allWishlistItems.filter(i => i.tcgdex_id).map(i => i.tcgdex_id))];
    if (uniqueIds.length === 0) {
        wishlistPriceMap = {};
        wishlistPriceSignalMap = {};
        return;
    }

    const { data, error } = await fetchPriceHistory(uniqueIds, {
        since: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString()
    });

    if (error || !data) {
        console.error('Erreur chargement prix wishlist:', error);
        return;
    }

    // Les anciens prix restent affichés jusque-là : la page et « Mon achat » peuvent être redessinés entre-temps
    const prices = {};
    const lastRecordedAt = {};
    data.forEach(row => {
        if (!(row.tcgdex_id in prices)) {
            prices[row.tcgdex_id] = Number(row.market_value) || 0;
            lastRecordedAt[row.tcgdex_id] = Date.parse(row.recorded_at);
        }
    });
    wishlistPriceMap = prices;

    // Une carte présente uniquement dans une wishlist n'est rafraîchie ni au login ni par le job
    // quotidien (tous deux limités à la collection) : sans point d'historique de moins de 24h, on
    // redemande son prix à TCGdex (qui les met à jour 1x/jour) et on l'enregistre dans le cache partagé.
    const staleBefore = Date.now() - 24 * 60 * 60 * 1000;
    const staleIds = uniqueIds.filter(id => !(lastRecordedAt[id] >= staleBefore));

    const fetchedRows = [];
    const batchSize = 5;
    for (let i = 0; i < staleIds.length; i += batchSize) {
        const batch = staleIds.slice(i, i + batchSize);
        await Promise.all(batch.map(async (id) => {
            try {
                let response = await fetchWithTimeout(`${API_BASE}/cards/${id}`);
                let data = await response.json();
                if (!data || data.status) {
                    const enResponse = await fetchWithTimeout(`${API_EN}/cards/${id}`);
                    data = await enResponse.json();
                }
                // Pas de prix exploitable : l'ancienne valeur reste affichée.
                const price = extractCardmarketPrice(data);
                if (price === null) return;
                wishlistPriceMap[id] = price;
                fetchedRows.push({ tcgdex_id: id, market_value: price });
            } catch (error) {
                console.error(`Erreur récupération prix wishlist pour ${id}:`, error);
            }
        }));
    }

    // Le signal attend les observations du plus récent au plus ancien : les prix frais passent devant.
    const recordedNow = new Date().toISOString();
    wishlistPriceSignalMap = buildWishlistPriceSignals([
        ...fetchedRows.map(row => ({ ...row, recorded_at: recordedNow })),
        ...data
    ]);

    if (fetchedRows.length > 0) {
        const { error: insertError } = await supabaseClient.from('card_price_history').insert(fetchedRows);
        if (insertError) console.error('Erreur enregistrement prix wishlist:', insertError);
    }
}

async function moveWishlistItem(itemId, targetWishlistId) {
    if (!targetWishlistId) return false;

    const { error } = await supabaseClient.from('wishlist').update({ wishlist_id: Number(targetWishlistId) }).eq('id', itemId);
    if (error) {
        showMessage('Erreur lors du déplacement', 'error');
        console.error(error);
        return false;
    }

    showMessage('Carte déplacée', 'success');
    await loadWishlists();
    return true;
}

async function renameWishlist(wishlistId) {
    const current = allWishlists.find(w => w.id === wishlistId);
    if (!current) return;

    const result = await showWishlistEditModal('Modifier la liste', {
        name: current.name,
        icon: current.icon || WISHLIST_ICON_PRESET[2],
        color: current.color || WISHLIST_COLOR_PRESET[0].hex
    });
    if (!result) return;

    const { error } = await supabaseClient.from('wishlists').update({ name: result.name, icon: result.icon, color: result.color }).eq('id', wishlistId);
    if (error) {
        showMessage('Erreur lors du renommage', 'error');
        console.error(error);
        return;
    }
    await loadWishlists();
}

async function deleteWishlist(wishlistId) {
    const current = allWishlists.find(w => w.id === wishlistId);
    if (!current) return;

    if (!await showConfirmModal(`Supprimer la liste "${escapeHtml(current.name)}" et toutes les cartes qu'elle contient ?`, 'Supprimer')) return;

    const { error } = await supabaseClient.from('wishlists').delete().eq('id', wishlistId);
    if (error) {
        showMessage('Erreur lors de la suppression de la liste', 'error');
        console.error(error);
        return;
    }

    markStatsDirty(); // supprime aussi toutes les cartes de la liste (cascade) : le compte Stats change
    await loadWishlists();
}

async function deleteWishlistItem(itemId) {
    if (!await showConfirmModal('Retirer cette carte de cette liste ?', 'Retirer')) return false;

    const { error } = await supabaseClient.from('wishlist').delete().eq('id', itemId);
    if (error) {
        showMessage('Erreur lors de la suppression', 'error');
        console.error(error);
        return false;
    }

    markStatsDirty();
    await loadWishlists();
    return true;
}

// ===== MODALE EDITION LISTE (nom + icone + couleur) =====

function showWishlistEditModal(title, defaults) {
    defaults = defaults || { name: '', icon: WISHLIST_ICON_PRESET[2], color: WISHLIST_COLOR_PRESET[0].hex };
    return new Promise((resolve) => {
        wishlistEditResolve = resolve;
        const content = document.getElementById('wishlist-edit-content');
        content.innerHTML = `
            <button class="modal-close" onclick="closeWishlistEditModal()">✕</button>
            <div class="modal-scroll">
                <div class="modal-title" style="margin-bottom: 1rem;">${title}</div>
                <input type="text" id="wishlist-edit-name" value="${escapeHtml(defaults.name).replace(/"/g, '&quot;')}" placeholder="Nom de la liste" style="width:100%;">
                <div class="wishlist-edit-picker-label">Icône</div>
                <div class="wishlist-edit-icon-grid" id="wishlist-edit-icon-grid">
                    ${WISHLIST_ICON_PRESET.map(ic => `<button type="button" class="wishlist-edit-icon-swatch ${ic === defaults.icon ? 'selected' : ''}" data-icon="${ic}" onclick="selectWishlistEditIcon('${ic}')">${ic}</button>`).join('')}
                </div>
                <div class="wishlist-edit-picker-label">Couleur</div>
                <div class="wishlist-edit-color-grid" id="wishlist-edit-color-grid">
                    ${WISHLIST_COLOR_PRESET.map(c => `<button type="button" class="wishlist-edit-color-swatch ${c.hex === defaults.color ? 'selected' : ''}" data-color="${c.hex}" style="background:${c.hex};" onclick="selectWishlistEditColor('${c.hex}')"></button>`).join('')}
                </div>
                <div class="modal-edit-actions" style="margin-top: 1.25rem;">
                    <button class="modal-save-btn" onclick="submitWishlistEditModal()">Valider</button>
                    <button class="modal-cancel-btn" onclick="closeWishlistEditModal()">Annuler</button>
                </div>
            </div>
        `;
        content.dataset.icon = defaults.icon;
        content.dataset.color = defaults.color;
        document.getElementById('wishlist-edit-overlay').classList.add('active');

        const input = document.getElementById('wishlist-edit-name');
        setTimeout(() => { input.focus(); input.select(); }, 50);
        input.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') submitWishlistEditModal();
        });
    });
}

function selectWishlistEditIcon(icon) {
    const content = document.getElementById('wishlist-edit-content');
    content.dataset.icon = icon;
    document.querySelectorAll('.wishlist-edit-icon-swatch').forEach(el => el.classList.toggle('selected', el.dataset.icon === icon));
}

function selectWishlistEditColor(color) {
    const content = document.getElementById('wishlist-edit-content');
    content.dataset.color = color;
    document.querySelectorAll('.wishlist-edit-color-swatch').forEach(el => el.classList.toggle('selected', el.dataset.color === color));
}

function submitWishlistEditModal() {
    const content = document.getElementById('wishlist-edit-content');
    const name = document.getElementById('wishlist-edit-name').value.trim();
    document.getElementById('wishlist-edit-overlay').classList.remove('active');
    if (wishlistEditResolve) {
        wishlistEditResolve(name ? { name, icon: content.dataset.icon, color: content.dataset.color } : null);
        wishlistEditResolve = null;
    }
}

function closeWishlistEditModal() {
    document.getElementById('wishlist-edit-overlay').classList.remove('active');
    if (wishlistEditResolve) {
        wishlistEditResolve(null);
        wishlistEditResolve = null;
    }
}

// ===== FENETRE DE CHOIX / CREATION DE LISTE (au moment d'ajouter une carte) =====

// { tcgdex_id, name, series, number, rarity, image, series_logo, cardmarket_id, type } : gabarit d'une carte de la
// collection, donné par la fiche, la fenêtre d'ajout ou un profil public.
let wishlistPickerCard = null;
let wishlistPickerMoveId = null; // souhait déjà enregistré, dont on change la liste

// Dernière liste choisie, reprise par l'étoile de la page Chercher
const LAST_WISHLIST_KEY = 'lastWishlistId';

function getQuickWishlist() {
    const last = localStorage.getItem(LAST_WISHLIST_KEY);
    return allWishlists.find(list => String(list.id) === last) || (allWishlists.length === 1 ? allWishlists[0] : null);
}

function openWishlistPicker(card, { moveId = null } = {}) {
    wishlistPickerCard = card;
    wishlistPickerMoveId = moveId;
    renderWishlistPicker();
    document.getElementById('wishlist-picker-overlay').classList.add('active');
}

function closeWishlistPicker() {
    document.getElementById('wishlist-picker-overlay').classList.remove('active');
}

function renderWishlistPicker() {
    const content = document.getElementById('wishlist-picker-content');
    const listsHtml = allWishlists.map(list => `
        <div class="wishlist-picker-item" onclick="addCardToSpecificWishlist(${list.id})">
            <span>${escapeHtml(list.name)}</span>
            <i class="ti ti-chevron-right" aria-hidden="true"></i>
        </div>
    `).join('');

    content.innerHTML = `
        <button class="modal-close" onclick="closeWishlistPicker()">✕</button>
        <div class="modal-scroll">
        <div class="modal-title" style="margin-bottom: 1rem;">${wishlistPickerMoveId ? 'Mettre dans quelle liste ?' : 'Ajouter à quelle liste ?'}</div>
        <div class="wishlist-picker-list">
            ${listsHtml || '<p class="empty-state" style="padding: 1rem;">Aucune liste pour l\'instant</p>'}
        </div>
        <div class="wishlist-picker-new">
            <input type="text" id="new-wishlist-name" placeholder="Nom d'une nouvelle liste">
            <button class="wishlist-picker-add-btn" onclick="createWishlistAndAddCard()"><i class="ti ti-plus" aria-hidden="true"></i> Ajouter</button>
        </div>
        </div>
    `;
}

// Verrou partagé par les 2 actions du picker (ajouter à une liste existante / créer une liste + ajouter) :
// aucun garde n'existait avant, un double-clic pouvait insérer deux fois la même carte ou créer deux
// listes identiques. Un seul flag suffit ici (pas un verrou Wishlist global) car ces deux actions ne
// peuvent de toute façon pas être menées en parallèle depuis la même modale picker.
let wishlistPickerBusy = false;

async function addCardToSpecificWishlist(wishlistId) {
    if (wishlistPickerBusy) return;
    wishlistPickerBusy = true;
    try {
        await addCardToSpecificWishlistInternal(wishlistId);
    } finally {
        wishlistPickerBusy = false;
    }
}

// Enregistre un souhait et renvoie sa ligne, ou null (l'erreur est déjà affichée).
// wishlistId vient toujours de allWishlists (mes listes à moi), la RLS empêche de toute façon d'écrire chez un autre.
async function insertWish(card, wishlistId) {
    // Image encore chez TCGdex : la nôtre si elle existe, sinon on l'héberge en tâche de fond sans bloquer l'ajout
    let image = card.image || '';
    const external = image.startsWith('https://assets.tcgdex.net/') ? image : '';
    const hosted = external && card.tcgdex_id ? await checkExistingImage(card.tcgdex_id) : null;
    if (hosted) image = hosted;

    const { data, error } = await supabaseClient.from('wishlist').insert([{
        wishlist_id: wishlistId,
        tcgdex_id: card.tcgdex_id || null,
        name: card.name || '?',
        series: card.series || 'N/A',
        number: card.number || '?',
        rarity: card.rarity || 'N/A',
        image,
        series_logo: card.series_logo || null,
        cardmarket_id: card.cardmarket_id || null,
        type: card.type && card.type !== 'N/A' ? card.type : null
    }]).select().single();

    if (error) {
        showMessage('Erreur lors de l\'ajout à la liste de souhaits', 'error');
        console.error(error);
        return null;
    }

    if (external && !hosted && card.tcgdex_id) {
        fetchAndUploadExternalImage(external, card.tcgdex_id)
            .then(url => supabaseClient.from('wishlist').update({ image: url }).eq('id', data.id))
            .then(({ error: updateError }) => { if (updateError) console.error('Erreur mise à jour image wishlist (arrière-plan):', updateError); })
            .catch(err => console.error('Echec hébergement image wishlist (arrière-plan):', err));
    }

    localStorage.setItem(LAST_WISHLIST_KEY, wishlistId);
    markStatsDirty();
    allWishlistItems = [data, ...allWishlistItems]; // connu tout de suite, le rechargement suit
    loadWishlists();
    return data;
}

// Retire des souhaits sans poser de question : la confirmation est l'affaire de l'appelant
async function removeWishRows(ids) {
    const { error } = await supabaseClient.from('wishlist').delete().in('id', ids);
    if (error) {
        showMessage('Erreur lors de la suppression', 'error');
        console.error(error);
        return false;
    }
    markStatsDirty();
    allWishlistItems = allWishlistItems.filter(item => !ids.includes(item.id));
    loadWishlists();
    return true;
}

async function addCardToSpecificWishlistInternal(wishlistId) {
    if (!wishlistPickerCard) return;
    if (wishlistPickerMoveId) {
        if (!await moveWishlistItem(wishlistPickerMoveId, wishlistId)) return;
        localStorage.setItem(LAST_WISHLIST_KEY, wishlistId);
        closeWishlistPicker();
        wishlistPickerCard = null;
        return;
    }
    if (!await insertWish(wishlistPickerCard, wishlistId)) return;
    showMessage('Ajoutée à ta liste de souhaits !', 'success');
    window.burstMessageIcon?.('★');
    closeWishlistPicker();
    wishlistPickerCard = null;
    refreshMissingCardWish();
    refreshWishStars();
}

async function createWishlistAndAddCard() {
    if (wishlistPickerBusy) return;
    wishlistPickerBusy = true;

    try {
        const input = document.getElementById('new-wishlist-name');
        const name = input.value.trim();
        if (!name) {
            showMessage('Donne un nom à ta nouvelle liste', 'error');
            return;
        }

        const { data, error } = await supabaseClient.from('wishlists').insert([{ name }]).select().single();
        if (error) {
            showMessage('Erreur lors de la création de la liste', 'error');
            console.error(error);
            return;
        }

        allWishlists.push(data);
        // Appel direct à la version interne (sans garde) : le verrou est déjà tenu par cet appelant,
        // addCardToSpecificWishlist() ferait un no-op puisque wishlistPickerBusy est déjà true.
        await addCardToSpecificWishlistInternal(data.id);
    } finally {
        wishlistPickerBusy = false;
    }
}

// Verrou dédié : flow indépendant du picker (bouton "Nouvelle liste" de la page Wishlist, pas de la
// modale Ajouter), pas de raison de partager wishlistPickerBusy.
let createWishlistOnlyBusy = false;

// Renvoie la liste créée, ou undefined
async function createWishlistOnly() {
    if (createWishlistOnlyBusy) return;
    createWishlistOnlyBusy = true;

    try {
        const result = await showWishlistEditModal('Nouvelle liste', { name: '', icon: WISHLIST_ICON_PRESET[2], color: WISHLIST_COLOR_PRESET[0].hex });
        if (!result) return;

        const { data, error } = await supabaseClient.from('wishlists').insert([{ name: result.name, icon: result.icon, color: result.color }]).select().single();
        if (error) {
            showMessage('Erreur lors de la création de la liste', 'error');
            console.error(error);
            return;
        }

        await loadWishlists();
        return data;
    } finally {
        createWishlistOnlyBusy = false;
    }
}

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.wishlistEditResolve = wishlistEditResolve;
window.WISHLIST_COLOR_PRESET = WISHLIST_COLOR_PRESET;
window.loadWishlists = loadWishlists;
window.moveWishlistItem = moveWishlistItem;
window.renameWishlist = renameWishlist;
window.deleteWishlist = deleteWishlist;
window.deleteWishlistItem = deleteWishlistItem;
window.selectWishlistEditIcon = selectWishlistEditIcon;
window.selectWishlistEditColor = selectWishlistEditColor;
window.submitWishlistEditModal = submitWishlistEditModal;
window.closeWishlistEditModal = closeWishlistEditModal;
window.openWishlistPicker = openWishlistPicker;
window.getQuickWishlist = getQuickWishlist;
window.insertWish = insertWish;
window.removeWishRows = removeWishRows;
window.closeWishlistPicker = closeWishlistPicker;
window.addCardToSpecificWishlist = addCardToSpecificWishlist;
window.createWishlistAndAddCard = createWishlistAndAddCard;
window.createWishlistOnly = createWishlistOnly;

// Pour les tests (Vitest)
export { buildWishlistPriceSignals };
