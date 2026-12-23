import { describe, it, expect } from 'vitest';
import { resolveCardSwipe } from '../modules/card-swipe.js';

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
