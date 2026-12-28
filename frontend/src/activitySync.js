// Keeps what a signed-in person does in Spontys (follows, Love / Like / Curious picks, the "Going" list and "I went") in step with their account.
// The screens keep working from this browser's copy (spontysStore.js), so they stay instant. This file:
//   - pulls the account's copy in once the real events are known (what you did on another phone shows up here), and
//   - pushes your changes to the account a moment after you make them (every Spontys save announces itself in spontysStore.js).
// Only REAL things can be kept on the account: events hosts published, and people with a profile. The made-up sample events and people
// stay in this browser only (the server has no such rows, so it answers "not found" and they are left alone).
import { apiReady, currentSession, apiCall, savedUserId } from "./auth.js";
import { PEOPLE } from "./people.js";
import { EVENTS } from "./eventsData.js";
import { PREFIX, read, write, keySavedPicks, findByKey } from "./spontysStore.js";
import { fetchEventsByIds } from "./eventsStore.js";
import { asLineupEvent } from "./realEvents.js";

const PLACES = PREFIX + "places", FOLLOW = PREFIX + "follow", ATT = PREFIX + "attended";
const OWNER = PREFIX + "activity-owner"; // whose picks and follows this browser holds
const SYNCED = PREFIX + "activity-synced"; // what this browser and the account agreed on last time: only these can ever be deleted from the account
const REACTION_OF = { fav: "love", rec: "like", want: "curious" }, LIST_OF = { love: "fav", like: "rec", curious: "want" };
const MOOD_UP = { love: "loved", like: "good", meh: "okay" }, MOOD_DOWN = { loved: "love", good: "like", okay: "meh", meh: "meh" };
const GOING = "Going"; // the name of the account list that holds the events in your "Going" tile

// real events by id, and by a name only while one event has it (what older copies of this browser saved)
const realBy = () => { const m = new Map(); for (const e of EVENTS) if (e.real && e.eventId) { m.set(e.id, e); if (findByKey(e.title) === e) m.set(e.title, e); } return m; };
const ms = (t) => { const n = Date.parse(t); return Number.isFinite(n) ? n : Date.now(); };
const rid = () => "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

let applying = false; // true while this file is writing what the account sent, so those saves aren't sent straight back

/** What this browser says, for the real events and people only. */
function wanted() {
  const real = realBy(), reactions = new Map(), going = new Set();
  for (const p of read(PLACES, [])) {
    const e = p.src && real.get(p.src); if (!e) continue;
    if (REACTION_OF[p.list]) { if (!reactions.has(e.eventId)) reactions.set(e.eventId, REACTION_OF[p.list]); }
    else if (p.list === "going") going.add(e.eventId);
  }
  const attended = new Map();
  for (const a of read(ATT, [])) { const e = real.get(a.ref); if (e) attended.set(e.eventId, { mood: MOOD_UP[a.mood] || null, note: a.note || null }); }
  const follows = new Set(read(FOLLOW, []).map((h) => String(h).replace(/^@/, "").toLowerCase()).filter(Boolean));
  return { reactions, going, attended, follows };
}

/** What the account says. null when it can't be read. */
async function theirs(s) {
  try {
    const [rx, lists, att, fol] = await Promise.all([apiCall(s, "/api/me/reactions"), apiCall(s, "/api/me/lists"), apiCall(s, "/api/me/attendances"), apiCall(s, "/api/me/following")]);
    const goingList = lists.find((l) => l.name === GOING);
    return {
      reactions: new Map(rx.map((r) => [r.event_id, r.kind])), lists, goingList, going: new Set(goingList ? goingList.events : []),
      attended: new Map(att.map((a) => [a.event_id, { mood: a.mood, note: a.note, at: a.created_at }])), follows: new Set(fol.map((p) => String(p.handle).toLowerCase())),
    };
  } catch { return null; }
}

const notFound = new Set(); // people the account doesn't know (the sample ones): not asked about again this visit
const quiet = (p) => p.catch(() => {});

/** Sends the differences from this browser to the account. */
async function push(s, mine, srv) {
  const jobs = [], known = new Set([...realBy().values()].map((e) => e.eventId)); // only events this page knows can be taken off the account
  // Something is taken off the account only when this browser once had it and doesn't now. A copy that was cleared (signing out,
  // another account, wiped site data) has no such record, so it can never empty the account.
  const was = read(SYNCED, {}), had = (k, id) => Array.isArray(was[k]) && was[k].includes(id);
  for (const [id, kind] of mine.reactions) if (srv.reactions.get(id) !== kind) jobs.push(quiet(apiCall(s, `/api/events/${encodeURIComponent(id)}/reaction`, { method: "PUT", body: { kind } })));
  for (const id of srv.reactions.keys()) if (!mine.reactions.has(id) && known.has(id) && had("reactions", id)) jobs.push(quiet(apiCall(s, `/api/events/${encodeURIComponent(id)}/reaction`, { method: "DELETE" })));
  const addGoing = [...mine.going].filter((id) => !srv.going.has(id)), dropGoing = [...srv.going].filter((id) => !mine.going.has(id) && known.has(id) && had("going", id));
  if (addGoing.length || dropGoing.length) {
    let list = srv.goingList;
    if (!list && addGoing.length) { try { list = await apiCall(s, "/api/me/lists", { method: "POST", body: { name: GOING } }); } catch { list = null; } }
    if (list) {
      addGoing.forEach((id) => jobs.push(quiet(apiCall(s, `/api/me/lists/${list.id}/events/${encodeURIComponent(id)}`, { method: "PUT" }))));
      dropGoing.forEach((id) => jobs.push(quiet(apiCall(s, `/api/me/lists/${list.id}/events/${encodeURIComponent(id)}`, { method: "DELETE" }))));
    }
  }
  for (const [id, a] of mine.attended) {
    const old = srv.attended.get(id);
    if (!old || old.mood !== a.mood || (old.note || null) !== a.note) jobs.push(quiet(apiCall(s, `/api/events/${encodeURIComponent(id)}/attendance`, { method: "PUT", body: { mood: a.mood, note: a.note } })));
  }
  for (const id of srv.attended.keys()) if (!mine.attended.has(id) && known.has(id) && had("attended", id)) jobs.push(quiet(apiCall(s, `/api/events/${encodeURIComponent(id)}/attendance`, { method: "DELETE" })));
  for (const h of mine.follows) if (!srv.follows.has(h) && !notFound.has(h)) jobs.push(apiCall(s, `/api/people/${encodeURIComponent(h)}/follow`, { method: "PUT" }).catch((e) => { if (e.status === 404 || e.status === 422) notFound.add(h); }));
  for (const h of srv.follows) if (!mine.follows.has(h) && had("follows", h)) jobs.push(quiet(apiCall(s, `/api/people/${encodeURIComponent(h)}/follow`, { method: "DELETE" })));
  await Promise.all(jobs);
  write(SYNCED, { reactions: [...mine.reactions.keys()], going: [...mine.going], attended: [...mine.attended.keys()], follows: [...mine.follows] });
}

/** Takes the REAL picks, "I went" notes and follows out of this browser's copy (the made-up sample ones stay: they never leave it). */
function dropUnowned() {
  const real = realBy(), sample = new Set(PEOPLE.map((p) => p.handle.toLowerCase()));
  applying = true;
  try {
    write(PLACES, read(PLACES, []).filter((p) => !(p.src && real.has(p.src))));
    write(ATT, read(ATT, []).filter((a) => !real.has(a.ref) && !String(a.ref).startsWith("db-")));
    write(FOLLOW, read(FOLLOW, []).filter((h) => sample.has(String(h).toLowerCase())));
  } finally { applying = false; }
}

/** "I went" is mostly about past events, which aren't in the lineup (it only has events still to come). Fetch the ones the account
 *  mentions and add them to the event list, so they can be matched, shown on the profile and opened. Returns how many were added. */
const asked = new Set(); // events already looked up this visit (one that is gone for good is not asked about again)
async function addPastEvents(srv) {
  const real = realBy(), known = new Set([...real.values()].map((e) => e.eventId));
  const missing = [...srv.attended.keys()].filter((id) => !known.has(id) && !asked.has(id)).slice(0, 200);
  if (!missing.length) return 0;
  missing.forEach((id) => asked.add(id));
  const list = await fetchEventsByIds(missing).catch(() => []);
  const have = new Set(EVENTS.map((e) => e.id));
  const add = list.filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.dateFrom || "")).map(asLineupEvent).filter((e) => !have.has(e.id));
  EVENTS.push(...add);
    keySavedPicks();
  return add.length;
}

/** Adds what the account has (and this browser doesn't) to this browser's copy. Returns true if anything was added. */
function pull(srv) {
  const real = realBy(), byId = new Map([...real.values()].map((e) => [e.eventId, e]));
  applying = true;
  try {
    const places = read(PLACES, []);
    const have = (e, list) => places.some((p) => p.src === e.id && p.list === list);
    let changed = false;
    for (const [id, kind] of srv.reactions) {
      const e = byId.get(id); if (!e) continue;
      const mineKind = places.find((p) => p.src === e.id && REACTION_OF[p.list]);
      if (mineKind) continue; // this browser already has a pick for it; the next push settles any difference
      places.unshift({ id: rid(), title: e.title, area: e.area, list: LIST_OF[kind], src: e.id }); changed = true;
    }
    for (const id of srv.going) { const e = byId.get(id); if (e && !have(e, "going")) { places.unshift({ id: rid(), title: e.title, area: e.area, list: "going", src: e.id }); changed = true; } }
    if (changed) write(PLACES, places);
    const att = read(ATT, []);
    let attChanged = false;
    for (const [id, a] of srv.attended) { const e = byId.get(id); if (e && !att.some((x) => x.ref === e.id)) { att.unshift({ ref: e.id, mood: MOOD_DOWN[a.mood] || "like", note: a.note || "", at: ms(a.at) }); attChanged = true; } }
    if (attChanged) write(ATT, att);
    const fol = read(FOLLOW, []), set = new Set(fol.map((h) => String(h).toLowerCase()));
    const add = [...srv.follows].filter((h) => !set.has("@" + h));
    if (add.length) write(FOLLOW, [...fol, ...add.map((h) => "@" + h)]);
    return changed || attChanged || add.length > 0;
  } finally { applying = false; }
}

let busy = false, again = false, pulledFor = null, timer;
/** Reads the account's copy, brings it in, and sends the differences back. Safe to call any time; does nothing when signed out. */
export async function syncActivity({ pullFirst = false } = {}) {
  if (!apiReady()) return false;
  if (busy) { again = true; return false; } // a save made while a sync runs is sent right after it
  busy = true;
  try {
    const s = await currentSession().catch(() => null);
    if (!s) { pulledFor = null; return false; }
    const srv = await theirs(s); if (!srv) return false;
    const addedEvents = await addPastEvents(srv);
    // picks and follows left here by a different account are dropped first, so they are never copied onto this one
    if (savedUserId() !== s.user.id) { again = true; return false; } // the account changed while we were reading: start over
    const owner = read(OWNER, "");
    if (!owner) { dropUnowned(); try { localStorage.removeItem(SYNCED); } catch { /* storage blocked */ } } // saved before anyone was recorded as its owner: it could be anyone's, so it never goes onto this account
    if (owner && owner !== s.user.id) [PLACES, FOLLOW, ATT, SYNCED].forEach((k) => { try { localStorage.removeItem(k); } catch { /* storage blocked: nothing was kept */ } });
    if (owner !== s.user.id) write(OWNER, s.user.id);
    // the first sync for an account always brings its copy in first, so this browser never wipes what the account already has
    // what was brought in shows straight away: the open screen is redrawn (spontys.js), no need to move to another screen
    if (pullFirst || pulledFor !== s.user.id || !read(SYNCED, null)) { const got = pull(srv); pulledFor = s.user.id; if (got || addedEvents) window.dispatchEvent(new Event("pbj-activity-pulled")); }
    if (savedUserId() !== s.user.id) { again = true; return false; }
    await push(s, wanted(), srv);
    return true;
  } finally { busy = false; if (again) { again = false; setTimeout(() => syncActivity(), 0); } }
}

let started = false;
/** Start once the real events are known (they are what picks and "I went" refer to). Pulls now, then pushes shortly after every Spontys save. */
export function startActivitySync() {
  if (started) return;
  started = true;
  syncActivity({ pullFirst: true });
  window.addEventListener("pbj-sponty-write", (e) => {
    if (applying || ![PLACES, FOLLOW, ATT].includes(e.detail)) return;
    clearTimeout(timer); timer = setTimeout(() => syncActivity(), 1500);
  });
  // Signing in or out (here or in another tab) starts over: the next account's copy is brought in before anything is sent
  window.addEventListener("pbj-signout", () => { pulledFor = null; clearTimeout(timer); });
  window.addEventListener("storage", (e) => { if (e.key && e.key.endsWith("-auth-token")) { clearTimeout(timer); timer = setTimeout(() => syncActivity(), 800); } });
}
