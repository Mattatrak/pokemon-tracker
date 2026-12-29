// Fiche d'une carte : la carte annotée, et l'étagère de la collection ou de son set - Pokémon Tracker
// Ouverture, courbe de prix et formulaire d'édition restent dans card-detail.js.
// Dépend de : allCollectionCards (tracker.js), utils.js, favorites.js, fetchSetCardList/fetchSetCardDetail/
// showAddCardModal/openWishlistPickerForProgressionCard (progression.js), allWishlistItems (wishlist.js),
// getFilteredSortedCollection (collection.js), getWishShelf/showWishSheet/wishAsCard (wishlist-detail.js), renderCardDetail/getModalUploadPlaceholder/initHoloDetailEffect (card-detail.js)

const CONDITION_LABELS = { nm: 'Neuf', lp: 'Très bon', mp: 'Bon', hp: 'Mauvais état' };

// Le même cadre sert aux formulaires Modifier et Ajouter (card-edit.js).
function setCardSheetMode({ missing = false, editing = false, adding = false } = {}) {
    if (shelfState?.el.isConnected) shelfState.scroll = shelfState.el.querySelector('.shelf-row').scrollLeft;
    const modalCard = document.getElementById('card-detail-card');
    modalCard.classList.add('card-sheet');
    modalCard.classList.toggle('is-missing', missing);
    modalCard.classList.toggle('is-editing', editing);
    modalCard.classList.toggle('is-adding', adding);
    if (!missing) missingCard = null;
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

// Logo de la série d'une carte TCGdex : le nôtre s'il est enregistré, sinon celui de TCGdex
function tcgdexLogoUrl(card) {
    return card.set?.logo ? resolveCachedLogoUrl(getSetIdFromTcgdexId(card.id), card.set.logo, { host: false }) : getSeriesLogoUrl(card.id);
}

function sheetImageHtml(image, name, fallbackHtml, onerror, enter, logo) {
    return `<div class="sheet-card${enter ? ' is-entering' : ''}">
        <div class="modal-image-frame">
            ${image ? `<div class="modal-image-holo" id="card-detail-image-holo">
                <img src="${escapeHtml(image)}" alt="${escapeHtml(name)}" class="modal-image" onerror="${onerror}">
                <div class="collection-card-holo-sheen"></div>
                <div class="collection-card-holo-glare"></div>
            </div>` : fallbackHtml}
            ${logo ? `<img src="${escapeHtml(logo)}" class="modal-series-seal" alt="" onerror="handleSealLogoError(this)">` : ''}
            ${getCardLandingSheenHtml()}
        </div>
    </div>`;
}

// Dessinée par renderCardPriceChart (card-detail.js)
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

// tcgdexId : absent chez un autre collectionneur, l'étoile ne concerne que nos favoris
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
                    ${mine ? `<div class="sheet-mine" data-reveal>${mine}</div>` : ''}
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
        ${sheetActionsHtml(getCardmarketUrl(card.cardmarket_id, card.name), main => `<button type="button" class="sheet-btn${main}" onclick="showCardEditForm(${card.id})">Modifier</button>`)}
        <button type="button" class="sheet-btn sheet-wide" onclick="openCardExit(${card.id})">Vendue ou échangée</button>
        <details class="sheet-more">
            <summary class="sheet-btn" aria-label="Plus d'actions"><i class="ti ti-dots" aria-hidden="true"></i></summary>
            <div class="sheet-menu">
                <button type="button" class="sheet-narrow" onclick="openCardExit(${card.id})">Vendue ou échangée</button>
                ${!card.series_logo && setId ? upload('logo', 'Ajouter le logo de la série', 'handleModalSeriesLogoUpload') : ''}
                ${!card.series_symbol && setId ? upload('symbol', 'Ajouter le symbole du set', 'handleModalSeriesSymbolUpload') : ''}
                <button type="button" class="is-danger" onclick="deleteCard(${card.id}); closeCardDetail();">Supprimer</button>
            </div>
        </details>`;

    return sheetLayoutHtml({
        tcgdexId: card.tcgdex_id,
        name: card.name,
        series: card.series || '',
        image: card.image,
        card: sheetImageHtml(card.image, card.name, getModalUploadPlaceholder(card.id), `this.outerHTML=getModalUploadPlaceholder(${card.id})`, enter, card.series_logo || getSeriesLogoUrl(card.tcgdex_id)),
        price, origin, facts, mine, actions,
        note: card.notes ? `<i class="ti ti-note" aria-hidden="true"></i> ${escapeHtml(card.notes)}` : ''
    });
}

// Depuis la page Chercher on vient voir un prix : Cardmarket passe devant, en bouton principal
function sheetActionsHtml(cardmarketUrl, mainHtml) {
    const first = isPageShelf();
    const link = `<a class="sheet-btn${first ? ' is-main' : ''}" href="${cardmarketUrl}" target="_blank" rel="noopener noreferrer"><span class="sheet-wide">Voir sur&nbsp;</span>Cardmarket</a>`;
    return first ? link + mainHtml('') : mainHtml(' is-main') + link;
}

// ===== CARTE MANQUANTE =====

let missingCard = null; // carte TCGdex affichée quand on ne la possède pas

function missingWishlistButtonHtml(tcgdexId, ready = true, action = 'wishMissingCard()') {
    const wished = allWishlistItems.some(item => item.tcgdex_id === tcgdexId);
    return `<button type="button" class="sheet-btn" id="sheet-wish-btn" data-tcgdex="${escapeHtml(tcgdexId)}" onclick="${action}" ${wished || !ready ? 'disabled' : ''}>${wished ? 'Dans tes souhaits' : 'Ajouter aux souhaits'}</button>`;
}

function buildMissingSheetHtml(card, { enter = false } = {}) {
    const market = card.pricing?.cardmarket;
    const value = market?.avg || market?.['avg-holo'] || 0;
    const image = card.image ? `${card.image}/high.webp` : card._localImage || '';
    const types = (card.types || []).join(', ');
    const rarity = card.rarity || '';
    const ready = !!card.set; // la liste du set ne suffit pas pour enregistrer la carte : on attend sa fiche complète
    const cardmarketUrl = getCardmarketUrl(market?.idProduct, card.name);
    const addButton = main => `<button type="button" class="sheet-btn${main}" onclick="addMissingCard()" ${ready ? '' : 'disabled'}>Je l'ai${main ? ", l'ajouter" : ''}</button>`; // court depuis Chercher, où il y a trois boutons

    return sheetLayoutHtml({
        tcgdexId: isPageShelf() ? '' : card.id, // l'étoile des favoris se confondrait avec celle des souhaits
        name: card.name,
        series: card.set?.name || '',
        image,
        card: sheetImageHtml(image, card.name, getGridNoImageHtml(), 'handleTcgdexImgError(this, () => this.outerHTML=getGridNoImageHtml())', enter, tcgdexLogoUrl(card)),
        price: value > 0 ? `<div data-reveal><div class="sheet-price-row"><span class="sheet-value">${formatPrice(value)}</span></div></div>${sheetChartHtml()}${cardmarketHint}` : '',
        origin: [
            card.illustrator ? sheetFact('Illustrée par', escapeHtml(card.illustrator)) : '',
            sheetFact(rarity ? 'Numéro et rareté' : 'Numéro', `${escapeHtml(card.localId || '?')}${rarity ? `, ${escapeHtml(rarity)} ${getRarityIconHtml(rarity, 16)}` : ''}`)
        ].join(''),
        facts: types ? sheetFact('Type', `${getTypesIconsHtml(types, 20)} ${escapeHtml(types)}`) : '',
        mine: '<div class="sheet-absent"><b>Pas encore dans ta collection</b></div>',
        actions: isPageShelf() ? sheetActionsHtml(cardmarketUrl, main => pageWishButtonHtml(card.id) + addButton(main)) : `
            ${addButton(' is-main')}
            ${missingWishlistButtonHtml(card.id, ready)}
            <details class="sheet-more">
                <summary class="sheet-btn" aria-label="Plus d'actions"><i class="ti ti-dots" aria-hidden="true"></i></summary>
                <div class="sheet-menu"><a href="${cardmarketUrl}" target="_blank" rel="noopener noreferrer">Voir sur Cardmarket</a></div>
            </details>`
    });
}

function drawMissingCard(card, enter) {
    const modalCard = setCardSheetMode({ missing: !isPageShelf() }); // grisée, sauf quand on la cherche
    missingCard = card;
    drawCardSheet(modalCard, buildMissingSheetHtml(card, { enter }), {
        tcgdexId: card.id,
        setName: card.set?.name,
        type: (card.types || []).join(', '),
        hasChart: Number(card.pricing?.cardmarket?.avg || card.pricing?.cardmarket?.['avg-holo']) > 0
    });
    if (isPageShelf()) refreshWishStars();
}

// La liste du set donne le nom et l'image tout de suite ; prix, rareté et illustrateur arrivent ensuite.
async function showMissingCard(basic, enter) {
    drawMissingCard(basic, enter);
    if (basic.set) return; // fiche déjà complète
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
    if (button) button.outerHTML = missingWishlistButtonHtml(button.dataset.tcgdex, true, button.getAttribute('onclick'));
}

// ===== ÉTAGÈRE =====
// Contenus : la collection (dans le tri et les filtres de Ma Collection) ou les souhaits, selon la page d'où l'on vient,
// et tout le set de la carte, manquantes comprises. Précédente, suivante et le glissement du doigt suivent ce que l'étagère montre.

let shelfHome = 'collection';  // premier onglet : 'collection', 'wishlist', 'page' (Chercher) ou 'guest' (profil d'un autre collectionneur)
let pageShelf = null;          // { label, items() }, donné par add-page.js
let guestShelf = null;         // { label, items, open(key, { enter }) }, donné par public-profile.js
let shelfMode = 'collection';  // onglet affiché : shelfHome ou 'set'
let shelfState = null; // { mode, setId, signature, items, el, scroll } : l'étagère est gardée d'une carte à l'autre
let shownCard = null;  // { rowId, wishId, guestKey, tcgdexId, setName } : rowId pour une carte possédée, wishId pour un souhait, guestKey chez un autre

// Depuis Progression on parcourt déjà un set
function resetShelfMode(originId) {
    shelfHome = originId === 'wishlist' ? 'wishlist' : 'collection';
    shelfMode = originId === 'progression-cards-grid' ? 'set' : shelfHome;
}

// Chez un autre collectionneur : ses cartes seulement, sans l'onglet du set qui montrerait les nôtres
function useGuestShelf(shelf) {
    guestShelf = shelf;
    shelfHome = shelfMode = 'guest';
}

function usePageShelf(shelf) {
    pageShelf = shelf;
    shelfHome = shelfMode = 'page';
}

const isPageShelf = () => shelfHome === 'page';

const byNumber = (a, b) => (parseInt(a.number, 10) || 0) - (parseInt(b.number, 10) || 0);

// setCards : cartes TCGdex du set, ou null si la liste n'a pas pu être chargée (seules les possédées s'affichent alors).
function buildSetShelf(setCards, ownedCards) {
    const owned = new Map();
    ownedCards.forEach(card => { if (!owned.has(card.tcgdex_id)) owned.set(card.tcgdex_id, card); });
    const shelf = (setCards || []).map(card => {
        const row = owned.get(card.id);
        owned.delete(card.id);
        return { key: card.id, number: card.localId, name: row?.name || card.name, image: row?.image || (card.image ? `${card.image}/low.webp` : ''), rowId: row?.id, missing: row ? null : card };
    });
    // Une carte possédée que TCGdex ne liste pas garde sa place
    if (owned.size === 0) return shelf;
    owned.forEach(card => shelf.push({ key: card.tcgdex_id, number: card.number, name: card.name, image: card.image || '', rowId: card.id, missing: null }));
    return shelf.sort(byNumber);
}

// Une carte ouverte d'ailleurs peut ne pas passer les filtres en cours : toute la collection est alors montrée.
function buildCollectionShelf(filteredCards, allCards, rowId) {
    const cards = rowId === undefined || filteredCards.some(card => card.id === rowId) ? filteredCards : allCards;
    return cards.map(card => ({ key: String(card.id), number: card.number, name: card.name, image: card.image || '', rowId: card.id, missing: null }));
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

function shelfCountText(mode, items) {
    if (mode === 'set') return `${items.filter(item => !item.missing).length} sur ${items.length} possédées`;
    if (mode === 'guest' || mode === 'page') return `${items.length} carte${items.length > 1 ? 's' : ''}`;
    if (mode === 'wishlist') return `${items.length} souhait${items.length > 1 ? 's' : ''}`;
    const total = allCollectionCards.length;
    return items.length < total ? `${items.length} carte${items.length > 1 ? 's' : ''} sur ${total}` : `${total} carte${total > 1 ? 's' : ''}`;
}

function shelfHtml(mode, items, setId, setName) {
    const home = { wishlist: 'Mes souhaits', guest: escapeHtml(guestShelf?.label), page: pageShelf?.label }[shelfHome] || 'Ma collection';
    const tab = (value, label) => `<button type="button" class="shelf-tab" data-mode="${value}" aria-pressed="${mode === value}">${label}</button>`;
    const thumb = item => `<button type="button" class="shelf-card${item.missing && mode !== 'page' ? ' is-missing' : ''}" data-key="${escapeHtml(item.key)}" title="${escapeHtml(item.name)}, n° ${escapeHtml(item.number)}" aria-label="${escapeHtml(item.name)}, numéro ${escapeHtml(item.number)}${item.missing && mode !== 'page' ? ', manquante' : ''}">
        <span>${escapeHtml(item.number)}</span>${item.image ? `<img src="${escapeHtml(item.image)}" alt="" loading="lazy" decoding="async" onerror="handleTcgdexImgError(this, img => img.remove())">` : ''}</button>`;
    return `<div class="shelf-head"><div class="shelf-tabs">${tab(shelfHome, home)}${setId ? tab('set', `Set ${escapeHtml(setName)}`) : ''}</div>
            <small>${items ? shelfCountText(mode, items) : ''}</small></div>
        <div class="shelf-row">${(items || []).map(thumb).join('')}</div>`;
}

function currentShelfKey() {
    if (shelfState?.mode === 'set' || shelfState?.mode === 'page') return shownCard?.tcgdexId;
    if (shelfState?.mode === 'guest') return shownCard?.guestKey;
    if (shelfState?.mode !== 'wishlist') return String(shownCard?.rowId);
    // Un souhait tout juste ajouté à la collection garde sa place dans la liste
    return shownCard.wishId ? String(shownCard.wishId) : shelfState.items?.find(item => item.tcgdexId && item.tcgdexId === shownCard.tcgdexId)?.key;
}

function selectShelfCard(smooth) {
    const row = shelfState.el.querySelector('.shelf-row');
    row.querySelector('[aria-current]')?.removeAttribute('aria-current');
    const key = currentShelfKey();
    const current = [...row.children].find(el => el.dataset.key === key);
    if (!current) return;
    current.setAttribute('aria-current', 'true');
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    row.scrollTo?.({ left: current.offsetLeft - (row.clientWidth - current.offsetWidth) / 2, behavior: smooth && !still ? 'smooth' : 'auto' });
}

const homeShelf = {
    collection: () => buildCollectionShelf(getFilteredSortedCollection(), allCollectionCards, shownCard.rowId),
    wishlist: () => getWishShelf(),
    guest: () => guestShelf.items,
    page: () => pageShelf.items()
};

async function mountShelf(slot) {
    const setId = shelfHome === 'guest' ? null : getSetIdFromTcgdexId(shownCard.tcgdexId);
    const mode = setId ? shelfMode : shelfHome;
    const setCards = mode === 'set' ? ownedInSet(setId) : null;
    const rows = setCards || homeShelf[mode]();
    const signature = rows.map(row => `${row.key ?? row.id}|${row.image || ''}|${row.rowId || row.wishId || ''}`).join();

    // Le nom du set et son onglet changent avec la carte : seule la rangée est reprise telle quelle
    const same = shelfState?.items && shelfState.mode === mode && shelfState.signature === signature && (mode === 'collection' || mode === 'page' || shelfState.setId === setId);
    if (same) {
        const { el, scroll } = shelfState;
        const row = el.querySelector('.shelf-row');
        const head = document.createElement('div');
        head.innerHTML = shelfHtml(mode, shelfState.items.slice(0, 0), setId, shownCard.setName);
        head.querySelector('small').textContent = shelfCountText(mode, shelfState.items);
        el.querySelector('.shelf-head').replaceWith(head.querySelector('.shelf-head'));
        slot.replaceWith(el);
        row.scrollLeft = scroll;
        selectShelfCard(true);
        updateCardDetailNavButtons();
        return;
    }

    const el = document.createElement('div');
    el.className = 'sheet-shelf';
    el.addEventListener('click', onShelfClick);
    const state = shelfState = { mode, setId, signature, items: mode === 'set' ? null : rows, el, scroll: 0 };
    el.innerHTML = shelfHtml(mode, state.items, setId, shownCard.setName);
    slot.replaceWith(el);
    if (mode === 'set') {
        const list = await loadSetList(setId);
        if (shelfState !== state || !el.isConnected) return; // autre étagère demandée pendant le chargement
        state.items = buildSetShelf(list, setCards);
        el.innerHTML = shelfHtml(mode, state.items, setId, shownCard.setName);
        if (!list) state.signature = null; // liste incomplète : nouvel essai à la prochaine carte
    }
    selectShelfCard(false);
    updateCardDetailNavButtons();
}

function onShelfClick(event) {
    const tab = event.target.closest('.shelf-tab');
    if (tab) {
        if (tab.dataset.mode === shelfState.mode) return;
        shelfMode = tab.dataset.mode;
        mountShelf(shelfState.el);
        return;
    }
    const key = event.target.closest('.shelf-card')?.dataset.key;
    if (key && key !== currentShelfKey()) openShelfItem(shelfState.items.find(item => item.key === key), true);
}

function openShelfItem(item, enter) {
    if (shelfHome === 'guest') {
        guestShelf.open(item.key, { enter });
        return;
    }
    const wishId = item.wishId || (item.missing && shelfHome === 'wishlist' && allWishlistItems.find(wish => wish.tcgdex_id === item.key)?.id);
    if (wishId) showWishSheet(wishId, { enter });
    else if (item.missing) showMissingCard(item.missing, enter);
    else renderCardDetail(item.rowId, { enter });
}

// ===== CARTE PRÉCÉDENTE / SUIVANTE =====

function cardDetailGetSibling(direction) {
    const items = shelfState?.items;
    if (!items || !document.getElementById('card-detail-card').matches('.card-sheet:not(.is-editing)')) return null;
    const key = currentShelfKey();
    const index = items.findIndex(item => item.key === key);
    return index === -1 ? null : items[index + direction] || null;
}

// Voisine à ajouter sur l'étagère, pour la fenêtre d'ajout : manquante du set, ou souhait pas encore possédé
function addableShelfSibling(card, wish, direction) {
    const cards = (shelfState?.items || []).map(item => item.missing || (item.wishId && !item.owned ? wishAsCard(item.wishId) : null)).filter(Boolean);
    const index = cards.findIndex(item => wish && item.wish ? item.wish.id === wish.id : item.id === card.id);
    return index === -1 ? null : cards[index + direction] || null;
}

const isGuestShown = key => isCardSheetOpen() && shownCard?.guestKey === key;
const isWishShown = wishId => isCardSheetOpen() && shownCard?.wishId === wishId && !document.getElementById('card-detail-card').classList.contains('is-editing');

function updateCardDetailNavButtons() {
    for (const [id, direction] of [['card-detail-nav-prev', -1], ['card-detail-nav-next', 1]]) {
        const button = document.getElementById(id);
        if (!button) continue;
        button.classList.toggle('visible', !!shelfState?.items);
        button.disabled = !cardDetailGetSibling(direction);
    }
}

function navigateCardDetail(direction) {
    const item = cardDetailGetSibling(direction);
    if (item) openShelfItem(item, false);
}

// ===== MONTAGE COMMUN =====

const isCardSheetOpen = () => document.getElementById('card-detail-overlay').classList.contains('active');

function drawCardSheet(modalCard, html, { rowId, wishId, guestKey, tcgdexId, setName, type, hasChart, paid = 0 }) {
    shownCard = { rowId, wishId, guestKey, tcgdexId, setName: setName || shownCard?.setName || '' };
    modalCard.innerHTML = html;

    const landingColor = getTypeAccentColor(type);
    if (landingColor) modalCard.style.setProperty('--card-landing-color', landingColor);
    else modalCard.style.removeProperty('--card-landing-color');

    document.getElementById('card-detail-overlay').classList.add('active');
    initHoloDetailEffect(document.getElementById('card-detail-image-holo'));
    mountShelf(modalCard.querySelector('.sheet-shelf-slot'));
    if (hasChart) requestAnimationFrame(() => renderCardPriceChart(tcgdexId, { paid }));
}

function drawOwnedCard(card, { enter = false } = {}) {
    const modalCard = setCardSheetMode();
    drawCardSheet(modalCard, buildCardSheetHtml(card, { enter }), {
        rowId: card.id,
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
window.sheetImageHtml = sheetImageHtml;
window.tcgdexLogoUrl = tcgdexLogoUrl;
window.CONDITION_LABELS = CONDITION_LABELS;
window.drawOwnedCard = drawOwnedCard;
window.resetShelfMode = resetShelfMode;
window.navigateCardDetail = navigateCardDetail;
window.cardDetailGetSibling = cardDetailGetSibling;
window.addMissingCard = addMissingCard;
window.drawMissingCard = drawMissingCard;
window.showMissingCard = showMissingCard;
window.addableShelfSibling = addableShelfSibling;
window.isWishShown = isWishShown;
window.isGuestShown = isGuestShown;
window.useGuestShelf = useGuestShelf;
window.usePageShelf = usePageShelf;
window.isPageShelf = isPageShelf;
window.openShelfItem = openShelfItem;
window.sheetActionsHtml = sheetActionsHtml;
window.sheetFact = sheetFact;
window.sheetChartHtml = sheetChartHtml;
window.sheetLayoutHtml = sheetLayoutHtml;
window.drawCardSheet = drawCardSheet;
window.cardmarketHint = cardmarketHint;
window.otherFinishHint = otherFinishHint;
window.missingWishlistButtonHtml = missingWishlistButtonHtml;
window.wishMissingCard = wishMissingCard;
window.refreshMissingCardWish = refreshMissingCardWish;

export { buildSetShelf, buildCollectionShelf, buildCardSheetHtml, buildMissingSheetHtml };
