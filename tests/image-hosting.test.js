import { describe, it, expect, vi, beforeEach } from 'vitest';
import '../modules/utils.js';
import '../modules/storage.js';

// La copie des images TCGdex échouait depuis la CSP du 2026-09-04 (image relue en blob:).
const TCGDEX = 'https://assets.tcgdex.net/fr/sv/sv03.5/';
let stored, uploads, updates, uploadError;

beforeEach(() => {
    stored = new Set();
    uploads = [];
    updates = [];
    uploadError = null;
    const bucket = {
        list: async (_, { search }) => ({ data: stored.has(search) ? [{ name: search }] : [] }),
        upload: async (path, blob, options) => {
            uploads.push([path, options.upsert]);
            if (!uploadError) stored.add(path.split('/').pop());
            return { error: uploadError };
        },
        getPublicUrl: path => ({ data: { publicUrl: `https://stockage/${path}` } })
    };
    window.supabaseClient = {
        storage: { from: () => bucket },
        from: table => ({ update: ({ image }) => ({ eq: (_, id) => ({ like: async () => { updates.push([table, id, image]); return { error: null }; } }) }) })
    };
    window.fetchWithTimeout = async url => ({ ok: !url.includes('/404/'), blob: async () => new Blob(['x'], { type: 'image/webp' }) });
    window.resizeImageToBlob = vi.fn(async () => new Blob(['y']));
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('resizeImageToBlob', () => {
    it('lit l image en data:, seule forme permise par la CSP', async () => {
        vi.resetModules();
        const sources = [];
        vi.stubGlobal('Image', class { set src(value) { sources.push(value); this.onerror(new Error('stop')); } });
        await import('../modules/utils.js');
        await expect(window.resizeImageToBlob(new Blob(['x'], { type: 'image/webp' }))).rejects.toThrow('stop');
        vi.unstubAllGlobals();
        expect(sources[0]).toMatch(/^data:image\/webp/);
    });
});

describe('copie des images', () => {
    it('n ecrase jamais un fichier et reprend une copie arrivee entre-temps', async () => {
        const url = await fetchAndUploadExternalImage(`${TCGDEX}001/high.webp`, 'sv03.5-001');
        expect(uploads).toEqual([['tcgdex/sv03.5-001.jpg', false]]);
        expect(url).toBe('https://stockage/tcgdex/sv03.5-001.jpg');

        uploadError = new Error('existe deja');
        window.resizeImageToBlob = async () => { stored.add('sv03.5-002.jpg'); return new Blob(['y']); };
        expect(await fetchAndUploadExternalImage(`${TCGDEX}002/high.webp`, 'sv03.5-002')).toContain('sv03.5-002.jpg');
    });

    it('remonte une vraie erreur d envoi', async () => {
        uploadError = new Error('refus');
        await expect(fetchAndUploadExternalImage(`${TCGDEX}003/high.webp`, 'sv03.5-003')).rejects.toThrow('refus');
    });

    it('rattrape les liens TCGdex, sans toucher aux autres ni s arreter sur un echec', async () => {
        window.allCollectionCards = [
            { tcgdex_id: 'a-1', image: 'https://assets.tcgdex.net/404/high.webp' },
            { tcgdex_id: 'a-2', image: `${TCGDEX}002/high.webp` },
            { tcgdex_id: 'a-3', image: 'https://stockage/perso.jpg' },
            { tcgdex_id: 'a-4', image: null }
        ];
        window.allWishlistItems = [{ tcgdex_id: 'a-2', image: `${TCGDEX}002/high.webp` }];
        await hostMissingImages();
        const url = 'https://stockage/tcgdex/a-2.jpg';
        expect(updates).toEqual([['cards', 'a-2', url], ['wishlist', 'a-2', url]]);
        expect(allCollectionCards.map(c => c.image)).toEqual(['https://assets.tcgdex.net/404/high.webp', url, 'https://stockage/perso.jpg', null]);
        expect(allWishlistItems[0].image).toBe(url);
    });
});
