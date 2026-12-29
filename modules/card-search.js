// Recherche de cartes « comme on les lit » (audit 2026-12-23, C1/C6) : « dracaufeu 151 », « 199/165 », « evoli »,
// « pikatchu ». Logique pure, partagée par la page Ajouter (cards.js) et Ma Collection (collection.js).
// Dépend de : normalizeForMatch (utils.js)
//
// TCGdex cherche une seule valeur par champ et tient compte des accents : on lui demande large, sur un seul mot
// (getSearchAnchor), puis filterCardsByQuery() garde les cartes qui contiennent TOUS les mots, où qu'ils soient.

// Mots d'une ou deux lettres qui désignent une version de carte (« dracaufeu ex », « mewtwo v »).
const CARD_SUFFIXES = new Set(['ex', 'gx', 'v', 'm']);
const FUZZY_MIN_LENGTH = 5;

// « Dracaufeu-ex » -> « dracaufeu ex » : sans accent, apostrophe ni tiret.
function normalizeSearchText(str) {
    return normalizeForMatch(str).replace(/œ/g, 'oe').replace(/[^a-z0-9]+/g, ' ').trim();
}

function normalizeCardNumber(value) {
    return normalizeForMatch(value).replace(/^0+(?=.)/, '');
}

// { tokens: [{ value, type }], total } : type = 'number' (199), 'code' (tg12, swsh199) ou 'text'.
function parseCardSearch(search) {
    let total = null;
    const text = String(search || '').replace(/([a-z]*\d+[a-z]?)\s*\/\s*([a-z]*\d*)/i, (match, number, printedTotal) => {
        if (/^\d+$/.test(printedTotal)) total = normalizeCardNumber(printedTotal);
        return ` ${number} `;
    });
    const tokens = normalizeSearchText(text).split(' ').filter(Boolean).map(value => {
        if (/^\d+$/.test(value)) return { value: normalizeCardNumber(value), type: 'number' };
        if (/^[a-z]{1,5}\d+[a-z]?$/.test(value)) return { value, type: 'code' };
        return { value, type: 'text' };
    });
    return { tokens, total };
}

// Mot envoyé à TCGdex : le plus long, donc le plus précis. À défaut de mot, le premier numéro.
function getSearchAnchor(query) {
    const texts = query.tokens.filter(t => t.type === 'text');
    if (texts.length === 0) return query.tokens[0] || null;
    return texts.reduce((best, t) => (t.value.length > best.value.length ? t : best));
}

// « evoli » -> evoli, évoli, èvoli... : toutes les combinaisons de é, puis un seul autre accent à la fois.
function getAccentVariants(word) {
    const variants = new Set([word]);
    const positions = [...word].map((c, i) => (c === 'e' ? i : -1)).filter(i => i !== -1).slice(0, 4);
    for (let mask = 1; mask < 2 ** positions.length; mask++) {
        const chars = [...word];
        positions.forEach((pos, bit) => { if (mask & (1 << bit)) chars[pos] = 'é'; });
        variants.add(chars.join(''));
    }
    const others = { a: 'âà', c: 'ç', e: 'èêë', i: 'îï', o: 'ô', u: 'ûü' };
    [...word].forEach((c, i) => {
        for (const accented of others[c] || '') variants.add(word.slice(0, i) + accented + word.slice(i + 1));
    });
    if (word.includes('oe')) variants.add(word.replace('oe', 'œ'));
    return [...variants];
}

// Une faute de frappe laisse intacte au moins une moitié du mot : on demande les noms qui contiennent l'une ou l'autre.
function getFuzzyFragments(word) {
    if (word.length < FUZZY_MIN_LENGTH) return [];
    const middle = Math.ceil(word.length / 2);
    return [word.slice(0, middle), word.slice(middle)];
}

// Vrai si une seule faute sépare les deux mots (lettre en trop, manquante, remplacée, ou deux lettres inversées).
function isOneTypoAway(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
}

function textMatches(token, text, fuzzy) {
    const words = text.split(' ');
    if (token.length < 3) return words.some(w => (CARD_SUFFIXES.has(token) ? w === token : w.startsWith(token)));
    if (text.includes(token) || (token.length >= FUZZY_MIN_LENGTH && text.replace(/ /g, '').includes(token))) return true;
    return fuzzy && token.length >= FUZZY_MIN_LENGTH && words.some(w => isOneTypoAway(token, w));
}

// fields : { name, sets: [noms de la série], number, totals: [totaux imprimés], illustrator }, déjà normalisés.
function cardMatches(fields, query, { fuzzy, partialTotal, suffixInNameOnly }) {
    if (query.total && fields.totals.length > 0 && !fields.totals.some(t => (partialTotal ? t.startsWith(query.total) : t === query.total))) return false;
    return query.tokens.every(({ value, type }) => {
        if (type !== 'text' && fields.number === value) return true;
        if (type === 'number') {
            // « 30 » trouve « 30e anniversaire », mais « 15 » ne trouve pas « 151 ».
            const isNumber = w => w === value || (w.startsWith(value) && /^\D+$/.test(w.slice(value.length)));
            return [fields.name, ...fields.sets].some(text => text.split(' ').some(isNumber));
        }
        if (textMatches(value, fields.name, fuzzy)) return true;
        if (suffixInNameOnly && CARD_SUFFIXES.has(value)) return false;
        return [...fields.sets, fields.illustrator].some(text => textMatches(value, text, fuzzy));
    });
}

// getFields(card) -> { name, sets, number, totals, illustrator } bruts. fuzzy : accepte une faute par mot.
// partialTotal : accepte un total en cours de frappe.
function filterCardsByQuery(cards, query, getFields, { fuzzy = false, partialTotal = false } = {}) {
    if (query.tokens.length === 0) return [];
    const prepared = cards.map(card => {
        const f = getFields(card);
        return {
            card,
            fields: {
                name: normalizeSearchText(f.name),
                sets: (f.sets || []).map(normalizeSearchText),
                number: normalizeCardNumber(f.number),
                totals: (f.totals || []).filter(Boolean).map(normalizeCardNumber),
                illustrator: normalizeSearchText(f.illustrator)
            }
        };
    });
    const run = suffixInNameOnly => prepared
        .filter(p => cardMatches(p.fields, query, { fuzzy, partialTotal, suffixInNameOnly }))
        .map(p => p.card);
    // « dracaufeu ex » : les Dracaufeu-ex, pas tous ceux de la série « EX ». Mais « ex rubis » vise bien la série.
    const strict = run(true);
    return strict.length > 0 ? strict : run(false);
}

// Séries du jeu mobile Pokémon Pocket (A1, B2a, P-A...) : les seules dont l'identifiant commence par une majuscule.
function isPocketCardId(tcgdexId) {
    return /^[A-Z]/.test(tcgdexId || '');
}

window.parseCardSearch = parseCardSearch;
window.getSearchAnchor = getSearchAnchor;
window.getAccentVariants = getAccentVariants;
window.getFuzzyFragments = getFuzzyFragments;
window.filterCardsByQuery = filterCardsByQuery;
window.normalizeSearchText = normalizeSearchText;
window.isPocketCardId = isPocketCardId;

// Export pour les tests unitaires (Vitest) uniquement.
export { parseCardSearch, getSearchAnchor, getAccentVariants, getFuzzyFragments, filterCardsByQuery, isOneTypoAway, isPocketCardId };
