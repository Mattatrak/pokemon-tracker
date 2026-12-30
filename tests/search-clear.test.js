import { describe, it, expect, vi } from 'vitest';
import '../modules/search-clear.js';

// 1.16.0 : une croix au bout de chaque recherche.
describe('croix des recherches', () => {
    const setup = () => {
        document.body.innerHTML = '<input type="search" placeholder="Nom" value="mew">';
        const input = document.body.firstElementChild;
        input.getBoundingClientRect = () => ({ right: 300 });
        const onInput = vi.fn();
        input.addEventListener('input', onInput);
        return { input, onInput };
    };
    const touch = (input, type, x) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        event.touches = type === 'touchend' ? [] : [{ clientX: x }];
        input.dispatchEvent(event);
        return event;
    };

    it('vide le champ et previent la page', () => {
        const { input, onInput } = setup();
        input.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 290 }));
        expect(input.value).toBe('');
        expect(onInput).toHaveBeenCalledTimes(1);
    });

    it('ne fait rien ailleurs dans le champ, ni en defilant', () => {
        const { input } = setup();
        input.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 100 }));
        touch(input, 'touchstart', 290);
        touch(input, 'touchmove', 290);
        touch(input, 'touchend');
        expect(input.value).toBe('mew');
    });

    it('au doigt, n ouvre pas le clavier', () => {
        const { input } = setup();
        touch(input, 'touchstart', 290);
        expect(touch(input, 'touchend').defaultPrevented).toBe(true);
        expect(input.value).toBe('');
    });
});
