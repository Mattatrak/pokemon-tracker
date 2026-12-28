// Appareil reconnu - Pokémon Tracker
// Avec « Me reconnaître sur cet appareil », la page de connexion accueille par le pseudo, ne redemande que le mot
// de passe et fait défiler des cartes de la collection. Gardé dans ce navigateur seulement, jamais envoyé.
// Écrit par l'application une fois la collection chargée (modules/auth.js), lu par la page de connexion.
// Dépend de : REMEMBER_ME_KEY (tracker.js)

const KNOWN_DEVICE_KEY = 'poketracker-known-device';
const KNOWN_DEVICE_CARDS = 15;
const COMMON_RARITIES = ['commune', 'peu commune'];

// Une adresse lue dans le stockage n'est affichée que si elle vient d'un des deux hôtes d'images de l'application
function isCardImageUrl(url) {
    return typeof url === 'string'
        && /^https:\/\/(assets\.tcgdex\.net|mmdcpkwygqsdaqnkimwb\.supabase\.co)\/[^\s"'<>]+$/.test(url);
}

// Les plus rares d'abord ; les communes ne servent qu'à compléter une petite collection
function pickWallCards(cards) {
    const isCommon = card => COMMON_RARITIES.includes(normalizeForMatch(card.rarity));
    const shuffled = cards.map(card => ({ card, order: Math.random() + (isCommon(card) ? 1 : 0) }))
        .sort((a, b) => a.order - b.order);
    return [...new Set(shuffled.map(({ card }) => card.image).filter(isCardImageUrl))].slice(0, KNOWN_DEVICE_CARDS);
}

function rememberDevice({ email, pseudo, cards }) {
    try {
        if (!email || localStorage.getItem(REMEMBER_ME_KEY) === 'false') return forgetDevice();
        localStorage.setItem(KNOWN_DEVICE_KEY, JSON.stringify({ email, pseudo: pseudo || '', images: pickWallCards(cards) }));
    } catch { /* stockage indisponible : la page de connexion reste la même pour tous */ }
}

function forgetDevice() {
    try { localStorage.removeItem(KNOWN_DEVICE_KEY); } catch { /* rien à oublier */ }
}

function getKnownDevice() {
    try {
        const { email, pseudo, images } = JSON.parse(localStorage.getItem(KNOWN_DEVICE_KEY)) || {};
        if (typeof email !== 'string' || !email.includes('@')) return null;
        return {
            email,
            pseudo: typeof pseudo === 'string' ? pseudo : '',
            images: Array.isArray(images) ? images.filter(isCardImageUrl) : []
        };
    } catch {
        return null;
    }
}

// cl•••••@exemple.fr : assez pour se reconnaître, sans montrer l'adresse à qui passe devant l'écran
function maskEmail(email) {
    const at = email.lastIndexOf('@');
    return `${email.slice(0, Math.min(2, Math.max(1, at - 1)))}•••••${email.slice(at)}`;
}

window.rememberDevice = rememberDevice;
window.forgetDevice = forgetDevice;
window.getKnownDevice = getKnownDevice;
window.maskEmail = maskEmail;

// Pour les tests (Vitest)
export { rememberDevice, forgetDevice, getKnownDevice, maskEmail, pickWallCards };
