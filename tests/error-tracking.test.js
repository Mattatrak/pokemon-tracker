import { describe, it, expect } from 'vitest';
import { scrubText, describeConsoleError, isNoiseEvent } from '../modules/error-tracking.js';

const exceptionEvent = (type, value) => ({ exception: { values: [{ type, value }] } });

describe('isNoiseEvent', () => {
    it('ignore les pannes réseau, l horloge décalée et le rejet du service worker', () => {
        expect(isNoiseEvent(exceptionEvent('TypeError', 'Failed to fetch'))).toBe(true);
        expect(isNoiseEvent(exceptionEvent('TypeError', 'Load failed'))).toBe(true);
        expect(isNoiseEvent({ message: 'Erreur chargement souhaits: TypeError: Failed to fetch' })).toBe(true);
        expect(isNoiseEvent({ message: 'PGRST303 JWT issued at future' })).toBe(true);
        expect(isNoiseEvent(exceptionEvent('Error', 'Rejected'))).toBe(true);
    });

    it('garde les vraies erreurs de code', () => {
        expect(isNoiseEvent(exceptionEvent('ReferenceError', 'applySearchFilters is not defined'))).toBe(false);
        expect(isNoiseEvent(exceptionEvent('Error', 'Rejected par la règle métier'))).toBe(false);
        expect(isNoiseEvent({ message: 'Erreur ajout: 23505 duplicate key' })).toBe(false);
        expect(isNoiseEvent({})).toBe(false);
    });
});

// Audit 2026-12, lot 4 : erreurs remontées à Sentry.
describe('scrubText', () => {
    it('masque le pseudo, les paramètres de requête et les e-mails', () => {
        expect(scrubText('https://x.test/app#/user/sacha')).toBe('https://x.test/app#/user/[pseudo]');
        expect(scrubText('https://x.test/rest/v1/cards?user_id=eq.abc&select=*')).toBe('https://x.test/rest/v1/cards');
        expect(scrubText('échec pour sacha@exemple.fr')).toBe('échec pour [email]');
    });
});

describe('describeConsoleError', () => {
    it('garde code et message d une erreur Supabase, jamais ses détails', () => {
        const report = describeConsoleError(['Erreur ajout:', { code: '23505', message: 'duplicate key', details: 'pseudo=sacha', hint: 'x' }]);
        expect(report.message).toBe('Erreur ajout: 23505 duplicate key');
    });

    it('transmet l objet Error pour garder sa pile', () => {
        const error = new Error('boom');
        expect(describeConsoleError(['Erreur import', error])).toMatchObject({ error, context: 'Erreur import' });
    });
});
