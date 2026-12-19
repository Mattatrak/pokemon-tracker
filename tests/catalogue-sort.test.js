import { describe, it, expect } from 'vitest';
// Effet de bord : sortSearchResults appelle getSetIdFromTcgdexId (utils.js) comme référence globale.
import '../modules/utils.js';

// jsdom n'a pas matchMedia, que cards.js lit au chargement (taille de page du catalogue).
window.matchMedia = window.matchMedia || (() => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
const { sortSearchResults } = await import('../modules/cards.js');

// Le tri par défaut de la page Ajouter ne doit dépendre que de l'identifiant des cartes (présent dans la
// liste brève de TCGdex) : il s'applique avant que les fiches complètes soient chargées.
describe('sortSearchResults (tri par défaut par set)', () => {
    it('regroupe par set puis ordonne les numéros de façon naturelle, sans fiche complète', () => {
        const briefs = [
            { id: 'sv03-10', localId: '10', name: 'B' },
            { id: 'base1-4', localId: '4', name: 'A' },
            { id: 'sv03-2', localId: '2', name: 'C' },
            { id: 'base1-25', localId: '25', name: 'D' }
        ];
        expect(sortSearchResults(briefs).map(c => c.id)).toEqual(['base1-4', 'base1-25', 'sv03-2', 'sv03-10']);
    });

    it('ne modifie pas le tableau reçu', () => {
        const briefs = [{ id: 'sv03-2', localId: '2' }, { id: 'base1-4', localId: '4' }];
        sortSearchResults(briefs);
        expect(briefs[0].id).toBe('sv03-2');
    });
});
