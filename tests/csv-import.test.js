import { describe, it, expect } from 'vitest';
import { parseCsvDate } from '../modules/utils.js';
import { normalizeCsvRow } from '../modules/import-export.js';

// Audit 2026-12, lot 4 : import CSV.
describe('parseCsvDate', () => {
    it('accepte jj/mm/aaaa, jj/mm/aa et aaaa-mm-jj', () => {
        expect(parseCsvDate('15/03/2026')).toBe('2026-03-15');
        expect(parseCsvDate('5/3/26')).toBe('2026-03-05');
        expect(parseCsvDate('2026-03-15')).toBe('2026-03-15');
    });

    it('refuse une date absente, illisible ou inexistante', () => {
        expect(parseCsvDate('')).toBeNull();
        expect(parseCsvDate('99/99/2026')).toBeNull();
        expect(parseCsvDate('31/02/2026')).toBeNull();
        expect(parseCsvDate('hier')).toBeNull();
    });
});

describe('normalizeCsvRow', () => {
    it('lit les colonnes du fichier exporté par l application', () => {
        const row = normalizeCsvRow({
            'Nom': 'Pikachu', 'Série': 'Base', 'Numéro': '25', 'État': 'LP', 'Quantité': '2',
            'Prix payé (€)': '3.50', 'Valeur marché (€)': '9.00', 'Obtention': 'Booster',
            'Ajoutée le': '15/03/2026', 'ID TCGdex': 'base1-58', 'Finition': 'reverse'
        });
        expect(row).toMatchObject({
            nom: 'Pikachu', condition: 'LP', quantity: 2, purchasePrice: 3.5,
            acquisitionType: 'pack', date: '2026-03-15', tcgdexId: 'base1-58', finish: 'reverse'
        });
    });

    it('lit le modele et remplace les valeurs invalides', () => {
        const row = normalizeCsvRow({ Nom: 'Pikachu', Etat: 'xx', Quantite: '-4', Prix: '-1', Date: '31/02/2026', Finition: '<b>' });
        expect(row).toMatchObject({ condition: 'NM', quantity: 1, purchasePrice: 0, finish: 'normal', date: null, badDate: true, tcgdexId: null });
    });
});
