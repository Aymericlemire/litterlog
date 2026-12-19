/*
 * cloud.js — comptes en ligne (Supabase Auth) : e-mail + mot de passe, Google, mot de passe oublié.
 *
 * Supabase est un service gratuit qui héberge la gestion des comptes et la base de données. Le site
 * reste statique : le navigateur parle directement à Supabase (les données de chaque utilisateur sont
 * isolées par des règles de sécurité côté serveur, voir supabase/setup.sql).
 *
 * Tout est désactivé tant que VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY ne sont pas renseignés
 * (voir README). La "clé anon" est publique par conception : elle ne donne accès à rien sans connexion.
 */
const SUPABASE_URL = import.meta.env?.VITE_SUPABASE_URL ?? "";
const KEY = import.meta.env?.VITE_SUPABASE_ANON_KEY ?? "";

export const cloudEnabled = () => Boolean(SUPABASE_URL && KEY);

let clientPromise = null;

// Crée (une seule fois) le client Supabase. La bibliothèque n'est chargée que si le cloud est activé.
export function getClient() {
  if (!cloudEnabled()) return Promise.reject(new Error("Les comptes en ligne ne sont pas activés."));
  clientPromise ??= import("@supabase/supabase-js").then(({ createClient }) => createClient(SUPABASE_URL, KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce" },
  }));
  return clientPromise;
}

// Adresse où Supabase doit renvoyer l'utilisateur (Google, e-mail de confirmation, mot de passe oublié)
const returnUrl = () => `${location.origin}${location.pathname}`;

// Traduit les messages d'erreur les plus courants de Supabase
function friendly(error) {
  const message = String(error?.message ?? error);
  if (/invalid login credentials/i.test(message)) return new Error("E-mail ou mot de passe incorrect.");
  if (/email not confirmed/i.test(message)) return new Error("Confirmez d’abord votre adresse e-mail (lien reçu par e-mail).");
  if (/already registered|already been registered/i.test(message)) return new Error("Un compte existe déjà avec cet e-mail. Connectez-vous.");
  if (/password should be at least/i.test(message)) return new Error("Le mot de passe doit contenir au moins 8 caractères.");
  if (/rate limit|too many/i.test(message)) return new Error("Trop de tentatives. Patientez quelques minutes.");
  if (/failed to fetch|network/i.test(message)) return new Error("Connexion impossible : vérifiez votre accès internet.");
  return new Error(message);
}

async function call(action) {
  const client = await getClient();
  try {
    const { data, error } = await action(client.auth);
    if (error) throw error;
    return data;
  } catch (error) {
    throw friendly(error);
  }
}

export const signInWithPassword = (email, password) => call((auth) => auth.signInWithPassword({ email: email.trim(), password }));

// Renvoie { user, session } ; session est vide tant que l'e-mail n'est pas confirmé (réglage Supabase par défaut)
export const signUp = (name, email, password) => call((auth) => auth.signUp({
  email: email.trim(), password, options: { data: { name: name.trim() }, emailRedirectTo: returnUrl() },
}));

// Redirige vers Google puis revient sur l'application déjà connecté
export const signInWithGoogle = () => call((auth) => auth.signInWithOAuth({ provider: "google", options: { redirectTo: returnUrl() } }));

export const sendPasswordReset = (email) => call((auth) => auth.resetPasswordForEmail(email.trim(), { redirectTo: returnUrl() }));
export const setNewPassword = (password) => call((auth) => auth.updateUser({ password }));

// Session en cours (stockée sur l'appareil) ou null
export async function currentUser() {
  const data = await call((auth) => auth.getSession());
  return data.session?.user ?? null;
}

export async function signOut() {
  const client = await getClient();
  await client.auth.signOut().catch(() => {});
}

// Prévient quand la connexion change (retour de Google, lien "mot de passe oublié", déconnexion…)
export async function onAuthChange(callback) {
  const client = await getClient();
  client.auth.onAuthStateChange((event, session) => callback(event, session?.user ?? null));
}
