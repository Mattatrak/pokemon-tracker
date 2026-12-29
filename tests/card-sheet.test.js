import { describe, it, expect, beforeEach, vi } from 'vitest';
import '../modules/utils.js';
import { buildSetShelf, buildCollectionShelf, buildCardSheetHtml, buildMissingSheetHtml } from '../modules/card-sheet.js';

const inSet = (n, more = {}) => ({ id: `sv-${n}`, localId: String(n), name: `Carte ${n}`, image: `https://img/${n}`, ...more });
const owned = (n, more = {}) => ({ id: n * 10, tcgdex_id: `sv-${n}`, number: String(n), name: `Carte ${n}`, image: `https://moi/${n}.jpg`, ...more });
const draw = html => { document.body.innerHTML = html; return document.body; };

beforeEach(() => {
    window.favoriteStarHtml = () => '';
    window.getCardLandingSheenHtml = () => '';
    window.getGridNoImageHtml = () => '<i class="noimg"></i>';
    window.getSeriesLogoUrl = () => 'https://moi/logo.webp';
    window.getModalUploadPlaceholder = () => '<i class="upload"></i>';
    window.allWishlistItems = [];
});

describe('etagere de la collection', () => {
    const all = [owned(3), owned(1), owned(2)];

    it('suit le tri et les filtres de Ma Collection', () => {
        expect(buildCollectionShelf([all[2], all[0]], all, 20).map(c => c.rowId)).toEqual([20, 30]);
    });

    it('montre toute la collection si la carte ouverte ne passe pas les filtres', () => {
        expect(buildCollectionShelf([all[2]], all, 10)).toHaveLength(3);
    });
});

describe('etagere du set', () => {
    it('garde l ordre du set et repere les manquantes', () => {
        const shelf = buildSetShelf([inSet(1), inSet(2), inSet(3)], [owned(2)]);
        expect(shelf.map(c => [c.number, !c.missing])).toEqual([['1', false], ['2', true], ['3', false]]);
        expect(shelf[0].image).toBe('https://img/1/low.webp');
        expect(shelf[1].image).toBe('https://moi/2.jpg');
    });

    it('ne compte qu une fois une carte possedee en deux finitions', () => {
        const shelf = buildSetShelf([inSet(1)], [owned(1), owned(1, { id: 11, finish: 'reverse' })]);
        expect(shelf).toHaveLength(1);
    });

    it('sans liste du set, montre les cartes possedees dans l ordre', () => {
        const shelf = buildSetShelf(null, [owned(12), owned(3)]);
        expect(shelf.map(c => c.number)).toEqual(['3', '12']);
        expect(shelf.every(c => !c.missing)).toBe(true);
    });
});

describe('fiche d une carte possedee', () => {
    const card = { ...owned(4), series: '151', rarity: 'Rare', condition: 'NM', type: 'Feu', market_value: 20, purchase_price: 12, acquisition_type: 'achat', date_added: '19/12/2026', illustrator: "Ken O'Hara" };

    it('montre prix, etat, finition, numero et illustrateur', () => {
        const text = draw(buildCardSheetHtml(card)).textContent;
        for (const part of ['Carte 4', '151', 'Neuf (NM)', 'Normale', 'Prix payé', "Ken O'Hara", '19/12/2026', 'Feu', 'Rare']) expect(text).toContain(part);
    });

    it('n affiche pas de prix paye pour une carte de booster', () => {
        const body = draw(buildCardSheetHtml({ ...card, acquisition_type: 'pack' }));
        expect(body.textContent).toContain('Dans un booster');
        expect(body.querySelector('#card-detail-paid-label')).toBeNull();
    });

    it('distingue ma valeur du prix Cardmarket', () => {
        const text = draw(buildCardSheetHtml({ ...card, manual_value: 50 })).textContent;
        expect(text).toContain('Ma valeur');
        expect(text).toContain('Cardmarket :');
    });

    it('protege les textes et l appel a l illustrateur', () => {
        const filter = vi.fn();
        window.filterCollectionByIllustrator = filter;
        const body = draw(buildCardSheetHtml({ ...card, name: '<img id="x">', notes: '<b id="y">', illustrator: `A" onclick="z" 'B\\` }));
        expect(body.querySelector('#x, #y')).toBeNull();
        new Function(body.querySelector('.illustrator-link').getAttribute('onclick'))();
        expect(filter).toHaveBeenCalledWith(`A" onclick="z" 'B\\`);
    });

    it('propose le logo et le symbole seulement s ils manquent, et une image si elle manque', () => {
        const full = draw(buildCardSheetHtml({ ...card, series_logo: 'a', series_symbol: 'b' }));
        expect(full.querySelector('input[type=file]')).toBeNull();
        const bare = draw(buildCardSheetHtml({ ...card, image: '' }));
        expect(bare.querySelectorAll('input[type=file]')).toHaveLength(2);
        expect(bare.querySelector('.upload')).not.toBeNull();
    });
});

describe('fiche d une carte manquante', () => {
    const detail = inSet(5, { set: { name: '151' }, rarity: 'Rare', types: ['Eau'], pricing: { cardmarket: { avg: 8.5 } } });

    it('attend la fiche complete avant de permettre l ajout', () => {
        expect(draw(buildMissingSheetHtml(inSet(5))).querySelector('.is-main').disabled).toBe(true);
        expect(draw(buildMissingSheetHtml(detail)).querySelector('.is-main').disabled).toBe(false);
    });

    it('indique une carte deja souhaitee', () => {
        window.allWishlistItems = [{ tcgdex_id: 'sv-5' }];
        const button = draw(buildMissingSheetHtml(detail)).querySelector('#sheet-wish-btn');
        expect(button.disabled).toBe(true);
        expect(button.textContent).toBe('Dans tes souhaits');
    });

    it('sans prix connu, n affiche ni zero ni courbe', () => {
        const body = draw(buildMissingSheetHtml({ ...detail, pricing: null }));
        expect(body.querySelector('.sheet-value, canvas')).toBeNull();
    });
});
