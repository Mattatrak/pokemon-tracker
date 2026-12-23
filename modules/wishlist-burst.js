// Éclat à l'ajout aux souhaits - Pokémon Tracker
// Dans la notification « Ajoutée à ta liste de souhaits ! » : la coche devient une étoile qui rebondit et éclate.
// Appelé par modules/wishlist.js, juste après showMessage. Avec « Réduire les animations », l'étoile reste fixe.

const BURST_SPARKS = 8;
const BURST_RADIUS_PX = 24;

function celebrateWishlist() {
    const message = document.querySelector('#message-container .message.success:last-child');
    const icon = message?.querySelector('.message-icon');
    if (!icon) return;

    const burst = document.createElement('span');
    burst.className = 'message-icon wishlist-burst';
    burst.setAttribute('aria-hidden', 'true');
    burst.innerHTML = '<span class="wishlist-burst-star">★</span><i class="wishlist-burst-ring"></i>';
    for (let i = 0; i < BURST_SPARKS; i++) {
        const angle = (i / BURST_SPARKS) * Math.PI * 2;
        const spark = document.createElement('i');
        spark.className = 'wishlist-burst-spark';
        spark.style.setProperty('--burst-x', `${Math.cos(angle) * BURST_RADIUS_PX}px`);
        spark.style.setProperty('--burst-y', `${Math.sin(angle) * BURST_RADIUS_PX}px`);
        burst.append(spark);
    }
    icon.replaceWith(burst);
}

window.celebrateWishlist = celebrateWishlist;

export { celebrateWishlist };
