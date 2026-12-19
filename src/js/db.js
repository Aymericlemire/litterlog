/*
 * db.js — les données d'UN compte de LitterLog.
 *
 * Les données sont enregistrées dans IndexedDB : une base intégrée au navigateur du téléphone.
 *  - Elle reste sur l'appareil : rien n'est envoyé sur internet, tout marche hors ligne.
 *  - Chaque compte possède SA PROPRE base (nom différent) : deux éleveurs sur le même téléphone
 *    ne voient jamais les données l'un de l'autre. Les comptes eux-mêmes sont gérés dans accounts.js.
 *  - Elle est organisée en "stores" (comme des tables) : portées, animaux, pesées, soins, photos,
 *    clients, reproducteurs, saillies, finances et rappels.
 *  - Si l'éleveur efface les données du navigateur, tout est perdu : d'où la sauvegarde JSON (createBackup).
 *
 * Ce fichier ne dessine rien : app.js l'appelle pour lire/écrire.
 * Avant toute lecture/écriture, il faut appeler useDatabase(nom) (fait à la connexion).
 *
 * Synchronisation (comptes en ligne) : chaque modification est aussi inscrite dans une "boîte d'envoi"
 * (store "outbox"). sync.js l'envoie au serveur quand internet est disponible puis la vide. Un compte
 * local ne synchronise rien : sa boîte d'envoi se remplit simplement, sans effet.
 */
const DB_VERSION = 2;
// "Tables" de la base : toutes sont incluses dans les sauvegardes et la synchronisation
const DATA_STORES = [
  "litters", "puppies", "weights", "healthEvents", "photos",
  "clients", "breeders", "matings", "finances", "reminders",
];
// Stores techniques (clé "key") : boîte d'envoi et petites informations de synchronisation
const SYSTEM_STORES = ["outbox", "meta"];

// Nom de la base du compte connecté et connexion ouverte (réutilisée entre les appels)
let currentDbName = null;
let databasePromise = null;
// Fonction appelée après chaque modification locale (sert à déclencher la synchronisation)
let changeListener = null;
export function setChangeListener(listener) { changeListener = listener; }

// Choisit la base du compte qui vient de se connecter
export function useDatabase(name) {
  void closeDatabase();
  currentDbName = name;
}

// Ferme la base (déconnexion). Indispensable avant de pouvoir supprimer un compte.
export async function closeDatabase() {
  const pending = databasePromise;
  databasePromise = null;
  currentDbName = null;
  if (pending) {
    try { (await pending).close(); } catch { /* base déjà fermée ou jamais ouverte */ }
  }
}

// Supprime définitivement la base d'un compte (suppression de compte)
export function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(new Error("Les données du compte n’ont pas pu être supprimées."));
    request.onblocked = () => reject(new Error("Fermez les autres onglets de LitterLog puis réessayez."));
  });
}

// Ouvre la base du compte (et la crée au premier lancement) ; la connexion est réutilisée ensuite
function openDatabase() {
  if (!currentDbName) return Promise.reject(new Error("Aucun compte n’est connecté."));
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(currentDbName, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      for (const name of DATA_STORES) {
        if (!database.objectStoreNames.contains(name)) {
          database.createObjectStore(name, { keyPath: "id" });
        }
      }
      for (const name of SYSTEM_STORES) {
        if (!database.objectStoreNames.contains(name)) {
          database.createObjectStore(name, { keyPath: "key" });
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("La base locale ne peut pas être ouverte."));
  });
  return databasePromise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Échec de la base locale."));
  });
}

async function read(storeName, action) {
  const database = await openDatabase();
  const transaction = database.transaction(storeName, "readonly");
  return requestResult(action(transaction.objectStore(storeName)));
}

// Note dans la boîte d'envoi qu'un enregistrement a été créé/modifié ("upsert") ou supprimé ("delete")
function outboxEntry(store, id, op) {
  return { key: `${store}:${id}`, store, id, op, at: `${Date.now()}-${Math.random()}` };
}

// Écrit un enregistrement ET l'inscrit dans la boîte d'envoi, dans la même transaction (tout ou rien)
async function write(storeName, action, recordId, op = "upsert") {
  const database = await openDatabase();
  const transaction = database.transaction([storeName, "outbox"], "readwrite");
  const completed = new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error ?? new Error("Échec de l’enregistrement local."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Enregistrement local annulé."));
  });
  const request = action(transaction.objectStore(storeName));
  transaction.objectStore("outbox").put(outboxEntry(storeName, recordId, op));
  const result = await requestResult(request);
  await completed;
  changeListener?.();
  return result;
}

// Outils génériques : get = un élément, all = tous, put = créer/modifier, add = créer
const get = (store, id) => read(store, (table) => table.get(id));
const all = (store) => read(store, (table) => table.getAll());
const put = (store, value) => write(store, (table) => table.put(value), value.id);
const add = (store, value) => write(store, (table) => table.add(value), value.id);

// Identifiant unique et aléatoire pour chaque enregistrement
function newId() {
  return crypto.randomUUID();
}

// --- Portées et animaux --------------------------------------------------------------------
// Les animaux sont triés par "rank" (ordre de création) pour que la liste ne change pas d'ordre.
export const listLitters = async () => (await all("litters"))
  .sort((a, b) => b.birth_date.localeCompare(a.birth_date) || b.created_at.localeCompare(a.created_at));
export const listPuppies = async (litterId) => (await all("puppies"))
  .filter((puppy) => puppy.litter_id === litterId)
  .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));

export async function createLitter(input) {
  const litter = {
    id: newId(), ...input, birth_date: input.birthDate,
    mother_name: input.motherName || "", father_name: input.fatherName || "",
    created_at: new Date().toISOString(),
  };
  delete litter.birthDate;
  delete litter.motherName;
  delete litter.fatherName;
  await add("litters", litter);
  return litter;
}

export async function createPuppy(input) {
  const puppy = {
    id: newId(), litter_id: input.litterId, name: input.name.trim(),
    collar_color: input.collarColor, sex: input.sex,
    birth_weight_g: Number(input.birthWeightG), markings: input.markings || "",
    status: "disponible", owner_client_id: null, rank: Date.now(),
  };
  await add("puppies", puppy);
  // Le poids de naissance est daté du jour de naissance de la portée (et non d'aujourd'hui),
  // pour que la courbe de croissance démarre au bon endroit même si l'animal est saisi plus tard.
  const litter = await get("litters", input.litterId);
  const born = litter?.birth_date ? new Date(`${litter.birth_date}T12:00:00`) : new Date();
  const recordedAt = born > new Date() ? new Date() : born;
  await add("weights", {
    id: newId(), puppy_id: puppy.id, weight_g: puppy.birth_weight_g,
    recorded_at: recordedAt.toISOString(), note: "Poids de naissance",
  });
  return puppy;
}

// --- Suppressions (en cascade) -------------------------------------------------------------
// Supprime d'un coup, dans une seule transaction, les enregistrements qui satisfont les conditions
// données par store : { nomDuStore: (enregistrement) => booléen }. Tout réussit ou rien ne change.
async function deleteMatching(conditions) {
  const database = await openDatabase();
  const names = Object.keys(conditions);
  const transaction = database.transaction([...names, "outbox"], "readwrite");
  const completed = new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error ?? new Error("Suppression impossible."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Suppression annulée."));
  });
  const outbox = transaction.objectStore("outbox");
  for (const name of names) {
    const store = transaction.objectStore(name);
    store.openCursor().onsuccess = (event) => {
      const cursor = event.target.result;
      if (!cursor) return;
      if (conditions[name](cursor.value)) {
        outbox.put(outboxEntry(name, cursor.value.id, "delete")); // la suppression sera répercutée en ligne
        cursor.delete();
      }
      cursor.continue();
    };
  }
  await completed;
  changeListener?.();
}

// Supprime un animal avec ses pesées, soins, photos et rappels
export async function deletePuppy(puppyId) {
  const isHis = (record) => record.puppy_id === puppyId;
  await deleteMatching({
    puppies: (record) => record.id === puppyId,
    weights: isHis, healthEvents: isHis, photos: isHis, reminders: isHis,
  });
}

// Supprime une portée avec tous ses animaux et leurs données, ses rappels et ses écritures financières
export async function deleteLitter(litterId) {
  const puppyIds = new Set((await listPuppies(litterId)).map((puppy) => puppy.id));
  const ofPuppy = (record) => puppyIds.has(record.puppy_id);
  await deleteMatching({
    litters: (record) => record.id === litterId,
    puppies: (record) => record.litter_id === litterId,
    weights: ofPuppy, healthEvents: ofPuppy, photos: ofPuppy,
    reminders: (record) => record.litter_id === litterId || ofPuppy(record),
    finances: (record) => record.litter_id === litterId,
  });
}

export async function deletePhoto(photoId) {
  await deleteMatching({ photos: (record) => record.id === photoId });
}

// --- Pesées --------------------------------------------------------------------------------
export async function listWeights(puppyId) {
  return (await all("weights"))
    .filter((weight) => weight.puppy_id === puppyId)
    .sort((a, b) => b.recorded_at.localeCompare(a.recorded_at));
}

// Enregistre une pesée et calcule le gain/perte (en g et en %) par rapport à la pesée précédente
export async function quickWeigh(puppyId, weightG) {
  const puppy = await get("puppies", puppyId);
  if (!puppy) throw new Error("Animal introuvable.");
  if (!Number.isInteger(weightG) || weightG <= 0) throw new Error("Entrez un poids en grammes supérieur à zéro.");
  const previous = (await listWeights(puppyId))[0] ?? null;
  const record = {
    id: newId(), puppy_id: puppyId, weight_g: weightG,
    recorded_at: new Date().toISOString(), note: "",
  };
  await add("weights", record);
  await put("puppies", {
    ...puppy,
    previous_weight_g: previous?.weight_g ?? null,
    latest_weight_g: weightG,
    last_recorded_at: record.recorded_at,
  });
  return {
    weight: record,
    previous_weight_g: previous?.weight_g ?? null,
    change_g: previous ? weightG - previous.weight_g : null,
    change_percent: previous ? ((weightG - previous.weight_g) / previous.weight_g) * 100 : null,
  };
}

// --- Santé, photos et rappels --------------------------------------------------------------
export const listHealthEvents = async (puppyId) => (await all("healthEvents"))
  .filter((event) => event.puppy_id === puppyId)
  .sort((a, b) => b.event_date.localeCompare(a.event_date));

export async function addHealthEvent(input) {
  const event = {
    id: newId(), puppy_id: input.puppyId, event_type: input.eventType,
    title: input.title.trim(), event_date: input.eventDate, notes: input.notes?.trim() || "",
  };
  await add("healthEvents", event);
  return event;
}

export async function listPhotos() {
  return all("photos");
}

export async function addPhoto(input) {
  const photo = {
    id: newId(), puppy_id: input.puppyId, blob: input.blob,
    caption: input.caption || "", taken_at: new Date().toISOString(),
  };
  await add("photos", photo);
  return photo;
}

export const listReminders = async (litterId) => (await all("reminders"))
  .filter((reminder) => !reminder.completed && reminder.litter_id === litterId)
  .sort((a, b) => `${a.reminder_date} ${a.reminder_time || "00:00"}`.localeCompare(`${b.reminder_date} ${b.reminder_time || "00:00"}`));

export async function addReminder(input) {
  const reminder = {
    id: newId(), litter_id: input.litterId, puppy_id: input.puppyId || null,
    title: input.title.trim(), reminder_date: input.reminderDate,
    reminder_type: input.type || "autre", reminder_time: input.time || "",
    notes: input.notes || "", completed: false,
  };
  await add("reminders", reminder);
  return reminder;
}

export async function completeReminder(id) {
  const reminder = await get("reminders", id);
  if (!reminder) throw new Error("Ce rappel n’existe plus.");
  await put("reminders", { ...reminder, completed: true });
}

// --- Gestion : clients, reproducteurs, saillies, finances ---------------------------------
export const listClients = () => all("clients");

export async function addClient(input) {
  const client = {
    id: newId(), name: input.name.trim(), email: input.email?.trim() || "",
    phone: input.phone?.trim() || "", address: input.address?.trim() || "",
    notes: input.notes?.trim() || "",
  };
  await add("clients", client);
  return client;
}

export async function setPuppyPlacement(puppyId, status, clientId) {
  const puppy = await get("puppies", puppyId);
  if (!puppy) throw new Error("Animal introuvable.");
  const client = clientId ? await get("clients", clientId) : null;
  if (clientId && !client) throw new Error("Contact introuvable.");
  await put("puppies", {
    ...puppy, status, owner_client_id: client?.id ?? null,
    owner_name: client?.name ?? "", owner_email: client?.email ?? "",
  });
}

export const listBreeders = () => all("breeders");

export async function addBreeder(input) {
  const breeder = {
    id: newId(), name: input.name.trim(), species: input.species,
    sex: input.sex, breed: input.breed.trim(),
    birth_date: input.birthDate || "", registration_number: input.registrationNumber || "",
    notes: input.notes || "",
  };
  await add("breeders", breeder);
  return breeder;
}

export const listMatings = () => all("matings");

export async function addMating(input) {
  const [female, male] = await Promise.all([get("breeders", input.femaleId), get("breeders", input.maleId)]);
  if (!female || !male || female.sex !== "F" || male.sex !== "M" || female.species !== male.species) {
    throw new Error("Choisissez une femelle et un mâle de la même espèce.");
  }
  const mating = {
    id: newId(), female_id: female.id, male_id: male.id,
    mating_date: input.matingDate, notes: input.notes || "",
  };
  await add("matings", mating);
  return mating;
}

export const listFinances = async (litterId) => (await all("finances"))
  .filter((entry) => entry.litter_id === litterId)
  .sort((a, b) => b.entry_date.localeCompare(a.entry_date));

export async function addFinance(input) {
  const entry = {
    id: newId(), litter_id: input.litterId, entry_type: input.entryType,
    category: input.category.trim(), amount_cents: input.amountCents,
    entry_date: input.entryDate, notes: input.notes || "",
  };
  await add("finances", entry);
  return entry;
}

// --- Sauvegarde / restauration -------------------------------------------------------------
// Les photos sont converties en texte (base64) pour tenir dans un seul fichier JSON.
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Une photo n’a pas pu être ajoutée à la sauvegarde."));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(value) {
  const [header, content] = value.split(",");
  const mime = header.match(/:(.*?);/)?.[1] ?? "image/jpeg";
  const binary = atob(content);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mime });
}

export async function createBackup() {
  const contents = {};
  for (const store of DATA_STORES) {
    contents[store] = await all(store);
  }
  // Les photos pas encore téléchargées sur cet appareil (blob absent) ne peuvent pas être sauvegardées
  contents.photos = await Promise.all(contents.photos.filter((photo) => photo.blob).map(async (photo) => ({
    ...photo, photo_data: await blobToDataUrl(photo.blob), blob: undefined,
  })));
  return {
    format: "litterlog-backup",
    version: 1,
    created_at: new Date().toISOString(),
    contents,
  };
}

// Remplace toutes les données par celles d'un fichier de sauvegarde (le compte est conservé)
export async function restoreBackup(backup) {
  if (backup?.format !== "litterlog-backup" || backup.version !== 1 || !backup.contents) {
    throw new Error("Ce fichier n’est pas une sauvegarde LitterLog reconnue.");
  }
  for (const store of DATA_STORES) {
    if (!Array.isArray(backup.contents[store])) throw new Error(`La sauvegarde est incomplète (${store}).`);
  }
  const database = await openDatabase();
  const transaction = database.transaction([...DATA_STORES, "outbox"], "readwrite");
  const outbox = transaction.objectStore("outbox");
  for (const storeName of DATA_STORES) {
    const store = transaction.objectStore(storeName);
    // Ce qui existait avant et n'est pas dans la sauvegarde doit aussi disparaître en ligne
    const kept = new Set(backup.contents[storeName].map((record) => record.id));
    store.getAllKeys().onsuccess = (event) => {
      for (const key of event.target.result) if (!kept.has(key)) outbox.put(outboxEntry(storeName, key, "delete"));
    };
    store.clear();
    for (const record of backup.contents[storeName]) {
      const restored = storeName === "photos"
        ? { ...record, blob: dataUrlToBlob(record.photo_data), photo_data: undefined }
        : record;
      store.put(restored);
      outbox.put(outboxEntry(storeName, record.id, "upsert"));
    }
  }
  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error ?? new Error("La restauration a échoué."));
    transaction.onabort = () => reject(transaction.error ?? new Error("La restauration a été annulée."));
  });
  changeListener?.();
}

// --- Pour la synchronisation (utilisé par sync.js) -----------------------------------------
export const syncStores = DATA_STORES;
export const readRecord = (store, id) => get(store, id);
export const readAllRecords = (store) => all(store);
export const listOutbox = () => read("outbox", (table) => table.getAll());

// Écriture / suppression SANS passer par la boîte d'envoi : ce sont des données reçues du serveur
export async function putRaw(store, record) {
  const database = await openDatabase();
  const transaction = database.transaction(store, "readwrite");
  transaction.objectStore(store).put(record);
  await new Promise((resolve, reject) => { transaction.oncomplete = resolve; transaction.onerror = transaction.onabort = () => reject(transaction.error); });
}

export async function deleteRaw(store, id) {
  const database = await openDatabase();
  const transaction = database.transaction(store, "readwrite");
  transaction.objectStore(store).delete(id);
  await new Promise((resolve, reject) => { transaction.oncomplete = resolve; transaction.onerror = transaction.onabort = () => reject(transaction.error); });
}

// Y a-t-il une modification locale pas encore envoyée pour cet enregistrement ?
export async function hasPending(store, id) {
  return Boolean(await read("outbox", (table) => table.get(`${store}:${id}`)));
}

// Retire de la boîte d'envoi les entrées envoyées, sauf si elles ont été modifiées entre-temps
export async function removeOutbox(entries) {
  const database = await openDatabase();
  const transaction = database.transaction("outbox", "readwrite");
  const table = transaction.objectStore("outbox");
  for (const entry of entries) {
    table.get(entry.key).onsuccess = (event) => {
      if (event.target.result?.at === entry.at) table.delete(entry.key);
    };
  }
  await new Promise((resolve, reject) => { transaction.oncomplete = resolve; transaction.onerror = transaction.onabort = () => reject(transaction.error); });
}

export const getMeta = async (key) => (await read("meta", (table) => table.get(key)))?.value;
export async function setMeta(key, value) {
  const database = await openDatabase();
  const transaction = database.transaction("meta", "readwrite");
  transaction.objectStore("meta").put({ key, value });
  await new Promise((resolve, reject) => { transaction.oncomplete = resolve; transaction.onerror = transaction.onabort = () => reject(transaction.error); });
}
