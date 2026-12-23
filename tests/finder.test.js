import { describe, it, expect, vi, beforeEach } from 'vitest';

// Audit 2026-12-23, N2 : liste « À trouver ».
import '../modules/utils.js';
import '../modules/booster-history.js';
import '../modules/booster.js';
import { computeFinderGroups, parseFinderPaid, splitFinderPaid, finderListText, getStartedSetIds, finderImageUrl, getFinderRoute, renderFinder, saveFinderFound } from '../modules/finder.js';

const card = (number, name, price, over = {}) => ({ id: `s1-${number}`, number, name, price, rarity: 'Commune', image: '', ...over });
const wish = card('173', 'Pikachu', 62, { setId: 's1', setName: 'Set 1' });
const data = {
    sets: { s1: { name: 'Set 1', cards: [card('010', 'Chenipan', 0.07), card('002', 'Herbizarre', 2), card('001', 'Bulbizarre', 0), wish] } },
    wishes: [wish, { id: 's2-5', number: '5', name: 'Évoli', price: 3, setId: 's2', setName: 'Set 2' }],
    owned: ['s1-001', 's1-173', 's3-1']
};
const numbers = (options, query) => computeFinderGroups(data, { sources: [], max: 0, ...options }, query).map(g => [g.name, g.cards.map(c => c.number)]);

describe('contenu de la liste', () => {
    it('liste les manquantes dans l ordre des numeros, sans les souhaits deja possedes', () => {
        expect(numbers({ sources: ['s1'] })).toEqual([['Set 1', ['002', '010']]]);
        expect(numbers({ sources: ['s1', 'wish'] })).toEqual([['Set 1', ['002', '010', '173']], ['Set 2', ['5']]]);
        expect(numbers({ sources: ['inconnu'] })).toEqual([]);
    });

    it('filtre par prix, numero et nom', () => {
        expect(numbers({ sources: ['s1'], max: 1 })).toEqual([['Set 1', ['010']]]);
        expect(numbers({ sources: ['s1', 'wish'] }, 'evoli')).toEqual([['Set 2', ['5']]]);
        expect(numbers({ sources: ['s1'] }, '2/165')).toEqual([['Set 1', ['002']]]);
    });

    it('prepare le texte a envoyer', () => {
        expect(finderListText(computeFinderGroups(data, { sources: ['s1', 'wish'], max: 0 }))).toBe('Je cherche :\nSet 1 : 002, 010, 173\nSet 2 : 5');
    });

    it('propose les sets les plus avances', () => {
        expect(getStartedSetIds(['a-1', 'b.5-1', 'b.5-2', 'c-1'], 2)).toEqual(['b.5', 'a']);
    });

    it('choisit la bonne taille d image', () => {
        expect(finderImageUrl('https://x/002')).toBe('https://x/002/low.webp');
        expect(finderImageUrl('https://x/002/high.webp')).toBe('https://x/002/low.webp');
        expect(finderImageUrl('https://x/a.jpg')).toBe('https://x/a.jpg');
        expect(finderImageUrl('')).toBe('');
    });
});

describe('prix paye', () => {
    it('lit le montant', () => {
        expect(['', '  ', 'abc', '-3', '12,5 €', '0'].map(parseFinderPaid)).toEqual([null, null, null, null, 12.5, 0]);
    });

    it('repartit au centime pres', () => {
        expect(splitFinderPaid([{ price: 3 }, { price: 1 }], 2)).toEqual([1.5, 0.5]);
        const shares = splitFinderPaid([{ price: 0 }, { price: 0 }, { price: 0 }], 10);
        expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(10, 10);
        expect(splitFinderPaid([{ price: 3 }, { price: 0 }], null)).toEqual([3, 0]);
    });
});

describe('cartes trouvees', () => {
    const go = hash => window.history.replaceState(null, '', hash);
    const stored = () => JSON.parse(localStorage.getItem('finderState'));
    let failOn;
    let deleted;
    let online;

    beforeEach(() => {
        document.body.innerHTML = '<div id="finder-root"></div>';
        failOn = null;
        deleted = [];
        online = true;
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
        window.supabaseClient = { from: () => ({ delete: () => ({ in: async (_, ids) => { deleted.push(...ids); return { error: null }; } }) }) };
        Object.assign(window, {
            CSS: { escape: s => s }, caches: undefined,
            allCollectionCards: [], allTcgdexSeries: [{ sets: [{ id: 's1', name: 'Set 1', cardCount: { total: 3 } }] }],
            allWishlistItems: [{ id: 7, tcgdex_id: 's1-3', name: 'Mew', number: '3', series: 'Set 1' }], wishlistPriceMap: { 's1-3': 6 },
            ensureTcgdexSeriesLoaded: async () => {}, ensureStoredLogosLoaded: async () => {}, getStoredImageFilenames: async () => new Set(),
            fetchSetCardList: async () => [{ id: 's1-1', localId: '1', name: 'A' }, { id: 's1-2', localId: '2', name: 'B' }, { id: 's1-3', localId: '3', name: 'Mew' }],
            fetchSetCardDetail: async c => ({ ...c, set: { id: 's1' }, pricing: { cardmarket: { avg: 2 } } }),
            performCardAdd: vi.fn(async c => {
                if (c.id === failOn) throw new Error('coupure');
                allCollectionCards.push({ tcgdex_id: c.id });
                return { row: { id: c.id } };
            }),
            applyCollectionChange: vi.fn(async () => {}), refreshCollection: vi.fn(async () => {}), recordValueSnapshot: vi.fn(async () => {}),
            loadWishlists: vi.fn(async () => {}), markStatsDirty: vi.fn(), celebrateSetComplete: vi.fn(), showMessage: vi.fn()
        });
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    it('coche, garde les echecs, retire les souhaits et reste lisible hors reseau', async () => {
        go('#/a-trouver/seul/s1');
        await renderFinder();
        expect(stored().sources).toEqual(['s1']);
        go('#/a-trouver');
        await renderFinder();
        await vi.waitFor(() => expect(document.querySelectorAll('.finder-row')).toHaveLength(3));
        document.querySelectorAll('.finder-check').forEach(button => button.click());
        expect(stored().found.map(c => c.id)).toEqual(['s1-1', 's1-2', 's1-3']);

        // Hors réseau : rien n'est envoyé, rien n'est perdu
        online = false;
        go('#/a-trouver/bilan');
        await renderFinder();
        await saveFinderFound(document.querySelector('[data-action="save"]'));
        expect(performCardAdd).not.toHaveBeenCalled();
        expect(stored().found).toHaveLength(3);

        online = true;
        go('#/a-trouver/bilan');
        await renderFinder();
        const input = document.getElementById('finder-paid');
        input.value = '3';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        failOn = 's1-2';
        const button = document.querySelector('[data-action="save"]');
        await Promise.all([saveFinderFound(button), saveFinderFound(button)]); // double appui
        expect(performCardAdd.mock.calls.map(([c, o]) => [c.id, o.purchasePrice, o.acquisitionType])).toEqual([['s1-1', 1, 'achat'], ['s1-2', 1, 'achat'], ['s1-3', 1, 'achat']]);
        expect(stored()).toMatchObject({ paid: '1,00', found: [{ id: 's1-2' }] });
        expect(deleted).toEqual([7]);
        expect(showMessage).toHaveBeenLastCalledWith('2 cartes ajoutées, 1 carte en échec : réessaie', 'error');

        failOn = null;
        await saveFinderFound(document.querySelector('[data-action="save"]'));
        expect(stored()).toMatchObject({ paid: '', found: [] });
        expect(celebrateSetComplete).toHaveBeenCalledWith('s1');
    });

    it('lit les etapes dans l adresse', () => {
        const step = hash => { go(hash); return getFinderRoute().step; };
        expect(['#/a-trouver', '#/a-trouver/sets', '#/a-trouver/set/sv03.5', '#/a-trouver/seul/sv03.5', '#/a-trouver/bilan', '#/a-trouver/fin', '#/add'].map(step))
            .toEqual(['list', 'sets', 'add', 'only', 'recap', 'done', null]);
        go('#/a-trouver/set/sv03.5');
        expect(getFinderRoute().setId).toBe('sv03.5');
    });
});
