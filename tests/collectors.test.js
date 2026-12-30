import { describe, it, expect, beforeEach, vi } from 'vitest';
import '../modules/utils.js';
import '../modules/card-grid-renderer.js';
import '../modules/card-sheet.js';
import '../modules/profile.js';
import '../modules/collector-match.js';
import { renderCollectorsResults, fetchCollectorTradeSignals } from '../modules/collectors.js';
import { loadPublicProfile } from '../modules/public-profile.js';

const person = (id, pseudo) => ({ id, username: pseudo.toLowerCase(), pseudo, created_at: '2026-05-10' });
const people = [person('a', 'Ondine'), person('b', 'Pierre'), person('c', 'Flora'), person('d', 'Peter')];
const signals = new Map([
    ['a', { for_me_count: 4, for_them_count: 2, card_count: 94, best_images: ['https://assets.tcgdex.net/fr/sv/sv1/1/high.webp'] }],
    ['b', { for_me_count: 1, for_them_count: 0, card_count: 1 }],
    ['c', { for_me_count: 0, for_them_count: 3, preview_images: ['https://img/3'] }]
]);
const draw = (list, map) => { const el = document.createElement('div'); renderCollectorsResults(el, list, map); return el; };

describe('liste des collectionneurs', () => {
    it('met les echanges possibles en premier, avec une phrase', () => {
        const el = draw(people, signals);
        const text = [...el.querySelectorAll('.collector-trade')].map(t => t.textContent.trim());
        expect(text).toEqual(['4 cartes pour toi, 2 pour Ondine', '1 carte pour toi', '3 de tes doubles pour Flora']);
        expect([...el.querySelectorAll('h2')].map(h => h.textContent)).toEqual(['Échanges possibles', 'Les autres collections']);
        expect(el.querySelectorAll('.collector-grid')[1].textContent).toContain('Peter');
    });

    it('montre le nombre de cartes et l eventail, ou s en passe sans la fonction Supabase', () => {
        const cards = draw(people, signals).querySelectorAll('.collector-card');
        expect(cards[0].querySelector('p').textContent).toBe('94 cartes');
        expect(cards[0].querySelector('.collector-fan img').getAttribute('src')).toContain('/low.webp');
        expect(cards[2].querySelector('p').textContent).toBe('@flora');
        expect(cards[2].querySelector('.collector-fan img').getAttribute('src')).toBe('https://img/3');
    });

    it('garde les echanges si le nombre de cartes ne repond pas', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        window.supabaseClient = { rpc: async fn => fn === 'get_collector_trade_signals' ? { data: [{ user_id: 'a', for_me_count: 2 }] } : { error: { message: 'absente' } } };
        expect((await fetchCollectorTradeSignals(people)).get('a')).toEqual({ user_id: 'a', for_me_count: 2 });
    });

    it('protege les textes venus des autres comptes', () => {
        const evil = '<img src=x class="evil">"\'';
        const el = draw([{ id: 'e', username: evil, pseudo: evil, avatar_url: evil, created_at: evil }], new Map([['e', { for_me_count: 1, for_them_count: 1, card_count: evil, best_images: [evil] }]]));
        expect(el.querySelector('.evil')).toBeNull();
    });
});

describe('profil d un collectionneur', () => {
    const card = (id, extra) => ({ id, tcgdex_id: `sv-${id}`, name: `Carte ${id}`, number: String(id), series: '151', rarity: 'Illustration rare', quantity: 1, market_value: id, ...extra });
    let profile;
    const open = async () => {
        document.body.innerHTML = '<div id="user-profile-content"></div>';
        window.location.hash = '#/user/ondine';
        await loadPublicProfile('ondine');
        return document.getElementById('user-profile-content');
    };
    const shown = el => [...el.querySelectorAll('[data-pane]')].filter(p => !p.hidden).map(p => p.dataset.pane);

    beforeEach(() => {
        profile = { ...person('a', 'Ondine'), is_public: true, collection_visible: true, wishlist_visible: true };
        const query = { select: () => query, ilike: () => query, maybeSingle: async () => ({ data: profile }) };
        const rows = {
            get_cards_public: [card(1, { quantity: 3 }), card(2, { quantity: 2 }), card(3)],
            get_wishlists_public: [{ id: 9, name: 'Envies' }],
            get_wishlist_items_public: [{ id: 5, wishlist_id: 9, tcgdex_id: 'sv-8', name: 'Mew' }]
        };
        window.supabaseClient = { from: () => query, rpc: async fn => ({ data: rows[fn] }) };
        window.fetchPriceHistory = async () => ({ data: [] });
        window.getDuplicateCardsWithQuantity = cards => cards.filter(c => c.quantity > 1).map(c => ({ ...c, duplicateQuantity: c.quantity - 1 }));
        window.matchMedia = () => ({ matches: false });
        window.currentUserProfile = { id: 'moi' };
        window.allWishlistItems = [{ id: 1, tcgdex_id: 'sv-1', name: 'Carte 1' }];
        window.allCollectionCards = [card(8, { quantity: 2 })];
    });

    it('s ouvre sur la collection, la plus chere d abord, et compte les echanges', async () => {
        const el = await open();
        expect(shown(el)).toEqual(['collection']);
        expect(el.querySelector('#public-collection-grid .public-tile').title).toBe('Carte 3');
        expect(el.querySelector('[data-tab="trade"] em').textContent).toBe('2');
        expect(el.querySelector('.profile-card').textContent).toContain('6 cartes, 1 souhait');
    });

    it('range les echanges par personne', async () => {
        const el = await open();
        window.showPublicProfileTab('trade');
        expect(shown(el)).toEqual(['trade']);
        expect(document.getElementById('public-tools').hidden).toBe(true);
        const [mine, theirs] = el.querySelectorAll('.public-trades section');
        expect(mine.querySelector('.public-tile').getAttribute('onclick')).toBe('showPublicCardDetail(1, event)');
        expect(theirs.textContent).toContain('Pour Ondine');
        expect(theirs.querySelector('.public-tile').getAttribute('onclick')).toBe('showPublicWishlistItemDetail(5, event)');
        expect(el.querySelector('.public-more').textContent.trim()).toBe('Voir son autre double');
        window.toggleTradeDuplicatesDrawer();
        expect(el.querySelector('#public-duplicates .public-tile').title).toBe('Carte 2');
    });

    it('ouvre l onglet Echange depuis la ligne d echange de la liste', async () => {
        window.prepareCollectorProfileTransition('#/user/ondine', profile, 'trade');
        expect(shown(await open())).toEqual(['trade']);
    });

    it('ouvre sur les souhaits si la collection est privee, sans echange sur son propre profil', async () => {
        profile.collection_visible = false;
        window.currentUserProfile = { id: 'a' };
        const el = await open();
        expect(shown(el)).toEqual(['wishes']);
        expect(el.querySelector('[data-tab="trade"]')).toBeNull();
        expect(el.textContent).toContain('Cette collection est privée.');
    });
});
