// La page du Classeur qui tourne. Un feuillet recto verso pivote sur la reliure, posé par-dessus les vraies pages :
// celles-ci ne changent qu'à la fin, donc un geste abandonné n'a rien à défaire.
// Dépend de : renderBinderPageGrid (binder-view.js). Styles : css/binder.css (.binder-turn)
//
// Position du feuillet : 0 = à plat du côté droit de la reliure, 1 = à plat du côté gauche. Sur téléphone, le côté
// gauche est hors de l'écran : le feuillet s'arrête un peu après la verticale et s'efface.

const BINDER_PHONE_END = 0.6;
const BINDER_DRAG_RATIO = 1.5; // la page avance un peu plus vite que le doigt, sinon il faut traverser l'écran

const clampUnit = value => Math.min(1, Math.max(0, value));

// Sens de lecture 1 = page suivante. Sur ordinateur, revenir en arrière est le même mouvement dans l'autre sens.
export function getBinderTurnRange(direction, phone) {
    if (!phone) return direction > 0 ? [0, 1] : [1, 0];
    return direction > 0 ? [0, BINDER_PHONE_END] : [0.5, 0]; // au retour, la page est visible dès le premier geste
}

// Le bord de la page suit le doigt : on part de la distance parcourue pour retrouver l'angle.
export function getBinderDragProgress(distance, width, direction) {
    const [from, to] = getBinderTurnRange(direction, true);
    const edge = Math.cos(Math.PI * from) - direction * BINDER_DRAG_RATIO * Math.max(0, distance) / width;
    const position = Math.acos(Math.min(1, Math.max(-1, edge))) / Math.PI;
    return clampUnit((position - from) / (to - from));
}

// Un petit coup sec suffit ; revenir en arrière avant de lâcher annule. Vitesse en pixels par milliseconde.
export function shouldTurnBinderPage(distance, speed) {
    if (speed < -0.3) return false;
    return distance >= 56 || (distance > 15 && speed > 0.4);
}

export function getBinderTurnFrame(position, phone) {
    const lift = Math.sin(Math.PI * position);
    return {
        transform: `rotateY(${-180 * position}deg)`,
        leafOpacity: phone ? clampUnit((BINDER_PHONE_END - position) / 0.1) : 1,
        leafShade: 0.4 * lift,
        rightShade: position < 1 ? 0.55 * (1 - position) : 0,
        leftShade: position > 0.5 ? 0.45 * lift : 0
    };
}

function placeBinderLayer(parent, className, rect, content = '') {
    const layer = document.createElement('div');
    layer.className = className;
    Object.assign(layer.style, { position: 'absolute', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    layer.innerHTML = content;
    parent.appendChild(layer);
    return layer;
}

function binderPageHtml(cards, count) {
    return `<div class="binder-page-grid">${cards ? renderBinderPageGrid(cards, count) : ''}</div>`;
}

// target : { index, leftCards, rightCards, pageSize } de la destination. onEnd(terminé) une fois la page posée.
export function createBinderTurn({ book, direction, phone, target, onEnd }) {
    const [from, to] = getBinderTurnRange(direction, phone);
    const origin = book.getBoundingClientRect();
    const measure = element => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left - origin.left, top: rect.top - origin.top, width: rect.width, height: rect.height };
    };
    const leftPage = phone ? null : book.querySelector('.binder-page-left');
    const rightPage = book.querySelector(phone ? '.binder-page-left' : '.binder-page-right');
    const left = leftPage && measure(leftPage);
    const right = measure(rightPage);
    const spine = phone ? null : measure(book.querySelector('.binder-spine'));
    const hinge = spine ? spine.left + spine.width / 2 : right.left;
    const forward = direction > 0;

    const layer = document.createElement('div');
    layer.className = 'binder-turn';
    layer.setAttribute('aria-hidden', 'true');
    layer.inert = true;

    // La page qu'on découvre, en place dès le départ
    const newRight = phone ? target.leftCards : target.rightCards;
    const under = !phone || forward
        ? placeBinderLayer(layer, `binder-page binder-turn-under binder-page-${forward && !phone ? 'right' : 'left'}`,
            forward ? right : left, binderPageHtml(forward ? newRight : target.leftCards, target.pageSize))
        : null;
    const rightShade = placeBinderLayer(layer, 'binder-turn-shade binder-turn-shade-right', right);
    const leftShade = left && placeBinderLayer(layer, 'binder-turn-shade binder-turn-shade-left', left);

    // Le feuillet va de la reliure au bord extérieur de la page de droite
    const gap = right.left - hinge;
    const leafBox = placeBinderLayer(layer, 'binder-turn-leaf-box', { ...right, left: hinge, width: right.width + gap });
    const leaf = placeBinderLayer(leafBox, 'binder-turn-leaf', { left: 0, top: 0, width: right.width + gap, height: right.height });
    const face = (side, content) => {
        const element = placeBinderLayer(leaf, `binder-turn-face binder-turn-${side}`, { left: 0, top: 0, width: right.width + gap, height: right.height });
        const page = placeBinderLayer(element, `binder-page binder-page-${side === 'front' && !phone ? 'right' : 'left'}`,
            { left: side === 'front' ? gap : 0, top: 0, width: right.width, height: right.height });
        if (content instanceof Node) page.replaceChildren(content);
        else page.innerHTML = content;
        return { page, shade: placeBinderLayer(element, 'binder-turn-shade', { left: side === 'front' ? gap : 0, top: 0, width: right.width, height: right.height }) };
    };
    const front = face('front', forward ? rightPage.querySelector('.binder-page-grid').cloneNode(true) : binderPageHtml(newRight, target.pageSize));
    const back = face('back', phone ? ''
        : forward ? binderPageHtml(target.leftCards, target.pageSize) : leftPage.querySelector('.binder-page-grid').cloneNode(true));

    layer.querySelectorAll('img').forEach(image => { image.loading = 'eager'; });

    let progress = 0;
    let animations = [];
    let settling = false;
    let committing = false;
    let ended = false;

    const parts = [
        [leaf, frame => ({ transform: frame.transform })],
        [leafBox, frame => ({ opacity: frame.leafOpacity })],
        [front.shade, frame => ({ opacity: frame.leafShade })],
        [back.shade, frame => ({ opacity: frame.leafShade })],
        [rightShade, frame => ({ opacity: frame.rightShade })],
        ...(leftShade ? [[leftShade, frame => ({ opacity: frame.leftShade })]] : [])
    ];
    const frameAt = value => getBinderTurnFrame(from + (to - from) * value, phone);

    function moveTo(value) {
        progress = value;
        const frame = frameAt(value);
        parts.forEach(([element, pick]) => Object.assign(element.style, pick(frame)));
    }

    function end() {
        if (ended) return;
        ended = true;
        animations.forEach(animation => animation.cancel());
        if (committing) {
            // Les images déjà affichées passent dans les vraies pages : rien n'est rechargé, rien ne clignote
            const take = (page, source) => page.querySelector('.binder-page-grid').replaceWith(source.querySelector('.binder-page-grid'));
            take(rightPage, forward ? under : front.page);
            if (leftPage) take(leftPage, forward ? back.page : under);
        }
        layer.remove();
        onEnd(committing);
    }

    function settle(commit, { duration, easing }) {
        settling = true;
        committing = commit;
        const start = progress;
        const steps = Array.from({ length: 13 }, (_, i) => frameAt(start + ((commit ? 1 : 0) - start) * i / 12));
        animations = parts.map(([element, pick]) => element.animate(steps.map(pick), { duration, easing, fill: 'forwards' }));
        animations[0].onfinish = end;
    }

    moveTo(0);
    book.appendChild(layer);

    return {
        direction, target, moveTo, settle,
        width: right.width,
        get progress() { return progress; },
        get settling() { return settling; },
        get committing() { return committing; },
        hurry: () => animations.forEach(animation => animation.updatePlaybackRate(2.5)),
        finishNow: end,
        abort() { committing = false; ended = true; animations.forEach(animation => animation.cancel()); layer.remove(); }
    };
}
window.createBinderTurn = createBinderTurn;
window.getBinderDragProgress = getBinderDragProgress;
window.shouldTurnBinderPage = shouldTurnBinderPage;
