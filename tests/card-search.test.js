import { describe, it, expect } from 'vitest';
import '../modules/utils.js';
import { parseCardSearch, getSearchAnchor, getAccentVariants, getFuzzyFragments, filterCardsByQuery, isOneTypoAway, isPocketCardId } from '../modules/card-search.js';

// Audit 2026-12-23, C1/C2/C6 : une carte se cherche comme on la lit.
const cards = [
    { id: 'sv03.5-199', name: 'Dracaufeu-ex', sets: ['151'], number: '199', totals: [165, 207] },
    { id: 'sv03.5-006', name: 'Dracaufeu-ex', sets: ['151'], number: '006', totals: [165, 207] },
    { id: 'ex3-100', name: 'Dracaufeu', sets: ['EX Dragon'], number: '100', totals: [97] },
    { id: 'sv04-199', name: 'Groudon', sets: ['Faille Paradoxe', 'Paradox Rift'], number: '199', totals: [182, 266] },
    { id: 'sv03.5-025', name: 'Pikachu', sets: ['151'], number: '025', totals: [165, 207] },
    { id: 'swsh7-125', name: 'Évoli', sets: ['Évolution Céleste'], number: '125', totals: [203], illustrator: 'Yuka Morii' },
    { id: 'swsh12-TG12', name: 'Hoothoot', sets: ['Tempête Argentée'], number: 'TG12', totals: [195] }
];
const find = (search, options) => filterCardsByQuery(cards, parseCardSearch(search), c => c, options).map(c => c.id);

describe('filterCardsByQuery', () => {
    it('croise nom, série et numéro, dans n’importe quel ordre', () => {
        expect(find('dracaufeu 151')).toEqual(['sv03.5-199', 'sv03.5-006']);
        expect(find('199 dracaufeu')).toEqual(['sv03.5-199']);
        expect(find('25 151')).toEqual(['sv03.5-025']);
        expect(find('groudon paradox')).toEqual(['sv04-199']);
    });

    it('comprend le numéro imprimé sur la carte', () => {
        expect(find('199/165')).toEqual(['sv03.5-199']);
        expect(find('006/165')).toEqual(['sv03.5-006']);
        expect(find('6 / 165')).toEqual(['sv03.5-006']);
        expect(find('TG12/TG30')).toEqual(['swsh12-TG12']);
        expect(find('dracaufeu 199/165')).toEqual(['sv03.5-199']);
    });

    it('cherche un numéro exact, sans ramener 125 pour 25', () => {
        expect(find('25')).toEqual(['sv03.5-025']);
    });

    it('ignore accents, casse et tirets', () => {
        expect(find('EVOLI')).toEqual(['swsh7-125']);
        expect(find('Dracaufeu-EX')).toEqual(find('dracaufeu ex'));
    });

    it('« ex » désigne la version de la carte, sauf si seule la série correspond', () => {
        expect(find('dracaufeu ex')).toEqual(['sv03.5-199', 'sv03.5-006']);
        expect(find('ex dragon')).toEqual(['ex3-100']);
    });

    it('trouve par illustrateur', () => {
        expect(find('yuka morii')).toEqual(['swsh7-125']);
    });

    it('n’accepte une faute que sur demande', () => {
        expect(find('pikatchu')).toEqual([]);
        expect(find('pikatchu 151', { fuzzy: true })).toEqual(['sv03.5-025']);
        expect(find('zzzzzz', { fuzzy: true })).toEqual([]);
    });

    it('ne renvoie rien sans mot exploitable', () => {
        expect(find(' /-! ')).toEqual([]);
    });
});

describe('requêtes envoyées à TCGdex', () => {
    it('part du mot le plus long, sinon du premier numéro', () => {
        expect(getSearchAnchor(parseCardSearch('ex dracaufeu 151')).value).toBe('dracaufeu');
        expect(getSearchAnchor(parseCardSearch('025 151')).value).toBe('25');
        expect(getSearchAnchor(parseCardSearch('?'))).toBeNull();
    });

    it('propose les écritures accentuées', () => {
        expect(getAccentVariants('evoli')).toContain('évoli');
        expect(getAccentVariants('tenefix')).toContain('ténéfix');
        expect(getAccentVariants('foret')).toContain('forêt');
    });

    it('garde une moitié intacte malgré une faute', () => {
        expect(getFuzzyFragments('pikatchu')).toEqual(['pika', 'tchu']);
        expect(getFuzzyFragments('mew')).toEqual([]);
    });
});

describe('isOneTypoAway', () => {
    it('accepte une lettre en trop, manquante, remplacée ou deux lettres inversées', () => {
        ['pikatchu', 'pikchu', 'pikachi', 'pikcahu', 'pikachu'].forEach(w => expect(isOneTypoAway(w, 'pikachu')).toBe(true));
        ['pikatchou', 'raichu', 'pika'].forEach(w => expect(isOneTypoAway(w, 'pikachu')).toBe(false));
    });
});

describe('isPocketCardId', () => {
    it('reconnaît les séries du jeu mobile', () => {
        ['A1-036', 'A2b-010', 'P-A-001', 'B2a-1'].forEach(id => expect(isPocketCardId(id)).toBe(true));
        ['sv03.5-199', 'base1-4', '2024sv-1', undefined].forEach(id => expect(isPocketCardId(id)).toBe(false));
    });
});

describe('total en cours de frappe', () => {
    const cards = [{ id: 'a', number: '25', totals: [165] }, { id: 'b', number: '25', totals: [102] }];
    const find = (search, options) => filterCardsByQuery(cards, parseCardSearch(search), c => ({ name: 'Pikachu', sets: [], ...c }), options).map(c => c.id);
    it('« 25/1 » ne trouve rien, sauf si le total peut etre incomplet', () => {
        expect(find('25/1')).toEqual([]);
        expect(find('25/1', { partialTotal: true })).toEqual(['a', 'b']);
        expect(find('25/16', { partialTotal: true })).toEqual(['a']);
        expect(find('25/165')).toEqual(['a']);
    });
});
