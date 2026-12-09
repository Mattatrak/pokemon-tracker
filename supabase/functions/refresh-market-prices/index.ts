// Rafraîchissement des prix marché pour TOUS les comptes en un seul passage (suite du chantier Edge
// Functions, même pattern que purge-price-history) - refreshAllMarketPrices (tracker.js) est
// strictement mono-utilisateur par construction (RLS : ne lit/écrit que les cartes du compte
// connecté), donc personne n'a jamais de prix à jour tant qu'il ne clique pas lui-même sur
// "Rafraîchir". Ce job tourne côté serveur avec la clé service_role (contourne la RLS), pour toutes
// les cartes de tous les comptes.
//
// Deux déclencheurs :
//   - pg_cron (sql/migrations/2026-12-10_cron_secret.sql), 1x/jour - même cadence que TCGdex lui-même (cf
//     mémoire tcgdex_update_cadence, refresh plus fréquent inutile). En-tête x-cron-secret.
//   - Bouton admin (modules/admin.js#triggerGlobalPriceRefresh, appelé via
//     supabaseClient.functions.invoke) - Authorization: JWT de l'utilisateur connecté, vérifié
//     ci-dessous contre admin_users avant d'exécuter quoi que ce soit.
//
// Portée volontairement identique à refreshAllMarketPrices côté client : met à jour cards.market_value
// + insère dans card_price_history (déjà partagé entre comptes, pas de user_id - cf commentaire de la
// migration d'origine). L'enrichissement avg1/avg7/avg30 et le calcul "Top hausses" du Dashboard
// restent un instantané local par appareil (localStorage), jamais dupliqués ici - portée délibérément
// restreinte pour rester simple.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const BATCH_SIZE = 5;
const API_BASE = 'https://api.tcgdex.net/v2/fr';
const API_EN = 'https://api.tcgdex.net/v2/en';

// CORS (appel navigateur direct depuis le bouton admin, contrairement à purge-price-history qui
// n'est jamais appelée que serveur-à-serveur par pg_cron, donc jamais concernée par une pré-requête
// OPTIONS) - déployée avec --no-verify-jwt (la vérification du JWT côté plateforme se ferait AVANT
// ce code et bloquerait l'OPTIONS avant même qu'il puisse recevoir ces en-têtes) : l'authentification
// reste entièrement gérée ici, explicitement, pour toute méthode autre que OPTIONS.
const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

// Copie de extractCardmarketPrice / getMarketValueForFinish (modules/utils.js) - les Edge Functions ne partagent
// pas le code du site. "avg-holo" est la moyenne de la version brillante : elle passe en premier pour une reverse.
// deno-lint-ignore no-explicit-any
function pickCardmarketPrice(pricing: any, foilFirst = false): number {
    for (const key of foilFirst ? ['avg-holo', 'avg'] : ['avg', 'avg-holo']) {
        const value = pricing?.[key];
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
    }
    return 0;
}

// deno-lint-ignore no-explicit-any
function extractCardmarketPrice(data: any, finish = 'normal'): number | null {
    if (!data || data.status) return null;
    const variants = data.variants_detailed;
    if (finish !== 'normal' && Array.isArray(variants)) {
        // deno-lint-ignore no-explicit-any
        const priceOf = (v: any) => pickCardmarketPrice(v?.pricing?.cardmarket, v?.type === 'Reverse');
        const price = priceOf(variants.find((v) => v.foil ? v.foil === finish
                : v.type === 'Reverse' ? finish === 'reverse'
                : !!v.type && v.type !== 'Normal' && v.type !== 'Holo' && finish === v.type.toLowerCase().replace(/\s+/g, '_')))
            || priceOf(variants.find((v) => v.type === 'Reverse' && !v.foil))
            || priceOf(variants.find((v) => v.type === 'Normal'));
        if (price) return price;
    }
    return pickCardmarketPrice(data.pricing?.cardmarket, finish === 'reverse') || null;
}

// Authentification des appels planifies (audit 2026-12) : la cle anon est publique (code du site), elle ne
// prouve rien. Le cron envoie un secret dedie dans l'en-tete x-cron-secret, compare a CRON_SECRET (secret de
// l'Edge Function). Comparaison via empreintes SHA-256 de meme longueur (temps constant). CRON_SECRET absent
// = tout appel planifie refuse.
async function isCronCall(req: Request): Promise<boolean> {
    const expected = Deno.env.get('CRON_SECRET') || '';
    const received = req.headers.get('x-cron-secret') || '';
    if (!expected || !received) return false;
    const [a, b] = await Promise.all([expected, received].map(async (value) =>
        new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
    ));
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
}

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    const authHeader = req.headers.get('Authorization') || '';

    // Authentification : secret du cron, ou JWT d'un utilisateur réellement présent dans admin_users (bouton
    // manuel) - rejette tout le reste, y compris la clé anon seule.
    if (!await isCronCall(req)) {
        const callerClient = createClient(supabaseUrl, anonKey, {
            global: { headers: { Authorization: authHeader } }
        });
        const { data: userData, error: userError } = await callerClient.auth.getUser();
        if (userError || !userData?.user) {
            return new Response(JSON.stringify({ ok: false, error: 'unauthorized' }), {
                status: 401,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            });
        }

        const { data: isAdminRow } = await admin
            .from('admin_users')
            .select('user_id')
            .eq('user_id', userData.user.id)
            .maybeSingle();
        if (!isAdminRow) {
            return new Response(JSON.stringify({ ok: false, error: 'forbidden' }), {
                status: 403,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            });
        }
    }

    // Un tcgdex_id distinct par ligne, tous comptes confondus. Pagination : PostgREST plafonne chaque
    // reponse (1000 lignes), les cartes au-dela n'etaient jamais rafraichies.
    const idRows: { tcgdex_id: string; finish: string | null }[] = [];
    while (true) {
        const { data, error: idError } = await admin
            .from('cards')
            .select('tcgdex_id, finish')
            .not('tcgdex_id', 'is', null)
            .neq('tcgdex_id', '')
            .order('id')
            .range(idRows.length, idRows.length + 999);
        if (idError) {
            return new Response(JSON.stringify({ ok: false, error: idError.message }), {
                status: 500,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            });
        }
        if (!data || data.length === 0) break;
        idRows.push(...data);
    }

    const uniqueIds = [...new Set(idRows.map((r) => r.tcgdex_id))];
    const priceMap: Record<string, number> = {}; // version normale (historique), par tcgdex_id
    // deno-lint-ignore no-explicit-any
    const cardDataMap: Record<string, any> = {};

    for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
        const batch = uniqueIds.slice(i, i + BATCH_SIZE);
        await Promise.all(batch.map(async (id) => {
            try {
                let response = await fetch(`${API_BASE}/cards/${id}`);
                let data = await response.json();
                if (!data || data.status) {
                    const enResponse = await fetch(`${API_EN}/cards/${id}`);
                    data = await enResponse.json();
                }
                // Meme regle que extractCardmarketPrice (modules/utils.js) : jamais de 0. Sans prix
                // exploitable, la carte est ignoree et garde sa valeur actuelle.
                const price = extractCardmarketPrice(data);
                if (price !== null) priceMap[id] = price;
                cardDataMap[id] = data;
            } catch (error) {
                console.error(`Erreur récupération prix pour ${id}:`, error);
            }
        }));
    }

    const idsWithPrice = Object.keys(priceMap);

    // Une requête UPDATE par couple carte/finition (touche toutes les lignes, tous comptes, qui le partagent) :
    // une reverse ne vaut pas le prix de la version normale.
    const pairs = new Map<string, { id: string; finish: string; price: number }>();
    for (const row of idRows) {
        const finish = row.finish || 'normal';
        const price = extractCardmarketPrice(cardDataMap[row.tcgdex_id], finish);
        if (price !== null) pairs.set(`${row.tcgdex_id}|${finish}`, { id: row.tcgdex_id, finish, price });
    }

    const updateResults = await Promise.all([...pairs.values()].map(({ id, finish, price }) => {
        const query = admin.from('cards').update({ market_value: price }).eq('tcgdex_id', id);
        return finish === 'normal' ? query.or('finish.is.null,finish.eq.normal') : query.eq('finish', finish);
    }));
    const updateErrors = updateResults.filter((r) => r.error).map((r) => r.error?.message);

    if (idsWithPrice.length > 0) {
        const { error: historyError } = await admin
            .from('card_price_history')
            .insert(idsWithPrice.map((id) => ({ tcgdex_id: id, market_value: priceMap[id] })));
        if (historyError) console.error('Erreur historique prix (refresh global):', historyError);
    }

    return new Response(
        JSON.stringify({
            ok: updateErrors.length === 0,
            cardsChecked: uniqueIds.length,
            pricesFetched: idsWithPrice.length,
            updateErrors
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
});
