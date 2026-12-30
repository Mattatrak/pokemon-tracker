// Clavier du téléphone : toucher la page ailleurs que dans un champ le range, sur toute l'appli (connexion comprise).
const KEYBOARD_INPUT_TYPES = new Set(['text', 'search', 'number', 'email', 'password', 'tel', 'url']);

function opensKeyboard(el) {
    if (!el || el.readOnly || el.disabled) return false;
    return el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && KEYBOARD_INPUT_TYPES.has(el.type));
}

let closeTimer = null;

function closeKeyboard() {
    clearTimeout(closeTimer);
    closeTimer = null;
    if (opensKeyboard(document.activeElement)) document.activeElement.blur();
}

// Passer d'un champ à l'autre, ou toucher le nom d'un champ, laisse le clavier ouvert
const touchesField = target => opensKeyboard(target) || opensKeyboard(target.closest?.('label')?.control);

document.addEventListener('touchmove', event => {
    if (!touchesField(event.target)) closeKeyboard();
}, { passive: true });

// Ranger le clavier déplace la page : on attend le clic, sinon le bouton touché se déroberait sous le doigt.
document.addEventListener('touchend', event => {
    if (opensKeyboard(document.activeElement) && !touchesField(event.target)) closeTimer = setTimeout(closeKeyboard, 80);
});
// Avant l'action du bouton : s'il rouvre un champ (la croix d'une recherche), c'est lui qui a le dernier mot.
document.addEventListener('click', () => {
    if (closeTimer) closeKeyboard();
}, true);

window.opensKeyboard = opensKeyboard;
