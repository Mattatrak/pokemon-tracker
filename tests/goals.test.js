import { describe, it, expect, vi, beforeEach } from 'vitest';

// Audit 2026-12-23, N4 : objectifs par Pokémon ou illustrateur.
import '../modules/utils.js';
import '../modules/booster-history.js';
import '../modules/booster.js';
import '../modules/finder.js';
import '../modules/goals.js';
import { goalPercent, selectGoalCards, countOwnedPokemon, loadGoals, getPinnedGoal, renderGoals, renderGoalSection, pinSetGoal, unpinGoal, fetchGoalCards } from '../modules/goals.js';
import { sanitizeBackup } from '../modules/import-export.js';
import pokemonNames from '../data/pokemon-names.js';

const series = [
    { id: 'sv', name: 'Écarlate et Violet', releaseDate: '2023-03-31', sets: [{ id: 'sv01', name: 'EV1' }, { id: 'sv02', name: 'EV2' }] },
    { id: 'base', name: 'Base', releaseDate: '1999-01-09', sets: [{ id: 'base1', name: 'Set de base' }] }
];
const catalogue = [
    { id: 'base1-58', localId: '58', name: 'Pikachu' },
    { id: 'sv01-10', localId: '10', name: 'Pikachu', image: 'https://assets.tcgdex.net/fr/sv/sv01/10' },
    { id: 'sv01-9', localId: '9', name: '<b>Pikachu' },
    { id: 'sv02-1', localId: '1', name: 'Pikachu-ex' },
    { id: 'A1-1', localId: '1', name: 'Pikachu' }
];

describe('calculs', () => {
    it('n affiche 100 % qu une fois complet', () => {
        expect([[0, 0], [1, 3], [999, 1000], [3, 3]].map(([owned, total]) => goalPercent(owned, total))).toEqual([0, 33, 99, 100]);
    });

    it('range les cartes de la plus recente a la plus ancienne et respecte la premiere serie', () => {
        const ids = from => selectGoalCards(catalogue.slice(0, 4), from, series).map(card => card.id);
        expect(ids(null)).toEqual(['sv02-1', 'sv01-9', 'sv01-10', 'base1-58']);
        expect(ids('sv')).toEqual(['sv02-1', 'sv01-9', 'sv01-10']);
        expect(ids('base')).toHaveLength(4);
    });

    it('reconnait le Pokemon dans le nom d une carte, une fois par carte', () => {
        const names = ['Pikachu de Sacha', 'Pikachu de Sacha', 'Dracaufeu-ex', 'M. Mime de Galar', 'Mewtwo', 'Méga-Dracaufeu X', 'Potion']
            .map((name, index) => ({ id: index, name, tcgdex_id: index < 2 ? 'x-1' : `x-${index + 1}` }));
        expect([...countOwnedPokemon(names, pokemonNames)].map(([dex, cards]) => [dex, cards.size])).toEqual([[25, 1], [6, 2], [122, 1], [150, 1]]);
        expect(pokemonNames).toHaveLength(1025);
    });

    it('garde les objectifs dans la sauvegarde', () => {
        const goal = { kind: 'pokemon', target: '25', name: 'Pikachu', from_series: 'sv', pinned: true };
        const { goals } = sanitizeBackup({ version: 1, goals: [{ ...goal, id: 'a', user_id: 'u', autre: 1 }, { kind: 'set' }] });
        expect(goals).toEqual([goal]);
    });
});

describe('ecrans', () => {
    let rows;
    let missing;
    const go = hash => window.history.replaceState(null, '', hash);
    const click = selector => document.querySelector(selector).click();
    const text = () => document.body.textContent.replace(/\s+/g, ' ');
    const flush = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setTimeout(resolve, 0)); };

    // Base simulée : filtre eq, écritures appliquées à rows
    const table = () => {
        let change = () => rows;
        const query = {
            insert: value => { change = () => { const row = { created_at: '2026-12-24', deadline: null, from_series: null, pinned: false, id: `g${rows.length}`, ...value }; rows.push(row); return [row]; }; return query; },
            update: value => { change = filter => rows.filter(filter).map(row => Object.assign(row, value)); return query; },
            delete: () => { change = filter => { rows = rows.filter(row => !filter(row)); return []; }; return query; },
            eq: (key, value) => { const run = change; change = () => run(row => row[key] === value); return query; },
            select: () => query,
            single: () => { const [data] = change(); return Promise.resolve({ data: { ...data }, error: null }); },
            then: resolve => { change(); resolve({ error: null }); }
        };
        return query;
    };

    beforeEach(() => {
        localStorage.clear();
        rows = [];
        missing = false;
        window.resetGoals();
        document.body.innerHTML = '<div id="tab-goals" class="active"><div id="goals-root"></div></div><div id="tab-progression" class="active"><div id="progression-goals"></div></div>';
        window.supabaseClient = { from: table };
        Object.assign(window, {
            allCollectionCards: [{ id: 7, name: 'Pikachu', tcgdex_id: 'sv01-10', illustrator: 'Morii', image: '' }],
            allTcgdexSeries: series, currentProgressionSetId: null, API_BASE: 'https://api.test',
            fetchAllRows: vi.fn(async () => { if (missing) throw { code: 'PGRST205' }; return rows.map(row => ({ ...row })); }),
            fetchWithTimeout: vi.fn(async () => ({ json: async () => catalogue })),
            ensureTcgdexSeriesLoaded: async () => {}, getStoredImageFilenames: async () => new Set(), markDashboardDirty: vi.fn(),
            dashboardFindBestObjectiveAuto: () => null, renderProgressionObjectiveControl: vi.fn(), resolveCachedLogoUrl: () => '',
            dashboardComputeSetProgress: setId => ({ setId, setName: 'EV1', owned: 1, total: 4, pct: 0.25, logo: '' }),
            showMessage: vi.fn(), showConfirmModal: vi.fn(async () => true), showCardDetail: vi.fn(), addFromProgression: vi.fn()
        });
        window.isPocketCardId ??= id => /^[A-Z]/.test(id);
    });

    it('cree un objectif, l affiche sur l Accueil, ouvre ses cartes puis le supprime', async () => {
        go('#/objectifs/nouveau/pokemon/25');
        await renderGoals();
        expect(text()).toContain('1/4 cartes'); // sans la carte Pocket
        click('[data-value="from"]');
        document.getElementById('goal-from').value = 'sv';
        document.getElementById('goal-from').dispatchEvent(new Event('change', { bubbles: true }));
        expect(text()).toContain('1/3 cartes');
        click('[data-action="save"]');
        await flush();
        expect(rows).toMatchObject([{ kind: 'pokemon', target: '25', name: 'Pikachu', from_series: 'sv' }]);
        expect(window.location.hash).toBe(`#/objectifs/${rows[0].id}`);

        await renderGoals();
        expect(text()).toContain('1 sur 3 cartes, depuis Écarlate et Violet');
        expect(document.querySelector('#goals-root b')).toBeNull();
        click('[data-action="pin"]');
        await flush();
        expect(getPinnedGoal().name).toBe('Pikachu');
        click('.goal-card.missing');
        expect(window.addFromProgression).toHaveBeenCalledWith('sv02-1', null);
        click('[data-id="sv01-10"]');
        expect(window.showCardDetail).toHaveBeenCalledWith(7);
        click('[data-action="filter"][data-value="owned"]');
        await flush();
        expect(document.querySelectorAll('.goal-card')).toHaveLength(1);

        const list = await fetchGoalCards(rows[0].id);
        expect(list[0]).toMatchObject({ id: 'sv02-1', localId: '1', setId: 'sv02', setName: 'EV2' });
        expect(await fetchGoalCards('inconnu')).toBeNull();

        click('[data-action="delete"]');
        await flush();
        expect(rows).toEqual([]);
        expect(window.location.hash).toBe('#/objectifs');
    });

    it('ne garde qu un objectif sur l Accueil', async () => {
        rows = [{ id: 'a', kind: 'pokemon', target: '25', name: 'Pikachu', from_series: null, pinned: true, created_at: '2026-12-01' }];
        window.currentProgressionSetId = 'sv01';
        await pinSetGoal();
        expect(rows.map(row => [row.target, row.pinned])).toEqual([['25', false], ['sv01', true]]);
        await unpinGoal();
        expect(rows.some(row => row.pinned)).toBe(false);
    });

    it('reprend l extension epinglee avant la table, une seule fois', async () => {
        localStorage.setItem('dashboardPinnedObjective', JSON.stringify({ setId: 'sv01', deadline: '2027-01-31' }));
        expect(getPinnedGoal()).toMatchObject({ kind: 'set', target: 'sv01' });
        await loadGoals();
        expect(rows).toMatchObject([{ kind: 'set', target: 'sv01', name: 'EV1', deadline: '2027-01-31', pinned: true }]);
        expect(localStorage.getItem('dashboardPinnedObjective')).toBeNull();
    });

    it('sans la table, garde l ancien objectif et le dit', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        missing = true;
        localStorage.setItem('dashboardPinnedObjective', JSON.stringify({ setId: 'sv01' }));
        renderGoalSection();
        await flush();
        expect(text()).toContain('1/4 cartes');
        expect(text()).toContain('script SQL des objectifs');
        window.currentProgressionSetId = 'sv02';
        await pinSetGoal();
        expect(window.showMessage).toHaveBeenCalledWith(expect.stringContaining('script SQL'), 'error');
        expect(getPinnedGoal().target).toBe('sv01');
    });
});
