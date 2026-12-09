import { describe, it, expect, afterEach } from 'vitest';
import { fetchPriceHistory } from '../modules/utils.js';

// Supabase plafonne chaque réponse à 1000 lignes : l'historique doit être lu en entier.
function fakeClient(rowsPerCard, calls, failAt) {
    return {
        from: () => {
            const q = {
                select: () => q,
                in: (_, ids) => { q.ids = ids; return q; },
                gte: (_, value) => { q.since = value; return q; },
                lte: () => q,
                order: () => q,
                range: async (from, to) => {
                    calls.push({ ids: q.ids.length, from, since: q.since });
                    if (failAt === calls.length) return { data: null, error: new Error('panne') };
                    const all = q.ids.flatMap(id => Array.from({ length: rowsPerCard }, (_, i) => ({ tcgdex_id: id, n: i })));
                    return { data: all.slice(from, to + 1), error: null };
                }
            };
            return q;
        }
    };
}

describe('fetchPriceHistory', () => {
    afterEach(() => { delete window.supabaseClient; });
    const ids = Array.from({ length: 250 }, (_, i) => 'c' + i);

    it('lit toutes les pages, par paquets de 100 cartes', async () => {
        const calls = [];
        window.supabaseClient = fakeClient(30, calls);
        const { data, error } = await fetchPriceHistory(ids, { since: '2026-01-01' });
        expect(error).toBeNull();
        expect(data).toHaveLength(7500);
        expect(new Set(data.map(r => r.tcgdex_id)).size).toBe(250);
        expect(calls.every(c => c.ids <= 100 && c.since === '2026-01-01')).toBe(true);
        expect(calls).toHaveLength(4 + 4 + 2);
    });

    it('renvoie une erreur plutot qu un historique partiel', async () => {
        window.supabaseClient = fakeClient(30, [], 3);
        const { data, error } = await fetchPriceHistory(ids);
        expect(data).toBeNull();
        expect(error.message).toBe('panne');
    });
});
