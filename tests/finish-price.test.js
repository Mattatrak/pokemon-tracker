import { describe, it, expect } from 'vitest';
import { getMarketValueForFinish, extractCardmarketPrice } from '../modules/utils.js';

// Prix par finition, sur la forme réelle des réponses TCGdex.
const price = (avg, holo) => ({ cardmarket: { avg, 'avg-holo': holo } });
const card = {
    pricing: price(0.21, 0.3),
    variants_detailed: [
        { type: 'Normal', pricing: price(0.21, 0.3) },
        { type: 'Reverse', pricing: price(0.21, 0.3) },
        { type: 'Reverse', foil: 'pokeball', pricing: price(null, 1.34) },
        { type: 'Holo', foil: 'cosmos', pricing: price(4.04, null) }
    ]
};

describe('prix par finition', () => {
    it.each([['normal', 0.21], ['reverse', 0.3], ['pokeball', 1.34], ['cosmos', 4.04]])('%s', (finish, expected) => {
        expect(getMarketValueForFinish(card, finish)).toBe(expected);
        expect(extractCardmarketPrice(card, finish)).toBe(expected);
    });

    it('garde le prix de base d une carte holo, pas celui de sa reverse', () => {
        const holo = { pricing: price(2.53, 8.49), variants_detailed: [{ type: 'Holo', pricing: price(2.53, 8.49) }, { type: 'Reverse', pricing: price(2.53, 8.49) }] };
        expect(extractCardmarketPrice(holo)).toBe(2.53);
        expect(extractCardmarketPrice(holo, 'reverse')).toBe(8.49);
    });

    it('prend le prix normal quand la version brillante n a pas de moyenne, et rien sans aucun prix', () => {
        expect(extractCardmarketPrice({ pricing: price(5, 0) }, 'reverse')).toBe(5);
        expect(extractCardmarketPrice({ pricing: price(0, null) }, 'reverse')).toBeNull();
        expect(extractCardmarketPrice({ status: 404 }, 'reverse')).toBeNull();
    });
});
