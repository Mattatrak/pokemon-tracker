// Modifier son exemplaire, ou en ajouter un : la carte reste à sa place, les infos autour deviennent des champs.
// L'enregistrement d'un ajout est dans progression.js (submitQuickAdd). - Pokémon Tracker
// Dépend de : allCollectionCards/supabaseClient/applyCollectionChange/recordValueSnapshot (tracker.js), showCardDetail
// (card-detail.js), setCardSheetMode/sheetImageHtml/CONDITION_LABELS (card-sheet.js), fetchSetCardDetail (progression.js),
// buildFinishOptionsFromCard/getFinishLabel/initDatePicker (utils.js). Styles : css/card-sheet.css

const EDIT_DEFAULT_FINISHES = [
    { value: 'normal', label: 'Normale' },
    { value: 'reverse', label: 'Reverse' },
    { value: 'first_edition', label: '1ère édition' }
];
let formInitialState = '';

// La finition enregistrée reste proposée même si TCGdex ne la liste pas
function withCurrentFinish(options, current) {
    if (options.some(option => option.value === current)) return options;
    return [...options, { value: current, label: getFinishLabel(current) || 'Normale' }];
}

function choiceButtonsHtml(options, current) {
    return options.map(option => `<button type="button" data-value="${escapeHtml(option.value)}" aria-pressed="${option.value === current}">${option.icon ? `<i class="ti ${option.icon}" aria-hidden="true"></i>` : ''}${escapeHtml(option.label)}</button>`).join('');
}

// Le choix est écrit dans un champ caché, lu à l'enregistrement comme les autres champs
function choiceHtml(id, label, options, current, extraClass = '') {
    return `<div class="sheet-field ${extraClass}" role="group" aria-labelledby="${id}-label">
        <span class="sheet-label" id="${id}-label">${label}</span>
        <input type="hidden" id="${id}" value="${escapeHtml(current)}">
        <div class="sheet-choice" data-for="${id}">${choiceButtonsHtml(options, current)}</div>
    </div>`;
}

// Champs communs à Modifier (prefix « edit ») et à l'ajout (« quickadd »)
function formSheetHtml(prefix, { name, series, number, image, imageHtml, head = '', values, finishes, buyExtra = '', buyEnd = '', mineExtra = '', bar }) {
    const conditions = Object.entries(CONDITION_LABELS).map(([code, label]) => ({ value: code.toUpperCase(), label }));
    return `
        <div class="sheet-bg" aria-hidden="true">${image ? `<img src="${escapeHtml(image)}" alt="">` : ''}</div>
        <div class="sheet-top"><button type="button" class="sheet-close" onclick="closeCardDetail()" aria-label="Fermer"><i class="ti ti-x" aria-hidden="true"></i></button></div>
        <div class="modal-scroll">
            <div class="sheet-stage">
                <div class="sheet-left">
                    <div class="sheet-head"><h2 class="sheet-title">${escapeHtml(name)}</h2><small>${series ? `${escapeHtml(series)}, ` : ''}n° ${escapeHtml(number)}</small>${head}</div>
                    <div class="sheet-fields sheet-fields-buy">
                        ${choiceHtml(`${prefix}-acquisition`, 'Obtention', [{ value: 'achat', label: 'Achetée', icon: 'ti-shopping-bag' }, { value: 'pack', label: 'Dans un booster', icon: 'ti-cards' }], values.acquisition, 'is-tiles')}
                        <div class="sheet-field" id="${prefix}-purchase-price-group">
                            <label class="sheet-label" for="${prefix}-purchase-price" id="${prefix}-purchase-price-label"></label>
                            <span class="sheet-euro"><input type="number" inputmode="decimal" id="${prefix}-purchase-price" value="${escapeHtml(values.price)}" step="0.01" min="0" placeholder="Optionnel"></span>
                        </div>
                        ${buyExtra}
                        <div class="sheet-field">
                            <label class="sheet-label" for="${prefix}-date-added">Date d'acquisition</label>
                            <input type="text" id="${prefix}-date-added" value="${escapeHtml(values.date)}">
                        </div>
                        ${buyEnd}
                    </div>
                </div>
                ${imageHtml}
                <div class="sheet-right">
                    <div class="sheet-facts">
                        ${choiceHtml(`${prefix}-finish`, 'Finition', finishes, values.finish, 'sheet-fact')}
                        ${choiceHtml(`${prefix}-condition`, 'État', conditions, values.condition, 'sheet-fact is-pairs')}
                    </div>
                    <div class="sheet-fields sheet-fields-mine">
                        <div class="sheet-field">
                            <label class="sheet-label" for="${prefix}-quantity">Quantité</label>
                            <span class="sheet-count">
                                <button type="button" data-step="-1" aria-label="Retirer un exemplaire"><i class="ti ti-minus" aria-hidden="true"></i></button>
                                <input type="number" inputmode="numeric" id="${prefix}-quantity" value="${values.quantity}" min="1" max="100">
                                <button type="button" data-step="1" aria-label="Ajouter un exemplaire"><i class="ti ti-plus" aria-hidden="true"></i></button>
                            </span>
                        </div>
                        ${mineExtra}
                    </div>
                </div>
            </div>
        </div>
        <div class="sheet-edit-bar">${bar}</div>`;
}

function buildEditSheetHtml(card) {
    const finish = card.finish || 'normal';
    const notes = card.notes || '';
    return formSheetHtml('edit', {
        name: card.name,
        series: card.series || '',
        number: card.number,
        image: card.image,
        imageHtml: sheetImageHtml(card.image, card.name, getModalUploadPlaceholder(card.id), `this.outerHTML=getModalUploadPlaceholder(${card.id})`, false, card.series_logo || getSeriesLogoUrl(card.tcgdex_id)),
        finishes: withCurrentFinish([], finish),
        values: {
            finish,
            acquisition: card.acquisition_type === 'pack' ? 'pack' : 'achat',
            price: Number(card.purchase_price || 0).toFixed(2),
            date: card.created_at ? toLocalDateInputValue(new Date(card.created_at)) : '',
            condition: (card.condition || 'NM').toUpperCase(),
            quantity: Number(card.quantity || 1)
        },
        buyExtra: `<div class="sheet-field">
            <label class="sheet-label" for="edit-manual-value">Ma valeur</label>
            <span class="sheet-euro"><input type="number" inputmode="decimal" id="edit-manual-value" value="${Number(card.manual_value) > 0 ? Number(card.manual_value).toFixed(2) : ''}" step="0.01" min="0" max="99999" placeholder="${Number(card.market_value || 0).toFixed(2).replace('.', ',')}" aria-describedby="edit-manual-value-hint"></span>
            <p class="sheet-hint" id="edit-manual-value-hint">Laisse vide pour suivre Cardmarket.</p>
        </div>`,
        mineExtra: `<div class="sheet-field">
            <label class="sheet-label" for="edit-notes">Note</label>
            <textarea id="edit-notes" rows="3" maxlength="300" placeholder="Cadeau de mamie, trouvée à la brocante...">${escapeHtml(notes)}</textarea>
            <p class="sheet-hint" id="edit-note-counter">${notes.length} / 300</p>
        </div>`,
        bar: `<button type="button" class="sheet-btn" onclick="showCardDetail(${card.id})">Annuler</button>
            <button type="button" class="sheet-btn is-main" id="edit-save-btn" onclick="saveCardEdits(${card.id}, this)" disabled>Enregistrer</button>`
    });
}

// Ce que cet ajout change pour le set : « Ta 32e carte sur 207 »
function setPlaceHtml(card) {
    const setId = card.id ? getSetIdFromTcgdexId(card.id) : null;
    if (!setId) return '';
    const owned = getSetOwnedCount(setId);
    const total = card.set?.cardCount?.total || getSetTotalCount(setId);
    const rank = owned + 1;
    let text = `Ta ${rank}${rank === 1 ? 're' : 'e'} carte ${total ? `sur ${total}` : 'de ce set'}`;
    if (allCollectionCards.some(row => row.tcgdex_id === card.id)) text = 'Un exemplaire de plus';
    else if (total && rank >= total) text = 'La dernière carte du set !';
    const bar = total ? `<span class="sheet-place-bar" aria-hidden="true"><i style="width:${Math.min(100, owned / total * 100)}%"></i><i class="is-new" style="width:${Math.max(3, 100 / total)}%"></i></span>` : '';
    return `<div class="sheet-place">${text}${bar}</div>`;
}

// card : carte TCGdex. actionsHtml : souhaits et Cardmarket, quand on ne vient pas de sa fiche.
// image : celle d'un souhait, quand elle vient de chez nous
function buildAddSheetHtml(card, { defaults, finish, actionsHtml = '', image = card.image ? `${card.image}/high.webp` : card._localImage || '' }) {
    const market = card.pricing?.cardmarket;
    const value = market?.avg || market?.['avg-holo'] || 0;
    const finishes = buildFinishOptionsFromCard(card);
    return formSheetHtml('quickadd', {
        name: card.name,
        series: card.set?.name || '',
        number: card.localId || '?',
        image,
        imageHtml: sheetImageHtml(image, card.name, getQuickAddUploadPlaceholderHtml(card.id), 'handleTcgdexImgError(this, () => this.outerHTML=getGridNoImageHtml())', false, tcgdexLogoUrl(card)),
        head: (value > 0 ? `<div class="sheet-worth"><span class="sheet-value">${formatPrice(value)}</span><small>sur Cardmarket</small></div>` : '') + (card.set ? setPlaceHtml(card) : ''),
        finishes,
        values: {
            finish: finishes.some(option => option.value === finish) ? finish : finishes[0].value,
            acquisition: defaults.acquisitionType,
            price: defaults.prefillPrice ?? (defaults.acquisitionType !== 'pack' && defaults.purchasePrice > 0 ? defaults.purchasePrice : ''),
            date: defaults.date || toLocalDateInputValue(new Date()), // l'iPhone n'affiche pas de texte d'aide dans une date vide
            condition: defaults.condition,
            quantity: defaults.quantity
        },
        buyEnd: actionsHtml,
        bar: `<button type="button" class="sheet-btn" onclick="cancelQuickAdd()">Annuler</button>
            <button type="button" class="sheet-btn is-main" id="quickadd-submit-btn" onclick="submitQuickAdd()">Ajouter à ma collection</button>`
    });
}

function showCardEditForm(cardId) {
    const card = allCollectionCards.find(c => c.id === cardId);
    if (!card) return;

    loadEditFinishes(card, openFormSheet('edit', buildEditSheetHtml(card)));
}

// La carte répond aux choix : reflets selon la finition, exemplaires empilés derrière elle
function prepareLivingCard(modalCard) {
    const holder = modalCard.querySelector('.sheet-card');
    const holo = holder.querySelector('.modal-image-holo');
    if (!holo) return;
    holo.insertAdjacentHTML('beforeend', '<div class="sheet-foil"></div>');
    const src = holo.querySelector('img').src;
    ['two', 'three'].forEach(name => {
        const copy = Object.assign(document.createElement('img'), { src, alt: '', className: `sheet-copy is-${name}` });
        copy.onerror = () => copy.remove();
        holder.prepend(copy);
    });
    holder.insertAdjacentHTML('beforeend', '<b class="sheet-copies" aria-hidden="true"></b>');
    initHoloDetailEffect(holo);
}

function syncLivingCard(finish, quantity) {
    const holder = document.querySelector('#card-detail-card .sheet-card');
    holder.dataset.finish = finish;
    holder.dataset.copies = Math.min(3, Math.max(1, quantity || 1));
    const badge = holder.querySelector('.sheet-copies');
    if (badge) badge.textContent = `×${quantity}`;
}

function openFormSheet(prefix, html) {
    document.querySelectorAll('#card-detail-card input').forEach(input => input._flatpickr?.destroy());
    const modalCard = setCardSheetMode({ editing: true, adding: prefix === 'quickadd' });
    modalCard.innerHTML = html;
    prepareLivingCard(modalCard);
    document.getElementById('card-detail-overlay').classList.add('active');
    initDatePicker(`#${prefix}-date-added`);

    const stage = modalCard.querySelector('.sheet-stage');
    const sync = () => syncFormSheet(prefix);
    stage.addEventListener('input', sync);
    stage.addEventListener('change', sync);
    stage.addEventListener('click', event => { if (onFormSheetClick(event, prefix)) sync(); });
    formInitialState = readFormState();
    sync();
    return stage;
}

// Les finitions qui existent vraiment pour cette carte arrivent après l'affichage
async function loadEditFinishes(card, stage) {
    const detail = card.tcgdex_id ? await fetchSetCardDetail({ id: card.tcgdex_id }) : null;
    if (!stage.isConnected) return;
    const current = document.getElementById('edit-finish').value;
    const options = detail?.localId ? buildFinishOptionsFromCard(detail) : EDIT_DEFAULT_FINISHES;
    stage.querySelector('[data-for="edit-finish"]').innerHTML = choiceButtonsHtml(withCurrentFinish(options, current), current);
}

function onFormSheetClick(event, prefix) {
    const button = event.target.closest('button');
    if (!button) return false;
    const choice = button.closest('.sheet-choice');
    if (choice) {
        document.getElementById(choice.dataset.for).value = button.dataset.value;
        choice.querySelectorAll('button').forEach(el => el.setAttribute('aria-pressed', String(el === button)));
    } else if (button.dataset.step) {
        const input = document.getElementById(`${prefix}-quantity`);
        input.value = Math.min(100, Math.max(1, (parseInt(input.value, 10) || 1) + Number(button.dataset.step)));
    }
    return true;
}

function readFormState() {
    const fields = document.querySelectorAll('#card-detail-card .sheet-stage :is(input:not([type="file"]), textarea)[id]');
    return JSON.stringify([...fields].map(field => field.value));
}

// Rien de saisi : fermer la fenêtre d'un geste ne perd rien
function isFormSheetUntouched() {
    return !document.querySelector('#card-detail-card .sheet-edit-bar .loading') && !(window.customQuickAddImage && document.getElementById('quickadd-submit-btn'))
        && !document.activeElement?.matches('#card-detail-card :is(input, textarea)')
        && readFormState() === formInitialState;
}

// Glisser de côté change de carte dans la fenêtre d'ajout, pas dans Modifier
function canSwipeFormSheet() {
    return !!document.getElementById('quickadd-submit-btn') && isFormSheetUntouched();
}

function syncFormSheet(prefix) {
    const field = name => document.getElementById(`${prefix}-${name}`);
    if (!field('acquisition')) return;
    field('purchase-price-group').hidden = field('acquisition').value === 'pack';
    field('purchase-price-label').textContent = Number(field('quantity').value) > 1 ? 'Prix payé par carte' : 'Prix payé';
    syncLivingCard(field('finish').value, Number(field('quantity').value));
    if (prefix !== 'edit') return;
    field('save-btn').disabled = readFormState() === formInitialState; // rien à enregistrer
    field('note-counter').textContent = `${field('notes').value.length} / 300`;
}

async function saveCardEdits(cardId, btn) {
    if (btn.disabled) return;
    const originalBtnHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="loading"></span> Enregistrement...';

    const condition = document.getElementById('edit-condition').value;
    const finish = document.getElementById('edit-finish').value;
    const quantity = parseInt(document.getElementById('edit-quantity').value) || 1;
    const acquisitionType = document.getElementById('edit-acquisition').value;
    const typedPrice = document.getElementById('edit-purchase-price').value;
    const dateValue = document.getElementById('edit-date-added').value;
    const notes = document.getElementById('edit-notes').value.trim();

    const existingCard = allCollectionCards.find(c => c.id === cardId);
    if (!existingCard) return;

    // Champ non modifié : garder la valeur exacte (un prix moyen a plus de 2 décimales, le champ l'arrondit)
    const savedPrice = Number(existingCard.purchase_price || 0);
    const purchasePrice = acquisitionType === 'pack'
        ? 0
        : (typedPrice === savedPrice.toFixed(2) ? savedPrice : parseFloat(typedPrice) || 0);

    // Vide ou 0 : retour au prix TCGdex
    const typedValue = parseFloat(document.getElementById('edit-manual-value').value);
    const manualValue = typedValue > 0 ? Math.min(typedValue, 99999) : null;

    const updatePayload = {
        condition,
        finish,
        quantity,
        acquisition_type: acquisitionType,
        purchase_price: purchasePrice,
        notes: notes || null
    };
    // Envoyé seulement s'il change : la modification d'une fiche reste possible sans la migration manual_value
    if (manualValue !== (Number(existingCard.manual_value) || null)) updatePayload.manual_value = manualValue;
    if (dateValue) {
        const newDate = new Date(dateValue + 'T12:00:00');
        updatePayload.date_added = newDate.toLocaleDateString('fr-FR');
        updatePayload.created_at = newDate.toISOString();
    }

    const { data: savedRows, error } = await supabaseClient.from('cards').update(updatePayload).eq('id', cardId).select();

    if (error) {
        showMessage('Erreur lors de la modification', 'error');
        console.error(error);
        btn.disabled = false;
        btn.innerHTML = originalBtnHtml;
        return;
    }

    // La mise à jour elle-même a réussi (ci-dessus) : si la suite échoue, le bouton ne doit pas
    // rester bloqué sur "Enregistrement..." indéfiniment (retour d'audit 2026-09, "échecs silencieux
    // sur actions async") - message honnête sur ce qui a réellement réussi plutôt que de compter
    // uniquement sur le filet générique (unhandledrejection, utils.js) qui ne rétablirait pas le bouton.
    try {
        showMessage('Carte mise à jour', 'success');
        await applyCollectionChange({ saved: savedRows });
        await recordValueSnapshot();
        showCardDetail(cardId);
    } catch (error) {
        console.error(error);
        showMessage('Carte modifiée, mais une erreur est survenue juste après (rafraîchissement) - recharge la page pour être sûr que tout est à jour.', 'error');
        btn.disabled = false;
        btn.innerHTML = originalBtnHtml;
    }
}

window.showCardEditForm = showCardEditForm;
window.saveCardEdits = saveCardEdits;
window.openFormSheet = openFormSheet;
window.canSwipeFormSheet = canSwipeFormSheet;
window.isFormSheetUntouched = isFormSheetUntouched;
window.buildAddSheetHtml = buildAddSheetHtml;

export { buildEditSheetHtml, buildAddSheetHtml };
