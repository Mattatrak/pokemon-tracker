import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// Audit 2026-12, lot 6 : la police d'icônes est réduite, une icône oubliée s'afficherait vide.
const require = createRequire(import.meta.url);
const { collectUsedIcons, readCodepoints } = require('../scripts/subset-icons.js');

describe('police d icones reduite', () => {
    it('contient toutes les icones utilisees dans le code (sinon : npm run icons)', () => {
        const full = readCodepoints(readFileSync('node_modules/@tabler/icons-webfont/tabler-icons.css', 'utf8'));
        const subset = readCodepoints(readFileSync('css/tabler-icons-subset.css', 'utf8'));
        const missing = collectUsedIcons().filter(name => full.has(name) && !subset.has(name));
        expect(missing).toEqual([]);
    });
});
