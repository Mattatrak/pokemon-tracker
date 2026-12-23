import { describe, it, expect, vi, beforeEach } from 'vitest';

// Audit 2026-12-23, N6 : cartes vendues ou échangées.
import '../modules/utils.js';
import '../modules/booster-history.js';
import '../modules/booster.js';
import '../modules/finder.js';
import { getExitResult, shareExitPaid, summarizeExits, getExitRoute, renderExits, openCardExit, saveCardExit } from '../modules/exits.js';
import { sanitizeBackup } from '../modules/import-export.js';

const given = [{ card_id: 1, name: 'A', quantity: 2, paid: 3, value: 5 }];
const received = [{ name: 'B', quantity: 1, value: 6 }, { name: 'C', quantity: 1, value: 2 }];

describe('calculs', () => {
    it('gain d une vente et difference d un echange', () => {
        expect(getExitResult({ kind: 'sale', cash: '10.50', given, received: [] })).toEqual({ out: 6, back: 10.5, result: 4.5 });
        expect(getExitResult({ kind: 'trade', cash: 1, given, received })).toEqual({ out: 10, back: 9, result: -1 });
        expect(getExitResult({ kind: 'trade', cash: -1, given, received })).toEqual({ out: 11, back: 8, result: -3 });
    });

    it('reporte le prix paye sur les cartes recues, complement compris', () => {
        expect(shareExitPaid(given, received, 0)).toEqual([4.5, 1.5]);
        expect(shareExitPaid(given, received, 2)).toEqual([3, 1]);
        expect(shareExitPaid(given, received, -2)).toEqual([6, 2]);
        expect(shareExitPaid(given, received, 50)).toEqual([0, 0]);
        expect(shareExitPaid(given, [], 0)).toEqual([]);
    });

    it('ne compte que les ventes dans le gain', () => {
        const sale = { kind: 'sale', cash: 10, given, received: [] };
        expect(summarizeExits([sale, { kind: 'trade', cash: 5, given, received }])).toEqual({ cash: 10, gain: 4, trades: 1 });
    });
});

describe('sauvegarde', () => {
    it('garde les ventes et echanges, lignes nettoyees', () => {
        const row = { created_at: 'x', done_on: '2026-12-24', kind: 'trade', cash: -4 };
        const { cardExits } = sanitizeBackup({ version: 1, cardExits: [{
            ...row, id: 'a', user_id: 'u',
            given: [{ card_id: 1, name: 'A', image: 'https://evil.example/a.png', quantity: 1, x: 1, row: { id: 1, name: 'A', user_id: 'u' } }],
            received: [{ card_id: null, name: 'B' }, { x: 1 }]
        }, { ...row, given: 'x', received: [] }] });
        expect(cardExits).toEqual([{ ...row, given: [{ card_id: 1, name: 'A', quantity: 1, row: { name: 'A' } }], received: [{ card_id: null, name: 'B' }] }]);
    });
});

describe('saisie', () => {
    const go = hash => window.history.replaceState(null, '', hash);
    const click = selector => document.querySelector(selector).click();
    const type = (id, value) => {
        const input = document.getElementById(id);
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    let rpc;
    let updates;

    beforeEach(() => {
        document.body.innerHTML = '<div id="exits-root"></div>';
        updates = [];
        rpc = vi.fn(async (_, args) => ({ error: null, data: {
            id: args.p_id, kind: args.p_kind, done_on: args.p_done_on, cash: args.p_cash, created_at: '2026-12-24T10:00:00Z',
            given: args.p_given.map(line => ({ ...line, name: 'Dracaufeu', paid: 14 })), received: args.p_received
        } }));
        window.supabaseClient = { rpc, from: () => ({ update: value => ({ eq: async () => { updates.push(value); return { error: null }; } }) }) };
        Object.assign(window, {
            allCollectionCards: [
                { id: 1, name: 'Dracaufeu', series: '151', number: '006', quantity: 2, purchase_price: 14, market_value: 18, condition: 'NM' },
                { id: 2, name: '<b>Pikachu', series: '151', number: '025', quantity: 1, purchase_price: 1, market_value: 2, condition: 'NM' }
            ],
            allTcgdexSeries: [], closeCardDetail: vi.fn(), showMessage: vi.fn(), ensureTcgdexSeriesLoaded: async () => {},
            findCatalogueCards: vi.fn(async () => ({ failed: false, cards: [{ id: 's-151', localId: '151', name: 'Mew' }] })),
            fetchSetCardDetail: vi.fn(async ({ id }) => ({ id, localId: '151', name: 'Mew', set: { id: 's', name: '151' }, pricing: { cardmarket: { avg: 9 } } })),
            performCardAdd: vi.fn(async () => ({ row: { id: 77 } })),
            refreshCollection: vi.fn(async () => true), recordValueSnapshot: vi.fn(async () => {})
        });
        vi.spyOn(window.history, 'back').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
        openCardExit(1);
        go('#/ventes/carte/1');
    });

    it('enregistre une vente une seule fois, meme avec un double appui', async () => {
        await renderExits();
        expect(document.getElementById('exit-save').disabled).toBe(false);
        click('[data-delta="1"]');
        type('exit-price', 'abc');
        expect(document.getElementById('exit-save').disabled).toBe(true);
        type('exit-price', '30,5');
        const button = document.getElementById('exit-save');
        await Promise.all([saveCardExit(button), saveCardExit(button)]);
        expect(rpc).toHaveBeenCalledTimes(1);
        expect(rpc.mock.calls[0][1]).toMatchObject({ p_kind: 'sale', p_cash: 30.5, p_given: [{ card_id: 1, quantity: 2, value: 18 }], p_received: [] });
        expect(refreshCollection).toHaveBeenCalled();
    });

    it('garde la saisie et son identifiant quand l enregistrement echoue', async () => {
        await renderExits();
        type('exit-price', '20');
        rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } });
        await saveCardExit(document.getElementById('exit-save'));
        expect(showMessage).toHaveBeenLastCalledWith(expect.stringContaining('script SQL'), 'error');
        expect(document.getElementById('exit-price').value).toBe('20');
        await saveCardExit(document.getElementById('exit-save'));
        expect(rpc.mock.calls[1][1].p_id).toBe(rpc.mock.calls[0][1].p_id);
    });

    it('echange : choisit les cartes, ajoute la carte recue et note son identifiant', async () => {
        await renderExits();
        click('[data-value="trade"]');
        expect(document.getElementById('exit-save').disabled).toBe(true);

        go('#/ventes/donner');
        await renderExits();
        expect(document.querySelectorAll('[data-action="pick-given"]')).toHaveLength(1);
        expect(document.querySelector('#exits-root b')).toBeNull();
        click('[data-action="pick-given"]');

        go('#/ventes/recevoir');
        await renderExits();
        type('exit-search', 'mew');
        await vi.waitFor(() => expect(document.querySelector('[data-action="pick-received"]')).not.toBeNull());
        click('[data-action="pick-received"]');
        await vi.waitFor(() => expect(window.history.back).toHaveBeenCalledTimes(2));

        go('#/ventes/carte/1');
        await renderExits();
        type('exit-cash', '5');
        await saveCardExit(document.getElementById('exit-save'));
        const args = rpc.mock.calls[0][1];
        expect(args.p_given.map(line => line.card_id)).toEqual([1, 2]);
        expect(args).toMatchObject({ p_kind: 'trade', p_cash: 5, p_received: [{ tcgdex_id: 's-151', paid: 10, card_id: null }] });
        expect(performCardAdd.mock.calls[0][1]).toMatchObject({ purchasePrice: 10, quantity: 1, condition: 'NM' });
        expect(updates).toMatchObject([{ received: [{ card_id: 77 }] }]);
    });

    it('lit les etapes dans l adresse', () => {
        const step = hash => { go(hash); return getExitRoute().step; };
        expect(['#/ventes', '#/ventes/carte/4', '#/ventes/donner', '#/ventes/recevoir', '#/ventes/fait', '#/add'].map(step))
            .toEqual(['list', 'form', 'give', 'get', 'done', null]);
    });
});
