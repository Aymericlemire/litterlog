/*
 * db.js — toutes les données de LitterLog.
 *
 * Les données sont enregistrées dans IndexedDB : une base intégrée au navigateur du téléphone.
 *  - Elle reste sur l'appareil : rien n'est envoyé sur internet, tout marche hors ligne.
 *  - Elle est organisée en "stores" (comme des tables) : portées, animaux, pesées, soins, photos,
 *    clients, reproducteurs, saillies, finances, rappels et le compte local.
 *  - Si l'éleveur efface les données du navigateur, tout est perdu : d'où la sauvegarde JSON (createBackup).
 *
 * Ce fichier ne dessine rien : app.js l'appelle pour lire/écrire.
 */
// Nom et version de la base (augmenter la version si on ajoute un store)
const DB_NAME = "litterlog-offline";
const DB_VERSION = 1;
// "Tables" de la base
const STORE_NAMES = [
  "account", "litters", "puppies", "weights", "healthEvents", "photos",
  "clients", "breeders", "matings", "finances", "reminders",
];
// Tout sauf le compte : ce qui est inclus dans les sauvegardes
const DATA_STORES = STORE_NAMES.filter((name) => name !== "account");

let databasePromise;

// Ouvre la base (et la crée au premier lancement) ; la connexion est réutilisée ensuite
function openDatabase() {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      for (const name of STORE_NAMES) {
        if (!database.objectStoreNames.contains(name)) {
          database.createObjectStore(name, { keyPath: "id" });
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

async function write(storeName, action) {
  const database = await openDatabase();
  const transaction = database.transaction(storeName, "readwrite");
  const completed = new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error ?? new Error("Échec de l’enregistrement local."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Enregistrement local annulé."));
  });
  const request = action(transaction.objectStore(storeName));
  const result = await requestResult(request);
  await completed;
  return result;
}

// Outils génériques : get = un élément, all = tous, put = créer/modifier, add = créer
const get = (store, id) => read(store, (table) => table.get(id));
const all = (store) => read(store, (table) => table.getAll());
const put = (store, value) => write(store, (table) => table.put(value));
const add = (store, value) => write(store, (table) => table.add(value));

// Identifiant unique et aléatoire pour chaque enregistrement
function newId() {
  return crypto.randomUUID();
}

function toLocalDate(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

// Au premier lancement (base vide) : crée une portée de démonstration de 6 chiots avec leurs pesées
export async function initializeData() {
  await openDatabase();
  const litters = await all("litters");
  if (litters.length) return;

  const today = new Date();
  const birth = new Date(today);
  birth.setDate(birth.getDate() - 14);
  const litterId = newId();
  await add("litters", {
    id: litterId,
    name: "Portée Automne 2026",
    species: "chien",
    breed: "Golden Retriever",
    birth_date: toLocalDate(birth),
    mother_name: "Nala",
    father_name: "Oscar",
    created_at: new Date().toISOString(),
  });

  const profiles = [
    ["Atlas", "blue", "M", 410, 840, 45],
    ["Bella", "pink", "F", 390, 795, 38],
    ["Charlie", "green", "M", 380, 680, 2],
    ["Daisy", "yellow", "F", 400, 810, 42],
    ["Elliot", "orange", "M", 395, 770, 34],
    ["Fleur", "purple", "F", 385, 735, 31],
  ];

  for (const [index, [name, collar_color, sex, birth_weight_g, current, gain]] of profiles.entries()) {
    const puppyId = newId();
    await add("puppies", {
      id: puppyId, litter_id: litterId, name, collar_color, sex, birth_weight_g,
      markings: "", status: "disponible", owner_client_id: null, rank: index,
      latest_weight_g: current, previous_weight_g: current - gain,
    });
    for (const daysAgo of [14, 10, 7, 3, 1, 0]) {
      const recordDate = new Date(today);
      recordDate.setDate(recordDate.getDate() - daysAgo);
      const progress = (14 - daysAgo) / 14;
      let weight_g = Math.round(birth_weight_g + (current - birth_weight_g) * progress);
      if (daysAgo === 1) weight_g = current - gain;
      await add("weights", {
        id: newId(), puppy_id: puppyId, weight_g, recorded_at: recordDate.toISOString(), note: "",
      });
    }
  }
}

// --- Compte local --------------------------------------------------------------------------
// Le mot de passe n'est jamais stocké en clair : on garde seulement son "hash" (PBKDF2 + sel aléatoire).
// Le compte existe uniquement sur ce téléphone (pas de serveur, pas de récupération de mot de passe).
export async function hasLocalAccount() {
  return Boolean(await get("account", "local"));
}

async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 310_000, hash: "SHA-256" },
    key,
    256,
  );
  return Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(value) {
  return new Uint8Array(value.match(/.{1,2}/g)?.map((part) => Number.parseInt(part, 16)) ?? []);
}

export async function createLocalAccount(name, email, password) {
  if (await hasLocalAccount()) throw new Error("Un compte local existe déjà sur cet appareil.");
  if (!name.trim() || !email.includes("@") || password.length < 8) {
    throw new Error("Vérifiez votre nom, votre e-mail et le mot de passe (8 caractères minimum).");
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const profile = {
    id: "local",
    name: name.trim(),
    email: email.trim().toLowerCase(),
    salt: Array.from(salt, (byte) => byte.toString(16).padStart(2, "0")).join(""),
    password_hash: await passwordHash(password, salt),
  };
  await put("account", profile);
  return { name: profile.name, email: profile.email };
}

export async function loginLocalAccount(email, password) {
  const profile = await get("account", "local");
  if (!profile) throw new Error("Aucun compte local n’a été créé sur cet appareil.");
  const digest = await passwordHash(password, fromHex(profile.salt));
  if (email.trim().toLowerCase() !== profile.email || digest !== profile.password_hash) {
    throw new Error("Adresse e-mail ou mot de passe incorrect.");
  }
  return { name: profile.name, email: profile.email };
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
  await add("weights", {
    id: newId(), puppy_id: puppy.id, weight_g: puppy.birth_weight_g,
    recorded_at: new Date().toISOString(), note: "Poids de naissance",
  });
  return puppy;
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
  .sort((a, b) => a.reminder_date.localeCompare(b.reminder_date));

export async function addReminder(input) {
  const reminder = {
    id: newId(), litter_id: input.litterId, puppy_id: input.puppyId || null,
    title: input.title.trim(), reminder_date: input.reminderDate,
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
  contents.photos = await Promise.all(contents.photos.map(async (photo) => ({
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
  const transaction = database.transaction(DATA_STORES, "readwrite");
  for (const storeName of DATA_STORES) {
    const store = transaction.objectStore(storeName);
    store.clear();
    for (const record of backup.contents[storeName]) {
      const restored = storeName === "photos"
        ? { ...record, blob: dataUrlToBlob(record.photo_data), photo_data: undefined }
        : record;
      store.put(restored);
    }
  }
  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error ?? new Error("La restauration a échoué."));
    transaction.onabort = () => reject(transaction.error ?? new Error("La restauration a été annulée."));
  });
}
