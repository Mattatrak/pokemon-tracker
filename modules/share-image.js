// Image de partage (top cartes, doubles à échanger ou souhaits) : les cartes choisies (par défaut les plus
// chères), dessinées sur un canvas, sur l'appareil
// (rien n'est envoyé tant que l'utilisateur ne partage pas). Le choix est mémorisé sur l'appareil.
// Dépend de: allCollectionCards (tracker.js), allWishlistItems/wishlistPriceMap/loadWishlists (wishlist.js),
// currentUserProfile (profile.js), getCardValue/formatPrice/
// showMessage/escapeHtml/normalizeForMatch (utils.js)

const SHARE_WIDTH = 1080;
const SHARE_HEIGHT = 1350;
const SHARE_FILE_NAME = 'ma-collection-pokemon.png';
const SHARE_MAX_CARDS = 6;
const SHARE_MODES = {
    top: {
        max: SHARE_MAX_CARDS, storage: 'shareCards', label: 'TOP CARTES',
        title: pseudo => pseudo ? `La collection de ${pseudo}` : 'Ma collection',
        empty: 'Ajoute d\'abord des cartes avec une image pour créer ton image de partage',
        list: () => listShareCards(allCollectionCards)
    },
    doubles: {
        max: 12, storage: 'shareDoubles', label: 'DOUBLES À ÉCHANGER',
        title: pseudo => pseudo ? `Les doubles de ${pseudo}` : 'Mes doubles',
        empty: 'Tu n\'as aucune carte en double pour le moment',
        list: () => listDoubleCards(allCollectionCards)
    },
    wishlist: {
        max: 12, storage: 'shareWishlist', label: 'JE RECHERCHE',
        title: pseudo => pseudo ? `Les recherches de ${pseudo}` : 'Je recherche',
        empty: 'Ta liste de souhaits est vide',
        list: () => listShareCards(allWishlistItems.map(item => ({ ...item, market_value: wishlistPriceMap[item.tcgdex_id] || 0 })))
    }
};
const SHARE_PICKER_LIMIT = 60; // au-delà, la recherche permet de trouver le reste

let shareImages = [];  // [{ card, img }] des cartes affichées
let shareMode = 'top';
let shareBlob = null;  // préparé d'avance : iOS n'ouvre le partage que dans le geste du clic
let shareToken = 0;
let sharePicked = [];    // clés des cartes en cours de choix, dans l'ordre d'affichage

function getShareCardKey(card) {
    return card.shareKey || card.tcgdex_id || `${card.name}|${card.series}|${card.number}`;
}

// Cartes possédées en plusieurs exemplaires dans la même finition (spare = nombre à échanger). Une
// version normale et une reverse de la même carte ne sont pas des doubles.
function listDoubleCards(cards) {
    const groups = new Map();
    cards.forEach(card => {
        const key = `${getShareCardKey(card)}|${card.finish || 'normal'}`;
        const group = groups.get(key) || { card, quantity: 0 };
        group.quantity += Number(card.quantity || 1);
        if (getCardValue(card) > getCardValue(group.card)) group.card = card;
        groups.set(key, group);
    });
    return listShareCards([...groups]
        .filter(([, group]) => group.quantity > 1)
        .map(([key, group]) => ({ ...group.card, shareKey: key, spare: group.quantity - 1 })));
}

// Cartes avec image, de la plus chère à la moins chère. Une même carte (plusieurs états ou finitions)
// n'apparaît qu'une fois, à son prix le plus haut.
function listShareCards(cards) {
    const seen = new Set();
    return [...cards]
        .filter(card => card.image)
        .sort((a, b) => getCardValue(b) - getCardValue(a))
        .filter(card => {
            const key = getShareCardKey(card);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
}

function pickTopCards(cards, count = SHARE_MAX_CARDS) {
    return listShareCards(cards).slice(0, count);
}

// Cartes choisies, dans l'ordre du choix ; sans choix (ou cartes sorties depuis), les plus chères
function pickShareCards(cards, keys = [], max = SHARE_MAX_CARDS) {
    const byKey = new Map(listShareCards(cards).map(card => [getShareCardKey(card), card]));
    const chosen = keys.map(key => byKey.get(key)).filter(Boolean).slice(0, max);
    return chosen.length ? chosen : pickTopCards(cards, max);
}

function pickModeCards(keys = readShareSelection()) {
    const mode = SHARE_MODES[shareMode];
    return pickShareCards(mode.list(), keys, mode.max);
}

function getShareStorageKey() {
    return `${SHARE_MODES[shareMode].storage}:${(typeof currentUserProfile !== 'undefined' && currentUserProfile?.id) || ''}`;
}

function readShareSelection() {
    try {
        const keys = JSON.parse(localStorage.getItem(getShareStorageKey()) || '[]');
        return Array.isArray(keys) ? keys : [];
    } catch {
        return [];
    }
}

function saveShareSelection(keys) {
    try {
        if (keys.length) localStorage.setItem(getShareStorageKey(), JSON.stringify(keys));
        else localStorage.removeItem(getShareStorageKey());
    } catch { /* stockage indisponible : le choix vaut pour cette image seulement */ }
}

// crossOrigin : sans lui, le canvas ne pourrait pas être exporté. Image illisible : emplacement vide nommé.
function loadShareImage(src) {
    return new Promise(resolve => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
    });
}

function drawShareImage(canvas, { hideValues }) {
    const ctx = canvas.getContext('2d');
    const styles = getComputedStyle(document.documentElement);
    const color = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
    const gold = color('--gold', '#e0b872');
    const text = color('--text-primary', '#ffffff');
    const muted = color('--slate', '#8f97ad');
    const [W, H] = [SHARE_WIDTH, SHARE_HEIGHT];
    const box = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };

    // Fond du thème, halo et cadre aux couleurs d'accent
    ctx.fillStyle = color('--bg', '#0f1322');
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.globalAlpha = 0.18;
    const halo = ctx.createRadialGradient(W / 2, 0, 0, W / 2, 0, 750);
    halo.addColorStop(0, gold);
    halo.addColorStop(1, color('--bg', '#0f1322'));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, W, 750);
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = gold;
    ctx.lineWidth = 3;
    box(24, 24, W - 48, H - 48, 32);
    ctx.stroke();
    ctx.restore();

    const pseudo = (typeof currentUserProfile !== 'undefined' && currentUserProfile?.pseudo) || '';
    const mode = SHARE_MODES[shareMode];
    const plural = (n, word) => `${n} carte${n > 1 ? 's' : ''}${word ? ` ${word}${n > 1 ? 's' : ''}` : ''}`;
    // Ligne sous le titre : porte sur tout l'ensemble, pas seulement sur les cartes affichées
    let count;
    let value = 0;
    if (shareMode === 'wishlist') {
        count = plural(mode.list().length, 'recherchée');
    } else {
        const owned = shareMode === 'doubles' ? mode.list() : allCollectionCards;
        const quantity = card => shareMode === 'doubles' ? card.spare : Number(card.quantity || 1);
        const total = owned.reduce((sum, c) => sum + quantity(c), 0);
        value = owned.reduce((sum, c) => sum + getCardValue(c) * quantity(c), 0);
        count = shareMode === 'doubles' ? `${plural(total)} à échanger` : plural(total);
    }

    ctx.textAlign = 'center';
    ctx.fillStyle = text;
    ctx.font = '92px "Bebas Neue", sans-serif';
    ctx.fillText(mode.title(pseudo), W / 2, 124, W - 120);
    ctx.fillStyle = gold;
    ctx.font = '600 34px Inter, sans-serif';
    ctx.fillText(hideValues || !value ? count : `${count}   •   ${formatPrice(value)}`, W / 2, 182);
    ctx.fillStyle = muted;
    ctx.font = '600 24px Inter, sans-serif';
    ctx.fillText(mode.label, W / 2, 242);

    // Jusqu'à 6 cartes : 3 colonnes ; au-delà, 4 colonnes plus petites. Lignes incomplètes et grille
    // peu remplie restent centrées.
    const small = shareImages.length > SHARE_MAX_CARDS;
    const [columns, rows, cw, ch, gap, pitch] = small ? [4, 3, 204, 285, 28, 335] : [3, 2, 294, 410, 33, 488];
    const top = 274 + (rows - Math.ceil(shareImages.length / columns)) * pitch / 2;
    shareImages.forEach(({ card, img }, index) => {
        const row = Math.floor(index / columns);
        const inRow = Math.min(columns, shareImages.length - row * columns);
        const x = (W - inRow * cw - (inRow - 1) * gap) / 2 + (index % columns) * (cw + gap);
        const y = top + row * pitch;

        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.6)';
        ctx.shadowBlur = 34;
        ctx.shadowOffsetY = 14;
        ctx.fillStyle = color('--panel-light', '#222a40');
        box(x, y, cw, ch, 18);
        ctx.fill();
        ctx.restore();

        if (img) {
            ctx.save();
            box(x, y, cw, ch, 18);
            ctx.clip();
            ctx.drawImage(img, x, y, cw, ch);
            ctx.restore();
        } else {
            ctx.fillStyle = text;
            ctx.font = '600 28px Inter, sans-serif';
            ctx.fillText(card.name, x + cw / 2, y + ch / 2, cw - 24);
        }

        // Nombre d'exemplaires à échanger
        if (card.spare) {
            ctx.fillStyle = gold;
            box(x + cw - 62, y + ch - 52, 72, 46, 23);
            ctx.fill();
            ctx.fillStyle = color('--bg', '#0f1322');
            ctx.font = '700 28px Inter, sans-serif';
            ctx.fillText(`×${card.spare}`, x + cw - 26, y + ch - 19);
        }

        const price = hideValues ? 0 : getCardValue(card);
        ctx.fillStyle = price ? gold : text;
        ctx.font = `700 ${small ? 26 : 30}px Inter, sans-serif`;
        ctx.fillText(price ? formatPrice(price) : card.name, x + cw / 2, y + ch + (small ? 36 : 46), cw);
    });

    ctx.fillStyle = muted;
    ctx.font = '38px "Bebas Neue", sans-serif';
    ctx.fillText('POKÉTRACKER', W / 2, H - 46);
}

function renderShareImage() {
    if (document.getElementById('share-image-preview').classList.contains('is-loading')) return;
    const canvas = document.getElementById('share-image-canvas');
    const hideValues = document.getElementById('share-image-hide-values').checked;
    const token = ++shareToken;
    const buttons = ['share-image-download', 'share-image-send'].map(id => document.getElementById(id));
    buttons.forEach(b => b.disabled = true);
    shareBlob = null;

    drawShareImage(canvas, { hideValues });
    canvas.toBlob(blob => {
        if (token !== shareToken || !blob) return;
        shareBlob = blob;
        buttons.forEach(b => b.disabled = false);
        // Le partage de fichiers n'existe que sur certains appareils (surtout mobiles)
        const file = new File([blob], SHARE_FILE_NAME, { type: 'image/png' });
        document.getElementById('share-image-send').style.display = navigator.canShare?.({ files: [file] }) ? '' : 'none';
    }, 'image/png');
}

// Affiche un type d'image ; false s'il n'y a rien à montrer (le type précédent reste affiché)
async function setShareMode(name) {
    // Souhaits pas encore chargés (ouverture juste après la connexion)
    if (name === 'wishlist' && !window.wishlistLastLoadedAt && typeof loadWishlists === 'function') await loadWishlists();

    const previous = shareMode;
    shareMode = name;
    const cards = pickModeCards();
    if (cards.length === 0) {
        shareMode = previous;
        showMessage(SHARE_MODES[name].empty, 'error');
        return false;
    }

    document.querySelectorAll('[data-share-mode]').forEach(button => {
        const active = button.dataset.shareMode === name;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', active);
    });
    document.getElementById('share-image-overlay').classList.add('active');
    showSharePicker(false);
    await loadShareCards(cards);
    return true;
}

function openShareImage() {
    shareMode = 'top';
    return setShareMode('top');
}

// Charge les images des cartes puis redessine ; abandonné si la fenêtre est fermée entre-temps
async function loadShareCards(cards) {
    const overlay = document.getElementById('share-image-overlay');
    const preview = document.getElementById('share-image-preview');
    preview.classList.add('is-loading');
    shareBlob = null;
    ['share-image-download', 'share-image-send'].forEach(id => document.getElementById(id).disabled = true);

    const token = ++shareToken;
    const [images] = await Promise.all([
        Promise.all(cards.map(async card => ({ card, img: await loadShareImage(card.image) }))),
        document.fonts?.load('92px "Bebas Neue"'),
        document.fonts?.load('600 30px Inter')
    ]);
    if (token !== shareToken || !overlay.classList.contains('active')) return;

    shareImages = images;
    preview.classList.remove('is-loading');
    renderShareImage();
}

function showSharePicker(visible) {
    document.getElementById('share-image-main').style.display = visible ? 'none' : '';
    document.getElementById('share-image-picker').style.display = visible ? '' : 'none';
}

function openSharePicker() {
    sharePicked = pickModeCards().map(getShareCardKey);
    document.getElementById('share-picker-search').value = '';
    showSharePicker(true);
    renderSharePicker();
}

function renderSharePicker() {
    const query = normalizeForMatch(document.getElementById('share-picker-search').value);
    const all = SHARE_MODES[shareMode].list();
    const matches = query ? all.filter(card => normalizeForMatch(`${card.name} ${card.series || ''}`).includes(query)) : all;
    // Les cartes déjà choisies restent visibles en tête, hors recherche
    const ordered = query ? matches : [
        ...sharePicked.map(key => all.find(card => getShareCardKey(card) === key)).filter(Boolean),
        ...matches.filter(card => !sharePicked.includes(getShareCardKey(card)))
    ];

    const grid = document.getElementById('share-picker-grid');
    const scrollTop = grid.scrollTop;
    grid.innerHTML = ordered.slice(0, SHARE_PICKER_LIMIT).map(card => {
        const key = getShareCardKey(card);
        const rank = sharePicked.indexOf(key) + 1;
        return `<button type="button" class="share-picker-card${rank ? ' selected' : ''}" data-key="${escapeHtml(key)}" aria-pressed="${rank > 0}" title="${escapeHtml(card.name)}">
            <img src="${escapeHtml(card.image)}" alt="${escapeHtml(card.name)}" loading="lazy" crossorigin="anonymous">
            ${rank ? `<span class="share-picker-rank">${rank}</span>` : ''}
        </button>`;
    }).join('') || '<p class="share-picker-empty">Aucune carte trouvée</p>';
    grid.scrollTop = scrollTop;

    document.getElementById('share-picker-count').textContent = `${sharePicked.length} / ${SHARE_MODES[shareMode].max}`;
    document.getElementById('share-picker-apply').disabled = sharePicked.length === 0;
}

function toggleShareCard(event) {
    const button = event.target.closest('.share-picker-card');
    if (!button) return;
    const key = button.dataset.key;
    if (sharePicked.includes(key)) {
        sharePicked = sharePicked.filter(k => k !== key);
    } else if (sharePicked.length < SHARE_MODES[shareMode].max) {
        sharePicked.push(key);
    } else {
        showMessage(`${SHARE_MODES[shareMode].max} cartes au maximum : retires-en une d'abord`, 'error');
        return;
    }
    renderSharePicker();
}

async function applySharePicker() {
    saveShareSelection(sharePicked);
    const cards = pickModeCards(sharePicked);
    showSharePicker(false);
    await loadShareCards(cards);
}

// Revient à la sélection automatique (les plus chères, qui suit les prix)
async function resetSharePicker() {
    saveShareSelection([]);
    showSharePicker(false);
    await loadShareCards(pickModeCards([]));
}

function closeShareImage() {
    shareToken++;
    document.getElementById('share-image-overlay')?.classList.remove('active');
}

function downloadShareImage() {
    if (!shareBlob) return;
    const url = URL.createObjectURL(shareBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = SHARE_FILE_NAME;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

async function sendShareImage() {
    if (!shareBlob) return;
    try {
        await navigator.share({ files: [new File([shareBlob], SHARE_FILE_NAME, { type: 'image/png' })] });
    } catch (error) {
        // AbortError : l'utilisateur a refermé la feuille de partage
        if (error.name !== 'AbortError') {
            console.error('Erreur partage image:', error);
            showMessage('Le partage a échoué : enregistre l\'image à la place', 'error');
        }
    }
}

// ===== Exports window =====
window.openShareImage = openShareImage;
window.setShareMode = setShareMode;
window.closeShareImage = closeShareImage;
window.renderShareImage = renderShareImage;
window.downloadShareImage = downloadShareImage;
window.sendShareImage = sendShareImage;
window.openSharePicker = openSharePicker;
window.showSharePicker = showSharePicker;
window.renderSharePicker = renderSharePicker;
window.toggleShareCard = toggleShareCard;
window.applySharePicker = applySharePicker;
window.resetSharePicker = resetSharePicker;

// Pour les tests (Vitest)
export { pickTopCards, pickShareCards, listDoubleCards };
