// Helpers Supabase Storage/DB - Pokémon Tracker
// Dépend de modules/utils.js (sanitizeForPath, path builders, resizeImageToBlob/WebpBlob)
// et de supabaseClient (déclaré en haut de tracker.js). Aucun état partagé.

// Upload manuel d'un logo de série : même chemin déterministe que l'auto-téléchargement (dédup garantie),
// et applique le logo à TOUTES les cartes déjà en collection pour ce set
async function uploadSeriesSymbolManually(file, setId) {
    validateImageFile(file);
    const blob = await resizeImageToWebpBlob(file, 100);
    const path = getSeriesSymbolPath(setId);

    const { error: uploadError } = await supabaseClient.storage
        .from('card-images')
        .upload(path, blob, { contentType: 'image/webp', upsert: true });
    if (uploadError) throw uploadError;

    const { data } = supabaseClient.storage.from('card-images').getPublicUrl(path);
    const symbolUrl = data.publicUrl;

    // Appliquer à toutes les cartes de ce set déjà en collection
    await supabaseClient.from('cards').update({ series_symbol: symbolUrl }).like('tcgdex_id', `${setId}-%`);

    return symbolUrl;
}

async function uploadSeriesLogoManually(file, setId) {
    validateImageFile(file);
    const blob = await resizeImageToWebpBlob(file, 300);
    const path = getSeriesLogoPath(setId);

    const { error: uploadError } = await supabaseClient.storage
        .from('card-images')
        .upload(path, blob, { contentType: 'image/webp', upsert: true });
    if (uploadError) throw uploadError;

    const { data } = supabaseClient.storage.from('card-images').getPublicUrl(path);
    const logoUrl = data.publicUrl;

    // Appliquer à toutes les cartes de ce set déjà en collection
    await supabaseClient.from('cards').update({ series_logo: logoUrl }).like('tcgdex_id', `${setId}-%`);

    return logoUrl;
}

// Reconstruit l'URL publique déterministe d'un logo de série à partir du tcgdex_id d'une carte, sans
// requête réseau (getPublicUrl ne fait que construire l'URL). Sert de filet de secours quand
// card.series_logo est null en base : ce champ n'est renseigné que sur LES CARTES DÉJÀ PRÉSENTES en
// base au moment de l'upload manuel (uploadSeriesLogoManually ci-dessus, .update().like() scopé par RLS
// aux lignes du propriétaire) — un logo déjà uploadé par un autre collectionneur pour le même set reste
// dans ce même bucket partagé `card-images`, à ce même chemin déterministe, mais n'apparaissait jamais
// sur les cartes d'un profil public qui n'avait pas elle-même déclenché l'upload (retour utilisateur,
// 2026-08-18 : "il manque le logo sur certaines cards dans le profil public"). onerror="this.remove()"
// côté appelant gère déjà le cas où ce chemin ne correspond à aucun fichier réel.
function getSeriesLogoUrl(tcgdexId) {
    const setId = getSetIdFromTcgdexId(tcgdexId);
    if (!setId) return null;
    const { data } = supabaseClient.storage.from('card-images').getPublicUrl(getSeriesLogoPath(setId));
    return data.publicUrl;
}

// Essaie l'URL telle quelle (généralement /fr/) puis, si absente sur le CDN TCGdex, retente en /en/
// (certains sets récents n'ont pas leurs assets fr, le fetch échoue alors avec une erreur CORS opaque)
async function fetchWithLocaleFallback(url) {
    try {
        const response = await fetchWithTimeout(url);
        if (response.ok) return response;
    } catch (e) { /* on retente en anglais ci-dessous */ }
    return fetchWithTimeout(url.replace('/fr/', '/en/'));
}

// Télécharge le logo d'une série (une seule fois par set, réutilisé pour toutes ses cartes)
async function fetchAndUploadSeriesSymbol(symbolBaseUrl, setId) {
    const path = getSeriesSymbolPath(setId);

    const { data: existing } = await supabaseClient.storage
        .from('card-images')
        .list('symbols', { search: `${sanitizeForPath(setId)}.webp` });

    if (existing && existing.length > 0) {
        const { data } = supabaseClient.storage.from('card-images').getPublicUrl(path);
        return data.publicUrl;
    }

    const response = await fetchWithTimeout(`${symbolBaseUrl}.webp`);
    if (!response.ok) throw new Error('Symbole introuvable sur TCGdex');

    const blob = await response.blob();

    const { error: uploadError } = await supabaseClient.storage
        .from('card-images')
        .upload(path, blob, { contentType: 'image/webp', upsert: true });

    if (uploadError) throw uploadError;

    const { data } = supabaseClient.storage.from('card-images').getPublicUrl(path);
    return data.publicUrl;
}

async function fetchAndUploadSeriesLogo(logoBaseUrl, setId) {
    const path = getSeriesLogoPath(setId);

    const { data: existing } = await supabaseClient.storage
        .from('card-images')
        .list('logos', { search: `${sanitizeForPath(setId)}.webp` });

    if (existing && existing.length > 0) {
        const { data } = supabaseClient.storage.from('card-images').getPublicUrl(path);
        return data.publicUrl;
    }

    const response = await fetchWithLocaleFallback(`${logoBaseUrl}.webp`);
    if (!response.ok) throw new Error('Logo introuvable sur TCGdex');

    const blob = await response.blob();

    const { error: uploadError } = await supabaseClient.storage
        .from('card-images')
        .upload(path, blob, { contentType: 'image/webp', upsert: true });

    if (uploadError) throw uploadError;

    const { data } = supabaseClient.storage.from('card-images').getPublicUrl(path);
    return data.publicUrl;
}

// Vérifie si une image existe déjà en base pour cette carte (auto OU uploadée manuellement avant)
async function checkExistingImage(tcgdexId) {
    if (!tcgdexId) return null;

    const { data: existing } = await supabaseClient.storage
        .from('card-images')
        .list('tcgdex', { search: `${sanitizeForPath(tcgdexId)}.jpg` });

    if (existing && existing.length > 0) {
        const { data } = supabaseClient.storage.from('card-images').getPublicUrl(getTcgdexImagePath(tcgdexId));
        return data.publicUrl;
    }
    return null;
}

// Télécharge une image depuis une URL externe (TCGdex) et l'upload vers Supabase Storage
// Réutilise l'image existante si cette carte a déjà été téléchargée/uploadée une fois (déduplication)
async function fetchAndUploadExternalImage(externalUrl, tcgdexId) {
    const existingUrl = await checkExistingImage(tcgdexId);
    if (existingUrl) return existingUrl;

    const path = getTcgdexImagePath(tcgdexId);

    const response = await fetchWithLocaleFallback(externalUrl);
    if (!response.ok) throw new Error('Impossible de télécharger l\'image source');

    const blob = await response.blob();
    const resizedBlob = await resizeImageToBlob(blob, 400);

    const { error: uploadError } = await supabaseClient.storage
        .from('card-images')
        .upload(path, resizedBlob, { contentType: 'image/jpeg', upsert: false });

    // Sans remplacement, réservé aux admins. Copie arrivée entre-temps (même carte en deux finitions) : on s'en sert.
    if (uploadError && !(await checkExistingImage(tcgdexId))) throw uploadError;

    const { data } = supabaseClient.storage.from('card-images').getPublicUrl(path);
    return data.publicUrl;
}

// Rattrape les cartes et souhaits dont l'image est restée un lien TCGdex (copie échouée ou interrompue). Une carte
// à la fois, en arrière-plan ; un échec est retenté au prochain lancement.
async function hostMissingImages() {
    const isExternal = row => row.tcgdex_id && row.image?.startsWith('https://assets.tcgdex.net/');
    const sources = new Map([...allCollectionCards, ...allWishlistItems].filter(isExternal).map(row => [row.tcgdex_id, row.image]));

    for (const [tcgdexId, externalUrl] of sources) {
        try {
            const url = await fetchAndUploadExternalImage(externalUrl, tcgdexId);
            for (const table of ['cards', 'wishlist']) {
                const { error } = await supabaseClient.from(table).update({ image: url })
                    .eq('tcgdex_id', tcgdexId).like('image', 'https://assets.tcgdex.net/%');
                if (error) throw error;
            }
            [...allCollectionCards, ...allWishlistItems]
                .filter(row => row.tcgdex_id === tcgdexId && isExternal(row))
                .forEach(row => { row.image = url; });
        } catch (error) {
            console.error('Rattrapage image échoué:', tcgdexId, error);
        }
    }
}

// Upload une image personnelle (uploadée manuellement) vers Supabase Storage
// Si un tcgdexId est fourni, l'image est rangée au même endroit que les images auto (réutilisable plus tard).
// Remplacer une image partagée déjà présente est réservé aux admins (policy Storage, migration
// 2026-12-10_shared_data_policies) : pour les autres, la photo est rangée à part, pour leur seule carte.
async function uploadImageToStorage(file, tcgdexId = null) {
    validateImageFile(file);
    const blob = await resizeImageToBlob(file, 400);
    const customPath = () => `custom/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`;
    const upload = (target) => supabaseClient.storage
        .from('card-images')
        .upload(target, blob, { contentType: 'image/jpeg', upsert: true });

    let path = tcgdexId ? getTcgdexImagePath(tcgdexId) : customPath();
    let { error: uploadError } = await upload(path);

    if (uploadError && tcgdexId) {
        path = customPath();
        ({ error: uploadError } = await upload(path));
    }
    if (uploadError) throw uploadError;

    const { data } = supabaseClient.storage.from('card-images').getPublicUrl(path);
    return data.publicUrl;
}

// Récupère la liste de toutes les images déjà stockées (dossier tcgdex/) en un seul appel
async function getStoredImageFilenames() {
    const { data, error } = await supabaseClient.storage
        .from('card-images')
        .list('tcgdex', { limit: 1000 });

    if (error || !data) return new Set();
    return new Set(data.map(f => f.name));
}

// Cherche si cette carte (même tcgdex_id + état, ou même nom/série/numéro + état) est déjà dans la collection
async function findExistingCardRow(tcgdexId, name, series, number, condition, finish = 'normal') {
    let query = supabaseClient.from('cards').select('*').eq('condition', condition).eq('finish', finish).limit(1);

    if (tcgdexId) {
        query = query.eq('tcgdex_id', tcgdexId);
    } else {
        query = query.eq('name', name).eq('series', series).eq('number', number);
    }

    const { data, error } = await query;
    // Ne jamais confondre « lecture impossible » et « carte absente » : l'ajout créerait un doublon.
    if (error) throw error;
    return data && data.length > 0 ? data[0] : null;
}

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.uploadSeriesSymbolManually = uploadSeriesSymbolManually;
window.uploadSeriesLogoManually = uploadSeriesLogoManually;
window.fetchWithLocaleFallback = fetchWithLocaleFallback;
window.fetchAndUploadSeriesSymbol = fetchAndUploadSeriesSymbol;
window.fetchAndUploadSeriesLogo = fetchAndUploadSeriesLogo;
window.checkExistingImage = checkExistingImage;
window.fetchAndUploadExternalImage = fetchAndUploadExternalImage;
window.hostMissingImages = hostMissingImages;
window.uploadImageToStorage = uploadImageToStorage;
window.getStoredImageFilenames = getStoredImageFilenames;
window.findExistingCardRow = findExistingCardRow;
window.getSeriesLogoUrl = getSeriesLogoUrl;
