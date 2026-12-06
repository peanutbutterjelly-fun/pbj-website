// Push messages ("pop-ups" even when PB&J is closed), for the Spontys app. The server side is backend/app/api/routes/push.py;
// the page that shows them is public/sw.js. Nothing here runs until the person taps a button: we never ask for permission on our own.
import { apiCall, apiReady } from "./auth.js";

const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const iPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const toBytes = (b64) => { const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
const reg = () => navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready);

/** Where this device stands: "signed-out", "needs-install" (iPhone, not on the Home Screen), "unsupported", "off-server" (the server has no keys yet),
 *  "blocked" (turned off in the browser), "off" (can be turned on) or "on". */
export async function pushState(session) {
  if (!session || !apiReady()) return "signed-out";
  if (iPhone() && !standalone()) return "needs-install";
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) return "unsupported";
  try {
    if (!(await apiCall(session, "/api/push/key")).enabled) return "off-server";
    if (Notification.permission === "denied") return "blocked";
    const sub = await (await reg()).pushManager.getSubscription();
    return sub && Notification.permission === "granted" ? "on" : "off";
  } catch { return "unsupported"; }
}

/** Asks the browser for permission (it shows its own box) and signs this device up. Returns { ok, message? }. */
export async function turnOnPush(session) {
  try {
    const { enabled, key } = await apiCall(session, "/api/push/key");
    if (!enabled) return { ok: false, message: "Pop-ups aren't switched on yet." };
    if ((await Notification.requestPermission()) !== "granted") return { ok: false, message: "No problem. You can allow it later in your browser's settings." };
    const r = await reg();
    const had = await r.pushManager.getSubscription();
    const sub = had || (await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(key) }));
    const { endpoint, keys } = sub.toJSON();
    try { await apiCall(session, "/api/me/push", { method: "PUT", body: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } } }); }
    catch (err) { if (!had) await sub.unsubscribe().catch(() => {}); throw err; } // the server didn't take it, so don't show it as on
    return { ok: true };
  } catch (err) { return { ok: false, message: err?.status === 401 ? "You've been signed out. Sign in and try again." : "We couldn't turn on pop-ups just now. Try again in a bit." }; }
}

export async function turnOffPush(session) {
  try {
    const sub = await (await reg()).pushManager.getSubscription();
    if (sub) { const { endpoint } = sub; await sub.unsubscribe(); await apiCall(session, `/api/me/push?endpoint=${encodeURIComponent(endpoint)}`, { method: "DELETE" }).catch(() => {}); }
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
