// Thème de couleurs choisi par l'utilisateur - Pokémon Tracker
// Palettes : css/theme-palettes.css (html[data-theme="..."] redéfinit les variables du :root de styles.css).
// Choix fait dans la modale profil (modules/profile.js), appliqué :
//   1. avant le premier affichage, depuis localStorage (script inline dans le <head> d'index.html,
//      même clé THEME_STORAGE_KEY) : pas de flash de la palette par défaut au chargement ;
//   2. après loadUserProfile(), depuis profiles.theme (synchronisation entre appareils).
// La sauvegarde distante est best-effort : si la colonne profiles.theme n'existe pas encore
// (migration sql/migrations/2026-12-09_profiles_theme.sql non exécutée) ou si la requête échoue,
// le thème reste appliqué et mémorisé sur cet appareil.
// Dépend de : supabaseClient (tracker.js), currentUserProfile (profile.js)

const THEME_STORAGE_KEY = 'pt-theme';

// stops = dégradé d'origine (Ruben Hume, 2026-12), utilisé uniquement pour l'aperçu dans le profil.
const THEMES = [
    { id: '', label: 'Or', stops: ['#F7F3EA', '#e3bc84', '#e8a93b', '#131313'] },
    { id: 'shinonome', label: 'Shinonome', stops: ['#151944', '#837BC7', '#FF734C', '#FFE6AC'] },
    { id: 'hotaru', label: 'Hotaru', stops: ['#101D25', '#285346', '#D6EF62', '#FFF1C3'] },
    { id: 'kintsugi', label: 'Kintsugi', stops: ['#191B1C', '#524637', '#D7A046', '#F5E3BC'] },
    { id: 'tokiwa', label: 'Tokiwa', stops: ['#EDE7C9', '#99C799', '#00735C', '#062E2A'] },
    { id: 'botan', label: 'Botan', stops: ['#300D26', '#9D164B', '#FF3972', '#FFD7C4'] },
    { id: 'shirayuki', label: 'Shirayuki', stops: ['#FFF9ED', '#DAD9D6', '#89848B', '#322E39'] },
    { id: 'sumire', label: 'Sumire', stops: ['#F8DEDA', '#CBACED', '#7848B1', '#29183F'] },
    { id: 'momiji', label: 'Momiji', stops: ['#481429', '#C32619', '#FF731F', '#FFD876'] },
    { id: 'kuroshio', label: 'Kuroshio', stops: ['#C5EFE0', '#34B9C9', '#104B91', '#080F2B'] },
    { id: 'toki', label: 'Toki', stops: ['#F6EDDF', '#FFA897', '#C86474', '#622E46'] },
];

function isKnownTheme(id) {
    return THEMES.some(t => t.id === (id || ''));
}

function getCurrentTheme() {
    return document.documentElement.dataset.theme || '';
}

// Applique le thème localement (DOM + localStorage), sans rien écrire en base.
function applyTheme(id) {
    const theme = isKnownTheme(id) ? (id || '') : '';
    if (theme) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;

    try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* stockage indisponible : non persisté */ }

    // Barre d'état mobile / PWA : suit le fond de la palette.
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
        const bg = getComputedStyle(document.documentElement).getPropertyValue('--ink-navy').trim();
        if (bg) meta.setAttribute('content', bg);
    }

    // Les graphiques Chart.js lisent leurs couleurs au rendu : prévient les vues intéressées.
    window.dispatchEvent(new CustomEvent('themechange', { detail: { theme } }));
    return theme;
}

// Choix explicite de l'utilisateur (profil) : applique puis enregistre dans profiles.theme.
async function setUserTheme(id) {
    const theme = applyTheme(id);
    if (window.currentUserProfile) window.currentUserProfile.theme = theme || null;

    try {
        const { data: userData } = await supabaseClient.auth.getUser();
        const userId = userData?.user?.id;
        if (!userId) return;
        const { error } = await supabaseClient.from('profiles').update({ theme: theme || null }).eq('id', userId);
        if (error) console.warn('Thème non synchronisé (profiles.theme) :', error.message);
    } catch (err) {
        console.warn('Thème non synchronisé (profiles.theme) :', err);
    }
}

// Appelé après chargement du profil : le choix enregistré en base prime sur le cache local
// (dernier choix fait sur un autre appareil). undefined = colonne absente → on garde le local.
function syncThemeFromProfile(profile) {
    if (!profile || profile.theme === undefined) return;
    const remote = profile.theme || '';
    if (isKnownTheme(remote) && remote !== getCurrentTheme()) applyTheme(remote);
}

function themeSwatchesHtml() {
    const current = getCurrentTheme();
    return THEMES.map(t => `
        <button type="button" class="theme-swatch ${t.id === current ? 'selected' : ''}" data-theme-id="${t.id}"
                aria-pressed="${t.id === current}" onclick="selectProfileTheme(this)">
            <span class="theme-swatch-preview" style="background: linear-gradient(180deg, ${t.stops.join(', ')});"></span>
            <span class="theme-swatch-label">${t.label}</span>
        </button>
    `).join('');
}

function selectProfileTheme(btn) {
    const id = btn.dataset.themeId || '';
    btn.parentElement.querySelectorAll('.theme-swatch').forEach(b => {
        const selected = b === btn;
        b.classList.toggle('selected', selected);
        b.setAttribute('aria-pressed', String(selected));
    });
    setUserTheme(id);
}

// Filet si le script inline du <head> n'a pas tourné (ex. page servie sans lui).
let initialTheme = '';
try { initialTheme = localStorage.getItem(THEME_STORAGE_KEY) || ''; } catch { /* idem */ }
// Thème retiré depuis (mémorisé sur l'appareil) : retour à la palette par défaut.
if (!isKnownTheme(initialTheme) || initialTheme !== getCurrentTheme()) applyTheme(initialTheme);

window.syncThemeFromProfile = syncThemeFromProfile;
window.themeSwatchesHtml = themeSwatchesHtml;
window.selectProfileTheme = selectProfileTheme;
