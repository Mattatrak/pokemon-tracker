import { describe, it, expect } from 'vitest';
import { resolveCardSwipe, findSwipeFrame } from '../modules/card-swipe.js';

describe('resolveCardSwipe', () => {
    it('change de carte au-delà du quart de la largeur', () => {
        expect(resolveCardSwipe(-80, 600, 260, true)).toBe(1);
        expect(resolveCardSwipe(80, 600, 260, true)).toBe(-1);
    });

    it('change aussi sur un coup sec et court', () => {
        expect(resolveCardSwipe(-45, 120, 260, true)).toBe(1);
    });

    it('revient en place si le geste est trop court ou en bout de liste', () => {
        expect(resolveCardSwipe(-45, 600, 260, true)).toBe(0);
        expect(resolveCardSwipe(-200, 100, 260, false)).toBe(0);
    });
});

describe('findSwipeFrame', () => {
    const sheet = (extra = '', nav = '<button class="sheet-nav"></button>') => {
        document.body.innerHTML = `<div id="card-detail-card"><div class="modal-image-frame"><img></div><p>Prix</p>${extra}${nav}<div class="sheet-shelf"><b></b></div></div>`;
    };
    const from = selector => findSwipeFrame(document.querySelector(selector));

    it('part de toute la fiche, sauf de la liste du bas', () => {
        sheet();
        expect(from('p')).toBe(document.querySelector('.modal-image-frame'));
        expect(from('img')).toBe(document.querySelector('.modal-image-frame'));
        expect(from('.sheet-shelf b')).toBeNull();
    });

    it('ne fait perdre aucune saisie', () => {
        sheet('<input type="number">');
        expect(from('p')).toBeNull();
        sheet('', '');
        expect(from('img')).toBeNull();
    });

    it('ignore le choix de fichier caché du menu', () => {
        sheet('<input type="file" hidden>');
        expect(from('p')).not.toBeNull();
    });
});
