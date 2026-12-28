import { describe, it, expect } from 'vitest';
import { computeMonthlyTotals, computeTypeBreakdown, getMonthKey, listMonthKeys } from '../modules/utils.js';
import '../modules/card-search.js';
import '../modules/collection.js';
import { computeRecapTimelineMonths } from '../modules/collection-recap.js';

// Audit 2026-12-23, C8 : les mois sont calcules depuis les cartes, comme les totaux de la collection.
describe('totaux par mois', () => {
    const cards = [
        { id: 1, created_at: '2026-12-10T12:00:00Z', purchase_price: 100, market_value: 90, quantity: 1, rarity: 'Ultra Rare' },
        { id: 2, created_at: '2026-12-02T12:00:00Z', purchase_price: 0.5, market_value: 1, quantity: 3, rarity: 'Commune' },
        { id: 3, created_at: '2026-08-15T12:00:00Z', purchase_price: null, market_value: 5, manual_value: 8, rarity: 'Ultra Rare' },
        { id: 4, created_at: null, purchase_price: 7, market_value: 7, quantity: 1, rarity: 'Ultra Rare' }
    ];

    it('additionne cartes, depenses et valeur, du plus ancien au plus recent', () => {
        expect([...computeMonthlyTotals(cards).entries()]).toEqual([
            ['2026-08', { cards: 1, spent: 0, value: 8 }],
            ['2026-12', { cards: 4, spent: 101.5, value: 93 }]
        ]);
    });

    it('donne le meme montant dans le recap, communes comprises meme si elles ne sont pas listees', () => {
        const [december, august] = computeRecapTimelineMonths(cards);
        expect(december).toMatchObject({ year: 2026, monthIndex: 11, totalCards: 4, totalSpent: 101.5 });
        expect(december.cards.map(c => c.id)).toEqual([1]);
        expect(august.totalSpent).toBe(0);
    });

    it('liste tous les mois sans en sauter, d une annee a l autre', () => {
        expect(listMonthKeys('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
        expect(listMonthKeys('2026-12', '2026-12')).toEqual(['2026-12']);
    });

    it('ignore une date absente ou illisible', () => {
        expect(getMonthKey(null)).toBeNull();
        expect(getMonthKey('n importe quoi')).toBeNull();
    });
});

describe('repartition par type', () => {
    it('compte toutes les cartes, celles sans type a part et en dernier', () => {
        const cards = [{ type: 'Feu', quantity: 2 }, { type: 'Eau' }, { type: 'N/A', quantity: 3 }, { type: null }];
        expect(computeTypeBreakdown(cards)).toEqual({
            total: 7,
            rows: [{ label: 'Feu', count: 2 }, { label: 'Eau', count: 1 }, { label: 'Sans type', count: 4, other: true }]
        });
    });

    it('regroupe les types les plus rares au lieu de les cacher', () => {
        const cards = ['A', 'B', 'C', 'D'].map((type, i) => ({ type, quantity: 10 - i }));
        const { rows, total } = computeTypeBreakdown(cards, 3);
        expect(rows).toEqual([{ label: 'A', count: 10 }, { label: 'B', count: 9 }, { label: 'Autres', count: 15, other: true }]);
        expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(total);
    });

    it('reste vide sans carte', () => {
        expect(computeTypeBreakdown([])).toEqual({ total: 0, rows: [] });
    });
});
