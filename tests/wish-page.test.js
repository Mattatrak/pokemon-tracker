import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import '../modules/utils.js';

window.matchMedia = () => ({ matches: false });
await import('../modules/cards.js');
const { splitWishes, toggleWishCart, getWishCart, openWishCart, showWishlist } = await import('../modules/wish-page.js');

const html = readFileSync('index.html', 'utf8');
const page = new DOMParser().parseFromString(html, 'text/html');
const wish = (id, list, more = {}) => ({ id, tcgdex_id: `sv-${id}`, name: `Carte ${id}`, number: String(id), series: '151', image: `https://moi/${id}.jpg`, wishlist_id: list, ...more });
const text = id => document.getElementById(id).textContent.replace(/\s+/g, ' ').trim();
const names = () => [...document.querySelectorAll('#wish-grid strong')].map(el => el.textContent);

beforeEach(() => {
    localStorage.clear();
    document.body.className = '';
    document.body.replaceChildren(page.getElementById('tab-wishlist').cloneNode(true), page.getElementById('wish-cart-overlay').cloneNode(true));
    window.allWishlists = [{ id: 1, name: 'Envies <b>', icon: '🔥' }, { id: 2, name: 'Noël', icon: '⭐' }];
    window.allWishlistItems = [wish(1, 1), wish(2, 1), wish(3, 2), wish(9, 2, { tcgdex_id: 'sv-1' }), wish(5, 2, { tcgdex_id: null })];
    window.allCollectionCards = [{ id: 40, tcgdex_id: 'sv-2' }];
    window.wishlistPriceMap = { 'sv-1': 12, 'sv-2': 100, 'sv-3': 5 };
    window.wishlistPriceSignalMap = { 'sv-3': { type: 'low', wording: 'Prix bas' } };
    showWishlist(null);
});

describe('page Souhaits', () => {
    it('compte une carte une seule fois, et range les obtenues a part', () => {
        expect(splitWishes().wanted.map(item => item.id)).toEqual([1, 3, 5]);
        expect(names()).toEqual(['Carte 1', 'Carte 3', 'Carte 5']);
        expect(text('wish-sum')).toBe('17,00€ 3 cartes');
        expect(text('wish-name')).toBe('Tous mes souhaits');
        expect(text('wish-owned')).toBe('1 carte déjà obtenue');
        expect(document.querySelectorAll('.wish-signal.is-low').length).toBe(1);
        expect(document.querySelector('#wish-tabs b')).toBeNull(); // nom de liste protégé
    });

    it('montre une liste, avec son menu, sans recreer les cartes deja la', () => {
        const kept = document.querySelectorAll('#wish-grid article')[1];
        showWishlist(2);
        expect(names()).toEqual(['Carte 3', 'Carte 9', 'Carte 5']);
        expect(text('wish-name')).toBe('Noël');
        expect(document.querySelector('#wish-grid article')).toBe(kept);
        expect(document.getElementById('wish-menu').hidden).toBe(false);
    });

    it('cherche par nom, extension ou numero', () => {
        const input = document.querySelector('#wish-find input');
        const type = value => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
        type('carte 3');
        expect(names()).toEqual(['Carte 3']);
        type('rien');
        expect(text('wish-empty')).toContain('Aucune carte trouvée');
        type('');
    });

    it('explique une liste vide, tout trouve, ou aucune liste', () => {
        window.allWishlistItems = [wish(2, 1)];
        showWishlist(1);
        expect(text('wish-empty')).toContain('Tu as tout trouvé');
        showWishlist(2);
        expect(text('wish-empty')).toContain('Cette liste est vide');
        window.allWishlists = [];
        window.allWishlistItems = [];
        showWishlist(null);
        expect(text('wish-empty')).toContain('Aucune liste de souhaits');
    });
});

describe('mon achat', () => {
    it('additionne les cartes choisies et les garde', () => {
        document.querySelector('[data-wish-pick="sv-1"]').click();
        toggleWishCart('sv-3');
        expect(text('wish-cart-count')).toBe('Mon achat, 2 cartes');
        expect(text('wish-cart-sum')).toBe('17,00€');
        expect(document.querySelectorAll('#wish-cart-fan img').length).toBe(2);
        expect(document.body.classList.contains('has-wish-cart')).toBe(true);
        expect(JSON.parse(localStorage.getItem('wishCart'))).toEqual(['sv-1', 'sv-3']);
    });

    it('montre les cartes sans prix, et se ferme une fois vide', () => {
        toggleWishCart('wish-5');
        openWishCart();
        expect(text('wish-cart-panel')).toContain('Une carte sans prix n\'est pas comptée');
        document.querySelector('#wish-cart-panel [data-wish-pick]').click();
        expect(document.getElementById('wish-cart-overlay').classList.contains('active')).toBe(false);
        expect(document.body.classList.contains('has-wish-cart')).toBe(false);
    });

    it('laisse partir une carte arrivee dans la collection', () => {
        toggleWishCart('sv-1');
        window.allCollectionCards = [{ id: 41, tcgdex_id: 'sv-1' }];
        showWishlist(null);
        expect(getWishCart()).toEqual([]);
    });

    it('resiste a un stockage abime', () => {
        localStorage.setItem('wishCart', '{');
        expect(getWishCart()).toEqual([]);
    });
});
