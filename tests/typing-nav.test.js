import { describe, it, expect } from 'vitest';
import '../components/navigation/MobileBottomNavigation.js';

// 1.9.1 : la barre du bas s'efface tant que le clavier du téléphone est ouvert.
describe('barre du bas pendant la saisie', () => {
    const typingOn = html => {
        document.body.innerHTML = html;
        document.body.firstElementChild.focus();
        return document.body.classList.contains('is-typing');
    };

    it('s efface pour un champ de texte et revient ensuite', () => {
        expect(typingOn('<input type="text">')).toBe(true);
        document.activeElement.blur();
        expect(document.body.classList.contains('is-typing')).toBe(false);
        expect(typingOn('<textarea></textarea>')).toBe(true);
    });

    it('reste pour ce qui n ouvre pas le clavier', () => {
        for (const html of ['<input type="checkbox">', '<input type="text" readonly>', '<button></button>', '<select></select>']) {
            expect(typingOn(html)).toBe(false);
        }
    });

    it('reste effacee en passant d un champ a l autre', () => {
        document.body.innerHTML = '<input id="a"><input id="b">';
        document.getElementById('a').focus();
        document.getElementById('b').focus();
        expect(document.body.classList.contains('is-typing')).toBe(true);
    });
});

// 1.10.1 : « Plus » est une fenêtre comme les autres.
describe('menu Plus', () => {
    it('s ouvre sur la page active et se ferme', () => {
        document.body.innerHTML = '<nav id="mobile-bottom-nav-container"></nav><div id="mobile-more-overlay"><div id="mobile-more-panel"></div></div>';
        globalThis.TAB_ROUTES = {};
        window.updateMobileBottomNav('tab-goals');
        window.openMobileMorePanel();
        const overlay = document.getElementById('mobile-more-overlay');
        expect(overlay.classList.contains('active')).toBe(true);
        expect(overlay.querySelector('[aria-current]').textContent).toBe('Progression');
        window.closeMobileMorePanel();
        expect(overlay.classList.contains('active')).toBe(false);
    });
});
