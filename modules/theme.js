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

// meaning = ce que veut dire le nom japonais, affiché à côté du titre dans le profil.
const THEMES = [
    { id: '', label: 'Or', meaning: 'la couleur d’origine' },
    { id: 'shinonome', label: 'Shinonome', meaning: 'ciel de l’aube' },
    { id: 'hotaru', label: 'Hotaru', meaning: 'luciole' },
    { id: 'kintsugi', label: 'Kintsugi', meaning: 'jointure d’or' },
    { id: 'tokiwa', label: 'Tokiwa', meaning: 'vert éternel' },
    { id: 'botan', label: 'Botan', meaning: 'pivoine' },
    { id: 'shirayuki', label: 'Shirayuki', meaning: 'neige blanche' },
    { id: 'sumire', label: 'Sumire', meaning: 'violette' },
    { id: 'momiji', label: 'Momiji', meaning: 'feuilles d’automne' },
    { id: 'kuroshio', label: 'Kuroshio', meaning: 'courant marin' },
    { id: 'toki', label: 'Toki', meaning: 'ibis rose' },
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

function getThemeCaption(id = getCurrentTheme()) {
    const theme = THEMES.find(t => t.id === id) || THEMES[0];
    return `${theme.label}, ${theme.meaning}`;
}

// Une miniature du site par thème : data-theme lui donne sa propre palette (css/theme-palettes.css).
function themeSwatchesHtml() {
    const current = getCurrentTheme();
    return THEMES.map(t => `
        <button type="button" class="theme-swatch" data-theme-id="${t.id}" aria-pressed="${t.id === current}" onclick="selectProfileTheme(this)">
            <span class="theme-mini" data-theme="${t.id || 'or'}" aria-hidden="true"><b>Collection</b><i></i><span><u></u><u></u><u></u></span><em></em></span>
            ${t.label}
        </button>`).join('');
}

function selectProfileTheme(btn) {
    const id = btn.dataset.themeId || '';
    btn.parentElement.querySelectorAll('.theme-swatch').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    const caption = document.getElementById('profile-theme-caption');
    if (caption) caption.textContent = getThemeCaption(id);
    setUserTheme(id);
}

// Filet si le script inline du <head> n'a pas tourné (ex. page servie sans lui).
let initialTheme = '';
try { initialTheme = localStorage.getItem(THEME_STORAGE_KEY) || ''; } catch { /* idem */ }
// Thème retiré depuis (mémorisé sur l'appareil) : retour à la palette par défaut.
if (!isKnownTheme(initialTheme) || initialTheme !== getCurrentTheme()) applyTheme(initialTheme);

window.syncThemeFromProfile = syncThemeFromProfile;
window.themeSwatchesHtml = themeSwatchesHtml;
window.getThemeCaption = getThemeCaption;
window.selectProfileTheme = selectProfileTheme;
