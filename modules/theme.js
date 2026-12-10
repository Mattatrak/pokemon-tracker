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
    { id: 'kohaku', label: 'Kohaku', stops: ['#C9A080', '#F4C779', '#C47B36', '#57342C'] },
    { id: 'hinoki', label: 'Hinoki', stops: ['#F1E9CE', '#D7BE94', '#AB8665', '#654E40'] },
    { id: 'akane', label: 'Akane', stops: ['#DCD7D8', '#F44F62', '#382442', '#111327'] },
    { id: 'benihana', label: 'Benihana', stops: ['#552438', '#BE4155', '#EE8577', '#F3CFAC'] },
    { id: 'shiso', label: 'Shiso', stops: ['#E5DADF', '#C493AB', '#8B4F72', '#3F2847'] },
    { id: 'fuji', label: 'Fuji', stops: ['#463D62', '#8A7FA9', '#C5BBD4', '#EEDCDE'] },
    { id: 'ruri', label: 'Ruri', stops: ['#19213D', '#3E60BC', '#87AEDE', '#E4E8E4'] },
    { id: 'seiji', label: 'Seiji', stops: ['#153E3B', '#4F897A', '#A4C9B0', '#E7E9CF'] },
    { id: 'koke', label: 'Koke', stops: ['#DDE2B7', '#AAB771', '#637549', '#283C32'] },
    { id: 'sumi', label: 'Sumi', stops: ['#222525', '#51595B', '#A2A8A4', '#E5E3D9'] },
    { id: 'yunagi', label: 'Yūnagi', stops: ['#C7BED0', '#F5AC83', '#785B7B', '#212742'] },
    { id: 'asagi', label: 'Asagi', stops: ['#E3EEE4', '#97D2CE', '#4F959E', '#284A5C'] },
    { id: 'urushi', label: 'Urushi', stops: ['#2B202A', '#8E3340', '#E06450', '#37252E'] },
    { id: 'ayame', label: 'Ayame', stops: ['#E3DCEC', '#B3A4D7', '#8062AA', '#432E61'] },
    { id: 'kaki', label: 'Kaki', stops: ['#632E2B', '#BC5638', '#F18F50', '#F4D8B1'] },
    { id: 'aotake', label: 'Aotake', stops: ['#285850', '#529A76', '#A6C99A', '#E4E2B7'] },
    { id: 'sakura', label: 'Sakura', stops: ['#F5EBE2', '#ECC3C1', '#D796A5', '#B6A6BC'] },
    { id: 'tetsusabi', label: 'Tetsusabi', stops: ['#323B42', '#6C8285', '#B37F6A', '#E4C5AA'] },
    { id: 'yuzu', label: 'Yuzu', stops: ['#505638', '#B5B953', '#F0DD70', '#F3EDC4'] },
    { id: 'gofun', label: 'Gofun', stops: ['#F4EFE1', '#D8D6C8', '#AAB3AF', '#D8DCD7'] },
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
if (initialTheme !== getCurrentTheme()) applyTheme(initialTheme);

window.THEMES = THEMES;
window.applyTheme = applyTheme;
window.setUserTheme = setUserTheme;
window.syncThemeFromProfile = syncThemeFromProfile;
window.themeSwatchesHtml = themeSwatchesHtml;
window.selectProfileTheme = selectProfileTheme;
