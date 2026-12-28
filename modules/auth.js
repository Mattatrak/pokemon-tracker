// Authentification - Pokémon Tracker
// Dépend de: supabaseClient (tracker.js), refreshCollection/loadWishlists/renderStatsCharts/renderHeroValueCard/
// loadFavorites/initDatePicker (autres modules + tracker.js). Charge en dernier : par le temps que ce
// script s'exécute, tous les autres modules sont déjà chargés (init() peut donc référencer leurs fonctions).

// Clé sessionStorage utilisée pour faire traverser la route demandée (#/xxx) à travers la redirection vers
// login.html quand la session n'est pas valide. Portée session (pas localStorage) : la redirection login->app
// se fait dans le même onglet, aucun besoin de persistance au-delà. Consommée (lue + supprimée) une seule
// fois par modules/auth-login.js après une authentification réussie. Dupliquée ici et dans auth-login.js
// plutôt qu'ajoutée à tracker.js pour ne pas toucher au hash router.
const REDIRECT_ROUTE_KEY = 'poketracker-redirect-route';

// Dupliquée dans modules/auth-login.js (même raison que REDIRECT_ROUTE_KEY ci-dessus). Liste blanche
// réelle : les 6 routes fixes de ROUTE_TO_TAB, plus la forme paramétrée #/user/<username> (Phase 3,
// modules/public-profile.js) bornée au même format que la contrainte SQL sur profiles.username
// (3-20 caractères alphanumériques/_/-) — jamais une confiance aveugle dans la valeur stockée.
function isValidRedirectRoute(route) {
    return Object.prototype.hasOwnProperty.call(ROUTE_TO_TAB, route) || /^\/user\/[A-Za-z0-9_-]{3,20}$/.test(route);
}

// Statut admin de l'utilisateur courant (table admin_users, jamais une colonne profiles - cf
// sql/migrations/2026-08-11_admin_missing_images.sql). Purement déclaratif côté client : sert
// uniquement à afficher/masquer l'entrée de nav et la route #/admin, la vraie barrière est
// is_admin() côté serveur, revérifiée par chaque RPC admin.
// window.x plutôt que let (ticket V2 Vite, type="module") : lu depuis DesktopNavbar.js/
// MobileBottomNavigation.js/admin.js aussi.
window.currentUserIsAdmin = false;

async function init() {
    // Profil, droits, favoris et collection sont indépendants : lus en parallèle (audit 2026-12, lot 6)
    const userData = Promise.all([loadUserProfile(), supabaseClient.rpc('is_admin'), loadFavorites()]);
    const [[, adminResult], collectionLoaded] = await Promise.all([userData, refreshCollection({ beforeRender: userData })]);
    currentUserIsAdmin = adminResult?.data === true;

    // Echec de chargement : surtout ne pas continuer avec une collection vide (tableau de bord a 0 €,
    // historique fausse). Ecran d'erreur avec rechargement, rien d'autre n'est initialise.
    if (!collectionLoaded) {
        if (!openWithoutNetwork()) showCollectionLoadError();
        return;
    }

    // Peint le hero dès que ses seules dépendances réelles (favoris + collection) sont prêtes, sans
    // attendre loadWishlists/renderStatsCharts/etc. plus bas (inutiles pour le hero) : évite de garder
    // le placeholder "carte" affiché plus longtemps que nécessaire.
    if (document.getElementById('dashboard-hero')) renderDashboardHero();

    await loadWishlists();
    await renderDashboard();
    appReady = true; // autorise markDashboardDirty() à re-rendre immédiatement à partir de maintenant
    // renderStatsCharts()/renderHeroValueCard() vivaient ici avant, appelees sans condition a CHAQUE
    // connexion quel que soit l'onglet de depart - deplacees dans activateTabContent('tab-stats')
    // (tracker.js, perf - audit bundle 2026-09-01) : renderTab() juste en dessous les declenche
    // desormais seulement si l'onglet de depart est reellement Statistiques, au lieu de calculer 4
    // graphiques Chart.js dans un onglet invisible a chaque login.
    renderTab(getTabIdFromHash()); // ré-applique l'onglet du hash une fois les données chargées (wishlists/stats/progression dépendent de allCollectionCards)
    // rebuild:true : premier moment où currentUserProfile/currentUserIsAdmin sont connus avec certitude
    // (loadUserProfile a été attendu au tout début de init()) - la navbar globale (NAV1) construite plus
    // tôt (tracker.js#initDesktopNavigation, avant que le profil charge) affichait encore l'icône par
    // défaut/pas d'entrée Administration jusqu'ici.
    updateDesktopNavigation(getTabIdFromHash(), { rebuild: true });
    // initDatePicker('#card-date-added') vivait ici avant (meme raison que renderStatsCharts/
    // renderHeroValueCard ci-dessus) - deplace dans activateTabContent('tab-add') (tracker.js).
    // getTabIdFromHash() (pas 'tab-dashboard' en dur) : si l'utilisateur a change d'onglet pendant que
    // ces await plus haut chargeaient encore (ex. tap sur Collection juste apres une installation
    // fraiche, chargement reseau plus long), renderTab() (ligne 46) a deja mis a jour la nav avec le
    // bon onglet - la forcer sur 'tab-dashboard' ici l'ecrasait et desynchronisait la barre (highlight
    // Accueil) du contenu reellement affiche (Collection).
    updateMobileBottomNav(getTabIdFromHash());
    // Au lancement de la web app installée, les zones d'appui pouvaient être décalées par rapport à la barre
    // du bas (un appui ouvrait la carte dessous), jusqu'au premier changement d'onglet. Un aller-retour d'un
    // pixel force le navigateur à les recalculer.
    requestAnimationFrame(() => {
        window.scrollBy(0, 1);
        requestAnimationFrame(() => window.scrollBy(0, -1));
    });
    // typeof-guardé comme currentUserIsAdmin plus haut : si modules/changelog.js n'a pas pu charger
    // (ex. cache SW désaligné hors ligne), init() continue quand même sans planter.
    if (typeof maybeShowChangelogPopup === 'function') {
        maybeShowChangelogPopup(); // après appReady, jamais pendant le login ni en concurrence avec une autre modale auto
    }

    // Pour la prochaine connexion sur cet appareil (modules/known-device.js)
    supabaseClient.auth.getSession().then(({ data }) => rememberDevice({
        email: data?.session?.user?.email, pseudo: currentUserProfile?.pseudo, cards: allCollectionCards
    }));

    startDrawReminder(); // sans effet hors de l'appli iPhone
    hostMissingImages(); // en arrière-plan, sans effet quand toutes les images sont déjà copiées

    // Rafraîchit les prix du marché automatiquement si ça n'a pas été fait depuis plus de 24h
    const lastRefresh = localStorage.getItem('lastPriceRefresh');
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    if (!lastRefresh || new Date(lastRefresh).getTime() <= dayAgo) {
        refreshAllMarketPrices();
    }
}

// Collection injoignable, mais une liste « À trouver » est gardée sur l'appareil : elle seule reste utilisable.
// Renvoie false si rien n'est gardé. Le retour du réseau recharge la page, les cartes cochées sont conservées.
function openWithoutNetwork() {
    if (!hasFinderData()) return false;
    if (!window.finderOffline) {
        window.finderOffline = true;
        window.addEventListener('online', () => window.location.reload());
    }
    if (getTabIdFromHash() === 'tab-finder') renderTab('tab-finder');
    else showCollectionLoadError();
    return true;
}

function showCollectionLoadError() {
    if (document.getElementById('collection-load-error')) return;
    const overlay = document.createElement('div');
    overlay.id = 'collection-load-error';
    overlay.className = 'modal-overlay active';
    overlay.setAttribute('role', 'alertdialog');
    overlay.innerHTML = `
        <div class="modal-card load-error-card">
            <div class="modal-scroll">
                <div class="modal-title">Impossible de charger ta collection</div>
                <p class="load-error-text">Tes cartes sont toujours là : c'est la connexion au serveur qui a échoué.</p>
                <button type="button" class="modal-save-btn full-width" id="collection-load-retry">Réessayer</button>
                ${hasFinderData() ? '<button type="button" class="modal-cancel-btn full-width" id="collection-load-finder">Ouvrir ma liste À trouver</button>' : ''}
                <button type="button" class="modal-cancel-btn full-width" id="collection-load-logout">Se déconnecter</button>
            </div>
        </div>
    `;
    document.body.appendChild(overlay);
    document.getElementById('collection-load-retry').addEventListener('click', () => window.location.reload());
    document.getElementById('collection-load-logout').addEventListener('click', handleLogout);
    document.getElementById('collection-load-finder')?.addEventListener('click', () => {
        window.location.hash = '#/a-trouver';
    });
}

async function handleLogout() {
    // Gardés sur l'appareil, mais propres au compte
    clearFinder();
    clearGoals();
    await clearDrawReminder();
    await supabaseClient.auth.signOut();
    window.location.href = 'login.html';
}

let appInitialized = false;

// Session expirée que le réseau n'a pas permis de renouveler : elle est encore stockée, contrairement à une vraie
// déconnexion.
function hasStoredSession() {
    const key = supabaseClient.auth.storageKey;
    return Boolean(key && (localStorage.getItem(key) || sessionStorage.getItem(key)));
}

supabaseClient.auth.onAuthStateChange((event, session) => {
    if (window.finderOffline) return;
    if (session) {
        if (!appInitialized) {
            appInitialized = true;
            init();
        }
    } else {
        if (event === 'INITIAL_SESSION' && hasStoredSession() && openWithoutNetwork()) return;
        // Mémorise la route demandée (#/xxx) avant de partir sur login.html, pour pouvoir y revenir après
        // connexion (voir getPostLoginRedirectHash dans modules/auth-login.js). Validée contre ROUTE_TO_TAB
        // (liste blanche de routes internes, définie dans tracker.js) : jamais de valeur non reconnue stockée.
        const requestedRoute = window.location.hash.replace('#', '');
        if (isValidRedirectRoute(requestedRoute)) {
            sessionStorage.setItem(REDIRECT_ROUTE_KEY, requestedRoute);
        }
        window.location.replace('login.html');
    }
});

// Appareil hors réseau dès l'ouverture : inutile d'attendre l'échec de la connexion
if (navigator.onLine === false) openWithoutNetwork();

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.REDIRECT_ROUTE_KEY = REDIRECT_ROUTE_KEY;
window.isValidRedirectRoute = isValidRedirectRoute;
window.init = init;
window.handleLogout = handleLogout;
window.showCollectionLoadError = showCollectionLoadError;

// Pour les tests (Vitest)
export { isValidRedirectRoute };
