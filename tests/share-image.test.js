import { describe, it, expect } from 'vitest';
import '../modules/utils.js';
import { pickTopCards } from '../modules/share-image.js';

describe('pickTopCards', () => {
    const card = (id, value, extra = {}) => ({ tcgdex_id: id, market_value: value, image: 'i', ...extra });

    it('prend les plus cheres, une seule fois chacune, prix manuel compris', () => {
        const cards = [card('a', 1), card('b', 5), card('b', 9, { finish: 'reverse' }), card('c', 2, { manual_value: 50 }), card('d', 100, { image: '' })];
        expect(pickTopCards(cards, 3).map(c => [c.tcgdex_id, c.market_value])).toEqual([['c', 2], ['b', 9], ['a', 1]]);
    });

    it('se limite au nombre demande sans modifier la collection', () => {
        const cards = Array.from({ length: 10 }, (_, i) => card('c' + i, i));
        expect(pickTopCards(cards)).toHaveLength(6);
        expect(cards[0].tcgdex_id).toBe('c0');
        expect(pickTopCards([])).toEqual([]);
    });
});
