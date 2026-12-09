import { describe, it, expect } from 'vitest';
import { scrubText, describeConsoleError } from '../modules/error-tracking.js';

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
