// MobileBottomNavigation - Pokémon Tracker
// Navigation mobile (<=768px) : barre fixe en bas d'écran, pensée pour un usage au pouce.
// Totalement indépendante de DesktopNavbar.js (pas de media queries dans un composant partagé) :
// les deux sont rendus en parallèle, CSS (navigation.css) décide lequel est visible selon le breakpoint.
// Rendue une fois dans #mobile-bottom-nav-container (index.html) et mise à jour à chaque changement d'onglet.
// Dépend de : TAB_ROUTES (tracker.js), showMessage (modules/utils.js)
//
// Structure (5 emplacements fixes, jamais 6) : Accueil, Collection, Chercher (FAB central), Souhaits, Plus.
// « Plus » ouvre une fenêtre depuis le bas (#mobile-more-overlay, index.html) : les pages qui n'ont pas leur place
// dans la barre en tuiles, le compte dessous. Fond, glissement et verrou du défilement : communs à toutes les fenêtres.

const MOBILE_NAV_PAGES_LEFT = [
    { id: 'tab-dashboard', label: 'Accueil', icon: 'ti-layout-dashboard' },
    { id: 'tab-collection', label: 'Collection', icon: 'ti-layout-grid' }
];
const MOBILE_NAV_PAGES_RIGHT = [
    { id: 'tab-wishlist', label: 'Souhaits', icon: 'ti-star' }
];

// Onglets qui, une fois actifs, allument "Plus" au lieu d'un item dédié (ils n'ont plus leur propre
// entrée dans la barre : Progression a été remplacée par Plus, Statistiques n'a jamais eu d'entrée).
const MOBILE_MORE_TILES = [
    { id: 'tab-progression', label: 'Progression', icon: 'ti-trophy' },
    { id: 'tab-stats', label: 'Statistiques', icon: 'ti-chart-bar' },
    { id: 'tab-collectors', label: 'Collectionneurs', icon: 'ti-users' }
];
const MOBILE_NAV_MORE_ACTIVE_TABS = ['tab-progression', 'tab-goals', 'tab-stats', 'tab-collectors', 'tab-user-profile', 'tab-admin', 'tab-changelog'];

// nav-active-dot (VT2, cf roadmap technique animations premium) : vrai nœud DOM plutôt qu'un ::after
// CSS, uniquement dans l'item actif - nécessaire pour lui assigner dynamiquement view-transition-name
// (tracker.js#runNavIndicatorTransition) et le faire glisser vers le nouvel onglet au lieu de
// disparaître/réapparaître. Toujours en dernier enfant, comme l'était le ::after qu'il remplace.
function renderMobileNavItem(p, activeTabId) {
    const isActive = p.id === activeTabId;
    return `
        <a href="#${TAB_ROUTES[p.id]}" class="mobile-bottom-nav-item ${isActive ? 'active' : ''}">
            <span class="mobile-bottom-nav-icon"><i class="ti ${p.icon}" aria-hidden="true"></i></span>
            <span>${p.label}</span>
            ${isActive ? '<span class="nav-active-dot" aria-hidden="true"></span>' : ''}
        </a>
    `;
}

function renderMobileMoreTrigger(activeTabId) {
    const isActive = MOBILE_NAV_MORE_ACTIVE_TABS.includes(activeTabId);
    return `
        <button type="button" id="mobile-nav-more-btn" class="mobile-bottom-nav-item ${isActive ? 'active' : ''}"
            onclick="openMobileMorePanel()" aria-haspopup="dialog">
            <span class="mobile-bottom-nav-icon"><i class="ti ti-dots" aria-hidden="true"></i></span>
            <span>Plus</span>
            ${isActive ? '<span class="nav-active-dot" aria-hidden="true"></span>' : ''}
        </button>
    `;
}

// Chaque bouton ferme la fenêtre puis appelle la fonction existante.
function renderMobileMorePanel(activeTabId) {
    const current = activeTabId === 'tab-goals' ? 'tab-progression' : activeTabId; // un objectif s'ouvre depuis Progression
    const tile = ({ id, label, icon }) => `<button type="button" class="more-tile" onclick="closeMobileMorePanel(); navigateToTab('${id}');"${id === current ? ' aria-current="page"' : ''}><i class="ti ${icon}" aria-hidden="true"></i>${label}</button>`;
    const row = (action, icon, label, extra = '') => `<button type="button" class="more-row ${extra}" onclick="closeMobileMorePanel(); ${action};"><i class="ti ${icon}" aria-hidden="true"></i>${label}</button>`;
    return `
        <div class="more-tiles">${MOBILE_MORE_TILES.map(tile).join('')}</div>
        ${row('openProfileModal()', 'ti-user-circle', 'Mon profil')}
        ${row("navigateToTab('tab-changelog')", 'ti-sparkles', 'Nouveautés')}
        ${row('triggerPwaInstall()', 'ti-download', "Installer l'app", 'pwa-install-item')}
        ${typeof currentUserIsAdmin !== 'undefined' && currentUserIsAdmin ? row("navigateToTab('tab-admin')", 'ti-shield-lock', 'Administration') : ''}
        ${row('handleLogout()', 'ti-logout', 'Se déconnecter', 'is-danger')}`;
}

function generateMobileBottomNav(activeTabId) {
    const left = MOBILE_NAV_PAGES_LEFT.map(p => renderMobileNavItem(p, activeTabId)).join('');
    const right = MOBILE_NAV_PAGES_RIGHT.map(p => renderMobileNavItem(p, activeTabId)).join('');

    return `
        ${left}
        <a href="#${TAB_ROUTES['tab-add']}" class="mobile-bottom-nav-fab" title="Chercher" aria-label="Chercher une carte">
            <i class="ti ti-search" aria-hidden="true"></i>
        </a>
        ${right}
        ${renderMobileMoreTrigger(activeTabId)}
    `;
}

let mobileNavTabId = null;

function updateMobileBottomNav(tabId) {
    const navContainer = document.getElementById('mobile-bottom-nav-container');
    if (tabId === 'tab-draw') tabId = 'tab-dashboard'; // le tirage du soir s'ouvre depuis l'Accueil
    mobileNavTabId = tabId;
    if (navContainer) {
        navContainer.innerHTML = generateMobileBottomNav(tabId);
    }
}

// Contenu refait à chaque ouverture : page active, droits d'administration
function openMobileMorePanel() {
    document.getElementById('mobile-more-panel').innerHTML = renderMobileMorePanel(mobileNavTabId);
    document.getElementById('mobile-more-overlay').classList.add('active');
}

function closeMobileMorePanel() {
    document.getElementById('mobile-more-overlay')?.classList.remove('active');
}

// Clavier ouvert : l'iPhone remonte la barre juste au-dessus, là où la place manque le plus. Elle s'efface le temps
// de la saisie (body.is-typing, navigation.css).
const KEYBOARD_INPUT_TYPES = new Set(['text', 'search', 'number', 'email', 'password', 'tel', 'url']);

function opensKeyboard(el) {
    if (el.readOnly || el.disabled) return false;
    return el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && KEYBOARD_INPUT_TYPES.has(el.type));
}

const setTyping = typing => document.body.classList.toggle('is-typing', typing);
document.addEventListener('focusin', event => setTyping(opensKeyboard(event.target)));
document.addEventListener('focusout', () => setTyping(false));

// Android peut fermer le clavier sans quitter le champ : la page reprend alors sa hauteur
let visibleHeight = window.visualViewport?.height || 0;
window.visualViewport?.addEventListener('resize', () => {
    const { height } = window.visualViewport;
    if (height > visibleHeight + 100) setTyping(false);
    visibleHeight = height;
});

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.MOBILE_NAV_PAGES_LEFT = MOBILE_NAV_PAGES_LEFT;
window.MOBILE_NAV_PAGES_RIGHT = MOBILE_NAV_PAGES_RIGHT;
window.MOBILE_NAV_MORE_ACTIVE_TABS = MOBILE_NAV_MORE_ACTIVE_TABS;
window.renderMobileNavItem = renderMobileNavItem;
window.generateMobileBottomNav = generateMobileBottomNav;
window.updateMobileBottomNav = updateMobileBottomNav;
window.openMobileMorePanel = openMobileMorePanel;
window.closeMobileMorePanel = closeMobileMorePanel;
