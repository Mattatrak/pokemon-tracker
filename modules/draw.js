// Tirage du soir - Pokémon Tracker
// Chaque soir, quelques cartes de la collection (sans les communes et peu communes) dont on garde la préférée. Les
// préférées d'un tour s'affrontent au tour suivant, jusqu'à la championne ; un nouveau tournoi repart le lendemain.
// Adresses : #/tirage (jeu), #/tirage/tournoi, #/tirage/rappel. Le rappel est une notification de l'appli iPhone
// (mobile/, module LocalNotifications de Capacitor), programmée sur le téléphone, sans serveur.
// Dépend de : allCollectionCards (tracker.js), markDashboardDirty/dashboardRerenderWidgetBody (dashboard.js),
// boosterHeader/boosterPlural (booster.js), newBoosterId (booster-history.js), finderImageUrl (finder.js),
// fetchAllRows (import-export.js), utils.js
// Etat possédé : tirages du compte (draws) et tirage en cours (drawPlay)

const DRAW_HASH = '#/tirage';
const DRAW_SIZE = 5;
const DRAW_DAY_START = 4; // heure : à 1 h du matin, on joue encore le tirage de la veille
const DRAW_RETRY_MS = 30 * 1000;
const DRAW_REMINDER_KEY = 'drawReminder'; // réglage propre à l'appareil : { on, hour }
const DRAW_REMINDER_DAYS = 14; // soirs programmés d'avance ; au-delà, sans ouvrir l'appli, les rappels s'arrêtent
const DRAW_NOTIFICATION_ID = 7000;

let draws = null; // null tant que la base n'a pas répondu
let drawsPromise = null;
let drawsError = null; // { error, at }
let drawPlay = null; // { day, step: 'open' | 'reveal' | 'choose', state, hand, index, pick }
let drawSaving = false;

// ===== CALCULS =====

function drawDay(date = new Date()) {
    const day = new Date(date);
    day.setHours(day.getHours() - DRAW_DAY_START);
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
}

// « Futuristic Rare » (30ᵉ Anniversaire) n'a pas d'icône de rareté, mais c'est une des plus rares
const drawRarityRank = card => (normalizeForMatch(card.rarity) === 'futuristic rare' ? RARITY_ORDER.length
    : RARITY_ORDER.indexOf(RARITY_ICON_MAP[normalizeForMatch(card.rarity)]));

// Une carte compte une fois, même en plusieurs exemplaires. Rareté inconnue (promo ancienne…) : gardée.
function getDrawableCards(cards) {
    const drawable = new Map();
    cards.forEach(card => {
        if (!card.tcgdex_id || !card.image || drawable.has(card.tcgdex_id)) return;
        if (['commune.webp', 'peu-commune.webp'].includes(RARITY_ICON_MAP[normalizeForMatch(card.rarity)])) return;
        drawable.set(card.tcgdex_id, card);
    });
    return drawable;
}

// Où en est le tournoi, d'après les soirs passés. pool : cartes du tour pas encore vues ; kept : préférées du tour.
// Les cartes ajoutées entrent au premier tour ; celles qui ont quitté la collection sortent du tournoi.
function computeDrawState(rows, cards) {
    const drawable = getDrawableCards(cards);
    const last = [...rows].sort((a, b) => a.drawn_on.localeCompare(b.drawn_on)).pop();
    let tournament = last ? last.tournament + (last.champion ? 1 : 0) : 1;
    let current = rows.filter(row => row.tournament === tournament);
    let round = Math.max(1, ...current.map(row => row.round));
    if (drawable.size < 2) return { drawable, tournament, round, pool: [], kept: [], entrants: 0, nights: current.length, empty: true };
    for (;;) {
        const inRound = current.filter(row => row.round === round);
        const seen = new Set(inRound.flatMap(row => row.cards));
        const entrants = round === 1 ? [...drawable.keys()]
            : [...new Set(current.filter(row => row.round === round - 1).map(row => row.winner))].filter(id => drawable.has(id));
        const pool = entrants.filter(id => !seen.has(id));
        const kept = [...new Set(inRound.map(row => row.winner))].filter(id => drawable.has(id));
        if (pool.length > 1) {
            return { drawable, tournament, round, pool, kept, entrants: pool.length + seen.size, nights: current.length, final: kept.length === 0 && pool.length <= DRAW_SIZE };
        }
        if (kept.length > 1) {
            round++;
        } else { // plus personne à opposer (cartes vendues) : nouveau tournoi
            tournament++;
            current = [];
            round = 1;
        }
    }
}

const drawNightsLeft = state => Math.ceil(state.pool.length / DRAW_SIZE);

// Même tirage pour un même soir, quel que soit l'appareil ou le nombre d'ouvertures de la page
function drawHash(text) {
    let hash = 2166136261;
    for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
    return (hash ^ (hash >>> 13)) >>> 0;
}

// Les soirs d'un tour ont presque le même nombre de cartes : jamais une carte seule le dernier soir
function pickDrawHand(state, day) {
    const size = Math.ceil(state.pool.length / drawNightsLeft(state));
    return [...state.pool].sort((a, b) => drawHash(day + a) - drawHash(day + b) || a.localeCompare(b))
        .slice(0, size).map(id => state.drawable.get(id))
        .sort((a, b) => drawRarityRank(a) - drawRarityRank(b)); // la plus rare à la fin, comme dans un booster
}

// Heures des prochains rappels, sans les soirs déjà joués
function getReminderDates(hour, playedDays, now = new Date()) {
    const [hours, minutes] = hour.split(':').map(Number);
    return Array.from({ length: DRAW_REMINDER_DAYS }, (_, index) =>
        new Date(now.getFullYear(), now.getMonth(), now.getDate() + index, hours, minutes))
        .filter(date => date > now && !playedDays.has(drawDay(date)));
}

function getDrawRoute() {
    const [, page, step] = window.location.hash.replace('#', '').split('/');
    if (page !== 'tirage') return null;
    return ['tournoi', 'rappel'].includes(step) ? step : 'jeu';
}

// ===== DONNÉES =====

const isDrawTableMissing = error => ['PGRST205', '42P01'].includes(error?.code);
const drawLoadErrorText = error => (isDrawTableMissing(error)
    ? 'Le script SQL du tirage du soir n\'a pas encore été lancé.' : 'Impossible de charger tes tirages.');

async function loadDraws() {
    if (draws) return draws;
    if (!drawsPromise) {
        drawsPromise = fetchAllRows('evening_draws').then(rows => {
            draws = rows;
            drawsError = null;
        }).catch(error => {
            console.error('Tirage du soir :', error);
            drawsError = { error, at: Date.now() };
            throw error;
        }).finally(() => { drawsPromise = null; });
    }
    await drawsPromise;
    return draws;
}

const todaysDraw = () => draws?.find(row => row.drawn_on === drawDay()) || null;

async function saveDraw(button) {
    if (drawSaving || !drawPlay?.pick) return;
    drawSaving = true;
    button.disabled = true;
    const { day, state, hand, pick } = drawPlay;
    const row = {
        id: newBoosterId(), drawn_on: day, tournament: state.tournament, round: state.round, cards: hand.map(card => card.tcgdex_id),
        winner: pick.tcgdex_id, winner_name: pick.name.replace(/[<>]/g, '').slice(0, 200) || pick.tcgdex_id,
        winner_image: pick.image.startsWith('https://') ? pick.image : null, champion: Boolean(state.final)
    };
    try {
        const { error } = await supabaseClient.from('evening_draws').insert(row);
        if (error?.code === '23505') { // déjà joué ce soir sur un autre appareil : son choix fait foi
            draws = null;
            await loadDraws();
            showMessage('Tu avais déjà fait ce tirage sur un autre appareil', 'info');
        } else if (error) {
            throw error;
        } else {
            draws = [...draws, row];
        }
        drawPlay = null;
        refreshDrawWidget();
        syncDrawReminder();
    } catch (error) {
        console.error('Tirage non enregistré :', error);
        showMessage(isDrawTableMissing(error) ? drawLoadErrorText(error) : 'Impossible d\'enregistrer ton choix, réessaie', 'error');
        if (button.isConnected) button.disabled = false;
        return;
    } finally {
        drawSaving = false;
    }
    if (getDrawRoute() === 'jeu') {
        renderDraw();
        window.scrollTo(0, 0);
    }
}

// ===== AFFICHAGE =====

const drawNoImage = '<span class="draw-noimg"><i class="ti ti-photo-off" aria-hidden="true"></i></span>';
const drawImage = (image, size = 'low') => (image ? `<img src="${escapeHtml(finderImageUrl(image, size))}" alt="">` : drawNoImage);
const drawPack = '<span class="booster-pack" aria-hidden="true"></span>';
const drawCardHtml = (image, name) => `${drawImage(image)}<small>${escapeHtml(name)}</small>`;
const winnerImage = (row, state) => state.drawable.get(row.winner)?.image || row.winner_image;

function bindDrawImageErrors(root) {
    if (root.dataset.bound) return false;
    root.dataset.bound = 'true';
    root.addEventListener('error', event => {
        if (event.target.tagName === 'IMG') event.target.outerHTML = drawNoImage;
    }, true);
    return true;
}

// --- Bloc de l'Accueil ---

function refreshDrawWidget() {
    markDashboardDirty();
    if (document.getElementById('tab-dashboard')?.classList.contains('active')) dashboardRerenderWidgetBody('dailyCard');
}

function renderDrawWidget() {
    const el = document.getElementById('dashboard-daily-card-body');
    if (!el) return;
    bindDrawImageErrors(el);
    if (!draws && !drawsPromise && !(drawsError && Date.now() - drawsError.at < DRAW_RETRY_MS)) {
        loadDraws().then(refreshDrawWidget, refreshDrawWidget);
    }
    const row = (thumb, title, text, action = '') => `
        <div class="draw-widget"><span class="draw-widget-thumb">${thumb}</span>
            <div><strong>${title}</strong><small>${text}</small>${action}</div></div>`;
    if (!draws) {
        el.innerHTML = row(drawPack, 'Tirage du soir', drawsError ? drawLoadErrorText(drawsError.error) : 'Chargement…');
        return;
    }
    const state = computeDrawState(draws, allCollectionCards);
    const today = todaysDraw();
    if (today) {
        el.innerHTML = row(drawImage(winnerImage(today, state)), escapeHtml(today.winner_name),
            `${today.champion ? 'Championne de ta collection' : 'Ta préférée ce soir'}. Prochain tirage demain.`);
    } else if (state.empty) {
        el.innerHTML = row(drawPack, 'Bientôt', 'Il te faut au moins deux cartes plus rares que « Peu commune ».');
    } else {
        const count = Math.ceil(state.pool.length / drawNightsLeft(state));
        el.innerHTML = row(drawPack, state.final ? 'C\'est la finale' : 'Prêt à ouvrir', `${count} cartes de ta collection`,
            `<a class="booster-link-btn primary" href="${DRAW_HASH}">Ouvrir le tirage</a>`);
    }
}

// --- Pages ---

async function renderDraw() {
    const root = document.getElementById('draw-root');
    const route = getDrawRoute();
    if (!root || !route) return;
    bindDrawEvents(root);
    if (route === 'rappel') return renderDrawReminder(root);
    if (!draws) {
        const hash = window.location.hash;
        root.innerHTML = `${boosterHeader('#/dashboard', 'Tirage du soir')}<div class="booster-message"><span class="loading"></span></div>`;
        try {
            await loadDraws();
        } catch (error) {
            if (window.location.hash === hash) root.innerHTML = `${boosterHeader('#/dashboard', 'Tirage du soir')}<div class="booster-message"><p>${drawLoadErrorText(error)}</p><button type="button" data-action="retry"><i class="ti ti-refresh" aria-hidden="true"></i> Réessayer</button></div>`;
            return;
        }
        if (window.location.hash !== hash) return;
    }
    if (route === 'tournoi') return renderDrawTournament(root);

    const today = todaysDraw();
    if (today) return renderDrawDone(root, today);
    if (drawPlay?.day !== drawDay()) {
        const state = computeDrawState(draws, allCollectionCards);
        if (state.empty) {
            drawPlay = null;
            root.innerHTML = `${boosterHeader('#/dashboard', 'Tirage du soir')}<div class="booster-message"><p>Il te faut au moins deux cartes plus rares que « Peu commune ».</p><a class="booster-link-btn primary" href="#/add">Ajouter une carte</a></div>`;
            return;
        }
        drawPlay = { day: drawDay(), step: 'open', state, hand: pickDrawHand(state, drawDay()), index: 0, pick: null };
    }
    drawPlay.hand.forEach(card => { new Image().src = finderImageUrl(card.image, 'high'); }); // prêtes avant d'être retournées
    drawPlayStep(root);
}

// from : côté d'où arrive la carte après un glissement ('right' ou 'left')
function drawPlayStep(root = document.getElementById('draw-root'), from = '') {
    const { step, hand, index, pick, state } = drawPlay;
    if (step === 'open') {
        root.innerHTML = `
            ${boosterHeader('#/dashboard', state.final ? 'La finale' : 'Tirage du soir')}
            <div class="draw-stage">
                <button type="button" class="draw-pack" data-action="open" aria-label="Ouvrir le booster">${drawPack}<strong>Tirage<br>du soir</strong><small>${hand.length} cartes</small></button>
                <p>Touche le booster pour l'ouvrir</p>
            </div>`;
    } else if (step === 'reveal') {
        const card = hand[index];
        root.innerHTML = `
            ${boosterHeader('#/dashboard', `Carte ${index + 1} sur ${hand.length}`)}
            <div class="draw-stage draw-swiping"${from ? ` data-from="${from}"` : ''}>
                <button type="button" class="draw-big" data-action="next" aria-label="${escapeHtml(card.name)}, carte suivante">${drawImage(card.image, 'high')}</button>
                <h2>${escapeHtml(card.name)}</h2>
                <small>${escapeHtml([card.series, card.number && `n° ${card.number}`].filter(Boolean).join(', '))}</small>
                <small>${escapeHtml(card.rarity || '')}</small>
                ${index === 0 ? '<p>Glisse la carte pour passer à la suivante</p>' : ''}
            </div>
            <button type="button" class="btn-primary draw-main" data-action="next">${index < hand.length - 1 ? 'Carte suivante' : 'Choisir ma préférée'}</button>`;
    } else {
        root.innerHTML = `
            ${boosterHeader('#/dashboard', state.final ? 'Qui gagne le tournoi ?' : 'Laquelle préfères-tu ?')}
            <div class="draw-grid" data-count="${hand.length}">${hand.map(card => `<button type="button" data-action="pick" data-id="${escapeHtml(card.tcgdex_id)}" aria-pressed="${pick === card}">${drawCardHtml(card.image, card.name)}</button>`).join('')}</div>
            <button type="button" class="btn-primary draw-main" data-action="keep"${pick && !drawSaving ? '' : ' disabled'}>${pick ? `Garder ${escapeHtml(pick.name)}` : 'Touche une carte'}</button>`;
    }
}

function renderDrawDone(root, today) {
    const state = computeDrawState(draws, allCollectionCards);
    const nights = draws.filter(row => row.tournament === today.tournament);
    let text;
    if (today.champion) {
        const beaten = new Set(nights.filter(row => row.round === 1).flatMap(row => row.cards)).size - 1;
        text = `Elle a battu ${beaten > 1 ? `tes ${beaten} autres belles cartes` : 'ton autre belle carte'} en ${boosterPlural(nights.length, 'soir')}. Un nouveau tournoi commence demain.`;
    } else if (state.round === today.round && state.tournament === today.tournament) {
        const left = drawNightsLeft(state);
        text = `Encore ${boosterPlural(left, 'soir')} avant ${state.kept.length + left <= DRAW_SIZE ? 'la finale' : 'le tour suivant'}.`;
    } else {
        text = state.final ? 'Ce tour est terminé. Demain, c\'est la finale.' : 'Ce tour est terminé. Demain, tes préférées s\'affrontent.';
    }
    const offerReminder = getNotifier() && !getDrawReminder().on;
    root.innerHTML = `
        ${boosterHeader('#/dashboard', 'Tirage du soir')}
        <div class="draw-stage">
            <div class="draw-big${today.champion ? ' champion' : ''}">${drawImage(winnerImage(today, state), 'high')}</div>
            <h2>${escapeHtml(today.winner_name)} est ${today.champion ? 'ta championne' : 'qualifiée'}</h2>
            <p>${text}</p>
        </div>
        <a class="booster-link-btn primary" href="#/dashboard">À demain</a>
        <a class="booster-link-btn" href="${DRAW_HASH}/tournoi">Voir mon tournoi</a>
        ${offerReminder ? `<a class="booster-link-btn" href="${DRAW_HASH}/rappel">Me le rappeler chaque soir</a>` : ''}`;
}

function renderDrawTournament(root) {
    const state = computeDrawState(draws, allCollectionCards);
    const today = todaysDraw();
    const champions = draws.filter(row => row.champion).sort((a, b) => b.drawn_on.localeCompare(a.drawn_on));
    const justWon = today?.champion;
    const left = drawNightsLeft(state);
    const qualified = state.kept.map(id => state.drawable.get(id));
    const date = value => value.split('-').reverse().join('/');
    root.innerHTML = `
        ${boosterHeader('#/dashboard', 'Mon tournoi', { end: `<a class="booster-link-btn" href="${DRAW_HASH}/rappel">Rappel</a>` })}
        ${state.empty ? '<p class="draw-hint">Il te faut au moins deux cartes plus rares que « Peu commune ».</p>' : justWon ? '<p class="draw-hint">Un nouveau tournoi commence demain.</p>' : `
            <div class="draw-lead">
                <strong>${state.final ? 'Finale' : state.round === 1 ? 'Premier tour' : `Tour ${state.round}`}</strong>
                <small>${boosterPlural(state.pool.length, 'carte')} à voir, encore ${boosterPlural(left, 'soir')}</small>
                <span class="goal-bar"><span style="width:${Math.round((1 - state.pool.length / state.entrants) * 100)}%"></span></span>
            </div>
            <h2>Qualifiées <small>${qualified.length}</small></h2>
            ${qualified.length > 0 ? `<div class="draw-grid">${qualified.map(card => `<button type="button" data-action="detail" data-row="${escapeHtml(String(card.id))}">${drawCardHtml(card.image, card.name)}</button>`).join('')}</div>` : '<p class="draw-hint">Ta préférée de chaque soir arrivera ici.</p>'}`}
        <h2>Championnes</h2>
        ${champions.length > 0 ? `<div class="draw-grid">${champions.map(row => `<div>${drawCardHtml(winnerImage(row, state), row.winner_name)}<small>${date(row.drawn_on)}</small></div>`).join('')}</div>` : '<p class="draw-hint">La gagnante de chaque tournoi restera ici.</p>'}
        ${today || state.empty ? '' : `<a class="booster-link-btn primary draw-main" href="${DRAW_HASH}">Ouvrir le tirage</a>`}`;
}

// ===== RAPPEL (appli iPhone) =====

// Fourni par l'appli depuis la version qui contient le module ; absent dans un navigateur
const getNotifier = () => window.Capacitor?.Plugins?.LocalNotifications || null;

function getDrawReminder() {
    try {
        const { on, hour } = JSON.parse(localStorage.getItem(DRAW_REMINDER_KEY)) || {};
        return { on: on === true, hour: /^([01]\d|2[0-3]):[0-5]\d$/.test(hour) ? hour : '20:30' };
    } catch {
        return { on: false, hour: '20:30' };
    }
}

let reminderQueue = Promise.resolve();

// Reprogramme les prochains soirs. L'un après l'autre : deux appels rapprochés ne se mélangent pas.
function syncDrawReminder() {
    const notifier = getNotifier();
    if (!notifier) return Promise.resolve(true);
    reminderQueue = reminderQueue.then(async () => {
        const { on, hour } = getDrawReminder();
        await notifier.cancel({ notifications: Array.from({ length: DRAW_REMINDER_DAYS }, (_, index) => ({ id: DRAW_NOTIFICATION_ID + index })) });
        if (!on) return true;
        const played = new Set((draws || []).map(row => row.drawn_on));
        const notifications = getReminderDates(hour, played).map((at, index) => ({
            id: DRAW_NOTIFICATION_ID + index, title: 'Ton tirage du soir est prêt', body: 'Tes cartes t\'attendent.', sound: 'default',
            schedule: { at }, extra: { page: DRAW_HASH }
        }));
        if (notifications.length > 0) await notifier.schedule({ notifications });
        return true;
    }).catch(error => {
        console.error('Rappel du tirage :', error);
        return false;
    });
    return reminderQueue;
}

async function changeDrawReminder(change) {
    const next = { ...getDrawReminder(), ...change };
    if (change.on) {
        const permission = await getNotifier().requestPermissions().catch(() => null);
        if (permission?.display !== 'granted') {
            showMessage('Autorise les notifications de Poké Tracker dans les Réglages de l\'iPhone', 'error');
            return renderDraw();
        }
    }
    localStorage.setItem(DRAW_REMINDER_KEY, JSON.stringify(next));
    const done = await syncDrawReminder();
    if (!done) showMessage('Le rappel n\'a pas pu être programmé, réessaie', 'error');
    else if ('on' in change) showMessage(next.on ? `Rappel chaque soir à ${next.hour.replace(':', ' h ')}` : 'Rappel coupé', 'success');
    if (getDrawRoute() === 'rappel') renderDraw();
}

function renderDrawReminder(root) {
    const { on, hour } = getDrawReminder();
    const header = boosterHeader(`${DRAW_HASH}/tournoi`, 'Rappel du soir');
    if (!getNotifier()) {
        root.innerHTML = `${header}<p class="draw-hint">${window.Capacitor?.isNativePlatform?.()
            ? 'Installe la dernière version de l\'appli avec SideStore pour recevoir le rappel.'
            : 'Le rappel existe dans l\'appli iPhone. Ici, le tirage t\'attend sur l\'Accueil.'}</p>`;
        return;
    }
    root.innerHTML = `
        ${header}
        <div class="draw-settings">
            <label><span><strong>Me le rappeler</strong><small>Une notification, seulement si tu n'as pas encore fait ton tirage</small></span><input type="checkbox" id="draw-reminder-on"${on ? ' checked' : ''}></label>
            ${on ? `<label><strong>Heure</strong><input type="time" id="draw-reminder-hour" value="${hour}"></label>` : ''}
        </div>
        <p class="draw-hint">Réglage propre à ce téléphone. Sans ouvrir l'appli pendant deux semaines, les rappels s'arrêtent.</p>`;
}

// Au démarrage : ouvre le tirage quand on touche la notification, et reprogramme les soirs suivants
function startDrawReminder() {
    let shownDay = drawDay();
    document.addEventListener('visibilitychange', () => { // appli restée ouverte depuis la veille
        if (document.visibilityState !== 'visible' || shownDay === drawDay()) return;
        shownDay = drawDay();
        refreshDrawWidget();
    });
    const notifier = getNotifier();
    if (!notifier) return;
    notifier.addListener('localNotificationActionPerformed', action => {
        if (action?.notification?.id >= DRAW_NOTIFICATION_ID && action.notification.id < DRAW_NOTIFICATION_ID + DRAW_REMINDER_DAYS) window.location.hash = DRAW_HASH;
    });
    const refresh = async () => {
        if (!getDrawReminder().on) return;
        draws = null; // un tirage a pu être fait sur un autre appareil
        await loadDraws().catch(() => {});
        refreshDrawWidget();
        if (draws) await syncDrawReminder(); // sinon les rappels déjà programmés restent en place
    };
    refresh();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !drawPlay) refresh(); });
}

async function clearDrawReminder() {
    localStorage.removeItem(DRAW_REMINDER_KEY);
    await syncDrawReminder();
}

// ===== GLISSEMENT D'UNE CARTE À L'AUTRE =====

const DRAW_SWIPE_START_PX = 10; // en deçà, ni glissement ni défilement : un simple appui
const DRAW_SWIPE_PX = 56;
let drawSwipe = null; // { id, x, y, card, moving }
let drawSwiped = false; // le relâchement déclenche aussi un clic, à ignorer

function stepDrawCard(step, from) {
    const index = drawPlay.index + step;
    if (index < 0) return;
    if (index < drawPlay.hand.length) drawPlay.index = index;
    else drawPlay.step = 'choose';
    drawPlayStep(undefined, from);
    window.scrollTo(0, 0);
}

function bindDrawSwipe(root) {
    root.addEventListener('pointerdown', event => {
        drawSwiped = false;
        const card = event.target.closest('button.draw-big');
        drawSwipe = card && event.isPrimary !== false ? { id: event.pointerId, x: event.clientX, y: event.clientY, card, moving: false } : null;
    });
    root.addEventListener('pointermove', event => {
        if (drawSwipe?.id !== event.pointerId) return;
        const [dx, dy] = [event.clientX - drawSwipe.x, event.clientY - drawSwipe.y];
        if (!drawSwipe.moving) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAW_SWIPE_START_PX) return;
            if (Math.abs(dx) < Math.abs(dy)) { drawSwipe = null; return; } // la page défile
            drawSwipe.moving = true;
            drawSwiped = true;
            drawSwipe.card.style.transition = 'none'; // la carte colle au doigt
        }
        drawSwipe.card.style.transform = `translateX(${dx}px) rotate(${dx / 30}deg)`;
    });
    const end = event => {
        if (drawSwipe?.id !== event.pointerId) return;
        const { card, x, moving } = drawSwipe;
        drawSwipe = null;
        if (!moving) return;
        setTimeout(() => { drawSwiped = false; }, 400); // au doigt, aucun clic ne suit : ne pas avaler le prochain
        const dx = event.type === 'pointerup' ? event.clientX - x : 0;
        if (dx <= -DRAW_SWIPE_PX) stepDrawCard(1, 'right');
        else if (dx >= DRAW_SWIPE_PX && drawPlay.index > 0) stepDrawCard(-1, 'left');
        else card.style.transform = card.style.transition = '';
    };
    // Sur la page entière : un doigt ou une souris peut finir son geste en dehors de la carte
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
}

// ===== ÉVÈNEMENTS =====

const DRAW_ACTIONS = {
    open: el => {
        if (el.classList.contains('opening')) return;
        el.classList.add('opening');
        const wait = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450;
        setTimeout(() => {
            if (drawPlay?.step !== 'open') return;
            drawPlay.step = 'reveal';
            if (getDrawRoute() === 'jeu') drawPlayStep();
        }, wait);
    },
    next: () => stepDrawCard(1),
    pick: el => {
        if (drawSaving) return;
        drawPlay.pick = drawPlay.hand.find(card => card.tcgdex_id === el.dataset.id);
        drawPlayStep();
        document.querySelector(`#draw-root [data-id="${CSS.escape(el.dataset.id)}"]`)?.focus({ preventScroll: true });
    },
    keep: saveDraw,
    detail: el => showCardDetail(allCollectionCards.find(card => String(card.id) === el.dataset.row)?.id),
    retry: () => renderDraw()
};

function bindDrawEvents(root) {
    if (!bindDrawImageErrors(root)) return;
    bindDrawSwipe(root);
    root.addEventListener('dragstart', event => event.preventDefault()); // à la souris, l'image se détacherait
    root.addEventListener('click', event => {
        if (drawSwiped) { drawSwiped = false; return; }
        const el = event.target.closest('[data-action]');
        if (el) DRAW_ACTIONS[el.dataset.action]?.(el);
    });
    root.addEventListener('change', event => {
        if (event.target.id === 'draw-reminder-on') changeDrawReminder({ on: event.target.checked });
        if (event.target.id === 'draw-reminder-hour' && event.target.value) changeDrawReminder({ hour: event.target.value });
    });
}

// ===== Exports window (modules chargés indépendamment, cf fin de tracker.js) =====
window.drawRarityRank = drawRarityRank; // souvenir du jour (memories.js)
window.renderDraw = renderDraw;
window.renderDrawWidget = renderDrawWidget;
window.startDrawReminder = startDrawReminder;
window.clearDrawReminder = clearDrawReminder;
window.resetDraws = () => { draws = null; drawPlay = null; }; // après une restauration (import-export.js)

// Pour les tests (Vitest)
export { drawDay, getDrawableCards, computeDrawState, pickDrawHand, getReminderDates, renderDraw, renderDrawWidget, startDrawReminder };
