import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

// Les modules ne partagent leurs fonctions que par window. Une fonction appelée depuis du HTML (onclick="...") ou
// dont le nom est passé en texte (buildRarityFilterRowHtml, detailFn) semble inutilisée : la purge des exports du
// 2026-12-19 avait ainsi coupé les filtres de rareté et la fiche des cartes des profils publics, sans aucune erreur.
const files = ['tracker.js', 'index.html', ...['modules', 'components/navigation'].flatMap(dir =>
    readdirSync(dir).filter(name => name.endsWith('.js')).map(name => `${dir}/${name}`))];
const sources = files.map(file => [file, readFileSync(file, 'utf8')]);
const all = sources.map(([, text]) => text).join('\n');
const names = pattern => new Set([...all.matchAll(pattern)].map(match => match[1]));
const functions = names(/function (\w+)/g);
const exported = names(/window\.(\w+)\s*=/g);
const missing = (file, found) => found.filter(name => functions.has(name) && !exported.has(name)).map(name => `${file} : ${name}`);

describe('fonctions appelees depuis le HTML', () => {
    it('sont toutes sur window', () => {
        const calls = text => [...text.matchAll(/\son[a-z]+=\\?"([^"]*)"/g)].flatMap(([, code]) => [...code.matchAll(/(?<![.\w])(\w+)\(/g)].map(match => match[1]));
        expect(sources.flatMap(([file, text]) => missing(file, calls(text)))).toEqual([]);
    });

    it('le sont aussi quand leur nom est passe en texte', () => {
        const quoted = text => [...text.matchAll(/'([a-z]+[A-Z]\w*)'/g)].map(match => match[1]);
        expect(sources.flatMap(([file, text]) => missing(file, quoted(text)))).toEqual([]);
    });
});

// Un écouteur posé au chargement sur un élément absent arrête tout tracker.js : page vide, sans autre signe (1.9.0).
describe('elements attendus au chargement', () => {
    it('sont dans index.html', () => {
        const html = readFileSync('index.html', 'utf8');
        const ids = [...readFileSync('tracker.js', 'utf8').matchAll(/getElementById\('([\w-]+)'\)\.addEventListener/g)].map(match => match[1]);
        expect(ids.length).toBeGreaterThan(3);
        expect([...ids, 'mobile-bottom-nav-container', 'desktop-nav-container'].filter(id => !html.includes(`id="${id}"`))).toEqual([]);
    });
});
