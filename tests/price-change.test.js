import { describe, it, expect } from 'vitest';
import { describePriceChange, formatPercentChange } from '../modules/utils.js';

// Audit 2026-12-23, C12 : une variation nulle n est ni une hausse ni une baisse.
describe('affichage des variations', () => {
    it('distingue hausse, baisse et stable', () => {
        expect(describePriceChange(1.5)).toEqual({ trend: 'positive', text: '+1,50€' });
        expect(describePriceChange(-0.08)).toEqual({ trend: 'negative', text: '-0,08€' });
        [0, -0, 0.004, -0.004, 1e-13].forEach(d => expect(describePriceChange(d)).toEqual({ trend: 'neutral', text: 'stable' }));
    });

    it('n ecrit pas un pourcentage qui s arrondit a zero', () => {
        expect(formatPercentChange(2.34, 1)).toBe('+2.3%');
        expect(formatPercentChange(-2.34, 1)).toBe('-2.3%');
        expect(formatPercentChange(-0.004, 2)).toBe('');
    });
});
