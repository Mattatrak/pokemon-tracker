// Image de partage : les cartes les plus chères de la collection, dessinées sur un canvas, sur l'appareil
// (rien n'est envoyé tant que l'utilisateur ne partage pas).
// Dépend de: allCollectionCards (tracker.js), currentUserProfile (profile.js), getCardValue/formatPrice/
// showMessage (utils.js)

const SHARE_WIDTH = 1080;
const SHARE_HEIGHT = 1350;
const SHARE_FILE_NAME = 'ma-collection-pokemon.png';

let shareImages = [];  // [{ card, img }] des cartes affichées
let shareBlob = null;  // préparé d'avance : iOS n'ouvre le partage que dans le geste du clic
let shareToken = 0;

// Une même carte (plusieurs états ou finitions) n'apparaît qu'une fois, à son prix le plus haut
function pickTopCards(cards, count = 6) {
    const seen = new Set();
    return [...cards]
        .filter(card => card.image)
        .sort((a, b) => getCardValue(b) - getCardValue(a))
        .filter(card => {
            const key = card.tcgdex_id || `${card.name}|${card.series}|${card.number}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        })
        .slice(0, count);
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
    const total = allCollectionCards.reduce((sum, c) => sum + Number(c.quantity || 1), 0);
    const value = allCollectionCards.reduce((sum, c) => sum + getCardValue(c) * Number(c.quantity || 1), 0);
    const count = `${total} carte${total > 1 ? 's' : ''}`;

    ctx.textAlign = 'center';
    ctx.fillStyle = text;
    ctx.font = '92px "Bebas Neue", sans-serif';
    ctx.fillText(pseudo ? `La collection de ${pseudo}` : 'Ma collection', W / 2, 124, W - 120);
    ctx.fillStyle = gold;
    ctx.font = '600 34px Inter, sans-serif';
    ctx.fillText(hideValues ? count : `${count}   •   ${formatPrice(value)}`, W / 2, 182);
    ctx.fillStyle = muted;
    ctx.font = '600 24px Inter, sans-serif';
    ctx.fillText('TOP CARTES', W / 2, 242);

    // Grille de 3 colonnes ; une dernière ligne incomplète reste centrée
    const [cw, ch, gap] = [294, 410, 33];
    shareImages.forEach(({ card, img }, index) => {
        const row = Math.floor(index / 3);
        const inRow = Math.min(3, shareImages.length - row * 3);
        const x = (W - inRow * cw - (inRow - 1) * gap) / 2 + (index % 3) * (cw + gap);
        const y = 274 + row * (ch + 78);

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

        ctx.fillStyle = hideValues ? text : gold;
        ctx.font = '700 30px Inter, sans-serif';
        ctx.fillText(hideValues ? card.name : formatPrice(getCardValue(card)), x + cw / 2, y + ch + 46, cw);
    });

    ctx.fillStyle = muted;
    ctx.font = '38px "Bebas Neue", sans-serif';
    ctx.fillText('POKÉTRACKER', W / 2, H - 46);
}

function renderShareImage() {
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

async function openShareImage() {
    const top = pickTopCards(allCollectionCards);
    if (top.length === 0) {
        showMessage('Ajoute d\'abord des cartes avec une image pour créer ton image de partage', 'error');
        return;
    }

    const overlay = document.getElementById('share-image-overlay');
    const preview = document.getElementById('share-image-preview');
    overlay.classList.add('active');
    preview.classList.add('is-loading');

    const token = ++shareToken;
    const [images] = await Promise.all([
        Promise.all(top.map(async card => ({ card, img: await loadShareImage(card.image) }))),
        document.fonts?.load('92px "Bebas Neue"'),
        document.fonts?.load('600 30px Inter')
    ]);
    if (token !== shareToken || !overlay.classList.contains('active')) return;

    shareImages = images;
    preview.classList.remove('is-loading');
    renderShareImage();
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
window.closeShareImage = closeShareImage;
window.renderShareImage = renderShareImage;
window.downloadShareImage = downloadShareImage;
window.sendShareImage = sendShareImage;

// Pour les tests (Vitest)
export { pickTopCards };
