/*
 * accounts.js — les comptes de LitterLog (sur ce téléphone uniquement).
 *
 * Principe :
 *  - Un "registre" (petite base IndexedDB séparée) liste les comptes du téléphone : nom, e-mail,
 *    empreinte du mot de passe et, si activée, la clé d'accès (Face ID / empreinte).
 *  - Chaque compte a sa propre base de données (champ db_name) gérée par db.js : plusieurs éleveurs
 *    peuvent donc partager un téléphone sans voir les données les uns des autres.
 *  - Rien n'est envoyé sur internet. Conséquence : pas de "mot de passe oublié" possible.
 *
 * Attention : c'est un verrou d'accès à l'application, pas un chiffrement des données. Quelqu'un qui
 * aurait un accès technique complet au téléphone pourrait lire les données du navigateur.
 *
 * Mots de passe : jamais stockés en clair, seulement un "hash" PBKDF2 avec un sel aléatoire.
 * Clé d'accès (WebAuthn) : le téléphone garde la clé privée (protégée par l'empreinte/Face ID/code) ;
 * ici on ne stocke que la clé publique et on vérifie la signature à chaque connexion.
 */
const REGISTRY_NAME = "litterlog-accounts";
// Base unique des premières versions de l'app (avant les comptes multiples)
const LEGACY_DB_NAME = "litterlog-offline";
const PBKDF2_ITERATIONS = 310_000;
// Algorithmes de signature acceptés pour les clés d'accès : ES256 (-7) et RS256 (-257)
const ES256 = -7;
const RS256 = -257;

// ---------- Petits outils de conversion ----------
const toHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (value) => new Uint8Array(value.match(/.{1,2}/g)?.map((part) => Number.parseInt(part, 16)) ?? []);

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

const randomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));

// ---------- Registre des comptes (IndexedDB) ----------
let registryPromise;

function openRegistry() {
  if (registryPromise) return registryPromise;
  registryPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(REGISTRY_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("accounts")) {
        request.result.createObjectStore("accounts", { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("Le registre des comptes ne peut pas être ouvert."));
  });
  return registryPromise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Échec de la base locale."));
  });
}

async function readRegistry(action) {
  const database = await openRegistry();
  return requestResult(action(database.transaction("accounts", "readonly").objectStore("accounts")));
}

async function writeRegistry(action) {
  const database = await openRegistry();
  const transaction = database.transaction("accounts", "readwrite");
  const completed = new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error ?? new Error("Échec de l’enregistrement du compte."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Enregistrement du compte annulé."));
  });
  const result = await requestResult(action(transaction.objectStore("accounts")));
  await completed;
  return result;
}

const getRecord = (id) => readRegistry((store) => store.get(id));
const allRecords = () => readRegistry((store) => store.getAll());
const saveRecord = (record) => writeRegistry((store) => store.put(record));

async function requireRecord(accountId) {
  const record = await getRecord(accountId);
  if (!record) throw new Error("Ce compte n’existe plus sur cet appareil.");
  return record;
}

// Version "publique" d'un compte : sans hash ni clé, utilisable par l'interface
function summarize(record) {
  return {
    id: record.id,
    name: record.name,
    email: record.email,
    dbName: record.db_name,
    hasPasskey: Boolean(record.passkey),
    hasGoogle: Boolean(record.google),
    googleEmail: record.google?.email ?? "",
  };
}

export async function listAccounts() {
  const records = await allRecords();
  return records
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map(summarize);
}

// ---------- Migration des anciennes versions ----------
// Avant les comptes multiples, l'app avait UN compte et UNE base nommée "litterlog-offline".
// Cette fonction reprend ce compte tel quel dans le registre, sans toucher à ses données.
export async function migrateLegacyAccount() {
  if ((await allRecords()).length > 0 || typeof indexedDB.databases !== "function") return;
  const known = await indexedDB.databases();
  if (!known.some((database) => database.name === LEGACY_DB_NAME)) return;

  const legacy = await new Promise((resolve, reject) => {
    const request = indexedDB.open(LEGACY_DB_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    if (!legacy.objectStoreNames.contains("account")) return;
    const old = await requestResult(legacy.transaction("account", "readonly").objectStore("account").get("local"));
    if (!old) return;
    await saveRecord({
      id: crypto.randomUUID(),
      name: old.name,
      email: old.email,
      salt: old.salt,
      password_hash: old.password_hash,
      iterations: PBKDF2_ITERATIONS,
      db_name: LEGACY_DB_NAME,
      passkey: null,
      created_at: new Date().toISOString(),
    });
  } finally {
    legacy.close();
  }
}

// ---------- Mots de passe ----------
async function hashPassword(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, key, 256);
  return toHex(new Uint8Array(bits));
}

// Crée un compte. "google" (facultatif) est une identité Google déjà vérifiée par google.js : le compte
// y est alors lié dès la création. Le mot de passe reste obligatoire pour pouvoir ouvrir l'app hors ligne.
export async function createAccount(name, email, password, google = null) {
  const cleanName = name.trim();
  const cleanEmail = (google?.email ?? email).trim().toLowerCase();
  if (!cleanName || cleanName.length > 100) throw new Error("Indiquez un nom de 1 à 100 caractères.");
  if (!/^[^@\s]+@[^@\s]+$/.test(cleanEmail)) throw new Error("Saisissez une adresse e-mail valide.");
  if (password.length < 8) throw new Error("Le mot de passe doit contenir au moins 8 caractères.");
  const existing = await allRecords();
  if (existing.some((record) => record.email === cleanEmail)) {
    throw new Error("Un compte existe déjà avec cette adresse e-mail sur cet appareil.");
  }
  if (google && existing.some((record) => record.google?.sub === google.sub)) {
    throw new Error("Ce compte Google est déjà lié à un compte de cet appareil.");
  }
  const id = crypto.randomUUID();
  const salt = randomBytes(16);
  const record = {
    id,
    name: cleanName,
    email: cleanEmail,
    salt: toHex(salt),
    password_hash: await hashPassword(password, salt, PBKDF2_ITERATIONS),
    iterations: PBKDF2_ITERATIONS,
    db_name: `litterlog-data-${id}`,
    passkey: null,
    google: google ? { sub: google.sub, email: google.email, linked_at: new Date().toISOString() } : null,
    created_at: new Date().toISOString(),
  };
  await saveRecord(record);
  return summarize(record);
}

// ---------- Compte Google (identité déjà vérifiée par google.js) ----------
// Lie un compte Google à un compte existant (un compte Google ne peut servir qu'à un seul compte local)
export async function linkGoogle(accountId, identity) {
  const record = await requireRecord(accountId);
  const owner = (await allRecords()).find((item) => item.google?.sub === identity.sub);
  if (owner && owner.id !== record.id) throw new Error("Ce compte Google est déjà lié à un autre compte de cet appareil.");
  record.google = { sub: identity.sub, email: identity.email, linked_at: new Date().toISOString() };
  await saveRecord(record);
  return summarize(record);
}

export async function unlinkGoogle(accountId) {
  const record = await requireRecord(accountId);
  record.google = null;
  await saveRecord(record);
  return summarize(record);
}

// Connexion : retrouve le compte local lié à cette identité Google
export async function loginWithGoogle(identity) {
  const record = (await allRecords()).find((item) => item.google?.sub === identity.sub);
  if (!record) {
    throw new Error("Aucun compte de cet appareil n’est lié à ce compte Google. Connectez-vous avec votre mot de passe, puis liez Google dans Gestion > Compte.");
  }
  return summarize(record);
}

// Vérifie le mot de passe d'un compte ; renvoie le compte si correct, sinon une erreur
export async function checkPassword(accountId, password) {
  const record = await getRecord(accountId);
  const digest = record
    ? await hashPassword(password, fromHex(record.salt), record.iterations ?? PBKDF2_ITERATIONS)
    : "";
  if (!record || digest !== record.password_hash) throw new Error("Mot de passe incorrect.");
  return summarize(record);
}

// Retire le compte du registre (ses données sont supprimées séparément par db.js)
export async function removeAccountRecord(accountId) {
  await writeRegistry((store) => store.delete(accountId));
}

// ---------- Clés d'accès (Face ID, empreinte, code du téléphone) ----------
// Disponible seulement en HTTPS (ou localhost) sur un téléphone équipé d'un verrouillage d'écran.
export async function passkeysAvailable() {
  if (!window.isSecureContext || !window.PublicKeyCredential) return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

function explainWebAuthnError(error) {
  if (error?.name === "NotAllowedError") return new Error("Opération annulée ou refusée sur le téléphone.");
  if (error?.name === "InvalidStateError") return new Error("Une clé d’accès existe déjà pour ce compte sur ce téléphone.");
  return error instanceof Error ? error : new Error("La clé d’accès n’a pas pu être utilisée.");
}

// Active la clé d'accès : le téléphone crée une paire de clés et on garde la clé publique
export async function registerPasskey(accountId) {
  const record = await requireRecord(accountId);
  const challenge = randomBytes(32);
  let credential;
  try {
    credential = await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: "LitterLog", id: location.hostname },
        user: { id: new TextEncoder().encode(record.id), name: record.email, displayName: record.name },
        pubKeyCredParams: [{ type: "public-key", alg: ES256 }, { type: "public-key", alg: RS256 }],
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          userVerification: "required",
          residentKey: "discouraged",
        },
        attestation: "none",
        timeout: 60_000,
      },
    });
  } catch (error) {
    throw explainWebAuthnError(error);
  }
  const clientData = JSON.parse(new TextDecoder().decode(credential.response.clientDataJSON));
  if (clientData.type !== "webauthn.create" || clientData.challenge !== toBase64Url(challenge)
    || clientData.origin !== location.origin) {
    throw new Error("La réponse du téléphone est invalide.");
  }
  const publicKey = credential.response.getPublicKey?.();
  const algorithm = credential.response.getPublicKeyAlgorithm?.();
  if (!publicKey || (algorithm !== ES256 && algorithm !== RS256)) {
    throw new Error("Ce navigateur ne permet pas d’enregistrer cette clé d’accès.");
  }
  record.passkey = {
    credential_id: toBase64Url(new Uint8Array(credential.rawId)),
    public_key: toBase64Url(new Uint8Array(publicKey)),
    algorithm,
    sign_count: 0,
    created_at: new Date().toISOString(),
  };
  await saveRecord(record);
  return summarize(record);
}

export async function removePasskey(accountId) {
  const record = await requireRecord(accountId);
  record.passkey = null;
  await saveRecord(record);
  return summarize(record);
}

// Convertit une signature ECDSA du format DER (WebAuthn) au format brut r||s attendu par WebCrypto
function derToRawSignature(der) {
  const bytes = new Uint8Array(der);
  if (bytes[0] !== 0x30) throw new Error("Signature invalide.");
  let offset = bytes[1] & 0x80 ? 2 + (bytes[1] & 0x7f) : 2;
  const readInteger = () => {
    if (bytes[offset] !== 0x02) throw new Error("Signature invalide.");
    const length = bytes[offset + 1];
    let value = bytes.slice(offset + 2, offset + 2 + length);
    offset += 2 + length;
    while (value.length > 32 && value[0] === 0) value = value.slice(1);
    const padded = new Uint8Array(32);
    padded.set(value, 32 - value.length);
    return padded;
  };
  const raw = new Uint8Array(64);
  raw.set(readInteger(), 0);
  raw.set(readInteger(), 32);
  return raw;
}

// Se connecte avec Face ID / l'empreinte : le téléphone signe un défi aléatoire, on vérifie la signature
export async function loginWithPasskey(accountId) {
  const record = await requireRecord(accountId);
  const passkey = record.passkey;
  if (!passkey) throw new Error("Aucune clé d’accès n’est activée pour ce compte.");

  const challenge = randomBytes(32);
  let assertion;
  try {
    assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: location.hostname,
        allowCredentials: [{ type: "public-key", id: fromBase64Url(passkey.credential_id) }],
        userVerification: "required",
        timeout: 60_000,
      },
    });
  } catch (error) {
    throw explainWebAuthnError(error);
  }

  const clientDataBytes = new Uint8Array(assertion.response.clientDataJSON);
  const clientData = JSON.parse(new TextDecoder().decode(clientDataBytes));
  const authData = new Uint8Array(assertion.response.authenticatorData);
  const rpIdHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(location.hostname)));
  const flags = authData[32];
  const sameRpId = rpIdHash.every((byte, index) => byte === authData[index]);
  // Contrôles : bon type, bon défi, bon site, présence (bit 1) et vérification utilisateur (bit 3)
  if (clientData.type !== "webauthn.get" || clientData.challenge !== toBase64Url(challenge)
    || clientData.origin !== location.origin || !sameRpId || !(flags & 0x01) || !(flags & 0x04)) {
    throw new Error("La vérification de la clé d’accès a échoué.");
  }

  // La signature couvre : données de l'authentificateur + empreinte SHA-256 des données client
  const clientHash = new Uint8Array(await crypto.subtle.digest("SHA-256", clientDataBytes));
  const signedData = new Uint8Array(authData.length + clientHash.length);
  signedData.set(authData, 0);
  signedData.set(clientHash, authData.length);
  const publicKey = fromBase64Url(passkey.public_key);
  const signature = new Uint8Array(assertion.response.signature);
  let valid;
  if (passkey.algorithm === ES256) {
    const key = await crypto.subtle.importKey("spki", publicKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    valid = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, derToRawSignature(signature), signedData);
  } else {
    const key = await crypto.subtle.importKey("spki", publicKey, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signedData);
  }
  if (!valid) throw new Error("La signature de la clé d’accès est invalide.");

  // Compteur anti-clonage : s'il est utilisé, il doit toujours augmenter
  const signCount = new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(0);
  if ((signCount !== 0 || passkey.sign_count !== 0) && signCount <= passkey.sign_count) {
    throw new Error("Cette clé d’accès semble avoir été copiée : connexion refusée.");
  }
  if (signCount !== passkey.sign_count) {
    record.passkey = { ...passkey, sign_count: signCount };
    await saveRecord(record);
  }
  return summarize(record);
}
