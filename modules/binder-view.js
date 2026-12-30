// Vue Classeur - 3e mode d'affichage de l'onglet Collection (Phase 4, cf roadmap technique)
// Dépend de: getFilteredSortedCollection/isCollectionMobileViewport/collectionViewMode/
// getCollectionEmptyStateHtml (collection.js), renderGridCardHtml (card-grid-renderer.js)
//
// Consomme exactement getFilteredSortedCollection() (mêmes filtres/tri/recherche que Galerie/Tableau,
// aucune logique de données propre au classeur - un set filtré devient donc automatiquement un
// "classeur de set" sans code dédié). Slots réutilisent renderGridCardHtml() tel quel (audit Phase 4 :
// .collection-card n'a pas de largeur en dur, s'adapte à son conteneur .binder-slot sans modification).
//
// Desktop = vraie double-page (2 pages de 9 = 18 cartes/double-page, décision produit 2026-08-14).
// Mobile (<=768px, même seuil que isCollectionMobileViewport()) = 1 page de 2x2 = 4 cartes, jamais de
// double-page miniature.
//
// B3 (clavier) + B4 (breakpoint/swipe mobile) : setupBinderLifecycle()/teardownBinderLifecycle()
// attachent/détachent en bloc keydown (document), matchMedia 768px (recalcul pagination + toggle
// pointer), click-capture et pointer events mobiles (posés sur #collection-binder-wrapper, jamais
// document) - jamais à chaque rendu de page. Appelés depuis setCollectionView() (collection.js) à
// l'entrée/sortie du mode binder, et depuis le hook hashchange (tracker.js) à la sortie/au retour de
// tab-collection en étant en mode binder.
//
// B6 : preloadAdjacentBinderPages() précharge les images de la double-page/page adjacente (précédente
// + suivante uniquement, jamais plus loin), appelée à chaque renderBinderView(). new Image() = pas de
// DOM monté, juste le cache HTTP du navigateur alimenté en avance.
//
// La page qui tourne (au doigt sur téléphone, à la flèche ou au clavier sur ordinateur) : binder-turn.js.

// window.x plutôt que let (ticket V2 Vite, type="module") : lu/écrit uniquement dans ce fichier pour
// l'instant, mais suit la convention du projet par cohérence avec collectionDisplayLimit (collection.js).
window.binderSpreadIndex = 0;

function resetBinderPage() {
    binderSpreadIndex = 0;
}

// 18 cartes/double-page desktop (2x9), 4 cartes/page mobile (2x2) - jamais de double-page miniature
// sur mobile (décision produit 2026-08-14, cf audit §4/§6).
function getBinderSpreadSize() {
    return isCollectionMobileViewport() ? 4 : 18;
}

function getBinderPageSize() {
    return isCollectionMobileViewport() ? 4 : 9;
}

// Rend N slots (9 desktop, 4 mobile) : une carte réelle via renderGridCardHtml si disponible, sinon
// une poche vide statique (garde la structure physique du classeur sur une double-page incomplète,
// cf audit §8 - jamais compactée).
function renderBinderPageGrid(cards, slotCount) {
    let html = '';
    for (let i = 0; i < slotCount; i++) {
        const card = cards[i];
        html += card
            ? `<div class="binder-slot">${renderGridCardHtml(card, { detailFn: 'showCardDetail', imageFallback: 'upload', showAcquisitionIcon: true })}</div>`
            : '<div class="binder-slot binder-slot-empty"></div>';
    }
    return html;
}

function renderBinderView(cards) {
    const wrapper = document.getElementById('collection-binder-wrapper');
    if (!wrapper) return;

    stopBinderTurn(); // un filtre ou un tri pendant que la page tourne : on repart des nouvelles cartes

    if (cards.length === 0) {
        // Vraiment vide (nouvel utilisateur) -> même état illustré que Galerie/Tableau ; un filtre
        // sans résultat reste le texte simple existant.
        wrapper.innerHTML = allCollectionCards.length === 0
            ? getCollectionEmptyStateHtml()
            : '<div class="binder-empty-state"><i class="ti ti-search-off" aria-hidden="true"></i><p>Aucune carte trouvée</p></div>';
        return;
    }

    const mobile = isCollectionMobileViewport();
    const spreadSize = getBinderSpreadSize();
    const pageSize = getBinderPageSize();
    const totalSpreads = Math.ceil(cards.length / spreadSize);

    // Borne défensive : le nombre de cartes a pu changer (filtre) sans que binderSpreadIndex soit
    // remis à 0 depuis un autre chemin d'appel que filterAndDisplay().
    if (binderSpreadIndex >= totalSpreads) binderSpreadIndex = totalSpreads - 1;
    if (binderSpreadIndex < 0) binderSpreadIndex = 0;

    const start = binderSpreadIndex * spreadSize;

    let pagesHtml;
    if (mobile) {
        const pageCards = cards.slice(start, start + pageSize);
        pagesHtml = `
            <div class="binder-page binder-page-left">
                <div class="binder-page-grid">${renderBinderPageGrid(pageCards, pageSize)}</div>
            </div>
        `;
    } else {
        const leftCards = cards.slice(start, start + pageSize);
        const rightCards = cards.slice(start + pageSize, start + pageSize * 2);
        pagesHtml = `
            <div class="binder-page binder-page-left">
                <div class="binder-page-grid">${renderBinderPageGrid(leftCards, pageSize)}</div>
            </div>
            <div class="binder-spine"><i class="binder-ring"></i><i class="binder-ring"></i><i class="binder-ring"></i></div>
            <div class="binder-page binder-page-right">
                <div class="binder-page-grid">${renderBinderPageGrid(rightCards, pageSize)}</div>
            </div>
        `;
    }

    const indicatorLabel = getBinderIndicatorLabel(totalSpreads);

    wrapper.innerHTML = `
        <div class="binder-scene">
            <button type="button" class="binder-nav-btn binder-nav-prev" onclick="goToBinderSpread(-1)" ${binderSpreadIndex === 0 ? 'disabled' : ''} aria-label="Page précédente"><i class="ti ti-chevron-left" aria-hidden="true"></i></button>
            <div class="binder-book">
                <div class="binder-spread">${pagesHtml}</div>
            </div>
            <button type="button" class="binder-nav-btn binder-nav-next" onclick="goToBinderSpread(1)" ${binderSpreadIndex >= totalSpreads - 1 ? 'disabled' : ''} aria-label="Page suivante"><i class="ti ti-chevron-right" aria-hidden="true"></i></button>
        </div>
        <div class="binder-page-indicator">${indicatorLabel}</div>
    `;

    preloadAdjacentBinderPages(cards, spreadSize, totalSpreads);
}

// B6 : précharge silencieusement les images des double-pages/pages adjacentes (précédente + suivante),
// jamais plus loin. new Image() déclenche le fetch navigateur sans monter de DOM - aucun élément créé
// n'est jamais inséré dans le document, juste laissé au garbage collector une fois le fetch lancé (le
// cache HTTP du navigateur retient l'image, pas la référence JS). Cartes sans image (card.image absent,
// placeholder d'upload) ignorées - rien à précharger pour elles.
function preloadCardImages(cardsToPreload) {
    cardsToPreload.forEach(card => {
        if (card && card.image) new Image().src = card.image;
    });
}

function preloadAdjacentBinderPages(cards, spreadSize, totalSpreads) {
    if (binderSpreadIndex > 0) {
        const prevStart = (binderSpreadIndex - 1) * spreadSize;
        preloadCardImages(cards.slice(prevStart, prevStart + spreadSize));
    }
    if (binderSpreadIndex < totalSpreads - 1) {
        const nextStart = (binderSpreadIndex + 1) * spreadSize;
        preloadCardImages(cards.slice(nextStart, nextStart + spreadSize));
    }
}

function getBinderIndicatorLabel(totalSpreads) {
    return `${isCollectionMobileViewport() ? 'Page' : 'Double-page'} ${binderSpreadIndex + 1} sur ${totalSpreads}`;
}

// ===== Tourner la page =====
const BINDER_TURN = { duration: 600, easing: 'cubic-bezier(0.65, 0, 0.35, 1)' };
const BINDER_QUICK_TURN = { duration: 280, easing: 'cubic-bezier(0.4, 0, 0.3, 1)' };

let binderTurn = null; // le feuillet en train de tourner (createBinderTurn), ou null
let binderPendingDelta = 0; // pages demandées pendant ce temps

function stopBinderTurn() {
    binderTurn?.abort();
    binderTurn = null;
    binderPendingDelta = 0;
}

function getLastBinderSpread() {
    return Math.max(0, Math.ceil(getFilteredSortedCollection().length / getBinderSpreadSize()) - 1);
}

// Prépare le feuillet, sans le faire bouger. null si la page demandée n'existe pas.
function startBinderTurn(delta) {
    const book = document.querySelector('#collection-binder-wrapper .binder-book');
    const index = binderSpreadIndex + delta;
    if (!book || index < 0 || index > getLastBinderSpread()) return null;

    const pageSize = getBinderPageSize();
    const start = index * getBinderSpreadSize();
    const cards = getFilteredSortedCollection().slice(start, start + pageSize * 2);
    binderTurn = createBinderTurn({
        book,
        direction: Math.sign(delta),
        phone: isCollectionMobileViewport(),
        target: { index, pageSize, leftCards: cards.slice(0, pageSize), rightCards: cards.slice(pageSize) },
        onEnd: turned => {
            binderTurn = null;
            if (turned) showBinderSpread(index);
            const next = binderPendingDelta;
            binderPendingDelta = 0;
            if (next) startBinderTurn(next)?.settle(true, BINDER_QUICK_TURN);
        }
    });
    return binderTurn;
}

// Les cartes sont déjà en place : il reste les flèches, le numéro de page et les images d'à côté.
function showBinderSpread(index) {
    binderSpreadIndex = index;
    const wrapper = document.getElementById('collection-binder-wrapper');
    const last = getLastBinderSpread();
    wrapper.querySelector('.binder-nav-prev').disabled = index === 0;
    wrapper.querySelector('.binder-nav-next').disabled = index >= last;
    wrapper.querySelector('.binder-page-indicator').textContent = getBinderIndicatorLabel(last + 1);
    preloadAdjacentBinderPages(getFilteredSortedCollection(), getBinderSpreadSize(), last + 1);
}

function goToBinderSpread(delta) {
    if (binderTurn) {
        if (!binderTurn.settling) return; // la page est tenue au doigt
        // Clics rapides : la page en cours se dépêche, et la suivante saute directement à la page voulue
        const from = binderTurn.committing ? binderTurn.target.index : binderSpreadIndex;
        const wanted = from + binderPendingDelta + delta;
        if (wanted < 0 || wanted > getLastBinderSpread()) return;
        binderPendingDelta += delta;
        binderTurn.hurry();
        return;
    }

    const canAnimate = typeof Element.prototype.animate === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (canAnimate) {
        startBinderTurn(delta)?.settle(true, BINDER_TURN);
        return;
    }
    const index = binderSpreadIndex + delta;
    if (index < 0 || index > getLastBinderSpread()) return;
    binderSpreadIndex = index;
    renderBinderView(getFilteredSortedCollection());
}

// ===== B3 : clavier =====

function isEditableElement(el) {
    if (!el) return false;
    if (el.isContentEditable) return true;
    return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

function handleBinderKeydown(e) {
    if (isEditableElement(document.activeElement)) return;
    if (e.key === 'ArrowLeft') {
        goToBinderSpread(-1);
    } else if (e.key === 'ArrowRight') {
        goToBinderSpread(1);
    }
}

// ===== B4 : breakpoint (matchMedia) - remplace l'ancien listener resize permanent (B1/B2) =====
// matchMedia('change') ne se déclenche qu'au franchissement réel du seuil 768px, jamais à chaque
// pixel de redimensionnement (contrairement à un listener 'resize' debouncé) - c'est la seule chose
// qui doit faire recalculer la pagination binder, puisque la taille de page (18 vs 4 cartes) ne
// dépend que de ce seuil, pas de la largeur exacte. Même chaîne de médias que isCollectionMobileViewport()
// (collection.js) pour rester cohérent avec le reste de l'app.

// Passage 18<->4 cartes/page déterministe et simple : convertit l'index de double-page actuel en
// "position approximative dans la collection" (spread * ancienne taille de page) puis retrouve la
// nouvelle double-page qui contient cette position. Ne prétend pas retomber sur exactement les mêmes
// cartes (non demandé) - garantit seulement un index valide, jamais négatif/hors bornes (renderBinderView
// clampe de toute façon en filet de sécurité), jamais d'erreur JS.
function handleBinderBreakpointChange(e) {
    const nowMobile = e.matches;
    const oldSpreadSize = nowMobile ? 18 : 4;
    const newSpreadSize = nowMobile ? 4 : 18;
    const approxCardIndex = binderSpreadIndex * oldSpreadSize;
    binderSpreadIndex = Math.floor(approxCardIndex / newSpreadSize);

    if (nowMobile) {
        attachBinderPointerHandlers();
    } else {
        detachBinderPointerHandlers();
    }
    renderBinderView(getFilteredSortedCollection());
}

// ===== B4 : swipe (Pointer Events, posés sur le conteneur binder - jamais document) =====
// #collection-binder-wrapper est un nœud DOM stable (déclaré une fois dans index.html, jamais recréé -
// renderBinderView ne remplace que son innerHTML) : les listeners posés dessus survivent à tous les
// rendus de page suivants, aucun besoin de les ré-attacher à chaque renderBinderView().
//
// Axis-lock en 3 états (pending -> horizontal|vertical) : sous le seuil BINDER_SWIPE_INTENT_PX, on
// n'a pas encore d'avis (état 'pending', rien n'est empêché - le navigateur peut toujours décider de
// scroller). Une fois le seuil franchi, l'axe dominant est tranché UNE fois pour tout le geste ; si
// vertical, on abandonne complètement (aucun preventDefault, aucun état conservé) et le scroll natif
// reprend la main sans interférence. Seul l'état 'horizontal' appelle preventDefault (et seulement à
// partir de ce moment, jamais avant que l'axe soit tranché).
const BINDER_SWIPE_INTENT_PX = 10;

let binderSwipeState = null; // null | 'pending' | 'horizontal' | 'vertical'
let binderSwipeStartX = 0;
let binderSwipeStartY = 0;
let binderSwipePointerId = null;
let binderSwipeSpeed = 0; // pixels par milliseconde, positif vers la droite
let binderSwipeLastX = 0;
let binderSwipeLastTime = 0;
let binderSuppressNextClick = false;
let binderSuppressClickTimer = null;

function handleBinderPointerDown(e) {
    if (!e.isPrimary) return;
    if (binderTurn) {
        // Page suivante attrapée avant la fin : celle-ci se pose tout de suite. Le geste passe sur le conteneur,
        // car la carte touchée vient d'être remplacée.
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* doigt déjà levé */ }
        binderPendingDelta = 0;
        binderTurn.finishNow();
    }
    binderSwipePointerId = e.pointerId;
    binderSwipeStartX = binderSwipeLastX = e.clientX;
    binderSwipeStartY = e.clientY;
    binderSwipeLastTime = e.timeStamp;
    binderSwipeSpeed = 0;
    binderSwipeState = 'pending';
}

// Distance depuis le moment où le geste a été reconnu, pour que la page parte de zéro sous le doigt
function getBinderSwipeDistance(e) {
    const dx = e.clientX - binderSwipeStartX;
    return Math.sign(dx) * Math.max(0, Math.abs(dx) - BINDER_SWIPE_INTENT_PX);
}

function handleBinderPointerMove(e) {
    if (binderSwipeState === null || e.pointerId !== binderSwipePointerId) return;
    if (binderSwipeState === 'vertical') return; // geste déjà abandonné pour ce pointer, rien à faire

    const dx = e.clientX - binderSwipeStartX;
    const dy = e.clientY - binderSwipeStartY;

    const elapsed = e.timeStamp - binderSwipeLastTime;
    if (elapsed > 0) {
        binderSwipeSpeed = binderSwipeSpeed * 0.4 + (e.clientX - binderSwipeLastX) / elapsed * 0.6;
        binderSwipeLastX = e.clientX;
        binderSwipeLastTime = e.timeStamp;
    }

    if (binderSwipeState === 'pending') {
        if (Math.abs(dx) < BINDER_SWIPE_INTENT_PX && Math.abs(dy) < BINDER_SWIPE_INTENT_PX) return;
        binderSwipeState = Math.abs(dx) > Math.abs(dy) * 1.5 ? 'horizontal' : 'vertical';
        if (binderSwipeState === 'vertical') return;
    }

    e.preventDefault(); // uniquement atteint quand l'axe est déjà tranché horizontal
    followBinderSwipe(getBinderSwipeDistance(e));
}

function followBinderSwipe(distance) {
    if (!distance || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const direction = distance < 0 ? 1 : -1; // vers la gauche = page suivante
    if (binderTurn && binderTurn.direction !== direction) stopBinderTurn(); // le doigt est reparti de l'autre côté
    const turn = binderTurn || startBinderTurn(direction);
    turn?.moveTo(getBinderDragProgress(Math.abs(distance), turn.width, direction));
}

function handleBinderPointerUp(e) {
    if (binderSwipeState === null || e.pointerId !== binderSwipePointerId) return;

    if (binderSwipeState === 'horizontal') {
        binderSuppressNextClick = true;
        clearTimeout(binderSuppressClickTimer);
        binderSuppressClickTimer = setTimeout(() => {
            binderSuppressNextClick = false;
            binderSuppressClickTimer = null;
        }, 400);
        const dx = e.clientX - binderSwipeStartX;
        const direction = dx < 0 ? 1 : -1;
        const held = e.timeStamp - binderSwipeLastTime > 80; // doigt immobile avant de lâcher : plus d'élan
        const turns = shouldTurnBinderPage(Math.abs(dx), held ? 0 : -direction * binderSwipeSpeed);
        if (binderTurn) releaseBinderTurn(turns);
        else if (turns) goToBinderSpread(direction);
    }

    binderSwipeState = null;
    binderSwipePointerId = null;
}

// La page finit sa course, ou revient en place, d'autant plus vite qu'il lui reste peu de chemin.
function releaseBinderTurn(turns) {
    const remaining = turns ? 1 - binderTurn.progress : binderTurn.progress;
    binderTurn.settle(turns, { duration: 140 + 260 * remaining, easing: 'cubic-bezier(0.2, 0.6, 0.3, 1)' });
}

function handleBinderPointerCancel(e) {
    if (e.pointerId !== binderSwipePointerId) return;
    if (binderTurn && !binderTurn.settling) releaseBinderTurn(false);
    binderSwipeState = null;
    binderSwipePointerId = null;
}

// Capture (3e argument true) : s'exécute avant l'onclick du slot cliqué (posé en bulle par
// renderGridCardHtml), donc peut l'empêcher d'atteindre sa cible. Scopé à #collection-binder-wrapper
// uniquement - n'intercepte jamais un clic en Galerie/Tableau.
function handleBinderClickCapture(e) {
    if (binderSuppressNextClick) {
        binderSuppressNextClick = false;
        e.stopPropagation();
        e.preventDefault();
    }
}

let binderPointerHandlersAttached = false;

function attachBinderPointerHandlers() {
    if (binderPointerHandlersAttached) return;
    const wrapper = document.getElementById('collection-binder-wrapper');
    if (!wrapper) return;
    wrapper.addEventListener('pointerdown', handleBinderPointerDown);
    wrapper.addEventListener('pointermove', handleBinderPointerMove);
    wrapper.addEventListener('pointerup', handleBinderPointerUp);
    wrapper.addEventListener('pointercancel', handleBinderPointerCancel);
    binderPointerHandlersAttached = true;
}

function detachBinderPointerHandlers() {
    if (!binderPointerHandlersAttached) return;
    const wrapper = document.getElementById('collection-binder-wrapper');
    if (wrapper) {
        wrapper.removeEventListener('pointerdown', handleBinderPointerDown);
        wrapper.removeEventListener('pointermove', handleBinderPointerMove);
        wrapper.removeEventListener('pointerup', handleBinderPointerUp);
        wrapper.removeEventListener('pointercancel', handleBinderPointerCancel);
    }
    binderPointerHandlersAttached = false;
    binderSwipeState = null;
    binderSwipePointerId = null;
    clearTimeout(binderSuppressClickTimer);
    binderSuppressClickTimer = null;
    binderSuppressNextClick = false;
}

// ===== Lifecycle unifié (B3 + B4) =====
// binderKeydownHandler reste le seul indicateur d'état "lifecycle actif" (idempotence) : tout le
// reste (matchMedia, click-capture, pointer si mobile) est attaché/détaché en bloc avec lui, jamais
// indépendamment. Appelé uniquement par setCollectionView() (collection.js, entrée/sortie du mode
// binder) et par le hook hashchange (tracker.js, sortie/retour sur tab-collection en mode binder) -
// jamais à chaque rendu de page.

let binderKeydownHandler = null;
let binderMql = null;

function setupBinderLifecycle() {
    if (binderKeydownHandler) return; // déjà attaché, idempotent

    binderKeydownHandler = handleBinderKeydown;
    document.addEventListener('keydown', binderKeydownHandler);

    binderMql = window.matchMedia('(max-width: 768px)');
    binderMql.addEventListener('change', handleBinderBreakpointChange);

    const wrapper = document.getElementById('collection-binder-wrapper');
    if (wrapper) wrapper.addEventListener('click', handleBinderClickCapture, true);

    if (binderMql.matches) attachBinderPointerHandlers();
}

function teardownBinderLifecycle() {
    if (!binderKeydownHandler) return; // rien à faire, déjà démonté (ou jamais monté)

    document.removeEventListener('keydown', binderKeydownHandler);
    binderKeydownHandler = null;

    if (binderMql) {
        binderMql.removeEventListener('change', handleBinderBreakpointChange);
        binderMql = null;
    }

    const wrapper = document.getElementById('collection-binder-wrapper');
    if (wrapper) wrapper.removeEventListener('click', handleBinderClickCapture, true);

    detachBinderPointerHandlers();

    stopBinderTurn();
}

window.resetBinderPage = resetBinderPage;
window.renderBinderView = renderBinderView;
window.renderBinderPageGrid = renderBinderPageGrid;
window.goToBinderSpread = goToBinderSpread;
window.setupBinderLifecycle = setupBinderLifecycle;
window.teardownBinderLifecycle = teardownBinderLifecycle;
