import { describe, it, expect } from 'vitest';
import '../modules/utils.js';
import { buildWishlistPriceSignals } from '../modules/wishlist.js';

// Audit 2026-12, lot 7 : badges "prix bas / prix élevé" de la liste de souhaits.
const DAY = 86400000;
const now = Date.parse('2026-12-09T12:00:00Z');
// Du plus récent au plus ancien, comme la requête de l'application : prices[0] est le prix actuel
const rows = (prices, stepDays = 5) => prices.map((price, i) => ({ tcgdex_id: 'a', market_value: price, recorded_at: new Date(now - i * stepDays * DAY).toISOString() }));
const signal = (prices, stepDays) => buildWishlistPriceSignals(rows(prices, stepDays)).a;

describe('buildWishlistPriceSignals', () => {
    it('ne signale rien sans assez de recul', () => {
        expect(signal([5, 10])).toBeUndefined();
        expect(signal([5, 10, 0, null])).toBeUndefined();
        expect(signal([5, 10, 8], 2)).toBeUndefined(); // 4 jours seulement
        expect(signal([7, 7, 7])).toBeUndefined(); // prix constant
    });

    it('signale les 10 % du bas et du haut de la fourchette, bornes comprises', () => {
        expect(signal([11, 20, 10])).toMatchObject({ type: 'low', count: 3, spreadDays: 10 });
        expect(signal([19, 20, 10])).toMatchObject({ type: 'high' });
        expect(signal([11.5, 20, 10])).toBeUndefined();
        expect(signal([18.5, 20, 10])).toBeUndefined();
    });

    it('ne parle de 30 jours que si la periode les couvre presque', () => {
        expect(signal([10, 15, 20]).wording).not.toContain('30 derniers jours');
        expect(signal([10, 15, 20], 13).wording).toContain('30 derniers jours');
    });
});
