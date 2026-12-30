import { describe, it, expect, vi } from 'vitest';
import '../modules/keyboard.js';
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

// 1.16.0 : toucher la page ailleurs que dans un champ range le clavier.
describe('toucher ailleurs que dans un champ', () => {
    const touch = (id, ...types) => types.forEach(type => document.getElementById(id).dispatchEvent(new Event(type, { bubbles: true })));
    const setup = () => {
        document.body.innerHTML = '<input id="a"><label id="l" for="b">Nom</label><input id="b"><p id="p"></p><button id="x"></button>';
        document.getElementById('a').focus();
    };

    it('range le clavier, au toucher comme au defilement', () => {
        vi.useFakeTimers();
        setup();
        touch('p', 'touchend');
        expect(document.activeElement.id).toBe('a');
        vi.advanceTimersByTime(100);
        expect(document.activeElement).toBe(document.body);
        setup();
        touch('p', 'touchmove');
        expect(document.activeElement).toBe(document.body);
        vi.useRealTimers();
    });

    it('le laisse d un champ a l autre', () => {
        vi.useFakeTimers();
        setup();
        for (const id of ['a', 'b', 'l']) touch(id, 'touchmove', 'touchend');
        vi.advanceTimersByTime(100);
        expect(document.activeElement.id).toBe('a');
        vi.useRealTimers();
    });

    it('laisse un bouton rouvrir le champ', () => {
        vi.useFakeTimers();
        setup();
        document.getElementById('x').onclick = () => document.getElementById('a').focus();
        touch('x', 'touchend', 'click');
        vi.advanceTimersByTime(100);
        expect(document.activeElement.id).toBe('a');
        vi.useRealTimers();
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
