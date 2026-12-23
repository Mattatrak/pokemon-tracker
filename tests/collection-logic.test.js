import { describe, it, expect, beforeEach } from 'vitest';
// utils.js d'abord : collection.js et collection-recap.js utilisent ses globales dès leur chargement
import { getSetIdFromTcgdexId, normalizeForMatch, getRarityGroupKey, getMarketValueForFinish } from '../modules/utils.js';
import '../modules/card-search.js';
import { getDuplicateGroupKey, getDuplicateCardsWithQuantity, getFilteredSortedCollection } from '../modules/collection.js';
import { computeRecapNetValueData } from '../modules/collection-recap.js';

// Audit 2026-12, lot 7.
describe('getSetIdFromTcgdexId', () => {
    it('retire le numero apres le dernier tiret', () => {
        expect(getSetIdFromTcgdexId('swsh1-025')).toBe('swsh1');
        expect(getSetIdFromTcgdexId('sv04.5-12')).toBe('sv04.5');
        expect(getSetIdFromTcgdexId('2021swsh-25-3')).toBe('2021swsh-25');
        expect(getSetIdFromTcgdexId('base1')).toBe('base1');
        expect(getSetIdFromTcgdexId(null)).toBeNull();
        expect(getSetIdFromTcgdexId('')).toBeNull();
    });
});

describe('normalizeForMatch et getRarityGroupKey', () => {
    it('ignore accents, casse et espaces autour', () => {
        expect(normalizeForMatch('  Évoli Éclatant ')).toBe('evoli eclatant');
        expect(normalizeForMatch(undefined)).toBe('');
    });

    it('regroupe les ecritures d une meme rarete', () => {
        expect(getRarityGroupKey('PEU COMMUNE')).toBe(getRarityGroupKey('Peu Commune'));
        expect(getRarityGroupKey('Rareté Inconnue')).toBe('rarete inconnue');
    });
});

describe('getMarketValueForFinish avec variantes', () => {
    const variant = (type, avg, foil) => ({ type, foil, pricing: avg === undefined ? null : { cardmarket: { avg } } });

    it('prend le prix de la finition demandee', () => {
        const card = { variants_detailed: [variant('Normal', 1), variant('Reverse', 3), variant('Reverse', 9, 'pokeball')] };
        expect(getMarketValueForFinish(card, 'normal')).toBe(1);
        expect(getMarketValueForFinish(card, 'reverse')).toBe(3);
        expect(getMarketValueForFinish(card, 'pokeball')).toBe(9);
    });

    it('se replie sur le reverse, puis le prix general, puis 0', () => {
        const card = { variants_detailed: [variant('Normal', 1), variant('Reverse', 3), variant('Reverse', undefined, 'pokeball')] };
        expect(getMarketValueForFinish(card, 'pokeball')).toBe(3);
        expect(getMarketValueForFinish({ variants_detailed: [], pricing: { cardmarket: { avg: 5 } } }, 'reverse')).toBe(5);
        expect(getMarketValueForFinish({ variants_detailed: [variant('Holo')] }, 'normal')).toBe(0);
    });
});

describe('doublons', () => {
    it('distingue les finitions et se passe de tcgdex_id', () => {
        expect(getDuplicateGroupKey({ tcgdex_id: 'a-1' })).toBe(getDuplicateGroupKey({ tcgdex_id: 'a-1', finish: 'normal' }));
        expect(getDuplicateGroupKey({ tcgdex_id: 'a-1', finish: 'reverse' })).not.toBe(getDuplicateGroupKey({ tcgdex_id: 'a-1' }));
        expect(getDuplicateGroupKey({ name: 'Pikachu', series: 'Base', number: '25' })).toBe('nsn:Pikachu|Base|25|normal');
    });

    it('compte les exemplaires en trop, tous etats confondus', () => {
        const result = getDuplicateCardsWithQuantity([
            { id: 1, tcgdex_id: 'a-1', condition: 'NM', quantity: 2 },
            { id: 2, tcgdex_id: 'a-1', condition: 'LP' },
            { id: 3, tcgdex_id: 'a-1', finish: 'reverse' },
            { id: 4, tcgdex_id: 'a-2', quantity: 1 }
        ]);
        expect(result.map(c => [c.id, c.duplicateQuantity])).toEqual([[1, 2]]);
        expect(getDuplicateCardsWithQuantity(null)).toEqual([]);
    });
});

describe('getFilteredSortedCollection', () => {
    const cards = [
        { id: 1, name: 'Évoli', series: 'Jungle', rarity: 'Commune', condition: 'NM', market_value: 2 },
        { id: 2, name: 'Pikachu', series: 'Base', rarity: 'Rare', condition: 'LP', market_value: null },
        { id: 3, name: 'Dracaufeu', series: 'Base', rarity: 'Rare', condition: 'NM', market_value: 300 }
    ];
    const ids = () => getFilteredSortedCollection().map(c => c.id);

    beforeEach(() => {
        document.body.innerHTML = '<input id="search-collection">';
        window.allCollectionCards = [...cards];
        window.sortColumn = 'value';
        window.sortDirection = 'desc';
        Object.assign(window.collectionFilters, { condition: null, series: null, type: null, illustrator: null, duplicatesOnly: false });
        window.collectionFilters.rarity.clear();
    });

    it('trie par prix, une valeur absente comptant pour 0', () => {
        expect(ids()).toEqual([3, 1, 2]);
        window.sortDirection = 'asc';
        expect(ids()).toEqual([2, 1, 3]);
        expect(window.allCollectionCards.map(c => c.id)).toEqual([1, 2, 3]);
    });

    it('cumule recherche et filtres', () => {
        document.getElementById('search-collection').value = 'base';
        window.collectionFilters.condition = 'NM';
        expect(ids()).toEqual([3]);
        document.getElementById('search-collection').value = 'évo';
        expect(ids()).toEqual([1]);
        document.getElementById('search-collection').value = '';
        window.collectionFilters.condition = null;
        window.collectionFilters.rarity.add(getRarityGroupKey('Rare'));
        expect(ids()).toEqual([3, 2]);
    });
});

describe('computeRecapNetValueData', () => {
    it('ignore les cartes sans prix paye ou sans prix actuel et multiplie par la quantite', () => {
        expect(computeRecapNetValueData([
            { purchase_price: 2, market_value: 5, quantity: 3 },
            { purchase_price: 4, market_value: null },
            { purchase_price: 0, market_value: 100 },
            { market_value: 50 }
        ])).toEqual({ coveredQuantity: 3, coveredMarketValue: 15, coveredPurchaseCost: 6, netValue: 9 });
    });

    it('rend des zeros pour une collection vide', () => {
        expect(computeRecapNetValueData([])).toEqual({ coveredQuantity: 0, coveredMarketValue: 0, coveredPurchaseCost: 0, netValue: 0 });
    });
});
