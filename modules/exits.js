// Cartes vendues ou échangées - Pokémon Tracker
// Adresses : #/ventes (historique), /carte/<id> (vente ou échange d'une carte), /donner et /recevoir (choix d'une
// carte pour l'échange), /fait (confirmation).
// Dépend de : allCollectionCards/performCardAdd/refreshCollection (tracker.js), recordValueSnapshot (stats.js),
// fetchSetCardDetail/ensureTcgdexSeriesLoaded (progression.js), findCatalogueCards (cards.js), boosterHeader/
// boosterPlural/findBoosterSet (booster.js), newBoosterId (booster-history.js), finderImageUrl/parseFinderPaid/
// splitFinderPaid (finder.js), fetchAllRows (import-export.js), showConfirmModal (ui.js), utils.js
// Etat possédé : historique chargé (cardExits) et saisie en cours (exitDraft)
//
// Le retrait des cartes et l'écriture dans l'historique se font ensemble dans la base (record_card_exit,
// sql/migrations/2026-12-25_card_exits.sql) : une coupure ne peut pas faire disparaître une carte sans trace.
// Les cartes reçues sont ajoutées ensuite, une par une ; celles qui échouent restent à ajouter depuis l'historique.

const EXITS_HASH = '#/ventes';
const EXIT_STEPS = { carte: 'form', donner: 'give', recevoir: 'get', fait: 'done' };
const EXIT_PICK_LIMIT = 60;

let cardExits = null; // null tant que la base n'a pas répondu
let exitDraft = null;
let exitDone = null;
let exitBusy = false;
let exitFilter = 'all';
let exitOpenId = null;
let exitFromApp = false; // formulaire ouvert depuis une fiche : Retour y revient
let exitSearch = null; // recherche TCGdex en cours (AbortController)

// ===== CALCULS =====

const sumExit = (items, field) => items.reduce((sum, item) => sum + (Number(item[field]) || 0) * (item.quantity || 1), 0);

// Vente : prix de vente moins prix payé. Échange : valeur reçue moins valeur donnée, complément compris.
function getExitResult({ kind, cash, given, received }) {
    const money = Number(cash) || 0;
    const out = kind === 'sale' ? sumExit(given, 'paid') : sumExit(given, 'value') + Math.max(0, -money);
    const back = kind === 'sale' ? money : sumExit(received, 'value') + Math.max(0, money);
    return { out, back, result: Math.round((back - out) * 100) / 100 };
}

// Le prix payé des cartes données, corrigé du complément, passe sur les cartes reçues
function shareExitPaid(given, received, cash) {
    const paid = Math.max(0, Math.round((sumExit(given, 'paid') - cash) * 100) / 100);
    return splitFinderPaid(received.map(card => ({ price: card.value })), paid);
}

function summarizeExits(exits) {
    const sales = exits.filter(exit => exit.kind === 'sale');
    return {
        cash: sales.reduce((sum, exit) => sum + Number(exit.cash), 0),
        gain: sales.reduce((sum, exit) => sum + getExitResult(exit).result, 0),
        trades: exits.length - sales.length
    };
}

function getExitRoute() {
    const [, page, step, id] = window.location.hash.replace('#', '').split('/');
    if (page !== 'ventes') return { step: null };
    return { step: EXIT_STEPS[step] || 'list', id: id ? decodeURIComponent(id) : null };
}

const pendingExitCards = exit => exit.received.filter(card => card.card_id === null || card.card_id === undefined);
const exitCardById = id => allCollectionCards.find(card => String(card.id) === String(id));
const exitDate = value => String(value).slice(0, 10).split('-').reverse().join('/');
const exitSigned = value => `<span class="${value < 0 ? 'exit-loss' : value > 0 ? 'exit-gain' : ''}">${value > 0 ? '+' : ''}${formatPrice(value)}</span>`;

function todayForInput() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// ===== DONNÉES =====

async function loadCardExits() {
    if (!cardExits) cardExits = await fetchAllRows('card_exits');
    return cardExits;
}

function storeCardExit(exit) {
    if (cardExits) cardExits = [...cardExits.filter(other => other.id !== exit.id), exit];
}

// Fonction ou table absente : le script SQL n'a pas encore été lancé
const isExitTableMissing = error => ['PGRST202', 'PGRST205', '42P01', '42883'].includes(error?.code);

function exitErrorText(error) {
    if (isExitTableMissing(error)) return 'Le script SQL des ventes et échanges n\'a pas encore été lancé';
    if (/card_exit_quantity/.test(error?.message)) return 'Une de ces cartes n\'est plus dans ta collection en nombre suffisant';
    return 'Enregistrement impossible, rien n\'a été modifié. Réessaie';
}

// Ajoute à la collection les cartes reçues qui n'y sont pas encore. Renvoie le nombre d'échecs.
async function addReceivedCards(exit, onProgress = () => {}) {
    const received = exit.received.map(card => ({ ...card }));
    let failed = 0;
    for (const [index, card] of received.entries()) {
        if (card.card_id !== null && card.card_id !== undefined) continue;
        onProgress(index + 1, received.length);
        try {
            const detail = await fetchSetCardDetail({ id: card.tcgdex_id });
            if (!detail?.set) throw new Error(`Fiche TCGdex indisponible : ${card.tcgdex_id}`);
            const { row } = await performCardAdd(detail, {
                condition: card.condition, quantity: 1, acquisitionType: 'achat', purchasePrice: Number(card.paid) || 0,
                customImage: null, customDate: exit.done_on, finish: card.finish
            });
            card.card_id = row?.id ?? 0; // 0 : ajoutée, mais la base n'a pas renvoyé la ligne
            if (row?.image) card.image = row.image;
        } catch (error) {
            console.error('Ajout d\'une carte reçue :', error);
            failed++;
            continue;
        }
        const save = () => supabaseClient.from('card_exits').update({ received }).eq('id', exit.id);
        let { error } = await save();
        if (error) ({ error } = await save());
        if (error) console.error('Carte reçue ajoutée mais non notée dans l\'historique :', error);
        exit.received = received;
        storeCardExit(exit);
    }
    return failed;
}

async function refreshAfterExit() {
    await refreshCollection();
    await recordValueSnapshot();
}

// ===== SAISIE =====

function newExitDraft(cardId) {
    return {
        id: newBoosterId(), cardId, kind: 'sale', quantity: 1, price: '', date: todayForInput(),
        given: [{ id: cardId, quantity: 1 }], received: [], cash: '', cashIn: true
    };
}

// Appelée depuis la fiche d'une carte
function openCardExit(cardId) {
    exitDraft = newExitDraft(cardId);
    exitFromApp = true;
    closeCardDetail({ instant: true });
    window.location.hash = `${EXITS_HASH}/carte/${cardId}`;
}

// Saisie en cours, au format de l'historique. error : ce qui empêche d'enregistrer, '' si tout va bien,
// null s'il manque simplement quelque chose.
function readExitDraft(draft) {
    const sale = draft.kind === 'sale';
    const lines = sale ? [{ id: draft.cardId, quantity: draft.quantity }] : draft.given;
    const given = lines.map(({ id, quantity }) => {
        const card = exitCardById(id);
        return { card_id: card.id, quantity, paid: Number(card.purchase_price) || 0, value: getCardValue(card) };
    });
    const typed = sale ? draft.price : draft.cash;
    const amount = parseFinderPaid(typed);
    let cash = amount ?? 0;
    if (sale && typed.trim() === '') cash = Math.round(sumExit(given, 'value') * 100) / 100;
    if (!sale && !draft.cashIn) cash = -cash;
    const received = sale ? [] : draft.received;

    let error = '';
    if (typed.trim() !== '' && amount === null) error = 'Ce montant n\'est pas lisible.';
    else if (!draft.date || draft.date > todayForInput()) error = 'Choisis une date, au plus tard aujourd\'hui.';
    else if (!sale && (given.length === 0 || (received.length === 0 && cash <= 0))) error = null;
    return { exit: { id: draft.id, kind: draft.kind, done_on: draft.date, cash, given, received }, error };
}

async function saveCardExit(button) {
    if (exitBusy || !exitDraft) return;
    const { exit: draft, error: problem } = readExitDraft(exitDraft);
    if (problem !== '') return;
    exitBusy = true;
    button.disabled = true;
    button.textContent = 'Enregistrement…';
    try {
        const shares = shareExitPaid(draft.given, draft.received, draft.cash);
        const { data, error } = await supabaseClient.rpc('record_card_exit', {
            p_id: draft.id, p_kind: draft.kind, p_done_on: draft.done_on, p_cash: draft.cash,
            p_given: draft.given.map(({ card_id, quantity, value }) => ({ card_id, quantity, value })),
            p_received: draft.received.map((card, index) => ({ ...card, paid: shares[index], card_id: null }))
        });
        if (error) throw error;
        const exit = Array.isArray(data) ? data[0] : data;
        storeCardExit(exit);
        // Déjà parti de la collection : un nouvel essai ne doit plus repartir de cette saisie
        exitDraft = null;
        const failed = await addReceivedCards(exit, (index, total) => { button.textContent = `Ajout ${index}/${total}…`; });
        exitDone = { exit, failed };
        await refreshAfterExit().catch(refreshError => console.error('Mise à jour après une vente ou un échange :', refreshError));
        if (getExitRoute().step === 'form') window.location.replace(`${EXITS_HASH}/fait`);
        else showMessage(exit.kind === 'sale' ? 'Vente enregistrée' : 'Échange enregistré', 'success');
    } catch (error) {
        console.error('Vente ou échange non enregistré :', error);
        showMessage(exitErrorText(error), 'error');
        if (/card_exit_quantity/.test(error?.message)) await refreshCollection();
        if (getExitRoute().step === 'form') renderExits();
    } finally {
        exitBusy = false;
    }
}

async function retryReceivedCards(button) {
    const exit = cardExits.find(other => other.id === button.dataset.id);
    if (exitBusy || !exit) return;
    exitBusy = true;
    button.disabled = true;
    try {
        const failed = await addReceivedCards(exit);
        await refreshAfterExit();
        if (failed > 0) showMessage(`${boosterPlural(failed, 'carte reçue', 'cartes reçues')} toujours pas ajoutée${failed > 1 ? 's' : ''}, réessaie plus tard`, 'error');
        else showMessage('Cartes reçues ajoutées à ta collection', 'success');
    } finally {
        exitBusy = false;
    }
    if (getExitRoute().step === 'list') renderExitList();
}

async function undoCardExit(button) {
    const exit = cardExits.find(other => other.id === button.dataset.id);
    if (exitBusy || !exit) return;
    const text = exit.kind === 'sale'
        ? 'Annuler cette vente ? La carte revient dans ta collection.'
        : 'Annuler cet échange ? Les cartes données reviennent, les cartes reçues quittent ta collection.';
    if (!await showConfirmModal(text, exit.kind === 'sale' ? 'Annuler la vente' : 'Annuler l\'échange')) return;
    exitBusy = true;
    button.disabled = true;
    try {
        const { data: missing, error } = await supabaseClient.rpc('undo_card_exit', { p_id: exit.id });
        if (error) throw error;
        cardExits = cardExits.filter(other => other.id !== exit.id);
        showMessage(missing > 0
            ? `C'est annulé. ${boosterPlural(missing, 'carte reçue n\'était', 'cartes reçues n\'étaient')} plus dans ta collection.`
            : 'C\'est annulé, tes cartes sont revenues', 'success');
        await refreshAfterExit().catch(refreshError => console.error('Mise à jour après une annulation :', refreshError));
    } catch (error) {
        console.error('Annulation impossible :', error);
        showMessage('Annulation impossible, rien n\'a été modifié. Réessaie', 'error');
        button.disabled = false;
    } finally {
        exitBusy = false;
    }
    if (getExitRoute().step === 'list') renderExitList();
}

// ===== AFFICHAGE =====

const exitNoImage = '<span class="exit-pic"><i class="ti ti-photo-off" aria-hidden="true"></i></span>';
function exitImage(card) {
    const url = finderImageUrl(card.image);
    return url ? `<img class="exit-pic" src="${escapeHtml(url)}" alt="" loading="lazy">` : exitNoImage;
}

const exitCardDetails = card => escapeHtml([card.series, `n° ${card.number}`,
    card.condition && card.condition !== 'NM' ? card.condition : '', card.finish && card.finish !== 'normal' ? card.finish : ''].filter(Boolean).join(', '));

async function renderExits() {
    const root = document.getElementById('exits-root');
    const { step, id } = getExitRoute();
    if (!root || !step) return;
    bindExitEvents(root);
    if (step === 'list') return renderExitHistory(root);
    if (step === 'done') return exitDone ? renderExitDone(root) : window.location.replace(EXITS_HASH);
    if (step === 'form' && !exitBusy && String(exitDraft?.cardId) !== id) {
        exitDraft = newExitDraft(id);
        exitFromApp = false;
    }
    // Carte partie entre-temps (autre appareil, lien ancien) ou saisie perdue après un rechargement
    if (!exitDraft || !exitCardById(exitDraft.cardId)) return exitBusy ? undefined : window.location.replace(EXITS_HASH);
    exitDraft.given = exitDraft.given.filter(line => exitCardById(line.id));
    if (step === 'form') renderExitForm(root);
    else renderExitPicker(root, step);
}

const exitStepper = (index, quantity, max) => (max > 1 ? `
    <span class="booster-stepper">
        <button type="button" data-action="quantity" data-index="${index}" data-delta="-1" aria-label="Un exemplaire de moins"${quantity <= 1 ? ' disabled' : ''}>−</button>
        <strong aria-live="polite">${quantity}</strong>
        <button type="button" data-action="quantity" data-index="${index}" data-delta="1" aria-label="Un exemplaire de plus"${quantity >= max ? ' disabled' : ''}>+</button>
    </span>` : '');

function renderExitForm(root) {
    const draft = exitDraft;
    const sale = draft.kind === 'sale';
    const card = exitCardById(draft.cardId);
    const max = Number(card.quantity || 1);
    draft.quantity = Math.min(draft.quantity, max);
    const toggle = (action, value, label, active) =>
        `<button type="button" class="view-toggle-btn${active ? ' active' : ''}" data-action="${action}" data-value="${value}" aria-pressed="${active}">${label}</button>`;
    const remove = (list, index, name) =>
        `<button type="button" class="exit-remove" data-action="remove" data-list="${list}" data-index="${index}" aria-label="Retirer ${escapeHtml(name)}"><i class="ti ti-x" aria-hidden="true"></i></button>`;
    const date = `<div><label for="exit-date">Date</label><input type="date" id="exit-date" value="${draft.date}" max="${todayForInput()}"></div>`;

    const saleHtml = () => `
        <div class="exit-row">${exitImage(card)}<span class="exit-name"><strong>${escapeHtml(card.name)}</strong><small>${exitCardDetails(card)}</small><small>Valeur : ${formatPrice(getCardValue(card))}</small></span>${exitStepper('sale', draft.quantity, max)}</div>
        <div class="exit-fields">
            <div><label for="exit-price">Prix de vente${draft.quantity > 1 ? ' (total)' : ''}</label>
                <input type="text" id="exit-price" inputmode="decimal" autocomplete="off" value="${escapeHtml(draft.price)}" placeholder="${formatPrice(getCardValue(card) * draft.quantity)}"></div>
            ${date}
        </div>`;
    const tradeHtml = () => `
        <h2>Tu donnes</h2>
        ${draft.given.map((line, index) => {
            const given = exitCardById(line.id);
            line.quantity = Math.min(line.quantity, Number(given.quantity || 1));
            return `<div class="exit-row">${exitImage(given)}<span class="exit-name"><strong>${escapeHtml(given.name)}</strong><small>${exitCardDetails(given)}</small><small>${formatPrice(getCardValue(given))}</small></span>${exitStepper(index, line.quantity, Number(given.quantity || 1))}${remove('given', index, given.name)}</div>`;
        }).join('')}
        <a class="exit-add" href="${EXITS_HASH}/donner"><i class="ti ti-plus" aria-hidden="true"></i> ${draft.given.length > 0 ? 'Une autre carte' : 'Une carte'}</a>
        <h2>Tu reçois</h2>
        ${draft.received.map((received, index) => `<div class="exit-row">${exitImage(received)}<span class="exit-name"><strong>${escapeHtml(received.name)}</strong><small>${exitCardDetails(received)}</small><small>${received.value > 0 ? formatPrice(received.value) : 'Prix inconnu'}</small></span>${remove('received', index, received.name)}</div>`).join('')}
        <a class="exit-add" href="${EXITS_HASH}/recevoir"><i class="ti ti-plus" aria-hidden="true"></i> Une carte reçue</a>
        <div class="exit-fields">
            <div><label for="exit-cash">Complément en argent</label>
                <input type="text" id="exit-cash" inputmode="decimal" autocomplete="off" value="${escapeHtml(draft.cash)}" placeholder="Facultatif">
                <div class="view-toggle" role="group" aria-label="Sens du complément">${toggle('cash', 'in', 'Reçu', draft.cashIn)}${toggle('cash', 'out', 'Donné', !draft.cashIn)}</div></div>
            ${date}
        </div>`;

    root.innerHTML = `
        ${boosterHeader('#/collection', 'Vendue ou échangée')}
        <div class="exit-form">
            <div class="view-toggle exit-kind" role="group" aria-label="Type de départ">${toggle('kind', 'sale', 'Vendue', sale)}${toggle('kind', 'trade', 'Échangée', !sale)}</div>
            ${sale ? saleHtml() : tradeHtml()}
            <div id="exit-sum" aria-live="polite"></div>
            <button type="button" class="btn-primary" id="exit-save" data-action="save">${sale ? 'Enregistrer la vente' : 'Enregistrer l\'échange'}</button>
        </div>`;
    renderExitSum();
}

function renderExitSum() {
    const { exit, error } = readExitDraft(exitDraft);
    const { out, back, result } = getExitResult(exit);
    const sale = exit.kind === 'sale';
    document.getElementById('exit-save').disabled = error !== '';
    document.getElementById('exit-sum').innerHTML = error ? `<p class="exit-error">${error}</p>` : `
        <dl class="exit-sum">
            <div><dt>${sale ? 'Prix payé' : 'Valeur donnée'}</dt><dd>${formatPrice(out)}</dd></div>
            <div><dt>${sale ? 'Prix de vente' : 'Valeur reçue'}</dt><dd>${formatPrice(back)}</dd></div>
            <div><dt>${sale ? (result < 0 ? 'Perte' : 'Gain') : 'Différence'}</dt><dd>${exitSigned(result)}</dd></div>
        </dl>`;
}

// --- Choix d'une carte ---

function renderExitPicker(root, step) {
    const give = step === 'give';
    exitSearch?.abort();
    root.innerHTML = `
        ${boosterHeader(`${EXITS_HASH}/carte/${encodeURIComponent(exitDraft.cardId)}`, give ? 'Quelle carte donnes-tu ?' : 'Quelle carte reçois-tu ?', { hint: give ? 'Parmi les cartes de ta collection' : 'Parmi toutes les cartes' })}
        <div class="exit-form">
            <input type="search" id="exit-search" data-step="${step}" placeholder="${give ? 'Nom, série ou numéro' : 'Nom et numéro, par exemple « mew 151 »'}" aria-label="Chercher une carte" autocomplete="off">
            <div id="exit-results"></div>
        </div>`;
    if (give) renderExitGiveResults('');
    // Noms des séries dans les résultats
    else ensureTcgdexSeriesLoaded().catch(error => console.error('Séries TCGdex :', error));
}

const exitPickRow = (action, id, card, price) => `
    <button type="button" class="exit-row" data-action="${action}" data-id="${escapeHtml(id)}">
        ${exitImage(card)}<span class="exit-name"><strong>${escapeHtml(card.name)}</strong><small>${exitCardDetails(card)}</small></span>${price}
    </button>`;

function renderExitGiveResults(search) {
    const words = normalizeForMatch(search).split(/\s+/).filter(Boolean);
    const cards = allCollectionCards
        .filter(card => !exitDraft.given.some(line => String(line.id) === String(card.id)))
        .filter(card => {
            const text = normalizeForMatch(`${card.name} ${card.series} ${card.number}`);
            return words.every(word => text.includes(word));
        });
    document.getElementById('exit-results').innerHTML = cards.slice(0, EXIT_PICK_LIMIT)
        .map(card => exitPickRow('pick-given', card.id, card, `<span class="exit-value">${formatPrice(getCardValue(card))}</span>`)).join('')
        + (cards.length > EXIT_PICK_LIMIT ? '<p class="exit-hint">Précise ta recherche pour voir les autres cartes.</p>' : '')
        || '<p class="exit-hint">Aucune carte de ta collection ne correspond.</p>';
}

const searchReceivedCards = debounce(async search => {
    const results = () => (getExitRoute().step === 'get' ? document.getElementById('exit-results') : null);
    exitSearch?.abort();
    const controller = new AbortController();
    exitSearch = controller;
    if (!results()) return;
    if (search.trim().length < 2) {
        results().innerHTML = '';
        return;
    }
    results().innerHTML = '<div class="booster-message"><span class="loading"></span></div>';
    let found = { cards: [], failed: true };
    try {
        found = await findCatalogueCards(search.trim(), controller.signal);
    } catch (error) {
        if (!controller.signal.aborted) console.error('Recherche d\'une carte reçue :', error);
    }
    if (controller.signal.aborted || !results()) return;
    // « mew 151 » : Mew avant Mewtwo
    const words = normalizeForMatch(search).split(/\s+/).filter(Boolean);
    const exactWords = card => normalizeForMatch(card.name).split(/[\s-]+/).filter(word => words.includes(word)).length;
    const cards = [...found.cards].sort((a, b) => exactWords(b) - exactWords(a)).slice(0, EXIT_PICK_LIMIT)
        .map(card => ({ id: card.id, name: card.name, number: card.localId, image: card.image, series: findBoosterSet(getSetIdFromTcgdexId(card.id))?.name || '' }));
    results().innerHTML = cards.map(card => exitPickRow('pick-received', card.id, card, '')).join('')
        + (found.cards.length > EXIT_PICK_LIMIT ? '<p class="exit-hint">Ajoute le numéro ou la série pour trouver plus vite.</p>' : '')
        || `<p class="exit-hint">${found.failed ? 'TCGdex ne répond pas, réessaie dans un instant.' : 'Aucune carte trouvée.'}</p>`;
}, 350);

function pickGivenCard(el) {
    exitDraft.given.push({ id: exitCardById(el.dataset.id).id, quantity: 1 });
    window.history.back();
}

async function pickReceivedCard(el) {
    const draft = exitDraft;
    el.disabled = true;
    const detail = await fetchSetCardDetail({ id: el.dataset.id });
    if (getExitRoute().step !== 'get' || draft !== exitDraft || !el.isConnected) return;
    if (!detail?.set) {
        el.disabled = false;
        showMessage('TCGdex ne répond pas, réessaie', 'error');
        return;
    }
    draft.received.push({
        tcgdex_id: detail.id, name: detail.name, series: detail.set.name || '', number: String(detail.localId ?? ''), rarity: detail.rarity || '',
        image: detail.image || '', condition: 'NM', finish: 'normal', quantity: 1, value: getMarketValueForFinish(detail, 'normal') || 0
    });
    window.history.back();
}

// --- Confirmation ---

function renderExitDone(root) {
    const { exit, failed } = exitDone;
    const sale = exit.kind === 'sale';
    const { result } = getExitResult(exit);
    const count = exit.given.reduce((sum, card) => sum + card.quantity, 0);
    const added = exit.received.length - failed;
    const lines = sale
        ? [`${count > 1 ? `${count} exemplaires quittent` : `${escapeHtml(exit.given[0].name)} quitte`} ta collection.`,
            result === 0 ? 'Vendue au prix que tu l\'avais payée.' : `Tu ${result < 0 ? 'perds' : 'gagnes'} ${formatPrice(Math.abs(result))} par rapport au prix payé.`]
        : [`${boosterPlural(count, 'carte donnée', 'cartes données')}${added > 0 ? `, ${boosterPlural(added, 'carte ajoutée', 'cartes ajoutées')} à ta collection` : ''}.`,
            failed > 0 ? `${boosterPlural(failed, 'carte reçue n\'a pas pu être ajoutée', 'cartes reçues n\'ont pas pu être ajoutées')} : réessaie depuis l'historique.` : ''];
    root.innerHTML = `
        <div class="booster-done">
            <span class="booster-done-icon"><i class="ti ti-check" aria-hidden="true"></i></span>
            <h1>${sale ? 'Vente enregistrée' : 'Échange enregistré'}</h1>
            <p>${lines.filter(Boolean).join('<br>')}</p>
            <a class="booster-link-btn primary" href="${EXITS_HASH}">Voir l'historique</a>
            <a class="booster-link-btn" href="#/collection">Revenir à ma collection</a>
        </div>`;
}

// --- Historique ---

async function renderExitHistory(root) {
    const title = boosterHeader('#/collection', 'Vendues et échangées');
    if (!cardExits) {
        root.innerHTML = `${title}<div class="booster-message"><span class="loading"></span></div>`;
        try {
            await loadCardExits();
        } catch (error) {
            console.error('Historique des ventes et échanges :', error);
            if (getExitRoute().step === 'list') {
                root.innerHTML = `${title}<div class="booster-message"><p>${isExitTableMissing(error) ? exitErrorText(error) : 'Impossible de charger l\'historique'}.</p><button type="button" data-action="retry"><i class="ti ti-refresh" aria-hidden="true"></i> Réessayer</button></div>`;
            }
            return;
        }
        if (getExitRoute().step !== 'list') return;
    }
    root.innerHTML = `${title}<div id="exit-list"></div>`;
    renderExitList();
}

function renderExitList() {
    const container = document.getElementById('exit-list');
    if (!container) return;
    if (cardExits.length === 0) {
        container.innerHTML = `
            <div class="booster-message"><p>Aucune vente ni échange pour l'instant.</p>
                <p>Ouvre la fiche d'une carte, puis touche « Vendue ou échangée ».</p></div>`;
        return;
    }
    const { cash, gain, trades } = summarizeExits(cardExits);
    const chip = (value, label) => `<button type="button" class="booster-chip" data-action="filter" data-value="${value}" aria-pressed="${exitFilter === value}">${label}</button>`;
    const exits = cardExits.filter(exit => exitFilter === 'all' || exit.kind === exitFilter)
        .sort((a, b) => b.done_on.localeCompare(a.done_on) || new Date(b.created_at) - new Date(a.created_at));
    container.innerHTML = `
        <div class="booster-summary">
            <div><strong>${formatPrice(cash)}</strong><span>de ventes</span></div>
            <div><strong>${exitSigned(gain)}</strong><span>gain sur ventes</span></div>
            <div><strong>${trades}</strong><span>${trades > 1 ? 'échanges' : 'échange'}</span></div>
        </div>
        <div class="booster-chips" role="group" aria-label="Afficher">${chip('all', 'Tout')}${chip('sale', 'Ventes')}${chip('trade', 'Échanges')}</div>
        ${exits.map(exitRowHtml).join('') || '<div class="booster-message"><p>Rien ici pour l\'instant.</p></div>'}`;
}

function exitRowHtml(exit) {
    const sale = exit.kind === 'sale';
    const { out, back, result } = getExitResult(exit);
    const names = cards => cards.map(card => `${escapeHtml(card.name)}${card.quantity > 1 ? ` ×${card.quantity}` : ''}`).join(', ');
    const pending = pendingExitCards(exit).length;
    const open = exitOpenId === exit.id;
    const subtitle = sale ? 'Vendue' : exit.received.length > 0 ? `Contre ${names(exit.received)}` : 'Échangée';
    const cash = Number(exit.cash);
    return `
        <button type="button" class="exit-row${open ? ' open' : ''}" data-action="open" data-id="${exit.id}" aria-expanded="${open}">
            ${exitImage(exit.given[0] || {})}
            <span class="exit-name"><strong>${names(exit.given)}</strong><small>${subtitle}</small><small>${exitDate(exit.done_on)}${pending > 0 ? ', <span class="exit-loss">carte reçue à ajouter</span>' : ''}</small></span>
            <span class="exit-value">${sale ? `${formatPrice(back)}<small>${exitSigned(result)}</small>` : `${exitSigned(result)}<small>en valeur</small>`}</span>
        </button>
        ${open ? `
        <div class="exit-detail">
            <p>${sale ? `Payé : ${formatPrice(out)}. Vendu : ${formatPrice(back)}.` : `Valeur donnée : ${formatPrice(out)}. Valeur reçue : ${formatPrice(back)}.`}</p>
            ${!sale && cash !== 0 ? `<p>Complément ${cash > 0 ? 'reçu' : 'donné'} : ${formatPrice(Math.abs(cash))}.</p>` : ''}
            ${pending > 0 ? `<button type="button" class="btn-primary" data-action="retry-received" data-id="${exit.id}">Ajouter ${boosterPlural(pending, 'carte reçue', 'cartes reçues')}</button>` : ''}
            <button type="button" class="exit-undo" data-action="undo" data-id="${exit.id}">Annuler ${sale ? 'cette vente' : 'cet échange'}</button>
        </div>` : ''}`;
}

// ===== ÉVÈNEMENTS =====

const EXIT_ACTIONS = {
    kind: el => { exitDraft.kind = el.dataset.value; },
    cash: el => { exitDraft.cashIn = el.dataset.value === 'in'; },
    quantity: el => {
        const line = el.dataset.index === 'sale' ? exitDraft : exitDraft.given[el.dataset.index];
        line.quantity = Math.max(1, line.quantity + Number(el.dataset.delta));
    },
    remove: el => { exitDraft[el.dataset.list].splice(el.dataset.index, 1); }
};
const EXIT_PAGE_ACTIONS = {
    'pick-given': pickGivenCard,
    'pick-received': pickReceivedCard,
    save: saveCardExit,
    undo: undoCardExit,
    'retry-received': retryReceivedCards,
    retry: () => renderExits(),
    filter: el => { exitFilter = el.dataset.value; renderExitList(); },
    open: el => { exitOpenId = exitOpenId === el.dataset.id ? null : el.dataset.id; renderExitList(); }
};

function bindExitEvents(root) {
    if (root.dataset.bound) return;
    root.dataset.bound = 'true';
    root.addEventListener('click', event => {
        const { step } = getExitRoute();
        // Retour retrouve la page d'où l'on vient, à la même position
        if (event.target.closest('.booster-back') && (step === 'give' || step === 'get' || (step === 'form' && exitFromApp))) {
            event.preventDefault();
            window.history.back();
            return;
        }
        const el = event.target.closest('[data-action]');
        if (!el) return;
        if (EXIT_ACTIONS[el.dataset.action]) {
            if (exitBusy) return;
            EXIT_ACTIONS[el.dataset.action](el);
            renderExitForm(root);
        } else EXIT_PAGE_ACTIONS[el.dataset.action]?.(el);
    });
    root.addEventListener('input', event => {
        const { id, value, dataset } = event.target;
        const field = { 'exit-price': 'price', 'exit-cash': 'cash', 'exit-date': 'date' }[id];
        if (field && exitDraft && !exitBusy) {
            exitDraft[field] = value;
            renderExitSum();
        }
        if (id === 'exit-search') {
            if (dataset.step === 'give') renderExitGiveResults(value);
            else searchReceivedCards(value);
        }
    });
    root.addEventListener('error', event => {
        if (event.target.tagName === 'IMG') event.target.outerHTML = exitNoImage;
    }, true);
}

// ===== Exports window (modules chargés indépendamment, cf fin de tracker.js) =====
window.renderExits = renderExits;
window.openCardExit = openCardExit;
window.resetCardExits = () => { cardExits = null; }; // après une restauration (import-export.js)

// Pour les tests (Vitest)
export { getExitResult, shareExitPaid, summarizeExits, getExitRoute, renderExits, openCardExit, saveCardExit };
