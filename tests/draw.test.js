import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import '../modules/utils.js';
import '../modules/booster-history.js';
import '../modules/booster.js';
import '../modules/finder.js';
import '../modules/draw.js';
import { drawDay, getDrawableCards, computeDrawState, pickDrawHand, getReminderDates, renderDraw, renderDrawWidget, startDrawReminder } from '../modules/draw.js';
import { sanitizeBackup } from '../modules/import-export.js';

const makeCards = (count, rarity = 'Double rare') => Array.from({ length: count }, (_, i) => ({
    id: i + 1, tcgdex_id: `x-${i + 1}`, name: `Carte ${i + 1}`, rarity, image: `https://assets.tcgdex.net/fr/x/x/${i + 1}/high.webp`
}));
const dayAfter = (day, count) => new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10);

// Joue un tournoi entier, comme le fait la page
function playTournament(cards, rows = []) {
    const sizes = [];
    for (let i = 0; i < 200; i++) {
        const state = computeDrawState(rows, cards);
        const drawn_on = dayAfter('2026-01-01', rows.length);
        const hand = pickDrawHand(state, drawn_on);
        sizes.push(hand.length);
        rows.push({ drawn_on, tournament: state.tournament, round: state.round, cards: hand.map(c => c.tcgdex_id), winner: hand[0].tcgdex_id, champion: Boolean(state.final) });
        if (state.final) return { rows, sizes };
    }
    throw new Error('tournoi sans fin');
}

describe('tournoi', () => {
    it('ecarte les communes, peu communes, doublons et cartes sans image', () => {
        const cards = [...makeCards(3), { ...makeCards(1)[0], id: 9 }, ...[['c', 'Commune'], ['u', 'Peu Commune'], ['s', 'Sans Rareté']].map(([id, rarity]) => ({ id, tcgdex_id: id, rarity, image: 'i' })), { id: 8, tcgdex_id: 'n', rarity: 'Rare', image: '' }];
        expect([...getDrawableCards(cards).keys()]).toEqual(['x-1', 'x-2', 'x-3', 's']);
    });

    it('va jusqu a une championne, sans soir a une seule carte, quel que soit le nombre de cartes', () => {
        for (const count of [2, 3, 5, 6, 7, 11, 26, 51, 52, 126, 131]) {
            const { rows, sizes } = playTournament(makeCards(count));
            expect(Math.min(...sizes), `${count} cartes`).toBeGreaterThan(1);
            expect(Math.max(...sizes)).toBeLessThanOrEqual(5);
            const first = rows.filter(row => row.round === 1).flatMap(row => row.cards);
            expect(first).toHaveLength(count); // chacune passe une fois
            expect(new Set(first).size).toBe(count);
            expect(computeDrawState(rows, makeCards(count))).toMatchObject({ tournament: 2, round: 1, nights: 0 });
        }
        expect(playTournament(makeCards(51)).rows).toHaveLength(15);
    });

    it('donne le meme tirage pour un meme soir, un autre le lendemain', () => {
        const hand = (cards, day) => pickDrawHand(computeDrawState([], cards), day).map(c => c.id).sort();
        expect(hand(makeCards(50), '2026-12-24')).toEqual(hand(makeCards(50).reverse(), '2026-12-24'));
        expect(hand(makeCards(50), '2026-12-24')).not.toEqual(hand(makeCards(50), '2026-12-25'));
    });

    it('montre la plus rare en dernier, Futuristic Rare comprise', () => {
        const cards = makeCards(3).map((card, i) => ({ ...card, rarity: ['Futuristic Rare', 'Illustration spéciale rare', 'Rare'][i] }));
        expect(pickDrawHand(computeDrawState([], cards), '2026-12-24').map(c => c.id)).toEqual([3, 2, 1]);
    });

    it('suit les cartes vendues ou ajoutees', () => {
        const row = { drawn_on: '2026-01-01', tournament: 1, round: 1, cards: ['x-1', 'x-2', 'x-3'], winner: 'x-1', champion: false };
        // la qualifiee est vendue, il ne reste personne : nouveau tournoi
        expect(computeDrawState([row], makeCards(3).slice(1))).toMatchObject({ tournament: 2, round: 1, final: true });
        expect(computeDrawState([row], makeCards(8))).toMatchObject({ tournament: 1, round: 1, kept: ['x-1'], entrants: 8 });
        expect(computeDrawState([], makeCards(1)).empty).toBe(true);
        expect(computeDrawState([], makeCards(9, 'Commune')).empty).toBe(true);
    });
});

describe('soir et rappel', () => {
    it('compte la nuit avec la veille', () => {
        expect(drawDay(new Date(2026, 11, 25, 1, 30))).toBe('2026-12-24');
        expect(drawDay(new Date(2026, 11, 25, 4, 0))).toBe('2026-12-25');
    });

    it('programme les soirs a venir, sauf ceux deja joues', () => {
        const now = new Date(2026, 11, 24, 18, 0);
        const dates = getReminderDates('20:30', new Set(), now);
        expect(dates).toHaveLength(14);
        expect(dates[0]).toEqual(new Date(2026, 11, 24, 20, 30));
        expect(getReminderDates('20:30', new Set(['2026-12-24']), now)[0]).toEqual(new Date(2026, 11, 25, 20, 30));
        expect(getReminderDates('09:00', new Set(), now)[0]).toEqual(new Date(2026, 11, 25, 9, 0));
    });

    it('garde les tirages dans la sauvegarde', () => {
        const row = { drawn_on: '2026-12-24', tournament: 1, round: 1, cards: ['a-1', 'b-2'], winner: 'a-1', winner_name: 'A', champion: false };
        const { eveningDraws } = sanitizeBackup({ version: 1, eveningDraws: [{ ...row, id: 'z', user_id: 'u', winner_image: 'https://evil.example/a.png' }, { ...row, cards: ['<b>', 'a'] }] });
        expect(eveningDraws).toEqual([row]);
    });
});

describe('ecrans', () => {
    let rows;
    let insertError;
    let notifier;
    const go = hash => window.history.replaceState(null, '', hash);
    const click = selector => document.querySelector(selector).click();
    const text = () => document.body.textContent.replace(/\s+/g, ' ');
    const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 0)); };

    beforeEach(() => {
        localStorage.clear();
        window.resetDraws();
        rows = [];
        insertError = null;
        document.body.innerHTML = '<div id="tab-dashboard" class="active"><div id="dashboard-daily-card-body"></div></div><div id="draw-root"></div>';
        notifier = { cancel: vi.fn(async () => {}), schedule: vi.fn(async () => {}), requestPermissions: vi.fn(async () => ({ display: 'granted' })), addListener: vi.fn() };
        delete window.Capacitor;
        window.matchMedia = () => ({ matches: true });
        window.scrollTo = vi.fn();
        window.supabaseClient = { from: () => ({ insert: async row => { if (!insertError) rows.push(row); return { error: insertError }; } }) };
        Object.assign(window, {
            allCollectionCards: makeCards(7).map((card, i) => ({ ...card, name: i === 0 ? '<b>Mew' : card.name })),
            fetchAllRows: vi.fn(async () => [...rows]), showMessage: vi.fn(), markDashboardDirty: vi.fn(), dashboardRerenderWidgetBody: () => renderDrawWidget(), showCardDetail: vi.fn()
        });
    });
    afterEach(() => vi.restoreAllMocks());

    async function playTonight() {
        go('#/tirage');
        await renderDraw();
        click('[data-action="open"]');
        await flush();
        while (!document.querySelector('[data-action="keep"]')) click('.draw-main');
        click('[data-action="pick"]');
        click('[data-action="keep"]');
        await flush();
    }

    it('ouvre, choisit, enregistre et met l Accueil a jour', async () => {
        renderDrawWidget();
        await flush();
        expect(text()).toContain('Prêt à ouvrir');
        await playTonight();
        expect(rows).toMatchObject([{ drawn_on: drawDay(), tournament: 1, round: 1, champion: false }]);
        expect(rows[0].cards).toHaveLength(4);
        expect(text()).toContain('est qualifiée');
        expect(text()).toContain('Encore 1 soir avant la finale');
        expect(document.getElementById('dashboard-daily-card-body').textContent).toContain('Ta préférée ce soir');
        expect(document.querySelector('b')).toBeNull();
        go('#/tirage/tournoi');
        await renderDraw();
        expect(text()).toContain('Qualifiées 1');
        click('[data-action="detail"]');
        expect(window.showCardDetail).toHaveBeenCalledOnce();
    });

    it('passe d une carte a l autre en glissant, sans compter l appui', async () => {
        go('#/tirage');
        await renderDraw();
        click('[data-action="open"]');
        await flush();
        const swipe = (dx, dy = 0) => {
            const card = document.querySelector('.draw-big');
            const send = (type, x, y) => {
                const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
                Object.defineProperty(event, 'pointerId', { value: 1 });
                card.dispatchEvent(event);
            };
            send('pointerdown', 200, 200);
            send('pointermove', 200 + dx / 2, 200 + dy / 2);
            send('pointermove', 200 + dx, 200 + dy);
            send('pointerup', 200 + dx, 200 + dy);
            if (card.isConnected) card.click(); // le navigateur clique après le relâchement
            else document.getElementById('draw-root').click();
        };
        swipe(-100);
        expect(text()).toContain('Carte 2 sur 4');
        swipe(100);
        expect(text()).toContain('Carte 1 sur 4');
        swipe(100); // rien avant la première
        swipe(-30); // trop court
        expect(text()).toContain('Carte 1 sur 4');
        click('.draw-big'); // un simple appui avance toujours
        expect(text()).toContain('Carte 2 sur 4');
        swipe(-100);
        swipe(-100);
        swipe(-100);
        expect(text()).toContain('Laquelle préfères-tu');
    });

    it('garde le choix si l enregistrement echoue, et reprend celui d un autre appareil', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        insertError = { code: '500' };
        await playTonight();
        expect(window.showMessage).toHaveBeenCalledWith(expect.stringContaining('réessaie'), 'error');
        expect(document.querySelector('[data-action="keep"]').disabled).toBe(false);
        insertError = { code: '23505' };
        rows = [{ drawn_on: drawDay(), tournament: 1, round: 1, cards: ['x-2', 'x-3'], winner: 'x-3', winner_name: 'Carte 3', champion: false }];
        click('[data-action="keep"]');
        await flush();
        expect(text()).toContain('Carte 3 est qualifiée');
    });

    it('dit quand la table manque', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        window.fetchAllRows = async () => { throw { code: 'PGRST205' }; };
        go('#/tirage');
        await renderDraw();
        expect(text()).toContain('script SQL du tirage du soir');
    });

    it('programme le rappel dans l appli iPhone et saute le soir joue', async () => {
        go('#/tirage/rappel');
        await renderDraw();
        expect(text()).toContain('Le rappel existe dans l\'appli iPhone');
        window.Capacitor = { Plugins: { LocalNotifications: notifier } };
        await renderDraw();
        const box = document.getElementById('draw-reminder-on');
        box.checked = true;
        box.dispatchEvent(new Event('change', { bubbles: true }));
        await flush();
        const planned = () => notifier.schedule.mock.lastCall[0].notifications;
        expect(planned().length).toBeGreaterThanOrEqual(13);
        expect(planned()[0].schedule.at).toBeInstanceOf(Date);
        await playTonight();
        expect(planned().every(n => drawDay(n.schedule.at) !== drawDay())).toBe(true);

        startDrawReminder();
        go('#/collection');
        notifier.addListener.mock.lastCall[1]({ notification: { id: 7003 } });
        expect(window.location.hash).toBe('#/tirage');
    });

    it('ne s active pas sans autorisation', async () => {
        window.Capacitor = { Plugins: { LocalNotifications: { ...notifier, requestPermissions: async () => ({ display: 'denied' }) } } };
        go('#/tirage/rappel');
        await renderDraw();
        document.getElementById('draw-reminder-on').checked = true;
        document.getElementById('draw-reminder-on').dispatchEvent(new Event('change', { bubbles: true }));
        await flush();
        expect(document.getElementById('draw-reminder-on').checked).toBe(false);
        expect(notifier.schedule).not.toHaveBeenCalled();
    });
});
