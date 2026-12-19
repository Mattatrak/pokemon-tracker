import { describe, it, expect } from 'vitest';
// Effet de bord : sortCatalogueCards appelle getSetIdFromTcgdexId, normalizeForMatch et RARITY_* (utils.js)
// comme références globales.
import '../modules/utils.js';

// jsdom n'a pas matchMedia, que cards.js lit au chargement (taille de page du catalogue).
window.matchMedia = window.matchMedia || (() => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
const { sortCatalogueCards } = await import('../modules/cards.js');

const ids = cards => cards.map(c => c.id);
const priced = (id, localId, avg, extra = {}) => ({ id, localId, name: id, pricing: avg == null ? undefined : { cardmarket: { avg } }, ...extra });

describe('sortCatalogueCards : par identifiant (sans fiche complète)', () => {
    it('regroupe par set puis ordonne les numéros de façon naturelle', () => {
        const briefs = [
            { id: 'sv03-10', localId: '10' },
            { id: 'base1-4', localId: '4' },
            { id: 'sv03-2', localId: '2' },
            { id: 'base1-25', localId: '25' }
        ];
        expect(ids(sortCatalogueCards(briefs, 'set-asc'))).toEqual(['base1-4', 'base1-25', 'sv03-2', 'sv03-10']);
    });

    it('ne modifie pas le tableau reçu', () => {
        const briefs = [{ id: 'sv03-2', localId: '2' }, { id: 'base1-4', localId: '4' }];
        sortCatalogueCards(briefs, 'set-asc');
        expect(briefs[0].id).toBe('sv03-2');
    });
});

describe('sortCatalogueCards : date de sortie', () => {
    const ranks = new Map([['base1', 0], ['swsh1', 131], ['sv03', 162]]);
    const cards = [
        { id: 'sv03-5', localId: '5' },
        { id: 'base1-4', localId: '4' },
        { id: 'inconnu-1', localId: '1' },
        { id: 'swsh1-1', localId: '1' },
        { id: 'sv03-2', localId: '2' }
    ];

    it('récentes d\'abord, numéros croissants dans un set, sets inconnus en dernier', () => {
        expect(ids(sortCatalogueCards(cards, 'recent-desc', ranks))).toEqual(['sv03-2', 'sv03-5', 'swsh1-1', 'base1-4', 'inconnu-1']);
    });

    it('anciennes d\'abord, sets inconnus toujours en dernier', () => {
        expect(ids(sortCatalogueCards(cards, 'old-asc', ranks))).toEqual(['base1-4', 'swsh1-1', 'sv03-2', 'sv03-5', 'inconnu-1']);
    });

    it('sans liste de sets (requête échouée), retombe sur l\'ordre des identifiants', () => {
        expect(ids(sortCatalogueCards(cards, 'recent-desc'))).toEqual(ids(sortCatalogueCards(cards, 'set-asc')));
    });
});

describe('sortCatalogueCards : prix', () => {
    const cards = [priced('a-1', '1', 5), priced('a-2', '2', null), priced('a-3', '3', 50), priced('a-4', '4', 0.4)];

    it('haut vers bas : les cartes sans prix finissent en dernier', () => {
        expect(ids(sortCatalogueCards(cards, 'price-desc'))).toEqual(['a-3', 'a-1', 'a-4', 'a-2']);
    });

    it('bas vers haut : une carte sans prix n\'est pas « la moins chère », elle reste en dernier', () => {
        expect(ids(sortCatalogueCards(cards, 'price-asc'))).toEqual(['a-4', 'a-1', 'a-3', 'a-2']);
    });
});

describe('sortCatalogueCards : rareté et nom', () => {
    it('plus rare d\'abord, rareté inconnue en dernier, prix en départage', () => {
        const cards = [
            priced('a-1', '1', 1, { rarity: 'Commune' }),
            priced('a-2', '2', 9, { rarity: 'Ultra Rare' }),
            priced('a-3', '3', 2, { rarity: 'N/A' }),
            priced('a-4', '4', 4, { rarity: 'Ultra Rare' })
        ];
        expect(ids(sortCatalogueCards(cards, 'rarity-desc'))).toEqual(['a-2', 'a-4', 'a-1', 'a-3']);
    });

    it('une promo n\'est pas classée comme la plus rare : elle va avec les raretés inconnues', () => {
        const cards = [
            priced('a-1', '1', 50, { rarity: 'Promo' }),
            priced('a-2', '2', 1, { rarity: 'Commune' })
        ];
        expect(ids(sortCatalogueCards(cards, 'rarity-desc'))).toEqual(['a-2', 'a-1']);
    });

    it('nom A vers Z', () => {
        const cards = [{ id: 'x-1', name: 'Roucool' }, { id: 'x-2', name: 'Abra' }];
        expect(ids(sortCatalogueCards(cards, 'name-asc'))).toEqual(['x-2', 'x-1']);
    });
});
