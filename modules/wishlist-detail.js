// Fiche détail carte Wishlist - Pokémon Tracker
// Dépend de: allWishlistItems/allWishlists/wishlistPriceMap/markWishlistItemOwned/moveWishlistItem/
// deleteWishlistItem (modules/wishlist.js), allCollectionCards (tracker.js),
// escapeHtml/getCardmarketUrl/showMessage/initDatePicker (modules/utils.js)
// Etat possédé : wishlistDetailCurrentItemId,
// wishlistDetailMoveOpen, wishlistDetailBusy, wishlistDetailAcquisitionOpen, wishlistDetailAcquisitionType,
// wishlistDetailAcquisitionPrice, wishlistDetailAcquisitionDate
//
// Les actions mutantes (Je l'ai !/Déplacer/Retirer) appellent les fonctions métier existantes de
// modules/wishlist.js telles quelles (aucune requête Supabase ni règle métier changée ici). Cette
// fiche ne fait qu'orchestrer l'UI (verrou anti double-clic, panneau d'acquisition achat/booster,
// fermeture uniquement après succès réel).

let wishlistDetailCurrentItemId = null;
let wishlistDetailMoveOpen = false;
let wishlistDetailBusy = false;

// Panneau "Je l'ai !" (choix Achetée/Booster + prix + date) : wishlistDetailAcquisitionDate est la
// valeur de référence 'YYYY-MM-DD' (même convention que #card-date-added), resynchronisée depuis le
// DOM juste avant chaque appel bloquant pour survivre aux redessins (busy, échec).
let wishlistDetailAcquisitionOpen = false;
let wishlistDetailAcquisitionType = 'achat';
let wishlistDetailAcquisitionPrice = '';
let wishlistDetailAcquisitionDate = '';

function wishlistDetailTodayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Origine de la fiche Wishlist actuellement ouverte (VT3, cf roadmap technique animations premium),
// même principe minimal que cardDetailOrigin (modules/card-detail.js) : seulement l'id d'item +
// l'id du conteneur d'où le clic est parti, jamais une référence DOM gardée pendant l'ouverture - la
// carte source est retrouvée dans le DOM réel au moment de la fermeture, pas avant. Un seul wrapper
// possible ici (pas de mode Galerie/Classeur/Récap côté Wishlist), donc pas de liste à étendre.
let wishlistDetailOrigin = null;
const WISHLIST_DETAIL_ORIGIN_CONTAINER_SELECTOR = '#wishlists-container';

// VT3 (cf roadmap technique animations premium) : morph carte -> détail réutilise l'infrastructure
// VT1 (runCardDetailMorphTransition, modules/card-grid-renderer.js) telle quelle, avec un résolveur
// d'image dédié (#wishlist-detail-overlay .wishlist-detail-image, pas .modal-image comme la fiche
// carte standard) - la Wishlist garde son overlay et sa logique métier propres, seule la mécanique de
// transition est partagée. Nom de transition partagé ('card-detail-morph', inchangé dans le helper) :
// sans risque, les overlays fiche carte / fiche Wishlist ne sont jamais actifs en même temps.
function openWishlistItemDetail(itemId, event) {
    const item = allWishlistItems.find(i => i.id === itemId);
    if (!item) {
        showMessage('Cette carte n\'est plus dans tes souhaits', 'error');
        return;
    }

    const originContainer = event?.currentTarget?.closest(WISHLIST_DETAIL_ORIGIN_CONTAINER_SELECTOR);
    wishlistDetailOrigin = originContainer ? { itemId, containerId: originContainer.id } : null;

    wishlistDetailCurrentItemId = itemId;
    wishlistDetailMoveOpen = false;
    wishlistDetailBusy = false;
    wishlistDetailAcquisitionOpen = false;
    wishlistDetailAcquisitionType = 'achat';
    wishlistDetailAcquisitionPrice = '';
    wishlistDetailAcquisitionDate = wishlistDetailTodayIso();

    runCardDetailMorphTransition(
        event,
        () => {
            renderWishlistItemDetail(item);
            document.getElementById('wishlist-detail-overlay').classList.add('active');
        },
        () => document.querySelector('#wishlist-detail-overlay.active .wishlist-detail-image')
    );
}

// Retrouve la vignette source réellement VISIBLE (pas seulement présente dans le DOM - une liste
// Wishlist repliée, cf toggleWishlistSection, garde son contenu en mémoire DOM sans être visible).
// Même principe que findVisibleCardDetailSource (modules/card-detail.js) : offsetParent suffit, pas
// besoin de getComputedStyle.
function findVisibleWishlistDetailSource(containerId, itemId) {
    const container = document.getElementById(containerId);
    if (!container || container.offsetParent === null) return null;
    const el = container.querySelector(`[data-wishlist-item-id="${itemId}"]`);
    if (!el || el.offsetParent === null) return null;
    return el;
}

// ===== NAVIGATION CARTE PRECEDENTE/SUIVANTE =====
// Meme principe que la fiche collection (card-detail.js, cardDetailGetSiblingId) : la liste de reference est
// le DOM reel du conteneur d'origine, dans son ordre visuel actuel (toutes les listes de la page, de haut en
// bas), restreint aux vignettes visibles - une liste repliee garde ses vignettes dans le DOM sans qu'elles
// soient navigables. Retourne null sans origine connue (fiche ouverte hors clic de vignette) ou en bout de
// liste.
function wishlistDetailGetSiblingId(direction) {
    if (!wishlistDetailOrigin) return null;
    const container = document.getElementById(wishlistDetailOrigin.containerId);
    if (!container) return null;

    const ids = [...container.querySelectorAll('[data-wishlist-item-id]')]
        .filter(el => el.offsetParent !== null)
        .map(el => Number(el.dataset.wishlistItemId));
    const currentIndex = ids.indexOf(wishlistDetailOrigin.itemId);
    if (currentIndex === -1) return null;

    const targetIndex = currentIndex + direction;
    return (targetIndex >= 0 && targetIndex < ids.length) ? ids[targetIndex] : null;
}

function updateWishlistDetailNavButtons() {
    const prevBtn = document.getElementById('wishlist-detail-nav-prev');
    const nextBtn = document.getElementById('wishlist-detail-nav-next');
    if (!prevBtn || !nextBtn) return;

    const hasOrigin = !!wishlistDetailOrigin;
    prevBtn.classList.toggle('visible', hasOrigin);
    nextBtn.classList.toggle('visible', hasOrigin);
    prevBtn.disabled = wishlistDetailGetSiblingId(-1) == null;
    nextBtn.disabled = wishlistDetailGetSiblingId(1) == null;
}

// Pas de navigation pendant une action en cours (verrou "busy") : changer de carte en plein "Je l'ai !" ou
// "Deplacer" redessinerait la fiche d'une autre carte sous une requete encore en vol. Les panneaux ouverts
// (acquisition, deplacement) sont refermes : leur contenu ne vaut que pour la carte qu'on quitte.
function navigateWishlistDetail(direction) {
    if (wishlistDetailBusy) return;
    const targetId = wishlistDetailGetSiblingId(direction);
    if (targetId == null) return;
    const item = allWishlistItems.find(i => i.id === targetId);
    if (!item) return;

    wishlistDetailOrigin = { itemId: targetId, containerId: wishlistDetailOrigin.containerId };
    wishlistDetailCurrentItemId = targetId;
    wishlistDetailMoveOpen = false;
    wishlistDetailAcquisitionOpen = false;
    wishlistDetailAcquisitionType = 'achat';
    wishlistDetailAcquisitionPrice = '';
    wishlistDetailAcquisitionDate = wishlistDetailTodayIso();
    renderWishlistItemDetail(item);
}

// VT3 (cf roadmap technique animations premium) : fermeture symétrique à l'ouverture quand la
// vignette source est encore visible dans la liste - même principe que closeCardDetail
// (modules/card-detail.js). Si la source a disparu (liste repliée, item retiré/déplacé, recherche
// filtrée) : fermeture instantanée normale, jamais de morph forcé vers une destination inexistante.
function closeWishlistItemDetail() {
    const overlay = document.getElementById('wishlist-detail-overlay');
    if (!overlay || !overlay.classList.contains('active')) {
        wishlistDetailOrigin = null;
        return;
    }

    const finishClose = () => {
        destroyWishlistDetailAcquisitionDatePicker();
        wishlistDetailCurrentItemId = null;
        wishlistDetailMoveOpen = false;
        wishlistDetailBusy = false;
        wishlistDetailAcquisitionOpen = false;
    };

    const origin = wishlistDetailOrigin;
    wishlistDetailOrigin = null;

    const sourceEl = origin ? findVisibleWishlistDetailSource(origin.containerId, origin.itemId) : null;
    const sourceImg = sourceEl ? sourceEl.querySelector('img') : null;
    const modalImg = overlay.querySelector('.wishlist-detail-image');
    // Desactive sur mobile, symetrique a runCardDetailMorphTransition (card-grid-renderer.js) : sans
    // ce garde-fou, la fermeture (swipe ou croix) gardait le morph inverse alors que l'ouverture ne
    // l'a plus - signale par l'utilisateur ("la carte qui retourne a son emplacement" au swipe).
    const isMobile = window.matchMedia('(max-width: 768px)').matches;

    if (!window.CARD_DETAIL_MORPH_ENABLED || !sourceImg || !modalImg || typeof document.startViewTransition !== 'function' || isMobile) {
        overlay.classList.remove('active');
        finishClose();
        return;
    }

    modalImg.style.viewTransitionName = 'card-detail-morph';

    const cleanup = () => {
        modalImg.style.viewTransitionName = '';
        sourceImg.style.viewTransitionName = '';
    };

    const transition = runViewTransition('card-detail', () => {
        overlay.classList.remove('active');
        finishClose();
        modalImg.style.viewTransitionName = '';
        sourceImg.style.viewTransitionName = 'card-detail-morph';
    });

    if (!transition) {
        // reduced-motion : runViewTransition a déjà fermé l'overlay en synchrone, rien d'autre à
        // faire que de retirer les noms posés avant de le savoir.
        cleanup();
        return;
    }

    transition.finished.finally(cleanup);
}

// Redessine la fiche sur l'item courant sans la fermer/rouvrir : utilisé pour refléter un changement
// d'état purement UI (verrou "busy", panneau "Déplacer vers..." ou "Je l'ai !" ouvert/fermé) ou pour
// réafficher la fiche après un échec d'action (les données affichées peuvent avoir légèrement bougé
// entre-temps, ex. prix rafraîchi ailleurs, sans que ça pose de souci ici).
function refreshWishlistItemDetail() {
    const item = allWishlistItems.find(i => i.id === wishlistDetailCurrentItemId);
    if (!item) {
        closeWishlistItemDetail();
        return;
    }
    renderWishlistItemDetail(item);
}

function destroyWishlistDetailAcquisitionDatePicker() {
    const dateInput = document.getElementById('wishlist-detail-acquisition-date');
    if (dateInput && dateInput._flatpickr) dateInput._flatpickr.destroy();
}

// buildWishlistDetailHtml() remplace tout le innerHTML de la carte à chaque redessin : l'instance
// flatpickr précédente (si le panneau d'acquisition était ouvert) doit être détruite avant, puis
// une nouvelle instance recréée après insertion, sinon flatpickr laisse un calendrier orphelin
// attaché à document.body (il n'est pas rattaché au DOM qu'on vient de remplacer).
function renderWishlistItemDetail(item) {
    const card = document.getElementById('wishlist-detail-card');
    if (!card) return;
    destroyWishlistDetailAcquisitionDatePicker();
    card.innerHTML = buildWishlistDetailHtml(item);
    if (wishlistDetailAcquisitionOpen) {
        initDatePicker('#wishlist-detail-acquisition-date', wishlistDetailAcquisitionDate);
    }
    initHoloDetailEffect(document.getElementById('wishlist-detail-image-holo'));
    if (item.tcgdex_id) initCardPriceChart(card, item.tcgdex_id);
    applyWishlistLandingColor(card, item);
    updateWishlistDetailNavButtons();
}

// Couleur du type du Pokemon (halo, liseré, anneau et scan d'ouverture), comme la fiche collection
// (card-detail.js : getTypeAccentColor(card.type)). Le type est stocke dans wishlist.type : on le prend
// d'abord depuis cette colonne, sinon chez nous si la carte est aussi dans la collection, sinon
// dans un cache memoire, sinon on le demande a TCGdex (en arriere-plan, la fiche s'ouvre sans attendre ;
// la couleur s'applique des que connue, puis le type est enregistre en base). Repli : l'or de l'appli.
const wishlistItemTypeCache = {};

function getKnownWishlistItemType(item) {
    if (item.type && item.type !== 'N/A') return item.type;
    if (!item.tcgdex_id) return null;
    const owned = allCollectionCards.find(c => c.tcgdex_id === item.tcgdex_id && c.type && c.type !== 'N/A');
    return (owned && owned.type) || wishlistItemTypeCache[item.tcgdex_id] || null;
}

async function fetchWishlistItemType(tcgdexId) {
    try {
        const res = await fetchWithTimeout(`${API_BASE}/cards/${tcgdexId}`);
        if (!res.ok) return null;
        const data = await res.json();
        const type = Array.isArray(data.types) ? data.types.join(', ') : null;
        if (type) wishlistItemTypeCache[tcgdexId] = type;
        return type;
    } catch (e) {
        return null;
    }
}

// Ligne "Type" de la liste d'infos (meme markup que la fiche collection, card-detail.js). Vide si le type
// est inconnu : applyWishlistLandingColor() l'ajoute en tete de liste des qu'il arrive de TCGdex.
function getWishlistTypeRowHtml(type) {
    if (!type || type === 'N/A') return '';
    return `<div class="modal-meta-row wishlist-detail-type-row"><span class="modal-meta-key">${getTypesIconsHtml(type, 20)} Type</span><span class="modal-meta-val">${escapeHtml(type)}</span></div>`;
}

function applyWishlistLandingColor(card, item) {
    const apply = (type) => {
        const color = getTypeAccentColor(type);
        if (color) card.style.setProperty('--card-landing-color', color);
        else card.style.removeProperty('--card-landing-color');
    };
    const known = getKnownWishlistItemType(item);
    apply(known);
    if (known || !item.tcgdex_id) return;
    fetchWishlistItemType(item.tcgdex_id).then(type => {
        if (!type) return;
        if (wishlistDetailCurrentItemId === item.id) {
            apply(type);
            const list = card.querySelector('.modal-meta-list');
            if (list && !list.querySelector('.wishlist-detail-type-row')) {
                list.insertAdjacentHTML('afterbegin', getWishlistTypeRowHtml(type));
            }
        }
        // Enregistre le type pour ne plus avoir a le demander (colonne wishlist.type, cf migration
        // 2026-12-09_wishlist_type.sql). Echec silencieux : sans colonne ou hors ligne, on retombe
        // simplement sur le cache memoire ci-dessus.
        item.type = type;
        supabaseClient.from('wishlist').update({ type }).eq('id', item.id).then(({ error }) => {
            if (error) console.warn('Type wishlist non enregistre:', error.message);
        });
    });
}

// ===== ACTIONS =====
// Chacune : verrou anti double-clic, appel de la fonction métier existante (inchangée), puis
// fermeture uniquement si elle a retourné true. En échec (false) ou annulation (confirm refusé,
// lui aussi remonté comme false), la fiche reste ouverte et se contente de se redessiner.

function wishlistDetailOpenAcquisition() {
    if (wishlistDetailBusy) return;
    wishlistDetailAcquisitionOpen = true;
    refreshWishlistItemDetail();
}

function wishlistDetailCloseAcquisition() {
    if (wishlistDetailBusy) return;
    wishlistDetailAcquisitionOpen = false;
    refreshWishlistItemDetail();
}

function wishlistDetailSetAcquisitionType(type) {
    if (wishlistDetailBusy) return;
    wishlistDetailAcquisitionType = type;
    refreshWishlistItemDetail();
}

async function wishlistDetailConfirmAcquisition() {
    if (wishlistDetailBusy || !wishlistDetailCurrentItemId) return;

    // Resynchronise les champs saisis dans l'état avant de redessiner (busy) : sinon le prochain
    // rendu reconstruirait les inputs depuis l'état précédent et perdrait la saisie en cours.
    const priceInput = document.getElementById('wishlist-detail-acquisition-price');
    if (priceInput) wishlistDetailAcquisitionPrice = priceInput.value;
    const dateInput = document.getElementById('wishlist-detail-acquisition-date');
    if (dateInput && dateInput.value) wishlistDetailAcquisitionDate = dateInput.value;

    wishlistDetailBusy = true;
    refreshWishlistItemDetail();

    const purchasePrice = wishlistDetailAcquisitionType === 'pack'
        ? 0
        : (parseFloat(wishlistDetailAcquisitionPrice) || 0);

    const ok = await markWishlistItemOwned(wishlistDetailCurrentItemId, {
        acquisitionType: wishlistDetailAcquisitionType,
        purchasePrice,
        customDate: wishlistDetailAcquisitionDate || null
    });

    if (ok) {
        closeWishlistItemDetail();
    } else {
        wishlistDetailBusy = false;
        refreshWishlistItemDetail();
    }
}

function wishlistDetailToggleMove() {
    if (wishlistDetailBusy) return;
    wishlistDetailMoveOpen = !wishlistDetailMoveOpen;
    refreshWishlistItemDetail();
}

async function wishlistDetailMove(targetListId) {
    if (wishlistDetailBusy || !wishlistDetailCurrentItemId) return;
    wishlistDetailBusy = true;
    refreshWishlistItemDetail();

    const ok = await moveWishlistItem(wishlistDetailCurrentItemId, targetListId);

    if (ok) {
        closeWishlistItemDetail();
    } else {
        wishlistDetailBusy = false;
        refreshWishlistItemDetail();
    }
}

async function wishlistDetailRemove() {
    if (wishlistDetailBusy || !wishlistDetailCurrentItemId) return;
    wishlistDetailBusy = true;
    refreshWishlistItemDetail();

    // deleteWishlistItem gère elle-même le confirm() : un refus remonte false, comme un échec réseau —
    // dans les deux cas la fiche doit rester ouverte, donc même branchement.
    const ok = await deleteWishlistItem(wishlistDetailCurrentItemId);

    if (ok) {
        closeWishlistItemDetail();
    } else {
        wishlistDetailBusy = false;
        refreshWishlistItemDetail();
    }
}

// ===== IMAGE MANQUANTE =====

// Id de l'item dont l'image est en cours d'envoi : le redessin de la fiche affiche alors le chargement.
let wishlistDetailUploadingItemId = null;

// Même placeholder cliquable que la fiche collection (card-detail.js, getModalUploadPlaceholder).
function getWishlistUploadPlaceholder(itemId) {
    if (wishlistDetailUploadingItemId === itemId) {
        return '<div class="no-image-placeholder modal-size"><span class="loading"></span></div>';
    }
    return `<div class="no-image-placeholder modal-size upload-placeholder" onclick="document.getElementById('wishlist-upload-${itemId}').click()">
        <i class="ti ti-photo-off" aria-hidden="true"></i><br>
        <span class="upload-hint"><i class="ti ti-camera" aria-hidden="true"></i> Cliquer pour ajouter</span>
        <input type="file" id="wishlist-upload-${itemId}" accept="image/*" style="display:none" onchange="handleWishlistImageUpload(event, ${itemId})">
    </div>`;
}

async function handleWishlistImageUpload(event, itemId) {
    const file = event.target.files[0];
    const item = allWishlistItems.find(i => i.id === itemId);
    if (!file || !item || wishlistDetailBusy) return;

    wishlistDetailBusy = true;
    wishlistDetailUploadingItemId = itemId;
    refreshWishlistItemDetail();

    try {
        const publicUrl = await uploadImageToStorage(file, item.tcgdex_id);
        const { data, error } = await supabaseClient
            .from('wishlist')
            .update({ image: publicUrl })
            .eq('id', itemId)
            .select();
        if (error) throw error;
        if (!data || data.length === 0) throw new Error('Carte introuvable dans les souhaits');

        // Relu après l'attente : un rechargement des listes a pu remplacer l'objet.
        const current = allWishlistItems.find(i => i.id === itemId);
        if (current) current.image = publicUrl;
        renderWishlistsUI();
        markDashboardDirty();
        showMessage('Image ajoutée !', 'success');
    } catch (error) {
        showMessage('Erreur lors de l\'envoi de l\'image', 'error');
        console.error(error);
    } finally {
        wishlistDetailUploadingItemId = null;
        // La fiche a pu être fermée, ou rouverte sur une autre carte, pendant l'envoi.
        if (wishlistDetailCurrentItemId === itemId) {
            wishlistDetailBusy = false;
            refreshWishlistItemDetail();
        }
    }
}

// ===== RENDU =====
// Passe design : même logique, mêmes onclick, mêmes flux async — seule la composition HTML/CSS
// change. Colonne droite en 3 blocs (identité / statut wishlist / valeur+actions) séparés par de
// simples filets, pas de nouveaux cadres. Logo de série sur une ligne dédiée (logo + série/numéro).
// Les 3 boutons mutants+cardmarket partagent la même famille visuelle (fond sombre, même hauteur,
// même rayon, même bordure) et ne se distinguent que par la couleur icône/texte ; Retirer reste un
// lien isolé, pas un pavé.

function buildWishlistDetailHtml(item) {
    const list = allWishlists.find(l => l.id === item.wishlist_id);
    const owned = !!(item.tcgdex_id && allCollectionCards.some(c => c.tcgdex_id === item.tcgdex_id));
    const price = wishlistPriceMap[item.tcgdex_id] || 0;
    // P2-4 : même signal que les vignettes de liste (wishlist.js), texte complet ici où la place ne
    // manque pas — jamais affiché sur une carte déjà obtenue.
    const priceSignal = !owned ? wishlistPriceSignalMap[item.tcgdex_id] : null;
    const addedDate = item.created_at ? new Date(item.created_at).toLocaleDateString('fr-FR') : '';
    const otherLists = allWishlists.filter(l => l.id !== item.wishlist_id);
    const busy = wishlistDetailBusy;

    const imageHtml = item.image && wishlistDetailUploadingItemId !== item.id
        ? `<div class="modal-image-holo" id="wishlist-detail-image-holo">
            <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" class="modal-image wishlist-detail-image" onerror="this.closest('.modal-image-holo').outerHTML = getWishlistUploadPlaceholder(${item.id})">
            <div class="collection-card-holo-sheen"></div>
            <div class="collection-card-holo-glare"></div>
           </div>`
        : getWishlistUploadPlaceholder(item.id);

    const seriesLogoUrl = item.series_logo || getSeriesLogoUrl(item.tcgdex_id);
    const seriesSealHtml = seriesLogoUrl
        ? `<img src="${escapeHtml(seriesLogoUrl)}" class="modal-series-seal" alt="" onerror="handleSealLogoError(this)">`
        : '';

    const listHtml = list
        ? `<span class="modal-pill wishlist-detail-list-pill" style="border-color:${list.color || '#8A93A6'}66; color:${list.color || '#8A93A6'};">${list.icon || '⭐'} ${escapeHtml(list.name)}</span>`
        : '';

    const acquisitionTriggerHtml = (!owned && !wishlistDetailAcquisitionOpen) ? `
        <button class="wishlist-detail-btn wishlist-detail-btn-primary" ${busy ? 'disabled' : ''} onclick="wishlistDetailOpenAcquisition()">
            <i class="ti ti-check" aria-hidden="true"></i>
            <span>Je l'ai !</span>
        </button>
    ` : '';

    const acquisitionPanelHtml = (!owned && wishlistDetailAcquisitionOpen) ? `
        <div class="wishlist-detail-acquisition-panel">
            <div class="wishlist-detail-acquisition-header">
                <div class="wishlist-detail-acquisition-title">Mode d'acquisition</div>
                <div class="wishlist-detail-acquisition-subtitle">Comment as-tu obtenu cette carte ?</div>
            </div>

            <div class="wishlist-detail-acquisition-choice">
                <button type="button" class="wishlist-detail-acquisition-choice-btn ${wishlistDetailAcquisitionType === 'achat' ? 'active' : ''}" ${busy ? 'disabled' : ''} onclick="wishlistDetailSetAcquisitionType('achat')">
                    <i class="ti ti-shopping-bag" aria-hidden="true"></i>
                    <span class="wishlist-detail-acquisition-choice-text">
                        <span class="wishlist-detail-acquisition-choice-title">Achetée</span>
                        <span class="wishlist-detail-acquisition-choice-sub">Achat à l'unité</span>
                    </span>
                </button>
                <button type="button" class="wishlist-detail-acquisition-choice-btn ${wishlistDetailAcquisitionType === 'pack' ? 'active' : ''}" ${busy ? 'disabled' : ''} onclick="wishlistDetailSetAcquisitionType('pack')">
                    <i class="ti ti-gift" aria-hidden="true"></i>
                    <span class="wishlist-detail-acquisition-choice-text">
                        <span class="wishlist-detail-acquisition-choice-title">Sortie de booster</span>
                    </span>
                </button>
            </div>

            ${wishlistDetailAcquisitionType === 'pack'
                ? '<p class="wishlist-detail-acquisition-hint">Aucun prix d\'achat individuel ne sera enregistré.</p>'
                : `
                <div class="wishlist-detail-acquisition-field">
                    <label for="wishlist-detail-acquisition-price">Prix d'achat</label>
                    <div class="wishlist-detail-acquisition-price-wrap">
                        <input type="number" id="wishlist-detail-acquisition-price" min="0" step="0.01" placeholder="optionnel" value="${escapeHtml(wishlistDetailAcquisitionPrice)}" ${busy ? 'disabled' : ''} oninput="wishlistDetailAcquisitionPrice = this.value">
                        <span class="wishlist-detail-acquisition-price-suffix">€</span>
                    </div>
                </div>
                `
            }

            <div class="wishlist-detail-acquisition-field">
                <label for="wishlist-detail-acquisition-date">Date d'acquisition</label>
                <input type="text" id="wishlist-detail-acquisition-date" placeholder="jj/mm/aaaa" ${busy ? 'disabled' : ''}>
            </div>

            <div class="wishlist-detail-acquisition-actions">
                <button class="wishlist-detail-acquisition-back" ${busy ? 'disabled' : ''} onclick="wishlistDetailCloseAcquisition()">
                    <i class="ti ti-arrow-left" aria-hidden="true"></i>
                    <span>Retour</span>
                </button>
                <button class="wishlist-detail-btn wishlist-detail-btn-primary" ${busy ? 'disabled' : ''} onclick="wishlistDetailConfirmAcquisition()">
                    ${busy ? '<span class="loading"></span>' : '<i class="ti ti-check" aria-hidden="true"></i>'}
                    <span>Ajouter à ma collection</span>
                </button>
            </div>
        </div>
    ` : '';

    const moveButtonHtml = otherLists.length === 0
        ? `
        <button class="wishlist-detail-btn wishlist-detail-btn-move" disabled>
            <i class="ti ti-arrow-right" aria-hidden="true"></i>
            <span>Déplacer</span>
        </button>
        `
        : `
        <button class="wishlist-detail-btn wishlist-detail-btn-move ${wishlistDetailMoveOpen ? 'active' : ''}" ${busy ? 'disabled' : ''} onclick="wishlistDetailToggleMove()">
            <i class="ti ti-arrow-right" aria-hidden="true"></i>
            <span>Déplacer</span>
        </button>
        `;

    const movePanelHtml = (otherLists.length > 0 && wishlistDetailMoveOpen) ? `
        <div class="wishlist-detail-move-panel">
            ${otherLists.map(l => `
                <button class="wishlist-detail-move-option" ${busy ? 'disabled' : ''} onclick="wishlistDetailMove(${l.id})">
                    <span class="wishlist-detail-move-option-icon">${l.icon || '⭐'}</span>
                    <span>${escapeHtml(l.name)}</span>
                    ${busy ? '<span class="loading"></span>' : ''}
                </button>
            `).join('')}
            <button class="wishlist-detail-move-cancel" ${busy ? 'disabled' : ''} onclick="wishlistDetailToggleMove()">Annuler</button>
        </div>
    ` : '';

    // Fiche alignee sur celle de la collection (modules/card-detail.js, retour utilisateur 2026-12 :
    // "le meme modal pour la page collection et wants") : memes classes .modal-* donc meme CSS, meme scan
    // d'ouverture et meme cascade d'infos. Seules les actions et le panneau d'acquisition/deplacement
    // restent propres a la wishlist.
    const statusPillHtml = owned
        ? '<span class="modal-pill wishlist-detail-status-pill is-owned"><i class="ti ti-check" aria-hidden="true"></i> Déjà possédée</span>'
        : '<span class="modal-pill wishlist-detail-status-pill"><i class="ti ti-heart" aria-hidden="true"></i> Non possédée</span>';

    const actionRow = (iconStyle, titleStyle, icon, title, subtitle, attrs, danger) => `
        <button class="modal-action-row ${danger ? 'modal-action-row-danger' : ''}" ${attrs}>
            <span class="modal-action-icon" ${iconStyle}><i class="ti ${icon}" aria-hidden="true"></i></span>
            <span class="modal-action-text">
                <span class="modal-action-title" ${titleStyle}>${title}</span>
                <span class="modal-action-subtitle">${subtitle}</span>
            </span>
            <i class="ti ti-chevron-right modal-action-chevron" aria-hidden="true"></i>
        </button>`;

    const acquisitionRowHtml = (!owned && !wishlistDetailAcquisitionOpen)
        ? actionRow('style="color: var(--gold);"', 'style="color: var(--gold);"', 'ti-check', "Je l'ai !", 'Ajouter à ma collection', `${busy ? 'disabled' : ''} onclick="wishlistDetailOpenAcquisition()"`, false)
        : '';

    const moveRowHtml = actionRow('', '', 'ti-arrow-right', 'Déplacer', 'Vers une autre liste',
        otherLists.length === 0 ? 'disabled' : `${busy ? 'disabled' : ''} onclick="wishlistDetailToggleMove()"`, false)
        .replace('modal-action-row ', `modal-action-row ${wishlistDetailMoveOpen ? 'active' : ''} `);

    const cardmarketRowHtml = `
        <a href="${getCardmarketUrl(item.cardmarket_id, item.name)}" target="_blank" rel="noopener noreferrer" class="modal-action-row">
            <span class="modal-action-icon" style="color: #6bcbff;"><i class="ti ti-external-link" aria-hidden="true"></i></span>
            <span class="modal-action-text">
                <span class="modal-action-title" style="color: #6bcbff;">${item.cardmarket_id ? 'Ouvrir sur Cardmarket' : 'Chercher sur Cardmarket'}</span>
                <span class="modal-action-subtitle">Voir l'annonce correspondante</span>
            </span>
            <i class="ti ti-chevron-right modal-action-chevron" aria-hidden="true"></i>
        </a>`;

    const removeRowHtml = actionRow('', '', 'ti-trash', busy ? 'Suppression...' : 'Retirer de cette liste', 'Supprimer de tes souhaits',
        `${busy ? 'disabled' : ''} onclick="wishlistDetailRemove()"`, true);

    const actionsHtml = wishlistDetailAcquisitionOpen
        ? acquisitionPanelHtml
        : `${acquisitionRowHtml}${cardmarketRowHtml}${moveRowHtml}${movePanelHtml}${removeRowHtml}`;

    return `
        <button class="modal-close" onclick="closeWishlistItemDetail()"><i class="ti ti-x" aria-hidden="true"></i></button>
        <div class="modal-scroll">
        <div class="modal-body">
            <div class="modal-image-wrap">
                <div class="modal-stand">
                    <div class="modal-image-frame">
                        ${imageHtml}
                        ${seriesSealHtml}
                        <button class="modal-nav-btn modal-nav-prev" id="wishlist-detail-nav-prev" onclick="navigateWishlistDetail(-1)" aria-label="Carte précédente" title="Carte précédente"><i class="ti ti-chevron-left" aria-hidden="true"></i></button>
                        <button class="modal-nav-btn modal-nav-next" id="wishlist-detail-nav-next" onclick="navigateWishlistDetail(1)" aria-label="Carte suivante" title="Carte suivante"><i class="ti ti-chevron-right" aria-hidden="true"></i></button>
                        ${getCardLandingSheenHtml()}
                    </div>
                </div>
                ${item.tcgdex_id ? getCardPriceChartHtml(item.tcgdex_id) : ''}
            </div>
            <div class="modal-info">
                <div class="modal-main-col">
                    <div class="modal-title-row">
                        <div class="modal-title">${escapeHtml(item.name)}</div>
                    </div>
                    <div class="modal-subtitle">${escapeHtml(item.series)} · #${escapeHtml(item.number)}</div>

                    <div class="modal-badges">
                        ${item.rarity ? `<span class="modal-pill rarity-pill">${getRarityIconHtml(item.rarity, 14)} ${escapeHtml(item.rarity)}</span>` : ''}
                        ${statusPillHtml}
                        ${listHtml}
                    </div>

                    <div class="modal-value-block">
                        <div class="modal-value-label">Prix marché</div>
                        <div class="modal-value-row">
                            <span class="modal-price">${price > 0 ? formatPrice(price) : 'Non disponible'}</span>
                        </div>
                        ${priceSignal ? `<div class="wishlist-detail-price-signal price-signal-${priceSignal.type}"><i class="ti ti-arrow-${priceSignal.type === 'low' ? 'down' : 'up'}" aria-hidden="true"></i> ${escapeHtml(priceSignal.wording)}</div>` : ''}
                    </div>

                    <div class="modal-meta-actions-row">
                        <div class="modal-meta-list">
                            ${getWishlistTypeRowHtml(getKnownWishlistItemType(item))}
                            <div class="modal-meta-row"><span class="modal-meta-key"><i class="ti ti-calendar" aria-hidden="true"></i> Ajoutée le</span><span class="modal-meta-val">${addedDate || '—'}</span></div>
                            <div class="modal-meta-row"><span class="modal-meta-key"><i class="ti ti-hash" aria-hidden="true"></i> Numéro</span><span class="modal-meta-val">${escapeHtml(item.number)}</span></div>
                        </div>

                        <div class="modal-actions-col">
                            ${actionsHtml}
                        </div>
                    </div>
                </div>
            </div>
        </div>
        <div class="modal-disclaimer">
            <span class="modal-disclaimer-icon"><i class="ti ti-info-circle" aria-hidden="true"></i></span>
            <span class="modal-disclaimer-text">
                <span class="modal-disclaimer-title">Les prix sont fournis à titre indicatif par Cardmarket.</span>
                <span class="modal-disclaimer-sub">Mise à jour quotidienne.</span>
            </span>
        </div>
        </div>
    `;
}

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.wishlistDetailCurrentItemId = wishlistDetailCurrentItemId;
window.wishlistDetailMoveOpen = wishlistDetailMoveOpen;
window.wishlistDetailBusy = wishlistDetailBusy;
window.wishlistDetailAcquisitionOpen = wishlistDetailAcquisitionOpen;
window.wishlistDetailAcquisitionType = wishlistDetailAcquisitionType;
window.wishlistDetailAcquisitionPrice = wishlistDetailAcquisitionPrice;
window.wishlistDetailAcquisitionDate = wishlistDetailAcquisitionDate;
window.wishlistDetailTodayIso = wishlistDetailTodayIso;
window.openWishlistItemDetail = openWishlistItemDetail;
window.closeWishlistItemDetail = closeWishlistItemDetail;
window.refreshWishlistItemDetail = refreshWishlistItemDetail;
window.destroyWishlistDetailAcquisitionDatePicker = destroyWishlistDetailAcquisitionDatePicker;
window.renderWishlistItemDetail = renderWishlistItemDetail;
window.wishlistDetailOpenAcquisition = wishlistDetailOpenAcquisition;
window.wishlistDetailCloseAcquisition = wishlistDetailCloseAcquisition;
window.wishlistDetailSetAcquisitionType = wishlistDetailSetAcquisitionType;
window.wishlistDetailConfirmAcquisition = wishlistDetailConfirmAcquisition;
window.wishlistDetailToggleMove = wishlistDetailToggleMove;
window.wishlistDetailMove = wishlistDetailMove;
window.wishlistDetailRemove = wishlistDetailRemove;
window.buildWishlistDetailHtml = buildWishlistDetailHtml;
window.getWishlistUploadPlaceholder = getWishlistUploadPlaceholder;
window.handleWishlistImageUpload = handleWishlistImageUpload;
window.wishlistDetailGetSiblingId = wishlistDetailGetSiblingId;
window.updateWishlistDetailNavButtons = updateWishlistDetailNavButtons;
window.navigateWishlistDetail = navigateWishlistDetail;
window.applyWishlistLandingColor = applyWishlistLandingColor;
