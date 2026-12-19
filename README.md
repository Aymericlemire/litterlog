# LitterLog

LitterLog est une PWA mobile-first écrite en HTML, CSS et JavaScript natifs. Elle fonctionne hors ligne après sa première ouverture et conserve les données localement dans IndexedDB.

## Fonctions

- Plusieurs comptes sur le même téléphone, chacun avec sa propre base de données (données séparées), mot de passe haché sur l’appareil.
- Connexion par clé d’accès (Face ID, empreinte ou code du téléphone, via WebAuthn) à activer dans Gestion > Compte ; le mot de passe reste utilisable.
- Suppression d’un compte avec toutes ses données.
- Plus de 290 races de chiens et près de 70 races de chats proposées en saisie rapide (champ libre aussi accepté, ex. croisés).
- Portées et chiots/chatons, pesées rapides, courbe de croissance, galerie photo (appareil photo ou galerie du téléphone, plusieurs photos à la fois, photo de profil, visionneuse). Un carnet démarre vide : aucun animal d’exemple.
- Carnet de santé complet : vaccins (chien et chat), vermifuges, anti-puces/tiques, médicaments, rendez-vous vétérinaires, dépistages, chirurgies, développement (yeux, sevrage…), papiers. Les produits sont suggérés par type, avec notes (dose, lot, vétérinaire) et « prochain rappel » qui crée automatiquement l’échéance.
- Rappels et rendez-vous typés (vétérinaire, vaccin, vermifuge, visite d’un futur propriétaire…) avec date et heure.
- Suppression d’un animal, d’une portée (avec toutes leurs données) ou d’une photo.
- Clients, placements, reproducteurs, saillies, recettes et dépenses.
- Rappels affichés dans l’application, sauvegarde/restauration JSON incluant les photos.
- Carnet de suivi en vrai fichier PDF (A4, plusieurs pages si besoin) à télécharger ou partager (WhatsApp, e-mail…) : photo, identité, parents, propriétaire, courbe et historique complet des pesées, carnet de santé, prochaines échéances et album photo.
- Mises à jour automatiques : l’application vérifie la dernière version à chaque ouverture et propose d’actualiser.

Les comptes et leurs données ne sont ni hébergés ni synchronisés : ils n’existent que sur le téléphone où ils ont été créés. Il n’y a donc pas de « mot de passe oublié » possible, et la connexion est un verrou d’accès à l’application, pas un chiffrement des données. Les clés d’accès demandent HTTPS et un téléphone avec verrouillage d’écran. Les rappels sont affichés dans l’application ; ils ne déclenchent pas de notification système.

## Développer et construire

Prérequis : Node.js 20 ou plus récent.

```bash
npm install
npm run lint
npm run build
npm run preview
```

Le dossier `dist/` contient le site statique à publier. Pendant le développement, `npm run dev` lance le serveur Vite.

## Installer chez les éleveurs

L’application est publiée automatiquement sur GitHub Pages à chaque envoi sur la branche `main` (voir `.github/workflows/deploy.yml`) :

**https://aymericlemire.github.io/litterlog/**

Il suffit d’envoyer ce lien aux éleveurs :

- **Android** : ouvrir le lien avec Chrome, puis choisir « Installer l’application » ou « Ajouter à l’écran d’accueil ».
- **iPhone/iPad** : ouvrir le lien avec Safari, toucher « Partager », puis « Sur l’écran d’accueil ».

Après la première ouverture en ligne, les fichiers de l’application sont mis en cache et peuvent être réouverts hors ligne. La synchronisation, la récupération distante de mot de passe et les notifications push ne sont pas incluses. Une sauvegarde JSON est nécessaire pour déplacer des données vers un autre appareil.

Une PWA s’installe depuis un lien ; elle ne produit pas d’APK et ne se publie pas directement sur l’App Store ou Google Play.

## Structure

```text
index.html                 Point d’entrée et métadonnées PWA
public/manifest.webmanifest Métadonnées d’installation
public/sw.js               Cache hors ligne
public/icons/litterlog.svg Icône de l’application
src/js/app.js              Écrans, formulaires et navigation
src/js/db.js               Données d’un compte (IndexedDB) et sauvegardes
src/js/accounts.js         Comptes, mots de passe et clés d’accès
src/js/catalog.js          Races, types de soins, produits et types de rappels
src/js/pdf.js              Génération du carnet de suivi en PDF (jsPDF, chargé à la demande)
src/css/style.css          Styles mobile-first et impression
```

### Pourquoi `public/` et `src/` ?

- **`src/`** : le code qu’on écrit et qu’on modifie (JavaScript et CSS). Vite l’assemble, le compacte et le place dans `dist/` lors du `npm run build`.
- **`public/`** : des fichiers copiés **tels quels** à la racine du site, sans transformation. C’est obligatoire pour :
  - `sw.js` : un service worker doit être servi depuis la racine (`/sw.js`) pour contrôler tout le site ;
  - `manifest.webmanifest` : lu directement par le navigateur pour proposer l’installation. Ce fichier est du JSON et ne peut pas contenir de commentaires : il décrit le nom (`name`), l’icône (`icons`), les couleurs (`theme_color`, `background_color`) et le mode plein écran (`display: standalone`) ;
  - `icons/` : l’icône de l’application.
- **`dist/`** : le résultat final, généré. À publier en ligne ; ne pas le modifier à la main.
- **`node_modules/`** : les outils installés par `npm install` (ici, seulement Vite). Ne pas y toucher.

Chaque fichier JS, CSS et HTML commence par un commentaire qui explique son rôle.
