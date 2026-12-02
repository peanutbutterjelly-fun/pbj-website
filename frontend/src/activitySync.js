// Keeps what a signed-in person does in Spontys (follows, Love / Like / Curious picks, the "Going" list and "I went") in step with their account.
// The screens keep working from this browser's copy (spontysStore.js), so they stay instant. This file:
//   - pulls the account's copy in once the real events are known (what you did on another phone shows up here), and
//   - pushes your changes to the account a moment after you make them (every Spontys save announces itself in spontysStore.js).
// Only REAL things can be kept on the account: events hosts published, and people with a profile. The made-up sample events and people
// stay in this browser only (the server has no such rows, so it answers "not found" and they are left alone).
import { apiReady, currentSession, apiCall } from "./auth.js";
import { EVENTS } from "./eventsData.js";
import { PREFIX, read, write } from "./spontysStore.js";

const PLACES = PREFIX + "places", FOLLOW = PREFIX + "follow", ATT = PREFIX + "attended";
const OWNER = PREFIX + "activity-owner"; // whose picks and follows this browser holds
const REACTION_OF = { fav: "love", rec: "like", want: "curious" }, LIST_OF = { love: "fav", like: "rec", curious: "want" };
const MOOD_UP = { love: "loved", like: "good", meh: "okay" }, MOOD_DOWN = { loved: "love", good: "like", okay: "meh", meh: "meh" };
const GOING = "Going"; // the name of the account list that holds the events in your "Going" tile

const realBy = () => { const m = new Map(); for (const e of EVENTS) if (e.real && e.eventId) { m.set(e.title, e); m.set(e.id, e); } return m; };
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
  for (const [id, kind] of mine.reactions) if (srv.reactions.get(id) !== kind) jobs.push(quiet(apiCall(s, `/api/events/${encodeURIComponent(id)}/reaction`, { method: "PUT", body: { kind } })));
  for (const id of srv.reactions.keys()) if (!mine.reactions.has(id) && known.has(id)) jobs.push(quiet(apiCall(s, `/api/events/${encodeURIComponent(id)}/reaction`, { method: "DELETE" })));
  const addGoing = [...mine.going].filter((id) => !srv.going.has(id)), dropGoing = [...srv.going].filter((id) => !mine.going.has(id) && known.has(id));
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
  for (const id of srv.attended.keys()) if (!mine.attended.has(id) && known.has(id)) jobs.push(quiet(apiCall(s, `/api/events/${encodeURIComponent(id)}/attendance`, { method: "DELETE" })));
  for (const h of mine.follows) if (!srv.follows.has(h) && !notFound.has(h)) jobs.push(apiCall(s, `/api/people/${encodeURIComponent(h)}/follow`, { method: "PUT" }).catch((e) => { if (e.status === 404 || e.status === 422) notFound.add(h); }));
  for (const h of srv.follows) if (!mine.follows.has(h)) jobs.push(quiet(apiCall(s, `/api/people/${encodeURIComponent(h)}/follow`, { method: "DELETE" })));
  await Promise.all(jobs);
}

/** Adds what the account has (and this browser doesn't) to this browser's copy. */
function pull(srv) {
  const real = realBy(), byId = new Map([...real.values()].map((e) => [e.eventId, e]));
  applying = true;
  try {
    const places = read(PLACES, []);
    const have = (e, list) => places.some((p) => p.src === e.title && p.list === list);
    let changed = false;
    for (const [id, kind] of srv.reactions) {
      const e = byId.get(id); if (!e) continue;
      const mineKind = places.find((p) => p.src === e.title && REACTION_OF[p.list]);
      if (mineKind) continue; // this browser already has a pick for it; the next push settles any difference
      places.unshift({ id: rid(), title: e.title, area: e.area, list: LIST_OF[kind], src: e.title }); changed = true;
    }
    for (const id of srv.going) { const e = byId.get(id); if (e && !have(e, "going")) { places.unshift({ id: rid(), title: e.title, area: e.area, list: "going", src: e.title }); changed = true; } }
    if (changed) write(PLACES, places);
    const att = read(ATT, []);
    let attChanged = false;
    for (const [id, a] of srv.attended) { const e = byId.get(id); if (e && !att.some((x) => x.ref === e.id)) { att.unshift({ ref: e.id, mood: MOOD_DOWN[a.mood] || "like", note: a.note || "", at: ms(a.at) }); attChanged = true; } }
    if (attChanged) write(ATT, att);
    const fol = read(FOLLOW, []), set = new Set(fol.map((h) => String(h).toLowerCase()));
    const add = [...srv.follows].filter((h) => !set.has("@" + h));
    if (add.length) write(FOLLOW, [...fol, ...add.map((h) => "@" + h)]);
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
    // picks and follows left here by a different account are dropped first, so they are never copied onto this one
    const owner = read(OWNER, "");
    if (owner && owner !== s.user.id) [PLACES, FOLLOW, ATT].forEach((k) => { try { localStorage.removeItem(k); } catch { /* storage blocked: nothing was kept */ } });
    if (owner !== s.user.id) write(OWNER, s.user.id);
    // the first sync for an account always brings its copy in first, so this browser never wipes what the account already has
    if (pullFirst || pulledFor !== s.user.id) { pull(srv); pulledFor = s.user.id; }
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
