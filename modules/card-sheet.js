// Fiche d'une carte en plein écran : la carte annotée et l'étagère de son set - Pokémon Tracker
// Ouverture, navigation, courbe de prix et formulaire d'édition restent dans card-detail.js.
// Dépend de : allCollectionCards (tracker.js), utils.js, favorites.js, fetchSetCardList/fetchSetCardDetail/
// showAddCardModal/openWishlistPickerForProgressionCard (progression.js), allWishlistItems (wishlist.js),
// renderCardDetail/openCardFromShelf/getModalUploadPlaceholder/initHoloDetailEffect (card-detail.js)

const CONDITION_LABELS = { nm: 'Neuf', lp: 'Très bon', mp: 'Bon', hp: 'Mauvais état' };

// Le même cadre sert au formulaire d'édition et à l'ajout, qui gardent la fenêtre habituelle.
function setCardSheetMode(on, { missing = false } = {}) {
    const modalCard = document.getElementById('card-detail-card');
    modalCard.classList.toggle('card-sheet', on);
    modalCard.classList.toggle('is-missing', on && missing);
    if (!on) missingCard = null;
    return modalCard;
}

// ===== FICHE =====

function sheetFact(label, valueHtml, extraClass = '') {
    return `<div class="sheet-fact ${extraClass}" data-reveal><small>${label}</small><b>${valueHtml}</b></div>`;
}

function sheetTopHtml(tcgdexId) {
    return `<div class="sheet-top">
        ${tcgdexId ? favoriteStarHtml(tcgdexId) : ''}
        <button type="button" class="sheet-close" onclick="closeCardDetail()" aria-label="Fermer"><i class="ti ti-x" aria-hidden="true"></i></button>
    </div>`;
}

function sheetNavHtml() {
    return `
        <button type="button" class="sheet-nav sheet-nav-prev" id="card-detail-nav-prev" onclick="navigateCardDetail(-1)" aria-label="Carte précédente" title="Carte précédente"><i class="ti ti-chevron-left" aria-hidden="true"></i></button>
        <button type="button" class="sheet-nav sheet-nav-next" id="card-detail-nav-next" onclick="navigateCardDetail(1)" aria-label="Carte suivante" title="Carte suivante"><i class="ti ti-chevron-right" aria-hidden="true"></i></button>`;
}

function sheetImageHtml(image, name, fallbackHtml, onerror, enter) {
    return `<div class="sheet-card${enter ? ' is-entering' : ''}">
        <div class="modal-image-frame">
            ${image ? `<div class="modal-image-holo" id="card-detail-image-holo">
                <img src="${escapeHtml(image)}" alt="${escapeHtml(name)}" class="modal-image" onerror="${onerror}">
                <div class="collection-card-holo-sheen"></div>
                <div class="collection-card-holo-glare"></div>
            </div>` : fallbackHtml}
            ${getCardLandingSheenHtml()}
        </div>
    </div>`;
}

// Mêmes identifiants que la courbe de la fiche Souhaits : renderCardPriceChart (card-detail.js) dessine les deux.
function sheetChartHtml() {
    return `<div class="sheet-chart" data-reveal>
        <div class="sheet-chart-head">
            <div id="card-price-stat" class="card-price-stat"></div>
            <div class="card-price-chart-periods" id="card-price-chart-periods">
                <button type="button" class="chart-period-btn" onclick="setCardPriceChartPeriod(1, this)">1 j</button>
                <button type="button" class="chart-period-btn" onclick="setCardPriceChartPeriod(7, this)">7 j</button>
                <button type="button" class="chart-period-btn active" onclick="setCardPriceChartPeriod(30, this)">30 j</button>
            </div>
        </div>
        <div class="sheet-chart-plot"><canvas id="card-price-chart"></canvas></div>
        <p id="card-price-chart-empty" class="card-price-chart-empty" style="display:none;">Historique pas encore disponible</p>
        <div id="card-price-chart-range" class="card-price-chart-range"></div>
    </div>`;
}

function sheetLayoutHtml({ tcgdexId, name, series, image, card, price, origin, facts, mine, actions, note = '' }) {
    return `
        <div class="sheet-bg" aria-hidden="true">${image ? `<img src="${escapeHtml(image)}" alt="">` : ''}</div>
        ${sheetTopHtml(tcgdexId)}
        <div class="modal-scroll">
            <div class="sheet-stage">
                <div class="sheet-left">
                    <div class="sheet-head" data-reveal><h2 class="sheet-title">${escapeHtml(name)}</h2><small>${escapeHtml(series)}</small></div>
                    <div class="sheet-price">${price}</div>
                    <div class="sheet-origin">${origin}</div>
                </div>
                ${card}
                <div class="sheet-right">
                    <div class="sheet-facts">${facts}</div>
                    <div class="sheet-mine" data-reveal>${mine}</div>
                    <div class="sheet-actions">${actions}</div>
                    ${note ? `<div class="sheet-note" data-reveal>${note}</div>` : ''}
                </div>
            </div>
        </div>
        ${sheetNavHtml()}
        <div class="sheet-shelf-slot"></div>`;
}

const cardmarketHint = '<p class="sheet-hint">Prix indicatif Cardmarket, mis à jour chaque jour.</p>';
const otherFinishHint = '<p class="sheet-hint">Courbe Cardmarket de la version normale.</p>';

function buildCardSheetHtml(card, { enter = false } = {}) {
    const condition = (card.condition || '').toLowerCase();
    const hasManualValue = Number(card.manual_value) > 0;
    const isPack = card.acquisition_type === 'pack';
    const paid = formatPrice(Number(card.purchase_price || 0));
    const illustrator = (card.illustrator || '').trim();
    const rarity = card.rarity && card.rarity !== 'N/A' ? card.rarity : '';
    const setId = getSetIdFromTcgdexId(card.tcgdex_id);
    const isSpecialFinish = card.finish && card.finish !== 'normal';

    const price = `
        <div data-reveal>
            ${hasManualValue ? '<small>Ma valeur</small>' : ''}
            <div class="sheet-price-row"><span class="sheet-value">${formatPrice(getCardValue(card))}</span>${isPack ? '' : `<small class="sheet-paid-inline">payée ${paid}</small>`}</div>
            ${hasManualValue ? `<small>Cardmarket : ${formatPrice(card.market_value)}</small>` : ''}
            <small id="card-detail-line-total" hidden></small>
        </div>
        ${card.tcgdex_id ? sheetChartHtml() + (isSpecialFinish ? otherFinishHint : cardmarketHint) : ''}`;

    const origin = [
        illustrator ? sheetFact('Illustrée par', `<button type="button" class="illustrator-link" onclick="filterCollectionByIllustrator('${escapeHtml(illustrator.replace(/\\/g, '\\\\').replace(/'/g, "\\'"))}')" title="Voir toutes ses cartes dans ta collection">${escapeHtml(illustrator)}</button>`) : '',
        sheetFact(rarity ? 'Numéro et rareté' : 'Numéro', `${escapeHtml(card.number)}${rarity ? `, ${escapeHtml(rarity)} ${getRarityIconHtml(rarity, 16)}` : ''}`)
    ].join('');

    const facts = [
        card.type && card.type !== 'N/A' ? sheetFact('Type', `${getTypesIconsHtml(card.type, 20)} ${escapeHtml(card.type)}`) : '',
        sheetFact('Finition', escapeHtml(getFinishLabel(card.finish) || 'Normale')),
        condition ? sheetFact('État', `${escapeHtml(CONDITION_LABELS[condition] || card.condition)} (${escapeHtml(card.condition)})`) : ''
    ].join('');

    const mine = `
        <div class="sheet-paid">${isPack ? '<small>Obtenue</small><b>Dans un booster</b>' : `<small id="card-detail-paid-label">Prix payé</small><b>${paid}</b>`}</div>
        ${card.date_added ? `<div><small>Ajoutée le</small><b>${escapeHtml(card.date_added)}</b></div>` : ''}
        <div><small>Quantité</small><span class="qty-stepper" id="card-detail-qty" data-card-id="${card.id}">
            <button type="button" aria-label="Retirer un exemplaire" onclick="changeCardDetailQuantity(${card.id}, -1, this)"><i class="ti ti-minus" aria-hidden="true"></i></button>
            <span aria-live="polite"></span>
            <button type="button" aria-label="Ajouter un exemplaire" onclick="changeCardDetailQuantity(${card.id}, 1, this)"><i class="ti ti-plus" aria-hidden="true"></i></button>
        </span></div>`;

    const upload = (kind, label, handler) => `
        <button type="button" onclick="document.getElementById('modal-${kind}-upload-input').click()">${label}</button>
        <input type="file" id="modal-${kind}-upload-input" accept="image/*" hidden onchange="${handler}(event, '${escapeHtml(setId)}', ${card.id})">`;
    const actions = `
        <button type="button" class="sheet-btn is-main" onclick="showCardEditForm(${card.id})">Modifier</button>
        <a class="sheet-btn" href="${getCardmarketUrl(card.cardmarket_id, card.name)}" target="_blank" rel="noopener noreferrer"><span class="sheet-wide">Voir sur&nbsp;</span>Cardmarket</a>
        <button type="button" class="sheet-btn sheet-wide" onclick="openCardExit(${card.id})">Vendue ou échangée</button>
        <details class="sheet-more">
            <summary class="sheet-btn" aria-label="Plus d'actions"><i class="ti ti-dots" aria-hidden="true"></i></summary>
            <div class="sheet-menu">
                <button type="button" class="sheet-narrow" onclick="openCardExit(${card.id})">Vendue ou échangée</button>
                ${!card.series_logo && setId ? upload('logo', 'Ajouter le logo de la série', 'handleModalSeriesLogoUpload') : ''}
                ${!card.series_symbol && setId ? upload('symbol', 'Ajouter le symbole du set', 'handleModalSeriesSymbolUpload') : ''}
                <button type="button" class="is-danger" onclick="deleteCard(${card.id}); closeCardDetail();">Supprimer une erreur</button>
            </div>
        </details>`;

    return sheetLayoutHtml({
        tcgdexId: card.tcgdex_id,
        name: card.name,
        series: card.series || '',
        image: card.image,
        card: sheetImageHtml(card.image, card.name, getModalUploadPlaceholder(card.id), `this.outerHTML=getModalUploadPlaceholder(${card.id})`, enter),
        price, origin, facts, mine, actions,
        note: card.notes ? `<i class="ti ti-note" aria-hidden="true"></i> ${escapeHtml(card.notes)}` : ''
    });
}

// ===== CARTE MANQUANTE =====

let missingCard = null; // carte TCGdex affichée quand on ne la possède pas

function missingWishlistButtonHtml(tcgdexId, ready = true) {
    const wished = allWishlistItems.some(item => item.tcgdex_id === tcgdexId);
    return `<button type="button" class="sheet-btn" id="sheet-wish-btn" onclick="wishMissingCard()" ${wished || !ready ? 'disabled' : ''}>${wished ? 'Dans tes souhaits' : 'Ajouter aux souhaits'}</button>`;
}

function buildMissingSheetHtml(card, { enter = false } = {}) {
    const market = card.pricing?.cardmarket;
    const value = market?.avg || market?.['avg-holo'] || 0;
    const image = card.image ? `${card.image}/high.webp` : '';
    const types = (card.types || []).join(', ');
    const rarity = card.rarity || '';
    const ready = !!card.set; // la liste du set ne suffit pas pour enregistrer la carte : on attend sa fiche complète

    return sheetLayoutHtml({
        tcgdexId: card.id,
        name: card.name,
        series: card.set?.name || '',
        image,
        card: sheetImageHtml(image, card.name, getGridNoImageHtml(), 'handleTcgdexImgError(this, () => this.outerHTML=getGridNoImageHtml())', enter),
        price: value > 0 ? `<div data-reveal><div class="sheet-price-row"><span class="sheet-value">${formatPrice(value)}</span></div></div>${sheetChartHtml()}${cardmarketHint}` : '',
        origin: [
            card.illustrator ? sheetFact('Illustrée par', escapeHtml(card.illustrator)) : '',
            sheetFact(rarity ? 'Numéro et rareté' : 'Numéro', `${escapeHtml(card.localId || '?')}${rarity ? `, ${escapeHtml(rarity)} ${getRarityIconHtml(rarity, 16)}` : ''}`)
        ].join(''),
        facts: types ? sheetFact('Type', `${getTypesIconsHtml(types, 20)} ${escapeHtml(types)}`) : '',
        mine: '<div class="sheet-absent"><b>Pas encore dans ta collection</b></div>',
        actions: `
            <button type="button" class="sheet-btn is-main" onclick="addMissingCard()" ${ready ? '' : 'disabled'}>Je l'ai, l'ajouter</button>
            ${missingWishlistButtonHtml(card.id, ready)}
            <details class="sheet-more">
                <summary class="sheet-btn" aria-label="Plus d'actions"><i class="ti ti-dots" aria-hidden="true"></i></summary>
                <div class="sheet-menu"><a href="${getCardmarketUrl(market?.idProduct, card.name)}" target="_blank" rel="noopener noreferrer">Voir sur Cardmarket</a></div>
            </details>`
    });
}

function drawMissingCard(card, enter) {
    const modalCard = setCardSheetMode(true, { missing: true });
    missingCard = card;
    drawCardSheet(modalCard, buildMissingSheetHtml(card, { enter }), {
        tcgdexId: card.id,
        type: (card.types || []).join(', '),
        hasChart: Number(card.pricing?.cardmarket?.avg || card.pricing?.cardmarket?.['avg-holo']) > 0
    });
}

// La liste du set donne le nom et l'image tout de suite ; prix, rareté et illustrateur arrivent ensuite.
async function showMissingCard(basic) {
    drawMissingCard(basic, true);
    const detail = await fetchSetCardDetail(basic);
    if (missingCard !== basic || !isCardSheetOpen()) return;
    if (detail === basic) showMessage('Impossible de charger les détails de cette carte', 'error');
    else drawMissingCard(detail, false);
}

function addMissingCard() {
    if (missingCard) showAddCardModal(missingCard, { backToSheet: true });
}

function wishMissingCard() {
    if (missingCard) openWishlistPickerForProgressionCard(missingCard);
}

// Appelé après un ajout réussi aux souhaits (wishlist.js)
function refreshMissingCardWish() {
    const button = document.getElementById('sheet-wish-btn');
    if (button && missingCard) button.outerHTML = missingWishlistButtonHtml(missingCard.id);
}

// ===== ÉTAGÈRE DU SET =====

const byNumber = (a, b) => (parseInt(a.number, 10) || 0) - (parseInt(b.number, 10) || 0);

// setCards : cartes TCGdex du set, ou null si la liste n'a pas pu être chargée (seules les possédées s'affichent alors).
function buildShelfCards(setCards, ownedCards) {
    const owned = new Map();
    ownedCards.forEach(card => { if (!owned.has(card.tcgdex_id)) owned.set(card.tcgdex_id, card); });
    const shelf = (setCards || []).map(card => {
        const row = owned.get(card.id);
        owned.delete(card.id);
        return { id: card.id, number: card.localId, name: row?.name || card.name, image: row?.image || (card.image ? `${card.image}/low.webp` : ''), owned: !!row };
    });
    // Une carte possédée que TCGdex ne liste pas garde sa place
    if (owned.size === 0) return shelf;
    owned.forEach(card => shelf.push({ id: card.tcgdex_id, number: card.number, name: card.name, image: card.image || '', owned: true }));
    return shelf.sort(byNumber);
}

const setListCache = new Map(); // id du set -> promesse de sa liste, gardée tant que la page reste ouverte

function loadSetList(setId) {
    if (!setListCache.has(setId)) {
        setListCache.set(setId, fetchSetCardList(setId)
            .then(list => { if (list.length === 0) throw new Error('liste vide'); return list; })
            .catch(error => { console.error('Étagère du set :', error); setListCache.delete(setId); return null; }));
    }
    return setListCache.get(setId);
}

const ownedInSet = setId => allCollectionCards.filter(card => card.tcgdex_id && getSetIdFromTcgdexId(card.tcgdex_id) === setId);

function shelfHtml(cards, setName) {
    const thumb = card => `<button type="button" class="shelf-card${card.owned ? '' : ' is-missing'}" data-tcgdex="${escapeHtml(card.id)}" title="${escapeHtml(card.number)} ${escapeHtml(card.name)}" aria-label="${escapeHtml(card.name)}, numéro ${escapeHtml(card.number)}${card.owned ? '' : ', manquante'}">
        <span>${escapeHtml(card.number)}</span>${card.image ? `<img src="${escapeHtml(card.image)}" alt="" loading="lazy" decoding="async" onerror="handleTcgdexImgError(this, img => img.remove())">` : ''}</button>`;
    return `<div class="shelf-head"><b>${escapeHtml(setName)}</b><small>${cards.filter(card => card.owned).length} sur ${cards.length} possédées</small></div>
        <div class="shelf-row">${cards.map(thumb).join('')}</div>`;
}

function selectShelfCard(shelf, tcgdexId, smooth) {
    const row = shelf.querySelector('.shelf-row');
    if (!row) return;
    shelf.querySelector('[aria-current]')?.removeAttribute('aria-current');
    const current = [...row.children].find(el => el.dataset.tcgdex === tcgdexId);
    if (!current) return;
    current.setAttribute('aria-current', 'true');
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    row.scrollTo?.({ left: current.offsetLeft - (row.clientWidth - current.offsetWidth) / 2, behavior: smooth && !still ? 'smooth' : 'auto' });
}

let shelfState = null; // { setId, signature, el } : la même étagère est gardée d'une carte à l'autre du set

async function mountShelf(modalCard, tcgdexId, setName) {
    const slot = modalCard.querySelector('.sheet-shelf-slot');
    const setId = getSetIdFromTcgdexId(tcgdexId);
    if (!setId) { slot.remove(); return; }

    const signature = ownedInSet(setId).map(card => `${card.tcgdex_id}|${card.image || ''}`).join();
    if (shelfState?.setId === setId && shelfState.signature === signature) {
        const { el, scroll } = shelfState;
        slot.replaceWith(el);
        const row = el.querySelector('.shelf-row');
        if (row) row.scrollLeft = scroll;
        selectShelfCard(el, tcgdexId, true);
        return;
    }

    const el = document.createElement('div');
    el.className = 'sheet-shelf';
    slot.replaceWith(el);
    const list = await loadSetList(setId);
    if (!el.isConnected) return; // fiche refermée ou redessinée pendant le chargement
    const cards = buildShelfCards(list, ownedInSet(setId));
    if (cards.length < 2) { el.remove(); return; }
    el.innerHTML = shelfHtml(cards, setName || list?.[0]?.set?.name || '');
    el.addEventListener('click', event => {
        const id = event.target.closest('.shelf-card')?.dataset.tcgdex;
        if (id) openShelfCard(id, list);
    });
    if (list) shelfState = { setId, signature, el, scroll: 0 };
    selectShelfCard(el, tcgdexId, false);
}

function openShelfCard(tcgdexId, list) {
    if (document.querySelector('.sheet-shelf [aria-current]')?.dataset.tcgdex === tcgdexId) return;
    const row = allCollectionCards.find(card => card.tcgdex_id === tcgdexId);
    if (row) openCardFromShelf(row.id);
    else {
        const card = list?.find(item => item.id === tcgdexId);
        if (card) showMissingCard(card);
    }
}

// ===== MONTAGE COMMUN =====

const isCardSheetOpen = () => document.getElementById('card-detail-overlay').classList.contains('active');

function drawCardSheet(modalCard, html, { tcgdexId, setName = '', type, hasChart, paid = 0 }) {
    if (shelfState?.el.isConnected) shelfState.scroll = shelfState.el.querySelector('.shelf-row')?.scrollLeft || 0;
    // La courbe restée dans la fiche Souhaits fermée porte les mêmes identifiants et serait trouvée la première
    document.querySelector('#wishlist-detail-card #card-price-chart-wrap')?.remove();
    modalCard.innerHTML = html;

    const landingColor = getTypeAccentColor(type);
    if (landingColor) modalCard.style.setProperty('--card-landing-color', landingColor);
    else modalCard.style.removeProperty('--card-landing-color');

    document.getElementById('card-detail-overlay').classList.add('active');
    updateCardDetailNavButtons();
    initHoloDetailEffect(document.getElementById('card-detail-image-holo'));
    mountShelf(modalCard, tcgdexId, setName);
    if (hasChart) requestAnimationFrame(() => renderCardPriceChart(tcgdexId, { paid }));
}

function drawOwnedCard(card, { enter = false } = {}) {
    const modalCard = setCardSheetMode(true);
    missingCard = null;
    drawCardSheet(modalCard, buildCardSheetHtml(card, { enter }), {
        tcgdexId: card.tcgdex_id,
        setName: card.series,
        type: card.type,
        hasChart: !!card.tcgdex_id,
        // La courbe suit la version normale : le prix payé pour une autre finition n'y aurait pas de sens
        paid: card.acquisition_type !== 'pack' && (card.finish || 'normal') === 'normal' ? Number(card.purchase_price || 0) : 0
    });
}

// Le menu « … » se referme quand on touche ailleurs ou qu'on choisit une action
document.addEventListener('click', event => {
    document.querySelectorAll('.sheet-more[open]').forEach(menu => {
        if (!event.target.closest('summary') || !menu.contains(event.target)) menu.open = false;
    });
});

window.setCardSheetMode = setCardSheetMode;
window.drawOwnedCard = drawOwnedCard;
window.addMissingCard = addMissingCard;
window.wishMissingCard = wishMissingCard;
window.refreshMissingCardWish = refreshMissingCardWish;

export { buildShelfCards, buildCardSheetHtml, buildMissingSheetHtml, showMissingCard, openShelfCard, drawOwnedCard };
