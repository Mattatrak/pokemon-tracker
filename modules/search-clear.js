// Croix qui vide une recherche, au bout de tous les champs type="search" (dessinée dans styles.css). Un champ ne peut
// pas contenir de bouton : c'est son bord droit qui répond, ce qui vaut aussi pour les champs refaits à chaque affichage.
const CLEAR_ZONE = 44;
let clearTouch = null; // champ dont on vient de toucher la croix

function onClearCross(input, x) {
    return input?.type === 'search' && input.value !== '' && x >= input.getBoundingClientRect().right - CLEAR_ZONE;
}

function emptySearch(input) {
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
}

document.addEventListener('touchstart', event => {
    clearTouch = event.touches.length === 1 && onClearCross(event.target, event.touches[0].clientX) ? event.target : null;
}, { passive: true });
document.addEventListener('touchmove', () => { clearTouch = null; }, { passive: true });
// Sans la suite du toucher (le clic), le clavier reste comme il était : ni ouvert, ni fermé
document.addEventListener('touchend', event => {
    if (!clearTouch) return;
    event.preventDefault();
    emptySearch(clearTouch);
    clearTouch = null;
}, { passive: false });

document.addEventListener('click', event => {
    if (onClearCross(event.target, event.clientX)) emptySearch(event.target);
});
document.addEventListener('mousemove', event => {
    if (event.target.type === 'search') event.target.style.cursor = onClearCross(event.target, event.clientX) ? 'pointer' : '';
}, { passive: true });
