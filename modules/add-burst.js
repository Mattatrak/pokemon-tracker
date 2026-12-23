// Éclat dans les notifications d'ajout - Pokémon Tracker
// L'icône de la dernière notification de succès devient un symbole qui rebondit et éclate :
// ★ pour les souhaits (modules/wishlist.js), ✓ pour la collection (modules/utils.js#showCardAdded).
// Avec « Réduire les animations », le symbole reste fixe.

const BURST_SPARKS = 8;
const BURST_RADIUS_PX = 24;

function burstMessageIcon(symbol) {
    const message = document.querySelector('#message-container .message.success:last-child');
    const icon = message?.querySelector('.message-icon');
    if (!icon) return;

    const burst = document.createElement('span');
    burst.className = 'message-icon add-burst';
    burst.setAttribute('aria-hidden', 'true');
    burst.innerHTML = '<span class="add-burst-symbol"></span><i class="add-burst-ring"></i>';
    burst.firstChild.textContent = symbol;
    for (let i = 0; i < BURST_SPARKS; i++) {
        const angle = (i / BURST_SPARKS) * Math.PI * 2;
        const spark = document.createElement('i');
        spark.className = 'add-burst-spark';
        spark.style.setProperty('--burst-x', `${Math.cos(angle) * BURST_RADIUS_PX}px`);
        spark.style.setProperty('--burst-y', `${Math.sin(angle) * BURST_RADIUS_PX}px`);
        burst.append(spark);
    }
    icon.replaceWith(burst);
}

window.burstMessageIcon = burstMessageIcon;

export { burstMessageIcon };
