// Personal invite links: peanutbutterjelly.fun/account?invite=<handle>.
// The link carries only a handle, which is public anyway. Nothing is counted or sent to the server:
// the browser remembers who invited you, shows their name at sign-in and suggests them as your first follow.
const KEY = "pbj-invite"; // not under the account's prefix, so it survives until it is used
const DAYS = 30;
const OK = /^[a-z0-9_.]{3,30}$/i;
const API = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

const save = (v) => { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch {} };

/** Who invited this visitor: { h, name, badge }, or null. */
export const invitedBy = () => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY));
    return v && OK.test(v.h) && Date.now() - v.at < DAYS * 864e5 ? v : null;
  } catch { return null; }
};
export const clearInvite = () => save(null);

/** The link to share: your own invite link once you are signed in and have a handle, else the plain site. */
export const inviteLink = (handle) => {
  const h = String(handle || "").replace(/^@/, "").toLowerCase();
  return OK.test(h) ? `${location.origin}/account?invite=${encodeURIComponent(h)}` : `${location.origin}/`;
};

/** Reads ?invite= off the address (and tidies it away), then looks that person up. Resolves to them only when there was a new link. */
export async function takeInvite() {
  const url = new URL(location.href), h = (url.searchParams.get("invite") || "").toLowerCase();
  if (!url.searchParams.has("invite")) return null;
  url.searchParams.delete("invite");
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  if (!OK.test(h)) return null;
  try {
    const r = await fetch(`${API}/api/people/${encodeURIComponent(h)}`);
    if (!r.ok) return null; // no such person (or they changed their handle): it is just a normal link
    const p = await r.json(), v = { h, name: p.full_name || "@" + h, badge: p.badge || "vibes", at: Date.now() };
    save(v);
    return v;
  } catch { return null; }
}
