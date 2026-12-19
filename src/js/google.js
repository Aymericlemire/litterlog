/*
 * google.js — connexion avec un compte Google, sans serveur (Google Identity Services).
 *
 * Fonctionnement : le bouton Google fournit un "jeton d'identité" signé par Google. On vérifie ici,
 * dans le navigateur, sa signature (clés publiques de Google), son destinataire (notre identifiant client),
 * sa date de validité et un code aléatoire (nonce) qui empêche de rejouer un ancien jeton.
 *
 * Limites à connaître :
 *  - Google sert à IDENTIFIER la personne. Les données restent sur le téléphone : aucune synchronisation.
 *  - Il faut internet au moment de la connexion Google (mot de passe et clé d'accès marchent hors ligne).
 *  - Tout est désactivé tant que VITE_GOOGLE_CLIENT_ID n'est pas renseigné (voir README).
 */
const CLIENT_ID = import.meta.env?.VITE_GOOGLE_CLIENT_ID ?? "";
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GIS_URL = "https://accounts.google.com/gsi/client";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

// Vrai si un identifiant client Google a été configuré pour ce site
export const googleEnabled = () => Boolean(CLIENT_ID);

const textDecoder = new TextDecoder();

function fromBase64Url(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

function randomNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/*
 * Vérifie un jeton d'identité Google et renvoie { sub, email, name }.
 * "sub" est l'identifiant Google permanent de la personne (ne change pas si elle change d'e-mail).
 * Les options servent aux tests automatiques.
 */
export async function verifyIdToken(token, expectedNonce, options = {}) {
  const { clientId = CLIENT_ID, now = Date.now(), fetchKeys = () => fetch(JWKS_URL).then((response) => response.json()) } = options;
  const parts = String(token).split(".");
  if (parts.length !== 3) throw new Error("Jeton Google invalide.");
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  let header;
  let claims;
  try {
    header = JSON.parse(textDecoder.decode(fromBase64Url(encodedHeader)));
    claims = JSON.parse(textDecoder.decode(fromBase64Url(encodedPayload)));
  } catch {
    throw new Error("Jeton Google illisible.");
  }
  if (header.alg !== "RS256") throw new Error("Jeton Google invalide (algorithme).");

  const { keys = [] } = await fetchKeys();
  const jwk = keys.find((key) => key.kid === header.kid);
  if (!jwk) throw new Error("Clé de vérification Google introuvable.");
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const signed = new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromBase64Url(encodedSignature), signed);
  if (!valid) throw new Error("La signature du jeton Google est invalide.");

  if (!ISSUERS.includes(claims.iss)) throw new Error("Jeton Google invalide (émetteur).");
  if (claims.aud !== clientId) throw new Error("Ce jeton Google n’est pas destiné à cette application.");
  if (!claims.exp || claims.exp * 1000 < now) throw new Error("Le jeton Google a expiré. Réessayez.");
  if (!expectedNonce || claims.nonce !== expectedNonce) throw new Error("Jeton Google rejoué ou inattendu.");
  if (!claims.sub || !claims.email || claims.email_verified === false) throw new Error("Adresse e-mail Google non vérifiée.");
  return { sub: claims.sub, email: String(claims.email).toLowerCase(), name: claims.name || claims.email };
}

// Charge le script de Google une seule fois
let scriptPromise = null;
function loadScript() {
  if (window.google?.accounts?.id) return Promise.resolve();
  scriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = GIS_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { scriptPromise = null; reject(new Error("Google est inaccessible : une connexion internet est nécessaire.")); };
    document.head.append(script);
  });
  return scriptPromise;
}

/*
 * Affiche le bouton « Continuer avec Google » dans un élément de la page.
 * onIdentity reçoit l'identité vérifiée ; onError reçoit les erreurs (jeton invalide, hors ligne…).
 */
export async function mountGoogleButton(container, onIdentity, onError) {
  if (!CLIENT_ID || !container) return;
  try {
    await loadScript();
    if (!container.isConnected) return; // l'écran a changé pendant le chargement
    const nonce = randomNonce();
    window.google.accounts.id.initialize({
      client_id: CLIENT_ID,
      nonce,
      auto_select: false,
      callback: async (response) => {
        try {
          await onIdentity(await verifyIdToken(response.credential, nonce));
        } catch (error) {
          onError(error);
        }
      },
    });
    window.google.accounts.id.renderButton(container, {
      type: "standard", theme: "outline", size: "large", shape: "pill", locale: "fr",
      text: "continue_with", width: Math.min(320, container.clientWidth || 320),
    });
  } catch (error) {
    container.textContent = navigator.onLine ? error.message : "Connexion Google indisponible hors ligne.";
    container.classList.add("google-slot--error");
  }
}
