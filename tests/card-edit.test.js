import { describe, it, expect, beforeEach, vi } from 'vitest';
import '../modules/utils.js';
import '../modules/card-sheet.js';
import { buildAddSheetHtml } from '../modules/card-edit.js';

const wait = () => new Promise(resolve => setTimeout(resolve));
const value = id => document.getElementById(id).value;
const pick = (id, choice) => document.querySelector(`[data-for="${id}"] [data-value="${choice}"]`).click();
const pressed = id => document.querySelector(`[data-for="${id}"] [aria-pressed="true"]`)?.dataset.value;

let sent;
const card = { id: 5, tcgdex_id: 'sv-1', name: 'Mew', series: '151', number: '1', image: 'https://moi/1.jpg', condition: 'LP', finish: 'reverse', quantity: 2, acquisition_type: 'achat', purchase_price: 3.333, market_value: 4, notes: 'Cadeau' };

beforeEach(() => {
    document.body.innerHTML = '<div id="card-detail-overlay"><div id="card-detail-card"></div></div>';
    sent = null;
    window.getCardLandingSheenHtml = () => '';
    window.getSeriesLogoUrl = () => 'https://moi/logo.webp';
    window.getModalUploadPlaceholder = () => '';
    window.initHoloDetailEffect = () => {};
    window.allTcgdexSeries = [];
    window.ensureFlatpickrLoaded = async () => {};
    window.flatpickr = () => {};
    window.showCardDetail = vi.fn();
    window.showMessage = vi.fn();
    window.applyCollectionChange = async () => {};
    window.recordValueSnapshot = async () => {};
    window.allCollectionCards = [{ ...card }];
    window.fetchSetCardDetail = async () => ({ id: 'sv-1', localId: '1', variants_detailed: [{ type: 'Normal' }, { type: 'Reverse' }, { type: 'Reverse', foil: 'Master Ball' }] });
    window.supabaseClient = { from: () => ({ update: payload => { sent = payload; return { eq: () => ({ select: async () => ({ data: [], error: null }) }) }; } }) };
});

describe('page Modifier', () => {
    it('part de l exemplaire enregistre, rien a enregistrer', () => {
        showCardEditForm(5);
        expect([pressed('edit-condition'), pressed('edit-finish'), pressed('edit-acquisition')]).toEqual(['LP', 'reverse', 'achat']);
        expect(document.getElementById('edit-save-btn').disabled).toBe(true);
        expect(document.getElementById('edit-purchase-price-label').textContent).toBe('Prix payé par carte');
    });

    it('garde le choix fait avant l arrivee des finitions', async () => {
        showCardEditForm(5);
        await wait();
        expect([...document.querySelectorAll('[data-for="edit-finish"] button')].map(b => b.dataset.value)).toEqual(['normal', 'reverse', 'Master Ball']);
        expect(pressed('edit-finish')).toBe('reverse');
    });

    it('garde une finition que TCGdex ne liste pas', async () => {
        window.allCollectionCards = [{ ...card, finish: 'Poke Ball' }];
        showCardEditForm(5);
        await wait();
        expect(pressed('edit-finish')).toBe('Poke Ball');
    });

    it('enregistre les choix, sans arrondir un prix non modifie', async () => {
        showCardEditForm(5);
        await wait();
        pick('edit-condition', 'HP');
        pick('edit-finish', 'Master Ball');
        document.querySelector('[data-step="1"]').click();
        await saveCardEdits(5, document.getElementById('edit-save-btn'));
        expect(sent).toMatchObject({ condition: 'HP', finish: 'Master Ball', quantity: 3, purchase_price: 3.333, notes: 'Cadeau' });
    });

    it('cache le prix et remet zero pour une carte de booster', async () => {
        showCardEditForm(5);
        pick('edit-acquisition', 'pack');
        expect(document.getElementById('edit-purchase-price-group').hidden).toBe(true);
        await saveCardEdits(5, document.getElementById('edit-save-btn'));
        expect(sent).toMatchObject({ acquisition_type: 'pack', purchase_price: 0 });
    });

    it('ne descend pas sous un exemplaire', () => {
        showCardEditForm(5);
        for (let i = 0; i < 4; i++) document.querySelector('[data-step="-1"]').click();
        expect(value('edit-quantity')).toBe('1');
    });
});

describe('page Ajouter', () => {
    const missing = { id: 'sv-2', localId: '2', name: 'Mewtwo', set: { name: '151' }, image: 'https://img/2', variants_detailed: [{ type: 'Normal' }, { type: 'Reverse' }], pricing: { cardmarket: { avg: 12 } } };
    const defaults = { condition: 'LP', quantity: 2, acquisitionType: 'achat', purchasePrice: 3, date: null };
    const open = options => openFormSheet('quickadd', buildAddSheetHtml(missing, { defaults, finish: 'normal', ...options }));

    beforeEach(() => { window.getQuickAddUploadPlaceholderHtml = () => ''; });

    it('reprend les reglages d ajout rapide', () => {
        open({ finish: 'reverse' });
        expect([value('quickadd-condition'), value('quickadd-quantity'), value('quickadd-acquisition'), value('quickadd-purchase-price'), value('quickadd-finish')])
            .toEqual(['LP', '2', 'achat', '3', 'reverse']);
        expect(document.getElementById('quickadd-submit-btn').disabled).toBe(false);
    });

    it('ne propose pas une finition que la carte n a pas', () => {
        open({ finish: 'Master Ball' });
        expect(value('quickadd-finish')).toBe('normal');
    });

    it('cache le prix pour une carte de booster et compte les exemplaires', () => {
        open({ defaults: { ...defaults, acquisitionType: 'pack' } });
        expect(document.getElementById('quickadd-purchase-price-group').hidden).toBe(true);
        pick('quickadd-acquisition', 'achat');
        document.querySelector('[data-step="1"]').click();
        expect(document.getElementById('quickadd-purchase-price-group').hidden).toBe(false);
        expect(value('quickadd-quantity')).toBe('3');
    });
});

describe('glisser sur la fenetre d ajout', () => {
    const missing = { id: 'sv-2', localId: '2', name: 'Mewtwo', set: { name: '151' } };
    const open = () => openFormSheet('quickadd', buildAddSheetHtml(missing, { defaults: { condition: 'NM', quantity: 1, acquisitionType: 'pack' }, finish: 'normal' }));

    beforeEach(() => {
        window.getQuickAddUploadPlaceholderHtml = () => '<input type="file" id="quickadd-upload-input">';
        window.customQuickAddImage = null;
    });

    it('marche tant que rien n est saisi', () => {
        open();
        expect(canSwipeFormSheet()).toBe(true);
        pick('quickadd-condition', 'LP');
        expect(canSwipeFormSheet()).toBe(false);
        pick('quickadd-condition', 'NM');
        expect(canSwipeFormSheet()).toBe(true);
    });

    it('se bloque pendant la frappe ou apres l envoi d une image', () => {
        open();
        document.getElementById('quickadd-quantity').focus();
        expect(canSwipeFormSheet()).toBe(false);
        document.activeElement.blur();
        window.customQuickAddImage = 'https://moi/2.jpg';
        expect(canSwipeFormSheet()).toBe(false);
    });

    it('ne concerne pas Modifier', () => {
        showCardEditForm(5);
        expect(canSwipeFormSheet()).toBe(false);
        expect(isFormSheetUntouched()).toBe(true); // mais elle se ferme d'un geste
        pick('edit-condition', 'HP');
        expect(isFormSheetUntouched()).toBe(false);
    });
});

describe('carte vivante de l ajout', () => {
    const missing = { id: 'sv-3', localId: '3', name: 'Mew', image: 'https://img/3', set: { name: '151', cardCount: { total: 3 } }, variants_detailed: [{ type: 'Normal' }, { type: 'Reverse' }] };
    const open = (rows) => {
        window.allCollectionCards = rows;
        openFormSheet('quickadd', buildAddSheetHtml(missing, { defaults: { condition: 'NM', quantity: 1, acquisitionType: 'pack' }, finish: 'normal' }));
        return document.querySelector('.sheet-place').textContent;
    };
    beforeEach(() => { window.getQuickAddUploadPlaceholderHtml = () => ''; });

    it('annonce la place de la carte dans le set', () => {
        expect(open([])).toBe('Ta 1re carte sur 3');
        expect(open([{ tcgdex_id: 'sv-1' }])).toBe('Ta 2e carte sur 3');
        expect(open([{ tcgdex_id: 'sv-1' }, { tcgdex_id: 'sv-2' }])).toBe('La dernière carte du set !');
        expect(open([{ tcgdex_id: 'sv-3' }])).toBe('Un exemplaire de plus');
    });

    it('suit la finition et le nombre d exemplaires', () => {
        open([]);
        pick('quickadd-finish', 'reverse');
        for (let i = 0; i < 4; i++) document.querySelector('[data-step="1"]').click();
        const { finish, copies } = document.querySelector('.sheet-card').dataset;
        expect([finish, copies, document.querySelector('.sheet-copies').textContent]).toEqual(['reverse', '3', '×5']);
    });
});
