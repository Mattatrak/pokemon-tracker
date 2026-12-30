import { beforeEach, describe, expect, it } from 'vitest';
import '../modules/theme.js';
import '../modules/profile.js';

beforeEach(() => {
    window.getCardValue = card => Number(card.market_value || 0);
    delete document.documentElement.dataset.theme;
});

describe('carte de collectionneur', () => {
    it('garde les trois cartes les plus chères, sans doublon ni carte sans image', () => {
        const images = window.getProfileBestImages([
            { image: 'a', market_value: 5 },
            { image: 'b', market_value: 50 },
            { image: 'b', market_value: 40 },
            { image: null, market_value: 900 },
            { image: 'c', market_value: 20 },
            { image: 'd', market_value: 1 }
        ]);
        expect(images).toEqual(['b', 'c', 'a']);
    });
});

describe('miniatures des thèmes', () => {
    it('donne à chacune sa palette et marque le thème en cours', () => {
        document.documentElement.dataset.theme = 'momiji';
        document.body.innerHTML = window.themeSwatchesHtml();
        expect(document.querySelectorAll('.theme-mini[data-theme]').length).toBe(11);
        expect(document.querySelector('[aria-pressed="true"]').dataset.themeId).toBe('momiji');
        expect(window.getThemeCaption()).toBe('Momiji, feuilles d’automne');
    });
});
