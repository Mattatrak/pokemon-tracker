// ===== CONFIGURATION SUPABASE =====
// ⚠️ Seule la clé "anon public" doit être ici, jamais la clé "service_role" !
const SUPABASE_URL = 'https://mmdcpkwygqsdaqnkimwb.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1tZGNwa3d5Z3FzZGFxbmtpbXdiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQyOTA2MTYsImV4cCI6MjA5OTg2NjYxNn0.mae_gw0VWy0ep8h9FrjJj2XSdjrfeR3mW9_Nx0nIaQ0';

// "Se souvenir de moi" : route la session vers localStorage (persiste) ou sessionStorage (perdue à la
// fermeture du navigateur) selon ce flag, écrit par modules/auth-login.js avant la connexion. Flag absent =
// traité comme localStorage, pour rester compatible avec les sessions déjà persistées avant cette fonctionnalité.
const REMEMBER_ME_KEY = 'poketracker-remember-me';
const rememberAwareStorage = {
    getItem: (key) => (localStorage.getItem(REMEMBER_ME_KEY) === 'false' ? sessionStorage : localStorage).getItem(key),
    setItem: (key, value) => (localStorage.getItem(REMEMBER_ME_KEY) === 'false' ? sessionStorage : localStorage).setItem(key, value),
    removeItem: (key) => { localStorage.removeItem(key); sessionStorage.removeItem(key); }
};

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { storage: rememberAwareStorage }
});

// ===== CONFIG API TCGDEX =====
const API_BASE = 'https://api.tcgdex.net/v2/fr';
const API_EN = 'https://api.tcgdex.net/v2/en';

// ===== ETAT GLOBAL =====
// selectedCard, lastSearchResults, customPreviewImage, currentMarketValue, searchRequestId chargés depuis modules/cards.js
// customQuickAddImage, QUICKADD_DEFAULTS_KEY, getQuickAddDefaults, saveQuickAddDefaultsToStorage, openQuickAddSettingsModal,
// toggleQaSettingsPriceField, closeQuickAddSettingsModal, saveQuickAddSettings chargées depuis modules/progression.js

// window.x plutôt que let (ticket V2 Vite, type="module") : ces variables sont lues et/ou écrites
// depuis de nombreux autres fichiers (collection.js, dashboard.js, stats.js, stats-render.js,
// progression.js, wishlist.js, cards.js, card-detail.js, import-export.js, auth.js...). Une déclaration
// locale isolerait tracker.js de leurs écritures/lectures — cf audit du 2026-08-14. Toute ligne de ce
// fichier qui fait ensuite "nom = valeur"/"nom++" continue de cibler ces mêmes propriétés window.
window.allCollectionCards = [];   // Cache local de la collection chargée depuis Supabase

// ===== DASHBOARD (obsolescence) =====
// renderDashboard chargée depuis modules/dashboard.js. Marqué obsolète par refreshCollection()
// (ajout/suppression/quantité/prix) et loadWishlists() (souhaits) : pas de recalcul inutile ailleurs.
window.dashboardNeedsRefresh = true;

// Passe à true à la toute fin de init() (auth.js). Tant que c'est false, markDashboardDirty() ne
// déclenche aucun rendu immédiat : pendant le chargement initial, refreshCollection()/loadWishlists()/
// le chargement des séries appellent chacun markDashboardDirty(), et tab-dashboard est actif par
// défaut dans le HTML — sans ce garde-fou, le hero se re-rendait 2-3 fois pendant init() avec des
// données encore incomplètes (favoris pas chargés, etc.), d'où un flash visible du mauvais thème/carte
// avant l'affichage final correct.
window.appReady = false;

function markDashboardDirty() {
    dashboardNeedsRefresh = true;
    if (appReady && document.getElementById('tab-dashboard')?.classList.contains('active')) {
        renderDashboard();
    }
}
// sortColumn, sortDirection, collectionFilters, collectionViewMode chargés depuis modules/collection.js

// ===== STATISTIQUES (dirty flag) =====
// Marqué obsolète uniquement par de vraies écritures (refreshCollection() ; ajout/suppression d'un
// souhait dans modules/wishlist.js ; premier remplissage réel d'allTcgdexSeries dans
// modules/progression.js) — jamais par une simple relecture/revisite d'un autre onglet.
window.statsNeedsRefresh = true;
// Incrémenté à chaque markStatsDirty(). Permet à renderStatsCharts() (modules/stats-render.js) de
// détecter qu'une mutation a eu lieu PENDANT son propre rendu, et de rester dirty dans ce cas plutôt
// que de se marquer propre avec des données déjà périmées à l'instant où il finit.
window.statsRenderVersion = 0;
// Verrou anti-réentrance : statsNeedsRefresh reste vrai pendant toute la durée d'un rendu en cours,
// donc lui seul ne suffit pas à empêcher un second appel concurrent de démarrer un second rendu.
window.statsRenderInProgress = false;

function markStatsDirty() {
    statsNeedsRefresh = true;
    statsRenderVersion++;
}

// ===== UTILITAIRES =====
// Fonctions chargées depuis modules/utils.js : showMessage, resizeImageToBlob, resizeBlobToJpeg,
// sanitizeForPath, getTcgdexImagePath, getSeriesLogoPath, resizeImageToWebpBlob, getSeriesSymbolPath

// Fonctions chargées depuis modules/storage.js : uploadSeriesSymbolManually, uploadSeriesLogoManually,
// fetchAndUploadSeriesSymbol, fetchAndUploadSeriesLogo, checkExistingImage,
// fetchAndUploadExternalImage, uploadImageToStorage, getStoredImageFilenames, findExistingCardRow

// Fonctions chargées depuis modules/cards.js : showSearchResultsSkeleton, searchCards, displaySearchResults,
// populateSearchFilters, applySearchFilters, renderSearchResults, selectCard, showPreviewUploadPlaceholder,
// handlePreviewImageUpload, addCard

// ===== COLLECTION (Supabase Database) =====

// PostgREST plafonne toute réponse à 1000 lignes par défaut (db_max_rows) : une collection plus
// grande était donc silencieusement tronquée par le select('*') unique d'avant. Pagination par lots
// de 1000 via .range(), agrégés localement, tant qu'un lot revient plein (= il peut en rester après).
// order('id') en second critère : nécessaire pour un curseur stable quand plusieurs cartes partagent
// exactement le même created_at (tri sur created_at seul serait alors ambigu entre deux lots).
const COLLECTION_FETCH_PAGE_SIZE = 1000;

// beforeRender : au démarrage, les cartes sont lues en même temps que le profil et les favoris, mais ne sont
// affichées qu'une fois ceux-ci connus (étoiles de favoris, thème).
async function refreshCollection({ beforeRender } = {}) {
    const fetchedCards = [];
    let from = 0;

    while (true) {
        const { data, error } = await supabaseClient
            .from('cards')
            .select('*')
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(from, from + COLLECTION_FETCH_PAGE_SIZE - 1);

        if (error) {
            // Un lot intermédiaire échoue : on garde l'ancien allCollectionCards plutôt que de publier
            // une collection partielle (mieux vaut des données obsolètes qu'une collection tronquée).
            showMessage('Erreur lors du chargement de la collection', 'error');
            console.error(error);
            return false;
        }

        fetchedCards.push(...data);

        if (data.length < COLLECTION_FETCH_PAGE_SIZE) break;
        from += COLLECTION_FETCH_PAGE_SIZE;
    }

    if (beforeRender) await beforeRender;
    allCollectionCards = fetchedCards;
    window.collectionLoaded = true;
    await publishCollection();
    return true;
}

// Affiche la collection en mémoire, après un chargement complet ou une modification locale
async function publishCollection() {
    await fillMissingSeriesLogos();
    updateStats();
    pruneStaleCollectionFilters();
    filterAndDisplay();
    markDashboardDirty();
    markStatsDirty();
}

// Applique les lignes renvoyées par une écriture au lieu de relire toute la collection (audit 2026-12, lot 6).
// Rien de renvoyé (ligne disparue entre-temps, par exemple depuis un autre appareil) : rechargement complet.
async function applyCollectionChange({ saved = [], removed = [] } = {}) {
    const rows = saved.filter(Boolean);
    if (rows.length === 0 && removed.length === 0) return refreshCollection();
    allCollectionCards = mergeCollectionRows(allCollectionCards, rows, removed);
    await publishCollection();
    return true;
}

// Reporte en mémoire ce que les envois d'images en arrière-plan viennent d'écrire en base
function patchCollectionCard(rowId, fields) {
    const card = allCollectionCards.find(c => c.id === rowId);
    if (card) Object.assign(card, fields);
}

// Complète en mémoire les logos manquants avec ceux déjà stockés (auto ou uploadés manuellement),
// sans avoir à re-télécharger carte par carte
async function fillMissingSeriesLogos() {
    const missing = allCollectionCards.filter(c => !c.series_logo && c.tcgdex_id);
    if (missing.length === 0) return;

    const { data } = await supabaseClient.storage.from('card-images').list('logos', { limit: 1000 });
    if (!data) return;
    const stored = new Set(data.map(f => f.name));

    missing.forEach(card => {
        const setId = getSetIdFromTcgdexId(card.tcgdex_id);
        const filename = `${sanitizeForPath(setId)}.webp`;
        if (stored.has(filename)) {
            const { data: urlData } = supabaseClient.storage.from('card-images').getPublicUrl(`logos/${filename}`);
            card.series_logo = urlData.publicUrl;
        }
    });
}

// getStoredImageFilenames et findExistingCardRow chargées depuis modules/storage.js

// Logique partagée d'ajout/fusion d'une carte en collection (utilisée par l'onglet Ajouter ET la vignette rapide depuis Progression)
// Enregistre un ajout dans l'historique mensuel persistant (indépendant des suppressions futures)
// Ajuste (positivement ou négativement) les compteurs d'un mois donné, pour réconcilier
// l'historique quand une carte existante est modifiée (date, quantité, prix payé)
async function adjustMonthlyStatsAmount(monthKey, quantityDelta, spentDelta, valueDelta) {
    const { data: existing, error: fetchError } = await supabaseClient
        .from('monthly_summary')
        .select('*')
        .eq('month', monthKey)
        .maybeSingle();

    if (fetchError) {
        console.error('Erreur lecture historique mensuel:', fetchError);
        return;
    }

    if (existing) {
        const { error } = await supabaseClient.from('monthly_summary').update({
            cards_added: Math.max(0, Number(existing.cards_added || 0) + quantityDelta),
            total_spent: Math.max(0, Number(existing.total_spent || 0) + spentDelta),
            value_added: Math.max(0, Number(existing.value_added || 0) + valueDelta),
            updated_at: new Date().toISOString()
        }).eq('id', existing.id);
        if (error) console.error('Erreur ajustement historique mensuel:', error);
    } else if (quantityDelta > 0) {
        const { error } = await supabaseClient.from('monthly_summary').insert([{
            month: monthKey,
            cards_added: quantityDelta,
            total_spent: Math.max(0, spentDelta),
            value_added: Math.max(0, valueDelta)
        }]);
        if (error) console.error('Erreur création historique mensuel:', error);
    }
}

async function recordMonthlyStats({ quantity, purchasePrice, marketValue, cardName, date }) {
    const targetDate = date || new Date();
    const monthKey = `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, '0')}`;

    const { data: existing, error: fetchError } = await supabaseClient
        .from('monthly_summary')
        .select('*')
        .eq('month', monthKey)
        .maybeSingle();

    if (fetchError) {
        console.error('Erreur lecture historique mensuel:', fetchError);
        return;
    }

    const addedSpent = purchasePrice * quantity;
    const addedValue = marketValue * quantity;

    // Incrémente la ligne existante à partir de row (déjà lue) - factorisé car appelé à la fois pour
    // le cas normal (existing trouvé au SELECT initial) et pour le repli après conflit ci-dessous.
    const applyIncrementalUpdate = async (row) => {
        let topCardName = row.top_card_name;
        let topCardValue = Number(row.top_card_value || 0);
        if (marketValue > topCardValue) {
            topCardValue = marketValue;
            topCardName = cardName;
        }

        const { error } = await supabaseClient.from('monthly_summary').update({
            cards_added: Number(row.cards_added || 0) + quantity,
            total_spent: Number(row.total_spent || 0) + addedSpent,
            value_added: Number(row.value_added || 0) + addedValue,
            top_card_name: topCardName,
            top_card_value: topCardValue,
            updated_at: new Date().toISOString()
        }).eq('id', row.id);

        if (error) console.error('Erreur mise à jour historique mensuel:', error);
    };

    if (existing) {
        await applyIncrementalUpdate(existing);
    } else {
        const { error } = await supabaseClient.from('monthly_summary').insert([{
            month: monthKey,
            cards_added: quantity,
            total_spent: addedSpent,
            value_added: addedValue,
            top_card_name: cardName,
            top_card_value: marketValue
        }]);

        if (error && error.code === '23505') {
            // Un autre ajout concurrent (ex: deux cartes ajoutées coup sur coup le même mois, cf
            // bug remonté en usage réel) a créé la ligne entre notre SELECT et cet INSERT - on
            // bascule sur la mise à jour incrémentale au lieu d'échouer, en relisant la ligne que
            // l'autre appel vient d'écrire plutôt que d'écraser sa valeur.
            const { data: raceExisting, error: raceFetchError } = await supabaseClient
                .from('monthly_summary')
                .select('*')
                .eq('month', monthKey)
                .maybeSingle();
            if (raceFetchError || !raceExisting) {
                console.error('Erreur relecture historique mensuel après conflit:', raceFetchError);
                return;
            }
            await applyIncrementalUpdate(raceExisting);
        } else if (error) {
            console.error('Erreur création historique mensuel:', error);
        }
    }
}

// Termine l'hébergement Supabase de l'image en tâche de fond (sans bloquer l'ajout) et met à jour la ligne une fois prête
function hostImageInBackground(tcgdexUrl, tcgdexId, rowId) {
    fetchAndUploadExternalImage(tcgdexUrl, tcgdexId)
        .then(async url => {
            const { error } = await supabaseClient.from('cards').update({ image: url }).eq('id', rowId);
            if (error) console.error('Erreur mise à jour image (arrière-plan):', error);
            else patchCollectionCard(rowId, { image: url });
        })
        .catch(error => console.error('Echec hébergement image (arrière-plan):', error));
}

// Idem pour le logo/symbole de série (une fois par set, réutilisé ensuite via le cache Supabase)
function hostSeriesAssetsInBackground(card, rowId, hasLogo, hasSymbol) {
    if (!hasLogo && card.set?.logo && card.set?.id) {
        fetchAndUploadSeriesLogo(card.set.logo, card.set.id)
            .then(async url => {
                const { error } = await supabaseClient.from('cards').update({ series_logo: url }).eq('id', rowId);
                if (error) console.error('Erreur mise à jour logo (arrière-plan):', error);
                else patchCollectionCard(rowId, { series_logo: url });
            })
            .catch(error => console.error('Logo de série non récupéré (arrière-plan):', error));
    }
    if (!hasSymbol && card.set?.symbol && card.set?.id) {
        fetchAndUploadSeriesSymbol(card.set.symbol, card.set.id)
            .then(async url => {
                const { error } = await supabaseClient.from('cards').update({ series_symbol: url }).eq('id', rowId);
                if (error) console.error('Erreur mise à jour symbole (arrière-plan):', error);
                else patchCollectionCard(rowId, { series_symbol: url });
            })
            .catch(error => console.error('Symbole de set non récupéré (arrière-plan):', error));
    }
}

async function performCardAdd(card, { condition, quantity, acquisitionType, purchasePrice, customImage, customDate, finish = 'normal', manualValue = null }) {
    const name = card.name || '?';
    const series = card.set?.name || 'N/A';
    const number = card.localId || '?';

    // Image : si déjà hébergée sur Supabase (dédup rapide) on l'utilise tout de suite, sinon on part
    // sur le lien TCGdex brut pour ne pas bloquer l'ajout, et l'upload se termine en tâche de fond.
    let imageUrl = customImage || '';
    let tcgdexFallbackUrl = '';
    let imageNeedsBackgroundUpload = false;
    if (!imageUrl && card.image) {
        tcgdexFallbackUrl = `${card.image}/high.webp`;
        const existingUrl = card.id ? await checkExistingImage(card.id) : null;
        if (existingUrl) {
            imageUrl = existingUrl;
        } else {
            imageUrl = tcgdexFallbackUrl;
            imageNeedsBackgroundUpload = true;
        }
    }

    const existingRow = await findExistingCardRow(card.id, name, series, number, condition, finish);

    const marketValue = getMarketValueForFinish(card, finish);

    // Date d'acquisition : utilise la date fournie (antidatage) ou aujourd'hui par défaut
    const acquisitionDate = customDate ? new Date(customDate + 'T12:00:00') : new Date();
    const dateAddedStr = acquisitionDate.toLocaleDateString('fr-FR');

    if (existingRow) {
        const newQuantity = Number(existingRow.quantity || 1) + quantity;
        const updatePayload = { quantity: newQuantity, market_value: marketValue };
        if (manualValue > 0) updatePayload.manual_value = manualValue;
        if (!existingRow.image && imageUrl) updatePayload.image = imageUrl;
        if (!existingRow.cardmarket_id && card.pricing?.cardmarket?.idProduct) {
            updatePayload.cardmarket_id = card.pricing.cardmarket.idProduct;
        }

        // La mise à jour de la carte et l'historique mensuel sont indépendants : en parallèle
        const [updateResult] = await Promise.all([
            supabaseClient.from('cards').update(updatePayload).eq('id', existingRow.id).select(),
            recordMonthlyStats({ quantity, purchasePrice, marketValue: getCardValue({ ...existingRow, market_value: marketValue, ...(manualValue > 0 && { manual_value: manualValue }) }), cardName: name, date: acquisitionDate })
        ]);
        if (updateResult.error) throw updateResult.error;

        if (imageNeedsBackgroundUpload) hostImageInBackground(tcgdexFallbackUrl, card.id, existingRow.id);
        hostSeriesAssetsInBackground(card, existingRow.id, !!existingRow.series_logo, !!existingRow.series_symbol);

        // Simple instantané (pas de pré-remplissage, la carte existe déjà dans l'historique)
        const historyPrice = extractCardmarketPrice(card);
        if (card.id && historyPrice) {
            supabaseClient.from('card_price_history').insert([{ tcgdex_id: card.id, market_value: historyPrice }])
                .then(({ error }) => { if (error) console.error('Erreur historique prix carte:', error); });
        }

        return { merged: true, newQuantity, row: updateResult.data?.[0] };
    }

    let types = 'N/A';
    if (card.types && Array.isArray(card.types)) {
        types = card.types.join(', ');
    }

    // Idem : l'insertion de la carte et l'historique mensuel sont indépendants
    const [insertResult] = await Promise.all([
        supabaseClient.from('cards').insert([{
            name,
            series,
            number,
            type: types,
            rarity: card.rarity || 'N/A',
            condition,
            purchase_price: purchasePrice,
            market_value: marketValue,
            acquisition_type: acquisitionType,
            quantity,
            image: imageUrl,
            tcgdex_id: card.id || null,
            cardmarket_id: card.pricing?.cardmarket?.idProduct || null,
            date_added: dateAddedStr,
            created_at: acquisitionDate.toISOString(),
            finish,
            illustrator: card.illustrator || null,
            ...(manualValue > 0 && { manual_value: manualValue })
        }]).select().single(),
        recordMonthlyStats({ quantity, purchasePrice, marketValue: manualValue > 0 ? manualValue : marketValue, cardName: name, date: acquisitionDate })
    ]);
    if (insertResult.error) throw insertResult.error;

    const newRowId = insertResult.data.id;
    if (imageNeedsBackgroundUpload) hostImageInBackground(tcgdexFallbackUrl, card.id, newRowId);
    hostSeriesAssetsInBackground(card, newRowId, false, false);

    // Nouvelle carte : on pré-remplit l'historique avec les moyennes TCGdex (avg1/avg7/avg30) en plus
    // de l'instantané actuel, pour avoir un vrai repère de tendance dès le premier ajout
    const historyPrice = extractCardmarketPrice(card);
    if (card.id && historyPrice) {
        const historyRows = [{ tcgdex_id: card.id, market_value: historyPrice }];
        const cm = card.pricing?.cardmarket;
        const nowMs = Date.now();

        if (cm && typeof cm.avg1 === 'number' && cm.avg1 > 0) {
            historyRows.push({
                tcgdex_id: card.id,
                market_value: cm.avg1,
                recorded_at: new Date(nowMs - 1 * 24 * 60 * 60 * 1000).toISOString()
            });
        }
        if (cm && typeof cm.avg7 === 'number' && cm.avg7 > 0) {
            historyRows.push({
                tcgdex_id: card.id,
                market_value: cm.avg7,
                recorded_at: new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString()
            });
        }
        if (cm && typeof cm.avg30 === 'number' && cm.avg30 > 0) {
            historyRows.push({
                tcgdex_id: card.id,
                market_value: cm.avg30,
                recorded_at: new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString()
            });
        }

        supabaseClient.from('card_price_history').insert(historyRows)
            .then(({ error }) => { if (error) console.error('Erreur historique prix carte:', error); });
    }

    return { merged: false, row: insertResult.data };
}

// addCard chargée depuis modules/cards.js

// Propose d'annuler une suppression. deletedRows : les lignes renvoyées par la base au moment de la suppression.
function offerCardRestore(deletedRows) {
    const count = deletedRows?.length || 0;
    if (count === 0) return;
    showMessage(count > 1 ? `${count} cartes supprimées` : 'Carte supprimée', 'success', {
        label: 'Annuler',
        run: () => restoreDeletedCards(deletedRows)
    });
}

// Réinsère les lignes telles quelles (seul l'identifiant est nouveau) et rétablit l'historique mensuel
async function restoreDeletedCards(deletedRows) {
    const { data, error } = await supabaseClient.from('cards').insert(deletedRows.map(({ id, ...row }) => row)).select();
    if (error) {
        showMessage('Impossible d\'annuler la suppression', 'error');
        console.error('Erreur annulation de suppression:', error);
        return false;
    }

    try {
        for (const card of deletedRows) {
            if (!card.created_at) continue;
            const addedDate = new Date(card.created_at);
            const monthKey = `${addedDate.getFullYear()}-${String(addedDate.getMonth() + 1).padStart(2, '0')}`;
            const qty = Number(card.quantity || 1);
            await adjustMonthlyStatsAmount(monthKey, qty, Number(card.purchase_price || 0) * qty, getCardValue(card) * qty);
        }

        // Réponse partielle (plus de 1000 cartes) : rechargement complet
        await applyCollectionChange({ saved: data.length === deletedRows.length ? data : [] });
        await recordValueSnapshot();

        const progressionSetView = document.getElementById('progression-set-view');
        if (progressionSetView && progressionSetView.style.display === 'block') {
            renderProgressionCardsGrid();
        }
        showMessage('Suppression annulée', 'success');
    } catch (error) {
        console.error(error);
        showMessage('Carte rétablie, mais une erreur est survenue juste après - recharge la page.', 'error');
    }
    return true;
}

async function deleteCard(id) {
    if (!await showConfirmModal('Supprimer cette carte ?', 'Supprimer')) return;

    const card = allCollectionCards.find(c => c.id === id);

    const { data: deletedRows, error } = await supabaseClient.from('cards').delete().eq('id', id).select();

    if (error) {
        showMessage('Erreur lors de la suppression', 'error');
        console.error(error);
        return;
    }

    // La suppression elle-même a réussi (ci-dessus) : si la suite échoue, la carte reste supprimée
    // côté serveur mais la grille locale (allCollectionCards) resterait périmée sans le moindre
    // avertissement (retour d'audit 2026-09, "échecs silencieux sur actions async").
    try {
        // Réconcilier l'historique mensuel : une carte supprimée ne doit plus compter dans
        // "cartes ajoutées"/"valeur ajoutée" du mois où elle avait été enregistrée (même logique
        // que la réconciliation lors d'une édition, cf. modules/card-detail.js).
        if (card && card.created_at) {
            const addedDate = new Date(card.created_at);
            const monthKey = `${addedDate.getFullYear()}-${String(addedDate.getMonth() + 1).padStart(2, '0')}`;
            const qty = Number(card.quantity || 1);
            await adjustMonthlyStatsAmount(monthKey, -qty, -(Number(card.purchase_price || 0) * qty), -(getCardValue(card) * qty));
        }

        await applyCollectionChange({ removed: [id] });
        await recordValueSnapshot();

        // Si la grille de Progression est ouverte derrière la fenêtre, la rafraîchir aussi
        const progressionSetView = document.getElementById('progression-set-view');
        if (progressionSetView && progressionSetView.style.display === 'block') {
            renderProgressionCardsGrid();
        }
        offerCardRestore(deletedRows);
    } catch (error) {
        console.error(error);
        showMessage('Carte supprimée, mais une erreur est survenue juste après (rafraîchissement) - recharge la page pour être sûr que tout est à jour.', 'error');
    }
}

// Verrou par carte (pas global) : changeQuantity() lit card.quantity depuis le cache local, donc deux
// clics rapides sur +/- de la MEME carte avant la fin du premier aller-retour réseau partent tous les
// deux de la même valeur de départ et un incrément est perdu silencieusement. Les autres cartes restent
// utilisables pendant ce temps (verrou par id, pas un verrou Collection global).
const quantityChangeInProgress = new Set();

async function changeQuantity(id, delta, btn) {
    if (quantityChangeInProgress.has(id)) return; // mutation déjà en cours sur cette carte : ignorer
    quantityChangeInProgress.add(id);

    // Désactivation visuelle des deux boutons +/- de cette carte : purement cosmétique en cas de succès
    // (l'affichage est reconstruit juste après), utile surtout si l'appel échoue et que la
    // ligne n'est donc pas re-rendue.
    const stepperButtons = btn ? btn.closest('.qty-stepper')?.querySelectorAll('button') : null;
    if (stepperButtons) stepperButtons.forEach(b => b.disabled = true);

    try {
        const card = allCollectionCards.find(c => c.id === id);
        if (!card) return;

        const newQuantity = Number(card.quantity || 1) + delta;

        let change;
        let deletedRows = null;
        if (newQuantity <= 0) {
            if (!await showConfirmModal('Retirer complètement cette carte de la collection ?', 'Retirer')) return;
            const { data, error } = await supabaseClient.from('cards').delete().eq('id', id).select();
            if (error) {
                showMessage('Erreur lors de la suppression', 'error');
                console.error(error);
                return;
            }

            // Réconcilier l'historique mensuel (même logique que deleteCard)
            if (card.created_at) {
                const addedDate = new Date(card.created_at);
                const monthKey = `${addedDate.getFullYear()}-${String(addedDate.getMonth() + 1).padStart(2, '0')}`;
                const qty = Number(card.quantity || 1);
                await adjustMonthlyStatsAmount(monthKey, -qty, -(Number(card.purchase_price || 0) * qty), -(getCardValue(card) * qty));
            }
            change = { removed: [id] };
            deletedRows = data;
        } else {
            const { data, error } = await supabaseClient.from('cards').update({ quantity: newQuantity }).eq('id', id).select();
            if (error) {
                showMessage('Erreur lors de la mise à jour', 'error');
                console.error(error);
                return;
            }
            change = { saved: data };
        }

        await applyCollectionChange(change);
        await recordValueSnapshot();
        offerCardRestore(deletedRows);

        // Si la grille de Progression est ouverte derrière la fenêtre, la rafraîchir aussi
        const progressionSetView = document.getElementById('progression-set-view');
        if (progressionSetView && progressionSetView.style.display === 'block') {
            renderProgressionCardsGrid();
        }
    } finally {
        quantityChangeInProgress.delete(id);
        if (stepperButtons) stepperButtons.forEach(b => b.disabled = false);
    }
}

// updateStats, recordValueSnapshot, renderHeroValueCard chargées depuis modules/stats.js

// sortCollection, updateSortArrows, applySorting, pruneStaleCollectionFilters, getDuplicateGroupKey,
// computeDuplicateGroupTotals chargées depuis modules/collection.js

// exportCollectionToCSV, toggleCsvDropdown, closeCsvDropdown, exportFullBackupJson, handleJsonRestore,
// confirmAndProcessJsonRestore, downloadCsvTemplate, findTcgdexMatch, handleCsvImport, processCsvImportRows
// chargées depuis modules/import-export.js

// filterAndDisplay, renderCollectionTable, renderCollectionGrid
// chargées depuis modules/collection.js

// getGridNoImageHtml, renderGridCardHtml
// chargées depuis modules/card-grid-renderer.js

// showCardDetail, renderCardPriceChart, showCardEditForm, toggleEditPurchasePriceField, saveCardEdits,
// closeCardDetail, handleModalSeriesSymbolUpload, handleModalSeriesLogoUpload, getCollectionUploadPlaceholder,
// handleCollectionImageUpload chargées depuis modules/card-detail.js
// loadWishlists, toggleWishlistSection, renameWishlist, deleteWishlist, deleteWishlistItem,
// markWishlistItemOwned, renderWishlistsUI, openWishlistPicker, closeWishlistPicker, renderWishlistPicker,
// addCardToSpecificWishlist, createWishlistAndAddCard, createWishlistOnly chargées depuis modules/wishlist.js

// renderStatsCharts, formatMonthLabel, getCurrentMonthKey, loadMonthlySummaryOptions, renderMonthlySummary,
// renderStatsKpis, renderRarityChart, renderSeriesChart, renderSeriesValueChart, renderRoiSection,
// loadValueHistoryData, setValueHistoryRange, renderValueHistoryChart chargées depuis modules/stats-render.js
// Event listeners centralisés dans initEventListeners() en bas de ce fichier

// collectionViewMode, setCollectionView chargées depuis modules/collection.js

// ===== NAVIGATION =====
// generateDesktopNavigation/updateDesktopNavigation chargées depuis components/navigation/DesktopNavbar.js
// generateMobileBottomNav/updateMobileBottomNav chargées depuis components/navigation/MobileBottomNavigation.js

// Table de correspondance tabId -> classe de page.
const TAB_PAGE_MAP = {
    'tab-dashboard': 'page-dashboard',
    'tab-add': 'page-add',
    'tab-collection': 'page-collection',
    'tab-progression': 'page-progression',
    'tab-stats': 'page-statistics',
    'tab-wishlist': 'page-wishlist',
    'tab-user-profile': 'page-user-profile',
    'tab-collectors': 'page-collectors',
    'tab-admin': 'page-admin',
    'tab-changelog': 'page-changelog'
};

// Table de correspondance tabId -> route de hash. Volontairement DIFFERENTE des tabId : tab-dashboard etc.
// sont déjà des id réels d'éléments du DOM (<div id="tab-dashboard">...). Si le hash de l'URL correspondait
// à un id existant, le navigateur le traiterait comme une ancre HTML native et déclencherait un scroll
// natif vers cet élément (au clic, au retour arrière, ou au chargement direct) — d'où des routes dédiées,
// préfixées par "/", qui ne matchent aucun id du DOM.
const TAB_ROUTES = {
    'tab-dashboard': '/dashboard',
    'tab-add': '/add',
    'tab-collection': '/collection',
    'tab-progression': '/progression',
    'tab-stats': '/statistics',
    'tab-wishlist': '/wishlist',
    'tab-collectors': '/collectors',
    'tab-admin': '/admin',
    'tab-changelog': '/changelog'
};

// Mapping inverse route -> tabId, dérivé de TAB_ROUTES pour éviter de dupliquer la liste à la main.
const ROUTE_TO_TAB = Object.fromEntries(
    Object.entries(TAB_ROUTES).map(([tabId, route]) => [route, tabId])
);

// Affiche l'onglet demandé (DOM + nav), et son rendu métier (activateTabContent) sauf si activateContent
// est explicitement à false. Ne touche jamais au hash de l'URL : c'est le hashchange (ou l'appel direct au
// chargement/après appReady) qui invoque cette fonction, jamais l'inverse — le hash est la seule source de
// vérité, il n'y a qu'un seul chemin de rendu possible.
// activateContent=false sert au tout premier affichage (avant que les données Supabase soient chargées) :
// la bonne section est visible immédiatement, mais son rendu métier (renderDashboard/loadWishlists/...)
// n'a lieu qu'une seule fois, après appReady = true (voir modules/auth.js), pour ne pas tourner sur des
// données encore vides puis une seconde fois pour rien une fois les données prêtes.
// Retourne toujours une Promise (résolue immédiatement si activateContent=false ou tabId inconnu) :
// consommée par la barre de progression de navigation (cf startNavProgress/finishNavProgress plus bas)
// pour savoir quand le contenu de l'onglet a fini de se charger, pas seulement quand le shell (DOM/nav)
// a basculé. Les appelants qui ignoraient déjà la valeur de retour (la quasi-totalité) continuent de
// fonctionner à l'identique - une Promise ignorée n'est jamais une erreur.
function renderTab(tabId, { activateContent = true } = {}) {
    const targetTab = document.getElementById(tabId);
    if (!targetTab) return Promise.resolve(); // tabId inconnu ou DOM pas prêt : on ignore plutôt que planter sur classList

    // classList.remove/add cible (pas document.body.className = ..., un remplacement complet) : ce
    // dernier effaçait au passage toute classe posée ailleurs sur <body> independamment du routing -
    // notamment .pwa-installable (modules/pwa.js), qui disparaissait des la premiere navigation apres
    // le declenchement de beforeinstallprompt (bouton "Installer l'app" invisible ensuite, signale par
    // l'utilisateur, 2026-08-18).
    document.body.classList.remove(...[...document.body.classList].filter(c => c.startsWith('page-')));
    if (TAB_PAGE_MAP[tabId]) document.body.classList.add(TAB_PAGE_MAP[tabId]);
    document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active'));
    targetTab.classList.add('active');

    updateDesktopNavigation(tabId);
    updateMobileBottomNav(tabId);
    return activateContent ? activateTabContent(tabId) : Promise.resolve();
}

// Lit la route dans le hash de l'URL (ex: "#/collection" -> "/collection"), la valide dans ROUTE_TO_TAB
// et retourne le tabId correspondant, avec repli sur tab-dashboard si absent, vide, ou route inconnue.
// Cas particulier #/user/<username> (Phase 3, modules/public-profile.js) : route paramétrée, donc absente
// de ROUTE_TO_TAB par construction (table figée tabId<->route fixe) — interceptée avant ce lookup plutôt
// que d'étendre TAB_ROUTES/ROUTE_TO_TAB/navigateToTab, qui ne gèrent que des routes fixes 1:1 avec un tabId.
function getTabIdFromHash() {
    const route = window.location.hash.replace('#', '');
    if (route.startsWith('/user/')) return 'tab-user-profile';
    return Object.prototype.hasOwnProperty.call(ROUTE_TO_TAB, route) ? ROUTE_TO_TAB[route] : 'tab-dashboard';
}

// Point d'entrée pour toute navigation programmatique (widgets internes type dashboard/wishlist/stats qui
// redirigent vers un autre onglet). Normalise d'abord le tabId (repli sur tab-dashboard si inconnu), puis
// convertit ce validTabId en route et écrit le hash ; c'est le listener hashchange qui rend. Si le hash
// cible est déjà l'actuel (re-clic sur l'onglet actif), hashchange ne se déclenche pas : on rend directement
// avec ce même validTabId.
function navigateToTab(tabId) {
    const validTabId = Object.prototype.hasOwnProperty.call(TAB_ROUTES, tabId) ? tabId : 'tab-dashboard';
    const targetHash = '#' + TAB_ROUTES[validTabId];
    if (window.location.hash === targetHash) {
        renderTab(validTabId);
    } else {
        window.location.hash = targetHash;
    }
}

// VT2 (cf roadmap technique animations premium) : petit indicateur actif (.nav-active-dot, desktop
// ET mobile) qui glisse physiquement vers le nouvel onglet au lieu de disparaître/réapparaître.
// offsetParent !== null : seule visibilité réelle qui compte (desktop/mobile ne sont jamais visibles
// tous les deux à la fois, cf navigation.css, mais on vérifie plutôt que de supposer) - pas de
// media query JS dupliquée, la vérité vient du rendu réel.
function findVisibleNavActiveDot() {
    const dots = document.querySelectorAll('.nav-active-dot');
    for (const dot of dots) {
        if (dot.offsetParent !== null) return dot;
    }
    return null;
}

// Identité du bouton de nav qui porte un indicateur : href du lien pour un item standard, id pour le
// déclencheur "Plus" mobile (bouton, pas un lien). Sert uniquement à détecter si l'ancien et le
// nouvel indicateur actif désignent en réalité le MÊME bouton physique (ex: passer de Progression à
// Statistiques sur mobile allume "Plus" dans les deux cas, cf MOBILE_NAV_MORE_ACTIVE_TABS) - dans ce
// cas, pas de morph sur soi-même.
function getNavItemKey(dotEl) {
    const item = dotEl.closest('a, button');
    return item ? (item.getAttribute('href') || item.id || null) : null;
}

// Reimplementation en FLIP (First-Last-Invert-Play, pur transform CSS) apres l'abandon de la View
// Transition d'origine (2026-08-17) : celle-ci capturait un instantane plein document de la NOUVELLE
// page juste apres le rendu synchrone, et si cet instantane etait pris avant que les effets couteux
// de la page (backdrop-filter des .kpi-plaque, gradients du hero) aient fini de se composer,
// l'instantane rate (flou informe, aucun texte lisible) restait fige a l'ecran ~250-500ms - confirme
// via extraction frame-par-frame d'un enregistrement fourni par l'utilisateur. Le FLIP ci-dessous
// n'implique aucun instantane de page : il anime uniquement le petit noeud .nav-active-dot lui-meme
// via une transform CSS classique, jamais document.startViewTransition() - le bug ne peut donc pas
// se reproduire, quel que soit l'etat de composition du reste de la page.
//   First : rect de l'ancien indicateur (avant que doRenderTab() ne le detruise/recree).
//   Last  : rect du nouvel indicateur, une fois rendu a sa position finale (transform CSS deja
//           applique par navigation.css - getBoundingClientRect() renvoie la position visuelle
//           finale, transform inclus).
//   Invert: delta First-Last applique en transform inline SUPPLEMENTAIRE (compose avec la transform
//           de base lue via getComputedStyle, jamais ecrasee - navigation.css centre deja le trait
//           desktop via translateX(-50%)) - le nouvel indicateur semble alors toujours a l'ancienne
//           position, sans mouvement visible.
//   Play  : reflow force (offsetHeight) puis retour a la transform de base seule, anime par une
//           transition CSS - le navigateur interpole du delta vers 0, effet de glissement identique
//           a l'ancien VT2, sans jamais toucher au reste du DOM/de la page.
function runNavIndicatorTransition(doRenderTab) {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const oldDot = findVisibleNavActiveDot();
    if (!oldDot || reduceMotion) {
        // Pas d'indicateur actif visible actuellement (route secondaire sans entrée dédiée sur
        // desktop, ex. admin/changelog/profil public), ou reduced-motion : rien à animer.
        doRenderTab();
        return;
    }
    const oldKey = getNavItemKey(oldDot);
    const oldRect = oldDot.getBoundingClientRect();

    doRenderTab();

    const newDot = findVisibleNavActiveDot();
    if (!newDot || getNavItemKey(newDot) === oldKey) {
        // Même bouton physique déjà actif avant/après (ex. Plus sur mobile), ou aucun nouvel
        // indicateur visible (route secondaire) : aucun morph artificiel sur soi-même.
        return;
    }

    const newRect = newDot.getBoundingClientRect();
    const dx = oldRect.left - newRect.left;
    const dy = oldRect.top - newRect.top;
    if (!dx && !dy) return;

    const baseTransform = getComputedStyle(newDot).transform;
    const base = baseTransform && baseTransform !== 'none' ? baseTransform : '';

    newDot.style.transition = 'none';
    newDot.style.transform = `translate(${dx}px, ${dy}px) ${base}`;
    // Force le navigateur a peindre l'etat "invert" ci-dessus avant de programmer la transition et
    // l'etat final juste en dessous - sans ce reflow, les deux changements de style se fondraient en
    // un seul, sans aucune animation visible (piège classique du FLIP).
    void newDot.offsetHeight;
    newDot.style.transition = `transform var(--motion-duration-normal) var(--motion-ease-standard)`;
    newDot.style.transform = base;

    // Filet de securite (meme pattern que showMessage, modules/utils.js) : si transitionend ne se
    // declenche pas (transition interrompue par une navigation suivante, cas limite navigateur), le
    // nettoyage tombe quand meme apres la duree de l'animation plutot que de laisser une transform
    // inline perimee indefiniment sur le noeud.
    const cleanup = () => {
        newDot.style.transition = '';
        newDot.style.transform = '';
    };
    newDot.addEventListener('transitionend', cleanup, { once: true });
    setTimeout(cleanup, 400);
}

// VT4 (cf roadmap technique animations premium) : variante de runNavIndicatorTransition pour la
// navigation Collecteur -> profil public, avec l'avatar comme unique shared element - jamais
// l'indicateur de nav en plus (une seule View Transition par changement de route, cf audit VT4 : si
// pendingCtx existe, ce type remplace entièrement 'navigation' pour cette navigation précise, il ne
// s'ajoute pas à elle). doRenderTab() (renderTab, y compris son appel à updateDesktopNavigation/
// updateMobileBottomNav) reste appelé normalement à l'intérieur : la navbar se met bien à jour, elle
// ne bénéficie juste pas ici de son propre morph d'indicateur.
function runProfileOpenTransition(pendingCtx, doRenderTab) {
    const sourceRow = document.querySelector(`#collectors-search-results [data-collector-id="${pendingCtx.profile.id}"]`);
    const sourceAvatar = sourceRow ? sourceRow.querySelector('img.profile-avatar') : null;

    if (!sourceAvatar || sourceAvatar.offsetParent === null) {
        // Pas d'avatar réel visible (fallback initiales, ou ligne scrollée hors DOM/masquée entre le
        // clic et ce hashchange) : navigation normale, sans transition - le shell (identité déjà
        // connue) reste rendu par loadPublicProfile() indépendamment de cette animation.
        doRenderTab();
        return;
    }

    sourceAvatar.style.viewTransitionName = 'collector-profile-avatar';

    let newAvatar = null;
    const cleanup = () => {
        sourceAvatar.style.viewTransitionName = '';
        if (newAvatar) newAvatar.style.viewTransitionName = '';
    };

    const transition = runViewTransition('profile-open', () => {
        // Même règle d'unicité que VT1/VT2 : retirer le nom de la source avant de l'assigner à la
        // cible, jamais les deux en même temps dans le snapshot "new".
        sourceAvatar.style.viewTransitionName = '';
        doRenderTab();

        // Le shell (loadPublicProfile, modules/public-profile.js) rend son avatar de façon strictement
        // synchrone avant son premier await lorsque ce même pendingCtx existe encore à ce moment - il
        // est donc déjà dans le DOM ici, juste après doRenderTab().
        newAvatar = document.querySelector('#user-profile-content img.user-profile-avatar');
        if (newAvatar) {
            newAvatar.style.viewTransitionName = 'collector-profile-avatar';
        } else if (document.activeViewTransition) {
            document.activeViewTransition.skipTransition();
        }
    });

    if (!transition) {
        cleanup();
        return;
    }

    transition.finished.finally(cleanup);
}

// Seule source de rendu déclenchée par un changement d'URL : clic sur un vrai lien de nav (<a href="#/xxx">),
// bouton précédent/suivant du navigateur, ou modification manuelle de l'URL. Peut se déclencher avant que
// les données soient chargées (ex: clic pendant le chargement initial) : activateContent est conditionné à
// appReady pour ne jamais lancer activateTabContent sur des données pas encore prêtes — seul le changement
// visuel d'onglet a lieu dans ce cas, le rendu métier réel étant de toute façon rejoué après appReady = true
// (voir l'appel dans modules/auth.js). Le tout premier rendu (tracker.js, avant ce listener) et le rendu
// post-appReady (modules/auth.js) appellent renderTab() directement, jamais via ce listener : aucune
// transition 'navigation' n'a donc jamais lieu au chargement initial (pas de position OLD pertinente, cf
// roadmap animations premium VT2).
// ===== BARRE DE PROGRESSION DE NAVIGATION (retour utilisateur 2026-09, audit design) =====
// Masque la latence reseau percue lors d'un changement d'onglet (notamment Progression/Statistiques,
// dont le premier chargement declenche un ou plusieurs appels reseau) : une fine ligne doree sous la
// nav se remplit pendant le chargement plutot que de laisser la page paraitre figee entre le clic et
// l'affichage du contenu. Style "trickle" (avance jusqu'a ~72% sans jamais atteindre 100% seule, cf
// startNavProgress) : la duree reelle du chargement est inconnue a l'avance, contrairement a une
// animation classique a duree fixe. finishNavProgress() (appelee via la Promise retournee par
// renderTab -> activateTabContent) termine la course jusqu'a 100% puis s'efface - fonctionne aussi bien
// pour un chargement quasi instantane (la barre flashe et s'efface tres vite) qu'un chargement lent
// (la barre reste visible tout du long, sans jamais paraitre bloquee puisqu'elle continue d'avancer).
// Un seul noeud DOM créé paresseusement (jamais dans index.html) et reutilise a chaque navigation -
// mêmes principes que .nav-active-dot (runNavIndicatorTransition, cf plus haut).
let navProgressEl = null;
let navProgressHideTimer = null;

function getNavProgressEl() {
    if (!navProgressEl) {
        navProgressEl = document.createElement('div');
        navProgressEl.className = 'nav-progress-bar';
        document.body.appendChild(navProgressEl);
    }
    return navProgressEl;
}

function startNavProgress() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const bar = getNavProgressEl();
    clearTimeout(navProgressHideTimer);
    // Repart de 0 sans transition (sinon on verrait un retour en arriere anime si une navigation
    // precedente etait encore en cours de fondu de sortie), puis relance la transition au frame suivant
    // pour que le navigateur anime bien 0 -> 0.72, pas un saut instantane (meme piege FLIP que
    // runNavIndicatorTransition : changer transition et transform dans le meme tick les fond en un seul
    // etat, sans jamais rien animer).
    bar.style.transition = 'none';
    bar.style.opacity = '1';
    bar.style.transform = 'scaleX(0)';
    void bar.offsetWidth;
    bar.style.transition = 'transform 0.5s cubic-bezier(0.2,0,0,1)';
    bar.style.transform = 'scaleX(0.72)';
}

function finishNavProgress() {
    const bar = navProgressEl;
    if (!bar) return;
    bar.style.transition = 'transform 0.25s ease-out';
    bar.style.transform = 'scaleX(1)';
    clearTimeout(navProgressHideTimer);
    navProgressHideTimer = setTimeout(() => {
        bar.style.transition = 'opacity 0.3s ease';
        bar.style.opacity = '0';
    }, 200);
}

// Changement de page (bouton retour, geste mobile, lien) : aucune fenêtre ne doit rester posée sur la nouvelle
// page. La fenêtre d'import CSV est volontairement exclue (un import peut être en cours).
function closeWindowsOnNavigation() {
    closeCardDetail({ instant: true });
    closeWishlistItemDetail();
    closeMobileMorePanel();
    closeMobileAddPanel();
    closeCollectionFilterPicker();
    closeWishlistPicker();
    closeWishlistEditModal();
    closeConfirmModal(false);
    closeQuickAddSettingsModal();
    closeDashboardCustomizeModal();
    closeProfileModal();
    closeProfileMenu();
    closeTopMoversModal();
    closeCsvDropdown();
    closeShareImage();
    // Modules chargés à la demande : absents tant que leur page n'a pas été visitée
    if (typeof closeAdminImageUploadModal === 'function') closeAdminImageUploadModal();
    if (typeof closePublicCardDetail === 'function') closePublicCardDetail();
}

window.addEventListener('hashchange', () => {
    // Hook minimal Vue Classeur (B3, cf roadmap technique) : le DOM de tab-collection n'est jamais
    // démonté (renderTab bascule juste .active, cf renderTab ci-dessus), donc le listener clavier du
    // classeur resterait actif en arrière-plan si on ne le détache pas explicitement en quittant
    // l'onglet. Vérifié avant renderTab (qui bascule .active vers la nouvelle cible).
    const targetTabId = getTabIdFromHash();
    if (collectionViewMode === 'binder' && targetTabId !== 'tab-collection' &&
        document.getElementById('tab-collection')?.classList.contains('active')) {
        teardownBinderLifecycle();
    }

    closeWindowsOnNavigation();

    // N'affiche la barre que si le contenu va reellement etre active (appReady) : sinon (navigation
    // pendant le tout premier chargement) le shell change mais activateTabContent ne tourne pas, la
    // Promise se resoudrait immediatement et la barre ferait un flash inutile avant meme que l'app soit
    // prete.
    if (appReady === true) startNavProgress();

    const doRenderTab = () => {
        const result = renderTab(targetTabId, { activateContent: appReady === true });
        if (appReady === true) Promise.resolve(result).finally(finishNavProgress);
        return result;
    };

    // VT4 : priorité à 'profile-open' (avatar partagé) si un clic Collecteur a préparé cette
    // navigation exacte - jamais les deux transitions ('navigation' puis 'profile-open') pour un même
    // changement de route. Simple lecture (peek), ne consomme rien : seul loadPublicProfile()
    // (modules/public-profile.js) consomme réellement pendingCollectorProfileContext.
    const pendingProfileCtx = typeof getPendingCollectorProfileContext === 'function'
        ? getPendingCollectorProfileContext(window.location.hash)
        : null;

    if (pendingProfileCtx) {
        runProfileOpenTransition(pendingProfileCtx, doRenderTab);
    } else {
        runNavIndicatorTransition(doRenderTab);
    }

    // Symétrique : si on revient sur Collection alors que le classeur était le mode actif (jamais
    // réinitialisé, juste son listener détaché ci-dessus au moment de quitter), on réattache — sinon
    // les flèches resteraient silencieusement inactives après un aller-retour d'onglet. setupBinderLifecycle
    // est idempotent (cf binder-view.js), aucun risque de double-attache.
    if (targetTabId === 'tab-collection' && collectionViewMode === 'binder') {
        setupBinderLifecycle();
    }
});

// ===== ONGLETS =====

// modules/admin.js chargé à la demande (audit bundle 2026-09) : page interne jamais visitée par
// l'immense majorité des utilisateurs, le charger pour tout le monde dès le démarrage exposait en
// plus la surface des fonctions d'administration à quiconque ouvre les outils de développement, admin
// ou non. Promesse mémorisée comme ensureChartLoaded (utils.js) : une revisite de l'onglet ne
// réimporte pas le module.
let adminModuleLoadPromise = null;
function ensureAdminModuleLoaded() {
    if (!adminModuleLoadPromise) adminModuleLoadPromise = import('./modules/admin.js');
    return adminModuleLoadPromise;
}

// Même traitement pour le profil public d'un collectionneur (audit bundle 2026-09) : visité par une
// minorité d'utilisateurs (uniquement via "Voir le profil" depuis Collecteurs), jamais depuis le
// Dashboard/Collection/etc au quotidien. collector-match.js n'est utilisé QUE par public-profile.js
// (vérifié : aucune autre référence dans le projet) - les deux modules partagent donc le même import()
// pour rester chargés/déchargés ensemble.
let publicProfileModuleLoadPromise = null;
function ensurePublicProfileModuleLoaded() {
    if (!publicProfileModuleLoadPromise) {
        publicProfileModuleLoadPromise = Promise.all([
            import('./modules/collector-match.js'),
            import('./modules/public-profile.js')
        ]);
    }
    return publicProfileModuleLoadPromise;
}

// Rendu paresseux propre à un onglet, extrait de switchTab pour être réutilisable sans évènement de
// clic (ex: boutons de navigation internes au Dashboard)
// pending[] (retour utilisateur 2026-09, audit design) : collecte les promesses des chargements
// réellement déclenchés pour CET onglet, retournées via Promise.allSettled - consommé par
// startNavProgress/finishNavProgress (barre de progression de navigation, plus bas) pour savoir quand
// masquer la barre. allSettled (jamais Promise.all) : un chargement en échec (réseau coupé, etc.) ne
// doit jamais laisser la barre bloquée indéfiniment à mi-course - chaque appelant gère déjà ses propres
// erreurs (showMessage), ce n'est pas le rôle de la barre de les re-signaler.
function activateTabContent(tabId) {
    const pending = [];

    if (tabId === 'tab-dashboard') {
        pending.push(renderDashboard());
    }

    // Chart.js a besoin que le canvas soit visible pour bien se dimensionner : on redessine à l'ouverture.
    // renderHeroValueCard() (sparkline/valeur/fluctuation du hero Stats) vivait avant dans init()
    // (auth.js), appelee sans condition a CHAQUE connexion quel que soit l'onglet de depart - deplacee
    // ici (perf, audit bundle 2026-09-01) pour ne s'executer qu'a la premiere vraie visite de cet
    // onglet, et charger Chart.js seulement si necessaire (cf ensureChartLoaded, utils.js).
    if (tabId === 'tab-stats') {
        pending.push(renderStatsCharts());
        pending.push(renderHeroValueCard());
    }

    if (tabId === 'tab-progression') {
        if (currentProgressionSetId && document.getElementById('progression-set-view').style.display === 'block') {
            pending.push(renderProgressionCardsGrid());
        } else {
            pending.push(loadSeriesProgress());
        }
    }

    // WISHLIST_RELOAD_STALE_MS (15s) : evite de reconstruire toute la grille (loadWishlists() ->
    // renderWishlistsUI() -> innerHTML complet) a chaque simple visite de l'onglet quand les donnees
    // viennent deja d'etre chargees - cause du scintillement de la grille signale par l'utilisateur
    // en arrivant sur Souhaits (nouveaux noeuds DOM pour des cartes visuellement identiques). Les
    // rafraichissements apres une vraie mutation (wishlist.js) restent toujours a jour : ils appellent
    // loadWishlists() directement, jamais via ce garde-fou.
    if (tabId === 'tab-wishlist' && (typeof wishlistLastLoadedAt === 'undefined' || Date.now() - wishlistLastLoadedAt >= WISHLIST_RELOAD_STALE_MS)) {
        pending.push(loadWishlists());
    }

    if (tabId === 'tab-user-profile') {
        pending.push(ensurePublicProfileModuleLoaded().then(() => loadPublicProfile(getUsernameFromHash())));
    }

    if (tabId === 'tab-collectors') {
        pending.push(resetCollectorsSearchView());
    }

    if (tabId === 'tab-admin') {
        pending.push(ensureAdminModuleLoaded().then(() => renderAdminGate()));
    }

    if (tabId === 'tab-changelog') {
        renderChangelogPage();
    }

    // #card-date-added est un champ statique d'index.html (pas reconstruit a chaque visite, contrairement
    // aux champs de date dans des modales) : initDatePicker() (flatpickr) ne doit tourner qu'une seule
    // fois sur ce noeud, sinon chaque revisite de l'onglet empile une nouvelle instance flatpickr par
    // dessus les precedentes. Deplace ici depuis init() (auth.js, perf - audit bundle 2026-09-01) pour ne
    // charger Flatpickr qu'a la premiere visite reelle de cet onglet, pas a chaque connexion.
    if (tabId === 'tab-add') {
        const dateInput = document.getElementById('card-date-added');
        if (dateInput && !dateInput.dataset.datepickerInit) {
            dateInput.dataset.datepickerInit = 'true';
            initDatePicker('#card-date-added');
        }

        // Rafraichit le panneau "Pret a chercher" avec les recherches recentes les plus a jour
        // (retour utilisateur 2026-09) : le bloc statique d'index.html ne peut connaitre le
        // localStorage qu'au moment du rendu JS, pas a l'ecriture du HTML - sans ce refresh, la
        // toute premiere visite de l'onglet dans une nouvelle session afficherait encore les exemples
        // fixes meme si l'utilisateur a deja un historique de recherches. Uniquement si aucune
        // recherche n'est en cours (input vide) : ne doit jamais ecraser de vrais resultats affiches.
        if (!document.getElementById('card-search').value.trim()) {
            document.getElementById('search-results').innerHTML = catalogueSearchReadyHtml();
        }
    }

    return Promise.allSettled(pending);
}

// ===== INITIALISATION =====
// ===== RAFRAICHISSEMENT DES PRIX MARCHE =====

// Verrou de réentrance : refreshAllMarketPrices() est déclenchable à la fois automatiquement au
// login (modules/auth.js, non attendue) et manuellement depuis le todo du Dashboard (modules/
// dashboard.js). Sans ce verrou, deux exécutions concurrentes dupliquent card_price_history et
// s'écrasent mutuellement sur localStorage (lastPriceMovers/lastPriceRefresh).
let marketPriceRefreshInProgress = false;

async function refreshAllMarketPrices() {
    if (marketPriceRefreshInProgress) {
        showMessage('Rafraîchissement des prix déjà en cours...', 'success');
        return;
    }
    marketPriceRefreshInProgress = true;

    try {
        await refreshAllMarketPricesInternal();
    } finally {
        marketPriceRefreshInProgress = false;
    }
}

// Dates des points d'historique des cartes demandées, par paquets (limite de 1000 lignes par réponse).
// column/limit bornent la période ('gte' = depuis, 'lt' = avant). null si la lecture échoue : mieux vaut ne
// rien ajouter que créer des doublons.
async function fetchPriceHistoryDates(ids, bound, limit) {
    const rows = [];
    for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        for (let from = 0; ; from += 1000) {
            const { data, error } = await supabaseClient
                .from('card_price_history')
                .select('tcgdex_id, recorded_at')
                .in('tcgdex_id', chunk)
                [bound]('recorded_at', limit)
                .order('id')
                .range(from, from + 999);
            if (error) {
                console.error('Erreur lecture historique prix:', error);
                return null;
            }
            rows.push(...data);
            if (data.length < 1000) break;
        }
    }
    return rows;
}

async function refreshAllMarketPricesInternal() {
    const cardsWithId = allCollectionCards.filter(c => c.tcgdex_id);
    if (cardsWithId.length === 0) {
        showMessage('Aucune carte avec un identifiant TCGdex à rafraîchir', 'error');
        return;
    }

    const uniqueIds = [...new Set(cardsWithId.map(c => c.tcgdex_id))];
    const priceMap = {};   // prix de la version normale (historique partagé), par tcgdex_id
    const cardDataMap = {}; // détail TCGdex, pour le prix propre à chaque finition
    const pricingDetailMap = {};
    const setInfoMap = {};
    let fetchFailures = 0;

    // Traiter par lots de 5 pour ne pas surcharger l'API
    const batchSize = 5;
    for (let i = 0; i < uniqueIds.length; i += batchSize) {
        const batch = uniqueIds.slice(i, i + batchSize);
        await Promise.all(batch.map(async (id) => {
            try {
                let response = await fetchWithTimeout(`${API_BASE}/cards/${id}`);
                let data = await response.json();
                if (!data || data.status) {
                    const enResponse = await fetchWithTimeout(`${API_EN}/cards/${id}`);
                    data = await enResponse.json();
                }
                if (!data || data.status) {
                    fetchFailures++;
                    return;
                }
                // Pas de prix exploitable : on n'ecrit RIEN pour cette carte (l'ancienne valeur est conservee),
                // mais le set (logo/symbole) reste utilisable plus bas.
                const price = extractCardmarketPrice(data);
                if (price !== null) priceMap[id] = price;
                cardDataMap[id] = data;
                pricingDetailMap[id] = data?.pricing?.cardmarket || null;
                setInfoMap[id] = data?.set || null;
            } catch (error) {
                fetchFailures++;
                console.error(`Erreur récupération prix pour ${id}:`, error);
            }
        }));
    }

    // Mettre à jour chaque carte concernée en base, en capturant les variations au passage
    // Chaque finition a son prix : une reverse ne vaut pas le prix de la version normale
    const finishOf = (c) => c.finish || 'normal';
    const priceFor = (c) => extractCardmarketPrice(cardDataMap[c.tcgdex_id], finishOf(c));
    const relevantCards = cardsWithId.filter(c => priceFor(c) !== null);
    const movers = [];
    const changes = new Map(); // une écriture par couple carte/finition dont le prix a changé

    relevantCards.forEach(c => {
        const oldValue = Number(c.market_value || 0);
        const newValue = priceFor(c);
        const delta = newValue - oldValue;
        if (Math.abs(delta) <= 0.001) return;
        changes.set(`${c.tcgdex_id}|${finishOf(c)}`, { id: c.tcgdex_id, finish: finishOf(c), price: newValue });
        // oldValue 0 = prix encore inconnu : le premier prix reel n'est pas une "hausse"
        if (oldValue > 0) movers.push({ name: c.name, number: c.number, oldValue, newValue, delta });
    });

    // N'écrire que les prix qui ont changé, 5 à la fois (audit 2026-12, lot 6)
    const pending = [...changes.values()];
    for (let i = 0; i < pending.length; i += batchSize) {
        await Promise.all(pending.slice(i, i + batchSize).map(async ({ id, finish, price }) => {
            const query = supabaseClient.from('cards').update({ market_value: price }).eq('tcgdex_id', id);
            const { error } = await (finish === 'normal' ? query.or('finish.is.null,finish.eq.normal') : query.eq('finish', finish));
            if (error) console.error('Erreur mise à jour du prix:', error);
        }));
    }

    // Enregistrer un instantané d'historique par carte unique (pas par ligne, pour éviter les doublons)
    const historyInserts = uniqueIds
        .filter(id => priceMap[id] !== undefined)
        .map(id => ({ tcgdex_id: id, market_value: priceMap[id] }));
    if (historyInserts.length > 0) {
        const { error: historyError } = await supabaseClient.from('card_price_history').insert(historyInserts);
        if (historyError) console.error('Erreur historique prix par carte:', historyError);
    }

    // Enrichir l'historique (avg1/avg7/avg30) des cartes qui en ont besoin : une lecture groupée et un seul ajout
    // Les 14 derniers jours suffisent presque toujours ; le reste n'est lu que pour les cartes sans point ancien
    // sur cette période (cartes récentes, ou interruption des rafraîchissements)
    const pricedIds = Object.keys(pricingDetailMap);
    const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const sixDaysAgo = Date.now() - 6 * 24 * 60 * 60 * 1000;
    const recentRows = await fetchPriceHistoryDates(pricedIds, 'gte', twoWeeksAgo);
    const covered = new Set((recentRows || []).filter(r => new Date(r.recorded_at).getTime() <= sixDaysAgo).map(r => r.tcgdex_id));
    const olderRows = recentRows && await fetchPriceHistoryDates(pricedIds.filter(id => !covered.has(id)), 'lt', twoWeeksAgo);
    const historyRows = olderRows && recentRows.concat(olderRows);
    if (historyRows) {
        const backfillRows = planHistoryBackfill(pricingDetailMap, historyRows);
        for (let i = 0; i < backfillRows.length; i += 500) {
            const { error } = await supabaseClient.from('card_price_history').insert(backfillRows.slice(i, i + 500));
            if (error) console.error('Erreur enrichissement historique prix:', error);
        }
    }

    // Rattraper le logo et le symbole de série pour les cartes qui n'en ont pas encore (ex: ajoutées
    // avant l'introduction de ces fonctionnalités) - en réutilisant les détails déjà récupérés ci-dessus
    await Promise.all(uniqueIds.map(async (id) => {
        const setInfo = setInfoMap[id];
        if (!setInfo) return;

        const rowsForThisCard = allCollectionCards.filter(c => c.tcgdex_id === id);
        const missingLogo = rowsForThisCard.some(c => !c.series_logo) && setInfo.logo;
        const missingSymbol = rowsForThisCard.some(c => !c.series_symbol) && setInfo.symbol;
        if (!missingLogo && !missingSymbol) return;

        const updatePayload = {};
        if (missingLogo) {
            try {
                updatePayload.series_logo = await fetchAndUploadSeriesLogo(setInfo.logo, setInfo.id);
            } catch (error) {
                console.error('Rattrapage logo échoué:', error);
            }
        }
        if (missingSymbol) {
            try {
                updatePayload.series_symbol = await fetchAndUploadSeriesSymbol(setInfo.symbol, setInfo.id);
            } catch (error) {
                console.error('Rattrapage symbole échoué:', error);
            }
        }

        if (Object.keys(updatePayload).length > 0) {
            const { error } = await supabaseClient.from('cards').update(updatePayload).eq('tcgdex_id', id);
            if (error) console.error('Erreur mise à jour logo/symbole:', error);
        }
    }));

    // Dédupliquer par carte (une même carte peut avoir plusieurs lignes selon l'état)
    const moversByKey = {};
    movers.forEach(m => {
        const key = `${m.name}-${m.number}`;
        if (!moversByKey[key] || Math.abs(m.delta) > Math.abs(moversByKey[key].delta)) {
            moversByKey[key] = m;
        }
    });
    localStorage.setItem('lastPriceMovers', JSON.stringify(Object.values(moversByKey)));

    localStorage.setItem('lastPriceRefresh', new Date().toISOString());

    const keptCount = uniqueIds.length - Object.keys(priceMap).length;
    if (fetchFailures > 0) {
        showMessage(`Prix mis à jour, ${fetchFailures} carte${fetchFailures > 1 ? 's' : ''} en échec (ancienne valeur conservée)`, 'error');
    } else if (keptCount > 0) {
        showMessage(`Prix mis à jour (${keptCount} carte${keptCount > 1 ? 's' : ''} sans prix : valeur conservée)`, 'success');
    } else {
        showMessage('Prix du marché mis à jour !', 'success');
    }
    await refreshCollection();
    await recordValueSnapshot();
    renderPriceMovers();
}

function renderPriceMovers() {
    const container = document.getElementById('price-movers-section');
    if (!container) return;

    const stored = localStorage.getItem('lastPriceMovers');
    if (!stored) {
        container.innerHTML = `
            <div class="stx-movers-empty">
                <i class="ti ti-refresh" aria-hidden="true"></i>
                <div class="stx-movers-empty-title">Aucun rafraîchissement récent</div>
                <p class="stx-movers-empty-sub">Clique sur « Rafraîchir les prix du marché » pour voir les variations.</p>
            </div>
        `;
        return;
    }

    const movers = JSON.parse(stored);
    const gainers = movers.filter(m => m.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 5);
    const losers = movers.filter(m => m.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, 5);

    const renderList = (list, positive) => {
        if (list.length === 0) return '<p class="stx-movers-column-empty">Aucune variation</p>';
        return list.map(m => {
            // Résolution de la carte possédée par nom+numéro (même clé que la déduplication ci-dessus)
            // pour ouvrir sa fiche au clic, comme dans Collection.
            const owned = allCollectionCards.find(c => c.name === m.name && String(c.number) === String(m.number));
            const clickAttr = owned ? ` onclick="showCardDetail(${owned.id})"` : '';
            const clickClass = owned ? ' stx-clickable-card' : '';
            return `
            <div class="mover-row${clickClass}"${clickAttr}>
                <span class="mover-name">${m.name} <span class="mover-number">#${m.number}</span></span>
                <span class="mover-delta ${positive ? 'positive' : 'negative'}">${positive ? '+' : ''}${formatPrice(m.delta)}</span>
            </div>
        `;
        }).join('');
    };

    if (movers.length === 0) {
        container.innerHTML = `
            <div class="stx-movers-empty">
                <i class="ti ti-chart-bar" aria-hidden="true"></i>
                <div class="stx-movers-empty-title">Aucune variation</div>
                <p class="stx-movers-empty-sub">Aucune variation détectée lors du dernier rafraîchissement.</p>
            </div>
        `;
        return;
    }

    container.innerHTML = `
        <div class="movers-columns">
            <div class="movers-column">
                <h4 class="movers-heading up"><i class="ti ti-trending-up" aria-hidden="true"></i> En hausse</h4>
                ${renderList(gainers, true)}
            </div>
            <div class="movers-column">
                <h4 class="movers-heading down"><i class="ti ti-trending-down" aria-hidden="true"></i> En baisse</h4>
                ${renderList(losers, false)}
            </div>
        </div>
    `;
}

// loadSeriesProgress, handleProgressionSeriesLogoUpload, openSetProgression, setProgressionRarityFilter,
// populateProgressionRarityFilter, renderProgressionCardsGrid, computeAvailableFinishModes, renderProgressionFinishToggle,
// cardHasFinishVariant, setProgressionFinishMode, setProgressionFilter, backToSeriesProgress, addFromProgression,
// quickInstantAdd, getQuickAddUploadPlaceholderHtml, handleQuickAddImageUpload, showAddCardModal,
// toggleQuickAddPurchasePriceField, submitQuickAdd chargées depuis modules/progression.js

// initDatePicker chargée depuis modules/utils.js

// Rassemble ici tous les écouteurs d'événements globaux : appelée une seule fois à la fin de ce fichier,
// après le chargement de tous les modules, donc l'ordre de chargement des modules n'a plus d'importance.
function initEventListeners() {
    let collectionSearchDebounceTimer = null;
    document.getElementById('search-collection').addEventListener('input', () => {
        clearTimeout(collectionSearchDebounceTimer);
        // VT5 (cf roadmap technique animations premium) : filterAndDisplayReorder() plutôt que
        // filterAndDisplay() - une seule réorganisation après le debounce existant (inchangé, 150ms),
        // jamais une par frappe.
        collectionSearchDebounceTimer = setTimeout(filterAndDisplayReorder, 150);
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeCardDetail();
            closeWishlistItemDetail();
            closeMobileMorePanel();
            closeCollectionFilterPicker();

            // Priorité de couche : le picker Wishlist peut s'ouvrir par-dessus la modale Ajouter. Un appui
            // ne doit fermer que la couche du dessus : s'il est actif, on ferme uniquement lui (il n'avait
            // jusqu'ici aucun handler Échap) ; sinon, un appui suivant ferme la modale Ajouter en dessous.
            const wishlistPickerOverlay = document.getElementById('wishlist-picker-overlay');
            const wishlistPickerOpen = !!wishlistPickerOverlay && wishlistPickerOverlay.classList.contains('active');
            if (wishlistPickerOpen) {
                closeWishlistPicker();
            } else {
                closeMobileAddPanel();
            }

            // Modales/menus qui n'avaient encore aucun handler Échap (audit du 2026-08-15, catégorie B).
            // Toutes sans risque à appeler même fermées : chacune se contente de retirer .active (et de
            // résoudre une Promise en attente à null/false si besoin), sans effet si l'overlay ne l'a pas.
            // acknowledgeChangelogPopup() plutôt que le simple closeChangelogPopup() : même comportement
            // que le clic sur le fond de cette popup precise (marque la version comme vue avant de fermer,
            // cf modules/changelog.js), pour ne pas la faire réapparaître différemment selon Échap ou clic.
            // Gardé par un test .active (contrairement aux autres ci-dessous) : acknowledgeChangelogPopup
            // écrit dans localStorage à chaque appel, contrairement aux simples closeXxx() qui ne font que
            // retirer .active sans effet si déjà fermé - un appel inconditionnel marquerait la version
            // comme vue à CHAQUE Échap, même pour fermer une tout autre modale, sans que la popup ait
            // jamais été montrée.
            // La modale de progression/rapport d'import CSV (#csv-import-overlay) n'a volontairement pas
            // de handler Échap ni de clic-sur-le-fond : un import peut être en cours, elle ne doit pas
            // pouvoir se fermer accidentellement.
            closeWishlistEditModal();
            // admin.js et public-profile.js chargés à la demande (audit bundle 2026-09, cf
            // ensureAdminModuleLoaded/ensurePublicProfileModuleLoaded plus haut) : gardés par typeof
            // comme getPendingCollectorProfileContext/prepareCollectorProfileTransition ailleurs dans ce
            // fichier - sans ça, un Échap n'importe où dans l'app plante tant que ces modules n'ont
            // jamais été chargés, et interrompt aussi la fermeture des overlays suivants ci-dessous.
            if (typeof closeAdminImageUploadModal === 'function') closeAdminImageUploadModal();
            if (document.getElementById('changelog-popup-overlay')?.classList.contains('active')) {
                acknowledgeChangelogPopup();
            }
            closeConfirmModal(false);
            closeQuickAddSettingsModal();
            closeProfileModal();
            closeProfileMenu();
            closeTopMoversModal();
            if (typeof closePublicCardDetail === 'function') closePublicCardDetail();
            closeCsvDropdown();
        }

        // Navigation clavier carte precedente/suivante (retour d'audit concurrence 2026-09-01) : ne se
        // declenche que si la fiche carte est active ET que le focus n'est pas dans un champ de saisie
        // (formulaire d'edition, recherche...) - sinon les fleches gauche/droite deplaceraient le
        // curseur de texte au lieu de changer de carte. navigateCardDetail() est lui-meme un no-op sans
        // origine de navigation ou en bout de liste (cf card-detail.js), pas besoin de re-verifier ici.
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            const overlayActive = document.getElementById('card-detail-overlay')?.classList.contains('active');
            const wishlistOverlayActive = document.getElementById('wishlist-detail-overlay')?.classList.contains('active');
            const typingInField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
            if (overlayActive && !typingInField) {
                navigateCardDetail(e.key === 'ArrowLeft' ? -1 : 1);
            } else if (wishlistOverlayActive && !typingInField) {
                navigateWishlistDetail(e.key === 'ArrowLeft' ? -1 : 1);
            }
        }
    });

    document.getElementById('card-acquisition').addEventListener('change', (e) => {
        const group = document.getElementById('purchase-price-group');
        const input = document.getElementById('card-value');
        if (e.target.value === 'pack') {
            group.style.display = 'none';
            input.value = '0';
        } else {
            group.style.display = '';
        }
    });
    document.getElementById('grid-sort').addEventListener('change', (e) => {
        const val = e.target.value;
        if (!val) {
            sortColumn = null;
        } else {
            const [col, dir] = val.split('-');
            sortColumn = col;
            sortDirection = dir;
        }
        updateSortArrows();
        // VT5b (cf roadmap technique animations premium) : c'est le vrai contrôle de tri Galerie/Classeur
        // (le Tableau a ses propres en-têtes cliquables, sortCollection() dans collection.js) - trouvé
        // manquant lors du test manuel VT5b, filterAndDisplay() ne déclenchait jamais la réorganisation
        // animée de la Galerie via ce sélecteur.
        filterAndDisplayReorder();
    });
    document.getElementById('card-search').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') searchCards();
    });

    let searchDebounceTimer = null;
    document.getElementById('card-search').addEventListener('input', () => {
        const value = document.getElementById('card-search').value.trim();
        clearTimeout(searchDebounceTimer);

        if (value.length < 2) {
            document.getElementById('search-results').classList.remove('active');
            document.getElementById('search-results').innerHTML = catalogueSearchReadyHtml();
            return;
        }

        searchDebounceTimer = setTimeout(() => {
            searchCards({ recordHistory: false });
        }, 350);
    });
    // Wrappees en fleches (pas la reference directe) : passer la fonction elle-meme oblige a ce
    // qu'elle existe DEJA au moment ou cette ligne s'execute (initEventListeners tourne au chargement
    // de tracker.js), alors que ces 4 fonctions sont definies dans d'autres modules (cards.js,
    // progression.js, stats-render.js) - l'ordre de chargement <script> est respecte en dev, mais pas
    // garanti une fois tous les modules concatenes en un seul bundle par Vite en prod (cause du
    // ReferenceError "applySearchFilters is not defined" remonte par Sentry, 2026-08-18). Une fleche ne
    // resout le nom qu'au moment ou l'evenement se declenche reellement (clic/saisie utilisateur), bien
    // apres que tous les modules aient fini de charger - plus aucune dependance a l'ordre.
    document.getElementById('filter-rarity').addEventListener('change', () => applySearchFilters());
    document.getElementById('filter-series').addEventListener('change', () => applySearchFilters());

    // debounce() vient de utils.js (autre module) : initialisation paresseuse au premier evenement
    // plutot qu'un appel direct ici, meme precaution que les fleches ci-dessus (ordre de chargement des
    // modules pas garanti en prod, cf commentaire juste au-dessus).
    let debouncedRenderProgressionCardsGrid = null;
    document.getElementById('progression-search').addEventListener('input', () => {
        if (!debouncedRenderProgressionCardsGrid) {
            debouncedRenderProgressionCardsGrid = debounce(() => renderProgressionCardsGrid(), 250);
        }
        debouncedRenderProgressionCardsGrid();
    });
    document.getElementById('month-summary-select').addEventListener('change', () => renderMonthlySummary());
}

if (document.getElementById('search-collection')) initEventListeners();

function initDesktopNavigation() {
    renderTab(getTabIdFromHash(), { activateContent: false });
}

document.addEventListener('DOMContentLoaded', initDesktopNavigation);

// ===== VERROU DE SCROLL PENDANT UNE MODALE =====
// Générique : ne connaît aucun modal en particulier, ne dépend d'aucune fonction d'ouverture/fermeture.
// Chaque modal bascule déjà .active sur son .modal-overlay (pattern déjà systématique dans ce projet) -
// un MutationObserver par overlay suffit à savoir si au moins un modal est ouvert, sans toucher aux ~14
// fonctions d'ouverture/fermeture existantes ni aux futures. Remplace lockMobileAddPanelScroll/
// unlockMobileAddPanelScroll (modules/cards.js), qui ne couvrait que la modale "Ajouter" mobile - retirées
// pour ne pas avoir deux mécanismes qui se disputent le même overflow.
//
// documentElement (html), pas body : body n'a jamais eu de règle overflow (cf styles.css, seul html a
// overflow-x:hidden en permanence) - c'est html qui est l'élément qui scroll réellement sur ce site.
// Verrouiller body.style.overflow n'avait donc aucun effet (vérifié en usage réel). overflow-x reste
// déjà hidden en CSS (permanent, non touché ici) ; seul overflow-y est ajouté temporairement pendant
// qu'un modal est ouvert, jamais overflow-x sur les deux (html et body) en même temps - c'est
// spécifiquement ce que le commentaire de html évite pour ne pas casser position:sticky.
let modalScrollLockPreviousOverflowY = '';
let modalScrollLocked = false;

function syncModalScrollLock() {
    const anyModalActive = document.querySelector('.modal-overlay.active') !== null;
    if (anyModalActive && !modalScrollLocked) {
        modalScrollLockPreviousOverflowY = document.documentElement.style.overflowY;
        document.documentElement.style.overflowY = 'hidden';
        modalScrollLocked = true;
    } else if (!anyModalActive && modalScrollLocked) {
        document.documentElement.style.overflowY = modalScrollLockPreviousOverflowY;
        modalScrollLocked = false;
    }
}

document.querySelectorAll('.modal-overlay').forEach(overlay => {
    new MutationObserver(syncModalScrollLock).observe(overlay, { attributes: true, attributeFilter: ['class'] });
});

// ===== SWIPE-TO-DISMISS DU BOTTOM SHEET (MOBILE) =====
// Générique, même esprit que le verrou de scroll ci-dessus : aucune des ~14 modales n'a besoin d'être
// touchée individuellement. Zone de detection volontairement étroite et centrée (bande de
// SWIPE_HANDLE_WIDTH au-dessus de la carte, sur les SWIPE_HANDLE_HEIGHT premiers pixels) - coïncide
// avec la pastille dessinée en ::after sur .modal-card (styles.css, @media max-width:768px). Évite
// toute collision avec .modal-close (coin supérieur droit) et avec le scroll interne de .modal-scroll
// (qui commence plus bas, sous le padding de la carte) : glisser à l'intérieur du contenu scrolle la
// modale normalement, glisser depuis la poignée referme la feuille.
// overlay.click() réutilise la fermeture déjà câblée de chaque modale (onclick="if(event.target===this)
// close...()", index.html) plutôt qu'une table id -> fonction de fermeture dupliquée ici : un clic
// simulé sur l'overlay a bien target===overlay, exactement la condition attendue par ces handlers. Les
// modales sans ce onclick (ex. csv-import, fermeture volontairement bloquée pendant un import) ignorent
// alors aussi le swipe, cohérent avec leur tap-outside déjà désactivé.
const SWIPE_DISMISS_HANDLE_HEIGHT = 24;
const SWIPE_DISMISS_HANDLE_WIDTH = 80;
const SWIPE_DISMISS_CLOSE_THRESHOLD = 90;

let swipeDismissCard = null;
let swipeDismissStartY = 0;
let swipeDismissDeltaY = 0;

function isInSwipeDismissHandle(card, touch) {
    const rect = card.getBoundingClientRect();
    const x = touch.clientX - rect.left;
    const y = touch.clientY - rect.top;
    return y >= 0 && y <= SWIPE_DISMISS_HANDLE_HEIGHT &&
        x >= (rect.width / 2 - SWIPE_DISMISS_HANDLE_WIDTH / 2) &&
        x <= (rect.width / 2 + SWIPE_DISMISS_HANDLE_WIDTH / 2);
}

document.addEventListener('touchstart', (event) => {
    if (!window.matchMedia('(max-width: 768px)').matches) return;
    const card = event.target.closest('.modal-overlay.active .modal-card');
    if (!card || !isInSwipeDismissHandle(card, event.touches[0])) return;

    swipeDismissCard = card;
    swipeDismissStartY = event.touches[0].clientY;
    swipeDismissDeltaY = 0;
    card.style.transition = 'none';
}, { passive: true });

document.addEventListener('touchmove', (event) => {
    if (!swipeDismissCard) return;
    swipeDismissDeltaY = Math.max(0, event.touches[0].clientY - swipeDismissStartY);
    swipeDismissCard.style.transform = `translateY(${swipeDismissDeltaY}px)`;
}, { passive: true });

document.addEventListener('touchend', () => {
    if (!swipeDismissCard) return;
    const card = swipeDismissCard;
    swipeDismissCard = null;

    if (swipeDismissDeltaY > SWIPE_DISMISS_CLOSE_THRESHOLD) {
        // Styles inline nettoyés après coup (filet de sécurité, même pattern que
        // runNavIndicatorTransition ci-dessus) : le fondu de fermeture (.modal-overlay, pas la carte -
        // sa propre transition reste désactivée ici) masque la carte pendant ce délai, aucun flash.
        card.closest('.modal-overlay')?.click();
        setTimeout(() => {
            card.style.transition = '';
            card.style.transform = '';
        }, 450);
    } else {
        card.style.transition = '';
        card.style.transform = '';
    }
    swipeDismissDeltaY = 0;
});

// ===== Swipe horizontal : carte precedente/suivante sur mobile (retour utilisateur 2026-09-01) =====
// Scope volontairement etroit (.modal-image-frame, pas toute .modal-card) : le geste de fermeture
// ci-dessus ne demarre que dans une petite poignee en haut de la carte (isInSwipeDismissHandle),
// aucun chevauchement possible avec l'image plus bas - mais reste volontairement hors de
// .modal-scroll (defilement vertical du reste de la fiche) pour ne jamais transformer un scroll en
// navigation accidentelle. Pas de suivi visuel du doigt (contrairement au swipe de fermeture) : juste
// une detection au relachement, plus simple et suffisant pour un premier jet.
const SWIPE_NAV_THRESHOLD = 50;

let swipeNavActive = false;
let swipeNavStartX = 0;
let swipeNavStartY = 0;

document.addEventListener('touchstart', (event) => {
    if (!window.matchMedia('(max-width: 768px)').matches) return;
    if (!event.target.closest('#card-detail-card .modal-image-frame, #wishlist-detail-card .modal-image-frame')) return;

    swipeNavActive = true;
    swipeNavStartX = event.touches[0].clientX;
    swipeNavStartY = event.touches[0].clientY;
}, { passive: true });

document.addEventListener('touchend', (event) => {
    if (!swipeNavActive) return;
    swipeNavActive = false;

    const touch = event.changedTouches[0];
    const deltaX = touch.clientX - swipeNavStartX;
    const deltaY = touch.clientY - swipeNavStartY;

    // Horizontal dominant + seuil franchi : un scroll vertical ou un simple tap ne doit jamais
    // declencher de navigation. navigateCardDetail() est deja un no-op silencieux sans origine ou en
    // bout de liste (card-detail.js), pas besoin de reverifier l'etat des boutons ici (masques sur
    // mobile de toute facon).
    if (Math.abs(deltaX) > SWIPE_NAV_THRESHOLD && Math.abs(deltaX) > Math.abs(deltaY)) {
        const direction = deltaX < 0 ? 1 : -1;
        if (document.getElementById('wishlist-detail-overlay')?.classList.contains('active')) {
            navigateWishlistDetail(direction);
        } else {
            navigateCardDetail(direction);
        }
    }
});

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.SUPABASE_URL = SUPABASE_URL;
window.SUPABASE_ANON_KEY = SUPABASE_ANON_KEY;
window.REMEMBER_ME_KEY = REMEMBER_ME_KEY;
window.rememberAwareStorage = rememberAwareStorage;
window.supabaseClient = supabaseClient;
window.API_BASE = API_BASE;
window.API_EN = API_EN;
window.markDashboardDirty = markDashboardDirty;
window.markStatsDirty = markStatsDirty;
window.refreshCollection = refreshCollection;
window.fillMissingSeriesLogos = fillMissingSeriesLogos;
window.adjustMonthlyStatsAmount = adjustMonthlyStatsAmount;
window.recordMonthlyStats = recordMonthlyStats;
window.hostImageInBackground = hostImageInBackground;
window.hostSeriesAssetsInBackground = hostSeriesAssetsInBackground;
window.performCardAdd = performCardAdd;
window.applyCollectionChange = applyCollectionChange;
window.offerCardRestore = offerCardRestore;
window.deleteCard = deleteCard;
window.quantityChangeInProgress = quantityChangeInProgress;
window.changeQuantity = changeQuantity;
window.TAB_PAGE_MAP = TAB_PAGE_MAP;
window.TAB_ROUTES = TAB_ROUTES;
window.ROUTE_TO_TAB = ROUTE_TO_TAB;
window.renderTab = renderTab;
window.getTabIdFromHash = getTabIdFromHash;
window.navigateToTab = navigateToTab;
window.activateTabContent = activateTabContent;
window.marketPriceRefreshInProgress = marketPriceRefreshInProgress;
window.refreshAllMarketPrices = refreshAllMarketPrices;
window.refreshAllMarketPricesInternal = refreshAllMarketPricesInternal;
window.renderPriceMovers = renderPriceMovers;
window.initEventListeners = initEventListeners;
window.initDesktopNavigation = initDesktopNavigation;
window.modalScrollLockPreviousOverflowY = modalScrollLockPreviousOverflowY;
window.modalScrollLocked = modalScrollLocked;
window.syncModalScrollLock = syncModalScrollLock;

// Pour les tests (Vitest)
export { getTabIdFromHash, TAB_ROUTES, ROUTE_TO_TAB };
