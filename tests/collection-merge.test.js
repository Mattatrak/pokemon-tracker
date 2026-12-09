import { describe, it, expect } from 'vitest';
import { mergeCollectionRows } from '../modules/utils.js';

// Audit 2026-12, lot 6 : mise à jour locale de la collection après une écriture.
describe('mergeCollectionRows', () => {
    const card = (id, day, extra = {}) => ({ id, created_at: `2026-01-0${day}T12:00:00+00:00`, quantity: 1, ...extra });
    const cards = [card(3, 3), card(2, 2, { series_logo: 'logo' }), card(1, 1)];
    const ids = (list) => list.map(c => c.id);

    it('remplace une ligne en gardant le logo complete en memoire', () => {
        const result = mergeCollectionRows(cards, [card(2, 2, { quantity: 4, series_logo: null })]);
        expect(ids(result)).toEqual([3, 2, 1]);
        expect(result[1]).toMatchObject({ quantity: 4, series_logo: 'logo' });
    });

    it('place un ajout et une date modifiee au bon rang', () => {
        expect(ids(mergeCollectionRows(cards, [card(4, 4)]))).toEqual([4, 3, 2, 1]);
        expect(ids(mergeCollectionRows(cards, [card(1, 5)]))).toEqual([1, 3, 2]);
        expect(ids(mergeCollectionRows(cards, [card(5, 2)]))).toEqual([3, 5, 2, 1]);
    });

    it('retire les cartes supprimees sans modifier le tableau d origine', () => {
        expect(ids(mergeCollectionRows(cards, [], [3, 1]))).toEqual([2]);
        expect(ids(cards)).toEqual([3, 2, 1]);
    });
});
