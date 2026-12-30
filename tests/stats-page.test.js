// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';

document.documentElement.innerHTML = readFileSync('index.html', 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
await import('../modules/utils.js');
await import('../modules/stats.js');
const { computeRarityShowcase, computeStatsRecords } = await import('../modules/stats-render.js');

const card = (id, extra) => ({ id, name: `Carte ${id}`, number: String(id), series: '151', tcgdex_id: `sv03.5-${id}`, image: `${id}.webp`, quantity: 1, market_value: id, ...extra });
const cards = [
    card(1, { rarity: 'Commune', quantity: 3, illustrator: 'Ken', created_at: '2026-02-10T12:00:00', purchase_price: 5 }),
    card(2, { rarity: 'Rare Holo', illustrator: 'Ken', created_at: '2026-04-10T12:00:00' }),
    card(3, { rarity: 'Holo Rare', image: null, series: '<b>x</b>', created_at: '2026-04-11T12:00:00' }),
    card(4, { rarity: 'Promo' }),
    card(5, { rarity: 'Hyper rare', illustrator: 'Arita' })
];
const byId = id => document.getElementById(id);

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-05-15T12:00:00'), toFake: ['Date'] });
    Object.assign(window, {
        allCollectionCards: cards, statsRenderVersion: (window.statsRenderVersion || 0) + 1,
        CONDITION_LABELS: { nm: 'Neuf' }, showCardDetail: vi.fn(), openSetProgression: vi.fn(), navigateToTab: vi.fn(),
        supabaseClient: { from: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) }
    });
    window.matchMedia = () => ({ matches: true });
});

describe('calculs', () => {
    it('classe les raretés de la plus rare à la plus commune, promos à la fin', () => {
        const rows = computeRarityShowcase(cards);
        expect(rows.map(r => [r.label, r.count, r.card.id])).toEqual([['Hyper rare', 1, 5], ['Rare Holo', 2, 2], ['Commune', 3, 1], ['Promo', 1, 4]]);
    });

    it('trouve les records, sans en inventer pour une collection vide', () => {
        expect(computeStatsRecords(cards).map(r => r.card.id)).toEqual([5, 1, 1, 1, 2]);
        expect(computeStatsRecords([])).toEqual([]);
    });
});

describe('page Statistiques', () => {
    it('ouvre la fiche d\'une carte et le set d\'une série, sans exécuter de texte piégé', async () => {
        await showStatsView('collection');
        expect(byId('stats-figures').textContent).toMatch(/7 cartes\s+5 différentes\s+2 séries\s+2 illustrateurs/);
        document.querySelector('.stats-rarities button').click();
        expect(showCardDetail).toHaveBeenCalledWith(5);
        expect(document.querySelector('.stats-line-name b')).toBeNull();
        document.querySelector('[data-series="<b>x</b>"]').click();
        expect(openSetProgression).toHaveBeenCalledWith('sv03.5', '<b>x</b>', '');
    });

    it('montre tous les mois, même sans ajout, et ouvre celui qu\'on touche', async () => {
        await showStatsView('months');
        expect([...document.querySelectorAll('[data-month]')].map(b => b.dataset.month)).toEqual(['2026-02', '2026-03', '2026-04', '2026-05']);
        expect(byId('stats-month').textContent).toContain('Avril 2026');
        document.querySelector('[data-month="2026-02"]').click();
        expect(byId('stats-month').textContent).toMatch(/3cartes ajoutées/);
        document.querySelector('[data-month="2026-03"]').click();
        expect(byId('stats-month').textContent).toContain('Aucune carte');
    });

    it('explique l\'absence de courbe et n\'affiche que l\'onglet ouvert', async () => {
        await showStatsView('value');
        expect(byId('stats-value-change').textContent).toContain('après quelques jours');
        expect(document.querySelectorAll('.stats-view:not([hidden])')).toHaveLength(1);
        expect(byId('stats-view-value').textContent).toContain('-12'); // carte 1 achetée 5, vaut 1, en 3 exemplaires
    });

    it('invite à chercher une carte quand la collection est vide', async () => {
        window.allCollectionCards = [];
        await showStatsView('collection');
        expect(byId('stats-view-collection').textContent).toContain('première carte');
    });
});
