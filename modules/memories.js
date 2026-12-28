// Souvenir du jour - Pokémon Tracker
// Une ligne en haut de l'Accueil quand des cartes sont entrées dans la collection il y a six mois, un an, deux ans…
// jour pour jour. Les autres jours, rien ne s'affiche. La date est celle de la fiche (« Ajoutée le »), modifiable.
// Dépend de : allCollectionCards (tracker.js), showCardDetail (card-detail.js), loadBoosterOpenings
// (booster-history.js), drawRarityRank (draw.js), escapeHtml/formatPrice (utils.js)

const MEMORY_MAX_CARDS = 18; // au-delà (import, gros achat), les plus rares suffisent

let memoryOpenDay = null; // jour dont la liste est dépliée : un nouvel affichage de l'Accueil ne la referme pas
let memoryOpenings = null;
let memoryOpeningsAsked = false;

// ===== CALCULS =====

const isSameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

// 31 août + 6 mois = 28 février : une date qui n'existe pas tombe le dernier jour du mois
function addMonths(date, months) {
    const target = new Date(date.getFullYear(), date.getMonth() + months, 1);
    const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    target.setDate(Math.min(date.getDate(), lastDay));
    return target;
}

// Nombre de mois si `today` est l'anniversaire de `value` (6, 12, 24, 36…), sinon null
function getMemoryMonths(value, today) {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return null;
    const months = (today.getFullYear() - date.getFullYear()) * 12 + today.getMonth() - date.getMonth();
    if (months !== 6 && (months < 12 || months % 12 !== 0)) return null;
    return isSameDay(addMonths(date, months), today) ? months : null;
}

// Un seul souvenir par jour, le plus ancien
function findMemory(cards, today = new Date()) {
    const byMonths = new Map();
    cards.forEach(card => {
        const months = getMemoryMonths(card.created_at, today);
        if (months) byMonths.set(months, [...(byMonths.get(months) || []), card]);
    });
    if (byMonths.size === 0) return null;
    const months = Math.max(...byMonths.keys());
    const found = byMonths.get(months).sort((a, b) => drawRarityRank(b) - drawRarityRank(a));
    return { months, cards: found, date: new Date(found[0].created_at) };
}

function getMemoryTitle(months) {
    if (months === 6) return 'Il y a six mois';
    return months === 12 ? 'Il y a un an' : `Il y a ${months / 12} ans`;
}

function describeMemory({ cards, date }, openings = []) {
    const day = date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    const opened = openings.filter(opening => isSameDay(new Date(opening.opened_at), date));
    const boosters = opened.reduce((sum, opening) => sum + Number(opening.boosters || 1), 0);
    const [card] = cards;

    let text = cards.length > 1 ? `Tu ajoutais ${cards.length} cartes` : `Tu ajoutais ${card.name}`;
    if (boosters > 0) {
        const setName = new Set(opened.map(opening => opening.set_id)).size === 1 ? ` ${opened[0].set_name}` : '';
        text = `Tu ouvrais ${boosters > 1 ? `${boosters} boosters` : 'un booster'}${setName}`;
    }

    let detail = day;
    if (cards.length > 1) detail += boosters > 0 ? `, ${cards.length} cartes` : '';
    else if (card.acquisition_type === 'pack') detail += boosters > 0 ? '' : ', sortie d\'un booster';
    else if (Number(card.purchase_price) > 0) detail += `, achetée ${formatPrice(card.purchase_price)}`;
    return { text, detail };
}

// ===== AFFICHAGE =====

const memoryNoImage = '<span class="no-image-placeholder thumb"><i class="ti ti-photo-off" aria-hidden="true"></i></span>';
const memoryImage = card => card.image ? `<img src="${escapeHtml(card.image)}" alt="">` : memoryNoImage;

function renderMemory() {
    const el = document.getElementById('dashboard-memory');
    if (!el) return;
    const memory = findMemory(allCollectionCards);
    el.hidden = !memory;
    if (!memory) {
        el.replaceChildren();
        return;
    }

    // Les boosters ne sont lus que les jours de souvenir ; sans réponse, la ligne parle seulement des cartes
    if (!memoryOpeningsAsked) {
        memoryOpeningsAsked = true;
        loadBoosterOpenings()
            .then(rows => { memoryOpenings = rows; renderMemory(); })
            .catch(error => console.error('Boosters du souvenir :', error));
    }

    const { cards } = memory;
    const { text, detail } = describeMemory(memory, memoryOpenings || []);
    const single = cards.length === 1;
    const open = !single && memoryOpenDay === memory.date.toDateString();
    const shown = cards.slice(0, MEMORY_MAX_CARDS);
    const action = single
        ? `onclick="showCardDetail(${Number(cards[0].id)}, event)"`
        : `onclick="toggleMemory('${memory.date.toDateString()}')" aria-expanded="${open}" aria-controls="dashboard-memory-cards"`;

    el.innerHTML = `
        <button type="button" class="dashboard-memory-row" ${action}>
            <span class="dashboard-memory-fan">${cards.slice(0, 3).map(memoryImage).join('')}</span>
            <span class="dashboard-memory-text">
                <strong>${getMemoryTitle(memory.months)}</strong>
                <span>${escapeHtml(text)}</span>
                <small>${escapeHtml(detail)}</small>
            </span>
            <i class="ti ti-chevron-${single ? 'right' : open ? 'up' : 'down'}" aria-hidden="true"></i>
        </button>
        ${open ? `<div class="dashboard-memory-cards" id="dashboard-memory-cards">${shown.map(card => `
            <button type="button" class="dashboard-memory-card" data-card-id="${Number(card.id)}" onclick="showCardDetail(${Number(card.id)}, event)">
                ${memoryImage(card)}<span>${escapeHtml(card.name)}</span>
            </button>`).join('')}
            ${cards.length > shown.length ? `<p>Les ${shown.length} plus rares, sur ${cards.length} cartes ce jour-là.</p>` : ''}
        </div>` : ''}`;
    el.querySelectorAll('img').forEach(img => img.addEventListener('error', () => { img.outerHTML = memoryNoImage; }));
}

function toggleMemory(day) {
    memoryOpenDay = memoryOpenDay === day ? null : day;
    renderMemory();
    document.querySelector('.dashboard-memory-row')?.focus({ preventScroll: true });
}

window.renderMemory = renderMemory;
window.toggleMemory = toggleMemory;

// Pour les tests (Vitest)
export { getMemoryMonths, findMemory, getMemoryTitle, describeMemory, renderMemory };
