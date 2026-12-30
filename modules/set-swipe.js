// Retour à la liste des sets d'un geste vers la droite, dans un set ouvert (mobile) - Pokémon Tracker
// La page suit le doigt. Le vertical reste au défilement (touch-action, css/progress-page.css).
// Dépend de : currentProgressionSetId/backToSeriesProgress (progression.js)

import { resolveCardSwipe } from './card-swipe.js';

const BACK_INTENT_PX = 12;
const BACK_SLANT = 1.5; // un défilement un peu de travers ne doit pas faire sortir du set
const BACK_SETTLE_MS = 200;

let back = null; // geste en cours
let settling = false;

function canSwipeBack(target) {
    return Boolean(currentProgressionSetId)
        && window.matchMedia('(max-width: 768px)').matches
        && Boolean(target.closest('#tab-progression.active'))
        && !target.closest('input')
        && !((window.visualViewport?.scale || 1) > 1.01); // page agrandie : le doigt sert à s'y déplacer
}

function placeBack(page, offset) {
    page.style.transform = offset ? `translateX(${offset}px)` : '';
    page.style.opacity = offset ? String(1 - 0.6 * Math.min(1, offset / window.innerWidth)) : '';
}

async function settleBack(leave) {
    const { page } = back;
    back = null;
    settling = true;
    const animated = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const wait = () => animated && new Promise(resolve => setTimeout(resolve, BACK_SETTLE_MS));
    try {
        page.style.transition = animated ? `transform ${BACK_SETTLE_MS}ms ease-out, opacity ${BACK_SETTLE_MS}ms ease-out` : 'none';
        page.style.transform = `translateX(${leave ? window.innerWidth : 0}px)`;
        page.style.opacity = leave ? '0' : '1';
        await wait();
        if (leave) {
            // La liste reprend sa place pendant que la page est invisible, puis apparaît en fondu
            page.style.transition = 'none';
            page.style.transform = '';
            if (currentProgressionSetId) await window.backToSeriesProgress();
            void getComputedStyle(page).opacity;
            page.style.transition = animated ? `opacity ${BACK_SETTLE_MS}ms ease-out` : 'none';
            page.style.opacity = '1';
            await wait();
        }
    } finally {
        page.style.transition = page.style.transform = page.style.opacity = '';
        settling = false;
    }
}

function cancelBack() {
    if (back?.horizontal) settleBack(false);
    back = null;
}

document.addEventListener('touchstart', event => {
    if (settling) return;
    if (event.touches.length > 1) return cancelBack();
    back = null;
    if (!canSwipeBack(event.target)) return;
    const { clientX: x, clientY: y } = event.touches[0];
    back = { page: document.getElementById('tab-progression'), x, y, time: event.timeStamp, dx: 0, horizontal: false };
}, { passive: true });

document.addEventListener('touchmove', event => {
    if (!back) return;
    const dx = event.touches[0].clientX - back.x;
    const dy = Math.abs(event.touches[0].clientY - back.y);
    if (!back.horizontal) {
        if (Math.abs(dx) < BACK_INTENT_PX && dy < BACK_INTENT_PX) return;
        if (dx <= dy * BACK_SLANT) { back = null; return; } // défilement, ou geste vers la gauche
        back.horizontal = true;
        back.page.style.transition = 'none';
    }
    back.dx = Math.max(0, dx);
    placeBack(back.page, back.dx);
}, { passive: true });

document.addEventListener('touchend', event => {
    if (!back) return;
    if (!back.horizontal) { back = null; return; }
    settleBack(resolveCardSwipe(back.dx, event.timeStamp - back.time, window.innerWidth, true) === -1);
});

document.addEventListener('touchcancel', cancelBack);
