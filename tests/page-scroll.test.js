import { describe, it, expect, vi, beforeEach } from 'vitest';

// Audit 2026-12-23, C3 : une nouvelle page s ouvre en haut, Retour retrouve la position quittee.
vi.hoisted(() => {
    const client = { auth: { onAuthStateChange: () => {}, getSession: async () => ({ data: {} }) } };
    globalThis.supabase = { createClient: () => client };
    globalThis.supabaseClient = client;
});
import '../modules/utils.js';
import { preparePageScroll } from '../tracker.js';

describe('preparePageScroll', () => {
    beforeEach(() => {
        window.scrollTo = vi.fn(({ top }) => { window.scrollY = top; });
    });
    const enter = (state) => { window.history.replaceState(state, ''); return preparePageScroll(); };

    it('ouvre en haut, puis retrouve la position au retour', () => {
        const first = window.history.state;
        window.scrollY = 700;
        enter(null)();
        expect(window.scrollY).toBe(0);
        window.scrollY = 300;
        enter(first)();
        expect(window.scrollY).toBe(700);
    });

    it('ne bouge plus la page apres un geste ou une autre navigation', () => {
        const afterGesture = enter(null);
        window.dispatchEvent(new Event('wheel'));
        afterGesture();
        const outdated = enter(null);
        enter(null);
        outdated();
        expect(window.scrollTo).not.toHaveBeenCalled();
    });
});
