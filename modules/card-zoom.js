// Carte en plein écran - Pokémon Tracker
// Toucher ou cliquer l'image d'une fiche l'agrandit ; faire glisser le doigt (ou la souris) dessus l'incline.
// Fermeture : croix, fond noir, Échap, ou changement de page. Vaut pour toutes les fiches (.modal-image-frame).

const ZOOM_TILT_MAX_DEG = 18;
let zoomOverlay = null;

function closeCardZoom() {
    if (!zoomOverlay) return;
    const overlay = zoomOverlay;
    zoomOverlay = null;
    overlay.classList.remove('open');
    window.setTimeout(() => overlay.remove(), 250);
}

function openCardZoom(source) {
    closeCardZoom();
    const overlay = document.createElement('div');
    overlay.className = 'card-zoom';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', source.alt || 'Carte en plein écran');

    const image = document.createElement('img');
    image.className = 'card-zoom-image';
    image.src = source.currentSrc || source.src;
    image.alt = source.alt;
    image.draggable = false;

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'card-zoom-close';
    close.setAttribute('aria-label', 'Fermer');
    close.textContent = '×';

    const flat = () => {
        overlay.classList.remove('tilting');
        image.style.removeProperty('--zoom-rx');
        image.style.removeProperty('--zoom-ry');
    };
    overlay.addEventListener('pointermove', (event) => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const rect = image.getBoundingClientRect();
        const x = Math.max(-0.5, Math.min(0.5, (event.clientX - rect.left) / rect.width - 0.5));
        const y = Math.max(-0.5, Math.min(0.5, (event.clientY - rect.top) / rect.height - 0.5));
        overlay.classList.add('tilting');
        image.style.setProperty('--zoom-ry', `${x * ZOOM_TILT_MAX_DEG}deg`);
        image.style.setProperty('--zoom-rx', `${-y * ZOOM_TILT_MAX_DEG}deg`);
    });
    overlay.addEventListener('pointerup', flat);
    overlay.addEventListener('pointercancel', flat);
    overlay.addEventListener('pointerleave', flat);
    overlay.addEventListener('click', (event) => {
        event.stopPropagation(); // la fiche reste ouverte derrière
        if (event.target !== image) closeCardZoom();
    });

    overlay.append(image, close);
    document.body.append(overlay);
    void overlay.offsetWidth;
    overlay.classList.add('open');
    zoomOverlay = overlay;
    close.focus({ preventScroll: true });
}

document.addEventListener('click', (event) => {
    const image = event.target.closest?.('.modal-image-frame img.modal-image');
    if (image) openCardZoom(image);
});

// Phase de capture : tant que la carte est agrandie, Échap ne ferme qu'elle et les flèches ne feuillettent pas.
window.addEventListener('keydown', (event) => {
    if (!zoomOverlay || !['Escape', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.stopPropagation();
    if (event.key === 'Escape') closeCardZoom();
}, true);

window.addEventListener('hashchange', closeCardZoom);

export { openCardZoom, closeCardZoom };
