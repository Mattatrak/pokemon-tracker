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
