import { describe, it, expect } from 'vitest';
import { mergePurchase } from '../modules/utils.js';

// Racheter une carte deja possedee : le nouveau prix d achat etait perdu.
describe('mergePurchase', () => {
    const row = (purchase_price, quantity, acquisition_type = 'achat') => ({ purchase_price, quantity, acquisition_type });
    const buy = (purchasePrice, quantity = 1, acquisitionType = 'achat') => ({ purchasePrice, quantity, acquisitionType });

    it('garde le total depense', () => {
        expect(mergePurchase(row(5, 1), buy(8))).toEqual({ purchase_price: 6.5, acquisition_type: 'achat' });
        const third = mergePurchase(row(5, 2), buy(6));
        expect((third.purchase_price * 3).toFixed(2)).toBe('16.00');
    });

    it('melange booster et achat sans perdre le prix', () => {
        expect(mergePurchase(row(0, 1, 'pack'), buy(8))).toEqual({ purchase_price: 4, acquisition_type: 'achat' });
        expect(mergePurchase(row(8, 1), buy(0, 1, 'pack'))).toEqual({ purchase_price: 4, acquisition_type: 'achat' });
        expect(mergePurchase(row(0, 3, 'pack'), buy(0, 1, 'pack'))).toEqual({ purchase_price: 0, acquisition_type: 'pack' });
    });

    it('accepte une ligne sans prix ni quantite', () => {
        expect(mergePurchase(row(null, null), buy(3)).purchase_price).toBe(1.5);
    });
});
