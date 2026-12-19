/*
 * sync.js — synchronise les données locales avec le compte en ligne (Supabase).
 *
 * Principe : l'application travaille TOUJOURS sur la base du téléphone (rapide, marche hors ligne).
 * Quand internet est disponible, runSync() fait deux choses, dans cet ordre :
 *   1. RÉCEPTION : télécharge ce qui a changé sur le serveur depuis la dernière fois (autres appareils).
 *      Si un enregistrement a une modification locale en attente, la version locale est conservée.
 *   2. ENVOI : envoie la "boîte d'envoi" (créations, modifications, suppressions faites sur ce téléphone).
 * En cas de modification du même enregistrement sur deux appareils, la dernière synchronisation gagne.
 *
 * Côté serveur, tout tient dans une table générique "records" (voir supabase/setup.sql) :
 * une ligne par enregistrement (store + id + contenu JSON). Les photos sont envoyées dans le
 * stockage de fichiers (bucket "photos") sous "<id utilisateur>/<id photo>.jpg".
 */
import {
  deleteRaw, getMeta, hasPending, listOutbox, putRaw, readAllRecords, readRecord, removeOutbox, setMeta, syncStores,
} from "./db.js";

const PAGE_SIZE = 500;
const BATCH_SIZE = 200;
const BUCKET = "photos";
const EPOCH = "1970-01-01T00:00:00.000Z";

const photoPath = (userId, photoId) => `${userId}/${photoId}.jpg`;
// Contenu envoyé au serveur : l'enregistrement sans le fichier photo (qui part dans le stockage)
const withoutBlob = ({ blob, ...rest }) => rest;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function check(error, context) {
  if (error) throw new Error(`${context} : ${error.message ?? error}`);
}

// ---------- 1. Réception ----------
async function pull(client, userId) {
  const cursor = (await getMeta("lastPull")) ?? EPOCH;
  let newest = cursor;
  let changed = 0;
  // On relit depuis le curseur INCLUS (>=) pour ne rien rater ; écrire deux fois la même donnée est sans effet
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await client.from("records")
      .select("store,id,data,deleted,updated_at")
      .gte("updated_at", cursor)
      .order("updated_at", { ascending: true }).order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    check(error, "Réception impossible");
    for (const row of data) {
      if (row.updated_at > newest) newest = row.updated_at;
      if (!syncStores.includes(row.store) || await hasPending(row.store, row.id)) continue;
      const local = await readRecord(row.store, row.id);
      if (row.deleted) {
        if (local) { await deleteRaw(row.store, row.id); changed += 1; }
        continue;
      }
      // Pour une photo, on garde le fichier déjà présent sur ce téléphone (le serveur n'en a que l'adresse)
      const incoming = row.store === "photos" ? { ...row.data, blob: local?.blob ?? null } : row.data;
      if (!local || !same(withoutBlob(local), withoutBlob(incoming))) {
        await putRaw(row.store, incoming);
        changed += 1;
      }
    }
    if (data.length < PAGE_SIZE) break;
  }
  await setMeta("lastPull", newest);
  changed += await downloadMissingPhotos(client);
  return changed;
}

// Télécharge les fichiers des photos connues mais pas encore présentes sur ce téléphone
async function downloadMissingPhotos(client) {
  let downloaded = 0;
  for (const photo of await readAllRecords("photos")) {
    if (photo.blob || !photo.remote_path || await hasPending("photos", photo.id)) continue;
    const { data, error } = await client.storage.from(BUCKET).download(photo.remote_path);
    if (error || !data) continue; // on réessaiera à la prochaine synchronisation
    await putRaw("photos", { ...photo, blob: data });
    downloaded += 1;
  }
  return downloaded;
}

// ---------- 2. Envoi ----------
async function push(client, userId) {
  const entries = await listOutbox();
  if (!entries.length) return 0;
  const rows = [];
  const removedPhotos = [];
  for (const entry of entries) {
    const record = entry.op === "delete" ? null : await readRecord(entry.store, entry.id);
    if (!record) {
      rows.push({ user_id: userId, store: entry.store, id: entry.id, data: null, deleted: true });
      if (entry.store === "photos") removedPhotos.push(photoPath(userId, entry.id));
      continue;
    }
    let data = record;
    if (entry.store === "photos") {
      if (record.blob) {
        const { error } = await client.storage.from(BUCKET).upload(photoPath(userId, record.id), record.blob, { upsert: true, contentType: "image/jpeg" });
        check(error, "Envoi d’une photo impossible");
      }
      data = { ...withoutBlob(record), remote_path: photoPath(userId, record.id) };
    }
    rows.push({ user_id: userId, store: entry.store, id: entry.id, data, deleted: false });
  }
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const { error } = await client.from("records").upsert(rows.slice(i, i + BATCH_SIZE), { onConflict: "user_id,store,id" });
    check(error, "Envoi impossible");
  }
  if (removedPhotos.length) await client.storage.from(BUCKET).remove(removedPhotos);
  await removeOutbox(entries);
  return entries.length;
}

/*
 * Lance une synchronisation complète. Renvoie { pulled, pushed } (nombres de changements).
 * "client" est le client Supabase connecté ; "userId" son identifiant utilisateur.
 */
export async function runSync(client, userId) {
  const pulled = await pull(client, userId);
  const pushed = await push(client, userId);
  return { pulled, pushed };
}
