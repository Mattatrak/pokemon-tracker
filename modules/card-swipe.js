// Carte précédente/suivante au doigt sur la fiche (mobile) - Pokémon Tracker
// L'image suit le geste et la voisine arrive en même temps. Vaut pour la fiche Collection et la fiche Souhaits.
// Le geste part de toute la fiche, sauf de la liste du bas (elle défile) et de la poignée de fermeture (tracker.js).
// Le vertical reste au défilement (touch-action: pan-y, styles.css).
// Dépend de : navigateCardDetail / cardDetailGetSibling (card-sheet.js), navigateWishlistDetail /
// wishlistDetailGetSiblingId (wishlist-detail.js), allWishlistItems, canSwipeFormSheet (card-edit.js),
// quickAddSibling / navigateQuickAdd (progression.js)

const SWIPE_INTENT_PX = 10;       // en dessous : on ne sait pas encore si le geste est horizontal
const SWIPE_SLANT = 1.5;          // hors de l'image, un défilement un peu de travers ne doit pas changer de carte
const SWIPE_COMMIT_RATIO = 0.25;  // part de la largeur à franchir pour changer de carte
const SWIPE_MIN_WIDTH = 200;      // la vignette de la fenêtre d'ajout est petite : le geste resterait trop sensible
const SWIPE_FLICK_PX = 40;        // un coup sec, même court, change aussi de carte
const SWIPE_FLICK_MS = 250;
const SWIPE_GAP_PX = 24;
const SWIPE_SETTLE_MS = 220;

// -1 = précédente, 1 = suivante, 0 = la carte revient en place.
function resolveCardSwipe(deltaX, elapsedMs, width, hasSibling) {
    const distance = Math.abs(deltaX);
    const far = distance > width * SWIPE_COMMIT_RATIO;
    const flick = distance > SWIPE_FLICK_PX && elapsedMs < SWIPE_FLICK_MS;
    if (!hasSibling || (!far && !flick)) return 0;
    return deltaX < 0 ? 1 : -1;
}

// L'image de la fiche si le geste peut partir d'ici, sinon null.
function findSwipeFrame(target) {
    const card = target.closest('#card-detail-card, #wishlist-detail-card');
    if (card?.classList.contains('is-editing')) return window.canSwipeFormSheet?.() ? card.querySelector('.modal-image-frame') : null;
    // Sans boutons précédente/suivante, pas de geste : changer de carte perdrait la saisie.
    if (!card || !card.querySelector('.modal-nav-btn, .sheet-nav')) return null;
    if (target.closest('.sheet-shelf')) return null;
    const frame = card.querySelector('.modal-image-frame');
    // Même raison pour une saisie ouverte dans la fiche (achat d'une carte souhaitée)
    if (!frame?.contains(target) && card.querySelector('input:not([type="file"]), select, textarea')) return null;
    return frame;
}

let swipe = null;       // geste en cours
let swipeSettling = false;

const isAddingCard = () => document.getElementById('card-detail-card').classList.contains('is-editing');

function swipeSibling(isWishlist, direction) {
    if (!isWishlist && isAddingCard()) {
        const card = window.quickAddSibling(direction);
        return card && { image: card.image ? `${card.image}/high.webp` : '' };
    }
    if (!isWishlist) return window.cardDetailGetSibling?.(direction) || null;
    const id = window.wishlistDetailGetSiblingId?.(direction);
    if (id == null) return null;
    return { image: window.allWishlistItems?.find(c => c.id === id)?.image || '' };
}

// Aperçu de la voisine, à la même place que la carte affichée, décalé d'une largeur.
function createSwipePeek(sibling) {
    const el = document.createElement(sibling.image ? 'img' : 'div');
    el.className = 'card-swipe-peek';
    if (sibling.image) {
        el.src = sibling.image;
        el.alt = '';
    }
    const { moving } = swipe;
    Object.assign(el.style, {
        left: `${moving.offsetLeft}px`,
        top: `${moving.offsetTop}px`,
        width: `${moving.offsetWidth}px`,
        height: `${moving.offsetHeight}px`
    });
    swipe.frame.append(el);
    return el;
}

function placeSwipe(offset) {
    const step = swipe.width + SWIPE_GAP_PX;
    const tilt = (x) => `translateX(${x}px) rotate(${(x / step) * 4}deg)`;
    swipe.moving.style.transform = tilt(offset);
    if (swipe.peeks[-1]) swipe.peeks[-1].style.transform = tilt(offset - step);
    if (swipe.peeks[1]) swipe.peeks[1].style.transform = tilt(offset + step);
}

function clearSwipe(current) {
    Object.values(current.peeks).forEach(el => el?.remove());
    current.moving.style.transform = '';
    current.moving.style.transition = '';
    current.frame.classList.remove('is-swiping');
}

function onSwipeStart(event) {
    if (swipeSettling) return;
    if (event.touches.length > 1) { cancelCardSwipe(); return; }
    if (!window.matchMedia('(max-width: 768px)').matches) return;
    const frame = findSwipeFrame(event.target);
    if (!frame || window.isInSwipeDismissHandle?.(frame.closest('.modal-card'), event.touches[0])) return;

    swipe = {
        frame,
        moving: frame.firstElementChild,
        slant: frame.contains(event.target) ? 1 : SWIPE_SLANT,
        isWishlist: !!frame.closest('#wishlist-detail-card'),
        startX: event.touches[0].clientX,
        startY: event.touches[0].clientY,
        startTime: event.timeStamp,
        deltaX: 0,
        horizontal: false,
        peeks: {}
    };
}

function onSwipeMove(event) {
    if (!swipe || swipeSettling) return;
    const dx = event.touches[0].clientX - swipe.startX;
    const dy = event.touches[0].clientY - swipe.startY;

    if (!swipe.horizontal) {
        if (Math.abs(dx) < SWIPE_INTENT_PX && Math.abs(dy) < SWIPE_INTENT_PX) return;
        if (Math.abs(dy) * swipe.slant >= Math.abs(dx)) { swipe = null; return; } // défilement vertical : on laisse faire
        swipe.horizontal = true;
        swipe.width = swipe.moving.offsetWidth;
        swipe.moving.style.transition = 'none';
        swipe.frame.classList.add('is-swiping');
        [-1, 1].forEach(direction => {
            const sibling = swipeSibling(swipe.isWishlist, direction);
            if (sibling) swipe.peeks[direction] = createSwipePeek(sibling);
        });
    }

    swipe.deltaX = dx;
    const hasSibling = !!swipe.peeks[dx < 0 ? 1 : -1];
    placeSwipe(hasSibling ? dx : dx / 3); // résistance en bout de liste
}

function onSwipeEnd(event) {
    if (!swipe || swipeSettling) return;
    if (!swipe.horizontal) { swipe = null; return; }

    const current = swipe;
    const direction = resolveCardSwipe(current.deltaX, event.timeStamp - current.startTime, Math.max(current.width, SWIPE_MIN_WIDTH),
        !!current.peeks[current.deltaX < 0 ? 1 : -1]);
    settleSwipe(direction);
}

function cancelCardSwipe() {
    if (!swipe || swipeSettling) return;
    if (!swipe.horizontal) { swipe = null; return; }
    settleSwipe(0);
}

// Termine le mouvement (vers la voisine ou retour en place), puis redessine la fiche.
function settleSwipe(direction) {
    const current = swipe;
    const finish = () => {
        // Aperçus retirés avant le rendu : la fiche est reconstruite avec la nouvelle carte au même endroit.
        clearSwipe(current);
        swipe = null;
        swipeSettling = false;
        if (!direction || !current.frame.isConnected) return;
        if (current.isWishlist) window.navigateWishlistDetail(direction);
        else if (isAddingCard()) window.navigateQuickAdd(direction);
        else window.navigateCardDetail(direction);
    };

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { finish(); return; }

    swipeSettling = true;
    const transition = `transform ${SWIPE_SETTLE_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
    [current.moving, ...Object.values(current.peeks)].forEach(el => { if (el) el.style.transition = transition; });
    placeSwipe(-direction * (current.width + SWIPE_GAP_PX));
    window.setTimeout(finish, SWIPE_SETTLE_MS);
}

document.addEventListener('touchstart', onSwipeStart, { passive: true });
document.addEventListener('touchmove', onSwipeMove, { passive: true });
document.addEventListener('touchend', onSwipeEnd);
document.addEventListener('touchcancel', cancelCardSwipe);

export { resolveCardSwipe, findSwipeFrame };
