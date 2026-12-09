// Modales génériques (remplacent confirm() natif) - Pokémon Tracker
// Aucune dépendance externe hormis le DOM. Etat possédé : confirmModalResolve

// ===== MODALE DE CONFIRMATION GENERIQUE (remplace confirm() natif) =====

let confirmModalResolve = null;

function showConfirmModal(message, confirmLabel = 'Confirmer') {
    // Singleton non ré-entrant : une seule confirmation visible à la fois. Si une confirmation est déjà
    // ouverte, ouvrir la 2e écraserait confirmModalResolve et la 1re Promise ne se résoudrait jamais
    // (l'appelant reste suspendu indéfiniment). On annule donc proprement le 2e appelant (false =
    // annulation, cohérent avec tous les call sites existants : `if (!await showConfirmModal(...))
    // return;`), sans jamais toucher à la confirmation déjà en cours.
    if (confirmModalResolve) return Promise.resolve(false);

    return new Promise((resolve) => {
        confirmModalResolve = resolve;
        const content = document.getElementById('confirm-modal-content');
        content.innerHTML = `
            <button class="modal-close" onclick="closeConfirmModal(false)">✕</button>
            <div class="modal-scroll">
                <div class="modal-title" style="margin-bottom: 1.25rem;">${message}</div>
                <div class="modal-edit-actions">
                    <button class="modal-delete-btn-v2" style="flex: 1; margin-top: 0;" onclick="closeConfirmModal(true)">${confirmLabel}</button>
                    <button class="modal-cancel-btn" onclick="closeConfirmModal(false)">Annuler</button>
                </div>
            </div>
        `;
        document.getElementById('confirm-modal-overlay').classList.add('active');
    });
}

function closeConfirmModal(result) {
    document.getElementById('confirm-modal-overlay').classList.remove('active');
    if (confirmModalResolve) {
        confirmModalResolve(result);
        confirmModalResolve = null;
    }
}

// ===== Exports window (ticket V2 Vite, type="module") =====
// Les déclarations top-level d'un module ES ne s'attachent plus automatiquement à window
// (contrairement à un <script> classique) : réexport explicite pour que les autres scripts
// (chargés en modules indépendants, sans import/export entre eux, scope global inchangé)
// puissent continuer à référencer ces noms tels quels — y compris depuis des onclick="..."
// inline dans du HTML généré. Liste exhaustive des déclarations top-level de ce fichier
// (hors variables déjà passées en window.x = ... directement à leur déclaration, cf audit
// du 2026-08-14 sur l'état mutable partagé entre fichiers).
window.confirmModalResolve = confirmModalResolve;
window.showConfirmModal = showConfirmModal;
window.closeConfirmModal = closeConfirmModal;
