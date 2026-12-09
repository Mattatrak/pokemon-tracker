// Purge fiable de l'historique de prix (Phase 3, premier chantier Edge Functions — cf roadmap technique).
// Remplace le déclenchement client (tracker.js:purgeOldPriceHistory, ad hoc après login/refresh manuel,
// jamais garanti si personne ne se connecte) par un job serveur, planifié via pg_cron
// (sql/migrations/2026-08-14_schedule_price_history_purge.sql) — tourne chaque jour, indépendamment de
// toute activité utilisateur.
//
// card_price_history est un cache de prix volontairement partagé entre comptes (pas de user_id, cf
// mémoire rls-migration-progress) : la purge globale est intentionnelle, pas un oubli d'isolation.
// value_history a un user_id + RLS ; on utilise la clé service_role pour purger tous les comptes en un
// seul passage plutôt que d'itérer utilisateur par utilisateur.
//
// Même fenêtre de rétention que l'ancien purge client (35 jours) : les stats/graphiques n'utilisent
// jamais plus de 30 jours d'historique, on garde une marge de 5 jours.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const RETENTION_DAYS = 35;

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
    if (!await isCronCall(req)) {
        return new Response(JSON.stringify({ ok: false, error: 'unauthorized' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' }
        });
    }

    const supabase = createClient(
        Deno.env.get('SUPABASE_URL')!,
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();

    const [cardHistResult, valueHistResult] = await Promise.all([
        supabase.from('card_price_history').delete().lt('recorded_at', cutoff),
        supabase.from('value_history').delete().lt('recorded_at', cutoff),
    ]);

    if (cardHistResult.error || valueHistResult.error) {
        console.error('Erreur purge card_price_history:', cardHistResult.error);
        console.error('Erreur purge value_history:', valueHistResult.error);
        return new Response(
            JSON.stringify({
                ok: false,
                cardHistError: cardHistResult.error?.message ?? null,
                valueHistError: valueHistResult.error?.message ?? null,
            }),
            { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
    }

    return new Response(
        JSON.stringify({ ok: true, cutoff }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
});
