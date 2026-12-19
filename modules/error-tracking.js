// Suivi d'erreurs minimal (Sentry) — erreurs JS, rejets non gérés et erreurs gérées signalées par console.error.
// Volontairement désactivé tant que SENTRY_DSN est vide : créer un compte gratuit sur sentry.io,
// récupérer le DSN du projet (Settings > Client Keys (DSN)) et le coller ci-dessous pour l'activer.
// Aucun tracking comportemental, aucun session replay, aucune donnée personnelle envoyée par défaut.
const SENTRY_DSN = 'https://0815061b52f6e52e1f931d0f84066725@o4511905699004416.ingest.de.sentry.io/4511905730658385';

const MAX_CONSOLE_REPORTS = 20; // par chargement de page, pour ne pas épuiser le quota sur une panne

// Pseudo (route #/user/...), paramètres de requête (identifiants, filtres) et e-mails ne partent pas.
function scrubText(value) {
    return String(value)
        .replace(/\/user\/[^/?&#\s]+/g, '/user/[pseudo]')
        .replace(/\?[^#\s]*/g, '')
        .replace(/[^\s@/]+@[^\s@/]+\.[a-z]{2,}/gi, '[email]');
}

// Résume les arguments d'un console.error. Des objets d'erreur Supabase, seuls code et message sont gardés :
// details et hint peuvent contenir des valeurs de la base.
function describeConsoleError(args) {
    const context = scrubText(args.filter(a => typeof a === 'string').join(' ')).slice(0, 200);
    const error = args.find(a => a instanceof Error);
    if (error) return { error, key: `${context} ${error.message}`, context };

    const detail = args.filter(a => a && typeof a === 'object')
        .map(a => [a.code, a.message].filter(Boolean).join(' '))
        .join(' ');
    const message = scrubText([context, detail].filter(Boolean).join(' ')).slice(0, 300);
    return { message, key: message };
}

// Les erreurs déjà gérées (try/catch, retours Supabase) ne remontaient jamais : on relaie console.error.
function forwardConsoleErrors() {
    const original = console.error.bind(console);
    const sent = new Set();
    console.error = (...args) => {
        original(...args);
        try {
            if (sent.size >= MAX_CONSOLE_REPORTS || navigator.onLine === false) return;
            const report = describeConsoleError(args);
            if (!report.key.trim() || sent.has(report.key)) return;
            sent.add(report.key);
            if (report.error) Sentry.captureException(report.error, { extra: { context: report.context } });
            else Sentry.captureMessage(report.message, 'error');
        } catch { /* le suivi d'erreurs ne doit jamais en provoquer une */ }
    };
}

// Bruit sans bug de code à corriger : requête réseau coupée (Chrome « Failed to fetch », Safari « Load failed »,
// Firefox « NetworkError »), fichier d'une ancienne version disparu après un déploiement, horloge de l'appareil
// en retard sur Supabase (PGRST303), enregistrement du service worker refusé (« Rejected »).
const NOISE_PATTERNS = [/Failed to fetch/i, /Load failed/i, /NetworkError when attempting to fetch/i, /PGRST303|JWT issued at future/i];

function isNoiseEvent(event) {
    const texts = [event?.message, ...(event?.exception?.values || []).map(v => `${v.type || ''}: ${v.value || ''}`)];
    if (texts.some(t => t && NOISE_PATTERNS.some(p => p.test(t)))) return true;
    return (event?.exception?.values || []).some(v => v.type === 'Error' && v.value === 'Rejected');
}

if (SENTRY_DSN && typeof Sentry !== 'undefined') {
    Sentry.init({
        dsn: SENTRY_DSN,
        environment: (location.hostname === 'localhost' || location.hostname === '127.0.0.1') ? 'development' : 'production',

        // Erreurs uniquement : pas de tracing de performance, pas de session replay.
        tracesSampleRate: 0,
        replaysSessionSampleRate: 0,
        replaysOnErrorSampleRate: 0,

        // Pas de collecte automatique de PII (IP, cookies, etc.).
        sendDefaultPii: false,

        // Filet de sécurité supplémentaire : si un contexte custom finit par inclure un email/pseudo,
        // on le retire avant l'envoi plutôt que de compter uniquement sur la configuration ci-dessus.
        beforeSend(event) {
            if (isNoiseEvent(event)) return null;
            if (event.user) {
                delete event.user.email;
                delete event.user.username;
            }
            if (event.request?.url) event.request.url = scrubText(event.request.url);
            // Lue à l'envoi : l'ordre des scripts dans le build ne garantit pas qu'elle soit connue à l'init
            if (window.APP_VERSION) event.release = `poketracker@${window.APP_VERSION}`;
            return event;
        },

        beforeBreadcrumb(breadcrumb) {
            // Les arguments bruts de la console peuvent contenir des données : jamais en fil d'Ariane
            if (breadcrumb.category === 'console') return null;
            for (const key of ['url', 'from', 'to']) {
                if (breadcrumb.data?.[key]) breadcrumb.data[key] = scrubText(breadcrumb.data[key]);
            }
            return breadcrumb;
        }
    });
    forwardConsoleErrors();
}

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.SENTRY_DSN = SENTRY_DSN;

export { scrubText, describeConsoleError, isNoiseEvent };
