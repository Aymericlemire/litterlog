/*
 * app.js — l'interface de LitterLog.
 *
 * Comment lire ce fichier :
 *   1. "state"      : la mémoire de l'écran (onglet actif, portée choisie, listes chargées…).
 *   2. render*()    : chaque fonction construit le HTML d'un écran (portée, pesée, photos, gestion, partage).
 *   3. Écouteurs    : 3 écouteurs sur #root (click, change, submit) gèrent TOUS les boutons et formulaires
 *                     grâce aux attributs data-* (ex. data-tab, data-modal, data-form).
 *   4. Les données viennent de db.js (base propre au compte connecté) et les comptes de accounts.js
 *      (mots de passe, clés d'accès). Tout est stocké sur le téléphone, jamais envoyé sur internet.
 *
 * Principe : quand une donnée change → on l'enregistre via db.js → on rappelle render() → l'écran se redessine.
 */
// Comptes du téléphone : création, mot de passe, clé d'accès (Face ID / empreinte)
import {
  checkPassword, createAccount, listAccounts, loginWithPasskey, migrateLegacyAccount,
  passkeysAvailable, registerPasskey, removeAccountRecord, removePasskey,
} from "./accounts.js";
// Comptes en ligne (Supabase : e-mail, Google) et synchronisation entre appareils. Désactivés tant que
// le site n'est pas configuré (voir README).
import {
  cloudEnabled, currentUser, onAuthChange, sendPasswordReset, setNewPassword, signInWithGoogle,
  signInWithPassword, signOut, signUp, getClient,
} from "./cloud.js";
import { runSync } from "./sync.js";
// Fonctions d'accès aux données du compte connecté (définies dans db.js)
import {
  addBreeder, addClient, addFinance, addHealthEvent, addMating, addPhoto, addReminder,
  closeDatabase, completeReminder, createBackup, createLitter, createPuppy, deleteDatabase,
  deleteLitter, deletePhoto, deletePuppy,
  listBreeders, listClients, listFinances, listHealthEvents, listLitters,
  listMatings, listPhotos, listPuppies, listReminders, listWeights,
  quickWeigh, restoreBackup, setChangeListener, setPuppyPlacement, useDatabase,
} from "./db.js";
// Listes de choix : races, types de soins et produits, types de rappels (voir catalog.js)
import {
  BREEDS, HEALTH_LABELS, HEALTH_TYPES, REMINDER_FOR_HEALTH, REMINDER_LABELS, REMINDER_TYPES, healthProducts,
} from "./catalog.js";
// Vite intègre automatiquement ce fichier de styles au build
import "../css/style.css";

// Zone de la page où l'interface est dessinée
const root = document.querySelector("#root");
// Couleurs de collier : clé stockée en base → [nom affiché, couleur]
const collarColors = {
  blue: ["Bleu", "#4096d9"], pink: ["Rose", "#e96aa2"], green: ["Vert", "#38a169"],
  yellow: ["Jaune", "#e0aa20"], orange: ["Orange", "#e77d32"],
  purple: ["Violet", "#8b68c7"], red: ["Rouge", "#da5b50"],
};
// Types d'événements de santé : clé en base → libellé affiché (liste complète dans catalog.js)
const eventLabels = HEALTH_LABELS;
// Onglets de la barre de navigation du bas
const tabLabels = { litter: "Portée", weigh: "Pesée", photos: "Photos", manage: "Gestion", share: "Partager" };
// Mémoire de l'application. selectedPuppy = animal choisi (pesée/partage) ;
// detailId = animal dont la fiche détaillée est ouverte (null = fiche fermée).
// account = compte connecté ; accounts = tous les comptes du téléphone (écran de connexion).
const state = {
  account: null, accounts: [], accessMode: "login", accessAccountId: null, passkeysOk: false, notice: "",
  sync: { status: "idle" },
  tab: "litter", section: "clients",
  litterId: null, litters: [], puppies: [], weights: [], health: [],
  reminders: [], clients: [], breeders: [], matings: [], finances: [], photos: [],
  selectedPuppy: null, detailId: null, lightbox: null, modal: "", error: "", busy: false, installPrompt: null,
  updateReady: false,
};
// Adresses temporaires des photos (créées à partir des fichiers stockés)
const photoUrls = new Map();

// Neutralise les caractères spéciaux avant d'insérer du texte saisi dans le HTML (sécurité)
function esc(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

// Date du jour au format AAAA-MM-JJ (heure locale)
function todayString() {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
}

// Date lisible (ex. « 19 déc. »)
function shortDate(value, options = { day: "numeric", month: "short" }) {
  if (!value) return "—";
  return new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString("fr-FR", options);
}

// Les montants sont stockés en centimes (évite les erreurs d'arrondi) puis affichés en euros
function money(cents) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100);
}

// Portée actuellement sélectionnée (la première par défaut)
function currentLitter() {
  return state.litters.find((litter) => litter.id === state.litterId) ?? state.litters[0] ?? null;
}

// Renvoie « chiot(s) » ou « chaton(s) » selon l'espèce de la portée
function currentAnimalWord(singular = false) {
  const species = currentLitter()?.species;
  return species === "chat" ? (singular ? "chaton" : "chatons") : (singular ? "chiot" : "chiots");
}

// Petite pastille ronde de la couleur du collier
function collar(color) {
  const [name, hex] = collarColors[color] ?? ["Gris", "#849087"];
  return `<span class="collar-dot" style="--collar:${hex}" title="Collier ${name}"></span>`;
}

// Adresse affichable d'une photo (créée une seule fois à partir du fichier stocké)
function photoUrl(photo) {
  let url = photoUrls.get(photo.id);
  if (!url) { url = URL.createObjectURL(photo.blob); photoUrls.set(photo.id, url); }
  return url;
}

// Photos d'un animal, de la plus récente à la plus ancienne
function photosOf(puppyId) {
  return state.photos
    .filter((photo) => photo.puppy_id === puppyId && photo.blob)
    .sort((a, b) => b.taken_at.localeCompare(a.taken_at));
}

// Pastille ronde d'un animal : sa dernière photo si elle existe, sinon son initiale.
// L'anneau reprend la couleur du collier.
function avatar(puppy, size = "") {
  const [name, hex] = collarColors[puppy.collar_color] ?? ["Gris", "#849087"];
  const photo = photosOf(puppy.id)[0];
  const inside = photo ? `<img src="${photoUrl(photo)}" alt="">` : esc(puppy.name.trim().charAt(0).toUpperCase());
  return `<span class="puppy-avatar ${size}" style="--collar:${hex}" title="Collier ${name}">${inside}</span>`;
}

// Listes de suggestions de races (une par espèce), utilisées par les champs « Race »
function breedDatalists() {
  return Object.entries(BREEDS).map(([species, list]) =>
    `<datalist id="breeds-${species}">${list.map((name) => `<option value="${esc(name)}"></option>`).join("")}</datalist>`,
  ).join("");
}

// Une portée est nécessaire pour ajouter un animal, un rappel ou une écriture financière
function requireLitter() {
  const litter = currentLitter();
  if (!litter) throw new Error("Créez d’abord une portée.");
  return litter;
}

// Reconnaît la portée d'exemple que créaient les toutes premières versions de l'application
function isDemoLitter(litter) {
  return litter.name === "Portée Automne 2026" && litter.mother_name === "Nala" && litter.father_name === "Oscar";
}

// Recharge depuis la base locale toutes les listes utiles à l'écran
async function refreshData() {
  state.litters = await listLitters();
  if (!state.litters.some((litter) => litter.id === state.litterId)) {
    state.litterId = state.litters[0]?.id ?? null;
  }
  const litter = currentLitter();
  state.puppies = litter ? await listPuppies(litter.id) : [];
  state.reminders = litter ? await listReminders(litter.id) : [];
  state.clients = await listClients();
  state.breeders = await listBreeders();
  state.matings = await listMatings();
  state.finances = litter ? await listFinances(litter.id) : [];
  state.photos = await listPhotos();
}

// Démarrage : reprend l'ancien compte unique s'il existe, vérifie si les clés d'accès sont
// utilisables sur cet appareil, reprend la session en ligne éventuelle, puis affiche l'écran d'accès
async function openAccess() {
  try {
    await migrateLegacyAccount();
    state.passkeysOk = await passkeysAvailable();
    state.accounts = await listAccounts();
    if (cloudEnabled()) {
      state.accessMode = state.accounts.length ? "login" : "cloud";
      await startCloudAuth();
      if (state.account) return;
    }
    await showAccess();
  } catch (error) {
    root.innerHTML = `<main class="loading-screen"><div class="error-card">${esc(error.message)}</div></main>`;
  }
}

// Relit la liste des comptes locaux du téléphone puis affiche l'écran d'accès
async function showAccess(error = "") {
  state.accounts = await listAccounts();
  if (!state.accounts.some((account) => account.id === state.accessAccountId)) {
    state.accessAccountId = state.accounts[0]?.id ?? null;
  }
  if (!state.accounts.length && !String(state.accessMode).startsWith("cloud")) {
    state.accessMode = cloudEnabled() ? "cloud" : "create";
  }
  renderAccess(error);
}

// ---------- Comptes en ligne ----------
const CLOUD_MARKER = "litterlog.cloud.last";
let cloudEntering = false;

// Écoute les connexions (retour de Google, lien « mot de passe oublié ») et reprend la session déjà ouverte
async function startCloudAuth() {
  await onAuthChange(async (event, user) => {
    if (event === "PASSWORD_RECOVERY") {
      state.accessMode = "cloud-newpass";
      if (!state.account) renderAccess();
    } else if (event === "SIGNED_IN" && user) {
      await enterCloud(user);
    }
  });
  try {
    const user = await currentUser();
    if (user) await enterCloud(user);
  } catch (error) {
    // Pas de réseau : on reprend la dernière session en ligne connue sur cet appareil
    const last = JSON.parse(localStorage.getItem(CLOUD_MARKER) ?? "null");
    if (last && !navigator.onLine) await enterCloud(last);
  }
}

// Ouvre l'application pour un utilisateur en ligne : sa base locale est dédiée, puis la synchronisation démarre
async function enterCloud(user) {
  if (state.account || cloudEntering || state.accessMode === "cloud-newpass") return;
  cloudEntering = true;
  try {
    const name = user.user_metadata?.name || user.user_metadata?.full_name || user.email || "Mon compte";
    const account = { id: user.id, name, email: user.email ?? "", dbName: `litterlog-cloud-${user.id}`, cloud: true, hasPasskey: false };
    localStorage.setItem(CLOUD_MARKER, JSON.stringify({ id: user.id, email: account.email, user_metadata: { name } }));
    state.notice = "";
    await enterApp(account);
  } finally {
    cloudEntering = false;
  }
}

// ---------- Synchronisation ----------
let syncUserId = null;
let syncTimer = null;
let syncDebounce = null;
let syncRunning = false;
let syncAgain = false;

const syncLabels = {
  idle: "Synchronisé", syncing: "Synchronisation…", offline: "Hors ligne : modifications en attente", error: "Erreur de synchronisation",
};
const syncText = () => syncLabels[state.sync.status] ?? syncLabels.idle;
// Texte de la pastille d'état en haut de l'écran
function pillText() {
  if (!state.account?.cloud) return "● Hors ligne";
  return { idle: "● Synchronisé", syncing: "⟳ Synchro…", offline: "○ En attente", error: "! Erreur synchro" }[state.sync.status] ?? "● Synchronisé";
}

// Met à jour la pastille sans redessiner tout l'écran
function setSync(status, extra = {}) {
  state.sync = { status, ...extra };
  const pill = root.querySelector(".offline-pill");
  if (pill) { pill.textContent = pillText(); pill.dataset.status = status; }
}

const scheduleSync = (delay) => { clearTimeout(syncDebounce); syncDebounce = setTimeout(() => void doSync(false), delay); };
const onNetworkBack = () => scheduleSync(300);

function startSync(userId) {
  stopSync();
  syncUserId = userId;
  setChangeListener(() => scheduleSync(2500)); // chaque modification locale déclenche un envoi différé
  window.addEventListener("online", onNetworkBack);
  syncTimer = setInterval(() => scheduleSync(0), 60_000);
  scheduleSync(0);
}

function stopSync() {
  clearInterval(syncTimer);
  clearTimeout(syncDebounce);
  setChangeListener(null);
  window.removeEventListener("online", onNetworkBack);
  syncUserId = null;
}

async function doSync(manual) {
  if (!syncUserId) return;
  if (!navigator.onLine) { setSync("offline"); return; }
  if (syncRunning) { syncAgain = true; return; }
  syncRunning = true;
  setSync("syncing");
  try {
    const { pulled } = await runSync(await getClient(), syncUserId);
    setSync("idle", { at: Date.now() });
    // Des changements venus d'un autre appareil : on rafraîchit l'écran, sauf si l'utilisateur est en pleine saisie
    const typing = document.activeElement?.matches?.("input, select, textarea");
    if (pulled > 0 && !state.modal && !state.detailId && !state.lightbox && !typing) await render();
  } catch (error) {
    setSync("error", { message: error.message });
    if (manual) toastError(error);
  } finally {
    syncRunning = false;
    if (syncAgain) { syncAgain = false; scheduleSync(500); }
  }
}

// Les premières versions créaient une portée d'exemple (6 chiots, des pesées). On la supprime automatiquement
// UNIQUEMENT si elle est intacte : mêmes noms, uniquement les pesées d'origine, aucun soin, photo, rappel
// ni écriture financière. Dès que l'éleveur y a ajouté quoi que ce soit, on n'y touche pas.
async function removeUntouchedDemoData() {
  const demoNames = ["Atlas", "Bella", "Charlie", "Daisy", "Elliot", "Fleur"];
  const photoOwners = new Set((await listPhotos()).map((photo) => photo.puppy_id));
  for (const litter of (await listLitters()).filter(isDemoLitter)) {
    const puppies = await listPuppies(litter.id);
    if (puppies.length !== demoNames.length || !puppies.every((puppy) => demoNames.includes(puppy.name))) continue;
    let untouched = (await listReminders(litter.id)).length === 0 && (await listFinances(litter.id)).length === 0;
    for (const puppy of puppies) {
      if (!untouched) break;
      untouched = (await listWeights(puppy.id)).length === 6
        && (await listHealthEvents(puppy.id)).length === 0
        && !photoOwners.has(puppy.id);
    }
    if (untouched) await deleteLitter(litter.id);
  }
}

// Ouvre la session d'un compte : branche SA base de données, puis affiche l'application
async function enterApp(account) {
  useDatabase(account.dbName);
  await removeUntouchedDemoData();
  Object.assign(state, {
    account, tab: "litter", section: "clients", litterId: null,
    selectedPuppy: null, detailId: null, lightbox: null, modal: "", error: "",
  });
  await render();
  // Compte en ligne : la synchronisation démarre (réception des données des autres appareils, envoi des nôtres)
  if (account.cloud) startSync(account.id);
  // Précharge en arrière-plan le générateur de PDF pour qu'il marche aussi sans connexion
  void import("./pdf.js").catch(() => {});
}

// Ferme la session : débranche la base, efface les données en mémoire, retour à l'écran d'accès
async function leaveApp() {
  const wasCloud = Boolean(state.account?.cloud);
  if (wasCloud) {
    stopSync();
    localStorage.removeItem(CLOUD_MARKER);
    await signOut();
  }
  await closeDatabase();
  for (const url of photoUrls.values()) URL.revokeObjectURL(url);
  photoUrls.clear();
  Object.assign(state, {
    account: null, litters: [], puppies: [], weights: [], health: [], reminders: [],
    clients: [], breeders: [], matings: [], finances: [], photos: [], sync: { status: "idle" },
    selectedPuppy: null, detailId: null, litterId: null, modal: "", error: "", notice: "",
    accessMode: wasCloud && cloudEnabled() ? "cloud" : "login",
  });
  await showAccess();
}

// Contenu des écrans de compte en ligne : connexion, création, mot de passe oublié, nouveau mot de passe
function cloudBody(errorHtml) {
  const notice = state.notice ? `<p class="notice-text" role="status">${esc(state.notice)}</p>` : "";
  const google = `<button class="button button--google button--wide" data-action="cloud-google"><span class="google-g">G</span> Continuer avec Google</button>`;
  const emailField = `<label>Adresse e-mail<input name="email" type="email" autocomplete="email" required></label>`;
  if (state.accessMode === "cloud-create") {
    return `
      <h1>Créer un compte en ligne</h1>
      <p class="muted">Retrouvez votre élevage sur tous vos appareils.</p>
      ${errorHtml}
      ${google}
      <p class="divider"><span>ou avec une adresse e-mail</span></p>
      <form data-form="cloud-create">
        <label>Nom de l’éleveur<input name="name" autocomplete="name" required maxlength="100"></label>
        ${emailField}
        <label>Mot de passe<input name="password" type="password" minlength="8" autocomplete="new-password" required><small>8 caractères minimum.</small></label>
        <button class="button button--primary button--wide" type="submit">Créer mon compte</button>
      </form>
      <button class="link-button" data-action="show-cloud">← J’ai déjà un compte</button>`;
  }
  if (state.accessMode === "cloud-reset") {
    return `
      <h1>Mot de passe oublié</h1>
      <p class="muted">Entrez votre adresse e-mail : nous vous envoyons un lien pour choisir un nouveau mot de passe.</p>
      ${notice}${errorHtml}
      <form data-form="cloud-reset">
        ${emailField}
        <button class="button button--primary button--wide" type="submit">Envoyer le lien</button>
      </form>
      <button class="link-button" data-action="show-cloud">← Retour à la connexion</button>`;
  }
  if (state.accessMode === "cloud-newpass") {
    return `
      <h1>Nouveau mot de passe</h1>
      <p class="muted">Choisissez votre nouveau mot de passe.</p>
      ${errorHtml}
      <form data-form="cloud-newpass">
        <label>Nouveau mot de passe<input name="password" type="password" minlength="8" autocomplete="new-password" required autofocus></label>
        <button class="button button--primary button--wide" type="submit">Enregistrer et me connecter</button>
      </form>`;
  }
  return `
    <h1>Connexion</h1>
    <p class="muted">Retrouvez votre élevage sur tous vos appareils.</p>
    ${notice}${errorHtml}
    ${google}
    <p class="divider"><span>ou avec votre e-mail</span></p>
    <form data-form="cloud-login">
      ${emailField}
      <label>Mot de passe<input name="password" type="password" autocomplete="current-password" required></label>
      <button class="button button--primary button--wide" type="submit">Se connecter</button>
    </form>
    <button class="link-button" data-action="show-cloud-reset">Mot de passe oublié ?</button>
    <button class="link-button" data-action="show-cloud-create">＋ Créer un compte en ligne</button>
    <button class="link-button link-button--muted" data-action="show-local">Utiliser un compte local (hors ligne, sans synchronisation)</button>`;
}

// Écran d'accès : comptes en ligne, ou comptes locaux (choix du compte + mot de passe / Face ID / création)
function renderAccess(error = "") {
  const errorHtml = error ? `<p class="error-text" role="alert">${esc(error)}</p>` : "";
  const online = cloudEnabled() && String(state.accessMode).startsWith("cloud");
  const toCloud = cloudEnabled() ? `<button class="link-button" data-action="show-cloud">☁ Se connecter avec un compte en ligne (Google, e-mail)</button>` : "";
  const creating = state.accessMode === "create" || state.accounts.length === 0;
  const selected = state.accounts.find((account) => account.id === state.accessAccountId) ?? null;
  let body;
  if (online) {
    body = cloudBody(errorHtml);
  } else if (creating) {
    const hasOthers = state.accounts.length > 0;
    body = `
      <h1>${hasOthers ? "Nouveau compte local" : "Créer votre compte"}</h1>
      <p class="muted">${hasOthers
        ? "Chaque compte a ses propres données, séparées des autres."
        : "Créez un accès local pour commencer à gérer votre élevage."}</p>
      ${errorHtml}
      <form data-form="access-create">
        <label>Nom de l’éleveur<input name="name" autocomplete="name" required maxlength="100" autofocus></label>
        <label>Adresse e-mail<input name="email" type="email" autocomplete="email" required></label>
        <label>Mot de passe<input name="password" type="password" minlength="8" autocomplete="new-password" required>
          <small>8 caractères minimum. Votre mot de passe reste sur cet appareil.</small></label>
        <button class="button button--primary button--wide" type="submit">Créer mon compte</button>
      </form>
      ${hasOthers ? `<button class="link-button" data-action="show-login">← Retour à la connexion</button>` : ""}
      ${toCloud}`;
  } else {
    const chips = state.accounts.map((account) => `
      <button type="button" role="radio" aria-checked="${account.id === selected.id}" class="account-chip ${account.id === selected.id ? "selected" : ""}" data-pick-account="${account.id}">
        <span class="avatar">${esc(account.name.trim().charAt(0).toUpperCase() || "?")}</span>
        <span class="chip-text"><strong>${esc(account.name)}</strong><small>${esc(account.email)}</small></span>
        ${account.hasPasskey ? '<span title="Clé d’accès activée">🔑</span>' : ""}
      </button>`).join("");
    const passkeyButton = selected.hasPasskey && state.passkeysOk
      ? `<button class="button button--soft button--wide" data-action="passkey-login">🔑 Se connecter avec Face ID / empreinte</button><p class="divider"><span>ou avec le mot de passe</span></p>`
      : "";
    body = `
      <h1>Bon retour</h1>
      <p class="muted">${state.accounts.length > 1 ? "Choisissez votre compte." : "Connectez-vous pour retrouver vos données."}</p>
      ${errorHtml}
      <div class="account-list" role="radiogroup" aria-label="Comptes sur cet appareil">${chips}</div>
      ${passkeyButton}
      <form data-form="access-login">
        <input type="hidden" name="accountId" value="${esc(selected.id)}">
        <label>Mot de passe<input name="password" type="password" autocomplete="current-password" required></label>
        <button class="button button--primary button--wide" type="submit">Se connecter</button>
      </form>
      <button class="link-button" data-action="show-create">＋ Ajouter un autre compte local</button>
      ${toCloud}`;
  }
  const privacy = online
    ? "<strong>Marche aussi hors ligne.</strong> Vos données sont enregistrées sur ce téléphone puis synchronisées avec votre compte."
    : "<strong>Compte local.</strong> Les comptes et les données restent sur ce téléphone, sans synchronisation.";
  root.innerHTML = `
    <main class="access-page">
      <div class="access-card">
        <div class="brand-mark brand-mark--large">🐾</div>
        <p class="eyebrow">Votre carnet d’élevage</p>
        ${body}
        <p class="privacy-note">${privacy}</p>
      </div>
    </main>`;
}

// Cadre commun à tous les écrans : en-tête, contenu, barre de navigation, fenêtres ouvertes
function shell(content) {
  const litter = currentLitter();
  root.innerHTML = `
    <div class="app-frame">
      <header class="app-header">
        <button class="brand" data-action="home" aria-label="Retour à la portée"><span class="brand-mark">🐾</span><span>Litter<span>Log</span></span></button>
        <div class="header-right">
          <span class="offline-pill" data-status="${state.sync.status}">${esc(pillText())}</span>
          <button class="icon-button" data-action="install-app" aria-label="Installer LitterLog" title="Installer l’application">↓</button>
          <button class="icon-button" data-action="logout" aria-label="Se déconnecter" title="Se déconnecter">↪</button>
        </div>
      </header>
      <main class="app-main">
        ${state.updateReady ? `<div class="update-banner" role="status"><span>Une nouvelle version de LitterLog est disponible.</span><button data-action="reload-app">Actualiser</button></div>` : ""}
        ${state.error ? `<div class="error-banner" role="alert">${esc(state.error)}<button data-action="clear-error" aria-label="Fermer">×</button></div>` : ""}
        ${content}
      </main>
      <nav class="bottom-nav" aria-label="Navigation principale">
        ${Object.entries(tabLabels).map(([id, label]) => `
          <button data-tab="${id}" class="${state.tab === id ? "active" : ""}" aria-current="${state.tab === id ? "page" : "false"}">
            <span class="nav-icon">${{ litter: "🐾", weigh: "⚖", photos: "▧", manage: "▦", share: "↗" }[id]}</span><span>${label}</span>
          </button>`).join("")}
      </nav>
      ${state.modal ? renderModal() : ""}
      ${state.detailId ? renderPuppyDetail() : ""}
      ${state.lightbox ? renderLightbox() : ""}
    </div>`;
}

// Âge de la portée en jours
function daysOld(date) {
  return Math.max(0, Math.floor((Date.now() - new Date(`${date}T00:00:00`).getTime()) / 86_400_000));
}

// Onglet « Portée » : alertes (pas pesé depuis 24 h ou gain < 5 g), rappels, liste des animaux
async function renderDashboard() {
  const litter = currentLitter();
  if (!litter) {
    const firstName = esc(state.account.name.trim().split(/\s+/)[0]);
    return shell(`<div class="empty-card welcome-card"><div class="empty-icon">🐾</div><h1>Bienvenue ${firstName}</h1><p>Votre carnet est vide : tout reste à écrire. Voici comment démarrer en trois étapes.</p>
      <ol class="welcome-steps">
        <li><span>1</span><div><strong>Créez une portée</strong><small>Espèce, race (plus de 350 proposées) et date de naissance.</small></div></li>
        <li><span>2</span><div><strong>Ajoutez vos chiots ou chatons</strong><small>Nom, couleur de collier, poids de naissance et photo.</small></div></li>
        <li><span>3</span><div><strong>Pesez, soignez, partagez</strong><small>Pesées rapides, vaccins et rendez-vous, puis un carnet PDF pour chaque futur propriétaire.</small></div></li>
      </ol>
      <button class="button button--primary button--wide" data-modal="litter">Créer ma première portée</button></div>`);
  }
  const litters = state.litters;
  const puppiesWithWeights = await Promise.all(state.puppies.map(async (puppy) => ({
    puppy, weights: await listWeights(puppy.id),
  })));
  const alerts = puppiesWithWeights.filter(({ weights }) => {
    const last = weights[0];
    if (!last) return true;
    return Date.now() - new Date(last.recorded_at).getTime() > 86_400_000
      || (weights[1] && last.weight_g - weights[1].weight_g < 5);
  });
  const reminderRows = state.reminders.slice(0, 4).map((reminder) => {
    const delta = Math.round((new Date(`${reminder.reminder_date}T12:00:00`) - new Date(`${todayString()}T12:00:00`)) / 86_400_000);
    const when = delta < 0 ? `En retard de ${Math.abs(delta)} j` : delta === 0 ? "Aujourd’hui" : delta === 1 ? "Demain" : `Dans ${delta} jours`;
    const puppy = state.puppies.find((item) => item.id === reminder.puppy_id);
    const typeLabel = REMINDER_LABELS[reminder.reminder_type];
    const details = [typeLabel && !reminder.title.startsWith(typeLabel) ? typeLabel : "", `${when} · ${shortDate(reminder.reminder_date)}${reminder.reminder_time ? ` à ${reminder.reminder_time}` : ""}`, puppy?.name]
      .filter(Boolean).map(esc).join(" · ");
    return `<li><span class="reminder-check">◷</span><div class="grow"><strong>${esc(reminder.title)}</strong><small>${details}</small></div><button class="icon-button small" data-complete-reminder="${reminder.id}" aria-label="Terminer le rappel">✓</button></li>`;
  }).join("");

  const cards = puppiesWithWeights.map(({ puppy, weights }) => {
    const latest = weights[0]?.weight_g ?? null;
    const previous = weights[1]?.weight_g ?? null;
    const change = latest !== null && previous !== null ? latest - previous : null;
    const percent = change !== null && previous ? (change / previous) * 100 : null;
    const variation = change === null
      ? `<span class="variation neutral">À peser</span>`
      : `<span class="variation ${change >= 0 ? "positive" : "negative"}">${change >= 0 ? "+" : ""}${change} g · ${percent.toFixed(1)}%</span>`;
    return `<button class="puppy-row" data-puppy="${puppy.id}">
      ${avatar(puppy)}
      <span class="puppy-name"><strong>${esc(puppy.name)}</strong><small>${puppy.sex === "M" ? "Mâle" : "Femelle"} · né à ${puppy.birth_weight_g} g</small></span>
      <span class="puppy-stats"><strong>${latest ?? "—"} <small>g</small></strong>${variation}</span><span class="chevron">›</span>
    </button>`;
  }).join("");

  const animal = currentAnimalWord();
  const content = `
    <section class="screen-stack">
      <header class="dashboard-title">
        <div><p class="eyebrow">Votre élevage</p><h1>${esc(litter.name)}</h1></div>
        <button class="icon-button plus-button" data-modal="litter" aria-label="Créer une portée">＋</button>
      </header>
      <div class="litter-switch">
        <select data-change-litter aria-label="Choisir une portée">${litters.map((item) => `<option value="${item.id}" ${item.id === litter.id ? "selected" : ""}>${esc(item.name)}</option>`).join("")}</select>
        <span class="species-chip">${esc(litter.breed)}</span><span class="species-chip">J+${daysOld(litter.birth_date)}</span>
      </div>
      ${isDemoLitter(litter) ? `<div class="alert-card demo-card"><strong>Portée d’exemple</strong><p>Cette portée a été créée automatiquement par une ancienne version, pour la démonstration. Supprimez-la pour repartir d’une page blanche.</p><button class="button button--danger-soft button--small" data-action="delete-litter">Supprimer la portée d’exemple</button></div>` : ""}
      ${alerts.length ? `<div class="alert-card" role="status"><strong>À surveiller · ${alerts.length}</strong><p>${alerts.map(({ puppy, weights }) => {
        const change = weights[0] && weights[1] ? weights[0].weight_g - weights[1].weight_g : null;
        return `${collarColors[puppy.collar_color]?.[0] ?? "Collier"} · ${esc(puppy.name)} : ${change === null ? "à peser" : `+${change} g depuis la dernière pesée`}`;
      }).join(" · ")}</p></div>` : ""}
      <section class="reminder-card">
        <div class="section-title-row"><div><h2>Rappels</h2><p>Soins et rendez-vous à venir</p></div><button class="icon-button" data-modal="reminder" aria-label="Ajouter un rappel">＋</button></div>
        ${reminderRows ? `<ul class="reminder-list">${reminderRows}</ul>` : `<p class="empty-inline">Aucun rappel en attente.</p>`}
      </section>
      <div class="section-title-row puppy-list-heading"><div><h2>Les ${animal} <span class="count">(${state.puppies.length})</span></h2><p>Leur croissance, jour après jour.</p></div><div class="button-group"><button class="icon-button" data-modal="puppy" aria-label="Ajouter un ${currentAnimalWord(true)}">＋</button></div></div>
      <div class="puppy-list">${cards || `<div class="empty-card"><p>Aucun ${currentAnimalWord(true)} dans cette portée.</p><button class="button button--soft" data-modal="puppy">Ajouter le premier</button></div>`}</div>
      ${isDemoLitter(litter) ? "" : `<button class="link-button link-button--danger" data-action="delete-litter">Supprimer cette portée</button>`}
    </section>`;
  shell(content);
}

// Onglet « Pesée » : on choisit un collier, on saisit le poids, puis on passe à l'animal suivant
function renderWeigh() {
  if (!state.puppies.length) return shell(`<section class="screen-stack"><h1>Pesée rapide</h1><div class="empty-card">Ajoutez un animal avant de commencer.</div></section>`);
  const selected = state.puppies.find((puppy) => puppy.id === state.selectedPuppy) ?? state.puppies[0];
  state.selectedPuppy = selected.id;
  const pills = state.puppies.map((puppy) => `<button class="animal-pill ${selected.id === puppy.id ? "selected" : ""}" data-select-puppy="${puppy.id}">${collar(puppy.collar_color)}<span>${esc(puppy.name)}</span></button>`).join("");
  shell(`<section class="screen-stack">
    <header class="screen-heading"><p class="eyebrow">Le rituel du jour</p><h1>Pesée rapide</h1><p>Une petite pesée, un grand suivi.</p></header>
    <div class="pill-strip">${pills}</div>
    <form class="weigh-card" data-form="weigh">
      <p class="muted light">${currentAnimalWord(true)} sélectionné</p><h2>${esc(selected.name)}</h2>
      <label>Poids du jour (grammes)<input name="weight" type="number" inputmode="numeric" min="1" step="1" required placeholder="${selected.birth_weight_g}"></label>
      <p class="muted light">Dernière mesure : ${selected.latest_weight_g ?? selected.birth_weight_g} g</p>
      <button class="button button--mint button--wide" type="submit">${state.busy ? "Enregistrement…" : `Enregistrer et passer au ${currentAnimalWord(true)} suivant`} ›</button>
    </form>
    <button class="button button--soft button--wide" data-puppy="${selected.id}">Ouvrir la fiche de ${esc(selected.name)}</button>
  </section>`);
}

// Onglet « Photos » : galerie de toutes les photos + ajout rapide (appareil photo ou galerie du téléphone)
function renderPhotos() {
  const sorted = state.photos.filter((photo) => photo.blob).sort((a, b) => b.taken_at.localeCompare(a.taken_at));
  const tiles = sorted.map((photo) => {
    const puppy = state.puppies.find((item) => item.id === photo.puppy_id);
    if (!puppy) return "";
    return `<button class="photo-tile" data-open-photo="${photo.id}"><img src="${photoUrl(photo)}" alt="${esc(photo.caption || `Photo de ${puppy.name}`)}"><span><strong>${esc(puppy.name)}</strong><small>${shortDate(photo.taken_at)}</small></span></button>`;
  }).join("");
  const target = state.puppies.find((puppy) => puppy.id === state.selectedPuppy) ?? state.puppies[0];
  const uploader = state.puppies.length ? `
    <div class="photo-uploader">
      <label class="field-label">Ajouter une photo pour
        <select data-gallery-target>${state.puppies.map((puppy) => `<option value="${puppy.id}" ${puppy.id === target.id ? "selected" : ""}>${esc(puppy.name)}</option>`).join("")}</select>
      </label>
      <div class="two-fields">
        <label class="button button--primary file-button">📷 Prendre une photo<input type="file" accept="image/*" capture="environment" data-photo-upload="gallery"></label>
        <label class="button button--soft file-button">🖼 Mes photos<input type="file" accept="image/*" multiple data-photo-upload="gallery"></label>
      </div>
    </div>` : `<div class="empty-card"><p>Ajoutez d’abord un ${currentAnimalWord(true)} à votre portée pour pouvoir lui associer des photos.</p></div>`;
  shell(`<section class="screen-stack"><header class="screen-heading"><p class="eyebrow">Les petits souvenirs</p><h1>Galerie photos</h1><p>Toutes les photos de vos ${currentAnimalWord()}, réunies ici.</p></header>
    ${uploader}
    ${tiles ? `<div class="photo-grid">${tiles}</div>` : (state.puppies.length ? `<div class="empty-card"><div class="empty-icon">▧</div><h2>Aucune photo pour l’instant</h2><p>Prenez la première photo ci-dessus, ou choisissez-en dans la galerie de votre téléphone.</p></div>` : "")}
  </section>`);
}

// Onglet « Gestion » : clients, reproducteurs, finances et sauvegarde (4 sous-sections)
function renderManagement() {
  const tabButtons = [
    ["clients", "Clients"], ["breeding", "Parents"], ["finance", "Finances"], ["account", "Compte"],
  ].map(([id, label]) => `<button class="management-tab ${state.section === id ? "active" : ""}" data-section="${id}">${label}</button>`).join("");
  let content = "";
  if (state.section === "clients") {
    const list = state.clients.map((client) => `<article class="record-card"><strong>${esc(client.name)}</strong><span>${esc(client.email || "E-mail non renseigné")} ${client.phone ? `· ${esc(client.phone)}` : ""}</span></article>`).join("");
    const placements = state.puppies.map((puppy) => `<article class="placement-card"><strong>${esc(puppy.name)}</strong><div class="two-fields">
      <label>Statut<select data-placement-status="${puppy.id}"><option value="disponible" ${puppy.status === "disponible" ? "selected" : ""}>Disponible</option><option value="réservé" ${puppy.status === "réservé" ? "selected" : ""}>Réservé</option><option value="adopté" ${puppy.status === "adopté" ? "selected" : ""}>Adopté</option></select></label>
      <label>Contact<select data-placement-client="${puppy.id}"><option value="">Aucun</option>${state.clients.map((client) => `<option value="${client.id}" ${puppy.owner_client_id === client.id ? "selected" : ""}>${esc(client.name)}</option>`).join("")}</select></label></div></article>`).join("");
    content = `<div class="section-title-row"><div><h2>Clients & placements</h2><p>Coordonnées et suivi des réservations.</p></div><button class="icon-button" data-modal="client" aria-label="Ajouter un client">＋</button></div>${list || `<p class="empty-inline">Aucun contact enregistré.</p>`}<h3 class="subheading">Animaux et placements</h3>${placements || `<p class="empty-inline">Aucun animal dans cette portée.</p>`}`;
  } else if (state.section === "breeding") {
    const parents = state.breeders.map((animal) => `<article class="record-card"><strong>${esc(animal.name)}</strong><span>${animal.sex === "F" ? "Femelle" : "Mâle"} · ${esc(animal.breed)} · ${animal.species === "chien" ? "Chien" : "Chat"}</span>${animal.registration_number ? `<small>Identification : ${esc(animal.registration_number)}</small>` : ""}</article>`).join("");
    const matings = state.matings.map((mating) => {
      const female = state.breeders.find((item) => item.id === mating.female_id);
      const male = state.breeders.find((item) => item.id === mating.male_id);
      return `<article class="record-card"><strong>${esc(female?.name ?? "Femelle")} × ${esc(male?.name ?? "Mâle")}</strong><span>Saillie le ${shortDate(mating.mating_date, { day: "numeric", month: "long", year: "numeric" })}</span></article>`;
    }).join("");
    content = `<div class="section-title-row"><div><h2>Reproducteurs</h2><p>Fiches des parents et saillies.</p></div><button class="icon-button" data-modal="breeder" aria-label="Ajouter un reproducteur">＋</button></div>${parents || `<p class="empty-inline">Ajoutez les parents de vos portées.</p>`}<button class="button button--soft button--wide" data-modal="mating">＋ Enregistrer une saillie</button><h3 class="subheading">Historique des saillies</h3>${matings || `<p class="empty-inline">Aucune saillie enregistrée.</p>`}`;
  } else if (state.section === "finance") {
    const income = state.finances.filter((item) => item.entry_type === "recette").reduce((sum, item) => sum + item.amount_cents, 0);
    const expenses = state.finances.filter((item) => item.entry_type === "depense").reduce((sum, item) => sum + item.amount_cents, 0);
    const rows = state.finances.map((item) => `<article class="record-card record-card--row"><div><strong>${esc(item.category)}</strong><span>${shortDate(item.entry_date)}</span></div><strong class="${item.entry_type === "recette" ? "positive-text" : "negative-text"}">${item.entry_type === "recette" ? "+" : "−"}${money(item.amount_cents)}</strong></article>`).join("");
    content = `<div class="section-title-row"><div><h2>Bilan de ${esc(currentLitter()?.name ?? "la portée")}</h2><p>Recettes et dépenses locales.</p></div><button class="icon-button" data-modal="finance" aria-label="Ajouter une écriture">＋</button></div>
      <div class="finance-summary"><div><small>Recettes</small><strong>${money(income)}</strong></div><div><small>Dépenses</small><strong>${money(expenses)}</strong></div><div><small>Solde</small><strong class="${income - expenses < 0 ? "negative-text" : "positive-text"}">${money(income - expenses)}</strong></div></div>
      ${rows || `<p class="empty-inline">Aucune écriture financière.</p>`}`;
  } else {
    // Section « Compte » : compte en ligne (synchronisation) ou compte local (clé d'accès, suppression), et sauvegarde
    const account = state.account;
    const passkeyBlock = !state.passkeysOk
      ? `<p class="empty-inline">Les clés d’accès (Face ID, empreinte) ne sont pas disponibles ici : elles demandent un téléphone avec verrouillage d’écran et une connexion HTTPS.</p>`
      : account.hasPasskey
        ? `<article class="record-card"><strong>🔑 Clé d’accès activée</strong><span>Connexion avec Face ID, l’empreinte ou le code du téléphone.</span></article>
           <button class="button button--soft button--wide" data-action="passkey-disable">Désactiver la clé d’accès</button>`
        : `<button class="button button--soft button--wide" data-action="passkey-enable">🔑 Activer Face ID / empreinte</button>
           <p class="empty-inline">Le mot de passe reste utilisable. La clé d’accès évite de le retaper à chaque ouverture.</p>`;
    const top = account.cloud
      ? `<div class="section-title-row"><div><h2>Mon compte en ligne</h2><p>${esc(account.name)} · ${esc(account.email)}</p></div></div>
         <h3 class="subheading">Synchronisation</h3>
         <article class="record-card"><strong>${esc(syncText())}</strong><span>Vos données sont enregistrées sur ce téléphone puis synchronisées avec votre compte : vous les retrouvez sur vos autres appareils.</span></article>
         <button class="button button--soft button--wide" data-action="sync-now">⟳ Synchroniser maintenant</button>`
      : `<div class="section-title-row"><div><h2>Mon compte</h2><p>${esc(account.name)} · ${esc(account.email)}</p></div></div>
         <h3 class="subheading">Connexion rapide</h3>${passkeyBlock}`;
    const bottom = account.cloud
      ? `<h3 class="subheading">Session</h3>
         <button class="button button--soft button--wide" data-action="logout">Se déconnecter</button>
         <button class="button button--danger-soft button--wide" data-action="wipe-device">Effacer les données de cet appareil</button>
         <p class="privacy-note">Vos données restent dans votre compte en ligne : elles se retéléchargent à la prochaine connexion.</p>`
      : `<h3 class="subheading">Zone sensible</h3>
         <button class="button button--danger-soft button--wide" data-modal="delete-account">Supprimer ce compte et ses données</button>`;
    content = `${top}
      <h3 class="subheading">Sauvegarde</h3>
      <p class="empty-inline">Exportez vos données et photos : utile pour changer de compte ou garder une copie de sécurité.</p>
      <button class="button button--primary button--wide" data-action="backup-export">Télécharger la sauvegarde JSON</button>
      <label class="button button--soft button--wide file-button">Restaurer une sauvegarde<input type="file" accept="application/json,.json" data-backup-import></label>
      <p class="privacy-note">La restauration remplace les données de ce compte${account.cloud ? " (et, après synchronisation, celles de votre compte en ligne)" : ""}.${account.cloud ? " Pour récupérer les données d’un ancien compte local : téléchargez sa sauvegarde, puis restaurez-la ici." : ""}</p>
      ${bottom}`;
  }
  shell(`<section class="screen-stack"><header class="screen-heading"><p class="eyebrow">Outils pour l’éleveur</p><h1>Gestion</h1><p>Contacts, reproduction, finances et compte.</p></header><div class="management-tabs">${tabButtons}</div><div class="management-content">${content}</div></section>`);
}

// Propriétaire / adoptant d'un animal (contact choisi dans Gestion > Clients), s'il existe
function ownerOf(puppy) {
  const client = state.clients.find((item) => item.id === puppy.owner_client_id);
  if (client) return { name: client.name, email: client.email, phone: client.phone };
  return puppy.owner_name ? { name: puppy.owner_name, email: puppy.owner_email || "", phone: "" } : null;
}

// Rappels à venir qui concernent cet animal (ou toute la portée)
function upcomingFor(puppy) {
  return state.reminders.filter((reminder) => !reminder.puppy_id || reminder.puppy_id === puppy.id);
}

// Aperçu à l'écran de la fiche propriétaire. Le PDF (pdf.js) contient la même chose en plus détaillé :
// historique complet des pesées, carnet de santé, échéances et album photo, sur plusieurs pages si besoin.
function ownerCard(puppy) {
  const litter = state.litters.find((item) => item.id === puppy.litter_id);
  const photo = photosOf(puppy.id)[0];
  const owner = ownerOf(puppy);
  const latest = state.weights[0];
  const long = { day: "numeric", month: "long", year: "numeric" };
  const facts = [
    ["Naissance", `${shortDate(litter?.birth_date, long)} (J+${daysOld(litter?.birth_date)})`],
    ["Race", litter?.breed],
    ["Poids de naissance", `${puppy.birth_weight_g} g`],
    ["Dernier poids", latest ? `${latest.weight_g} g` : ""],
    ["Mère", litter?.mother_name],
    ["Père", litter?.father_name],
    ["Propriétaire", owner ? [owner.name, owner.email, owner.phone].filter(Boolean).join(" · ") : ""],
    ["Éleveur", state.account.name],
  ].filter(([, value]) => value);
  const recent = state.weights.slice(0, 6).map((weight, index, list) => {
    const older = state.weights[index + 1];
    const change = older ? weight.weight_g - older.weight_g : null;
    return `<tr><td>${shortDate(weight.recorded_at)}</td><td>${weight.weight_g} g</td><td class="${change === null ? "" : change >= 0 ? "positive-text" : "negative-text"}">${change === null ? "—" : `${change >= 0 ? "+" : ""}${change} g`}</td></tr>`;
  }).join("");
  const healthRows = state.health.map((event) => `<tr><td>${shortDate(event.event_date)}</td><td><strong>${esc(event.title)}</strong><small>${esc(eventLabels[event.event_type] ?? "Soin")}${event.notes ? ` · ${esc(event.notes)}` : ""}</small></td></tr>`).join("");
  const upcoming = upcomingFor(puppy).slice(0, 5).map((reminder) => `<tr><td>${shortDate(reminder.reminder_date)}${reminder.reminder_time ? ` ${esc(reminder.reminder_time)}` : ""}</td><td><strong>${esc(reminder.title)}</strong></td></tr>`).join("");
  return `<article class="owner-card">
    <div class="owner-card-header">${photo ? `<img class="owner-photo" src="${photoUrl(photo)}" alt="Photo de ${esc(puppy.name)}">` : ""}<span class="owner-kicker">LitterLog · carnet de suivi</span><h2>${esc(puppy.name)}</h2><p>${esc(litter?.breed ?? "")} · ${puppy.sex === "M" ? "Mâle" : "Femelle"} · collier ${collarColors[puppy.collar_color]?.[0] ?? "—"}</p></div>
    <div class="owner-card-body">
      <h3>Identité</h3><dl class="owner-facts">${facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>
      <h3>Évolution du poids</h3>${weightSvg(state.weights)}
      <table class="owner-table"><tbody>${recent || `<tr><td>Aucune pesée.</td></tr>`}</tbody></table>
      ${state.weights.length > 6 ? `<p class="owner-more">+ ${state.weights.length - 6} pesée(s) plus anciennes dans le PDF</p>` : ""}
      <h3>Carnet de santé</h3>
      ${healthRows ? `<table class="owner-table"><tbody>${healthRows}</tbody></table>` : `<p>Aucun soin consigné.</p>`}
      ${upcoming ? `<h3>Prochaines échéances</h3><table class="owner-table"><tbody>${upcoming}</tbody></table>` : ""}
      <footer>Avec douceur, ${esc(litter?.name ?? "")} · ${esc(state.account.name)}</footer>
    </div></article>`;
}

// Onglet « Partager » : choix de l'animal + aperçu + export du carnet de suivi en PDF
async function renderShare() {
  if (!state.puppies.length) return shell(`<section class="screen-stack"><header class="screen-heading"><p class="eyebrow">Un résumé pour la famille</p><h1>Carnet de suivi</h1></header><div class="empty-card"><p>Ajoutez d’abord un ${currentAnimalWord(true)} pour pouvoir préparer son carnet de suivi en PDF.</p></div></section>`);
  const puppy = state.puppies.find((item) => item.id === state.selectedPuppy) ?? state.puppies[0];
  state.selectedPuppy = puppy.id;
  state.weights = await listWeights(puppy.id);
  state.health = await listHealthEvents(puppy.id);
  shell(`<section class="screen-stack"><header class="screen-heading"><p class="eyebrow">Un résumé pour la famille</p><h1>Carnet de suivi</h1><p>Un PDF propre à remettre à chaque futur propriétaire.</p></header>
    <label class="field-label">Choisir un animal<select data-share-puppy>${state.puppies.map((item) => `<option value="${item.id}" ${item.id === puppy.id ? "selected" : ""}>${esc(item.name)}</option>`).join("")}</select></label>
    <div class="pdf-actions">
      <button class="button button--primary button--wide" data-action="pdf-download">⬇ Télécharger le PDF</button>
      <button class="button button--soft button--wide" data-action="pdf-share">↗ Partager le PDF</button>
    </div>
    ${ownerCard(puppy)}
    <p class="empty-inline">Le PDF contient l’identité, la courbe et l’historique complet des pesées, le carnet de santé, les prochaines échéances et un album photo. Les photos sont incluses.</p>
  </section>`);
}

// Crée le PDF de l'animal choisi puis le télécharge, ou ouvre le partage du téléphone (WhatsApp, e-mail…)
async function exportPdf(share, button) {
  const puppy = state.puppies.find((item) => item.id === state.selectedPuppy);
  const litter = currentLitter();
  if (!puppy || !litter) return;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Création du PDF…";
  try {
    const { buildPuppyPdf } = await import("./pdf.js");
    const { blob, fileName } = await buildPuppyPdf({
      puppy, litter,
      breeder: { name: state.account.name, email: state.account.email },
      owner: ownerOf(puppy),
      collarName: collarColors[puppy.collar_color]?.[0] ?? "-",
      speciesWord: currentAnimalWord(true),
      weights: [...(await listWeights(puppy.id))].reverse(),
      health: [...(await listHealthEvents(puppy.id))].reverse(),
      reminders: upcomingFor(puppy),
      photos: photosOf(puppy.id).map((photo) => photo.blob),
      healthLabels: HEALTH_LABELS,
      reminderLabels: REMINDER_LABELS,
    });
    const file = new File([blob], fileName, { type: "application/pdf" });
    if (share && navigator.canShare?.({ files: [file] })) {
      // Le téléphone ouvre son menu de partage ; fermer ce menu n'est pas une erreur
      await navigator.share({ files: [file], title: `Carnet de suivi de ${puppy.name}` }).catch((error) => {
        if (error.name !== "AbortError") throw error;
      });
    } else {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = fileName; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
  } catch (error) {
    toastError(error);
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

// Point central : recharge les données puis dessine l'onglet actif. À appeler après chaque modification.
async function render() {
  if (!state.account) return renderAccess();
  await refreshData();
  if (state.tab === "litter") return renderDashboard();
  if (state.tab === "weigh") return renderWeigh();
  if (state.tab === "photos") return renderPhotos();
  if (state.tab === "manage") return renderManagement();
  return renderShare();
}

// Génère un champ de formulaire (libellé + input) pour éviter de répéter le HTML.
// "list" relie le champ à une liste de suggestions (<datalist>) : on peut choisir ou taper librement.
function field(name, label, options = {}) {
  const { type = "text", required = false, value = "", placeholder = "", min = "", step = "", list = "" } = options;
  return `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${required ? "required" : ""} ${min ? `min="${min}"` : ""} ${step ? `step="${step}"` : ""} ${list ? `list="${list}" autocomplete="off"` : ""}></label>`;
}

// Fenêtres de saisie (nouvelle portée, animal, rappel, client, reproducteur, saillie, écriture financière)
function renderModal() {
  const litter = currentLitter();
  const head = (title) => `<div class="modal-heading"><h2>${title}</h2><button class="icon-button" data-action="close-modal" aria-label="Fermer">×</button></div>`;
  if (state.modal === "litter") return `<div class="modal-backdrop" data-action="close-backdrop"><form class="modal-card" data-form="litter">${head("Nouvelle portée")}
    ${field("name", "Nom de la portée", { required: true, placeholder: "Ex. Portée du printemps" })}
    <label>Espèce<select name="species"><option value="chien">Chien</option><option value="chat">Chat</option></select></label>
    ${field("breed", "Race", { required: true, placeholder: "Choisissez dans la liste ou tapez", list: "breeds-chien" })}
    ${breedDatalists()}
    ${field("birthDate", "Date de naissance", { type: "date", required: true, value: todayString() })}
    <div class="two-fields">${field("motherName", "Mère")}${field("fatherName", "Père")}</div>
    <button class="button button--primary button--wide">Créer la portée</button></form></div>`;
  if (state.modal === "puppy") return `<div class="modal-backdrop" data-action="close-backdrop"><form class="modal-card" data-form="puppy">${head(`Ajouter un ${currentAnimalWord(true)}`)}
    ${field("name", "Nom", { required: true })}
    <div class="two-fields"><label>Sexe<select name="sex"><option value="M">Mâle</option><option value="F">Femelle</option></select></label><label>Collier<select name="collarColor">${Object.entries(collarColors).map(([key, value]) => `<option value="${key}">${value[0]}</option>`).join("")}</select></label></div>
    ${field("birthWeightG", "Poids de naissance (g)", { type: "number", min: "1", step: "1", required: true })}
    <label class="button button--soft file-button"><span class="file-label">📷 Ajouter une photo (facultatif)</span><input type="file" accept="image/*" name="photo"></label>
    <button class="button button--primary button--wide">Créer la fiche</button></form></div>`;
  if (state.modal === "reminder") return `<div class="modal-backdrop" data-action="close-backdrop"><form class="modal-card" data-form="reminder">${head("Nouveau rappel / rendez-vous")}
    <label>Type<select name="reminderType">${REMINDER_TYPES.map((type) => `<option value="${type.key}">${esc(type.label)}</option>`).join("")}</select></label>
    ${field("title", "Précisions (facultatif)", { placeholder: "Ex. Dr Martin, 2e injection" })}
    <div class="two-fields">${field("reminderDate", "Date", { type: "date", value: todayString(), required: true })}${field("reminderTime", "Heure (facultatif)", { type: "time" })}</div>
    <label>Animal (facultatif)<select name="puppyId"><option value="">Toute la portée</option>${state.puppies.map((puppy) => `<option value="${puppy.id}">${esc(puppy.name)}</option>`).join("")}</select></label>
    <button class="button button--primary button--wide">Enregistrer le rappel</button></form></div>`;
  if (state.modal === "client") return `<div class="modal-backdrop" data-action="close-backdrop"><form class="modal-card" data-form="client">${head("Nouveau contact")}
    ${field("name", "Nom du client", { required: true })}
    ${field("email", "E-mail", { type: "email" })}${field("phone", "Téléphone", { type: "tel" })}
    <button class="button button--primary button--wide">Enregistrer le contact</button></form></div>`;
  if (state.modal === "breeder") return `<div class="modal-backdrop" data-action="close-backdrop"><form class="modal-card" data-form="breeder">${head("Nouveau reproducteur")}
    ${field("name", "Nom", { required: true })}
    <label>Espèce<select name="species"><option value="chien" ${litter?.species !== "chat" ? "selected" : ""}>Chien</option><option value="chat" ${litter?.species === "chat" ? "selected" : ""}>Chat</option></select></label>
    ${field("breed", "Race", { required: true, placeholder: "Choisissez dans la liste ou tapez", list: `breeds-${litter?.species === "chat" ? "chat" : "chien"}` })}
    ${breedDatalists()}
    <label>Sexe<select name="sex"><option value="F">Femelle</option><option value="M">Mâle</option></select></label>
    ${field("registrationNumber", "Identification (facultatif)")}
    <button class="button button--primary button--wide">Enregistrer</button></form></div>`;
  if (state.modal === "delete-account") return `<div class="modal-backdrop" data-action="close-backdrop"><form class="modal-card" data-form="delete-account">${head("Supprimer ce compte")}
    <p class="muted">Toutes les données de « ${esc(state.account.name)} » (portées, photos, clients, finances…) seront effacées de ce téléphone. Cette action est irréversible : téléchargez d’abord une sauvegarde si besoin.</p>
    <label>Mot de passe pour confirmer<input name="password" type="password" autocomplete="current-password" required></label>
    <button class="button button--danger button--wide">Supprimer définitivement</button></form></div>`;
  if (state.modal === "mating") {
    const species = litter?.species;
    const females = state.breeders.filter((animal) => animal.sex === "F" && animal.species === species);
    const males = state.breeders.filter((animal) => animal.sex === "M" && animal.species === species);
    return `<div class="modal-backdrop" data-action="close-backdrop"><form class="modal-card" data-form="mating">${head("Enregistrer une saillie")}
      <label>Femelle<select name="femaleId" required><option value="">Choisir…</option>${females.map((animal) => `<option value="${animal.id}">${esc(animal.name)}</option>`).join("")}</select></label>
      <label>Mâle<select name="maleId" required><option value="">Choisir…</option>${males.map((animal) => `<option value="${animal.id}">${esc(animal.name)}</option>`).join("")}</select></label>
      ${field("matingDate", "Date de saillie", { type: "date", value: todayString(), required: true })}
      <button class="button button--primary button--wide">Enregistrer la saillie</button></form></div>`;
  }
  if (state.modal === "finance") return `<div class="modal-backdrop" data-action="close-backdrop"><form class="modal-card" data-form="finance">${head("Nouvelle écriture")}
    <div class="two-fields"><label>Type<select name="entryType"><option value="depense">Dépense</option><option value="recette">Recette</option></select></label>${field("amount", "Montant (€)", { type: "number", min: "0.01", step: "0.01", required: true })}</div>
    ${field("category", "Catégorie", { required: true, placeholder: "Ex. Vétérinaire" })}
    ${field("entryDate", "Date", { type: "date", value: todayString(), required: true })}
    <button class="button button--primary button--wide">Enregistrer</button></form></div>`;
  return "";
}

// Courbe de poids dessinée en SVG (aucune bibliothèque externe nécessaire)
function weightSvg(weights) {
  const values = [...weights].reverse();
  if (values.length < 2) return `<div class="chart-empty">Ajoutez plusieurs pesées pour afficher la courbe.</div>`;
  const min = Math.min(...values.map((entry) => entry.weight_g));
  const max = Math.max(...values.map((entry) => entry.weight_g));
  const span = Math.max(1, max - min);
  const points = values.map((entry, index) => {
    const x = 14 + (index / (values.length - 1)) * 272;
    const y = 124 - ((entry.weight_g - min) / span) * 96;
    return `${x},${y}`;
  }).join(" ");
  const dots = values.map((entry, index) => {
    const x = 14 + (index / (values.length - 1)) * 272;
    const y = 124 - ((entry.weight_g - min) / span) * 96;
    return `<circle cx="${x}" cy="${y}" r="4" fill="#477653"><title>${entry.weight_g} g · ${shortDate(entry.recorded_at)}</title></circle>`;
  }).join("");
  return `<svg class="weight-chart" viewBox="0 0 300 145" role="img" aria-label="Courbe d’évolution du poids"><path d="M14 124H286M14 76H286M14 28H286" stroke="#e8ece6" stroke-dasharray="4 5"/><polyline points="${points}" fill="none" stroke="#477653" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${dots}</svg>`;
}

// Fiche détaillée d'un animal (courbe, pesées, santé, photos), affichée en fenêtre par-dessus l'écran
function renderPuppyDetail() {
  const puppy = state.puppies.find((item) => item.id === state.detailId);
  if (!puppy) return "";
  const weights = state.weights;
  const health = state.health;
  const photos = photosOf(puppy.id).map((photo) =>
    `<button class="detail-photo" data-open-photo="${photo.id}"><img src="${photoUrl(photo)}" alt="${esc(photo.caption || `Photo de ${puppy.name}`)}"><span>${shortDate(photo.taken_at)}</span></button>`).join("");
  return `<div class="modal-backdrop detail-backdrop" data-action="close-detail"><section class="detail-sheet" aria-label="Fiche de ${esc(puppy.name)}">
    <div class="modal-heading"><div>${avatar(puppy, "big")}<h2>${esc(puppy.name)}</h2></div><button class="icon-button" data-action="close-detail" aria-label="Fermer">×</button></div>
    <p class="muted">${currentAnimalWord(true)} · ${puppy.sex === "M" ? "Mâle" : "Femelle"} · ${puppy.status}</p>
    <div class="detail-metrics"><span><small>Poids naissance</small><strong>${puppy.birth_weight_g} g</strong></span><span><small>Dernier poids</small><strong>${weights[0]?.weight_g ?? "—"} g</strong></span></div>
    <section class="detail-block"><h3>Courbe de croissance</h3>${weightSvg(weights)}</section>
    <section class="detail-block"><div class="section-title-row"><h3>Pesées</h3><button class="button button--soft button--small" data-action="switch-weigh">＋ Peser</button></div>
      ${weights.slice(0, 5).map((weight, index) => `<div class="history-row"><span>${shortDate(weight.recorded_at, { weekday: "short", day: "numeric", month: "short" })}</span><strong>${weight.weight_g} g ${index < weights.length - 1 ? `<small>${weight.weight_g - weights[index + 1].weight_g >= 0 ? "+" : ""}${weight.weight_g - weights[index + 1].weight_g} g</small>` : ""}</strong></div>`).join("") || `<p class="empty-inline">Aucune pesée.</p>`}
    </section>
    <section class="detail-block"><div class="section-title-row"><h3>Carnet de santé</h3><button class="button button--soft button--small" data-action="add-health">＋ Soin</button></div>
      ${health.slice(0, 8).map((event) => `<div class="history-row"><span>${esc(event.title)}<small>${esc(eventLabels[event.event_type] ?? "Soin")}${event.notes ? ` · ${esc(event.notes)}` : ""}</small></span><strong>${shortDate(event.event_date)}</strong></div>`).join("") || `<p class="empty-inline">Pas encore d’événement.</p>`}
    </section>
    <section class="detail-block"><h3>Photos</h3>
      <div class="two-fields photo-buttons">
        <label class="button button--primary button--small file-button">📷 Prendre une photo<input type="file" accept="image/*" capture="environment" data-photo-upload="${puppy.id}"></label>
        <label class="button button--soft button--small file-button">🖼 Mes photos<input type="file" accept="image/*" multiple data-photo-upload="${puppy.id}"></label>
      </div>
      <div class="detail-photo-grid">${photos || `<p class="empty-inline">Aucune photo pour le moment. La plus récente devient la photo de profil de ${esc(puppy.name)}.</p>`}</div>
    </section>
    <button class="button button--danger-soft button--wide detail-delete" data-action="delete-puppy">Supprimer ${esc(puppy.name)}</button>
  </section></div>`;
}

// Visionneuse : photo en grand, avec suppression
function renderLightbox() {
  const photo = state.photos.find((item) => item.id === state.lightbox);
  if (!photo?.blob) return "";
  const puppy = state.puppies.find((item) => item.id === photo.puppy_id);
  return `<div class="lightbox" data-action="close-lightbox"><figure>
    <img src="${photoUrl(photo)}" alt="${esc(photo.caption || `Photo de ${puppy?.name ?? ""}`)}">
    <figcaption>${esc(puppy?.name ?? "")} · ${shortDate(photo.taken_at, { day: "numeric", month: "long", year: "numeric" })}</figcaption>
    <div class="two-fields"><button class="button button--soft" data-action="close-lightbox">Fermer</button><button class="button button--danger" data-delete-photo="${photo.id}">Supprimer</button></div>
  </figure></div>`;
}

// Petite fenêtre « Ajouter un soin », ouverte au-dessus de la fiche détail.
// Le type choisit la liste de produits suggérés (voir catalog.js) ; le produit peut aussi être tapé librement.
function renderHealthForm() {
  const puppy = state.puppies.find((item) => item.id === state.detailId);
  if (!puppy) return;
  state.modal = "health";
  const species = currentLitter()?.species ?? "chien";
  const groups = [...new Set(HEALTH_TYPES.map((type) => type.group))];
  const typeOptions = groups.map((group) => `<optgroup label="${esc(group)}">${HEALTH_TYPES.filter((type) => type.group === group).map((type) => `<option value="${type.key}">${esc(type.label)}</option>`).join("")}</optgroup>`).join("");
  root.insertAdjacentHTML("beforeend", `<div class="modal-backdrop nested-modal"><form class="modal-card" data-form="health">
    <div class="modal-heading"><h2>Ajouter un soin</h2><button class="icon-button" data-action="close-health" aria-label="Fermer">×</button></div>
    <label>Type<select name="eventType">${typeOptions}</select></label>
    <label>Produit ou intitulé<input name="title" list="health-products" required maxlength="150" placeholder="Choisissez dans la liste ou tapez" autocomplete="off"></label>
    <datalist id="health-products">${healthProducts(HEALTH_TYPES[0].key, species).map((name) => `<option value="${esc(name)}"></option>`).join("")}</datalist>
    ${field("eventDate", "Date", { type: "date", value: todayString(), required: true })}
    <label>Notes (dose, lot, vétérinaire…)<input name="notes" maxlength="300" placeholder="Facultatif" autocomplete="off"></label>
    <label>Prochain rappel<input name="nextDate" type="date" min="${todayString()}"><small class="field-hint">Facultatif : ajoute automatiquement un rappel dans l’onglet Portée (ex. rappel de vaccin).</small></label>
    <button class="button button--primary button--wide">Enregistrer le soin</button></form></div>`);
}

// Affiche un message d'erreur à l'utilisateur
function toastError(error) {
  state.error = error instanceof Error ? error.message : "Une erreur est survenue.";
  if (state.account) void render();
  else renderAccess(state.error);
}

// CLICS : un seul écouteur pour tous les boutons. L'attribut data-* du bouton dit quoi faire
// (data-tab = changer d'onglet, data-modal = ouvrir une fenêtre, data-puppy = ouvrir une fiche…).
root.addEventListener("click", async (event) => {
  const target = event.target.closest("button, [data-modal], [data-puppy], [data-action]");
  if (!target) return;
  // Écran d'accès : choisir un compte dans la liste
  if (target.dataset.pickAccount) { state.accessAccountId = target.dataset.pickAccount; renderAccess(); return; }
  if (target.dataset.tab) { state.tab = target.dataset.tab; state.detailId = null; await render(); return; }
  if (target.dataset.section) { state.section = target.dataset.section; await render(); return; }
  if (target.dataset.modal) {
    // Ajouter un animal, un rappel ou une écriture financière suppose qu'une portée existe
    if (["puppy", "reminder", "finance"].includes(target.dataset.modal) && !currentLitter()) {
      toastError(new Error("Créez d’abord une portée."));
      return;
    }
    state.modal = target.dataset.modal; await render(); return;
  }
  if (target.dataset.openPhoto) { state.lightbox = target.dataset.openPhoto; await render(); return; }
  if (target.dataset.deletePhoto) {
    if (!confirm("Supprimer cette photo définitivement ?")) return;
    try { await deletePhoto(target.dataset.deletePhoto); state.lightbox = null; await render(); } catch (error) { toastError(error); }
    return;
  }
  if (target.dataset.puppy) {
    state.selectedPuppy = target.dataset.puppy;
    state.detailId = target.dataset.puppy;
    state.weights = await listWeights(state.detailId);
    state.health = await listHealthEvents(state.detailId);
    await render();
    return;
  }
  if (target.dataset.selectPuppy) { state.selectedPuppy = target.dataset.selectPuppy; await render(); return; }
  if (target.dataset.completeReminder) {
    try { await completeReminder(target.dataset.completeReminder); await render(); } catch (error) { toastError(error); }
    return;
  }
  const action = target.dataset.action;
  if (action === "home") { state.tab = "litter"; state.detailId = null; await render(); }
  else if (action === "logout") { await leaveApp(); }
  else if (action === "show-create") { state.accessMode = "create"; state.notice = ""; renderAccess(); }
  else if (action === "show-login") { state.accessMode = "login"; renderAccess(); }
  else if (action === "show-local") { state.accessMode = state.accounts.length ? "login" : "create"; renderAccess(); }
  else if (["show-cloud", "show-cloud-create", "show-cloud-reset"].includes(action)) {
    state.accessMode = { "show-cloud": "cloud", "show-cloud-create": "cloud-create", "show-cloud-reset": "cloud-reset" }[action];
    state.notice = "";
    renderAccess();
  }
  else if (action === "cloud-google") {
    // Google : redirection vers Google, puis retour sur l'application déjà connecté
    try { await signInWithGoogle(); } catch (error) { renderAccess(error.message); }
  }
  else if (action === "sync-now") { await doSync(true); await render(); }
  else if (action === "wipe-device") {
    if (!confirm("Effacer les données de cet appareil et vous déconnecter ? Vos données restent dans votre compte en ligne et se retéléchargeront à la prochaine connexion. Les modifications pas encore synchronisées seraient perdues.")) return;
    const dbName = state.account.dbName;
    try { await doSync(true); await leaveApp(); await deleteDatabase(dbName); } catch (error) { toastError(error); }
  }
  else if (action === "passkey-login") {
    // Face ID / empreinte : le téléphone signe un défi, accounts.js vérifie la signature
    try { await enterApp(await loginWithPasskey(state.accessAccountId)); } catch (error) { toastError(error); }
  } else if (action === "passkey-enable") {
    try { state.account = await registerPasskey(state.account.id); await render(); } catch (error) { toastError(error); }
  } else if (action === "passkey-disable") {
    if (!confirm("Désactiver la connexion par Face ID / empreinte pour ce compte ?")) return;
    try { state.account = await removePasskey(state.account.id); await render(); } catch (error) { toastError(error); }
  }
  else if (action === "clear-error") { state.error = ""; await render(); }
  else if (action === "close-modal") { state.modal = ""; await render(); }
  else if (action === "close-backdrop" && event.target === target) { state.modal = ""; await render(); }
  else if (action === "close-detail" && (target === event.target || target.matches("button"))) { state.detailId = null; await render(); }
  else if (action === "close-lightbox" && (target === event.target || target.matches("button"))) { state.lightbox = null; await render(); }
  else if (action === "delete-puppy") {
    const puppy = state.puppies.find((item) => item.id === state.detailId);
    if (!puppy || !confirm(`Supprimer ${puppy.name} ? Ses pesées, soins, photos et rappels seront effacés. Cette action est irréversible.`)) return;
    try { await deletePuppy(puppy.id); state.detailId = null; state.selectedPuppy = null; await render(); } catch (error) { toastError(error); }
  } else if (action === "delete-litter") {
    const litter = currentLitter();
    if (!litter) return;
    const count = state.puppies.length;
    const message = isDemoLitter(litter)
      ? `Supprimer la portée d’exemple « ${litter.name} » et ses ${count} animaux ?`
      : `Supprimer « ${litter.name} » et ses ${count} animaux ? Pesées, soins, photos, rappels et écritures financières de cette portée seront effacés. Cette action est irréversible.`;
    if (!confirm(message)) return;
    try { await deleteLitter(litter.id); state.litterId = null; state.detailId = null; state.selectedPuppy = null; await render(); } catch (error) { toastError(error); }
  }
  else if (action === "add-health") renderHealthForm();
  else if (action === "close-health") { root.querySelector(".nested-modal")?.remove(); state.modal = ""; }
  else if (action === "switch-weigh") { state.tab = "weigh"; state.detailId = null; await render(); }
  else if (action === "pdf-download" || action === "pdf-share") { await exportPdf(action === "pdf-share", target); }
  else if (action === "reload-app") { location.reload(); }
  else if (action === "backup-export") {
    try {
      const backup = await createBackup();
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url; link.download = `litterlog-sauvegarde-${todayString()}.json`; link.click();
      URL.revokeObjectURL(url);
    } catch (error) { toastError(error); }
  } else if (action === "install-app") {
    if (state.installPrompt) {
      await state.installPrompt.prompt();
      state.installPrompt = null;
      await render();
    } else {
      alert("Sur iPhone : ouvrez cette page dans Safari, touchez Partager, puis « Sur l’écran d’accueil ». Sur Android, ouvrez le menu du navigateur et choisissez « Installer l’application ».");
    }
  }
});

// CHANGEMENTS de liste déroulante / fichier : choix de portée, statut de placement, ajout de photo, restauration
root.addEventListener("change", async (event) => {
  const target = event.target;
  try {
    if (target.matches("[data-change-litter]")) {
      state.litterId = target.value;
      await render();
    } else if (target.matches("[data-share-puppy]")) {
      state.selectedPuppy = target.value;
      await render();
    } else if (target.matches("[data-placement-status]")) {
      const puppy = state.puppies.find((item) => item.id === target.dataset.placementStatus);
      const ownerSelect = root.querySelector(`[data-placement-client="${CSS.escape(puppy.id)}"]`);
      await setPuppyPlacement(puppy.id, target.value, ownerSelect.value || null);
      await render();
    } else if (target.matches("[data-placement-client]")) {
      const puppy = state.puppies.find((item) => item.id === target.dataset.placementClient);
      const statusSelect = root.querySelector(`[data-placement-status="${CSS.escape(puppy.id)}"]`);
      await setPuppyPlacement(puppy.id, statusSelect.value, target.value || null);
      await render();
    } else if (target.matches("[data-gallery-target]")) {
      state.selectedPuppy = target.value;
    } else if (target.matches('select[name="species"]')) {
      // Espèce changée : la liste de suggestions de races passe aux chiens ou aux chats
      const breed = target.closest("form")?.querySelector('input[name="breed"]');
      if (breed) breed.setAttribute("list", `breeds-${target.value}`);
    } else if (target.matches('select[name="eventType"]')) {
      // Type de soin changé : la liste de produits suggérés est remplacée
      const list = root.querySelector("#health-products");
      const species = currentLitter()?.species ?? "chien";
      if (list) list.innerHTML = healthProducts(target.value, species).map((name) => `<option value="${esc(name)}"></option>`).join("");
    } else if (target.matches('input[type="file"][name="photo"]')) {
      // Formulaire d'animal : on affiche le nom de la photo choisie
      const label = target.closest("label")?.querySelector(".file-label");
      if (label) label.textContent = target.files?.[0] ? `✓ ${target.files[0].name}` : "📷 Ajouter une photo (facultatif)";
    } else if (target.matches("[data-photo-upload]")) {
      // Une ou plusieurs photos (appareil photo ou galerie) pour un animal : réduites puis enregistrées
      const puppyId = target.dataset.photoUpload === "gallery"
        ? root.querySelector("[data-gallery-target]")?.value
        : target.dataset.photoUpload;
      const files = [...(target.files ?? [])];
      if (!puppyId || !files.length) return;
      if (files.some((file) => !file.type.startsWith("image/"))) throw new Error("Choisissez uniquement des fichiers image.");
      for (const file of files) {
        await addPhoto({ puppyId, blob: await compressPhoto(file), caption: "" });
      }
      state.selectedPuppy = puppyId;
      await render();
    } else if (target.matches("[data-backup-import]")) {
      const file = target.files?.[0];
      if (!file) return;
      const contents = JSON.parse(await file.text());
      if (!confirm("La restauration va remplacer les données présentes sur cet appareil. Continuer ?")) return;
      await restoreBackup(contents);
      await refreshData();
      await render();
      alert("Sauvegarde restaurée.");
    }
  } catch (error) { toastError(error); }
});

// FORMULAIRES : chaque <form data-form="..."> est traité ici selon son type (connexion, pesée, rappel, finance…)
root.addEventListener("submit", async (event) => {
  const form = event.target.closest("form[data-form]");
  if (!form) return;
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form).entries());
  const kind = form.dataset.form;
  state.busy = true;
  const button = form.querySelector('button[type="submit"], button:not([type])');
  if (button) button.disabled = true;
  try {
    if (kind === "cloud-login" || kind === "cloud-create") {
      // Compte en ligne : e-mail + mot de passe. À la création, Supabase peut exiger de confirmer l'e-mail.
      const result = kind === "cloud-login"
        ? await signInWithPassword(data.email, data.password)
        : await signUp(data.name, data.email, data.password);
      if (result.session && result.user) {
        await enterCloud(result.user);
      } else {
        state.accessMode = "cloud";
        state.notice = "Compte créé. Un e-mail de confirmation vient de vous être envoyé : cliquez sur le lien qu’il contient, puis connectez-vous.";
        renderAccess();
      }
      return;
    } else if (kind === "cloud-reset") {
      await sendPasswordReset(data.email);
      state.notice = "Si cette adresse correspond à un compte, un e-mail vient d’être envoyé avec le lien de réinitialisation.";
      renderAccess();
      return;
    } else if (kind === "cloud-newpass") {
      await setNewPassword(data.password);
      state.accessMode = "cloud";
      await enterCloud(await currentUser());
      return;
    } else if (kind === "access-login" || kind === "access-create") {
      // Compte local : connexion par mot de passe ou création, on ouvre la session puis on s'arrête là
      const account = kind === "access-login"
        ? await checkPassword(data.accountId, data.password)
        : await createAccount(data.name, data.email, data.password);
      await enterApp(account);
      return;
    } else if (kind === "delete-account") {
      // Suppression : mot de passe vérifié, base du compte effacée, puis retrait du registre
      const account = await checkPassword(state.account.id, data.password);
      await closeDatabase();
      try {
        await deleteDatabase(account.dbName);
      } catch (error) {
        useDatabase(account.dbName);
        throw error;
      }
      await removeAccountRecord(account.id);
      await leaveApp();
      return;
    } else if (kind === "litter") {
      const litter = await createLitter({
        name: data.name, species: data.species, breed: data.breed,
        birthDate: data.birthDate, motherName: data.motherName, fatherName: data.fatherName,
      });
      state.litterId = litter.id; state.modal = "";
    } else if (kind === "puppy") {
      const puppy = await createPuppy({
        litterId: requireLitter().id, name: data.name, collarColor: data.collarColor,
        sex: data.sex, birthWeightG: Number(data.birthWeightG),
      });
      // Photo facultative choisie dans le formulaire
      if (data.photo instanceof File && data.photo.size > 0) {
        if (!data.photo.type.startsWith("image/")) throw new Error("Choisissez un fichier image pour la photo.");
        await addPhoto({ puppyId: puppy.id, blob: await compressPhoto(data.photo), caption: "" });
      }
      state.selectedPuppy = puppy.id; state.modal = "";
    } else if (kind === "weigh") {
      const currentIndex = state.puppies.findIndex((puppy) => puppy.id === state.selectedPuppy);
      const selected = state.puppies[currentIndex] ?? state.puppies[0];
      await quickWeigh(selected.id, Number(data.weight));
      const next = state.puppies[(currentIndex + 1) % state.puppies.length] ?? selected;
      state.selectedPuppy = next.id;
    } else if (kind === "reminder") {
      // Sans précision tapée, le titre est le type choisi (ex. « Rendez-vous vétérinaire »)
      const typeLabel = REMINDER_LABELS[data.reminderType] ?? "Rappel";
      const puppyName = state.puppies.find((item) => item.id === data.puppyId)?.name;
      const title = data.title.trim() || (puppyName ? `${typeLabel} · ${puppyName}` : typeLabel);
      await addReminder({
        litterId: requireLitter().id, title, reminderDate: data.reminderDate,
        type: data.reminderType, time: data.reminderTime, puppyId: data.puppyId || null,
      });
      state.modal = "";
    } else if (kind === "client") {
      await addClient({ name: data.name, email: data.email, phone: data.phone });
      state.modal = "";
    } else if (kind === "breeder") {
      await addBreeder({
        name: data.name, species: data.species, sex: data.sex, breed: data.breed,
        registrationNumber: data.registrationNumber,
      });
      state.modal = "";
    } else if (kind === "mating") {
      await addMating({ femaleId: data.femaleId, maleId: data.maleId, matingDate: data.matingDate });
      state.modal = "";
    } else if (kind === "finance") {
      const amountCents = Math.round(Number(data.amount.replace(",", ".")) * 100);
      if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw new Error("Montant invalide.");
      await addFinance({
        litterId: requireLitter().id, entryType: data.entryType, category: data.category,
        amountCents, entryDate: data.entryDate,
      });
      state.modal = "";
    } else if (kind === "health") {
      await addHealthEvent({
        puppyId: state.detailId, eventType: data.eventType, title: data.title,
        eventDate: data.eventDate, notes: data.notes,
      });
      // « Prochain rappel » renseigné : on crée aussi le rappel correspondant (visible dans l'onglet Portée)
      if (data.nextDate) {
        await addReminder({
          litterId: requireLitter().id, puppyId: state.detailId,
          title: `${HEALTH_LABELS[data.eventType] ?? "Soin"} : ${data.title}`,
          reminderDate: data.nextDate, type: REMINDER_FOR_HEALTH[data.eventType] ?? "autre",
        });
      }
      state.health = await listHealthEvents(state.detailId);
      root.querySelector(".nested-modal")?.remove();
      state.modal = "";
    }
    await render();
  } catch (error) {
    state.busy = false;
    if (kind.startsWith("cloud-") || kind === "access-login" || kind === "access-create") renderAccess(error.message);
    else toastError(error);
  } finally {
    state.busy = false;
  }
});

// Réduit la photo à 1440 px max et la compresse en JPEG avant stockage (économise la mémoire du téléphone)
async function compressPhoto(file) {
  const image = await createImageBitmap(file);
  const ratio = Math.min(1, 1440 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * ratio));
  canvas.height = Math.max(1, Math.round(image.height * ratio));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error("La photo n’a pas pu être compressée.")),
    "image/jpeg",
    0.82,
  ));
}

// Active le service worker (public/sw.js) : c'est lui qui permet d'ouvrir l'app sans connexion internet.
// Quand une nouvelle version prend le relais, on prévient l'utilisateur (ou on recharge si personne n'est connecté).
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) return; // première installation : rien à actualiser
    if (state.account) { state.updateReady = true; void render(); } else location.reload();
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js")
      .then((registration) => registration.update())
      .catch((error) => console.error("Service worker indisponible", error));
  });
}

// Chrome/Android propose l'installation : on garde l'événement pour l'afficher au clic sur le bouton ↓
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  state.installPrompt = event;
});
// Point de départ de l'application, une fois la page chargée
window.addEventListener("load", () => {
  void openAccess();
});
