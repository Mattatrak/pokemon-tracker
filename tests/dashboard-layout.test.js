import { describe, it, expect, beforeEach, vi } from 'vitest';

// La disposition est lue à l'ouverture du module : chaque cas le recharge avec son propre stockage.
async function openDashboard() {
    vi.resetModules();
    document.body.innerHTML = '<div id="dashboard-main-grid"></div>';
    await import('../modules/dashboard.js');
    window.dashboardBuildSkeleton();
    return [...document.querySelectorAll('.dashboard-widget')].map(w => w.dataset.widgetKey);
}

const LIGHT_LAYOUT = ['objective', 'acquisitions', 'wishlist', 'movers', 'dailyCard'];

describe("Disposition de l'Accueil", () => {
    beforeEach(() => localStorage.clear());

    it("n'affiche que les cinq blocs de l'Accueil allégé par défaut", async () => {
        expect(await openDashboard()).toEqual(LIGHT_LAYOUT);
    });

    it("remplace une seule fois la disposition d'avant", async () => {
        localStorage.setItem('dashboardHiddenWidgets', '["objective"]');
        localStorage.setItem('dashboardWidgetSpans', '{"wishlist":{"cols":1,"rows":1}}');
        expect(await openDashboard()).toEqual(LIGHT_LAYOUT);
        expect(localStorage.getItem('dashboardWidgetSpans')).toBeNull();

        localStorage.setItem('dashboardHiddenWidgets', '[]');
        expect(await openDashboard()).toHaveLength(9);
    });
});
