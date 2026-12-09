import { describe, it, expect } from 'vitest';
import '../modules/utils.js';
import { computeRoiCandidates } from '../modules/stats-render.js';
import { computeRecapNetValueData } from '../modules/collection-recap.js';

// Un prix absent (0) ne doit pas passer pour une perte de 100 %.
const cards = [
    { id: 1, purchase_price: 2, market_value: 3, quantity: 1 },
    { id: 2, purchase_price: 10, market_value: 0, quantity: 2 },
    { id: 3, purchase_price: 10, market_value: null },
    { id: 4, purchase_price: 10, market_value: 0, manual_value: 12 }
];

describe('cartes sans prix actuel', () => {
    it('sont absentes des hausses et des baisses', () => {
        window.allCollectionCards = cards;
        expect(computeRoiCandidates().map(c => c.id)).toEqual([1, 4]);
    });

    it('ne comptent pas dans la plus ou moins-value du recapitulatif', () => {
        expect(computeRecapNetValueData(cards)).toEqual({ coveredQuantity: 2, coveredMarketValue: 15, coveredPurchaseCost: 12, netValue: 3 });
    });
});
