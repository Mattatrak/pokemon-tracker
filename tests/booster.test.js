import { describe, it, expect, vi, beforeEach } from 'vitest';

// Audit 2026-12-23, A2/N1 : mode « J'ouvre un booster ».
vi.hoisted(() => { globalThis.supabaseClient = {}; });
import '../modules/utils.js';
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

describe('enregistrement du tirage', () => {
    const go = hash => window.history.replaceState(null, '', hash);
    const setId = 'sv03.5';
    let failOn;

    beforeEach(() => {
        document.body.innerHTML = '<div id="booster-root"></div>';
        failOn = null;
        window.scrollTo = vi.fn();
        Object.assign(window, {
            CSS: { escape: s => s },
            IntersectionObserver: class { observe() {} disconnect() {} },
            allCollectionCards: [],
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
        expect(button.textContent).toBe('Ajouter les 3 cartes');

        failOn = 'sv03.5-002';
        await Promise.all([saveBoosterPull(button), saveBoosterPull(button)]); // double appui
        expect(performCardAdd).toHaveBeenCalledTimes(2);
        expect(performCardAdd.mock.calls[0][1]).toMatchObject({ quantity: 2, acquisitionType: 'pack', purchasePrice: 0, finish: 'normal' });
        expect(applyCollectionChange).toHaveBeenCalledTimes(1);
        expect(showMessage.mock.calls[0]).toEqual(['2 cartes ajoutées, 1 carte en échec : réessaie', 'error']);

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
    });
});
