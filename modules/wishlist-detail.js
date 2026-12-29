// Fiche d'un souhait : même fenêtre et même étagère que la fiche d'une carte (card-sheet.js) - Pokémon Tracker
// Dépend de : allWishlistItems/allWishlists/wishlistPriceMap/wishlistPriceSignalMap/moveWishlistItem/deleteWishlistItem/
// renderWishlistsUI (wishlist.js), allCollectionCards (tracker.js), card-sheet.js, fetchSetCardDetail/loadAddCardModal
// (progression.js), renderCardDetail/closeCardDetail (card-detail.js), utils.js, storage.js

const wishDetailCache = new Map(); // id TCGdex -> { type, illustrator }, que la liste de souhaits n'a pas toujours
let wishBusy = false;              // déplacement ou retrait en cours
let wishUploadingId = null;        // souhait dont l'image est en cours d'envoi

function openWishlistItemDetail(itemId, event) {
    if (!allWishlistItems.some(item => item.id === itemId)) {
        showMessage('Cette carte n\'est plus dans tes souhaits', 'error');
        return;
    }
    resetShelfMode('wishlist');
    runCardDetailMorphTransition(event, () => showWishSheet(itemId));
}

function showWishSheet(itemId, { enter = false } = {}) {
    const item = allWishlistItems.find(i => i.id === itemId);
    if (!item) {
        closeCardDetail();
        return;
    }
    drawCardSheet(setCardSheetMode(), buildWishSheetHtml(item, { enter }), {
        wishId: item.id,
        tcgdexId: item.tcgdex_id,
        setName: item.series,
        type: knownWishType(item),
        hasChart: !!item.tcgdex_id
    });
    completeWish(item);
}

// ===== TYPE ET ILLUSTRATEUR =====

const ownedCardOf = item => item.tcgdex_id ? allCollectionCards.find(card => card.tcgdex_id === item.tcgdex_id) : null;
const realValue = value => value && value !== 'N/A' ? value : '';

function knownWishType(item) {
    return realValue(item.type) || realValue(ownedCardOf(item)?.type) || wishDetailCache.get(item.tcgdex_id)?.type || '';
}

function wishFactsHtml(item) {
    const type = knownWishType(item);
    const list = allWishlists.find(l => l.id === item.wishlist_id);
    return (type ? sheetFact('Type', `${getTypesIconsHtml(type, 20)} ${escapeHtml(type)}`) : '')
        + (list ? sheetFact('Liste', `${escapeHtml(list.icon || '⭐')} ${escapeHtml(list.name)}`) : '');
}

function wishOriginHtml(item) {
    const illustrator = (ownedCardOf(item)?.illustrator || wishDetailCache.get(item.tcgdex_id)?.illustrator || '').trim();
    const rarity = realValue(item.rarity);
    return (illustrator ? sheetFact('Illustrée par', escapeHtml(illustrator)) : '')
        + sheetFact(rarity ? 'Numéro et rareté' : 'Numéro', `${escapeHtml(item.number)}${rarity ? `, ${escapeHtml(rarity)} ${getRarityIconHtml(rarity, 16)}` : ''}`);
}

// La fiche s'ouvre sans attendre TCGdex ; ce qui manque se pose dès que c'est connu, et le type est gardé en base.
async function completeWish(item) {
    if (!item.tcgdex_id || wishDetailCache.has(item.tcgdex_id)) return;
    const basic = { id: item.tcgdex_id };
    const detail = await fetchSetCardDetail(basic);
    if (detail === basic) return;
    const type = (detail.types || []).join(', ');
    wishDetailCache.set(item.tcgdex_id, { type, illustrator: detail.illustrator || '' });

    if (isWishShown(item.id)) {
        const modalCard = document.getElementById('card-detail-card');
        modalCard.querySelector('.sheet-facts').innerHTML = wishFactsHtml(item);
        modalCard.querySelector('.sheet-origin').innerHTML = wishOriginHtml(item);
        const color = getTypeAccentColor(knownWishType(item));
        if (color) modalCard.style.setProperty('--card-landing-color', color);
    }
    if (type && !realValue(item.type)) {
        item.type = type;
        const { error } = await supabaseClient.from('wishlist').update({ type }).eq('id', item.id);
        if (error) console.warn('Type du souhait non enregistré :', error.message);
    }
}

// ===== FICHE =====

function buildWishSheetHtml(item, { enter = false } = {}) {
    const ownedCard = ownedCardOf(item);
    const price = Number(wishlistPriceMap[item.tcgdex_id] || 0);
    const signal = ownedCard ? null : wishlistPriceSignalMap[item.tcgdex_id];
    const addedDate = item.created_at ? new Date(item.created_at).toLocaleDateString('fr-FR') : '';
    const uploading = wishUploadingId === item.id;
    const moves = allWishlists.filter(list => list.id !== item.wishlist_id).map(list =>
        `<button type="button" onclick="moveWish(${item.id}, ${list.id})">Déplacer vers ${escapeHtml(list.icon || '⭐')} ${escapeHtml(list.name)}</button>`).join('');

    return sheetLayoutHtml({
        tcgdexId: item.tcgdex_id,
        name: item.name,
        series: item.series || '',
        image: item.image,
        card: sheetImageHtml(uploading ? '' : item.image, item.name, getWishlistUploadPlaceholder(item.id), `this.outerHTML=getWishlistUploadPlaceholder(${item.id})`, enter,
            item.series_logo || getSeriesLogoUrl(item.tcgdex_id)),
        price: `<div data-reveal>
                <div class="sheet-price-row">${price > 0 ? `<span class="sheet-value">${formatPrice(price)}</span>` : '<small>Prix non disponible</small>'}</div>
                ${signal ? `<p class="sheet-signal is-${signal.type}"><i class="ti ti-arrow-${signal.type === 'low' ? 'down' : 'up'}" aria-hidden="true"></i> ${escapeHtml(signal.wording)}</p>` : ''}
            </div>
            ${item.tcgdex_id ? sheetChartHtml() + cardmarketHint : ''}`,
        origin: wishOriginHtml(item),
        facts: wishFactsHtml(item),
        mine: `<div class="sheet-absent"><b>${ownedCard ? 'Déjà dans ta collection' : 'Pas encore dans ta collection'}</b>${addedDate ? `<small>Dans tes souhaits depuis le ${addedDate}</small>` : ''}</div>`,
        actions: `
            ${ownedCard
                ? `<button type="button" class="sheet-btn is-main" onclick="renderCardDetail(${ownedCard.id}, { enter: true })">Voir ma carte</button>`
                : `<button type="button" class="sheet-btn is-main" onclick="addWishedCard(${item.id})">Je l'ai, l'ajouter</button>`}
            <a class="sheet-btn" href="${getCardmarketUrl(item.cardmarket_id, item.name)}" target="_blank" rel="noopener noreferrer"><span class="sheet-wide">Voir sur&nbsp;</span>Cardmarket</a>
            <details class="sheet-more">
                <summary class="sheet-btn" aria-label="Plus d'actions"><i class="ti ti-dots" aria-hidden="true"></i></summary>
                <div class="sheet-menu">${moves}<button type="button" class="is-danger" onclick="removeWish(${item.id})">Retirer de mes souhaits</button></div>
            </details>`
    });
}

// Les souhaits dans l'ordre où la page les montre (listes repliées et recherche comprises), sinon tous (depuis l'Accueil)
function getWishShelf() {
    const visible = [...document.querySelectorAll('#wishlists-container [data-wishlist-item-id]')]
        .filter(el => el.offsetParent !== null)
        .map(el => allWishlistItems.find(item => item.id === Number(el.dataset.wishlistItemId)))
        .filter(Boolean);
    const items = visible.length ? visible : allWishlists.flatMap(list => allWishlistItems.filter(item => item.wishlist_id === list.id));
    return items.map(item => ({ key: String(item.id), wishId: item.id, tcgdexId: item.tcgdex_id, number: item.number, name: item.name, image: item.image || '', owned: !!ownedCardOf(item), missing: null }));
}

// ===== ACTIONS =====

// Un souhait comme une carte de l'étagère d'un set : la fenêtre d'ajout complète le reste
function wishAsCard(itemId) {
    const item = allWishlistItems.find(i => i.id === itemId);
    return item ? { id: item.tcgdex_id || null, name: item.name, localId: item.number, wish: item } : null;
}

function addWishedCard(itemId) {
    const card = wishAsCard(itemId);
    if (card) loadAddCardModal(card, { backToSheet: true, wish: card.wish });
}

// La fiche ne se ferme qu'après une vraie réussite : un refus ou une erreur la laisse ouverte
async function runWishAction(action) {
    if (wishBusy) return;
    wishBusy = true;
    try {
        if (await action()) closeCardDetail();
    } finally {
        wishBusy = false;
    }
}

function moveWish(itemId, listId) {
    return runWishAction(() => moveWishlistItem(itemId, listId));
}

function removeWish(itemId) {
    return runWishAction(() => deleteWishlistItem(itemId));
}

// ===== IMAGE MANQUANTE =====

function getWishlistUploadPlaceholder(itemId) {
    if (wishUploadingId === itemId) return '<div class="no-image-placeholder modal-size"><span class="loading"></span></div>';
    return `<div class="no-image-placeholder modal-size upload-placeholder" onclick="document.getElementById('wishlist-upload-${itemId}').click()">
        <i class="ti ti-photo-off" aria-hidden="true"></i><br>
        <span class="upload-hint"><i class="ti ti-camera" aria-hidden="true"></i> Cliquer pour ajouter</span>
        <input type="file" id="wishlist-upload-${itemId}" accept="image/*" style="display:none" onclick="event.stopPropagation()" onchange="handleWishlistImageUpload(event, ${itemId})">
    </div>`;
}

async function handleWishlistImageUpload(event, itemId) {
    const file = event.target.files[0];
    const item = allWishlistItems.find(i => i.id === itemId);
    if (!file || !item || wishUploadingId) return;

    wishUploadingId = itemId;
    showWishSheet(itemId);
    try {
        const publicUrl = await uploadImageToStorage(file, item.tcgdex_id);
        const { data, error } = await supabaseClient.from('wishlist').update({ image: publicUrl }).eq('id', itemId).select();
        if (error) throw error;
        if (!data || data.length === 0) throw new Error('Carte introuvable dans les souhaits');

        // Relu après l'attente : un rechargement des listes a pu remplacer l'objet.
        const current = allWishlistItems.find(i => i.id === itemId);
        if (current) current.image = publicUrl;
        renderWishlistsUI();
        markDashboardDirty();
        showMessage('Image ajoutée !', 'success');
    } catch (error) {
        showMessage('Erreur lors de l\'envoi de l\'image', 'error');
        console.error(error);
    } finally {
        wishUploadingId = null;
        // La fiche a pu être fermée, ou montrer une autre carte, pendant l'envoi.
        if (isWishShown(itemId)) showWishSheet(itemId);
    }
}

window.openWishlistItemDetail = openWishlistItemDetail;
window.showWishSheet = showWishSheet;
window.getWishShelf = getWishShelf;
window.wishAsCard = wishAsCard;
window.addWishedCard = addWishedCard;
window.moveWish = moveWish;
window.removeWish = removeWish;
window.getWishlistUploadPlaceholder = getWishlistUploadPlaceholder;
window.handleWishlistImageUpload = handleWishlistImageUpload;

export { buildWishSheetHtml, getWishShelf };
