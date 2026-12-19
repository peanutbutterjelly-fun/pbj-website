// Photos people add (event covers, logos, pictures in descriptions, profile photos).
// Each one is shrunk in the browser first (fast on mobile data), then saved to Supabase Storage in the person's own folder
// (images/<account id>/<kind>/...), and the page keeps only its web link. See supabase/migrations/…_images_bucket.sql.
import { client } from "./auth.js";
import { TYPES, MAX_MB, MAX_SIDE, shrinkPixels } from "./shrinkCore.js";

const BUCKET = "images";
const SB_URL = (import.meta.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
const PUBLIC = `${SB_URL}/storage/v1/object/public/${BUCKET}/`;

// A problem with a photo, with a short code the page turns into a plain message (see imageMessage)
class ImageProblem extends Error { constructor(code) { super(code); this.code = code; } }

// What to tell people when a photo can't be added
export function imageMessage(err) {
  const code = err instanceof ImageProblem ? err.code : uploadProblem(err);
  return {
    type: "That file isn't a photo we can use. Try a JPG or PNG.",
    big: `That photo is too big (max ${MAX_MB} MB). Try a smaller one.`,
    "signed-out": "You've been signed out. Sign in again to add photos.",
    offline: "Couldn't upload that photo. Check your connection and try again.",
    storage: "Couldn't upload that photo. Try again in a moment.",
  }[code];
}

function uploadProblem(err) {
  if (!navigator.onLine) return "offline";
  const status = Number(err?.status ?? err?.statusCode);
  const text = String(err?.message || "") + " " + String(err?.error || "");
  if (status === 413 || /too large|exceeded the maximum/i.test(text)) return "big";
  if (status === 401 || /jwt|unauthori[sz]ed|not logged in/i.test(text)) return "signed-out";
  if (/mime|invalid.*type/i.test(text)) return "type";
  if (err?.name === "TypeError" || /failed to fetch|network|load failed/i.test(text) || err?.originalError?.name === "TypeError") return "offline";
  return "storage";
}

// The background thread that does the pixel work (src/imageWorker.js). null where workers or
// OffscreenCanvas don't exist; the page then does the work itself, further down.
let worker; const jobs = new Map(); let jobN = 0;
function thread() {
  if (worker !== undefined) return worker;
  try { worker = typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined" ? new Worker(new URL("./imageWorker.js", import.meta.url), { type: "module" }) : null; }
  catch { worker = null; }
  if (worker) {
    worker.onmessage = ({ data }) => { const j = jobs.get(data.id); jobs.delete(data.id); if (j) data.code ? j.reject(new ImageProblem(data.code)) : j.resolve(data.blob); };
    worker.onerror = () => { // the thread itself broke (its file blocked or failed): waiting photos redo their work on the page
      jobs.forEach((j) => j.reject(new Error("worker")));
      jobs.clear(); worker.terminate(); worker = null;
    };
  }
  return worker;
}

// Open a picked file as something a canvas can draw, for the on-page fallback. createImageBitmap
// still decodes off the main thread where it exists; the oldest browsers fall back to an <img>.
function decode(file) {
  const byTag = () => new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new ImageProblem("type")); };
    img.src = url;
  });
  return typeof createImageBitmap === "function" ? createImageBitmap(file).catch(byTag) : byTag();
}

// Shrink a picked file to at most maxWidth pixels wide (and maxHeight tall, if given), both capped
// at MAX_SIDE. The pixel work happens on a background thread (shrinkCore.js has the rules), so the
// page never freezes while a big photo is read.
export async function shrinkImage(file, maxWidth = 1200, maxHeight = Infinity) {
  if (!TYPES.includes(file.type)) throw new ImageProblem("type");
  if (file.size > MAX_MB * 1024 * 1024) throw new ImageProblem("big");
  maxWidth = Math.min(maxWidth, MAX_SIDE); maxHeight = Math.min(maxHeight, MAX_SIDE);
  const w = thread();
  if (w) {
    const id = ++jobN;
    try { return await new Promise((resolve, reject) => { jobs.set(id, { resolve, reject }); w.postMessage({ id, file, maxWidth, maxHeight }); }); }
    catch (err) { if (err instanceof ImageProblem) throw err; } // a real photo problem; anything else means the thread broke, so fall through
  }
  const img = await decode(file);
  try { return await shrinkPixels(img, file.type, maxWidth, maxHeight, (code) => new ImageProblem(code)); }
  finally { img.close?.(); } // frees the bitmap's memory right away
}

// Upload a shrunk image and return its public web link. kind is a short folder name: "events", "logos", "profile".
export async function uploadImage(session, blob, kind = "events") {
  if (!session) throw new ImageProblem("signed-out");
  const sb = await client();
  const type = TYPES.includes(blob.type) ? blob.type : "image/jpeg";
  const name = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${type.split("/")[1].replace("jpeg", "jpg")}`;
  const path = `${session.user.id}/${kind}/${name}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: type, cacheControl: "31536000" });
  if (error) throw error;
  return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

// A blob as an inline picture, for copies of the site where sign-in isn't set up (nothing is uploaded then)
export const blobToDataUrl = (blob) => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob); });

// Every uploaded photo link found inside some saved data (an event, a profile)
const LINK = /https?:\/\/[^"'\s)<>\\]+/g;
export function photoLinks(value) {
  const out = new Set();
  const walk = (v) => {
    if (typeof v === "string") (v.match(LINK) || []).forEach((u) => { if (u.startsWith(PUBLIC)) out.add(u); });
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(value);
  return out;
}

// Delete photos this person uploaded and no longer uses, so removed photos stop being reachable by their links.
// Only files in their own folder are ever touched (the storage rules enforce that too). Best effort: a failure just leaves the file.
export async function removeImages(session, urls) {
  if (!session) return;
  const own = `${session.user.id}/`;
  const paths = [...new Set(urls)].filter((u) => typeof u === "string" && u.startsWith(PUBLIC))
    .map((u) => { try { return decodeURIComponent(u.slice(PUBLIC.length).split("?")[0]); } catch { return ""; } }) // one odd link doesn't stop the rest
    .filter((p) => p.startsWith(own) && !p.includes(".."));
  if (!paths.length) return;
  try { const sb = await client(); await sb.storage.from(BUCKET).remove(paths); } catch { /* left behind; harmless */ }
}
