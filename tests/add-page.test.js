import { describe, it, expect, vi, beforeEach } from 'vitest';

// Page Chercher (1.10.0) : l'étoile met en souhait, une carte touchée ouvre sa fiche, le prix mène à Cardmarket.
vi.hoisted(() => {
    globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});
import '../modules/utils.js';
import '../modules/card-search.js';
import { pickLatestSets, renderSearchResults } from '../modules/cards.js';
import '../modules/progression.js';
import '../modules/wishlist.js';
import { buildMissingSheetHtml } from '../modules/card-sheet.js';
import { toggleWish, getPageShelf, pickHomeWishes } from '../modules/add-page.js';

const card = { id: 'sv03.5-025', name: 'Pikachu', localId: '025', image: 'https://x/025', set: { id: 'sv03.5', name: '151' }, pricing: { cardmarket: { avg: 2, idProduct: 733 } } };
const star = () => document.querySelector('.add-item-wish').getAttribute('aria-pressed');
const message = () => document.getElementById('message-container').textContent;
let writes, failWrite;

beforeEach(() => {
    writes = [];
    failWrite = false;
    localStorage.clear();
    document.body.innerHTML = `<div id="message-container"></div><input id="card-search" value="pikachu"><div id="tab-add"><div id="add-home" hidden></div>
        <div id="add-results"><div id="search-results"></div></div></div>
        <div id="wishlist-picker-overlay"><div id="wishlist-picker-content"></div></div>`;
    const result = data => ({ data, error: failWrite ? new Error('refus') : null });
    Object.assign(globalThis, {
        allCollectionCards: [], allWishlistItems: [], allWishlists: [{ id: 1, name: 'Mes envies' }], wishlistPriceMap: {},
        // Le rechargement n'aboutit jamais : seul compte ici ce que l'étoile a noté elle-même
        supabaseClient: { from: () => ({
            select: () => ({ order: () => new Promise(() => {}) }),
            insert: ([row]) => ({ select: () => ({ single: async () => { writes.push(row); return result({ ...row, id: 50 + writes.length }); } }) }),
            delete: () => ({ in: async (key, ids) => { writes.push({ deleted: ids }); return result(null); } })
        }) },
        markStatsDirty: vi.fn(), markDashboardDirty: vi.fn(),
        showConfirmModal: vi.fn(async () => false),
        checkExistingImage: async () => null, getSeriesLogoUrl: () => '', getGridNoImageHtml: () => '', getCardLandingSheenHtml: () => '', favoriteStarHtml: () => '',
        fetchWithTimeout: vi.fn(async () => ({ json: async () => card })),
        API_BASE: 'fr', API_EN: 'en'
    });
    renderSearchResults([card]);
});

describe('l etoile de la page Chercher', () => {
    it('repond tout de suite et enregistre dans la seule liste', async () => {
        const done = toggleWish(card.id);
        expect(star()).toBe('true');
        await done;
        expect(writes).toMatchObject([{ wishlist_id: 1, tcgdex_id: card.id, name: 'Pikachu', series: '151', cardmarket_id: 733 }]);
        expect(star()).toBe('true');
        expect(message()).toContain('Mes envies');
    });

    it('n enregistre pas deux fois une double touche', async () => {
        await Promise.all([toggleWish(card.id), toggleWish(card.id)]);
        expect(writes).toHaveLength(1);
    });

    it('s eteint si l enregistrement echoue', async () => {
        failWrite = true;
        await toggleWish(card.id);
        expect(star()).toBe('false');
        expect(allWishlistItems).toEqual([]);
    });

    it('retire sans question ce qui vient d etre ajoute', async () => {
        await toggleWish(card.id);
        await toggleWish(card.id);
        expect(showConfirmModal).not.toHaveBeenCalled();
        expect(writes[1]).toEqual({ deleted: [51] });
        expect(star()).toBe('false');
    });

    it('demande avant de retirer un ancien souhait', async () => {
        allWishlistItems = [{ id: 7, tcgdex_id: card.id, name: 'Pikachu' }];
        await toggleWish(card.id);
        expect(showConfirmModal).toHaveBeenCalled();
        expect(writes).toEqual([]);
        showConfirmModal.mockResolvedValue(true);
        await toggleWish(card.id);
        expect(writes).toEqual([{ deleted: [7] }]);
    });

    it('demande la liste s il y en a plusieurs, puis reprend la derniere', async () => {
        allWishlists = [{ id: 1, name: 'Mes envies' }, { id: 2, name: 'Noël' }];
        await toggleWish(card.id);
        expect(writes).toEqual([]);
        expect(document.getElementById('wishlist-picker-overlay').classList.contains('active')).toBe(true);
        localStorage.setItem('lastWishlistId', '2');
        await toggleWish(card.id);
        expect(writes).toMatchObject([{ wishlist_id: 2 }]);
        expect(document.querySelector('.message-action').textContent).toBe('Changer');
    });
});

describe('contenu de la page', () => {
    it('mene a la bonne carte sur Cardmarket depuis le prix', () => {
        const link = document.querySelector('.add-item-price a');
        expect(link.href).toContain('idProduct=733');
        expect(link.textContent).toContain('2');
    });

    it('complete les cartes sans recreer les images', () => {
        renderSearchResults([{ id: 'x-1', name: 'Pikachu', localId: '1', image: card.image }]);
        const img = document.querySelector('.add-item img');
        expect(document.querySelector('.add-item-price a')).toBe(null); // fiche pas encore arrivée
        renderSearchResults([{ ...card, id: 'x-1' }, { ...card, id: 'x-2' }]);
        expect(document.querySelector('.add-item img')).toBe(img);
        expect(document.querySelectorAll('.add-item')).toHaveLength(2);
        expect(document.querySelector('.add-item-price a')).not.toBe(null);
    });

    it('met Cardmarket en premier dans la fiche, et seulement depuis cette page', () => {
        const main = () => { const el = document.createElement('div'); el.innerHTML = buildMissingSheetHtml(card); return el.querySelector('.sheet-btn.is-main').textContent; };
        window.resetShelfMode('progression-cards-grid');
        expect(main()).toContain("Je l'ai");
        window.usePageShelf({ label: 'Résultats', items: getPageShelf });
        expect(main()).toContain('Cardmarket');
        window.resetShelfMode();
    });

    it('distingue sur l etagere les cartes possedees des autres', () => {
        expect(getPageShelf()).toMatchObject([{ key: card.id, rowId: undefined }]);
        allCollectionCards = [{ id: 9, tcgdex_id: card.id, name: 'Pikachu', number: '025' }];
        expect(getPageShelf()).toMatchObject([{ key: card.id, rowId: 9, missing: null }]);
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
