// Push messages ("pop-ups" even when PB&J is closed), for the Spontys app. The server side is backend/app/api/routes/push.py;
// the page that shows them is public/sw.js. Nothing here runs until the person taps a button: we never ask for permission on our own.
import { apiCall, apiReady } from "./auth.js";

const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const iPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const toBytes = (b64) => { const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
const reg = () => navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready);
// The server's push key, fetched when the switch is drawn (pushState), so a tap goes straight to the browser's permission box:
// iPhones only show that box if nothing is waited on between the tap and the request.
let serverKey = null;
const loadKey = async (session) => (serverKey ||= await apiCall(session, "/api/push/key"));

/** Where this device stands: "signed-out", "needs-install" (iPhone, not on the Home Screen), "unsupported", "off-server" (the server has no keys yet),
 *  "blocked" (turned off in the browser), "off" (can be turned on) or "on". */
export async function pushState(session) {
  if (!session || !apiReady()) return "signed-out";
  if (iPhone() && !standalone()) return "needs-install";
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) return "unsupported";
  try {
    if (!(await loadKey(session)).enabled) { serverKey = null; return "off-server"; }
    if (Notification.permission === "denied") return "blocked";
    const sub = await (await reg()).pushManager.getSubscription();
    return sub && Notification.permission === "granted" ? "on" : "off";
  } catch { return "unsupported"; }
}

/** Asks the browser for permission (it shows its own box) and signs this device up. Returns { ok, message? }. */
export async function turnOnPush(session) {
  try {
    const loaded = serverKey; // normally already here: then the permission box is the first thing the tap does
    const asked = loaded ? Notification.requestPermission() : null;
    const { enabled, key } = loaded || (await loadKey(session));
    if (!enabled) return { ok: false, message: "Pop-ups aren't switched on yet." };
    if ((await (asked || Notification.requestPermission())) !== "granted") return { ok: false, message: "No problem. You can allow it later in your browser's settings." };
    const r = await reg();
    const fresh = () => r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(key) });
    const send = (sub) => { const { endpoint, keys } = sub.toJSON(); return apiCall(session, "/api/me/push", { method: "PUT", body: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } } }); };
    let had = await r.pushManager.getSubscription();
    let sub = had || (await fresh());
    try { await send(sub); }
    catch (err) {
      // 409: this browser's address still belongs to another account (signed out without turning pop-ups off).
      // The server won't move it, so drop that address and ask the browser for a new one, which is ours.
      if (err?.status !== 409 || !had) { if (!had) await sub.unsubscribe().catch(() => {}); throw err; }
      await had.unsubscribe().catch(() => {});
      had = null; sub = await fresh();
      try { await send(sub); } catch (again) { await sub.unsubscribe().catch(() => {}); throw again; } // the server didn't take it, so don't show it as on
    }
    return { ok: true };
  } catch (err) { return { ok: false, message: err?.status === 401 ? "You've been signed out. Sign in and try again." : "We couldn't turn on pop-ups just now. Try again in a bit." }; }
}

/** Stops pop-ups on this device: the server forgets this device first (while the sign-in still works), then the browser does.
 *  Also run on sign-out, so the next person on a shared phone never gets the last account's pop-ups. */
export async function turnOffPush(session) {
  try {
    if (!("serviceWorker" in navigator)) return { ok: true };
    const r = await navigator.serviceWorker.getRegistration("/"), sub = await r?.pushManager?.getSubscription();
    if (sub) {
      if (session) await apiCall(session, "/api/me/push", { method: "DELETE", body: { endpoint: sub.endpoint } }).catch(() => {}); // in the body, not the link, so it stays out of logs
      await sub.unsubscribe(); // even if the server couldn't be told: the address dies, and the server drops it on the next send
    }
    return { ok: true };
  } catch { return { ok: false, message: "We couldn't turn off pop-ups just now. Try again in a bit." }; }
}

/** The line under the switch in Settings. */
export const pushHint = (state) => ({
  on: "On for this device. New notes pop up even when PB&J is closed",
  off: "Get a pop-up on this device, even when PB&J is closed",
  blocked: "Blocked in your browser's settings. Allow notifications for this site, then come back",
  "needs-install": "On iPhone, first tap Share, then Add to Home Screen, and open PB&J from there",
  unsupported: "This browser can't show pop-ups",
  "off-server": "Coming soon",
  "signed-out": "Sign in to get pop-ups",
}[state] || "");
