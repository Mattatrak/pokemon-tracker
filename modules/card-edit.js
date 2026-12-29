// Modifier son exemplaire : la carte reste à sa place, les infos autour deviennent des champs - Pokémon Tracker
// Dépend de : allCollectionCards/supabaseClient/applyCollectionChange/recordValueSnapshot (tracker.js), showCardDetail
// (card-detail.js), setCardSheetMode/sheetImageHtml/CONDITION_LABELS (card-sheet.js), fetchSetCardDetail (progression.js),
// buildFinishOptionsFromCard/getFinishLabel/initDatePicker (utils.js). Styles : css/card-sheet.css

const EDIT_FORM_FIELD_IDS = ['edit-condition', 'edit-finish', 'edit-quantity', 'edit-acquisition', 'edit-purchase-price', 'edit-manual-value', 'edit-date-added', 'edit-notes'];
const EDIT_DEFAULT_FINISHES = [
    { value: 'normal', label: 'Normale' },
    { value: 'reverse', label: 'Reverse' },
    { value: 'first_edition', label: '1ère édition' }
];
let editFormInitialState = '';

// La finition enregistrée reste proposée même si TCGdex ne la liste pas
function withCurrentFinish(options, current) {
    if (options.some(option => option.value === current)) return options;
    return [...options, { value: current, label: getFinishLabel(current) || 'Normale' }];
}

function choiceButtonsHtml(options, current) {
    return options.map(option => `<button type="button" data-value="${escapeHtml(option.value)}" aria-pressed="${option.value === current}">${escapeHtml(option.label)}</button>`).join('');
}

// Le choix est écrit dans un champ caché, lu à l'enregistrement comme les autres champs
function choiceHtml(id, label, options, current, extraClass = '') {
    return `<div class="sheet-field ${extraClass}" role="group" aria-labelledby="${id}-label">
        <span class="sheet-label" id="${id}-label">${label}</span>
        <input type="hidden" id="${id}" value="${escapeHtml(current)}">
        <div class="sheet-choice" data-for="${id}">${choiceButtonsHtml(options, current)}</div>
    </div>`;
}

function buildEditSheetHtml(card) {
    const isPack = card.acquisition_type === 'pack';
    const condition = (card.condition || 'NM').toUpperCase();
    const finish = card.finish || 'normal';
    const quantity = Number(card.quantity || 1);
    const notes = card.notes || '';
    const conditions = Object.entries(CONDITION_LABELS).map(([code, label]) => ({ value: code.toUpperCase(), label }));

    return `
        <div class="sheet-bg" aria-hidden="true">${card.image ? `<img src="${escapeHtml(card.image)}" alt="">` : ''}</div>
        <div class="sheet-top"><button type="button" class="sheet-close" onclick="closeCardDetail()" aria-label="Fermer"><i class="ti ti-x" aria-hidden="true"></i></button></div>
        <div class="modal-scroll">
            <div class="sheet-stage">
                <div class="sheet-left">
                    <div class="sheet-head"><h2 class="sheet-title">${escapeHtml(card.name)}</h2><small>${escapeHtml(card.series || '')}, n° ${escapeHtml(card.number)}</small></div>
                    <div class="sheet-fields sheet-fields-buy">
                        ${choiceHtml('edit-acquisition', 'Obtention', [{ value: 'achat', label: 'Achetée' }, { value: 'pack', label: 'Dans un booster' }], isPack ? 'pack' : 'achat')}
                        <div class="sheet-field" id="edit-purchase-price-group" ${isPack ? 'hidden' : ''}>
                            <label class="sheet-label" for="edit-purchase-price" id="edit-purchase-price-label"></label>
                            <span class="sheet-euro"><input type="number" inputmode="decimal" id="edit-purchase-price" value="${Number(card.purchase_price || 0).toFixed(2)}" step="0.01" min="0"></span>
                        </div>
                        <div class="sheet-field">
                            <label class="sheet-label" for="edit-manual-value">Ma valeur</label>
                            <span class="sheet-euro"><input type="number" inputmode="decimal" id="edit-manual-value" value="${Number(card.manual_value) > 0 ? Number(card.manual_value).toFixed(2) : ''}" step="0.01" min="0" max="99999" placeholder="${Number(card.market_value || 0).toFixed(2).replace('.', ',')}" aria-describedby="edit-manual-value-hint"></span>
                            <p class="sheet-hint" id="edit-manual-value-hint">Laisse vide pour suivre Cardmarket.</p>
                        </div>
                        <div class="sheet-field">
                            <label class="sheet-label" for="edit-date-added">Date d'acquisition</label>
                            <input type="text" id="edit-date-added" value="${card.created_at ? toLocalDateInputValue(new Date(card.created_at)) : ''}">
                        </div>
                    </div>
                </div>
                ${sheetImageHtml(card.image, card.name, getModalUploadPlaceholder(card.id), `this.outerHTML=getModalUploadPlaceholder(${card.id})`, false)}
                <div class="sheet-right">
                    <div class="sheet-facts">
                        ${choiceHtml('edit-finish', 'Finition', withCurrentFinish([], finish), finish, 'sheet-fact')}
                        ${choiceHtml('edit-condition', 'État', conditions, condition, 'sheet-fact is-pairs')}
                    </div>
                    <div class="sheet-fields sheet-fields-mine">
                        <div class="sheet-field">
                            <label class="sheet-label" for="edit-quantity">Quantité</label>
                            <span class="sheet-count">
                                <button type="button" data-step="-1" aria-label="Retirer un exemplaire"><i class="ti ti-minus" aria-hidden="true"></i></button>
                                <input type="number" inputmode="numeric" id="edit-quantity" value="${quantity}" min="1" max="100">
                                <button type="button" data-step="1" aria-label="Ajouter un exemplaire"><i class="ti ti-plus" aria-hidden="true"></i></button>
                            </span>
                        </div>
                        <div class="sheet-field">
                            <label class="sheet-label" for="edit-notes">Note</label>
                            <textarea id="edit-notes" rows="3" maxlength="300" placeholder="Cadeau de mamie, trouvée à la brocante...">${escapeHtml(notes)}</textarea>
                            <p class="sheet-hint" id="edit-note-counter">${notes.length} / 300</p>
                        </div>
                    </div>
                </div>
            </div>
        </div>
        <div class="sheet-edit-bar">
            <button type="button" class="sheet-btn" onclick="showCardDetail(${card.id})">Annuler</button>
            <button type="button" class="sheet-btn is-main" id="edit-save-btn" onclick="saveCardEdits(${card.id}, this)" disabled>Enregistrer</button>
        </div>`;
}

function showCardEditForm(cardId) {
    const card = allCollectionCards.find(c => c.id === cardId);
    if (!card) return;

    const oldDateInput = document.getElementById('edit-date-added');
    if (oldDateInput && oldDateInput._flatpickr) oldDateInput._flatpickr.destroy();

    const modalCard = setCardSheetMode(true, { editing: true });
    modalCard.innerHTML = buildEditSheetHtml(card);
    document.getElementById('card-detail-overlay').classList.add('active');
    initDatePicker('#edit-date-added');

    // Enregistrer n'est actif qu'une fois un champ modifié
    editFormInitialState = readEditFormState();
    syncEditForm();
    const stage = modalCard.querySelector('.sheet-stage');
    stage.addEventListener('input', syncEditForm);
    stage.addEventListener('change', syncEditForm);
    stage.addEventListener('click', onEditFormClick);
    loadEditFinishes(card, stage);
}

// Les finitions qui existent vraiment pour cette carte arrivent après l'affichage
async function loadEditFinishes(card, stage) {
    const detail = card.tcgdex_id ? await fetchSetCardDetail({ id: card.tcgdex_id }) : null;
    if (!stage.isConnected) return;
    const current = document.getElementById('edit-finish').value;
    const options = detail?.localId ? buildFinishOptionsFromCard(detail) : EDIT_DEFAULT_FINISHES;
    stage.querySelector('[data-for="edit-finish"]').innerHTML = choiceButtonsHtml(withCurrentFinish(options, current), current);
}

function onEditFormClick(event) {
    const button = event.target.closest('button');
    if (!button) return;
    const choice = button.closest('.sheet-choice');
    if (choice) {
        document.getElementById(choice.dataset.for).value = button.dataset.value;
        choice.querySelectorAll('button').forEach(el => el.setAttribute('aria-pressed', String(el === button)));
    } else if (button.dataset.step) {
        const input = document.getElementById('edit-quantity');
        input.value = Math.min(100, Math.max(1, (parseInt(input.value, 10) || 1) + Number(button.dataset.step)));
    }
    syncEditForm();
}

function readEditFormState() {
    return JSON.stringify(EDIT_FORM_FIELD_IDS.map(id => document.getElementById(id)?.value ?? ''));
}

function syncEditForm() {
    const saveBtn = document.getElementById('edit-save-btn');
    if (!saveBtn) return;
    saveBtn.disabled = readEditFormState() === editFormInitialState;
    document.getElementById('edit-purchase-price-group').hidden = document.getElementById('edit-acquisition').value === 'pack';
    document.getElementById('edit-purchase-price-label').textContent = Number(document.getElementById('edit-quantity').value) > 1 ? 'Prix payé par carte' : 'Prix payé';
    document.getElementById('edit-note-counter').textContent = `${document.getElementById('edit-notes').value.length} / 300`;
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

export { buildEditSheetHtml, withCurrentFinish };
