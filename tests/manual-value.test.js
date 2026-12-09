import { describe, it, expect } from 'vitest';
import { getCardValue } from '../modules/utils.js';
import { sanitizeBackup, normalizeCsvRow } from '../modules/import-export.js';

// Prix manuel "ma valeur".
describe('getCardValue', () => {
    it('prefere le prix saisi a la main, sinon celui de TCGdex', () => {
        expect(getCardValue({ market_value: 5, manual_value: 12 })).toBe(12);
        expect(getCardValue({ market_value: 5, manual_value: '12.50' })).toBe(12.5);
        expect(getCardValue({ market_value: 5, manual_value: null })).toBe(5);
        expect(getCardValue({ market_value: 5, manual_value: 0 })).toBe(5);
        expect(getCardValue({ market_value: null })).toBe(0);
    });
});

describe('prix manuel dans la sauvegarde et le CSV', () => {
    it('ecarte a la restauration une valeur refusee par la base', () => {
        const restore = (manual_value) => sanitizeBackup({ version: 1, cards: [{ name: 'a', manual_value }] }).cards[0];
        expect(restore(7).manual_value).toBe(7);
        for (const bad of [0, -1, 100000, 'abc', null]) expect(restore(bad).manual_value ?? null).toBeNull();
    });

    it('lit la colonne Ma valeur avec une virgule', () => {
        expect(normalizeCsvRow({ Nom: 'a', 'Ma valeur (€)': '3,50' }).manualValue).toBe(3.5);
        expect(normalizeCsvRow({ Nom: 'a', 'Ma valeur': '' }).manualValue).toBeNull();
        expect(normalizeCsvRow({ Nom: 'a', 'Valeur marché (€)': '9.00' }).manualValue).toBeNull();
    });
});
