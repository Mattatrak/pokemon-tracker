import { describe, it, expect, vi, beforeEach } from 'vitest';

// Audit 2026-12-23, A2/N1 : mode « J'ouvre un booster ».
vi.hoisted(() => { globalThis.supabaseClient = {}; });
import '../modules/utils.js';
import { getBoosterPaid, getStartedBoosterProducts, summarizeBoosterOpenings, parseBoosterPrice, boosterOriginColumns } from '../modules/booster-history.js';
import { matchBoosterCards, computeBoosterRecap, getRecentBoosterSetIds, getBoosterRoute, pullBoosterCard, saveBoosterPull, renderBooster } from '../modules/booster.js';

const card = (localId, name, avg = 0) => ({ id: `sv03.5-${localId}`, localId, name, pricing: { cardmarket: { avg } } });
const cards = [card('002', 'Herbizarre'), card('020', 'Rattatac'), card('025', 'Pikachu', 0.5), card('125', 'Élektek'), card('TG02', 'Pikachu V')];

describe('matchBoosterCards', () => {
    const ids = query => matchBoosterCards(cards, query).cards.map(c => c.localId);

    it('place le numero exact en premier, quelle que soit son ecriture', () => {
        for (const query of ['2', '002', '2/165', ' 2 / 165']) {
            expect(matchBoosterCards(cards, query).exact.localId).toBe('002');
            expect(ids(query)).toEqual(['002', '020', '025']);
        }
        expect(ids('25')).toEqual(['025']);
    });

    it('cherche dans le nom sans accents, exact seulement si une carte reste', () => {
        expect(matchBoosterCards(cards, 'elek').exact.localId).toBe('125');
        expect(ids('pikachu')).toEqual(['025', 'TG02']);
        expect(matchBoosterCards(cards, 'pikachu').exact).toBe(null);
        expect(ids('tg02')).toEqual(['TG02']);
        expect(ids('')).toHaveLength(5);
        expect(ids('zzz')).toEqual([]);
    });
});

describe('computeBoosterRecap', () => {
    it('compte nouvelles, doubles et valeur, toutes finitions confondues', () => {
        const [a, , b, c] = cards;
        const priced = { ...c, pricing: { cardmarket: { avg: 3 } } };
        const recap = computeBoosterRecap([
            { card: a, finish: 'normal', quantity: 1 }, // possédée : double, sans prix
            { card: b, finish: 'normal', quantity: 2 }, // nouvelle + 1 double
            { card: b, finish: 'reverse', quantity: 1 }, // même carte : encore un double
            { card: priced, finish: 'normal', quantity: 1 }
        ], new Set([a.id]));
        expect(recap.count).toBe(5);
        expect(recap.fresh.map(x => x.localId)).toEqual(['025', '125']);
        expect(recap.doubles.map(x => [x.card.localId, x.quantity])).toEqual([['002', 1], ['025', 2]]);
        expect(recap.doubleCount + recap.fresh.length).toBe(recap.count);
        expect(recap.value).toBeCloseTo(4.5);
        expect(recap.unpriced).toBe(1);
        expect(recap.best.card.localId).toBe('125');
    });
});

describe('getRecentBoosterSetIds', () => {
    it('garde les sets des boosters, du plus recent au plus ancien, sans doublon', () => {
        const row = (tcgdex_id, day, acquisition_type = 'pack') => ({ tcgdex_id, acquisition_type, created_at: `2026-12-${day}T12:00:00Z` });
        const rows = [row('a-1', '01'), row('b-1', '05'), row('a-2', '09'), row('c-1', '20', 'achat'), row(null, '21')];
        expect(getRecentBoosterSetIds(rows)).toEqual(['a', 'b']);
        expect(getRecentBoosterSetIds(rows, 1)).toEqual(['a']);
    });
});

describe('historique des boosters', () => {
    const opening = (over = {}) => ({
        id: 'o', opened_at: '2026-12-20T12:00:00Z', set_id: 'sv03.5', source: 'single', boosters: 1, value: 2,
        product_id: null, product_name: null, product_price: null, product_boosters: null, cards: [], ...over
    });
    const etb = (over = {}) => opening({ source: 'etb', product_id: 'p1', product_name: 'ETB 151', product_price: 54.99, product_boosters: 9, ...over });

    it('repartit le prix du produit, sans jamais inventer un prix', () => {
        expect(getBoosterPaid(etb({ boosters: 2 }))).toBeCloseTo(12.22);
        expect(getBoosterPaid(etb({ product_boosters: null }))).toBe(null);
        expect(getBoosterPaid(etb({ product_price: null }))).toBe(null);
        expect(getBoosterPaid(opening({ product_price: 12, boosters: 2 }))).toBe(12);
        expect(getBoosterPaid(opening({ source: 'autre', product_price: 15 }))).toBe(15);
        expect(getBoosterPaid(opening())).toBe(null);
    });

    it('lit les prix ecrits a la francaise', () => {
        expect(['54,99', '54.99 €', '1 234,5', '', '0', 'abc', '-3'].map(parseBoosterPrice)).toEqual([54.99, 54.99, 1234.5, null, null, null, null]);
    });

    it('propose les produits entames, pas les produits finis', () => {
        const openings = [etb({ id: 'a', boosters: 3 }), etb({ id: 'b', boosters: 2 }), etb({ id: 'c', product_id: 'p2', boosters: 9 }), etb({ id: 'd', product_id: 'p3', product_boosters: null }), opening()];
        expect(getStartedBoosterProducts(openings).map(p => [p.product_id, p.left])).toEqual([['p1', 4]]);
        expect(getStartedBoosterProducts(openings, 'p1')).toEqual([]);
    });

    it('totalise sans compter les prix manquants', () => {
        const summary = summarizeBoosterOpenings([
            opening({ product_price: 6, cards: [{ name: 'A', price: 1 }, { name: 'B', price: 1.5 }] }),
            etb({ boosters: 3, value: 4, cards: [{ name: 'C', price: 3 }] }), opening({ value: 1 })
        ]);
        expect(summary).toMatchObject({ boosters: 5, value: 7, paidCount: 2, best: { card: { name: 'C' } } });
        expect(summary.paid).toBeCloseTo(6 + 18.33);
    });

    it('un booster seul n emporte ni nom ni produit', () => {
        const origin = { source: 'single', product_id: 'p1', product_name: 'ETB', product_price: 6, product_boosters: 9, boosters: 1 };
        expect(boosterOriginColumns(origin)).toEqual({ source: 'single', product_id: null, product_name: null, product_price: 6, product_boosters: null, boosters: 1 });
        const product = boosterOriginColumns({ ...origin, source: 'etb', product_id: null, product_name: '  ' });
        expect(product.product_id).toMatch(/^[0-9a-f-]{36}$/);
        expect(product.product_name).toBe(null);
    });
});

describe('enregistrement du tirage', () => {
    const go = hash => window.history.replaceState(null, '', hash);
    const setId = 'sv03.5';
    let failOn;
    let historyDown;
    let openings;

    beforeEach(() => {
        document.body.innerHTML = '<div id="booster-root"></div>';
        failOn = null;
        historyDown = false;
        openings = new Map();
        supabaseClient.from = () => ({
            upsert: row => ({ select: () => ({ single: async () => {
                if (historyDown) return { data: null, error: new Error('table absente') };
                openings.set(row.id, row);
                return { data: row, error: null };
            } }) })
        });
        window.scrollTo = vi.fn();
        Object.assign(window, {
            CSS: { escape: s => s },
            IntersectionObserver: class { observe() {} disconnect() {} },
            allCollectionCards: [], fetchAllRows: async () => [...openings.values()],
            allTcgdexSeries: [{ name: 'EV', sets: [{ id: setId, name: '151', cardCount: { total: 5 } }] }],
            ensureTcgdexSeriesLoaded: async () => {}, ensureStoredLogosLoaded: async () => {},
            resolveCachedLogoUrl: () => '', getStoredImageFilenames: async () => new Set(),
            computeAvailableFinishModes: () => new Map([['normal', 'Normale']]), cardHasFinishVariant: () => true,
            fetchSetCardList: async () => cards,
            fetchSetCardDetail: async c => ({ ...c, set: { id: setId } }),
            performCardAdd: vi.fn(async c => {
                if (c.id === failOn) throw new Error('coupure');
                return { row: { id: c.id, tcgdex_id: c.id } };
            }),
            applyCollectionChange: vi.fn(async () => {}), refreshCollection: vi.fn(async () => {}),
            recordValueSnapshot: vi.fn(async () => {}), celebrateSetComplete: vi.fn(), showMessage: vi.fn()
        });
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    it('lit les etapes dans l adresse', () => {
        const step = hash => { go(hash); return getBoosterRoute().step; };
        expect(['#/booster', '#/booster/sv03.5', '#/booster/sv03.5/bilan', '#/booster/sv03.5/fin', '#/add'].map(step))
            .toEqual(['sets', 'draw', 'recap', 'done', null]);
        go('#/booster/historique');
        expect(getBoosterRoute()).toEqual({ step: 'history' });
        go('#/booster/historique/abc');
        expect(getBoosterRoute()).toEqual({ step: 'opening', openingId: 'abc' });
    });

    it('garde les cartes en echec et ne renvoie que celles-ci au second essai', async () => {
        go(`#/booster/${setId}`);
        await renderBooster();
        await pullBoosterCard('sv03.5-025');
        await pullBoosterCard('sv03.5-025');
        await pullBoosterCard('sv03.5-002');
        go(`#/booster/${setId}/bilan`);
        await renderBooster();
        const button = document.querySelector('[data-action="save"]');
        document.querySelector('[data-action="source"][data-value="etb"]').click();
        for (const [id, value] of [['booster-product-inside', '9'], ['booster-product-price', '54,99']]) {
            const input = document.getElementById(id);
            input.value = value;
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        expect(document.getElementById('booster-origin-share').textContent).toBe('1 sur 9 : 6,11€ comptés pour cette ouverture');
        expect(button.textContent).toBe('Ajouter les 3 cartes');

        failOn = 'sv03.5-002';
        await Promise.all([saveBoosterPull(button), saveBoosterPull(button)]); // double appui
        expect(performCardAdd).toHaveBeenCalledTimes(2);
        expect(performCardAdd.mock.calls[0][1]).toMatchObject({ quantity: 2, acquisitionType: 'pack', purchasePrice: 0, finish: 'normal' });
        expect(applyCollectionChange).toHaveBeenCalledTimes(1);
        expect(showMessage.mock.calls[0]).toEqual(['2 cartes ajoutées, 1 carte en échec : réessaie', 'error']);

        expect([...openings.values()].map(o => [o.source, o.product_boosters, o.fresh_count, o.value, o.cards.length])).toEqual([['etb', 9, 1, 1, 1]]);

        failOn = null;
        performCardAdd.mockClear();
        go('#/collection'); // la personne est partie : pas de redirection, un simple message
        go(`#/booster/${setId}/bilan`);
        await renderBooster();
        const saving = saveBoosterPull(document.querySelector('[data-action="save"]'));
        go('#/collection');
        await saving;
        expect(performCardAdd.mock.calls.map(([c]) => c.id)).toEqual(['sv03.5-002']);
        expect(showMessage).toHaveBeenLastCalledWith('1 carte ajoutée', 'success');
        // Le second essai complète la même ouverture
        expect([...openings.values()].map(o => [o.fresh_count, o.value, o.cards.map(c => c.number)])).toEqual([[2, 1, ['025', '002']]]);
    });

    it('ajoute les cartes meme si l historique est indisponible, puis permet de reessayer', async () => {
        historyDown = true;
        go(`#/booster/${setId}`);
        await renderBooster();
        await pullBoosterCard('sv03.5-020');
        go(`#/booster/${setId}/bilan`);
        await renderBooster();
        await saveBoosterPull(document.querySelector('[data-action="save"]'));
        expect(performCardAdd).toHaveBeenCalledTimes(1);
        await renderBooster();
        const retry = document.querySelector('[data-action="history-retry"]');
        historyDown = false;
        retry.click();
        await vi.waitFor(() => expect(document.querySelector('[data-action="history-retry"]')).toBe(null));
        expect(openings.size).toBe(1);
    });
});
