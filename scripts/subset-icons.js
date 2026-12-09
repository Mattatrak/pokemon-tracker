#!/usr/bin/env node
// Fabrique une police Tabler réduite aux icônes réellement utilisées (audit 2026-12, lot 6) : la police
// complète pèse 779 Ko pour une centaine d'icônes sur 5 000. À relancer (`npm run icons`) après l'ajout
// d'une icône ; tests/icons.test.js échoue si la police réduite n'est pas à jour.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SOURCES = ['index.html', 'login.html', 'tracker.js', 'styles.css', 'styles-login.css', 'modules', 'components', 'data', 'css'];
const OUTPUT_CSS = path.join(ROOT, 'css', 'tabler-icons-subset.css');
const OUTPUT_FONT = path.join(ROOT, 'css', 'tabler-icons-subset.woff2');

function listFiles(target) {
    const full = path.join(ROOT, target);
    if (fs.statSync(full).isFile()) return [full];
    return fs.readdirSync(full).flatMap(name => listFiles(path.join(target, name)));
}

// Noms écrits en toutes lettres dans le code. Un nom construit par concaténation (`ti-arrow-${sens}`) doit
// avoir ses variantes écrites ailleurs en entier.
function collectUsedIcons() {
    const names = new Set();
    for (const file of SOURCES.flatMap(listFiles)) {
        if (!/\.(html|js|css)$/.test(file) || file === OUTPUT_CSS) continue;
        for (const match of fs.readFileSync(file, 'utf8').matchAll(/(?<![\w-])ti-([a-z0-9]+(?:-[a-z0-9]+)*)(?![\w-])/g)) {
            names.add(match[1]);
        }
    }
    return [...names].sort();
}

// Nom -> point de code, d'après la feuille de style fournie par Tabler
function readCodepoints(css) {
    const map = new Map();
    for (const match of css.matchAll(/\.ti-([a-z0-9-]+):before\s*\{\s*content:\s*"\\([0-9a-f]+)"/g)) {
        map.set(match[1], parseInt(match[2], 16));
    }
    return map;
}

async function main() {
    const subsetFont = require('subset-font');
    const base = path.join(ROOT, 'node_modules', '@tabler', 'icons-webfont');
    const codepoints = readCodepoints(fs.readFileSync(path.join(base, 'tabler-icons.css'), 'utf8'));
    const used = collectUsedIcons();
    const known = used.filter(name => codepoints.has(name));
    const unknown = used.filter(name => !codepoints.has(name));

    const text = known.map(name => String.fromCodePoint(codepoints.get(name))).join('');
    // GSUB (ligatures, inutiles ici : les icônes sont appelées par point de code) fait échouer harfbuzz
    const font = await subsetFont(fs.readFileSync(path.join(base, 'fonts', 'tabler-icons.ttf')), text, { targetFormat: 'woff2', dropTables: ['GSUB'] });
    fs.writeFileSync(OUTPUT_FONT, font);

    const rules = known
        .map(name => `.ti-${name}:before { content: "\\${codepoints.get(name).toString(16)}"; }`)
        .join('\n');
    fs.writeFileSync(OUTPUT_CSS, `/* Généré par scripts/subset-icons.js (npm run icons) - ne pas modifier à la main.
   Tabler Icons 2.47.0, licence MIT, (c) Pawel Kuna. */
@font-face {
    font-family: "tabler-icons";
    font-style: normal;
    font-weight: 400;
    font-display: block;
    src: url("./tabler-icons-subset.woff2") format("woff2");
}

.ti {
    font-family: "tabler-icons" !important;
    speak: none;
    font-style: normal;
    font-weight: normal;
    font-variant: normal;
    text-transform: none;
    line-height: 1;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
}

${rules}
`);

    console.log(`${known.length} icônes, police de ${Math.round(font.length / 1024)} Ko`);
    if (unknown.length) console.log(`Ignorées (absentes de Tabler) : ${unknown.join(', ')}`);
}

module.exports = { collectUsedIcons, readCodepoints };

if (require.main === module) {
    main().catch(error => {
        console.error(error);
        process.exit(1);
    });
}
