import { describe, it, expect } from 'vitest';
import { planHistoryBackfill } from '../modules/utils.js';

// Audit 2026-12, lot 6 : enrichissement groupe de l historique de prix.
describe('planHistoryBackfill', () => {
    const now = Date.parse('2026-12-09T12:00:00Z');
    const day = (n) => new Date(now - n * 86400000).toISOString();
    const pricing = { avg1: 10, avg7: 9, avg30: 8 };
    const values = (rows) => rows.map(r => r.market_value);

    it('ajoute les trois reperes a une carte jamais enrichie', () => {
        const rows = planHistoryBackfill({ a: pricing }, [{ tcgdex_id: 'a', recorded_at: day(0) }], now);
        expect(values(rows)).toEqual([10, 9, 8]);
        expect(rows[1].recorded_at).toBe(day(7));
    });

    it('n ajoute que le point d hier quand les anciens existent', () => {
        const rows = planHistoryBackfill({ a: pricing }, [{ tcgdex_id: 'a', recorded_at: day(10) }], now);
        expect(values(rows)).toEqual([10]);
    });

    it('n ajoute rien si tout est la, sans historique, sans prix ou avec des prix nuls', () => {
        const full = [{ tcgdex_id: 'a', recorded_at: day(1) }, { tcgdex_id: 'a', recorded_at: day(10) }];
        expect(planHistoryBackfill({ a: pricing }, full, now)).toEqual([]);
        expect(planHistoryBackfill({ a: pricing, b: null }, [], now)).toEqual([]);
        expect(planHistoryBackfill({ a: { avg1: 0 } }, [{ tcgdex_id: 'a', recorded_at: day(0) }], now)).toEqual([]);
    });
});
