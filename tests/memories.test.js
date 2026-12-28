import { describe, it, expect, vi, beforeEach } from 'vitest';
import '../modules/utils.js';
import { getMemoryMonths, findMemory, getMemoryTitle, describeMemory, renderMemory } from '../modules/memories.js';

const day = (y, m, d) => new Date(y, m - 1, d, 12);
const card = (id, date, more = {}) => ({ id, name: `Carte ${id}`, created_at: date.toISOString(), ...more });

beforeEach(() => { window.drawRarityRank = c => c.rank || 0; });

describe('anniversaires', () => {
    it('reconnait six mois, un an et plus, jour pour jour', () => {
        const today = day(2027, 7, 18);
        expect(getMemoryMonths(day(2027, 1, 18), today)).toBe(6);
        expect(getMemoryMonths(day(2026, 7, 18), today)).toBe(12);
        expect(getMemoryMonths(day(2024, 7, 18), today)).toBe(36);
        for (const other of [day(2026, 7, 17), day(2026, 1, 18), day(2027, 7, 18), day(2027, 6, 18), day(2028, 7, 18)]) {
            expect(getMemoryMonths(other, today)).toBeNull();
        }
        expect(getMemoryMonths(null, today)).toBeNull();
        expect(getMemoryMonths('n importe quoi', today)).toBeNull();
    });

    it('rattache une date absente du calendrier au dernier jour du mois, une seule fois', () => {
        expect(getMemoryMonths(day(2026, 8, 31), day(2027, 2, 28))).toBe(6);
        expect(getMemoryMonths(day(2026, 8, 31), day(2027, 3, 3))).toBeNull();
        expect(getMemoryMonths(day(2028, 2, 29), day(2029, 2, 28))).toBe(12);
    });

    it('garde le souvenir le plus ancien, cartes rares d abord', () => {
        const today = day(2027, 7, 18);
        const memory = findMemory([card(1, day(2027, 1, 18)), card(2, day(2026, 7, 18)), card(3, day(2026, 7, 18), { rank: 5 })], today);
        expect(memory.months).toBe(12);
        expect(memory.cards.map(c => c.id)).toEqual([3, 2]);
        expect(findMemory([card(1, day(2027, 1, 19))], today)).toBeNull();
    });
});

describe('textes', () => {
    it('nomme la duree', () => {
        expect([6, 12, 24].map(getMemoryTitle)).toEqual(['Il y a six mois', 'Il y a un an', 'Il y a 2 ans']);
    });

    it('parle de la carte, du lot ou du booster', () => {
        const date = day(2026, 12, 29);
        const bought = { cards: [card(1, date, { name: 'Mew', purchase_price: 14, acquisition_type: 'achat' })], date };
        expect(describeMemory(bought)).toEqual({ text: 'Tu ajoutais Mew', detail: '29 décembre 2026, achetée 14,00€' });
        const many = { cards: [card(1, date), card(2, date)], date };
        expect(describeMemory(many)).toEqual({ text: 'Tu ajoutais 2 cartes', detail: '29 décembre 2026' });
        const openings = [{ opened_at: date.toISOString(), boosters: 1, set_id: 'a', set_name: '151' }, { opened_at: day(2026, 12, 28).toISOString(), boosters: 4, set_id: 'a', set_name: '151' }];
        expect(describeMemory(many, openings)).toEqual({ text: 'Tu ouvrais un booster 151', detail: '29 décembre 2026, 2 cartes' });
        openings.push({ opened_at: date.toISOString(), boosters: 2, set_id: 'b', set_name: 'Autre' });
        expect(describeMemory(many, openings).text).toBe('Tu ouvrais 3 boosters');
    });
});

describe('ligne de l Accueil', () => {
    it('reste masquee sans souvenir, et echappe les noms', async () => {
        document.body.innerHTML = '<div id="dashboard-memory" hidden></div>';
        window.loadBoosterOpenings = vi.fn(() => Promise.resolve([]));
        const el = document.getElementById('dashboard-memory');
        window.allCollectionCards = [];
        renderMemory();
        expect(el.hidden).toBe(true);
        expect(window.loadBoosterOpenings).not.toHaveBeenCalled();

        const lastYear = new Date();
        lastYear.setDate(Math.min(lastYear.getDate(), 28));
        vi.useFakeTimers({ now: lastYear, toFake: ['Date'] });
        const date = new Date(lastYear.getFullYear() - 1, lastYear.getMonth(), lastYear.getDate(), 12);
        window.allCollectionCards = [card(1, date, { name: '<b>x</b>' })];
        renderMemory();
        vi.useRealTimers();
        expect(el.hidden).toBe(false);
        expect(el.querySelector('b')).toBeNull();
        expect(el.textContent).toContain('Il y a un an');
    });
});
