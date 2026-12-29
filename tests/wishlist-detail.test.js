import { describe, it, expect, beforeEach } from 'vitest';
import '../modules/utils.js';
import '../modules/card-sheet.js';
import { buildWishSheetHtml, getWishShelf } from '../modules/wishlist-detail.js';

const wish = (id, more = {}) => ({ id, tcgdex_id: `sv-${id}`, name: `Carte ${id}`, number: String(id), series: '151', rarity: 'Rare', image: `https://moi/${id}.jpg`, wishlist_id: 1, created_at: '2026-12-19T12:00:00Z', ...more });
const draw = item => { document.body.innerHTML = buildWishSheetHtml(item); return document.body; };

beforeEach(() => {
    window.favoriteStarHtml = () => '';
    window.getCardLandingSheenHtml = () => '';
    window.getSeriesLogoUrl = () => 'https://moi/logo.webp';
    window.allWishlists = [{ id: 1, name: 'Envies', icon: '⭐' }, { id: 2, name: 'Noël <b>', icon: '🎁' }];
    window.allWishlistItems = [wish(1), wish(2, { wishlist_id: 2 }), wish(3)];
    window.allCollectionCards = [];
    window.wishlistPriceMap = { 'sv-1': 12 };
    window.wishlistPriceSignalMap = { 'sv-1': { type: 'low', wording: 'Prix bas' } };
    document.body.innerHTML = '';
});

describe('fiche d un souhait', () => {
    it('montre prix, signal, liste, logo et propose de l ajouter', () => {
        const body = draw(allWishlistItems[0]);
        for (const part of ['Carte 1', '151', 'Prix bas', 'Envies', 'Rare', 'Pas encore dans ta collection']) expect(body.textContent).toContain(part);
        expect(body.querySelector('.modal-series-seal').src).toBe('https://moi/logo.webp');
        expect(body.querySelector('.is-main').getAttribute('onclick')).toBe('addWishedCard(1)');
    });

    it('ne propose que les autres listes, noms proteges', () => {
        const moves = [...draw(allWishlistItems[0]).querySelectorAll('.sheet-menu button:not(.is-danger)')];
        expect(moves.map(el => el.textContent)).toEqual(['Déplacer vers 🎁 Noël <b>']);
        expect(moves[0].getAttribute('onclick')).toBe('moveWish(1, 2)');
    });

    it('mene a la carte quand elle est deja dans la collection, sans signal de prix', () => {
        window.allCollectionCards = [{ id: 40, tcgdex_id: 'sv-1' }];
        const body = draw(allWishlistItems[0]);
        expect(body.textContent).toContain('Déjà dans ta collection');
        expect(body.textContent).not.toContain('Prix bas');
        expect(body.querySelector('.is-main').getAttribute('onclick')).toContain('renderCardDetail(40');
    });
});

describe('etagere des souhaits', () => {
    it('sans la page Souhaits, montre toutes les listes dans l ordre', () => {
        window.allCollectionCards = [{ id: 40, tcgdex_id: 'sv-3' }];
        expect(getWishShelf().map(item => [item.wishId, item.owned])).toEqual([[1, false], [3, true], [2, false]]);
    });
});
