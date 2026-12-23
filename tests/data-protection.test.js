import { describe, it, expect } from 'vitest';
import { extractCardmarketPrice } from '../modules/utils.js';
import { sanitizeBackup } from '../modules/import-export.js';

// Audit 2026-12, lot 2 : protection des donnees.
describe('extractCardmarketPrice', () => {
    it('renvoie le prix moyen, ou le prix holo en repli', () => {
        expect(extractCardmarketPrice({ pricing: { cardmarket: { avg: 3.5 } } })).toBe(3.5);
        expect(extractCardmarketPrice({ pricing: { cardmarket: { avg: 0, 'avg-holo': 7 } } })).toBe(7);
    });

    it('renvoie null (jamais 0) quand il n y a pas de prix exploitable', () => {
        expect(extractCardmarketPrice({ status: 404 })).toBeNull();
        expect(extractCardmarketPrice({})).toBeNull();
        expect(extractCardmarketPrice(null)).toBeNull();
        expect(extractCardmarketPrice({ pricing: { cardmarket: { avg: null, 'avg-holo': 0 } } })).toBeNull();
        expect(extractCardmarketPrice({ pricing: { cardmarket: { avg: '3' } } })).toBeNull();
    });
});

describe('sanitizeBackup', () => {
    const base = (over = {}) => ({ version: 1, ...over });

    it('refuse un fichier qui n est pas une sauvegarde', () => {
        expect(() => sanitizeBackup(null)).toThrow();
        expect(() => sanitizeBackup([])).toThrow();
        expect(() => sanitizeBackup({ cards: [] })).toThrow();
        expect(() => sanitizeBackup(base({ cards: 'x' }))).toThrow();
    });

    it('ecarte les colonnes inconnues, les identifiants et les valeurs hostiles', () => {
        const { cards } = sanitizeBackup(base({
            cards: [{
                id: 1, user_id: 'u', is_admin: true, name: 'Pikachu', number: '<img src=x>',
                cardmarket_id: '1" onx="', image: 'https://evil.example/a.png', quantity: '3', market_value: -4
            }]
        }));
        expect(cards).toEqual([{ name: 'Pikachu', quantity: 3 }]);
    });

    it('garde les valeurs legitimes et rejette les lignes incompletes', () => {
        const result = sanitizeBackup(base({
            cards: [{ name: 'Farfetch\'d', number: 'TG01', image: 'https://assets.tcgdex.net/fr/x/1', finish: 'Pokéball' }, { series: 'x' }],
            wishlists: [{ id: 4, name: 'A', color: '#E8A93B' }]
        }));
        expect(result.cards[0]).toEqual({ name: 'Farfetch\'d', number: 'TG01', image: 'https://assets.tcgdex.net/fr/x/1', finish: 'Pokéball' });
        expect(result.wishlists).toEqual([{ id: 4, name: 'A', color: '#E8A93B' }]);
        expect(result.rejected).toBe(1);
    });

    it('garde les ouvertures de boosters, cartes nettoyees une par une', () => {
        const row = { opened_at: '2026-12-24T10:00:00Z', set_id: 'sv03.5', source: 'etb', product_id: 'x', value: 3 };
        const { boosterOpenings, rejected } = sanitizeBackup(base({
            boosterOpenings: [
                { ...row, id: 'a', user_id: 'u', cards: [{ id: 'sv03.5-1', name: 'A', image: 'https://evil.example/a.png', quantity: 2, x: 1 }, { name: 'sans id' }, null] },
                { ...row, cards: 'x' }
            ]
        }));
        const { product_id, ...kept } = row;
        expect(boosterOpenings).toEqual([{ ...kept, cards: [{ id: 'sv03.5-1', name: 'A', quantity: 2 }] }]);
        expect(rejected).toBe(1);
    });

    it('ignore l historique de prix partage', () => {
        const result = sanitizeBackup(base({ cardPriceHistory: [{ tcgdex_id: 'a', market_value: 1 }] }));
        expect(result.cardPriceHistory).toBeUndefined();
    });
});
