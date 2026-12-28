import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';

// Audit 2026-12, lot 7 : routes de l'application et retour après connexion (liste blanche).
vi.hoisted(() => {
    // tracker.js et auth.js créent le client et écoutent la session dès leur chargement
    const client = { auth: { onAuthStateChange: () => {}, getSession: async () => ({ data: {} }) } };
    globalThis.supabase = { createClient: () => client };
    globalThis.supabaseClient = client;
});

import '../modules/utils.js';
import { getTabIdFromHash, TAB_ROUTES, ROUTE_TO_TAB } from '../tracker.js';
import { isValidRedirectRoute as fromApp } from '../modules/auth.js';

// La page de connexion branche ses boutons dès le chargement : il lui faut le HTML de login.html
document.body.innerHTML = readFileSync('login.html', 'utf8');
await import('../modules/known-device.js');
await import('../modules/login-wall.js');
window.matchMedia ||= () => ({ matches: false });
const { isValidRedirectRoute: fromLogin } = await import('../modules/auth-login.js');

// replaceState et non location.hash : ne pas déclencher le routeur de tracker.js, hors sujet ici
const tabFor = (hash) => { window.history.replaceState(null, '', hash || window.location.pathname); return getTabIdFromHash(); };

describe('getTabIdFromHash', () => {
    it('retrouve chaque onglet declare', () => {
        for (const [tabId, route] of Object.entries(TAB_ROUTES)) expect(tabFor('#' + route)).toBe(tabId);
        expect(tabFor('#/user/sacha')).toBe('tab-user-profile');
    });

    it('revient au tableau de bord pour une route inconnue', () => {
        for (const hash of ['', '#/inconnu', '#__proto__', '#constructor', '#toString']) {
            expect(tabFor(hash)).toBe('tab-dashboard');
        }
    });
});

describe.each([['application', fromApp], ['page de connexion', fromLogin]])('isValidRedirectRoute (%s)', (_, isValid) => {
    it('accepte les routes connues et les profils publics', () => {
        for (const route of Object.keys(ROUTE_TO_TAB)) expect(isValid(route)).toBe(true);
        expect(isValid('/user/Sacha_01')).toBe(true);
    });

    it('refuse tout le reste', () => {
        for (const route of ['/user/ab', '/user/' + 'a'.repeat(21), '/user/a b c', '/user/abc/..', '//exemple.com', 'https://exemple.com', '__proto__', 'constructor', '']) {
            expect(isValid(route)).toBe(false);
        }
    });
});
