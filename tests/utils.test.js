import { describe, it, expect } from 'vitest';
import {
    formatPrice, escapeHtml, getMarketValueForFinish,
    sanitizeCardmarketId, sanitizeHexColor, getTypesIconsHtml, sanitizeConditionKey, getCardmarketUrl, renderFinishBadge, buildRarityFilterRowHtml
} from '../modules/utils.js';

describe('formatPrice', () => {
    it('formate un nombre en euros avec virgule française', () => {
        expect(formatPrice(10)).toBe('10,00€');
        expect(formatPrice(10.5)).toBe('10,50€');
        expect(formatPrice(1789.91)).toBe('1789,91€');
    });

    it('traite undefined/null/NaN comme 0 (jamais NaN€)', () => {
        expect(formatPrice(undefined)).toBe('0,00€');
        expect(formatPrice(null)).toBe('0,00€');
        expect(formatPrice(NaN)).toBe('0,00€');
        expect(formatPrice('pas un nombre')).toBe('0,00€');
    });

    it('gère 0 explicitement', () => {
        expect(formatPrice(0)).toBe('0,00€');
    });
});

describe('escapeHtml', () => {
    it('échappe les caractères HTML dangereux', () => {
        expect(escapeHtml('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(escapeHtml(`"Ash" & 'Pikachu'`)).toBe('&quot;Ash&quot; &amp; &#39;Pikachu&#39;');
    });

    it('traite null/undefined comme chaîne vide plutôt que de planter', () => {
        expect(escapeHtml(null)).toBe('');
        expect(escapeHtml(undefined)).toBe('');
    });

    it('convertit les valeurs non-string (nombre) sans échapper à tort', () => {
        expect(escapeHtml(200)).toBe('200');
    });
});

describe('getMarketValueForFinish', () => {
    it('retourne 0 pour une carte sans aucune donnée de prix', () => {
        expect(getMarketValueForFinish({}, 'normal')).toBe(0);
        expect(getMarketValueForFinish(null, 'normal')).toBe(0);
    });

    it('utilise le prix cardmarket générique si aucun variants_detailed', () => {
        const card = { pricing: { cardmarket: { avg: 12.5 } } };
        expect(getMarketValueForFinish(card, 'normal')).toBe(12.5);
    });

    it('utilise avg-holo en repli si avg est absent (fond générique)', () => {
        const card = { pricing: { cardmarket: { 'avg-holo': 8 } } };
        expect(getMarketValueForFinish(card, 'normal')).toBe(8);
    });

    it('trouve le variant exact correspondant au foil demandé', () => {
        const card = {
            variants_detailed: [
                { foil: 'reverse', pricing: { cardmarket: { avg: 3 } } },
                { foil: 'holo', pricing: { cardmarket: { avg: 15 } } }
            ]
        };
        expect(getMarketValueForFinish(card, 'holo')).toBe(15);
        expect(getMarketValueForFinish(card, 'reverse')).toBe(3);
    });

    it('retombe sur le prix Reverse sans foil si aucun variant ne correspond exactement', () => {
        const card = {
            variants_detailed: [
                { type: 'Reverse', pricing: { cardmarket: { avg: 4.2 } } }
            ]
        };
        expect(getMarketValueForFinish(card, 'holo_inexistant')).toBe(4.2);
    });

    it('retombe en dernier recours sur le prix Normal', () => {
        const card = {
            variants_detailed: [
                { type: 'Normal', pricing: { cardmarket: { avg: 1.1 } } }
            ]
        };
        expect(getMarketValueForFinish(card, 'finish_inconnu')).toBe(1.1);
    });

    it('type Normal/Holo correspond à finishValue "normal"', () => {
        const card = {
            variants_detailed: [
                { type: 'Normal', pricing: { cardmarket: { avg: 2 } } }
            ]
        };
        expect(getMarketValueForFinish(card, 'normal')).toBe(2);
    });
});

// Audit securite 2026-12 : ces valeurs viennent de colonnes texte libres, parfois d'un AUTRE utilisateur
// (profil public). Elles ne doivent jamais pouvoir sortir d'un attribut HTML.
describe('sanitizeCardmarketId', () => {
    it('accepte un identifiant numerique (nombre ou texte)', () => {
        expect(sanitizeCardmarketId(123456)).toBe('123456');
        expect(sanitizeCardmarketId(' 42 ')).toBe('42');
    });

    it('rejette tout ce qui n est pas purement numerique', () => {
        expect(sanitizeCardmarketId('1" onmouseover="alert(1)')).toBeNull();
        expect(sanitizeCardmarketId('12&language=1')).toBeNull();
        expect(sanitizeCardmarketId('')).toBeNull();
        expect(sanitizeCardmarketId(null)).toBeNull();
        expect(sanitizeCardmarketId('1'.repeat(13))).toBeNull();
    });
});

describe('getCardmarketUrl', () => {
    it('construit le lien produit avec un identifiant valide', () => {
        expect(getCardmarketUrl(777, 'Pikachu')).toContain('idProduct=777&language=2');
    });

    it('retombe sur la recherche par nom si identifiant piege', () => {
        const url = getCardmarketUrl('1"><script>', 'Pikachu');
        expect(url).toContain('searchString=Pikachu');
        expect(url).not.toContain('script');
    });
});

describe('sanitizeHexColor', () => {
    it('garde un #RRGGBB valide', () => {
        expect(sanitizeHexColor('#E8A93B')).toBe('#E8A93B');
    });

    it('remplace toute autre valeur par le defaut', () => {
        expect(sanitizeHexColor('red" onmouseover="x')).toBe('#E8A93B');
        expect(sanitizeHexColor('#fff')).toBe('#E8A93B');
        expect(sanitizeHexColor(null, '#000000')).toBe('#000000');
    });
});

describe('sanitizeConditionKey', () => {
    it('normalise les 4 etats legitimes', () => {
        expect(sanitizeConditionKey('NM')).toBe('nm');
        expect(sanitizeConditionKey(' hp ')).toBe('hp');
    });

    it('renvoie une chaine vide pour toute autre valeur', () => {
        expect(sanitizeConditionKey('nm" onfocus="x')).toBe('');
        expect(sanitizeConditionKey(undefined)).toBe('');
    });
});

describe('renderFinishBadge', () => {
    it('echappe une finition hostile dans le texte et info-bulle', () => {
        const html = renderFinishBadge('<img src=x onerror=alert(1)>', 'finish-pill');
        expect(html).not.toContain('<img src=x');
        expect(html).toContain('&lt;img');
    });

    it('ne rend rien pour une finition normale', () => {
        expect(renderFinishBadge('normal', 'finish-pill')).toBe('');
    });
});

describe('buildRarityFilterRowHtml', () => {
    it('echappe une rarete hostile sans l interpoler dans le onclick', () => {
        const html = buildRarityFilterRowHtml(['"><script>alert(1)</script>'], new Set(), 'setFilter');
        expect(html).not.toContain('<script>');
        expect(html).toContain('onclick="setFilter(this.dataset.key)"');
    });
});

describe('getTypesIconsHtml', () => {
    it('ne laisse pas un type piégé sortir de l\'attribut src', () => {
        const box = document.createElement('div');
        box.innerHTML = getTypesIconsHtml('feu" data-test="x');
        const img = box.querySelector('img');
        expect(img.hasAttribute('data-test')).toBe(false);
        expect(img.getAttribute('src')).toContain('feu%22%20data-test%3D%22x.png');
    });

    it('garde les noms de type habituels', () => {
        expect(getTypesIconsHtml('Électrique, Eau')).toContain('energy/electrique.png');
    });
});
