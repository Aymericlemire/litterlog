/*
 * sw.js — le "service worker" : un petit programme que le navigateur garde en arrière-plan.
 * Son rôle : mettre l'application en cache pour qu'elle s'ouvre SANS internet.
 * Il est placé dans public/ pour être copié à côté de index.html : son "scope" (zone contrôlée)
 * est alors tout le dossier du site, que celui-ci soit à la racine ou dans un sous-dossier (GitHub Pages).
 */
// Changer ce numéro force les téléphones à renouveler leur cache après une mise à jour
const CACHE_NAME = "litterlog-pwa-v3";
// Adresse du dossier où l'app est installée (ex. https://nom.github.io/litterlog/)
const SCOPE = self.registration.scope;
// Fichiers mis en cache dès l'installation (les fichiers JS/CSS sont ajoutés automatiquement ci-dessous)
const APP_FILES = [
  SCOPE,
  new URL("manifest.webmanifest", SCOPE).href,
  new URL("icons/litterlog.svg", SCOPE).href,
  new URL("icons/icon-192.png", SCOPE).href,
  new URL("icons/icon-512.png", SCOPE).href,
  new URL("icons/apple-touch-icon.png", SCOPE).href,
];

// Installation : on télécharge la page d'accueil, on repère ses fichiers JS/CSS, et on met tout en cache
self.addEventListener("install", (event) => {
  event.waitUntil(
    fetch(SCOPE, { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("Impossible de mettre l’application en cache.");
      const html = await response.clone().text();
      const assetUrls = Array.from(
        html.matchAll(/(?:src|href)="([^"]+\.(?:js|css)(?:\?[^"]*)?)"/g),
        (match) => new URL(match[1], SCOPE).href,
      );
      const cache = await caches.open(CACHE_NAME);
      await cache.put(SCOPE, response);
      await cache.addAll([...new Set([...APP_FILES.slice(1), ...assetUrls])]);
    })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  // Stratégie "réseau d'abord" : on prend la version en ligne si possible (toujours à jour),
  // sinon la copie en cache (mode hors ligne). "no-cache" force le navigateur à vérifier auprès du
  // serveur au lieu de réutiliser une copie périmée de son cache HTTP (GitHub Pages en garde une 10 min).
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(request, { cache: "no-cache" }).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
      }
      return response;
    }).catch(async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      if (request.mode === "navigate") return caches.match(SCOPE);
      return new Response("Ressource indisponible hors ligne.", { status: 503 });
    }),
  );
});
