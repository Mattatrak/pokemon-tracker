import { describe, it, expect, beforeEach } from 'vitest';
import '../modules/utils.js';
import '../modules/card-sheet.js';
import { buildPublicCardHtml, buildPublicWishHtml } from '../modules/public-profile.js';

const card = { id: 7, tcgdex_id: 'sv-7', name: 'Mew', series: '151', number: '7', rarity: 'Rare', type: 'Psy', condition: 'LP', finish: 'reverse', quantity: 2, market_value: 5, image: 'https://img/7', illustrator: 'Mizue' };
const draw = html => { document.body.innerHTML = html; return document.body; };

beforeEach(() => {
    window.getCardLandingSheenHtml = () => '';
    window.getGridNoImageHtml = () => '';
    window.getSeriesLogoUrl = () => '';
    window.favoriteStarHtml = () => '<i class="star"></i>';
    window.currentUserProfile = null;
    window.allWishlistItems = [];
});

describe('fiche d une carte d un autre collectionneur', () => {
    it('montre ses infos sans rien pouvoir modifier', () => {
        const body = draw(buildPublicCardHtml(card));
        for (const part of ['Mew', '151', 'Très bon (LP)', 'Reverse', '2 exemplaires', 'Psy', 'Mizue']) expect(body.textContent).toContain(part);
        expect(body.textContent).not.toContain('Modifier');
        expect(body.querySelector('.star, .sheet-more, .qty-stepper')).toBeNull();
        expect(body.querySelector('#sheet-wish-btn').getAttribute('onclick')).toBe("wishPublicCard('card-7')");
    });

    it('signale une carte deja dans mes souhaits', () => {
        window.allWishlistItems = [{ tcgdex_id: 'sv-7' }];
        expect(draw(buildPublicCardHtml(card)).querySelector('#sheet-wish-btn').disabled).toBe(true);
    });

    it('protege tous les textes venus de l autre compte', () => {
        const evil = '<img src=x class="evil">"\'';
        const all = Object.fromEntries(['name', 'series', 'number', 'rarity', 'type', 'condition', 'finish', 'illustrator', 'image', 'series_logo', 'cardmarket_id'].map(key => [key, evil]));
        expect(draw(buildPublicCardHtml({ ...card, ...all })).querySelector('.evil')).toBeNull();
        expect(draw(buildPublicWishHtml({ id: 1, tcgdex_id: `sv-${evil}`, ...all })).querySelector('.evil')).toBeNull();
    });
});

describe('fiche d un souhait d un autre collectionneur', () => {
    it('retrouve le numero dans l identifiant', () => {
        const body = draw(buildPublicWishHtml({ id: 3, tcgdex_id: 'sv03.5-151', name: 'Mew-ex', series: '151' }));
        expect(body.querySelector('.sheet-origin').textContent).toContain('151');
        expect(body.textContent).toContain('Prix non disponible');
        expect(body.querySelector('#sheet-wish-btn').getAttribute('onclick')).toBe("wishPublicCard('wish-3')");
    });
});
