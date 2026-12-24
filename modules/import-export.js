// Import/export CSV et JSON - Pokémon Tracker
// Dépend de: allCollectionCards/supabaseClient/API_BASE/API_EN/performCardAdd/refreshCollection/recordValueSnapshot (tracker.js),
// allWishlists/allWishlistItems/loadWishlists (wishlist.js), showConfirmModal (ui.js), showMessage/normalizeForMatch/parseCsvDate (utils.js), Papa (PapaParse)

// ===== EXPORT CSV =====

function exportCollectionToCSV() {
    if (allCollectionCards.length === 0) {
        showMessage('Ta collection est vide, rien à exporter', 'error');
        return;
    }

    const headers = [
        'Nom', 'Série', 'Numéro', 'Type', 'Rareté', 'État', 'Quantité',
        'Prix payé (€)', 'Valeur marché (€)', 'Obtention', 'Ajoutée le',
        'ID TCGdex', 'ID Cardmarket', 'Finition', 'Ma valeur (€)'
    ];

    const escapeCsvValue = (value) => {
        const str = String(value ?? '');
        if (str.includes(',') || str.includes('"') || str.includes('\n')) {
            return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
    };

    const rows = allCollectionCards.map(card => [
        card.name,
        card.series,
        card.number,
        card.type,
        card.rarity,
        card.condition,
        card.quantity,
        Number(card.purchase_price || 0).toFixed(2),
        Number(card.market_value || 0).toFixed(2),
        card.acquisition_type === 'pack' ? 'Booster' : 'Achat',
        card.date_added,
        card.tcgdex_id || '',
        card.cardmarket_id || '',
        card.finish || 'normal',
        Number(card.manual_value) > 0 ? Number(card.manual_value).toFixed(2) : ''
    ].map(escapeCsvValue).join(','));

    // BOM UTF-8 en tête pour qu'Excel affiche bien les accents
    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const dateStr = new Date().toISOString().split('T')[0];
    link.download = `ma-collection-pokemon-${dateStr}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showMessage('Export CSV téléchargé !', 'success');
}

// ===== IMPORT CSV EN MASSE =====

function toggleCsvDropdown(event) {
    event.stopPropagation();
    document.getElementById('csv-dropdown-menu').classList.toggle('active');
}

function closeCsvDropdown() {
    document.getElementById('csv-dropdown-menu').classList.remove('active');
}

document.addEventListener('click', (e) => {
    const menu = document.getElementById('csv-dropdown-menu');
    if (menu && menu.classList.contains('active') && !e.target.closest('.csv-dropdown-wrap')) {
        menu.classList.remove('active');
    }
});

// ===== SAUVEGARDE / RESTAURATION COMPLETE (JSON) =====

// PostgREST plafonne chaque reponse (1000 lignes) : un select('*') unique tronquait la sauvegarde en silence
// (card_price_history depasse largement ce seuil). Lecture par pages jusqu'a avoir tout le total annonce ;
// toute erreur ou tout total non atteint fait echouer la sauvegarde au lieu d'ecrire un fichier incomplet.
async function fetchAllRows(table, columns = '*') {
    const rows = [];
    while (true) {
        const { data, error, count } = await supabaseClient
            .from(table)
            .select(columns, { count: 'exact' })
            .order('id', { ascending: true })
            .range(rows.length, rows.length + 999);
        if (error) throw error;
        rows.push(...data);
        if (data.length === 0 || rows.length >= count) {
            if (rows.length < count) throw new Error(`Lecture incomplète de ${table} : ${rows.length}/${count}`);
            return rows;
        }
    }
}

// Table absente (script SQL pas encore lancé) : rien à sauvegarder. Toute autre erreur fait échouer.
function fetchOptionalTableForBackup(table) {
    return fetchAllRows(table).catch(error => {
        if (['PGRST205', '42P01'].includes(error?.code)) return [];
        throw error;
    });
}

async function exportFullBackupJson() {
    showMessage('Préparation de la sauvegarde...', 'success');

    try {
        const [cards, wishlists, wishlistItems, valueHistory, cardPriceHistory, monthlySummary, boosterOpenings, cardExits, goals, eveningDraws] = await Promise.all([
            ...['cards', 'wishlists', 'wishlist', 'value_history', 'card_price_history', 'monthly_summary'].map(t => fetchAllRows(t)),
            fetchOptionalTableForBackup('booster_openings'),
            fetchOptionalTableForBackup('card_exits'),
            fetchOptionalTableForBackup('collection_goals'),
            fetchOptionalTableForBackup('evening_draws')
        ]);

        // user_id retire de chaque ligne : ce fichier peut etre partage/stocke par l'utilisateur, et
        // n'a de toute facon aucune utilite a la restauration (confirmAndProcessJsonRestore le retire
        // deja avant insertion - autant ne jamais l'exposer dans le fichier telecharge).
        const stripUserId = (rows) => (rows || []).map(({ user_id, ...rest }) => rest);

        const backup = {
            exportedAt: new Date().toISOString(),
            version: 1,
            cards: stripUserId(cards),
            wishlists: stripUserId(wishlists),
            wishlistItems: stripUserId(wishlistItems),
            valueHistory: stripUserId(valueHistory),
            cardPriceHistory: stripUserId(cardPriceHistory),
            monthlySummary: stripUserId(monthlySummary),
            boosterOpenings: stripUserId(boosterOpenings),
            cardExits: stripUserId(cardExits),
            goals: stripUserId(goals),
            eveningDraws: stripUserId(eveningDraws)
        };

        const jsonContent = JSON.stringify(backup, null, 2);
        const blob = new Blob([jsonContent], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        const dateStr = new Date().toISOString().split('T')[0];
        link.download = `sauvegarde-pokemon-tracker-${dateStr}.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);

        showMessage('Sauvegarde téléchargée !', 'success');
    } catch (error) {
        showMessage('Erreur lors de la préparation de la sauvegarde', 'error');
        console.error(error);
    }
}

// ===== VALIDATION D'UNE SAUVEGARDE (audit 2026-12) =====
// Un fichier JSON peut venir de n'importe ou (partage, edite a la main) : seules les colonnes connues, avec
// le bon type, sont inserees. Une colonne ajoutee plus tard a une table doit etre ajoutee ICI, sinon elle
// ne sera pas restauree.
const BACKUP_MAX_FILE_BYTES = 25 * 1024 * 1024;
const BACKUP_MAX_ROWS = 100000;
const BACKUP_IMAGE_PREFIX = 'https://assets.tcgdex.net/';

// Types : text (chaine), safe (chaine sans caracteres d'injection, cf contraintes SQL), num, int, image,
// cmid (identifiant Cardmarket), color. Une valeur invalide est ecartee (champ omis -> defaut de la base),
// sauf pour les champs obligatoires listes dans BACKUP_REQUIRED, qui font rejeter la ligne.
const BACKUP_SCHEMA = {
    cards: {
        name: 'text', series: 'text', number: 'safe', type: 'text', rarity: 'safe', condition: 'safe',
        market_value: 'num', manual_value: 'positive', image: 'image', date_added: 'text', created_at: 'text', tcgdex_id: 'safe',
        quantity: 'int', series_logo: 'image', cardmarket_id: 'cmid', purchase_price: 'num',
        acquisition_type: 'safe', notes: 'text', series_symbol: 'image', finish: 'safe', illustrator: 'text'
    },
    wishlists: { id: 'num', name: 'text', created_at: 'text', icon: 'safe', color: 'color' },
    wishlistItems: {
        tcgdex_id: 'safe', name: 'text', series: 'text', number: 'safe', rarity: 'safe', image: 'image',
        created_at: 'text', series_logo: 'image', wishlist_id: 'num', variant: 'safe', cardmarket_id: 'cmid', type: 'text'
    },
    valueHistory: { total_value: 'num', total_cards: 'int', total_spent: 'num', recorded_at: 'text' },
    monthlySummary: {
        month: 'safe', cards_added: 'int', total_spent: 'num', value_added: 'num', top_card_name: 'text',
        top_card_value: 'num', updated_at: 'text'
    },
    boosterOpenings: {
        opened_at: 'text', set_id: 'safe', set_name: 'text', boosters: 'int', source: 'safe', product_id: 'uuid',
        product_name: 'text', product_price: 'num', product_boosters: 'int', value: 'num', fresh_count: 'int', cards: 'boosterCards'
    },
    cardExits: { created_at: 'text', done_on: 'text', kind: 'safe', cash: 'signed', given: 'exitCards', received: 'exitCards' },
    goals: { created_at: 'text', kind: 'safe', target: 'safe', name: 'safe', from_series: 'safe', deadline: 'text', pinned: 'bool' },
    eveningDraws: {
        created_at: 'text', drawn_on: 'safe', tournament: 'int', round: 'int', cards: 'ids', winner: 'safe', winner_name: 'text', winner_image: 'image', champion: 'bool'
    }
};
const BACKUP_EXIT_CARD = {
    card_id: 'num', tcgdex_id: 'safe', name: 'text', series: 'text', number: 'safe', rarity: 'safe', image: 'image',
    condition: 'safe', finish: 'safe', quantity: 'int', paid: 'num', value: 'num', row: 'cardRow'
};
const BACKUP_BOOSTER_CARD = { id: 'safe', name: 'text', number: 'safe', image: 'image', finish: 'safe', quantity: 'int', price: 'num' };
const BACKUP_REQUIRED = {
    cards: ['name'], wishlists: ['id', 'name'], wishlistItems: ['name', 'wishlist_id'],
    valueHistory: ['recorded_at'], monthlySummary: ['month'],
    boosterOpenings: ['opened_at', 'set_id', 'cards'],
    cardExits: ['created_at', 'done_on', 'kind', 'given', 'received'],
    goals: ['kind', 'target', 'name'],
    eveningDraws: ['drawn_on', 'tournament', 'round', 'cards', 'winner', 'winner_name']
};

function isAllowedBackupImage(value) {
    const storagePrefix = typeof SUPABASE_URL === 'string' ? `${SUPABASE_URL}/storage/v1/object/public/` : null;
    return value === '' || value.startsWith(BACKUP_IMAGE_PREFIX) || (!!storagePrefix && value.startsWith(storagePrefix));
}

// Renvoie la valeur nettoyee, ou undefined si elle doit etre ecartee.
function cleanBackupValue(value, type) {
    if (value === null) return null;
    if (type === 'boosterCards') {
        if (!Array.isArray(value) || value.length > 5000) return undefined;
        return value.map(card => cleanBackupRow(card, BACKUP_BOOSTER_CARD)).filter(card => card.id);
    }
    if (type === 'exitCards') {
        if (!Array.isArray(value) || value.length > 500) return undefined;
        return value.map(card => cleanBackupRow(card, BACKUP_EXIT_CARD)).filter(card => card.name);
    }
    if (type === 'ids') return Array.isArray(value) && value.every(id => typeof id === 'string' && cleanBackupValue(id, 'safe')) ? value : undefined;
    if (type === 'bool') return typeof value === 'boolean' ? value : undefined;
    if (type === 'cardRow') return cleanBackupRow(value, BACKUP_SCHEMA.cards);
    if (type === 'signed') {
        const n = Number(value);
        return Number.isFinite(n) && Math.abs(n) < 100000 ? n : undefined;
    }
    if (type === 'uuid') return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) ? value : undefined;
    if (type === 'positive') {
        const n = Number(value);
        return Number.isFinite(n) && n > 0 && n < 100000 ? n : undefined;
    }
    if (type === 'num' || type === 'int') {
        const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
        if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return undefined;
        return type === 'int' ? Math.round(n) : n;
    }
    if (typeof value !== 'string' && typeof value !== 'number') return undefined;
    const str = String(value);
    if (str.length > 2000) return undefined;
    if (type === 'safe') return str.length <= 100 && !/[<>"`]/.test(str) ? value : undefined;
    if (type === 'image') return isAllowedBackupImage(str) ? str : undefined;
    if (type === 'cmid') return /^\d{0,12}$/.test(str) ? value : undefined;
    if (type === 'color') return /^#[0-9a-fA-F]{6}$/.test(str) ? str : undefined;
    return str;
}

function cleanBackupRow(row, columns) {
    const clean = {};
    if (!row || typeof row !== 'object') return clean;
    for (const [column, type] of Object.entries(columns)) {
        if (!(column in row)) continue;
        const value = cleanBackupValue(row[column], type);
        if (value !== undefined) clean[column] = value;
    }
    return clean;
}

// Lance une erreur si le fichier n'est pas une sauvegarde exploitable ; sinon renvoie les lignes nettoyees
// et le nombre de lignes rejetees. cardPriceHistory n'est volontairement PAS restaure : table partagee entre
// tous les comptes, reconstruite par les rafraichissements de prix.
function sanitizeBackup(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.version !== 1) {
        throw new Error('Format de sauvegarde non reconnu');
    }
    const result = { rejected: 0 };
    for (const [section, columns] of Object.entries(BACKUP_SCHEMA)) {
        const rows = data[section] ?? [];
        if (!Array.isArray(rows) || rows.length > BACKUP_MAX_ROWS) {
            throw new Error(`Section « ${section} » invalide`);
        }
        result[section] = [];
        for (const row of rows) {
            const clean = cleanBackupRow(row, columns);
            const complete = BACKUP_REQUIRED[section].every(c => clean[c] !== undefined && clean[c] !== null && clean[c] !== '');
            if (complete) result[section].push(clean);
            else result.rejected++;
        }
    }
    return result;
}

function handleJsonRestore(event) {
    const file = event.target.files[0];
    if (!file) return;
    if (file.size > BACKUP_MAX_FILE_BYTES) {
        showMessage('Fichier trop volumineux pour une sauvegarde', 'error');
        event.target.value = '';
        return;
    }

    const reader = new FileReader();
    reader.onload = async (e) => {
        try {
            const data = sanitizeBackup(JSON.parse(e.target.result));
            await confirmAndProcessJsonRestore(data);
        } catch (error) {
            showMessage('Fichier de sauvegarde invalide ou illisible', 'error');
            console.error(error);
        }
    };
    reader.readAsText(file);
    event.target.value = '';
}

async function confirmAndProcessJsonRestore(data) {
    const cardCount = data.cards?.length || 0;
    const wishlistCount = data.wishlists?.length || 0;

    if (!await showConfirmModal(
        `Restaurer va importer jusqu'à ${cardCount} carte(s) et ${wishlistCount} liste(s) de souhaits. Les cartes et souhaits déjà présents dans ta collection actuelle seront automatiquement ignorés (pas de doublons créés). Continuer ?`,
        'Restaurer'
    )) return;

    const content = document.getElementById('csv-import-content');
    document.getElementById('csv-import-overlay').classList.add('active');
    content.innerHTML = `
        <div class="modal-scroll">
            <div class="modal-title" style="margin-bottom: 1rem;">Restauration en cours...</div>
            <p style="color: var(--slate);">Merci de patienter, ne ferme pas cette fenêtre.</p>
        </div>
    `;

    const errors = [];
    let cardsInserted = 0, cardsSkipped = 0;
    let wishlistsCreated = 0, wishlistsReused = 0;
    let itemsInserted = 0, itemsSkipped = 0;

    // 1. Listes de souhaits : réutiliser celle existante si le nom correspond déjà
    const wishlistIdMap = {};
    try {
        if (data.wishlists && data.wishlists.length > 0) {
            for (const w of data.wishlists) {
                const existing = allWishlists.find(existingW => existingW.name === w.name);
                if (existing) {
                    wishlistIdMap[w.id] = existing.id;
                    wishlistsReused++;
                } else {
                    // user_id retire comme id (cf plus bas pour cards/wishlist) : une sauvegarde peut
                    // etre restauree sur un AUTRE compte (nouveau compte, reinstall) - conserver le
                    // user_id d'origine fait rejeter l'insertion par la policy RLS "WITH CHECK",
                    // laissant le defaut de la colonne (auth.uid() du compte qui restaure) le remplir.
                    const { id: oldId, ...rest } = w;
                    const { data: inserted, error } = await supabaseClient.from('wishlists').insert([rest]).select().single();
                    if (error) throw error;
                    wishlistIdMap[oldId] = inserted.id;
                    wishlistsCreated++;
                }
            }
        }
    } catch (error) {
        errors.push('listes de souhaits');
        console.error(error);
    }

    // 2. Cartes de souhaits : ignorer si déjà présente dans la même liste (même tcgdex_id)
    try {
        if (data.wishlistItems && data.wishlistItems.length > 0) {
            const rowsToInsert = [];
            for (const item of data.wishlistItems) {
                const newWishlistId = wishlistIdMap[item.wishlist_id];
                if (!newWishlistId) continue;

                const alreadyExists = allWishlistItems.some(existingItem =>
                    existingItem.wishlist_id === newWishlistId && existingItem.tcgdex_id === item.tcgdex_id
                    && (existingItem.variant || '') === (item.variant || '')
                );
                if (alreadyExists) {
                    itemsSkipped++;
                    continue;
                }

                rowsToInsert.push({ ...item, wishlist_id: newWishlistId });
            }
            if (rowsToInsert.length > 0) {
                const { error } = await supabaseClient.from('wishlist').insert(rowsToInsert);
                if (error) throw error;
                itemsInserted = rowsToInsert.length;
            }
        }
    } catch (error) {
        errors.push('cartes de souhaits');
        console.error(error);
    }

    // 3. Collection : ignorer si une carte identique (même tcgdex_id + état + finition, ou nom/série/numéro/état/finition) existe déjà
    try {
        if (data.cards && data.cards.length > 0) {
            const rowsToInsert = [];
            const finishKey = c => (c.finish && c.finish !== 'normal' ? c.finish : '');
            for (const card of data.cards) {
                const exists = allCollectionCards.some(c => {
                    if (finishKey(c) !== finishKey(card)) return false;
                    if (card.tcgdex_id && c.tcgdex_id) {
                        return c.tcgdex_id === card.tcgdex_id && c.condition === card.condition;
                    }
                    return c.name === card.name && c.series === card.series && c.number === card.number && c.condition === card.condition;
                });
                if (exists) {
                    cardsSkipped++;
                    continue;
                }
                // user_id retire comme id : cf commentaire sur les listes de souhaits plus haut, meme
                // raison (restauration possible sur un compte different de celui qui a exporte).
                rowsToInsert.push(card);
            }
            // cardsInserted incremente par lot reussi (pas d'un coup a la fin) : si un lot echoue en
            // cours de route (throw plus bas, capte par le catch englobant), les lots precedents deja
            // inseres restent comptabilises au lieu de laisser croire que rien n'a ete importe.
            for (let i = 0; i < rowsToInsert.length; i += 100) {
                const batch = rowsToInsert.slice(i, i + 100);
                const { error } = await supabaseClient.from('cards').insert(batch);
                if (error) throw error;
                cardsInserted += batch.length;
            }
        }
    } catch (error) {
        errors.push('collection de cartes');
        console.error(error);
    }

    // 4. Historique de valeur : un instantané déjà présent (même date) n'est pas réinséré, une même
    // sauvegarde peut donc être restaurée deux fois sans doublons. L'historique de prix par carte n'est pas
    // restauré (cf sanitizeBackup).
    try {
        if (data.valueHistory.length > 0) {
            const existing = await fetchAllRows('value_history', 'recorded_at');
            const known = new Set(existing.map(r => new Date(r.recorded_at).getTime()));
            const rows = data.valueHistory.filter(r => !known.has(new Date(r.recorded_at).getTime()));
            for (let i = 0; i < rows.length; i += 200) {
                const { error } = await supabaseClient.from('value_history').insert(rows.slice(i, i + 200));
                if (error) throw error;
            }
        }
    } catch (error) {
        errors.push('historique de valeur');
        console.error(error);
    }

    // 5. Historique mensuel : ignorer les mois déjà présents (contrainte unique sur "month")
    try {
        if (data.monthlySummary && data.monthlySummary.length > 0) {
            const { data: existingMonthsData, error: monthsError } = await supabaseClient.from('monthly_summary').select('month');
            if (monthsError) throw monthsError;
            const existingMonths = new Set((existingMonthsData || []).map(m => m.month));
            const rows = data.monthlySummary.filter(m => !existingMonths.has(m.month));
            if (rows.length > 0) {
                const { error } = await supabaseClient.from('monthly_summary').insert(rows);
                if (error) throw error;
            }
        }
    } catch (error) {
        errors.push('historique mensuel');
        console.error(error);
    }

    // 6. Historique des boosters : une ouverture déjà présente (même date et heure) n'est pas réinsérée
    try {
        if (data.boosterOpenings.length > 0) {
            const existing = await fetchAllRows('booster_openings', 'opened_at');
            const known = new Set(existing.map(r => new Date(r.opened_at).getTime()));
            const rows = data.boosterOpenings.filter(r => !known.has(new Date(r.opened_at).getTime()));
            for (let i = 0; i < rows.length; i += 50) {
                const { error } = await supabaseClient.from('booster_openings').insert(rows.slice(i, i + 50));
                if (error) throw error;
            }
            await loadBoosterOpenings({ force: true });
        }
    } catch (error) {
        errors.push('historique des boosters');
        console.error(error);
    }

    // 7. Ventes et échanges : une ligne déjà présente (même date et heure d'enregistrement) n'est pas réinsérée
    try {
        if (data.cardExits.length > 0) {
            const existing = await fetchAllRows('card_exits', 'created_at');
            const known = new Set(existing.map(r => new Date(r.created_at).getTime()));
            const rows = data.cardExits.filter(r => !known.has(new Date(r.created_at).getTime()));
            for (let i = 0; i < rows.length; i += 50) {
                const { error } = await supabaseClient.from('card_exits').insert(rows.slice(i, i + 50));
                if (error) throw error;
            }
            resetCardExits();
        }
    } catch (error) {
        errors.push('ventes et échanges');
        console.error(error);
    }

    // 8. Objectifs : un objectif déjà suivi n'est pas réinséré, et celui de l'Accueil reste celui du compte
    try {
        if (data.goals.length > 0) {
            const existing = await fetchAllRows('collection_goals');
            const known = new Set(existing.map(g => `${g.kind}:${g.target}`));
            const rows = data.goals.filter(g => !known.has(`${g.kind}:${g.target}`))
                .map(g => ({ ...g, pinned: g.pinned === true && !existing.some(other => other.pinned) }));
            if (rows.length > 0) {
                const { error } = await supabaseClient.from('collection_goals').insert(rows);
                if (error) throw error;
            }
            resetGoals();
        }
    } catch (error) {
        errors.push('objectifs');
        console.error(error);
    }

    // 9. Tirages du soir : un seul par soir, celui du compte est gardé
    try {
        if (data.eveningDraws.length > 0) {
            const known = new Set((await fetchAllRows('evening_draws')).map(row => row.drawn_on));
            const rows = data.eveningDraws.filter(row => !known.has(row.drawn_on));
            if (rows.length > 0) {
                const { error } = await supabaseClient.from('evening_draws').insert(rows);
                if (error) throw error;
            }
            resetDraws();
        }
    } catch (error) {
        errors.push('tirages du soir');
        console.error(error);
    }

    await refreshCollection();
    await loadWishlists();

    content.innerHTML = `
        <div class="modal-scroll">
            <div class="modal-title" style="margin-bottom: 1rem;">Restauration terminée</div>
            <p style="color: var(--text-primary); line-height: 1.6;">
                <strong style="color: #7ED9A7;">${cardsInserted}</strong> carte(s) ajoutée(s) <span style="color: var(--slate);">· ${cardsSkipped} déjà présente(s), ignorée(s)</span><br>
                <strong style="color: #7ED9A7;">${wishlistsCreated}</strong> liste(s) créée(s) <span style="color: var(--slate);">· ${wishlistsReused} réutilisée(s)</span><br>
                <strong style="color: #7ED9A7;">${itemsInserted}</strong> souhait(s) ajouté(s) <span style="color: var(--slate);">· ${itemsSkipped} déjà présent(s), ignoré(s)</span>
                ${data.rejected > 0 ? `<br><span style="color: #ff6b6b;">${data.rejected} ligne(s) invalide(s) écartée(s)</span>` : ''}
                ${errors.length > 0 ? `<br><span style="color: #ff6b6b;">Soucis sur : ${errors.join(', ')}</span>` : ''}
            </p>
            <button class="modal-save-btn full-width" style="margin-top: 1.25rem;" onclick="document.getElementById('csv-import-overlay').classList.remove('active')">Fermer</button>
        </div>
    `;
}

function downloadCsvTemplate() {
    const headers = ['Nom', 'Serie', 'Numero', 'Etat', 'Quantite', 'Prix', 'Obtention', 'Date', 'Finition', 'Ma valeur'];
    const example = ['Pikachu', 'Ecarlate et Violet', '025', 'NM', '1', '3.50', 'achat', '15/03/2026', 'normal', ''];
    const csvContent = '\uFEFF' + [headers.join(','), example.join(',')].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'modele-import-pokemon.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

// Cherche la carte correspondante sur TCGdex (nom + série + numéro)
async function findTcgdexMatch(nom, serie, numero) {
    const [frRes, enRes] = await Promise.all([
        fetchWithTimeout(`${API_BASE}/cards?name=${encodeURIComponent(nom)}`),
        fetchWithTimeout(`${API_EN}/cards?name=${encodeURIComponent(nom)}`)
    ]);
    const frData = await frRes.json();
    const enData = await enRes.json();
    const combined = [...(Array.isArray(frData) ? frData : []), ...(Array.isArray(enData) ? enData : [])];

    const normNum = normalizeForMatch(numero).replace(/^0+/, '');
    const normSerie = normalizeForMatch(serie);

    const matches = combined.filter(c => {
        if (isPocketCardId(c.id)) return false; // jeu mobile, pas de carte papier
        const cNum = normalizeForMatch(c.localId).replace(/^0+/, '');
        const cSet = normalizeForMatch(c.set?.name);
        const numMatches = normNum === '' || cNum === normNum;
        const serieMatches = normSerie === '' || cSet.includes(normSerie) || normSerie.includes(cSet);
        return numMatches && serieMatches;
    });

    // Dédupliquer par id (une carte peut apparaître via la recherche FR et EN)
    const unique = [...new Map(matches.map(m => [m.id, m])).values()];
    if (unique.length < 2 || unique.length > 30 || !normSerie) return unique;

    // La liste de recherche ne porte pas le nom de la série : on départage avec la fiche de chaque candidate
    const details = await Promise.all(unique.map(c => fetchCsvCardDetail(c.id)));
    const sameSerie = details.filter(d => {
        const name = normalizeForMatch(d?.set?.name);
        return name && (name.includes(normSerie) || normSerie.includes(name));
    });
    return sameSerie.length > 0 ? sameSerie : unique;
}

// Fiche complète (prix, image, série) en français, sinon en anglais ; null si indisponible
async function fetchCsvCardDetail(id) {
    try {
        for (const base of [API_BASE, API_EN]) {
            const response = await fetchWithTimeout(`${base}/cards/${encodeURIComponent(id)}`);
            const detail = await response.json();
            if (detail && !detail.status) return detail;
        }
    } catch (error) {
        console.error('Fiche TCGdex indisponible :', id, error);
    }
    return null;
}

// Colonnes reconnues : celles du modèle et celles de l'export CSV de l'application
const CSV_COLUMNS = {
    nom: 'nom', serie: 'serie', numero: 'numero', etat: 'etat', finition: 'finition', quantite: 'quantite',
    prix: 'prix', prixpaye: 'prix', obtention: 'obtention', date: 'date', ajouteele: 'date', idtcgdex: 'tcgdexId',
    mavaleur: 'maValeur'
};

function normalizeCsvRow(raw) {
    const plain = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const row = {};
    Object.entries(raw || {}).forEach(([header, value]) => {
        const key = CSV_COLUMNS[plain(header).replace(/\(.*?\)/g, '').replace(/[^a-z]/g, '')];
        if (key) row[key] = String(value ?? '').trim();
    });

    const condition = (row.etat || '').toUpperCase();
    const finish = plain(row.finition);
    const price = parseFloat((row.prix || '').replace(',', '.'));
    const manual = parseFloat((row.maValeur || '').replace(',', '.'));
    const date = parseCsvDate(row.date);
    return {
        nom: row.nom || '',
        serie: row.serie || '',
        numero: row.numero || '',
        condition: ['NM', 'LP', 'MP', 'HP'].includes(condition) ? condition : 'NM',
        finish: /^[a-z0-9_-]{1,40}$/.test(finish) ? finish : 'normal',
        quantity: Math.min(999, Math.max(1, parseInt(row.quantite, 10) || 1)),
        purchasePrice: price > 0 ? price : 0,
        manualValue: manual > 0 && manual < 100000 ? manual : null,
        acquisitionType: ['booster', 'pack'].includes(plain(row.obtention)) ? 'pack' : 'achat',
        date,
        badDate: !!row.date && !date,
        tcgdexId: /^[A-Za-z0-9._-]{1,40}$/.test(row.tcgdexId || '') ? row.tcgdexId : null
    };
}

// Des lignes du fichier correspondent à des cartes déjà possédées : à l'utilisateur de dire s'il s'agit
// d'exemplaires en plus ou d'un réimport.
function askCsvDuplicateChoice(content, duplicates, total) {
    return new Promise((resolve) => {
        content.innerHTML = `
            <div class="modal-scroll">
                <div class="modal-title" style="margin-bottom: 1rem;">Cartes déjà possédées</div>
                <p style="color: var(--text-primary); line-height: 1.6; margin-bottom: 1.25rem;">
                    <strong>${duplicates}</strong> ligne(s) sur ${total} correspondent à des cartes déjà dans ta collection
                    (même état et même finition).
                </p>
                <button class="modal-save-btn full-width" data-choice="skip">Les ignorer</button>
                <button class="modal-cancel-btn full-width" style="margin-top: 0.6rem;" data-choice="add">Ajouter les quantités</button>
                <button class="modal-cancel-btn full-width" style="margin-top: 0.6rem;" data-choice="cancel">Annuler l'import</button>
            </div>
        `;
        content.querySelectorAll('[data-choice]').forEach(button => {
            button.addEventListener('click', () => resolve(button.dataset.choice));
        });
    });
}

async function handleCsvImport(event) {
    const file = event.target.files[0];
    if (!file) return;

    try {
        await ensurePapaLoaded(); // Papaparse charge a la demande (cf ensurePapaLoaded, utils.js)
    } catch (error) {
        showMessage('Impossible de charger le lecteur CSV, vérifie ta connexion', 'error');
        console.error(error);
        event.target.value = '';
        return;
    }

    Papa.parse(file, {
        header: true,
        skipEmptyLines: true,
        complete: (results) => {
            processCsvImportRows(results.data);
        },
        error: (error) => {
            showMessage('Erreur lors de la lecture du fichier CSV', 'error');
            console.error(error);
        }
    });

    event.target.value = ''; // permet de réimporter le même fichier si besoin
}

// Une erreur imprévue ne doit pas laisser la fenêtre bloquée sur « Import en cours... »
async function processCsvImportRows(rows) {
    try {
        await runCsvImport(rows);
    } catch (error) {
        console.error(error);
        document.getElementById('csv-import-content').innerHTML = `
            <div class="modal-scroll">
                <div class="modal-title" style="margin-bottom: 1rem;">Import interrompu</div>
                <p style="color: var(--slate);">Une erreur est survenue. Vérifie ta collection avant de relancer l'import.</p>
                <button class="modal-save-btn full-width" style="margin-top: 1rem;" onclick="document.getElementById('csv-import-overlay').classList.remove('active')">Fermer</button>
            </div>
        `;
    }
}

async function runCsvImport(rows) {
    const content = document.getElementById('csv-import-content');
    document.getElementById('csv-import-overlay').classList.add('active');

    const validRows = rows.map(normalizeCsvRow).filter(r => r.nom);
    const total = validRows.length;

    if (total === 0) {
        content.innerHTML = `
            <div class="modal-scroll">
                <div class="modal-title" style="margin-bottom: 1rem;">Import CSV</div>
                <p style="color: var(--slate);">Aucune ligne valide trouvée dans ce fichier (colonne "Nom" manquante ou vide).</p>
                <button class="modal-save-btn full-width" style="margin-top: 1rem;" onclick="document.getElementById('csv-import-overlay').classList.remove('active')">Fermer</button>
            </div>
        `;
        return;
    }

    let successCount = 0;
    const failures = [];

    // Phase 1 : resolution TCGdex (2-3 requetes reseau par ligne : recherche FR+EN puis detail) en
    // parallele par lots de 5 (meme pattern que tracker.js/wishlist.js/progression.js) - c'est le vrai
    // goulot d'etranglement de l'import (audit 2026-08-15, categorie B), et purement en lecture donc
    // sans risque a paralleliser (aucun etat partage entre les lignes a ce stade).
    const resolved = new Array(validRows.length);
    const batchSize = 5;
    for (let i = 0; i < validRows.length; i += batchSize) {
        const batch = validRows.slice(i, i + batchSize);
        content.innerHTML = `
            <div class="modal-scroll">
                <div class="modal-title" style="margin-bottom: 1rem;">Recherche des cartes...</div>
                <p style="color: var(--slate);">${Math.min(i + batchSize, total)} / ${total}</p>
            </div>
        `;

        await Promise.all(batch.map(async (row, j) => {
            try {
                // Identifiant TCGdex présent (fichier exporté par l'application) : correspondance exacte
                if (row.tcgdexId) {
                    const exact = await fetchCsvCardDetail(row.tcgdexId);
                    if (exact) {
                        resolved[i + j] = { row, detail: exact };
                        return;
                    }
                }

                const matches = await findTcgdexMatch(row.nom, row.serie, row.numero);
                if (matches.length !== 1) {
                    resolved[i + j] = {
                        row,
                        error: matches.length === 0 ? 'Aucune correspondance trouvée' : `${matches.length} correspondances possibles (ambigu)`
                    };
                    return;
                }

                // Détails complets (prix, image...) pour un ajout fidèle, sinon la fiche de recherche
                resolved[i + j] = { row, detail: await fetchCsvCardDetail(matches[0].id) || matches[0] };
            } catch (error) {
                resolved[i + j] = { row, error: 'Erreur inattendue' };
                console.error(error);
            }
        }));
    }

    // Comparé à la collection d'avant l'import : deux lignes du même fichier s'additionnent toujours
    const isOwned = ({ row, detail }) => !!detail?.id && allCollectionCards.some(c =>
        c.tcgdex_id === detail.id && c.condition === row.condition && (c.finish || 'normal') === row.finish);
    const duplicates = resolved.filter(item => !item.error && isOwned(item));
    let skipped = 0;
    if (duplicates.length > 0) {
        const choice = await askCsvDuplicateChoice(content, duplicates.length, total);
        if (choice === 'cancel') {
            document.getElementById('csv-import-overlay').classList.remove('active');
            return;
        }
        if (choice === 'skip') {
            duplicates.forEach(item => { item.skip = true; });
            skipped = duplicates.length;
        }
    }

    // Phase 2 : ecriture Supabase strictement sequentielle (contrairement a la phase 1) - performCardAdd
    // fait une deduplication par ligne existante (findExistingCardRow) : paralleliser cette phase creerait
    // des doublons (deux lignes identiques du CSV qui se voient toutes les deux "pas encore presente").
    for (let i = 0; i < resolved.length; i++) {
        const item = resolved[i];
        content.innerHTML = `
            <div class="modal-scroll">
                <div class="modal-title" style="margin-bottom: 1rem;">Import en cours...</div>
                <p style="color: var(--slate);">${i + 1} / ${total} — ${escapeHtml(item.row.nom)}</p>
            </div>
        `;

        if (item.error) {
            failures.push({ nom: item.row.nom, raison: item.error });
            continue;
        }
        if (item.skip) continue;

        const row = item.row;
        try {
            await performCardAdd(item.detail, {
                condition: row.condition,
                finish: row.finish,
                quantity: row.quantity,
                acquisitionType: row.acquisitionType,
                purchasePrice: row.purchasePrice,
                manualValue: row.manualValue,
                customImage: null,
                customDate: row.date
            });

            successCount++;
        } catch (error) {
            failures.push({ nom: row.nom, raison: 'Erreur inattendue' });
            console.error(error);
        }
    }

    await refreshCollection();
    await recordValueSnapshot();

    const badDates = resolved.filter(item => !item.error && !item.skip && item.row.badDate).length;
    const failuresHtml = failures.length === 0
        ? ''
        : `
            <div style="margin-top: 1rem; max-height: 200px; overflow-y: auto;">
                <div style="color: var(--slate); font-size: 0.8rem; margin-bottom: 0.5rem;">Lignes en échec :</div>
                ${failures.map(f => `
                    <div style="font-size: 0.8rem; padding: 0.4rem 0; border-bottom: 1px solid var(--border);">
                        <strong>${escapeHtml(f.nom)}</strong> — <span style="color: var(--slate);">${escapeHtml(f.raison)}</span>
                    </div>
                `).join('')}
            </div>
        `;

    content.innerHTML = `
        <div class="modal-scroll">
            <div class="modal-title" style="margin-bottom: 1rem;">Import terminé</div>
            <p style="color: var(--text-primary);">
                <span style="color: #7ED9A7; font-weight: 700;">${successCount}</span> carte(s) ajoutée(s)
                ${failures.length > 0 ? `· <span style="color: #ff6b6b; font-weight: 700;">${failures.length}</span> en échec` : ''}
                ${skipped > 0 ? `<br><span style="color: var(--slate);">${skipped} ligne(s) déjà possédée(s), ignorée(s)</span>` : ''}
                ${badDates > 0 ? `<br><span style="color: var(--slate);">${badDates} date(s) illisible(s), remplacée(s) par aujourd'hui</span>` : ''}
            </p>
            ${failuresHtml}
            <button class="modal-save-btn full-width" style="margin-top: 1.25rem;" onclick="document.getElementById('csv-import-overlay').classList.remove('active')">Fermer</button>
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
window.exportCollectionToCSV = exportCollectionToCSV;
window.toggleCsvDropdown = toggleCsvDropdown;
window.closeCsvDropdown = closeCsvDropdown;
window.exportFullBackupJson = exportFullBackupJson;
window.sanitizeBackup = sanitizeBackup;
window.fetchAllRows = fetchAllRows;
window.handleJsonRestore = handleJsonRestore;
window.downloadCsvTemplate = downloadCsvTemplate;
window.handleCsvImport = handleCsvImport;

// Exports pour les tests unitaires (Vitest) uniquement, cf modules/utils.js.
export { sanitizeBackup, normalizeCsvRow };
