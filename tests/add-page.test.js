import { describe, it, expect, vi, beforeEach } from 'vitest';

// Page Ajouter (1.9.0) : le « + » ajoute d'un geste, la dernière carte s'enlève du comptoir.
let writes;
vi.hoisted(() => {
    globalThis.supabaseClient = {
        from: () => {
            const query = { payload: null };
            query.update = payload => { query.payload = payload; return query; };
            query.delete = () => query;
            query.eq = (key, id) => { query.id = id; return query; };
            query.select = async () => {
                globalThis.recordWrite(query);
                const row = globalThis.allCollectionCards.find(card => card.id === query.id);
                return globalThis.failWrite ? { error: new Error('refus') } : { data: [{ ...row, ...query.payload }], error: null };
            };
            return query;
        }
    };
    globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});
import '../modules/utils.js';
import '../modules/card-search.js';
import { pickLatestSets, renderSearchResults } from '../modules/cards.js';
import { plusCard, undoLastTrayCard, putOnTray, getTrayUndo, pickHomeWishes } from '../modules/add-page.js';

const card = { id: 'sv03.5-025', name: 'Pikachu', localId: '025', image: 'https://x/025', set: { id: 'sv03.5', name: '151' }, pricing: { cardmarket: { avg: 2 } } };
const tray = () => document.getElementById('add-tray');
const plus = () => document.querySelector('.add-item-plus').textContent;

beforeEach(async () => {
    await window.trayIdle?.();
    writes = [];
    globalThis.recordWrite = query => writes.push(query);
    globalThis.failWrite = false;
    localStorage.clear();
    document.body.innerHTML = `<div id="message-container"></div><input id="card-search" value="pikachu"><div id="tab-add"><div id="add-home" hidden></div>
        <button data-add-how="pack"></button><button data-add-how="achat"></button><small id="add-how-hint"></small>
        <div id="add-results"><div id="search-results"></div></div></div><section id="add-tray"></section>`;
    Object.assign(globalThis, {
        allCollectionCards: [], allWishlistItems: [], wishlistPriceMap: {},
        getQuickAddDefaults: () => ({ condition: 'NM', acquisitionType: 'pack' }),
        getSetOwnedCount: () => 0, getSetTotalCount: () => 0, recordValueSnapshot: vi.fn(async () => {}),
        applyCollectionChange: vi.fn(async ({ saved = [], removed = [] }) => {
            allCollectionCards = [...allCollectionCards.filter(row => !removed.includes(row.id) && !saved.some(s => s.id === row.id)), ...saved];
        }),
        // Comme en vrai : la même carte dans le même état s'ajoute à la ligne existante
        performCardAdd: vi.fn(async (added, values) => {
            const row = allCollectionCards.find(r => r.tcgdex_id === added.id);
            return { row: row ? { ...row, quantity: row.quantity + values.quantity, purchase_price: 1 } : { id: 1, tcgdex_id: added.id, quantity: values.quantity, purchase_price: values.purchasePrice, acquisition_type: values.acquisitionType } };
        }),
        fetchWithTimeout: vi.fn(async () => ({ json: async () => card })),
        API_BASE: 'fr', API_EN: 'en'
    });
    for (let i = 0; i < 5; i++) await undoLastTrayCard(); // comptoir vide
    vi.clearAllMocks();
    writes = [];
    renderSearchResults([card]);
});

describe('le + de la page Ajouter', () => {
    it('ajoute un exemplaire et repond avant la fin de l enregistrement', async () => {
        const done = plusCard(card.id);
        expect(plus()).toBe('+1');
        expect(tray().textContent).toContain('1 carte ajoutée');
        await done;
        expect(performCardAdd).toHaveBeenCalledWith(card, expect.objectContaining({ quantity: 1, condition: 'NM', acquisitionType: 'pack', purchasePrice: 0, finish: 'normal' }));
        expect(document.querySelector('.owned-badge')).not.toBe(null);
    });

    it('note le prix du marche pour une carte achetee', async () => {
        localStorage.setItem('addPageHow', 'achat');
        await plusCard(card.id);
        expect(performCardAdd.mock.calls[0][1]).toMatchObject({ acquisitionType: 'achat', purchasePrice: 2 });
    });

    it('enregistre deux touches rapides l une apres l autre, sur la meme ligne', async () => {
        plusCard(card.id);
        await plusCard(card.id);
        expect(plus()).toBe('+2');
        expect(allCollectionCards).toMatchObject([{ id: 1, quantity: 2 }]);
        expect(recordValueSnapshot).toHaveBeenCalledTimes(1);
    });

    it('retire la carte du comptoir si l ajout echoue', async () => {
        performCardAdd.mockRejectedValueOnce(new Error('hors ligne'));
        await plusCard(card.id);
        expect(plus()).toBe('+');
        expect(tray().hidden).toBe(true);
        expect(document.getElementById('message-container').textContent).toContain("n'a pas été ajoutée");
        expect(applyCollectionChange).not.toHaveBeenCalled();
    });
});

describe('enlever la derniere carte', () => {
    it('rend la quantite et le prix d avant, puis supprime la ligne', async () => {
        plusCard(card.id);
        await plusCard(card.id);
        await undoLastTrayCard();
        expect(writes[0].payload).toEqual({ quantity: 1, purchase_price: 0, acquisition_type: 'pack' });
        expect(plus()).toBe('+1');
        await undoLastTrayCard();
        expect(writes[1].payload).toBe(null);
        expect(allCollectionCards).toEqual([]);
        expect(tray().hidden).toBe(true);
    });

    it('n enregistre pas une carte enlevee avant son tour', async () => {
        plusCard(card.id);
        plusCard(card.id);
        await undoLastTrayCard();
        expect(performCardAdd).toHaveBeenCalledTimes(1);
        expect(writes).toEqual([]);
        expect(allCollectionCards).toMatchObject([{ quantity: 1 }]);
    });

    it('la repose au comptoir si la base refuse', async () => {
        await plusCard(card.id);
        globalThis.failWrite = true;
        await undoLastTrayCard();
        expect(plus()).toBe('+1');
        globalThis.failWrite = false;
    });

    it('compte les exemplaires ajoutes depuis la fenetre', async () => {
        putOnTray(card, 3, { id: 9, image: '' }, 'normal');
        expect(plus()).toBe('+3');
        expect(tray().textContent).toContain('3 cartes ajoutées');
    });

    it('ne touche pas au prix si la ligne a change depuis', () => {
        const entry = { quantity: 1, before: { quantity: 1, purchase_price: 5, acquisition_type: 'achat' } };
        expect(getTrayUndo({ quantity: 2 }, entry)).toEqual({ quantity: 1, purchase_price: 5, acquisition_type: 'achat' });
        expect(getTrayUndo({ quantity: 4 }, entry)).toEqual({ quantity: 3 });
        expect(getTrayUndo({ quantity: 1 }, { quantity: 1, before: null })).toBe(null);
    });
});

describe('contenu de la page', () => {
    it('complete les cartes sans recreer les images', () => {
        renderSearchResults([{ id: card.id, name: 'Pikachu', localId: '025', image: card.image }]);
        const img = document.querySelector('.add-item img');
        renderSearchResults([card, { ...card, id: 'sv03.5-026' }]);
        expect(document.querySelector('.add-item img')).toBe(img);
        expect(document.querySelectorAll('.add-item')).toHaveLength(2);
        expect(document.querySelector('.add-item-price').textContent).toContain('2');
    });

    it('propose les souhaits pas encore possedes, une fois chacun', () => {
        const items = [{ id: 1, tcgdex_id: 'a' }, { id: 2, tcgdex_id: 'b' }, { id: 3, tcgdex_id: 'a' }, { id: 4, tcgdex_id: null }, { id: 5, tcgdex_id: 'c' }];
        expect(pickHomeWishes(items, [{ tcgdex_id: 'b' }]).map(i => i.id)).toEqual([1, 5]);
        expect(pickHomeWishes(items, [], 1)).toHaveLength(1);
    });

    it('garde les vraies extensions, la plus recente d abord', () => {
        const set = (id, name, official) => ({ id, name, cardCount: { official } });
        const sets = [set('sv01', 'Écarlate', 198), set('mee', 'Énergie', 16), set('mep', 'Black Star Promos', 119), set('A1', 'Pocket', 226), set('me01', 'Méga', 132)];
        const ranks = new Map(sets.map((s, i) => [s.id, i]));
        expect(pickLatestSets(sets, ranks).map(s => s.id)).toEqual(['me01', 'sv01']);
    });
});
