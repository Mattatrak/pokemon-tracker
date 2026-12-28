import { describe, it, expect, beforeEach } from 'vitest';
import '../modules/utils.js';
import { rememberDevice, getKnownDevice, maskEmail, pickWallCards } from '../modules/known-device.js';
import { renderLoginWall, getWallLayout } from '../modules/login-wall.js';

const img = n => `https://assets.tcgdex.net/fr/sv/sv03.5/${n}/high.webp`;
const card = (n, rarity = 'Illustration rare') => ({ image: img(n), rarity });

beforeEach(() => { localStorage.clear(); window.REMEMBER_ME_KEY = 'poketracker-remember-me'; });

describe('appareil reconnu', () => {
    it('garde le pseudo, l e-mail et des cartes', () => {
        rememberDevice({ email: 'sacha@exemple.fr', pseudo: 'Sacha', cards: [card(1), card(2)] });
        const device = getKnownDevice();
        expect(device).toMatchObject({ email: 'sacha@exemple.fr', pseudo: 'Sacha' });
        expect(device.images.sort()).toEqual([img(1), img(2)]);
    });

    it('ne garde rien, et oublie, si la case est decochee', () => {
        rememberDevice({ email: 'sacha@exemple.fr', pseudo: 'Sacha', cards: [] });
        localStorage.setItem('poketracker-remember-me', 'false');
        rememberDevice({ email: 'sacha@exemple.fr', pseudo: 'Sacha', cards: [] });
        expect(getKnownDevice()).toBeNull();
    });

    it('ignore un stockage abime ou une image d un autre site', () => {
        localStorage.setItem('poketracker-known-device', '{');
        expect(getKnownDevice()).toBeNull();
        localStorage.setItem('poketracker-known-device', JSON.stringify({ email: 'a@b.fr', images: ['https://ailleurs.fr/x.png', img(3), 4] }));
        expect(getKnownDevice()).toEqual({ email: 'a@b.fr', pseudo: '', images: [img(3)] });
    });

    it('masque l e-mail', () => {
        expect(maskEmail('sacha@exemple.fr')).toBe('sa•••••@exemple.fr');
        expect(maskEmail('ab@exemple.fr')).toBe('a•••••@exemple.fr');
        expect(maskEmail('a@exemple.fr')).toBe('a•••••@exemple.fr');
    });

    it('prend les rares avant les communes, sans doublon', () => {
        const cards = [...Array.from({ length: 30 }, (_, i) => card(i, 'Commune')), card(50), card(50), card(51)];
        const picked = pickWallCards(cards);
        expect(picked).toHaveLength(15);
        expect(picked.slice(0, 2).sort()).toEqual([img(50), img(51)]);
    });
});

describe('mur de cartes', () => {
    it('couvre l ecran incline, du telephone au grand ecran', () => {
        for (const [w, h] of [[320, 568], [390, 844], [768, 1024], [1280, 800], [2560, 1440]]) {
            const { card: c, columns, height } = getWallLayout(w, h);
            const a = 11 * Math.PI / 180;
            expect(columns * (c + 14) - 14).toBeGreaterThan(w * Math.cos(a) + h * Math.sin(a));
            expect(height).toBeGreaterThan(h * Math.cos(a) + w * Math.sin(a));
        }
    });

    it('pose chaque serie deux fois et complete une petite collection', () => {
        document.body.innerHTML = '<div id="login-wall"></div>';
        renderLoginWall([img(1)]);
        const column = [...document.querySelector('.login-wall-column').children].map(i => i.src);
        const half = column.length / 2;
        expect(column.slice(0, half)).toEqual(column.slice(half));
        expect(new Set([...document.querySelectorAll('img')].map(i => i.src)).size).toBeGreaterThan(10);
    });
});
