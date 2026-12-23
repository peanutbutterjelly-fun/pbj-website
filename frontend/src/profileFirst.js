// Asking for a ticket needs a finished profile: a name, and the welcome steps done or skipped. The server refuses otherwise.
// Here we send the person to fill it in, and bring them back to where they were afterwards.
const KEY = "pbj-back-after-profile";
export const PROFILE_FIRST = "Finish your profile first"; // the server's words
export const PROFILE_FULL = "Complete your profile first"; // Sponty plans ask for more
const welcomed = (me) => Boolean((me?.full_name || "").trim() && (me.onboarded_at || me.welcome_done_at));
const NEEDS = [["avatar_url", "a photo"], ["full_name", "your name"], ["handle", "an @username"], ["about", "a short bio"]];
/** What a Sponty planner still can't see, in words. */
export const missingForSponty = (me) => NEEDS.filter(([k]) => !String(me?.[k] || "").trim()).map(([, words]) => words);
export const profileReady = (me, sponty = false) => welcomed(me) && (!sponty || !missingForSponty(me).length);

/** Off to the welcome steps (or, if those are done and only the name is missing, to Edit profile). */
export function finishProfile(me, sponty = false) {
  try { localStorage.setItem(KEY, JSON.stringify({ to: location.pathname + location.search + location.hash, sponty, at: Date.now() })); } catch { /* private mode: they find their own way back */ }
  location.assign(me?.onboarded_at || me?.welcome_done_at ? "/account#/edit" : "/account#/welcome");
}

const kept = () => {
  try { const v = JSON.parse(localStorage.getItem(KEY)); return v && Date.now() - v.at < 3600 * 1000 ? v : null; } catch { return null; }
};
/** Is a Sponty request waiting for the profile to be filled in? */
export const wantsFullProfile = () => Boolean(kept()?.sponty);

/** After saving the profile: back to the page they came from, once. False when there's nowhere to go back to. */
export function goBackAfterProfile(me) {
  const v = kept();
  if (v?.sponty && missingForSponty(me).length) return false; // not full yet: stay on the form
  try { localStorage.removeItem(KEY); } catch { /* nothing kept */ }
  if (!v || !/^\/(?!\/)/.test(v.to)) return false; // only our own pages, and not an old visit
  location.assign(v.to);
  return true;
}
