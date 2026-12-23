import { describe, it, expect } from 'vitest';
import { summarizePriceMovements } from '../modules/utils.js';

// Audit 2026-12-23, C7 : un seul calcul des variations, dont le total est la somme des lignes.
describe('summarizePriceMovements', () => {
    const DAY = 86400000;
    const now = Date.parse('2026-12-23T12:00:00Z');
    const at = (days) => new Date(now - days * DAY).toISOString();
    const point = (id, days, value) => ({ tcgdex_id: id, market_value: value, recorded_at: at(days) });
    const card = (id, extra) => ({ id: `row-${id}`, tcgdex_id: id, name: id, number: '1', quantity: 1, ...extra });
    const run = (cards, rows, days = 7) => summarizePriceMovements(cards, rows, days * DAY, now);

    it('compare le dernier prix au dernier prix connu avant la periode, dans n importe quel ordre', () => {
        const result = run([card('a')], [point('a', 0, 12), point('a', 9, 5), point('a', 7.5, 10), point('a', 3, 50)]);
        expect(result.movers).toHaveLength(1);
        expect(result.movers[0]).toMatchObject({ id: 'row-a', value: 12, baseline: 10, delta: 2 });
    });

    it('donne un total egal a la somme des lignes, quantites comprises', () => {
        const cards = [card('a', { quantity: 2 }), card('b'), card('a', { id: 'autre-etat', quantity: 1 })];
        const result = run(cards, [point('a', 8, 10), point('a', 0, 11), point('b', 8, 20), point('b', 0, 15)]);
        expect(result.delta).toBeCloseTo(3 * 1 - 5);
        expect(result.movers.map(m => m.id)).toEqual(['row-b', 'row-a']);
        expect(result.baselineTotal).toBeCloseTo(50);
    });

    it('ignore les cartes sans prix assez ancien, les autres finitions, les prix nuls et les points sans date', () => {
        const cards = [card('recente'), card('reverse', { finish: 'reverse' }), card('stable'), card('nul')];
        const result = run(cards, [
            point('recente', 2, 1), point('recente', 0, 9),
            point('reverse', 8, 1), point('reverse', 0, 9),
            point('stable', 8, 4), point('stable', 0, 4.004),
            point('nul', 8, 0), point('nul', 0, 3),
            { tcgdex_id: 'stable', market_value: 99, recorded_at: null }
        ]);
        expect(result.movers).toEqual([]);
        expect(result.currentTotal).toBeCloseTo(4.004);
        expect(run([card('recente')], [point('recente', 2, 1)])).toBeNull();
    });

    it('lit les heures sans fuseau de la base comme des heures UTC', () => {
        const rows = [
            { tcgdex_id: 'a', market_value: 1, recorded_at: '2026-12-22T11:59:00' },
            { tcgdex_id: 'a', market_value: 5, recorded_at: '2026-12-22T12:01:00' },
            { tcgdex_id: 'a', market_value: 6, recorded_at: '2026-12-23T11:00:00.123' }
        ];
        expect(run([card('a')], rows, 1).delta).toBe(5);
    });
});
