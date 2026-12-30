import { describe, it, expect } from 'vitest';
import { getBinderTurnRange, getBinderDragProgress, shouldTurnBinderPage, getBinderTurnFrame } from '../modules/binder-turn.js';

describe('page du classeur qui tourne', () => {
    it('part de zéro sous le doigt et avance avec lui, dans les deux sens', () => {
        [1, -1].forEach(direction => {
            const steps = [0, 40, 120, 220, 400].map(distance => getBinderDragProgress(distance, 342, direction));
            expect(steps[0]).toBeCloseTo(0);
            expect(steps.at(-1)).toBe(1);
            expect(steps).toEqual([...steps].sort((a, b) => a - b));
        });
    });

    it('ne tourne que si le geste est assez long ou assez vif', () => {
        expect(shouldTurnBinderPage(60, 0)).toBe(true);
        expect(shouldTurnBinderPage(30, 0.8)).toBe(true);
        expect(shouldTurnBinderPage(30, 0.1)).toBe(false);
        expect(shouldTurnBinderPage(200, -0.6)).toBe(false); // le doigt revient en arrière
    });

    it('fait le même mouvement à l’envers pour revenir', () => {
        expect(getBinderTurnRange(-1, false)).toEqual([...getBinderTurnRange(1, false)].reverse());
        expect(getBinderTurnRange(-1, true).at(-1)).toBe(0);
    });

    it('n’assombrit rien une fois la page posée, et s’efface hors de l’écran sur téléphone', () => {
        const flat = getBinderTurnFrame(1, false);
        expect([flat.leafShade, flat.leftShade, flat.rightShade].every(shade => shade < 0.001)).toBe(true);
        expect(getBinderTurnFrame(0, true).leafOpacity).toBe(1);
        expect(getBinderTurnFrame(0.6, true).leafOpacity).toBe(0);
    });
});
