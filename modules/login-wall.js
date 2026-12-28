// Mur de cartes de la page de connexion - Pokémon Tracker
// Des colonnes de cartes défilent lentement derrière le formulaire (css : styles-login.css). Décoratif : masqué aux
// lecteurs d'écran, immobile si l'appareil demande moins d'animations.

// Sans appareil reconnu : illustrations du set 151
const DEFAULT_WALL_CARDS = [166, 167, 168, 169, 170, 171, 172, 173, 174, 175, 176, 177, 178, 179, 180, 181, 182, 205]
    .map(number => `https://assets.tcgdex.net/fr/sv/sv03.5/${number}/low.webp`);
const MIN_WALL_CARDS = 10; // en dessous, les mêmes cartes se verraient côte à côte : on complète

let wallImages = DEFAULT_WALL_CARDS;
let wallLayout = '';

// Assez de colonnes et de rangées pour couvrir l'écran une fois le mur incliné de 11° (sinus : 0,19)
function getWallLayout(width, height) {
    const gap = 14; // --wall-gap
    const card = width > 768 ? Math.max(190, Math.round(width / 7)) : 128;
    const cardHeight = card * 7 / 5 + gap;
    const rows = Math.ceil((height + width * 0.2) / cardHeight) + 1;
    return {
        card,
        columns: Math.ceil((width + height * 0.2) / (card + gap)) + 1,
        rows,
        height: Math.round(rows * cardHeight)
    };
}

function renderLoginWall(images) {
    const wall = document.getElementById('login-wall');
    if (!wall) return;
    if (images) {
        wallImages = images.length >= MIN_WALL_CARDS ? images : [...images, ...DEFAULT_WALL_CARDS];
        wallLayout = '';
    }
    const layout = getWallLayout(window.innerWidth, window.innerHeight);
    const { card, columns, rows, height } = layout;
    // Sur téléphone, la barre d'adresse et le clavier changent la hauteur sans changer le nombre de rangées
    if (wallLayout === JSON.stringify(layout)) return;
    wallLayout = JSON.stringify(layout);
    wall.style.setProperty('--wall-card', `${card}px`);
    wall.style.height = `${height}px`;

    wall.replaceChildren(...Array.from({ length: columns }, (_, column) => {
        const el = document.createElement('div');
        el.className = 'login-wall-column';
        // Chaque rangée est posée deux fois : l'animation reprend au milieu sans raccord visible
        for (let i = 0; i < rows * 2; i++) {
            const img = document.createElement('img');
            img.alt = '';
            img.decoding = 'async';
            img.addEventListener('error', () => { img.removeAttribute('src'); }, { once: true });
            img.src = wallImages[(column * rows + (i % rows)) % wallImages.length];
            el.append(img);
        }
        return el;
    }));
}

window.addEventListener('resize', () => renderLoginWall());

window.renderLoginWall = renderLoginWall;

// Pour les tests (Vitest)
export { renderLoginWall, getWallLayout };
