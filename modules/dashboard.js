// Onglet Dashboard - Pokémon Tracker
// Dépend de: allCollectionCards/supabaseClient/allWishlistItems/allTcgdexSeries/dashboardNeedsRefresh/wishlistPriceSignalMap (tracker.js/wishlist.js/progression.js),
// escapeHtml/getSetIdFromTcgdexId/isHighRarityCard (utils.js), showCardDetail (card-detail.js), openSetProgression/fetchSetCardsDetailed/computeSetCompletionBudget/computeProgressionKpiData (progression.js),
// activateTabContent (tracker.js), Chart
async function renderDashboard() {
    if (!document.getElementById('dashboard-header')) return; // onglet pas encore présent dans le DOM

    if (!dashboardNeedsRefresh) return;

    dashboardBuildSkeleton();

    renderSectionSafe('dashboard-header', renderDashboardHeader);

    renderSectionSafe('dashboard-hero', renderDashboardHero);
    renderSectionSafe('dashboard-kpis', renderDashboardKpis);
    renderSectionSafe('dashboard-movers-body', renderDashboardTopMovers);

    // Chaque section reordonnable/masquable rend seulement si dashboardBuildSkeleton lui a construit
    // un conteneur (cf. filtre "hidden" ci-dessus) - sinon document.getElementById(bodyId) est null.
    Object.entries(DASHBOARD_WIDGET_RENDERERS).forEach(([key, renderFn]) => {
        if (document.getElementById(DASHBOARD_WIDGET_DEFS[key].bodyId)) {
            renderSectionSafe(DASHBOARD_WIDGET_DEFS[key].bodyId, renderFn);
        }
    });

    dashboardNeedsRefresh = false;
}

// Extrait de renderDashboard() (retour utilisateur 2026-09, "la page se rafraîchit à chaque
// déplacement/redimensionnement") : partagé avec dashboardRerenderWidgetBody plus bas, qui rend un
// seul widget après un redimensionnement au lieu de tout reconstruire via markDashboardDirty().
const DASHBOARD_WIDGET_RENDERERS = {
    activity: renderDashboardActivity,
    objective: renderDashboardObjective,
    badges: renderDashboardBadges,
    dailyCard: renderDashboardDailyCard,
    acquisitions: renderDashboardAcquisitions,
    todo: renderDashboardTodo,
    wishlist: renderDashboardWishlist,
    collectors: renderDashboardCollectorsSearch
};

// Re-rend le contenu d'UN SEUL widget après un redimensionnement (cf dashboardHandleResizePointerUp)
// - son contenu adaptatif (dashboardTrimListToFit) doit refléter la nouvelle hauteur, mais les autres
// widgets n'ont pas changé et ne doivent pas être détruits/recréés (perte de l'état d'un graphique,
// d'une recherche en cours, nouvel appel réseau superflu...). "movers" (Top hausses) hors de
// DASHBOARD_WIDGET_RENDERERS (pas dans DASHBOARD_WIDGET_DEFS, cf dashboardBuildSkeleton) - traité à
// part avec son propre renderer.
function dashboardRerenderWidgetBody(key) {
    if (key === 'movers') {
        renderSectionSafe('dashboard-movers-body', renderDashboardTopMovers);
        return;
    }
    const renderFn = DASHBOARD_WIDGET_RENDERERS[key];
    const def = DASHBOARD_WIDGET_DEFS[key];
    if (renderFn && def && document.getElementById(def.bodyId)) {
        renderSectionSafe(def.bodyId, renderFn);
    }
}

// Sections reordonnables (passe "personnalisation" 2026-09) : "Top hausses" en est volontairement
// exclue (widget pleine largeur, affiche seulement si des mouvements de prix existent, cf.
// renderDashboardTopMovers) - jamais pertinent de le repositionner au milieu des autres.
// size 'large' (retour utilisateur 2026-09) : occupe 2 lignes de la grille au lieu d'une - reserve
// aux 2 sections dont le contenu est structurellement le plus long (jusqu'a 6 lignes/cartes), pour
// que .dashboard-main-grid { grid-auto-flow: dense } puisse faire remonter 2 sections "small"
// suivantes a cote plutot que laisser un vide sous des sections courtes (cf. .dashboard-widget-size-
// large dans styles.css). Pas configurable par l'utilisateur : une propriete du type de section, pas
// de son contenu du moment.
const DASHBOARD_WIDGET_DEFS = {
    activity: { title: 'Activité récente', extraClass: 'dashboard-widget-activity', bodyId: 'dashboard-activity-body', link: { label: 'Voir tout', tab: 'tab-collection' }, size: 'large' },
    objective: { title: 'Objectif actuel', extraClass: 'dashboard-widget-objective', bodyId: 'dashboard-objective-body' },
    badges: { title: 'Succès', extraClass: '', bodyId: 'dashboard-badges-body' },
    dailyCard: { title: 'Carte du jour', extraClass: '', bodyId: 'dashboard-daily-card-body' },
    wishlist: { title: 'Souhaits à surveiller', extraClass: 'dashboard-widget-tall', bodyId: 'dashboard-wishlist-body', link: { label: 'Voir tout', tab: 'tab-wishlist' }, size: 'large' },
    acquisitions: { title: 'Dernières acquisitions', extraClass: '', bodyId: 'dashboard-acquisitions-body', link: { label: 'Voir tout', tab: 'tab-collection' } },
    todo: { title: "À faire aujourd'hui", extraClass: '', bodyId: 'dashboard-todo-body' },
    collectors: { title: 'Trouver un collectionneur', extraClass: '', bodyId: 'dashboard-collectors-body', link: { label: 'Voir tout', tab: 'tab-collectors' } }
};
// 'badges' ajouté après 'objective' (retour utilisateur 2026-09, audit design - maquette "Badges de
// Collectionneur" validée) : getDashboardWidgetOrder() (plus bas) détecte déjà tout ordre stocké dont
// les clés ne correspondent plus exactement à ce tableau (longueur ou contenu différent) et retombe
// sur cet ordre par défaut - un utilisateur avec un ordre personnalisé existant (6 clés) verra donc
// simplement 'badges' réapparaître à sa position par défaut plutôt qu'une erreur, sans code
// supplémentaire à écrire ici (déjà prévu pour ce cas de figure).
const DASHBOARD_DEFAULT_WIDGET_ORDER = ['activity', 'objective', 'badges', 'dailyCard', 'wishlist', 'acquisitions', 'todo', 'collectors'];
const DASHBOARD_WIDGET_ORDER_KEY = 'dashboardWidgetOrder';

// Ordre choisi par l'utilisateur (localStorage, jamais synchronise entre appareils - meme
// convention que les autres preferences du Dashboard/Progression dans cette app). Repli sur l'ordre
// par defaut si la valeur stockee est absente/corrompue/desynchronisee d'une future section
// ajoutee ou retiree (comparaison stricte des clefs, pas juste de la longueur).
function getDashboardWidgetOrder() {
    try {
        const stored = JSON.parse(localStorage.getItem(DASHBOARD_WIDGET_ORDER_KEY) || 'null');
        if (Array.isArray(stored) && stored.length === DASHBOARD_DEFAULT_WIDGET_ORDER.length
            && DASHBOARD_DEFAULT_WIDGET_ORDER.every(key => stored.includes(key))) {
            return stored;
        }
    } catch (e) { /* stockage corrompu, repli sur l'ordre par defaut */ }
    return [...DASHBOARD_DEFAULT_WIDGET_ORDER];
}

function saveDashboardWidgetOrder(order) {
    localStorage.setItem(DASHBOARD_WIDGET_ORDER_KEY, JSON.stringify(order));
}

const DASHBOARD_HIDDEN_WIDGETS_KEY = 'dashboardHiddenWidgets';

// Sections masquees par l'utilisateur (localStorage, meme convention que l'ordre ci-dessus). Ignore
// toute clef qui ne correspond plus a une section existante (widget retire depuis).
function getDashboardHiddenWidgets() {
    try {
        const stored = JSON.parse(localStorage.getItem(DASHBOARD_HIDDEN_WIDGETS_KEY) || '[]');
        if (Array.isArray(stored)) return stored.filter(key => DASHBOARD_WIDGET_DEFS[key]);
    } catch (e) { /* stockage corrompu, repli sur aucune section masquee */ }
    return [];
}

function saveDashboardHiddenWidgets(hidden) {
    localStorage.setItem(DASHBOARD_HIDDEN_WIDGETS_KEY, JSON.stringify(hidden));
}

function toggleDashboardWidgetVisibility(key) {
    const hidden = getDashboardHiddenWidgets();
    const i = hidden.indexOf(key);
    if (i === -1) hidden.push(key); else hidden.splice(i, 1);
    saveDashboardHiddenWidgets(hidden);
    renderDashboardCustomizeList();
    markDashboardDirty();
}

// ===== TAILLE DES WIDGETS - V2 "widgets Android" (retour utilisateur 2026-09 : le premier essai à 3
// tailles cyclables ne permettait pas de vraiment composer une mise en page - "grille de cases 1x1...
// un peu comme les widgets sur Android"). Chaque widget occupe un rectangle {cols, rows} en cases
// entières d'une grille à 6 colonnes (cf .dashboard-main-grid, styles.css), étiré/rétréci en glissant
// depuis son coin (cf dashboardHandleResizePointerDown plus bas) plutôt que par un bouton qui cycle.
const DASHBOARD_WIDGET_SPANS_KEY = 'dashboardWidgetSpans';
const DASHBOARD_GRID_COLUMNS = 6;
const DASHBOARD_MIN_SPAN = 1;
const DASHBOARD_MAX_ROWS = 8; // limite haute raisonnable, évite un widget étiré à l'infini par erreur

// Tailles par défaut (remplace l'ancien champ DASHBOARD_WIDGET_DEFS[key].size 'large'/undefined) - choisies
// pour retrouver approximativement la même disposition qu'avant cette refonte (3 cartes ~carrées par
// rangée, Activité récente/Wishlist deux fois plus hautes que leurs voisines).
// Vérifiées en direct (scrollHeight du contenu réel vs hauteur disponible à chaque taille, pas
// devinées) : plusieurs widgets étaient rognés à leurs anciennes valeurs par défaut (2-4 lignes selon
// les cas) - Activité récente en particulier a besoin de 6 lignes pour ses ~6-8 entrées sans coupe.
const DASHBOARD_DEFAULT_SPANS = {
    activity: { cols: 2, rows: 6 },
    objective: { cols: 2, rows: 3 },
    badges: { cols: 2, rows: 3 },
    dailyCard: { cols: 2, rows: 2 },
    wishlist: { cols: 2, rows: 4 },
    acquisitions: { cols: 2, rows: 4 },
    todo: { cols: 2, rows: 2 },
    collectors: { cols: 2, rows: 4 },
    // "movers" (Top hausses) : pas dans DASHBOARD_WIDGET_DEFS (jamais réordonnable/masquable, cf
    // dashboardBuildSkeleton), mais redimensionnable comme les autres depuis le retour utilisateur
    // "n'a pas la poignée pour le rétrécir" - même mécanisme de span, juste une clé de plus ici.
    movers: { cols: 6, rows: 2 }
};

// { [key]: {cols, rows} } - seuls les widgets explicitement redimensionnés par l'utilisateur ont une
// entrée ; les autres retombent sur DASHBOARD_DEFAULT_SPANS, cf getDashboardEffectiveSpan. Toute entrée
// dont cols/rows ne sont pas des entiers positifs est ignorée plutôt que de produire un
// "grid-column: span NaN" invalide.
function getDashboardWidgetSpans() {
    try {
        const stored = JSON.parse(localStorage.getItem(DASHBOARD_WIDGET_SPANS_KEY) || '{}');
        if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
            return Object.fromEntries(Object.entries(stored).filter(([, v]) =>
                v && Number.isInteger(v.cols) && v.cols >= 1 && Number.isInteger(v.rows) && v.rows >= 1
            ));
        }
    } catch (e) { /* stockage corrompu, repli sur un objet vide (chaque widget retombe sur sa taille par défaut) */ }
    return {};
}

function saveDashboardWidgetSpans(spans) {
    localStorage.setItem(DASHBOARD_WIDGET_SPANS_KEY, JSON.stringify(spans));
}

function getDashboardEffectiveSpan(key) {
    const spans = getDashboardWidgetSpans();
    return spans[key] || DASHBOARD_DEFAULT_SPANS[key] || { cols: 2, rows: 2 };
}

// ===== OBJECTIF ÉPINGLÉ (audit webdesign 2026-09, "Objectifs de complétion personnalisés") =====
// localStorage, même convention que les préférences Dashboard ci-dessus (pas de sync entre appareils,
// pas de migration SQL nécessaire) - épingle un set précis (choisi depuis Progression, cf
// pinDashboardObjective) avec une échéance optionnelle, prioritaire sur le choix automatique de
// dashboardFindBestObjective tant que ce set n'est pas complété à 100%.
const DASHBOARD_PINNED_OBJECTIVE_KEY = 'dashboardPinnedObjective';

function getDashboardPinnedObjective() {
    try {
        const stored = JSON.parse(localStorage.getItem(DASHBOARD_PINNED_OBJECTIVE_KEY) || 'null');
        if (stored && typeof stored.setId === 'string' && (stored.deadline === null || typeof stored.deadline === 'string')) {
            return stored;
        }
    } catch (e) { /* stockage corrompu, repli sur aucun objectif épinglé */ }
    return null;
}

function saveDashboardPinnedObjective(setId, deadline) {
    localStorage.setItem(DASHBOARD_PINNED_OBJECTIVE_KEY, JSON.stringify({ setId, deadline: deadline || null }));
}

function clearDashboardPinnedObjective() {
    localStorage.removeItem(DASHBOARD_PINNED_OBJECTIVE_KEY);
}

// Progression d'un set précis par setId (contrairement à dashboardFindBestObjective, ne filtre pas sur
// owned > 0 : un objectif épinglé peut être un set pas encore entamé). Retourne null si le set n'existe
// plus dans le catalogue TCGdex chargé (allTcgdexSeries pas encore prêt, ou id invalide).
function dashboardComputeSetProgress(setId) {
    if (typeof allTcgdexSeries === 'undefined') return null;

    let targetSet = null;
    allTcgdexSeries.forEach(series => {
        (series.sets || []).forEach(set => { if (set.id === setId) targetSet = set; });
    });
    if (!targetSet) return null;

    const total = targetSet.cardCount?.total || targetSet.cardCount?.official || 0; // secrètes comprises
    if (total === 0) return null;

    const ownedIds = new Set();
    allCollectionCards.forEach(card => {
        if (card.tcgdex_id && getSetIdFromTcgdexId(card.tcgdex_id) === setId) ownedIds.add(card.tcgdex_id);
    });

    const logoUrl = targetSet.logo ? `${targetSet.logo}.webp` : '';
    return { setId, setName: targetSet.name, logo: targetSet.logo, logoUrl, owned: ownedIds.size, total, pct: ownedIds.size / total };
}

// Lit le span RÉEL actuellement appliqué à un widget (style inline posé par dashboardBuildSkeleton) -
// jamais recalculé depuis getDashboardEffectiveSpan pendant un glisser en cours, qui doit partir de ce
// que l'utilisateur voit à l'écran à cet instant, pas d'une valeur potentiellement obsolète.
function dashboardReadCurrentSpan(widget) {
    const colMatch = /span (\d+)/.exec(widget.style.gridColumn || getComputedStyle(widget).gridColumn);
    const rowMatch = /span (\d+)/.exec(widget.style.gridRow || getComputedStyle(widget).gridRow);
    return {
        cols: colMatch ? parseInt(colMatch[1], 10) : 1,
        rows: rowMatch ? parseInt(rowMatch[1], 10) : 1
    };
}

let dashboardResizeState = null;

function dashboardHandleResizePointerDown(e, grip) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const widget = grip.closest('.dashboard-widget[data-widget-key]');
    const grid = document.getElementById('dashboard-main-grid');
    if (!widget || !grid) return;
    e.preventDefault(); // évite la sélection de texte pendant le glisser

    // Taille réelle d'UNE case (largeur de colonne + gap), lue en direct sur la grille plutôt que
    // recalculée à la main - reste juste si le nombre de colonnes ou le gap changent un jour.
    const gridStyles = getComputedStyle(grid);
    const gap = parseFloat(gridStyles.columnGap) || 0;
    const rowGap = parseFloat(gridStyles.rowGap) || 0;
    const gridWidth = grid.getBoundingClientRect().width;
    const cellWidth = (gridWidth - gap * (DASHBOARD_GRID_COLUMNS - 1)) / DASHBOARD_GRID_COLUMNS;
    const rowUnit = parseFloat(gridStyles.gridAutoRows) || 90;

    const startSpan = dashboardReadCurrentSpan(widget);

    dashboardResizeState = {
        key: widget.dataset.widgetKey,
        widget,
        startX: e.clientX,
        startY: e.clientY,
        startCols: startSpan.cols,
        startRows: startSpan.rows,
        currentCols: startSpan.cols,
        currentRows: startSpan.rows,
        cellWidth,
        colGap: gap,
        rowUnit,
        rowGap
    };

    try { grip.setPointerCapture(e.pointerId); } catch (err) { /* pointeur déjà relâché, sans conséquence */ }
    widget.classList.add('dashboard-widget-resizing');

    window.addEventListener('pointermove', dashboardHandleResizePointerMove);
    window.addEventListener('pointerup', dashboardHandleResizePointerUp);
    window.addEventListener('pointercancel', dashboardHandleResizePointerUp);
}

function dashboardHandleResizePointerMove(e) {
    if (!dashboardResizeState) return;
    const s = dashboardResizeState;
    const dx = e.clientX - s.startX;
    const dy = e.clientY - s.startY;

    // Arrondi à la case la plus proche (pas un simple floor/ceil) : le glisser doit "accrocher" au
    // milieu du trajet vers la case suivante, comme un vrai redimensionnement de widget Android.
    const deltaCols = Math.round(dx / (s.cellWidth + s.colGap));
    const deltaRows = Math.round(dy / (s.rowUnit + s.rowGap));

    const newCols = Math.min(DASHBOARD_GRID_COLUMNS, Math.max(DASHBOARD_MIN_SPAN, s.startCols + deltaCols));
    const newRows = Math.min(DASHBOARD_MAX_ROWS, Math.max(DASHBOARD_MIN_SPAN, s.startRows + deltaRows));

    if (newCols !== s.currentCols || newRows !== s.currentRows) {
        s.currentCols = newCols;
        s.currentRows = newRows;
        s.widget.style.gridColumn = `span ${newCols}`;
        s.widget.style.gridRow = `span ${newRows}`;
    }
}

function dashboardHandleResizePointerUp() {
    if (!dashboardResizeState) return;
    const s = dashboardResizeState;

    window.removeEventListener('pointermove', dashboardHandleResizePointerMove);
    window.removeEventListener('pointerup', dashboardHandleResizePointerUp);
    window.removeEventListener('pointercancel', dashboardHandleResizePointerUp);
    s.widget.classList.remove('dashboard-widget-resizing');

    if (s.currentCols !== s.startCols || s.currentRows !== s.startRows) {
        const spans = getDashboardWidgetSpans();
        spans[s.key] = { cols: s.currentCols, rows: s.currentRows };
        saveDashboardWidgetSpans(spans);

        // Infobulle du grip (cols×rows) : mise à jour directe plutôt que via un nouveau rendu du
        // squelette complet (cf commentaire dashboardRerenderWidgetBody plus haut).
        const grip = s.widget.querySelector('.dashboard-widget-resize-grip');
        if (grip) grip.title = `Glisser pour redimensionner (${s.currentCols}×${s.currentRows} cases)`;

        // Retour utilisateur 2026-09 ("la page se rafraîchit à chaque redimensionnement") : le style
        // inline grid-column/grid-row posé pendant le glisser est déjà la valeur finale correcte -
        // seul le CONTENU de ce widget doit être re-rendu (adaptatif à la nouvelle hauteur, cf
        // dashboardTrimListToFit), pas tout le Dashboard.
        dashboardRerenderWidgetBody(s.key);
    }

    dashboardResizeState = null;
}

// Structure fixe des 3 zones (header/hero à part, KPI, grille principale, grille basse) : construite une
// seule fois par recalcul, chaque section remplit ensuite juste son propre conteneur interne.
// L'ordre des 6 premieres vient de getDashboardWidgetOrder() (personnalisable, cf.
// openDashboardCustomizeModal) ; "Top hausses" reste toujours en dernier, hors reordonnancement.
function dashboardBuildSkeleton() {
    const hidden = getDashboardHiddenWidgets();
    const widgetsHtml = getDashboardWidgetOrder().filter(key => !hidden.includes(key)).map(key => {
        const def = DASHBOARD_WIDGET_DEFS[key];
        const linkHtml = def.link ? `<button class="dashboard-widget-link" onclick="navigateToTab('${def.link.tab}')">${def.link.label}</button>` : '';
        const span = getDashboardEffectiveSpan(key);
        // Poignée de réorganisation (P3, audit design 2026-09) : le réordonnancement existait déjà
        // (bouton unique dans le coin du hero, cf openDashboardCustomizeModal) mais n'était découvrable
        // qu'en cherchant. D'abord juste une icône ⠿ ouvrant la modale, puis - retour utilisateur -
        // transformée en vraie poignée de glisser-déposer (cf dashboardHandlePointerDown plus bas) ; la
        // modale/flèches restent l'unique repli clavier + le seul chemin sur mobile (pas de survol
        // tactile pour révéler la poignée, jamais de drag tactile implémenté - hors scope). onclick
        // conservé pour l'activation clavier (Entrée/Espace sur un <button>) - dashboardHandleWidgetHandleClick
        // l'ignore si un vrai glisser vient d'avoir lieu (cf le flag qu'il pose).
        const dragHandleHtml = `<button class="dashboard-widget-drag-handle" onpointerdown="dashboardHandlePointerDown(event, this)" onclick="dashboardHandleWidgetHandleClick()" title="Réorganiser les sections (glisser ou cliquer)" aria-label="Réorganiser les sections"><i class="ti ti-grip-vertical" aria-hidden="true"></i></button>`;
        // Grip de redimensionnement (V2 "widgets Android", retour utilisateur 2026-09) : coin bas-droit,
        // glissé pour étirer/rétrécir en cases entières (cf dashboardHandleResizePointerDown plus bas).
        // Pas de role="button"/tabindex ici (contrairement à la poignée de déplacement) : purement
        // piloté à la souris/au pointeur, aucun équivalent clavier - cohérent avec un grip de
        // redimensionnement classique (coin de fenêtre), jamais présenté comme opérable au clavier.
        const resizeGripHtml = `<div class="dashboard-widget-resize-grip" onpointerdown="dashboardHandleResizePointerDown(event, this)" title="Glisser pour redimensionner (${span.cols}×${span.rows} cases)" aria-hidden="true"></div>`;
        return `
            <div class="dashboard-widget ${def.extraClass}" data-widget-key="${key}" style="grid-column: span ${span.cols}; grid-row: span ${span.rows};">
                <div class="dashboard-widget-header">
                    <h3>${def.title}</h3>
                    <div class="dashboard-widget-header-actions">${dragHandleHtml}${linkHtml}</div>
                </div>
                <div id="${def.bodyId}"></div>
                ${resizeGripHtml}
            </div>
        `;
    }).join('');

    // "movers" (Top hausses) : data-widget-key posé ici (pas de poignée de déplacement en revanche -
    // reste toujours en dernier, jamais réordonnable) suffit à réutiliser tel quel le même mécanisme
    // de redimensionnement (dashboardHandleResizePointerDown ne demande que ce sélecteur générique).
    const moversSpan = getDashboardEffectiveSpan('movers');
    document.getElementById('dashboard-main-grid').innerHTML = `
        ${widgetsHtml}
        <div class="dashboard-widget dashboard-widget-full" id="dashboard-widget-movers" data-widget-key="movers" style="grid-column: span ${moversSpan.cols}; grid-row: span ${moversSpan.rows};">
            <div class="dashboard-widget-header"><h3>Top hausses sur 7 jours</h3></div>
            <div id="dashboard-movers-body"></div>
            <div class="dashboard-widget-resize-grip" onpointerdown="dashboardHandleResizePointerDown(event, this)" title="Glisser pour redimensionner (${moversSpan.cols}×${moversSpan.rows} cases)" aria-hidden="true"></div>
        </div>
    `;
}

// ===== GLISSER-DEPOSER DES WIDGETS (retour utilisateur 2026-09, remplace la modale comme chemin
// principal sur desktop - modale/flèches gardées comme repli clavier + seul chemin mobile) =====
//
// V2 (retour utilisateur : la 1ère version ne faisait qu'échanger avec UN widget cible, plutôt que
// vraiment déplacer où l'on veut) : un placeholder (case vide en pointillés) matérialise l'endroit où
// le widget atterrirait, et SUIT le curseur pendant tout le glisser - avant/après le widget survolé,
// selon la moitié (haut/bas) actuellement pointée. Seul ce placeholder (un simple <div> vide) est
// déplacé dans le DOM à chaque frame, jamais les widgets eux-mêmes (qui gardent leur position naturelle
// dans la grille, réorganisée par CSS grid-auto-flow:dense autour du "trou" laissé par le placeholder) -
// aucun widget à état (Chart.js, contrôleurs de recherche) n'est jamais détruit/recréé pendant le
// geste. Le widget qu'on tient reste position:fixed, suit le curseur au pixel près, indépendamment du
// placeholder. Au dépôt, la position FINALE du placeholder dans le DOM (pas un calcul d'index sur un
// tableau, source d'un bug de décalage dans la 1ère version) donne directement le nouvel ordre.
let dashboardDragState = null;
// Posé par dashboardHandlePointerUp après un vrai glisser (moved=true) : le "click" natif qui suit
// toujours un pointerup ne doit pas rouvrir la modale juste après un dépôt volontaire - consommé et
// remis à false par dashboardHandleWidgetHandleClick, plus bas.
let dashboardSuppressNextClick = false;
const DASHBOARD_DRAG_CLICK_THRESHOLD = 6; // px - en-deçà, un pointerup est traité comme un simple clic

function dashboardHandlePointerDown(e, handle) {
    if (e.pointerType === 'mouse' && e.button !== 0) return; // clic gauche uniquement en souris
    const widget = handle.closest('.dashboard-widget[data-widget-key]');
    if (!widget) return;

    const rect = widget.getBoundingClientRect();

    // Le placeholder reprend le span actuel du widget (grid-column/grid-row, cf getDashboardEffectiveSpan)
    // pour que la grille ne saute pas de dimension pendant le glisser.
    const placeholder = document.createElement('div');
    placeholder.className = 'dashboard-widget-placeholder';
    const currentSpan = dashboardReadCurrentSpan(widget);
    placeholder.style.gridColumn = `span ${currentSpan.cols}`;
    placeholder.style.gridRow = `span ${currentSpan.rows}`;
    widget.parentNode.insertBefore(placeholder, widget);

    dashboardDragState = {
        key: widget.dataset.widgetKey,
        widget,
        placeholder,
        startX: e.clientX,
        startY: e.clientY,
        originLeft: rect.left,
        originTop: rect.top,
        moved: false
    };

    try { handle.setPointerCapture(e.pointerId); } catch (err) { /* pointeur déjà relâché, sans conséquence */ }

    // height explicite (pas seulement width) : une fois position:fixed, le widget sort du flux de la
    // grille et perd l'étirement que lui donnait align-items:stretch - sans ça, une carte sur plusieurs
    // lignes rétrécissait visiblement à sa hauteur de contenu le temps du glisser.
    Object.assign(widget.style, {
        position: 'fixed',
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        zIndex: '200'
    });
    widget.classList.add('dashboard-widget-dragging');

    window.addEventListener('pointermove', dashboardHandlePointerMove);
    window.addEventListener('pointerup', dashboardHandlePointerUp);
    window.addEventListener('pointercancel', dashboardHandlePointerUp);
}

function dashboardHandlePointerMove(e) {
    if (!dashboardDragState) return;
    const state = dashboardDragState;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;

    if (!state.moved && Math.hypot(dx, dy) > DASHBOARD_DRAG_CLICK_THRESHOLD) {
        state.moved = true;
        state.placeholder.classList.add('dashboard-widget-placeholder-active'); // invisible avant ce seuil (cf CSS) - simple clic sans "trou" visible
    }
    if (!state.moved) return;

    state.widget.style.left = `${state.originLeft + dx}px`;
    state.widget.style.top = `${state.originTop + dy}px`;

    // pointer-events:none sur le widget en cours de glisser ET sur le placeholder (cf CSS) :
    // elementFromPoint traverse les deux tout seul, toujours le widget RÉEL sous le curseur.
    // :not(.dashboard-widget-full) exclut "Top hausses" (movers) : porte data-widget-key depuis le
    // retour utilisateur sur le redimensionnement (cf DASHBOARD_DEFAULT_SPANS), mais reste hors
    // réordonnancement - jamais une cible de dépôt valide, sinon il finirait par polluer le tableau
    // d'ordre sauvegardé (getDashboardWidgetOrder), qui ne connaît que les 8 clés réelles.
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const targetWidget = el ? el.closest('.dashboard-widget[data-widget-key]:not(.dashboard-widget-full)') : null;
    if (!targetWidget || targetWidget === state.widget) return;

    // Avant ou après le widget survolé, selon la moitié haut/bas actuellement pointée - heuristique
    // simple (pas une vraie détection 2D par colonne), suffisante pour une grille de quelques cartes.
    const r = targetWidget.getBoundingClientRect();
    const insertAfter = (e.clientY - r.top) > r.height / 2;
    const referenceNode = insertAfter ? targetWidget.nextSibling : targetWidget;
    if (state.placeholder !== referenceNode) {
        targetWidget.parentNode.insertBefore(state.placeholder, referenceNode);
    }
}

function dashboardHandlePointerUp() {
    if (!dashboardDragState) return;
    const state = dashboardDragState;

    window.removeEventListener('pointermove', dashboardHandlePointerMove);
    window.removeEventListener('pointerup', dashboardHandlePointerUp);
    window.removeEventListener('pointercancel', dashboardHandlePointerUp);

    if (state.moved) {
        // Ordre final lu directement dans la position du placeholder parmi les AUTRES widgets
        // réorganisables (le widget qu'on tient est exclu - il est resté à sa position DOM d'origine,
        // seul le placeholder a bougé) - jamais un calcul d'index sur le tableau localStorage, qui
        // décalait le résultat d'une position dans la version précédente.
        // "movers" (Top hausses) explicitement exclu ici aussi (pas seulement à la détection de cible,
        // pointermove plus haut) : porte data-widget-key depuis le retour utilisateur sur le
        // redimensionnement, mais ne doit jamais atterrir dans le tableau d'ordre sauvegardé, qui ne
        // connaît que les 8 clés réordonnables réelles (DASHBOARD_WIDGET_DEFS).
        const isReorderableWidget = sib => sib !== state.widget && sib.dataset && sib.dataset.widgetKey && sib.dataset.widgetKey !== 'movers';
        const grid = document.getElementById('dashboard-main-grid');
        const siblings = [...grid.children];
        const placeholderIndex = siblings.indexOf(state.placeholder);
        let insertAt = 0;
        for (let i = 0; i < placeholderIndex; i++) {
            if (isReorderableWidget(siblings[i])) insertAt++;
        }
        const newOrder = siblings
            .filter(sib => sib !== state.placeholder && isReorderableWidget(sib))
            .map(sib => sib.dataset.widgetKey);
        newOrder.splice(insertAt, 0, state.key);
        saveDashboardWidgetOrder(newOrder);
    }

    // Retour utilisateur 2026-09 ("la page se rafraîchit à chaque déplacement") : le placeholder
    // matérialise déjà la position finale voulue dans le DOM (cf commentaire du bloc plus haut) - le
    // remplacer directement par le widget réel suffit à le déplacer, sans reconstruire tout le
    // Dashboard (markDashboardDirty), qui détruisait/recréait chaque widget - y compris ceux à état
    // (recherche Collecteurs, graphiques) que le geste de glisser lui-même prenait justement soin de
    // ne jamais toucher. L'ordre reste sauvegardé en localStorage juste au-dessus pour les prochains
    // rendus complets (changement d'onglet, etc.).
    state.placeholder.replaceWith(state.widget);
    Object.assign(state.widget.style, {
        position: '',
        left: '',
        top: '',
        width: '',
        height: '',
        zIndex: ''
    });
    state.widget.classList.remove('dashboard-widget-dragging');

    // dashboardSuppressNextClick : un vrai glisser (moved=true) est toujours suivi d'un évènement
    // "click" natif du navigateur juste après pointerup - dashboardHandleWidgetHandleClick doit
    // l'ignorer pour ne pas rouvrir la modale juste après un dépôt volontaire.
    dashboardSuppressNextClick = state.moved;
    dashboardDragState = null;
}

function dashboardHandleWidgetHandleClick() {
    if (dashboardSuppressNextClick) {
        dashboardSuppressNextClick = false;
        return;
    }
    openDashboardCustomizeModal();
}

// ===== PERSONNALISATION (reordonnancement) =====

function openDashboardCustomizeModal() {
    renderDashboardCustomizeList();
    document.getElementById('dashboard-customize-overlay').classList.add('active');
}

function closeDashboardCustomizeModal() {
    document.getElementById('dashboard-customize-overlay').classList.remove('active');
}

function renderDashboardCustomizeList() {
    const order = getDashboardWidgetOrder();
    const hidden = getDashboardHiddenWidgets();
    const content = document.getElementById('dashboard-customize-content');

    const rowsHtml = order.map((key, i) => {
        const isHidden = hidden.includes(key);
        return `
        <div class="dashboard-customize-row ${isHidden ? 'dashboard-customize-row--hidden' : ''}">
            <span class="dashboard-customize-name">${DASHBOARD_WIDGET_DEFS[key].title}</span>
            <div class="dashboard-customize-actions">
                <button type="button" onclick="toggleDashboardWidgetVisibility('${key}')" aria-label="${isHidden ? 'Afficher' : 'Masquer'}" title="${isHidden ? 'Afficher cette section' : 'Masquer cette section'}"><i class="ti ${isHidden ? 'ti-eye-off' : 'ti-eye'}" aria-hidden="true"></i></button>
                <button type="button" ${i === 0 ? 'disabled' : ''} onclick="moveDashboardWidget('${key}', -1)" aria-label="Monter"><i class="ti ti-chevron-up" aria-hidden="true"></i></button>
                <button type="button" ${i === order.length - 1 ? 'disabled' : ''} onclick="moveDashboardWidget('${key}', 1)" aria-label="Descendre"><i class="ti ti-chevron-down" aria-hidden="true"></i></button>
            </div>
        </div>
    `;
    }).join('');

    content.innerHTML = `
        <button class="modal-close" onclick="closeDashboardCustomizeModal()">✕</button>
        <div class="modal-scroll">
            <div class="modal-title" style="margin-bottom: 0.4rem;">Réorganiser l'accueil</div>
            <p style="color: var(--slate); font-size: 0.82rem; margin-bottom: 1rem;">Change l'ordre avec les flèches, masque une section avec l'œil. "Top hausses" reste toujours en dernier.</p>
            <div class="dashboard-customize-list">${rowsHtml}</div>
        </div>
    `;
}

// Applique immediatement (pas de bouton "Enregistrer" separe) : chaque clic reordonne, sauvegarde
// et re-rend la liste + le vrai Dashboard derriere la modale, pour un retour visuel instantane.
function moveDashboardWidget(key, direction) {
    const order = getDashboardWidgetOrder();
    const index = order.indexOf(key);
    const newIndex = index + direction;
    if (newIndex < 0 || newIndex >= order.length) return;

    [order[index], order[newIndex]] = [order[newIndex], order[index]];
    saveDashboardWidgetOrder(order);
    renderDashboardCustomizeList();
    markDashboardDirty();
}

function dashboardGoToProgressionSet(setId, setName, logoUrl) {
    navigateToTab('tab-progression');
    openSetProgression(setId, setName, logoUrl);
}

// ===== EN-TETE =====

function renderDashboardHeader() {
    const el = document.getElementById('dashboard-header');
    const lastRefresh = localStorage.getItem('lastPriceRefresh');
    const lastRefreshHtml = lastRefresh
        ? `<div class="dashboard-last-refresh"><i class="ti ti-refresh" aria-hidden="true"></i> Prix mis à jour le ${new Date(lastRefresh).toLocaleDateString('fr-FR')} à ${new Date(lastRefresh).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</div>`
        : '';

    el.innerHTML = `
        <div class="dashboard-header-text">
            <h1 class="dashboard-greeting">Bonjour !</h1>
            <p class="dashboard-subtitle">Voici un aperçu de ta collection aujourd'hui.</p>
        </div>
        <div class="dashboard-header-actions">
            ${lastRefreshHtml}
            <button class="dashboard-add-btn" onclick="navigateToTab('tab-add')"><i class="ti ti-plus" aria-hidden="true"></i> Ajouter une carte</button>
        </div>
    `;
}

// ===== HERO =====

// Compte depuis 0 une seule fois par session (retour utilisateur 2026-09, mockup "Carte
// Holographique" valide) - pas a chaque re-rendu du Dashboard (markDashboardDirty peut se
// declencher plusieurs fois par session, ex. apres l'ajout d'une carte dans un autre onglet reste
// ouvert) : rejouer l'animation a chaque fois deviendrait vite agacant plutot que marquant. Variable
// module (pas localStorage) : reinitialisee a chaque vrai rechargement de page, ce qui EST la
// definition voulue de "session" ici.
let dashboardHeroCounterPlayed = false;

function animateDashboardHeroValue(target) {
    const el = document.getElementById('dashboard-hero-value');
    if (!el) return;
    const duration = 900;
    let start = null;
    function step(ts) {
        if (!start) start = ts;
        const progress = Math.min((ts - start) / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        el.textContent = formatPrice(target * eased);
        if (progress < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
}

function renderDashboardHero() {
    const el = document.getElementById('dashboard-hero');
    const totalValue = allCollectionCards.reduce((sum, c) => sum + getCardValue(c) * Number(c.quantity || 1), 0);
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const shouldAnimateHero = !dashboardHeroCounterPlayed && !reduceMotion;
    // Même calcul que dashboard-kpi-cards (renderDashboardKpis) - le nombre cité dans le
    // "tampon d'estimation" doit toujours correspondre à celui du KPI juste en dessous.
    const totalCards = allCollectionCards.reduce((sum, c) => sum + Number(c.quantity || 1), 0);

    // Piste "fiche d'expertise" (audit visuel, 2026-09-02) : la date de mise à jour des prix et le
    // nombre de cartes deviennent un tampon d'estimation à droite du chiffre plutôt qu'une ligne
    // perdue en bas de carte - remplace l'ancien lastRefreshHtml séparé.
    const lastRefresh = localStorage.getItem('lastPriceRefresh');
    const stampDate = lastRefresh ? new Date(lastRefresh).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) : null;
    const stampHtml = `
        <div class="dashboard-hero-stamp">
            Établie sur ${totalCards} carte${totalCards > 1 ? 's' : ''}<br>
            Cardmarket${stampDate ? `, ${stampDate}` : ''}
        </div>
    `;

    // Variation sur 7 jours : placeholder rempli après coup par dashboardUpdateHeroVariation (prix
    // marché uniquement, cf. getPriceMovements dans stats.js — ne bouge pas avec les
    // ajouts/suppressions de cartes)
    const variationHtml = '<div class="dashboard-hero-variation" id="dashboard-hero-variation"></div>';

    el.innerHTML = `
        <div class="dashboard-hero-background" aria-hidden="true">
            <span class="dashboard-hero-nebula"></span>
            <span class="dashboard-hero-pokeball"></span>
            <span class="dashboard-hero-stars"></span>
        </div>

        <button class="dashboard-hero-customize-btn" onclick="openDashboardCustomizeModal()" title="Réorganiser les sections" aria-label="Réorganiser les sections"><i class="ti ti-layout-grid-add" aria-hidden="true"></i></button>

        <div class="dashboard-hero-summary">
            ${typeof currentUserProfile !== 'undefined' && currentUserProfile?.pseudo ? `<div class="dashboard-hero-greeting">Bonjour <span class="dashboard-hero-greeting-name">${escapeHtml(currentUserProfile.pseudo)}</span></div>` : ''}
            <div class="dashboard-hero-row">
                <div>
                    <div class="dashboard-hero-label">Estimation actuelle</div>
                    <div class="dashboard-hero-value" id="dashboard-hero-value">${formatPrice(shouldAnimateHero ? 0 : totalValue)}</div>
                </div>
                ${stampHtml}
            </div>
            <div class="dashboard-hero-rule"></div>
            ${variationHtml}
        </div>

        <div class="dashboard-kpis" id="dashboard-kpis">
            <div class="kpi-plaque kpi-plaque--value" id="dashboard-kpi-cards" onclick="navigateToTab('tab-collection')"></div>
            <div class="kpi-plaque kpi-plaque--value" id="dashboard-kpi-series" onclick="navigateToTab('tab-progression')"></div>
            <div class="kpi-plaque kpi-plaque--value" id="dashboard-kpi-spent" onclick="navigateToTab('tab-stats')"></div>
            <div class="kpi-plaque kpi-plaque--value" id="dashboard-kpi-wishlist" onclick="navigateToTab('tab-wishlist')"></div>
        </div>
    `;

    dashboardUpdateHeroVariation();
    renderDashboardKpis();

    if (shouldAnimateHero) {
        dashboardHeroCounterPlayed = true;
        animateDashboardHeroValue(totalValue);
    }
}

// Remplit après coup le placeholder de variation 7j (nécessite un appel réseau, cf. getPriceMovements)
async function dashboardUpdateHeroVariation() {
    const variationEl = document.getElementById('dashboard-hero-variation');
    if (!variationEl) return;

    const fluctuation = await getPriceMovements(7);
    if (!fluctuation) {
        variationEl.innerHTML = '';
        return;
    }

    const { delta, baselineTotal } = fluctuation;
    const pct = baselineTotal > 0 ? (delta / baselineTotal) * 100 : 0;
    const { trend, text } = describePriceChange(delta);
    const pctText = trend === 'neutral' ? '' : formatPercentChange(pct, 2);
    const icon = { positive: 'ti-trending-up', negative: 'ti-trending-down', neutral: 'ti-minus' }[trend];
    variationEl.className = `dashboard-hero-variation dashboard-${trend}`;
    variationEl.innerHTML = `<i class="ti ${icon}" aria-hidden="true"></i> ${trend === 'neutral' ? 'Stable' : text}${pctText ? ` (${pctText})` : ''} sur 7 jours`;
}

// ===== KPI =====

function renderDashboardKpis() {
    const totalCards = allCollectionCards.reduce((sum, c) => sum + Number(c.quantity || 1), 0);
    const totalValue = allCollectionCards.reduce((sum, c) => sum + getCardValue(c) * Number(c.quantity || 1), 0);
    const totalSpent = allCollectionCards.reduce((sum, c) => sum + Number(c.purchase_price || 0) * Number(c.quantity || 1), 0);
    const seriesCount = new Set(allCollectionCards.map(c => c.series).filter(s => s && s !== 'N/A')).size;
    const gain = totalValue - totalSpent;
    const wishlistCount = typeof allWishlistItems !== 'undefined' ? allWishlistItems.length : 0;

    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const cardsThisWeek = allCollectionCards
        .filter(c => c.created_at && new Date(c.created_at).getTime() >= weekAgo)
        .reduce((sum, c) => sum + Number(c.quantity || 1), 0);
    const cardsSub = cardsThisWeek > 0 ? `+${cardsThisWeek} carte${cardsThisWeek > 1 ? 's' : ''} cette semaine` : '';

    const spentThisMonth = computeMonthlyTotals(allCollectionCards).get(getMonthKey(new Date()))?.spent || 0;
    const spentSub = spentThisMonth > 0 ? `+${formatPrice(spentThisMonth)} ce mois` : '';

    document.getElementById('dashboard-kpi-cards').innerHTML = dashboardKpiHtml('ti-cards', totalCards, 'cartes dans ma collection', '', cardsSub, 'c1');
    document.getElementById('dashboard-kpi-series').innerHTML = dashboardKpiHtml('ti-stack-2', seriesCount, 'séries différentes', '', '', 'c2');
    document.getElementById('dashboard-kpi-spent').innerHTML = dashboardKpiHtml('ti-wallet', formatPrice(totalSpent), 'investis', '', spentSub, 'c3');
    document.getElementById('dashboard-kpi-wishlist').innerHTML = dashboardKpiHtml('ti-star', wishlistCount, 'cartes souhaitées', '', '', 'c4');
}

// chipClass (passe premium 2026-09) : une teinte de puce par KPI (dashboard uniquement), pour
// distinguer les 4 KPI au coin de l'oeil sans avoir a lire le libelle - cf .kpi-plaque-icon.c2/c3/c4
// dans styles.css, scope a #dashboard-kpis pour ne pas affecter les .kpi-plaque partagees ailleurs
// (Collection/Stats/Progression restent toutes dorees).
function dashboardKpiHtml(icon, value, label, extraClass = '', sub = '', chipClass = '') {
    return `
        <span class="kpi-plaque-icon ${chipClass}"><i class="ti ${icon}" aria-hidden="true"></i></span>
        <div class="kpi-plaque-text">
            <div class="kpi-plaque-label">${label}</div>
            <div class="kpi-plaque-value ${extraClass}">${value}</div>
            ${sub ? `<div class="kpi-plaque-sub positive">${sub}</div>` : ''}
        </div>
    `;
}

// ===== ACTIVITE RECENTE =====

function dashboardRelativeTime(dateInput) {
    const date = new Date(dateInput);
    const diffMs = Date.now() - date.getTime();
    const diffMin = diffMs / 60000;
    if (diffMin < 60) return `Il y a ${Math.max(1, Math.round(diffMin))} min`;
    const diffH = diffMin / 60;
    if (diffH < 24) return `Il y a ${Math.round(diffH)} h`;
    const diffJ = Math.round(diffH / 24);
    if (diffJ === 1) return 'Hier';
    return `Il y a ${diffJ} j`;
}

// Contenu adaptatif à la taille de la carte (retour utilisateur 2026-09, "rendre l'intérieur des
// cards responsive") : plutôt que deviner une hauteur de ligne moyenne à l'avance, on rend d'abord une
// liste généreuse puis on retire après coup les entrées qui dépasseraient réellement l'espace
// disponible - robuste aux noms sur 2 lignes/wrap variable, s'adapte à n'importe quelle taille de
// widget (redimensionnement libre, cf DASHBOARD_DEFAULT_SPANS) sans recalcul manuel. Mesure le bord
// réel du WIDGET (pas du conteneur de la liste, qui n'a lui-même pas de hauteur fixe pour la plupart
// des widgets à liste) - c'est lui qui porte overflow:hidden et la hauteur imposée par la grille.
function dashboardTrimListToFit(container, itemSelector) {
    if (!container) return;
    const widget = container.closest('.dashboard-widget');
    if (!widget) return;
    const items = [...container.querySelectorAll(itemSelector)];
    if (items.length === 0) return;
    const clipBottom = widget.getBoundingClientRect().bottom - 12; // marge de respiration avant le bord
    for (const item of items) {
        if (item.getBoundingClientRect().bottom > clipBottom) item.remove();
    }
}

// Les ajouts s'affichent tout de suite ; s'il reste de la place, les variations de prix les complètent ensuite.
async function renderDashboardActivity() {
    renderDashboardActivityList([]);
    if (allCollectionCards.length >= 15) return;
    const movements = await getPriceMovements(7);
    if (movements?.movers.length > 0) renderDashboardActivityList(movements.movers);
}

function renderDashboardActivityList(movers) {
    const el = document.getElementById('dashboard-activity-body');
    if (!el) return; // section masquée ou page quittée pendant le chargement

    // 10 -> 15 (retour utilisateur 2026-09, contenu adaptatif) : plafond de sécurité généreux, le
    // widget agrandi peut désormais afficher plus que l'ancienne limite fixe - dashboardTrimListToFit
    // (plus bas) retire de toute façon ce qui ne rentre pas réellement, jamais un simple "afficher tout".
    const recentAdds = allCollectionCards.slice(0, 15).map(c => ({
        type: 'add',
        id: c.id,
        name: c.name,
        series: c.series,
        date: c.created_at,
        value: getCardValue(c)
    }));

    const items = [...recentAdds];
    for (const m of movers) {
        if (items.length >= 15) break;
        items.push({ type: 'mover', name: m.name, number: m.number, delta: m.delta });
    }

    if (items.length === 0) {
        el.innerHTML = '<p class="dashboard-empty-text">Aucune activité pour l\'instant</p>';
        return;
    }

    // Timeline (passe premium 2026-09, cf mockup) : ligne verticale + puce par entree, gold pour un
    // ajout, verte/rouge pour une variation de prix - meme info qu'avant, juste un repere visuel en
    // plus (dashboard-activity-row--up/--down pilotent la couleur de la puce, cf styles.css).
    const rowsHtml = items.slice(0, 15).map(item => {
        if (item.type === 'add') {
            return `
                <div class="dashboard-activity-row" ${item.id != null ? `data-card-id="${item.id}" onclick="showCardDetail(${item.id}, event)"` : ''}>
                    <div class="dashboard-activity-text">
                        <div class="dashboard-activity-name">${escapeHtml(item.name)}</div>
                        <div class="dashboard-activity-sub">${escapeHtml(item.series || '')} · Ajoutée</div>
                    </div>
                    <div class="dashboard-activity-right">
                        <div class="dashboard-activity-time">${dashboardRelativeTime(item.date)}</div>
                    </div>
                </div>
            `;
        }
        const cls = item.delta > 0 ? 'dashboard-positive' : 'dashboard-negative';
        const rowCls = item.delta > 0 ? 'dashboard-activity-row--up' : 'dashboard-activity-row--down';
        return `
            <div class="dashboard-activity-row ${rowCls}">
                <div class="dashboard-activity-text">
                    <div class="dashboard-activity-name">${escapeHtml(item.name)}</div>
                    <div class="dashboard-activity-sub">#${escapeHtml(String(item.number))} · Prix ${item.delta > 0 ? 'en hausse' : 'en baisse'} sur 7 jours</div>
                </div>
                <div class="dashboard-activity-right">
                    <div class="dashboard-activity-delta ${cls}">${item.delta > 0 ? '+' : ''}${formatPrice(item.delta)}</div>
                </div>
            </div>
        `;
    }).join('');

    el.innerHTML = `<div class="dashboard-activity-timeline">${rowsHtml}</div>`;
    dashboardTrimListToFit(el, '.dashboard-activity-row');
}

// ===== OBJECTIF ACTUEL =====

// Objectif épinglé (pinDashboardObjective, modules/progression.js) prioritaire tant qu'il n'est pas
// complété à 100% - sinon repli sur dashboardFindBestObjectiveAuto (choix automatique préexistant).
// Désépingle silencieusement un objectif complété ou dont le set n'existe plus (allTcgdexSeries pas
// encore chargé, id invalide) : jamais de widget bloqué sur un set fini ou introuvable.
function dashboardFindBestObjective() {
    const pinned = getDashboardPinnedObjective();
    if (pinned) {
        const progress = dashboardComputeSetProgress(pinned.setId);
        if (progress && progress.pct < 1) {
            return { ...progress, pinned: true, deadline: pinned.deadline };
        }
        if (progress) clearDashboardPinnedObjective(); // complété à 100%
    }
    return dashboardFindBestObjectiveAuto();
}

// Cherche la série incomplète avec la meilleure progression. Demande allTcgdexSeries : null tant qu'il n'est pas
// chargé (cf. dashboardLoadSeriesData).
function dashboardFindBestObjectiveAuto() {
    if (typeof allTcgdexSeries === 'undefined' || allTcgdexSeries.length === 0) return null;

    const ownedIdsBySet = {};
    allCollectionCards.forEach(card => {
        if (card.tcgdex_id) {
            const setId = getSetIdFromTcgdexId(card.tcgdex_id);
            if (!ownedIdsBySet[setId]) ownedIdsBySet[setId] = new Set();
            ownedIdsBySet[setId].add(card.tcgdex_id);
        }
    });

    let best = null;
    allTcgdexSeries.forEach(series => {
        (series.sets || []).forEach(set => {
            const total = set.cardCount?.total || set.cardCount?.official || 0; // secrètes comprises
            if (total === 0) return;
            const owned = ownedIdsBySet[set.id]?.size || 0;
            if (owned === 0) return;
            const pct = owned / total;
            if (pct >= 1) return;
            if (!best || pct > best.pct) {
                let logoUrl = set.logo ? `${set.logo}.webp` : '';
                best = { setId: set.id, setName: set.name, logo: set.logo, logoUrl, owned, total, pct };
            }
        });
    });

    return best;
}

// Token de course (P2-5) : incrémenté à chaque appel, permet à dashboardEnrichObjectiveBudget de
// vérifier avant d'écrire dans le DOM que l'objectif affiché n'a pas changé entretemps (le widget
// peut être reconstruit par un nouveau renderDashboard pendant que le fetch du budget est en vol).
let dashboardObjectiveToken = 0;

// Charge les séries TCGdex si aucune autre page ne l'a encore fait, puis complète les blocs qui en dépendent.
// 'idle' | 'loading' | 'failed'
let dashboardSeriesState = 'idle';

async function dashboardLoadSeriesData() {
    if (dashboardSeriesState === 'loading') return;
    dashboardSeriesState = 'loading';
    try {
        await ensureTcgdexSeriesLoaded();
        dashboardSeriesState = 'idle';
    } catch (error) {
        console.error('Erreur chargement des séries (Accueil):', error);
        dashboardSeriesState = 'failed';
    }
    ['objective', 'badges', 'todo'].forEach(dashboardRerenderWidgetBody);
    if (dashboardSeriesState === 'failed') dashboardSeriesState = 'idle'; // nouvel essai au prochain affichage
}

function renderDashboardObjective() {
    const el = document.getElementById('dashboard-objective-body');
    const best = dashboardFindBestObjective();
    dashboardObjectiveToken++;
    const myToken = dashboardObjectiveToken;

    const needsSeries = allTcgdexSeries.length === 0 && (allCollectionCards.length > 0 || getDashboardPinnedObjective());
    if (needsSeries && dashboardSeriesState !== 'failed') {
        el.innerHTML = '<p class="dashboard-empty-text">Chargement de ton objectif...</p>';
        dashboardLoadSeriesData();
        return;
    }

    if (!best) {
        // CTA (retour utilisateur 2026-09, audit design) : même pattern que le remplisseur Wishlist
        // voisin (dashboardWishlistEmptyHtml/dashboard-wishlist-filler ci-dessous) - jusque-là le
        // seul widget vide du Dashboard sans bouton d'action, juste une phrase. "best" est calculé par
        // dashboardFindBestObjective() à partir des séries déjà entamées (allCollectionCards) : ajouter
        // une carte d'un nouveau set alimente directement ce widget au prochain rendu, d'où le lien
        // vers Progression plutôt qu'un vrai sélecteur (aucun ne pilote cet objectif automatique).
        el.innerHTML = `
            <div class="dashboard-widget-empty-compact">
                <i class="ti ti-aperture" aria-hidden="true"></i>
                <p class="dashboard-empty-text" style="padding:0;">Aucun objectif sélectionné</p>
                <p class="dashboard-empty-subtext">Choisis une série depuis l'onglet Progression.</p>
                <button class="dashboard-btn-secondary" onclick="navigateToTab('tab-progression')">Voir mes séries</button>
            </div>
        `;
        return;
    }

    const pctDisplay = Math.round(best.pct * 100);
    const safeName = (best.setName || '').replace(/'/g, "\\'");

    // Compteur wishlist "prix bas" (P2-5) : réutilise wishlistPriceSignalMap (P2-4), déjà en mémoire,
    // zéro requête supplémentaire. Silence si aucune carte concernée, comme le reste de P2-4.
    const lowPriceCount = (typeof allWishlistItems !== 'undefined' ? allWishlistItems : [])
        .filter(item => item.tcgdex_id && wishlistPriceSignalMap[item.tcgdex_id]?.type === 'low').length;
    const lowPriceLine = lowPriceCount > 0
        ? `<div class="dashboard-objective-extra"><i class="ti ti-tag" aria-hidden="true"></i> ${lowPriceCount} carte${lowPriceCount > 1 ? 's' : ''} souhaitée${lowPriceCount > 1 ? 's' : ''} à prix bas en ce moment</div>`
        : '';

    // Audit webdesign 2026-09, "Objectifs de complétion personnalisés" : objectif épinglé depuis
    // Progression (pinDashboardObjective) plutôt que le choix automatique - badge + échéance optionnelle
    // + bouton pour retirer, sinon strictement le même rendu qu'avant (rétro-compatible avec le widget
    // 100% automatique existant).
    const pinnedBadge = best.pinned
        ? `<button type="button" class="dashboard-objective-unpin" onclick="unpinDashboardObjective()" title="Retirer cet objectif épinglé"><i class="ti ti-pin-filled" aria-hidden="true"></i> Épinglé</button>`
        : '';
    const deadlineLine = (best.pinned && best.deadline)
        ? `<div class="dashboard-objective-extra dashboard-objective-deadline"><i class="ti ti-calendar-event" aria-hidden="true"></i> ${escapeHtml(dashboardObjectiveDeadlineText(best.deadline))}</div>`
        : '';

    el.innerHTML = `
        ${pinnedBadge}
        <div class="dashboard-objective-row">
            <div class="dashboard-objective-ring-wrap">
                ${progressRingSvg(pctDisplay)}
                <span class="dashboard-objective-ring-pct">${pctDisplay}%</span>
            </div>
            <div class="dashboard-objective-row-text">
                ${best.logoUrl ? `<img src="${best.logoUrl}" alt="" class="dashboard-objective-logo" onerror="this.remove()">` : ''}
                <div class="dashboard-objective-name">${escapeHtml(best.setName)}</div>
            </div>
        </div>
        <div class="dashboard-objective-count">${best.owned} / ${best.total} cartes</div>
        <div class="dashboard-objective-extra" id="dashboard-objective-budget"></div>
        ${deadlineLine}
        ${lowPriceLine}
        <button class="dashboard-btn-primary dashboard-btn-full" onclick="dashboardGoToProgressionSet('${best.setId}', '${safeName}', '${best.logoUrl}')">Continuer la série</button>
    `;

    dashboardEnrichObjectiveBudget(best, myToken);
}

// Texte sobre, jamais culpabilisant (pas de rouge/urgence sur un retard - c'est une collection de
// cartes, pas une deadline professionnelle). deadline au format Y-m-d (posé par le date picker
// Progression, modules/progression.js).
function dashboardObjectiveDeadlineText(deadline) {
    const target = new Date(`${deadline}T00:00:00`);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diffDays = Math.round((target - today) / 86400000);

    if (diffDays > 1) return `Objectif : dans ${diffDays} jours`;
    if (diffDays === 1) return 'Objectif : demain';
    if (diffDays === 0) return 'Objectif : aujourd\'hui';
    const lateDays = Math.abs(diffDays);
    return `Échéance dépassée de ${lateDays} jour${lateDays > 1 ? 's' : ''}`;
}

// Retire l'objectif épinglé (bouton "Épinglé" du widget Dashboard, ou "Retirer" côté Progression) -
// re-rend le widget (retombe sur le choix automatique) et, si la vue détail Progression du même set
// est affichée, son propre contrôle (evite un bouton "Retirer" qui reste affiché pour un objectif qui
// vient de l'être).
function unpinDashboardObjective() {
    clearDashboardPinnedObjective();
    dashboardRerenderWidgetBody('objective');
    if (typeof renderProgressionObjectiveControl === 'function') renderProgressionObjectiveControl();
}

// Cache localStorage du budget de complétion de l'objectif (P2-5) : évite de refetch les prix des
// cartes manquantes à chaque visite du Dashboard le même jour (TCGdex ne met à jour ses prix qu'1x/jour,
// cf mémoire tcgdex_update_cadence — un fetch plus fréquent n'apporterait rien).
function dashboardObjectiveBudgetCacheKey(setId) {
    return `dashboardObjectiveBudget_${setId}`;
}

function dashboardReadObjectiveBudgetCache(setId) {
    try {
        const cached = JSON.parse(localStorage.getItem(dashboardObjectiveBudgetCacheKey(setId)) || 'null');
        if (!cached || cached.date !== new Date().toDateString()) return null;
        return cached.budget;
    } catch {
        return null;
    }
}

function dashboardWriteObjectiveBudgetCache(setId, budget) {
    try {
        localStorage.setItem(dashboardObjectiveBudgetCacheKey(setId), JSON.stringify({ date: new Date().toDateString(), budget }));
    } catch {
        // localStorage indisponible/plein : tant pis, pas de cache cette fois
    }
}

// Complète la ligne budget du widget Objectif après coup (P2-5, réutilise computeSetCompletionBudget
// de P2-1/progression.js). "Possédée" = même définition par défaut que l'onglet Progression en mode
// normal (une carte sans finish enregistré compte comme normal). myToken évite d'écrire une réponse
// tardive si l'utilisateur a changé d'objectif ou de série entretemps (widget déjà reconstruit).
async function dashboardEnrichObjectiveBudget(best, myToken) {
    let budget = dashboardReadObjectiveBudgetCache(best.setId);

    if (!budget) {
        try {
            const setCards = await fetchSetCardsDetailed(best.setId);
            if (myToken !== dashboardObjectiveToken) return;

            const ownedIds = new Set(
                allCollectionCards
                    .filter(c => c.tcgdex_id && (c.finish || 'normal') === 'normal')
                    .map(c => c.tcgdex_id)
            );
            const missingCards = setCards.filter(c => !ownedIds.has(c.id));
            const full = computeSetCompletionBudget(missingCards, 'normal');
            budget = { totalKnown: full.totalKnown, countKnown: full.countKnown, countUnknown: full.countUnknown };
            dashboardWriteObjectiveBudgetCache(best.setId, budget);
        } catch (error) {
            console.error('Erreur budget objectif Dashboard:', error);
            return;
        }
    }

    if (myToken !== dashboardObjectiveToken) return;
    const budgetEl = document.getElementById('dashboard-objective-budget');
    if (!budgetEl) return;

    if (budget.countKnown === 0) {
        budgetEl.innerHTML = '';
        return;
    }

    budgetEl.innerHTML = `<i class="ti ti-wallet" aria-hidden="true"></i> ≈ ${formatPrice(budget.totalKnown)} pour compléter cette série${budget.countUnknown > 0 ? ` (${budget.countUnknown} sans prix connu)` : ''}`;
}

// ===== SUCCÈS (retour utilisateur 2026-09, audit design - maquette "Badges de Collectionneur" validée) =====
// Calculés en direct à chaque rendu, à partir des données déjà chargées (allCollectionCards/
// allTcgdexSeries/allWishlistItems) - même principe que l'Objectif actuel juste au-dessus : aucun état
// persisté, aucune RPC dédiée, jamais "débloqué le 12/08" puisque rien n'est écrit nulle part. Portée
// v1 : uniquement le Dashboard de l'utilisateur connecté - jamais recalculé pour un profil public
// consulté (chantier à part si un jour souhaité, même caveat que celebrateSetComplete sur
// allTcgdexSeries qui reste vide tant que l'onglet Progression n'a pas été visité une première fois).
//
// Médaillons plutôt qu'emoji (retour utilisateur explicite sur la maquette) : dégradé or + glow pour
// débloqué, contour pointillé + icône estompée pour verrouillé, avec la progression restante affichée
// en dessous quand elle a un sens (ex. "3/5") - jamais pour un badge binaire déjà à 0 (juste "0/1"
// serait du bruit, cf badges first-card/rare-hunter ci-dessous).
const COLLECTOR_BADGE_INVESTOR_THRESHOLD = 1000;
const COLLECTOR_BADGE_ICON_CARDS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="12" height="16" rx="2" transform="rotate(-8 10 13)"/><rect x="8" y="3" width="12" height="16" rx="2" transform="rotate(8 14 11)"/></svg>';
const COLLECTOR_BADGE_ICON_GRID = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>';
const COLLECTOR_BADGE_ICON_TROPHY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4h8v5a4 4 0 0 1-8 0V4Z"/><path d="M8 5H4v2a3 3 0 0 0 3 3M16 5h4v2a3 3 0 0 1-3 3"/><path d="M12 13v3M9 20h6M10 17h4v3h-4z"/></svg>';
const COLLECTOR_BADGE_ICON_DIAMOND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12l3 5-9 13L3 8Z"/><path d="M3 8h18M9 3l3 5 3-5M12 8l-3 13M12 8l3 13"/></svg>';
const COLLECTOR_BADGE_ICON_TRENDING = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg>';
const COLLECTOR_BADGE_ICON_STAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l2.9 6.6 7.1.6-5.4 4.7 1.7 6.9L12 17.3 5.7 20.8l1.7-6.9L2 9.2l7.1-.6z"/></svg>';

// Réutilise computeProgressionKpiData (progression.js), déjà calculé pour les KPI de cette page - pas
// une deuxième traversée de allTcgdexSeries/allCollectionCards. completed>0 -> badge débloqué ;
// sinon mostAdvanced?.pct (le set le plus avancé PARMI CEUX NON complétés, déjà exclu par cette
// fonction) sert de progression affichée - "0%" si rien n'est commencé, jamais undefined.
function collectorBadgeSetProgress() {
    if (typeof allTcgdexSeries === 'undefined' || allTcgdexSeries.length === 0) return { done: false, pct: null };
    const { completed, mostAdvanced } = computeProgressionKpiData();
    return { done: completed > 0, pct: mostAdvanced ? mostAdvanced.pct : (completed > 0 ? 100 : 0) };
}

function computeCollectorBadges() {
    const totalCards = allCollectionCards.length;
    const totalValue = allCollectionCards.reduce((sum, c) => sum + getCardValue(c) * Number(c.quantity || 1), 0);
    const wishlistCount = typeof allWishlistItems !== 'undefined' ? allWishlistItems.length : 0;
    const hasRareCard = allCollectionCards.some(c => isHighRarityCard(c.rarity));
    const setProgress = collectorBadgeSetProgress();

    return [
        {
            id: 'first-card', label: 'Première carte', icon: COLLECTOR_BADGE_ICON_CARDS,
            condition: 'Posséder au moins 1 carte dans ta collection',
            done: totalCards >= 1,
            progress: totalCards >= 1 ? null : '0/1'
        },
        {
            id: 'collector-50', label: 'Collectionneur confirmé', icon: COLLECTOR_BADGE_ICON_GRID,
            condition: 'Posséder au moins 50 cartes uniques',
            done: totalCards >= 50,
            progress: totalCards >= 50 ? null : `${totalCards}/50`
        },
        {
            id: 'first-set', label: 'Premier set complété', icon: COLLECTOR_BADGE_ICON_TROPHY,
            condition: 'Compléter un set à 100%',
            done: setProgress.done,
            progress: setProgress.done ? null : (setProgress.pct === null ? null : `${setProgress.pct}%`)
        },
        {
            id: 'rare-hunter', label: 'Chasseur de pépites', icon: COLLECTOR_BADGE_ICON_DIAMOND,
            condition: 'Posséder au moins une carte en illustration rare ou plus rare',
            done: hasRareCard,
            progress: hasRareCard ? null : '0/1'
        },
        {
            id: 'investor', label: 'Investisseur', icon: COLLECTOR_BADGE_ICON_TRENDING,
            condition: `Atteindre ${formatPrice(COLLECTOR_BADGE_INVESTOR_THRESHOLD)} de valeur de collection`,
            done: totalValue >= COLLECTOR_BADGE_INVESTOR_THRESHOLD,
            progress: totalValue >= COLLECTOR_BADGE_INVESTOR_THRESHOLD ? null : `${formatPrice(totalValue)} / ${formatPrice(COLLECTOR_BADGE_INVESTOR_THRESHOLD)}`
        },
        {
            id: 'wishlist-active', label: 'Souhaits actifs', icon: COLLECTOR_BADGE_ICON_STAR,
            condition: 'Avoir au moins 5 cartes dans une liste de souhaits',
            done: wishlistCount >= 5,
            progress: wishlistCount >= 5 ? null : `${wishlistCount}/5`
        }
    ];
}

function renderDashboardBadges() {
    const el = document.getElementById('dashboard-badges-body');
    if (!el) return;

    const badges = computeCollectorBadges();
    const unlockedCount = badges.filter(b => b.done).length;

    el.innerHTML = `
        <div class="collector-badges-count">${unlockedCount} / ${badges.length} débloqués</div>
        <div class="collector-badges-grid">
            ${badges.map(b => `
                <div class="collector-badge ${b.done ? 'unlocked' : 'locked'}" data-tooltip="${escapeHtml(b.label)} — ${escapeHtml(b.condition)}">
                    <div class="collector-badge-medal">${b.icon}</div>
                    <div class="collector-badge-label">${escapeHtml(b.label)}</div>
                    ${b.progress ? `<div class="collector-badge-progress">${escapeHtml(b.progress)}</div>` : ''}
                </div>
            `).join('')}
        </div>
    `;
}

// ===== CARTE DU JOUR =====

// P2 (audit design 2026-09, mockups "Carte du jour" - concept C validé) : widget independant du
// systeme reordonnable/masquable, plutot que reintegre au hero comme l'ancien "Favori du jour" retire
// le 01/09 (cf commit 9e72665 - juge trop encombre partage avec l'estimation de valeur). Rotation
// quotidienne deterministe (jour de l'annee), sans bouton "suivant" ni etat localStorage dedie -
// c'est justement cette mecanique de rotation manuelle qui alourdissait l'ancienne version pour un
// gain limite ; ici, un widget qu'on peut masquer d'un clic si on ne s'y interesse pas suffit.
function dashboardPickDailyCard() {
    if (allCollectionCards.length === 0) return null;

    const favoritedOwned = [];
    const seenFavoriteIds = new Set();
    allCollectionCards.forEach(c => {
        if (c.tcgdex_id && isFavorite(c.tcgdex_id) && !seenFavoriteIds.has(c.tcgdex_id)) {
            seenFavoriteIds.add(c.tcgdex_id);
            favoritedOwned.push(c);
        }
    });

    let pool = favoritedOwned;
    if (pool.length === 0) {
        pool = [...allCollectionCards].filter(c => getCardValue(c) > 0);
    }
    if (pool.length === 0) pool = allCollectionCards;

    // Tri deterministe avant rotation (nom puis tcgdex_id) : sans ça, l'ordre de allCollectionCards
    // (dépend du fetch réseau) ferait potentiellement changer la carte du jour à chaque rechargement,
    // pas seulement chaque jour.
    pool = [...pool].sort((a, b) => {
        const nameDiff = (a.name || '').localeCompare(b.name || '');
        if (nameDiff !== 0) return nameDiff;
        return String(a.tcgdex_id || '').localeCompare(String(b.tcgdex_id || ''));
    });

    const startOfYear = new Date(new Date().getFullYear(), 0, 0);
    const dayOfYear = Math.floor((Date.now() - startOfYear.getTime()) / (24 * 60 * 60 * 1000));
    return pool[dayOfYear % pool.length];
}

function renderDashboardDailyCard() {
    const el = document.getElementById('dashboard-daily-card-body');
    if (!el) return;

    const card = dashboardPickDailyCard();

    if (!card) {
        el.innerHTML = '<p class="dashboard-empty-text">Ta collection est vide</p>';
        return;
    }

    el.innerHTML = `
        <div class="dashboard-daily-card" data-card-id="${card.id}" onclick="showCardDetail(${card.id}, event)">
            <div class="dashboard-daily-card-thumb">
                ${card.image
                    ? `<img src="${escapeHtml(card.image)}" alt="${escapeHtml(card.name)}" loading="lazy" onerror="this.style.display='none'">`
                    : '<div class="no-image-placeholder thumb"><i class="ti ti-photo-off" aria-hidden="true"></i></div>'
                }
            </div>
            <div class="dashboard-daily-card-meta">
                <div class="dashboard-daily-card-name">${escapeHtml(card.name)}</div>
                ${card.series ? `<div class="dashboard-daily-card-set">${escapeHtml(card.series)}</div>` : ''}
                ${getCardValue(card) > 0 ? `<div class="dashboard-daily-card-value">${formatPrice(getCardValue(card))}</div>` : ''}
            </div>
        </div>
    `;
}

// ===== TOP HAUSSES =====

// Même période et même calcul que la variation affichée dans la bannière (dashboardUpdateHeroVariation)
async function renderDashboardTopMovers() {
    const movements = await getPriceMovements(7);
    const el = document.getElementById('dashboard-movers-body');
    if (!el) return;
    const gainers = (movements?.movers || []).filter(m => m.delta > 0).slice(0, 3);

    // Pas de hausse : etat neutre plutot que de faire disparaitre la section (evite l'impression
    // que le Dashboard est casse - meme logique que le remplisseur de Wishlist, retour 2026-09).
    if (gainers.length === 0) {
        el.innerHTML = `
            <div class="dashboard-widget-empty-compact dashboard-widget-empty-inline">
                <i class="ti ti-trending-up" aria-hidden="true"></i>
                <p class="dashboard-empty-text" style="padding:0;">${movements ? 'Aucune hausse ces 7 derniers jours' : 'Pas encore assez d\'historique de prix'}</p>
            </div>
        `;
        return;
    }

    el.innerHTML = gainers.map(m => `
        <div class="dashboard-mover-row">
            <span class="dashboard-mover-name">${escapeHtml(m.name)} <span class="dashboard-mover-number">#${escapeHtml(String(m.number))}</span></span>
            <span class="dashboard-mover-delta dashboard-positive">+${formatPrice(m.delta)}</span>
        </div>
    `).join('');
}

// ===== DERNIERES ACQUISITIONS =====

function renderDashboardAcquisitions() {
    const el = document.getElementById('dashboard-acquisitions-body');
    const cards = allCollectionCards.slice(0, 5);

    if (cards.length === 0) {
        el.innerHTML = '<p class="dashboard-empty-text">Ta collection est vide</p>';
        return;
    }

    // Fleches + points (audit design 2026-09, P2 "refonte carrousel") : remplace la scrollbar native
    // doree (heritee de la regle globale scrollbar-color, jugee brute au regard des autres composants)
    // par une navigation coherente avec le reste de l'app. Un point par carte plutot qu'un decoupage en
    // "pages" - le nombre de cartes est toujours petit (max 5, cf slice ci-dessus), donc chaque carte a
    // legitimement son propre point.
    el.innerHTML = `
        <div class="dashboard-acquisitions-carousel">
            <button type="button" class="dashboard-acquisitions-arrow dashboard-acquisitions-arrow-prev" aria-label="Acquisition précédente">
                <i class="ti ti-chevron-left" aria-hidden="true"></i>
            </button>
            <div class="dashboard-acquisitions-scroll">${cards.map(c => `
                <div class="dashboard-acquisition-card" data-card-id="${c.id}" onclick="showCardDetail(${c.id}, event)">
                    <div class="dashboard-acquisition-card-img-wrap">
                        ${c.image
                            ? `<img src="${escapeHtml(c.image)}" alt="${escapeHtml(c.name)}" loading="lazy" onerror="this.style.display='none'">`
                            : '<div class="no-image-placeholder thumb"><i class="ti ti-photo-off" aria-hidden="true"></i></div>'
                        }
                    </div>
                    <div class="dashboard-acquisition-name">${escapeHtml(c.name)}</div>
                    ${getCardValue(c) > 0 ? `<div class="dashboard-acquisition-value">${formatPrice(getCardValue(c))}</div>` : ''}
                    <div class="dashboard-acquisition-time">${dashboardRelativeTime(c.created_at)}</div>
                </div>
            `).join('')}</div>
            <button type="button" class="dashboard-acquisitions-arrow dashboard-acquisitions-arrow-next" aria-label="Acquisition suivante">
                <i class="ti ti-chevron-right" aria-hidden="true"></i>
            </button>
        </div>
        ${cards.length > 1 ? `<div class="dashboard-acquisitions-dots">${cards.map((c, i) => `
            <span class="dashboard-acquisitions-dot${i === 0 ? ' active' : ''}" data-dot-index="${i}"></span>
        `).join('')}</div>` : ''}
    `;

    const scroller = el.querySelector('.dashboard-acquisitions-scroll');
    const prevBtn = el.querySelector('.dashboard-acquisitions-arrow-prev');
    const nextBtn = el.querySelector('.dashboard-acquisitions-arrow-next');
    const dots = [...el.querySelectorAll('.dashboard-acquisitions-dot')];
    const cardEls = [...scroller.querySelectorAll('.dashboard-acquisition-card')];
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Fondu de bord (retour utilisateur design 2026-09, "le carrousel coupe les cartes sans indice
    // visuel qu'on peut glisser") : uniquement si le contenu deborde reellement - inutile et etrange
    // visuellement quand les quelques cartes tiennent deja entierement dans le widget. Recalcule a
    // chaque scroll (pas juste au rendu) pour retirer le fondu droit une fois arrive au bout, et
    // ajouter un fondu gauche symetrique des qu'on s'est deplace du debut. Sert aussi a activer/
    // desactiver les fleches et a mettre a jour le point actif.
    const updateCarouselState = () => {
        const maxScroll = scroller.scrollWidth - scroller.clientWidth;
        const atStart = scroller.scrollLeft <= 1;
        const atEnd = maxScroll <= 1 || scroller.scrollLeft >= maxScroll - 1;
        scroller.classList.toggle('has-more-right', !atEnd);
        scroller.classList.toggle('has-more-left', !atStart);
        prevBtn.disabled = atStart;
        nextBtn.disabled = atEnd;

        if (dots.length > 0) {
            let closestIndex = 0;
            let closestDist = Infinity;
            cardEls.forEach((card, i) => {
                const dist = Math.abs(cardScrollPosition(card) - scroller.scrollLeft);
                if (dist < closestDist) { closestDist = dist; closestIndex = i; }
            });
            dots.forEach((dot, i) => dot.classList.toggle('active', i === closestIndex));
        }
    };
    // .dashboard-acquisitions-scroll centre son contenu (justify-content:center) tant qu'il ne deborde
    // pas - offsetLeft seul y est donc decale d'une valeur pouvant etre negative et ne correspond pas a
    // scrollLeft. Position reelle dans l'espace scrollable = rect relatif au scroller + scrollLeft
    // courant, valable que le contenu deborde ou non.
    function cardScrollPosition(card) {
        return card.getBoundingClientRect().left - scroller.getBoundingClientRect().left + scroller.scrollLeft;
    }
    updateCarouselState();
    scroller.addEventListener('scroll', updateCarouselState, { passive: true });

    const scrollByOneCard = (direction) => {
        const card = cardEls[0];
        if (!card) return;
        const cardStep = card.getBoundingClientRect().width + 16; // largeur carte + gap (1rem)
        scroller.scrollBy({ left: direction * cardStep, behavior: reduceMotion ? 'auto' : 'smooth' });
    };
    prevBtn.addEventListener('click', () => scrollByOneCard(-1));
    nextBtn.addEventListener('click', () => scrollByOneCard(1));

    dots.forEach((dot, i) => {
        dot.addEventListener('click', () => {
            const card = cardEls[i];
            if (!card) return;
            scroller.scrollTo({ left: cardScrollPosition(card), behavior: reduceMotion ? 'auto' : 'smooth' });
        });
    });
}

// ===== A FAIRE AUJOURD'HUI =====

function renderDashboardTodo() {
    const el = document.getElementById('dashboard-todo-body');
    const items = [];

    // Heure incluse (pas seulement la date) : reprend l'info qui vivait dans le hero avant la piste
    // "fiche d'expertise" (2026-09-02, ne gardait qu'une date courte JJ/MM dans le tampon) - demandée
    // par l'utilisateur pour ne pas perdre l'heure exacte du dernier rafraîchissement.
    const lastRefresh = localStorage.getItem('lastPriceRefresh');
    const lastRefreshText = lastRefresh
        ? `Dernière mise à jour : ${new Date(lastRefresh).toLocaleDateString('fr-FR')} à ${new Date(lastRefresh).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
        : 'Jamais rafraîchi';
    items.push(`
        <div class="dashboard-todo-row" onclick="refreshAllMarketPrices()">
            <span class="dashboard-todo-icon"><i class="ti ti-refresh" aria-hidden="true"></i></span>
            <div class="dashboard-todo-text">
                <div class="dashboard-todo-title">Mettre à jour les prix du marché</div>
                <div class="dashboard-todo-sub">${lastRefreshText}</div>
            </div>
        </div>
    `);

    const best = dashboardFindBestObjective();
    if (best) {
        const pctDisplay = Math.round(best.pct * 100);
        const safeName = (best.setName || '').replace(/'/g, "\\'");
        items.push(`
            <div class="dashboard-todo-row" onclick="dashboardGoToProgressionSet('${best.setId}', '${safeName}', '${best.logoUrl}')">
                <span class="dashboard-todo-icon"><i class="ti ti-trophy" aria-hidden="true"></i></span>
                <div class="dashboard-todo-text">
                    <div class="dashboard-todo-title">Tu es à ${pctDisplay}% de la série ${escapeHtml(best.setName)}</div>
                    <div class="dashboard-todo-sub">Encore ${best.total - best.owned} carte${best.total - best.owned > 1 ? 's' : ''} pour la compléter</div>
                </div>
            </div>
        `);
    }

    el.innerHTML = items.join('');
}

// ===== WISHLIST A SURVEILLER =====

function dashboardWishlistEmptyHtml(text) {
    return `
        <div class="dashboard-widget-empty-compact">
            <i class="ti ti-star" aria-hidden="true"></i>
            <p class="dashboard-empty-text" style="padding:0;">${text}</p>
            <button class="dashboard-btn-secondary" onclick="navigateToTab('tab-wishlist')">Voir mes souhaits</button>
        </div>
    `;
}

function renderDashboardWishlist() {
    const el = document.getElementById('dashboard-wishlist-body');
    if (typeof allWishlistItems === 'undefined' || allWishlistItems.length === 0) {
        el.innerHTML = dashboardWishlistEmptyHtml('Aucune carte dans tes listes de souhaits');
        return;
    }

    const ownedTcgdexIds = new Set(allCollectionCards.filter(c => c.tcgdex_id).map(c => c.tcgdex_id));
    const availableItems = allWishlistItems.filter(i => !(i.tcgdex_id && ownedTcgdexIds.has(i.tcgdex_id)));
    // 6 -> 15 (retour utilisateur 2026-09, contenu adaptatif) : plafond de sécurité généreux, comme
    // Activité récente - dashboardTrimListToFit (plus bas) retire ce qui ne rentre pas réellement.
    const items = availableItems.slice(0, 15);

    if (items.length === 0) {
        el.innerHTML = dashboardWishlistEmptyHtml('Toutes les cartes de tes souhaits sont déjà possédées');
        return;
    }

    const rowsHtml = items.map(item => {
        const price = (typeof wishlistPriceMap !== 'undefined' && item.tcgdex_id && wishlistPriceMap[item.tcgdex_id])
            ? Number(wishlistPriceMap[item.tcgdex_id])
            : Number(item.market_value || 0);
        const priceHtml = price > 0 ? `<div class="dashboard-wishlist-price">${formatPrice(price)}</div>` : '';
        const trendHtml = item.tcgdex_id ? `<div class="dashboard-wishlist-trend" id="dashboard-wishlist-trend-${item.tcgdex_id}"></div>` : '';

        return `
        <div class="dashboard-wishlist-row" onclick="openWishlistItemDetail(${item.id}, event)">
            ${item.image
                ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" class="dashboard-wishlist-img" onerror="this.style.display='none'">`
                : '<div class="no-image-placeholder thumb"><i class="ti ti-photo-off" aria-hidden="true"></i></div>'
            }
            <div class="dashboard-wishlist-text">
                <div class="dashboard-wishlist-name">${escapeHtml(item.name)}</div>
                <div class="dashboard-wishlist-set">${escapeHtml(item.series || '')}</div>
            </div>
            <div class="dashboard-wishlist-right">
                ${priceHtml}
                ${trendHtml}
            </div>
        </div>
    `;
    }).join('');

    // Section "large" (2x la hauteur d'une section normale, cf. DASHBOARD_WIDGET_DEFS) : en dessous
    // du plafond d'affichage (6), le nombre de cartes vient de l'utilisateur lui-meme (pas juste une
    // limite d'affichage comme Activite recente, qui peut toujours puiser plus loin dans toute la
    // collection) - impossible de "juste afficher plus" s'il n'y a rien de plus a montrer. Un
    // remplisseur flex:1 comble l'espace avec une invitation plutot que du vide brut (retour
    // utilisateur 2026-09).
    const fillerHtml = availableItems.length < 6 ? `
        <div class="dashboard-widget-empty-compact dashboard-wishlist-filler">
            <i class="ti ti-star" aria-hidden="true"></i>
            <p class="dashboard-empty-text" style="padding:0;">Ajoute d'autres cartes à tes souhaits pour les suivre ici</p>
            <button class="dashboard-btn-secondary" onclick="navigateToTab('tab-add')">Trouver des cartes</button>
        </div>
    ` : '';

    el.innerHTML = rowsHtml + fillerHtml;
    dashboardTrimListToFit(el, '.dashboard-wishlist-row');

    dashboardUpdateWishlistTrends(items.filter(i => i.tcgdex_id));
}

// ===== TROUVER UN COLLECTIONNEUR =====
// Shell statique uniquement : toute la logique de recherche (debounce, requestId, requêtes
// profiles_public, rendu des résultats/états) vit dans modules/collectors.js
// (dashboardCollectorsSearchController) et est partagée avec la vue #/collectors — pas de seconde
// implémentation ici. Rebâti à chaque rafraîchissement du Dashboard comme les autres widgets (une
// recherche en cours dans ce champ est donc réinitialisée si le Dashboard se rafraîchit pendant la
// frappe, même comportement pré-existant que tous les autres widgets de cette grille).
function renderDashboardCollectorsSearch() {
    const el = document.getElementById('dashboard-collectors-body');
    if (!el) return;

    el.innerHTML = `
        <p class="dashboard-empty-subtext" style="padding:0 0 0.75rem;">Retrouve tes amis et découvre leurs collections.</p>
        <div class="input-with-icon">
            <i class="ti ti-search" aria-hidden="true"></i>
            <input type="text" id="dashboard-collectors-input" placeholder="Rechercher un pseudo ou @username" oninput="onDashboardCollectorsSearchInput()">
        </div>
        <div class="collectors-search-results dashboard-collectors-results" id="dashboard-collectors-results"></div>
    `;

    dashboardCollectorsDefaultLoader.load();
}

// Remplit après coup la variation 24h de chaque carte en wishlist (nécessite un appel réseau
// à card_price_history, cf. même pattern que dashboardUpdateHeroVariation)
async function dashboardUpdateWishlistTrends(items) {
    if (items.length === 0) return;

    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const tcgdexIds = items.map(i => i.tcgdex_id);

    const { data, error } = await fetchPriceHistory(tcgdexIds, {
        since: new Date(new Date(cutoff).getTime() - 30 * 24 * 60 * 60 * 1000).toISOString(), until: cutoff
    });

    if (error || !data) return;

    items.forEach(item => {
        const el = document.getElementById(`dashboard-wishlist-trend-${item.tcgdex_id}`);
        if (!el) return;

        const basePoint = data.find(d => d.tcgdex_id === item.tcgdex_id);
        if (!basePoint) return;

        const baseValue = Number(basePoint.market_value);
        const currentValue = (typeof wishlistPriceMap !== 'undefined' && wishlistPriceMap[item.tcgdex_id])
            ? Number(wishlistPriceMap[item.tcgdex_id])
            : Number(item.market_value || 0);
        if (!(baseValue > 0) || !(currentValue > 0)) return;

        const { trend, text } = describePriceChange(currentValue - baseValue);
        const arrow = { positive: 'ti-arrow-up', negative: 'ti-arrow-down' }[trend];
        el.className = `dashboard-wishlist-trend dashboard-${trend}`;
        el.innerHTML = `${arrow ? `<i class="ti ${arrow}" aria-hidden="true"></i> ` : ''}${text}`;
    });
}

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.renderDashboard = renderDashboard;
window.dashboardBuildSkeleton = dashboardBuildSkeleton;
window.dashboardTrimListToFit = dashboardTrimListToFit;
window.openDashboardCustomizeModal = openDashboardCustomizeModal;
window.closeDashboardCustomizeModal = closeDashboardCustomizeModal;
window.moveDashboardWidget = moveDashboardWidget;
window.dashboardHandlePointerDown = dashboardHandlePointerDown;
window.dashboardHandleWidgetHandleClick = dashboardHandleWidgetHandleClick;
window.toggleDashboardWidgetVisibility = toggleDashboardWidgetVisibility;
window.dashboardHandleResizePointerDown = dashboardHandleResizePointerDown;
window.dashboardGoToProgressionSet = dashboardGoToProgressionSet;
window.renderDashboardHero = renderDashboardHero;
window.dashboardUpdateHeroVariation = dashboardUpdateHeroVariation;
window.renderDashboardKpis = renderDashboardKpis;
window.dashboardRelativeTime = dashboardRelativeTime;
window.dashboardFindBestObjective = dashboardFindBestObjective;
window.getDashboardPinnedObjective = getDashboardPinnedObjective;
window.saveDashboardPinnedObjective = saveDashboardPinnedObjective;
window.unpinDashboardObjective = unpinDashboardObjective;
window.dashboardRerenderWidgetBody = dashboardRerenderWidgetBody;
window.dashboardWishlistEmptyHtml = dashboardWishlistEmptyHtml;
window.renderDashboardWishlist = renderDashboardWishlist;
window.dashboardUpdateWishlistTrends = dashboardUpdateWishlistTrends;
