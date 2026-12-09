import { describe, it, expect, vi, beforeEach } from 'vitest';
import '../modules/utils.js';

// Bouton "Annuler" des messages (annulation d'une suppression).
describe('showMessage avec action', () => {
    beforeEach(() => { document.body.innerHTML = '<div id="message-container"></div>'; });
    const texts = () => [...document.querySelectorAll('.message span')].map(e => e.textContent);
    const click = async () => { document.querySelector('.message-action').click(); await Promise.resolve(); await Promise.resolve(); };

    it('reste affiche quand un autre message arrive, et n est remplace que par une autre action', () => {
        window.showMessage('Carte supprimée', 'success', { label: 'Annuler', run: () => true });
        window.showMessage('Autre', 'success');
        window.showMessage('Encore', 'success');
        expect(texts()).toEqual(['Carte supprimée', 'Encore']);
        window.showMessage('Deux cartes', 'success', { label: 'Annuler', run: () => true });
        expect(texts()).toEqual(['Deux cartes']);
    });

    it('lance l action une seule fois puis disparait', async () => {
        const run = vi.fn(async () => true);
        window.showMessage('Carte supprimée', 'success', { label: 'Annuler', run });
        const button = document.querySelector('.message-action');
        button.click();
        button.click();
        await click().catch(() => {});
        expect(run).toHaveBeenCalledTimes(1);
        expect(texts()).toEqual([]);
    });

    it('permet de reessayer apres un echec', async () => {
        window.showMessage('Carte supprimée', 'success', { label: 'Annuler', run: async () => false });
        await click();
        expect(document.querySelector('.message-action').disabled).toBe(false);
    });
});
