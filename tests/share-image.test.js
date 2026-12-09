import { describe, it, expect } from 'vitest';
import '../modules/utils.js';
import { pickTopCards, pickShareCards, listDoubleCards } from '../modules/share-image.js';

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

describe('listDoubleCards', () => {
    const card = (id, quantity, finish = 'normal') => ({ tcgdex_id: id, quantity, finish, market_value: 1, image: 'i' });

    it('additionne les lignes d une meme finition et compte les exemplaires en trop', () => {
        const doubles = listDoubleCards([card('a', 1), card('a', 2), card('b', 1), card('c', 1), card('c', 1, 'reverse'), card('d', 2, 'reverse')]);
        expect(doubles.map(c => [c.tcgdex_id, c.spare])).toEqual([['a', 2], ['d', 1]]);
    });
});

describe('pickShareCards', () => {
    const cards = Array.from({ length: 10 }, (_, i) => ({ tcgdex_id: 'c' + i, market_value: i, image: 'i' }));
    const ids = list => list.map(c => c.tcgdex_id);

    it('garde le choix et son ordre, en ignorant les cartes sorties de la collection', () => {
        expect(ids(pickShareCards(cards, ['c1', 'vendue', 'c8']))).toEqual(['c1', 'c8']);
    });

    it('revient aux plus cheres sans choix valable', () => {
        expect(ids(pickShareCards(cards, []))).toEqual(['c9', 'c8', 'c7', 'c6', 'c5', 'c4']);
        expect(ids(pickShareCards(cards, ['vendue']))[0]).toBe('c9');
    });
});
