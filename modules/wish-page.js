// Page Souhaits (onglet tab-wishlist) : listes en onglets, cartes et « Mon achat » - Pokémon Tracker
// Les données et les fenêtres de liste sont dans wishlist.js, la fiche dans wishlist-detail.js. Styles : css/wish-page.css
// Dépend de : allWishlists/allWishlistItems/wishlistPriceMap/wishlistPriceSignalMap/createWishlistOnly/renameWishlist/
// deleteWishlist (wishlist.js), allCollectionCards (tracker.js), openWishlistItemDetail (wishlist-detail.js),
// catalogueItemImageHtml/catalogueItemPriceHtml (cards.js), utils.js

let wishListId = null; // liste montrée, null pour toutes
let wishQuery = '';

// La même carte rangée dans deux listes ne s'achète qu'une fois
const wishKey = item => item.tcgdex_id || `wish-${item.id}`;
const wishPrice = item => wishlistPriceMap[item.tcgdex_id] || 0;
const sumPrices = items => items.reduce((sum, item) => sum + wishPrice(item), 0);
const wishCount = count => `${count} carte${count > 1 ? 's' : ''}`;

const shownWishlist = () => (allWishlists.length === 1 ? allWishlists[0] : allWishlists.find(list => list.id === wishListId) || null);

// { wanted, owned } d'une liste (de toutes sans argument), une fois chaque carte
function splitWishes(listId = null) {
    const collection = new Set(allCollectionCards.map(card => card.tcgdex_id).filter(Boolean));
    const unique = new Map();
    allWishlistItems.forEach(item => {
        if ((listId === null || item.wishlist_id === listId) && !unique.has(wishKey(item))) unique.set(wishKey(item), item);
    });
    const items = [...unique.values()];
    return { wanted: items.filter(item => !collection.has(item.tcgdex_id)), owned: items.filter(item => collection.has(item.tcgdex_id)) };
}

// ===== CARTES =====

function wishTileHtml(item) {
    const signal = wishlistPriceSignalMap[item.tcgdex_id];
    const name = escapeHtml(item.name);
    return `
        <article class="add-item">
            <button type="button" class="add-item-open" data-wishlist-item-id="${item.id}" aria-label="${name}, voir la fiche">${catalogueItemImageHtml(item.image, item.name)}</button>
            <button type="button" class="add-item-wish wish-pick" data-wish-pick="${escapeHtml(wishKey(item))}" aria-label="${name} dans mon achat"></button>
            <strong>${name}</strong>
            <small>n° ${escapeHtml(item.number)}, ${escapeHtml(item.series)}</small>
            <div class="add-item-price">${catalogueItemPriceHtml({ name: item.name, price: wishPrice(item), cardmarketId: item.cardmarket_id })}</div>
            ${signal ? `<span class="wish-signal is-${signal.type}" title="${escapeHtml(signal.wording)}">${signal.type === 'low' ? 'Prix bas en ce moment' : 'Prix haut en ce moment'}</span>` : ''}
        </article>`;
}

const ownedWishHtml = item => `<button type="button" class="add-item-open" data-wishlist-item-id="${item.id}" aria-label="${escapeHtml(item.name)}, voir la fiche">${catalogueItemImageHtml(item.image, item.name)}</button>`;

// Une carte inchangée garde son élément : son image n'est pas rechargée, elle clignoterait
function fillWishGrid(grid, items, toHtml) {
    const before = new Map([...grid.children].map(el => [el.wishHtml, el]));
    grid.replaceChildren(...items.map(item => {
        const html = toHtml(item).trim();
        if (before.has(html)) return before.get(html);
        const template = document.createElement('template');
        template.innerHTML = html;
        return Object.assign(template.content.firstElementChild, { wishHtml: html });
    }));
}

// ===== PAGE =====

function wishTabsHtml(shown) {
    const tab = (id, label) => `<button type="button" data-wish-list="${id}" aria-pressed="${String(shown?.id ?? '') === String(id)}">${label}</button>`;
    return (allWishlists.length > 1 ? tab('', 'Tout') : '')
        + allWishlists.map(list => tab(list.id, `<span aria-hidden="true">${escapeHtml(list.icon || '⭐')}</span> ${escapeHtml(list.name)}`)).join('')
        + `<button type="button" data-wish-action="new" aria-label="Nouvelle liste"><i class="ti ti-plus" aria-hidden="true"></i>${allWishlists.length > 1 ? '' : ' Nouvelle liste'}</button>`;
}

function wishEmptyHtml({ wanted, owned }) {
    const empty = (title, text, action = '') => `<div class="app-empty-state"><div class="app-empty-title">${title}</div><p class="app-empty-text">${text}</p>${action}</div>`;
    const search = '<a class="filter-toggle-btn app-empty-cta" href="#/add"><i class="ti ti-search" aria-hidden="true"></i> Chercher une carte</a>';
    if (allWishlists.length === 0) {
        return empty('Aucune liste de souhaits', 'Sépare tes envies par set, par budget ou pour un cadeau à venir.',
            '<button type="button" class="filter-toggle-btn app-empty-cta" data-wish-action="new"><i class="ti ti-plus" aria-hidden="true"></i> Nouvelle liste</button>');
    }
    if (wanted.length > 0) return empty('Aucune carte trouvée', 'Essaie un autre nom, une extension ou un numéro.');
    if (owned.length > 0) return empty('Tu as tout trouvé !', 'Toutes les cartes de cette liste sont dans ta collection.', search);
    return empty('Cette liste est vide', 'Touche l\'étoile d\'une carte pour la mettre ici.', search);
}

function renderWishlistsUI() {
    const grid = document.getElementById('wish-grid');
    if (!grid) return;
    const list = shownWishlist();
    const wishes = splitWishes(list?.id);
    const query = normalizeForMatch(wishQuery.trim());
    const shown = query ? wishes.wanted.filter(item => normalizeForMatch(`${item.name} ${item.series} ${item.number}`).includes(query)) : wishes.wanted;

    const tabs = document.getElementById('wish-tabs');
    const tabsHtml = wishTabsHtml(list);
    if (tabs.wishHtml !== tabsHtml) tabs.innerHTML = tabs.wishHtml = tabsHtml;
    tabs.hidden = allWishlists.length === 0;

    document.getElementById('wish-head').classList.toggle('is-empty', wishes.wanted.length + wishes.owned.length === 0);
    document.getElementById('wish-name').textContent = list?.name || (allWishlists.length > 0 ? 'Tous mes souhaits' : 'Souhaits');
    document.getElementById('wish-sum').innerHTML = `<b>${formatPrice(sumPrices(shown))}</b> <span>${wishCount(shown.length)}</span>`;
    document.getElementById('wish-menu').hidden = !list;

    fillWishGrid(grid, shown, wishTileHtml);
    const empty = document.getElementById('wish-empty');
    empty.innerHTML = shown.length > 0 ? '' : wishEmptyHtml(wishes);

    const owned = document.getElementById('wish-owned');
    owned.hidden = wishes.owned.length === 0 || query !== '';
    owned.querySelector('span').textContent = `${wishCount(wishes.owned.length)} déjà obtenue${wishes.owned.length > 1 ? 's' : ''}`;
    fillWishGrid(owned.querySelector('.wish-owned-grid'), wishes.owned, ownedWishHtml);

    refreshWishCart();
}

function showWishlist(id) {
    wishListId = id;
    renderWishlistsUI();
    document.querySelector('#wish-tabs [aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

function toggleWishSearch() {
    const field = document.getElementById('wish-find');
    const input = field.querySelector('input');
    field.hidden = !field.hidden;
    document.querySelector('[data-wish-action="search"]').setAttribute('aria-expanded', String(!field.hidden));
    if (!field.hidden) {
        input.focus();
        return;
    }
    input.value = wishQuery = '';
    renderWishlistsUI();
}

// ===== MON ACHAT =====

const WISH_CART_KEY = 'wishCart'; // cartes choisies, gardées sur cet appareil

function readWishCart() {
    try {
        const keys = JSON.parse(localStorage.getItem(WISH_CART_KEY));
        return new Set(Array.isArray(keys) ? keys : []);
    } catch {
        return new Set();
    }
}

// Une carte retirée des souhaits, ou arrivée dans la collection, quitte l'achat d'elle-même
function getWishCart() {
    const keys = readWishCart();
    return keys.size > 0 ? splitWishes().wanted.filter(item => keys.has(wishKey(item))) : [];
}

function saveWishCart(keys) {
    localStorage.setItem(WISH_CART_KEY, JSON.stringify([...keys]));
    refreshWishCart();
}

function toggleWishCart(key) {
    const keys = new Set(getWishCart().map(wishKey));
    if (!keys.delete(key)) keys.add(key);
    saveWishCart(keys);
}

const clearWishCart = () => localStorage.removeItem(WISH_CART_KEY);

const wishFanHtml = item => catalogueItemImageHtml(item.image, '');

function fillWishFan(fan, cart) {
    const items = cart.slice(0, 5);
    fillWishGrid(fan, items, wishFanHtml);
    fan.style.setProperty('--n', items.length);
    [...fan.children].forEach((card, i) => card.style.setProperty('--i', i));
}

function wishCartHtml(cart) {
    const unpriced = cart.filter(item => !wishPrice(item)).length;
    return `
        <button type="button" class="modal-close" onclick="closeWishCart()" aria-label="Fermer">✕</button>
        <div class="modal-title">Mon achat</div>
        <div class="modal-scroll">
            <div class="wish-fan" aria-hidden="true"></div>
            ${cart.map(item => `
                <div class="wish-cart-row">
                    <div><strong>${escapeHtml(item.name)}</strong><small>${wishPrice(item) ? formatPrice(wishPrice(item)) : 'Prix inconnu'}</small></div>
                    <a href="${getCardmarketUrl(item.cardmarket_id, item.name)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(item.name)} sur Cardmarket">Cardmarket <i class="ti ti-external-link" aria-hidden="true"></i></a>
                    <button type="button" data-wish-pick="${escapeHtml(wishKey(item))}" data-remove aria-label="Retirer ${escapeHtml(item.name)}"><i class="ti ti-x" aria-hidden="true"></i></button>
                </div>`).join('')}
        </div>
        <div class="wish-cart-total"><span>Total, hors frais de port</span><b>${formatPrice(sumPrices(cart))}</b></div>
        ${unpriced ? `<p class="wish-cart-note">${unpriced > 1 ? `${unpriced} cartes sans prix ne sont pas comptées.` : 'Une carte sans prix n\'est pas comptée.'}</p>` : ''}
        <button type="button" class="wish-cart-empty" data-wish-action="empty">Vider l'achat</button>`;
}

function refreshWishCart() {
    const cart = getWishCart();
    const keys = new Set(cart.map(wishKey));
    document.querySelectorAll('#wish-grid [data-wish-pick]').forEach(button => {
        const on = String(keys.has(button.dataset.wishPick));
        if (button.getAttribute('aria-pressed') === on) return;
        button.classList.toggle('is-popping', on === 'true' && button.hasAttribute('aria-pressed')); // pas au premier affichage
        button.setAttribute('aria-pressed', on);
        button.innerHTML = `<i class="ti ti-${on === 'true' ? 'check' : 'plus'}" aria-hidden="true"></i>`;
    });

    document.body.classList.toggle('has-wish-cart', cart.length > 0);
    fillWishFan(document.getElementById('wish-cart-fan'), cart);
    document.getElementById('wish-cart-count').textContent = `Mon achat, ${wishCount(cart.length)}`;
    document.getElementById('wish-cart-sum').textContent = formatPrice(sumPrices(cart));

    if (!document.getElementById('wish-cart-overlay').classList.contains('active')) return;
    if (cart.length === 0) closeWishCart();
    else drawWishCart(cart);
}

function drawWishCart(cart) {
    const panel = document.getElementById('wish-cart-panel');
    const scroll = panel.querySelector('.modal-scroll')?.scrollTop || 0;
    panel.innerHTML = wishCartHtml(cart);
    fillWishFan(panel.querySelector('.wish-fan'), cart);
    panel.querySelector('.modal-scroll').scrollTop = scroll;
}

function openWishCart() {
    drawWishCart(getWishCart());
    document.getElementById('wish-cart-overlay').classList.add('active');
}

function closeWishCart() {
    document.getElementById('wish-cart-overlay')?.classList.remove('active');
}

// ===== ÉVÈNEMENTS =====

const wishActions = {
    new: createWishlistOnlyAndShow,
    search: toggleWishSearch,
    rename: () => renameWishlist(shownWishlist().id),
    delete: () => deleteWishlist(shownWishlist().id),
    cart: openWishCart,
    empty: () => saveWishCart([])
};

async function createWishlistOnlyAndShow() {
    const list = await createWishlistOnly();
    if (list) showWishlist(list.id);
}

document.addEventListener('click', event => {
    const target = event.target.closest?.('#tab-wishlist button, #wish-cart-panel button');
    if (!target) return;
    const { dataset } = target;
    if (dataset.wishPick) toggleWishCart(dataset.wishPick);
    else if (dataset.wishlistItemId) openWishlistItemDetail(Number(dataset.wishlistItemId), { currentTarget: target });
    else if ('wishList' in dataset) showWishlist(allWishlists.find(list => String(list.id) === dataset.wishList)?.id ?? null);
    else if (dataset.wishAction) wishActions[dataset.wishAction]();
});

document.addEventListener('input', event => {
    if (!event.target.closest?.('#wish-find')) return;
    wishQuery = event.target.value;
    renderWishlistsUI();
});

window.renderWishlistsUI = renderWishlistsUI;
window.closeWishCart = closeWishCart;
window.clearWishCart = clearWishCart;

// Pour les tests (Vitest)
export { splitWishes, toggleWishCart, getWishCart, openWishCart, showWishlist };
