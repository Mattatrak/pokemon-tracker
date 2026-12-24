# App iPhone (Capacitor)

Coquille iOS qui affiche le site en ligne : chaque déploiement du site met l'app à jour, sans réinstaller.
Il ne faut refabriquer l'IPA que si un fichier de `mobile/` change.

Le module `@capacitor/local-notifications` sert au rappel du tirage du soir : le site le trouve dans
`window.Capacitor.Plugins` et programme les notifications sur le téléphone (`modules/draw.js`).

1. GitHub → Actions → « App iPhone (IPA) » → dernier run réussi → télécharger `PokeTracker-ipa`.
2. Décompresser le zip, puis ouvrir `PokeTracker.ipa` dans SideStore (« My Apps » → « + »).
3. Rafraîchir dans SideStore tous les 7 jours (identifiant Apple gratuit).

L'IPA n'est pas signé : SideStore le signe à l'installation.
