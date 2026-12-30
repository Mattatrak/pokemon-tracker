import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import '../modules/utils.js';

window.matchMedia = () => ({ matches: false });
await import('../modules/progression.js');
const { pickShowcase, isSecretCard, saveShowcase, renderProgressionSeriesList } = await import('../modules/progress-page.js');

const page = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
const row = (id, setId, number, more = {}) => ({ id, tcgdex_id: `${setId}-${number}`, name: `Carte ${number}`, number: String(number), image: `https://moi/${id}.jpg`, finish: 'normal', quantity: 1, current_price: 1, type: 'Feu', ...more });
const catalogue = [1, 2, 3, 4].map(number => ({ id: `s1-${number}`, localId: String(number), name: number === 2 ? '<b>Deux</b>' : `Carte ${number}`, image: `https://img/${number}`, types: ['Eau'], pricing: { cardmarket: { avg: number * 10 } } }));
const text = id => document.getElementById(id).textContent.replace(/\s+/g, ' ').trim();
const cards = () => [...document.querySelectorAll('.progression-card-item')];
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 0)); };

beforeEach(() => {
    localStorage.clear();
    window.currentProgressionSetId = null;
    document.body.className = '';
    document.body.replaceChildren(page.getElementById('tab-progression').cloneNode(true), page.getElementById('progression-filter-overlay').cloneNode(true));
    document.getElementById('tab-progression').classList.add('active');
    window.scrollTo = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    window.allWishlistItems = [];
    window.allCollectionCards = [row(1, 's1', 1), row(2, 's1', 3), row(3, 's2', 1)];
    window.allTcgdexSeries = [{ id: 's', name: 'Série', sets: [{ id: 's1', name: 'Un', cardCount: { total: 4, official: 3 } }, { id: 's2', name: 'Deux', cardCount: { total: 1, official: 1 } }, { id: 's3', name: 'Pas commencé', cardCount: { total: 9 } }] }];
    window.getPinnedGoal = () => null;
    window.goalPercent = (owned, total) => Math.floor(owned / total * 100);
    window.renderGoalSection = window.refreshWishStars = window.renderProgressionObjectiveControl = vi.fn();
    window.findSetGoal = () => null;
    window.findBoosterSet = id => allTcgdexSeries[0].sets.find(set => set.id === id);
    window.dashboardFindBestObjectiveAuto = () => ({ setId: 's1' });
    window.getStoredImageFilenames = async () => new Set();
    window.API_BASE = window.API_EN = 'https://api';
    window.supabaseClient = { storage: { from: () => ({ getPublicUrl: path => ({ data: { publicUrl: path } }) }) } };
    window.fetchWithTimeout = async url => ({ json: async () => (url.includes('?set=') ? catalogue : catalogue.find(card => url.endsWith(`/${card.id}`))) });
});

describe('vitrine', () => {
    it('place au centre la plus chere possedee, puis les plus cheres', () => {
        const top = [['a', 90], ['b', 80], ['c', 5]].map(([id, price]) => ({ id, price, image: 'x' }));
        const picked = pickShowcase(top, [{ tcgdex_id: 'c', image: 'moi', number: '3' }, { tcgdex_id: 'd', image: 'moi', number: '4' }]);
        expect(picked.map(card => [card.id, !!card.row])).toEqual([['c', true], ['a', false], ['b', false], ['d', true]]);
        expect(pickShowcase(top, [])[0].id).toBe('a');
        expect(pickShowcase([], [])).toEqual([]);
    });

    it('reconnait les secretes', () => {
        expect([['3', 3], ['004', 3], ['TG01', 3], ['4', 0]].map(([number, official]) => isSecretCard(number, official))).toEqual([false, true, true, false]);
    });

    it('montre le set le plus avance et range les sets commences', () => {
        saveShowcase('s1', catalogue);
        renderProgressionSeriesList();
        expect(text('progression-set-title')).toBe('Un');
        expect(text('progress-count')).toBe('2 / 4');
        expect(text('progress-missing-btn')).toBe('Voir les 2 manquantes');
        expect(document.querySelectorAll('.showcase-card')).toHaveLength(4);
        expect(document.querySelector('.showcase-card.is-center').dataset.showcase).toBe('s1-3');
        expect(document.querySelectorAll('.showcase-card.is-missing')).toHaveLength(2);
        expect([...document.querySelectorAll('.progress-cell strong')].map(el => el.textContent)).toEqual(['Un', 'Deux']);
        expect(document.querySelector('.progress-cell.is-complete').dataset.set).toBe('s2');
        const kept = document.querySelector('.progress-cell');
        renderProgressionSeriesList();
        expect(document.querySelector('.progress-cell')).toBe(kept);
    });

    it('montre les cartes les plus cheres dans l en-tete, sans doublon', () => {
        allCollectionCards.push(row(4, 's1', 2, { market_value: 50 }), row(5, 's1', 2, { market_value: 50 }), row(6, 's1', 4, { market_value: 90, image: '' }));
        renderProgressionSeriesList();
        const images = [...document.querySelectorAll('.progress-fan img')].map(img => img.getAttribute('src'));
        expect(images).toHaveLength(4);
        expect(images.at(-1)).toBe('https://moi/4.jpg');
        expect(document.querySelector('.progress-head-cards').textContent).toBe('5 cartes');
    });

    it('range les sets non commences sous leur serie, garde le depliage et ignore Pocket', async () => {
        allTcgdexSeries.push({ id: 'b', name: '<i>Base</i>', sets: [{ id: 'b1', name: 'Base', cardCount: { total: 2 } }, { id: 'b2', name: 'Vide', cardCount: { total: 0 } }] }, { id: 'tcgp', name: 'Pocket', sets: [{ id: 'p1', name: 'P', cardCount: { total: 5 } }] });
        renderProgressionSeriesList();
        const fold = () => document.querySelector('#progression-series-list .progress-new');
        expect(fold().textContent.trim()).toBe('1 set à commencer');
        expect(document.querySelectorAll('.is-new')).toHaveLength(0);
        fold().open = true;
        await flush();
        expect(fold().querySelector('.is-new').dataset.set).toBe('s3');
        expect(document.querySelectorAll('#progression-other-series .progress-new')).toHaveLength(1);
        expect(text('progression-other-series')).toContain('<i>Base</i>1 set');

        allCollectionCards.push(row(4, 's1', 2));
        renderProgressionSeriesList();
        expect(fold().open).toBe(true);
        expect(fold().querySelectorAll('.is-new')).toHaveLength(1);

        allCollectionCards.push(row(5, 's3', 1));
        renderProgressionSeriesList();
        expect(fold()).toBeNull();
    });

    it('se retire quand la collection est vide', () => {
        window.allCollectionCards = [];
        window.dashboardFindBestObjectiveAuto = () => null;
        renderProgressionSeriesList();
        expect(document.getElementById('progress-stage').hidden).toBe(true);
        expect(text('progression-series-list')).toContain('Aucun set commencé');
    });
});

describe('set ouvert', () => {
    it('separe les secretes, protege les noms et laisse en place la carte ajoutee', async () => {
        renderProgressionSeriesList();
        await openSetProgression('s1', 'Un', '', { filter: 'missing' });
        await flush();
        expect(cards().map(card => card.dataset.missingId)).toEqual(['s1-2', 's1-4']);
        expect([...document.querySelectorAll('#progression-cards-grid h2')].map(el => el.textContent)).toEqual(['Le set', 'Les secrètes']);
        expect(text('progress-reminder')).toBe('Un2 / 4');
        expect(document.querySelector('#progression-cards-grid strong b')).toBeNull();
        expect(cards()[0].querySelector('[data-page-wish="s1-2"]')).not.toBeNull();

        const other = cards()[1];
        window.performCardAdd = async card => ({ row: row(9, 's1', card.localId) });
        window.applyCollectionChange = async ({ saved }) => { allCollectionCards = [...allCollectionCards, ...saved]; };
        window.recordValueSnapshot = async () => {};
        window.showCardAdded = vi.fn();
        await quickInstantAdd('s1-2');
        await flush();
        expect(cards()[0].classList.contains('is-lit')).toBe(true);
        expect(cards()[1]).toBe(other);
        expect(text('progress-count')).toBe('3 / 4');
        setProgressionFilter('missing');
        expect(cards().map(card => card.dataset.missingId)).toEqual(['s1-4']);
    });
});
