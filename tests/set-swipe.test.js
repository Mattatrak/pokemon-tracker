import { describe, it, expect, beforeEach, vi } from 'vitest';

window.matchMedia = () => ({ matches: true }); // téléphone, animations réduites
await import('../modules/set-swipe.js');

const fire = (type, x, y, time, target = document.querySelector('p')) => {
    const event = new Event(type, { bubbles: true });
    Object.defineProperty(event, 'timeStamp', { value: time });
    event.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
    target.dispatchEvent(event);
};
const swipe = async (dx, dy, time = 600, target) => {
    fire('touchstart', 50, 300, 0, target);
    fire('touchmove', 50 + dx / 2, 300 + dy / 2, time / 2, target);
    fire('touchmove', 50 + dx, 300 + dy, time, target);
    fire('touchend', 0, 0, time, target);
    await new Promise(resolve => setTimeout(resolve, 30));
};

beforeEach(() => {
    window.innerWidth = 400;
    window.currentProgressionSetId = 's1';
    window.backToSeriesProgress = vi.fn(async () => { window.currentProgressionSetId = null; });
    document.body.innerHTML = '<div id="tab-progression" class="active"><p></p><input></div><div class="modal-overlay"><b></b></div>';
});

describe('retour a la liste des sets au doigt', () => {
    it('revient sur un glissement franc vers la droite, et nettoie la page', async () => {
        await swipe(160, 10);
        expect(backToSeriesProgress).toHaveBeenCalledTimes(1);
        expect(document.getElementById('tab-progression').style.cssText).toBe('');
    });

    it('reste dans le set si le geste est trop court, vertical, vers la gauche ou de travers', async () => {
        await swipe(60, 0);
        await swipe(20, 200);
        await swipe(-200, 0);
        await swipe(120, 100);
        expect(backToSeriesProgress).not.toHaveBeenCalled();
        expect(document.getElementById('tab-progression').style.cssText).toBe('');
    });

    it('ignore la recherche, les fenetres et la liste des sets', async () => {
        await swipe(200, 0, 600, document.querySelector('input'));
        await swipe(200, 0, 600, document.querySelector('b'));
        window.currentProgressionSetId = null;
        await swipe(200, 0);
        expect(backToSeriesProgress).not.toHaveBeenCalled();
    });
});
