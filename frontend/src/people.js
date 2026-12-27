// People the app knows about on this visit, filled from the server (real hosts and members), plus the badge and type names.
//
// Badges are what a person calls themselves. The first three are for hosts, the last two for everyone else:
//   exclusive  PBJ Select Host      pro  Professional Host      newbie  Newbie Host
//   sponty     Sponty Planner          vibes  Here For The Vibes (a user who browses and joins)
import { findByKey, keyOf } from "./spontysStore.js";
import { EVENTS } from "./eventsData.js";
import { today } from "./assistant.js";

/** What a profile is. Free to pick: no approval. (Only the PBJ Select Host badge is checked by the team.) */
export const ACCOUNT_TYPES = {
  person: { label: "Person", blurb: "Just you." },
  venue: { label: "Venue", blurb: "A place that hosts events." },
  brand: { label: "Brand", blurb: "A business, label or studio." },
  sponsor: { label: "Sponsor", blurb: "Backs events they believe in." },
  community: { label: "Community", blurb: "A group that meets up often." },
};
export const TYPE_ORDER = ["person", "venue", "brand", "sponsor", "community"];

export const BADGES = {
  exclusive: { label: "PBJ Select Host", blurb: "Hand-picked by PBJ. A paid host at the top of the lineup." },
  pro: { label: "Professional Host", blurb: "Runs events for a living." },
  newbie: { label: "Newbie Host", blurb: "Just started hosting." },
  sponty: { label: "Sponty Planner", blurb: "Turns dull evenings into last-minute plans." },
  vibes: { label: "Here For The Vibes", blurb: "Here to browse, join and soak it all in." },
};
export const BADGE_ORDER = ["exclusive", "pro", "newbie", "sponty", "vibes"];
/** A badge name that is safe to use as a class: one of the five, or "" when it is anything else. */
export const badgeOf = (b) => (BADGE_ORDER.includes(b) ? b : "");

/** The made-up people this app used to ship with. They're gone, but browsers that visited earlier still hold them
 *  in saved follows and chat member lists, so those spots prune these handles. (If a real member ever registers one
 *  of these exact handles, an old visitor's stale follow of the sample person is dropped — acceptable.) */
export const SAMPLE_HANDLES = new Set(["@aarav.plans", "@boardgamekabir", "@bunmaskawalks", "@clayandchai", "@dev.snacks", "@meera_here", "@midnightshorts", "@nisha.out", "@openmicmasala", "@rohan.vibes", "@sketchandsip", "@sunsetsessions", "@vinylspin", "@zoya_walks"]);

const HOST_OF = {}; // event key (its id; the name for a sample) -> the @handle of the real host, set by addHost
export const PAST = []; // no made-up past events (the name stays: other screens look events up through it)
export const PEOPLE = [];
export const POSTS = []; // no made-up thread: posts come from the server

export const personBy = (h) => PEOPLE.find((p) => String(p.handle).toLowerCase() === String(h).toLowerCase());
/** A real host from the server: adds them to the people we know and ties the event to them, so their name opens their page. Counts and bio fill in from the server when the page opens. */
// Some server answers send the full date and time: show it as "Dec 2026". Text that is already short stays as it is.
export const joinedOn = (v) => (/^\d{4}-\d{2}/.test(v || "") ? new Date(v).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : v || "");

/** A real member (from the server) as one of PEOPLE, so their card and profile open like anyone else's. Returns them. */
export function addPerson(h) {
  if (!h?.handle) return null;
  const handle = "@" + h.handle;
  let pe = personBy(handle);
  if (!pe) { pe = { handle, name: h.full_name || h.name || h.handle, badge: badgeOf(h.badge), area: h.city && h.city !== "Mumbai" ? h.city : "", joined: joinedOn(h.joined), followers: 0, following: 0, bio: h.about || "", attended: [], real: true }; PEOPLE.push(pe); }
  if (h.avatar_url !== undefined) pe.photo = h.avatar_url || ""; // their latest picture, or none
  return pe;
}
export function addHost(eventKey, h) {
  if (!h?.handle) return "";
  const handle = "@" + h.handle;
  let pe = personBy(handle);
  if (!pe) PEOPLE.push(pe = { handle, name: h.name || h.handle, badge: badgeOf(h.badge), area: h.city && h.city !== "Mumbai" ? h.city : "", joined: h.joined || "", followers: 0, following: 0, bio: h.about || "", attended: [], real: true });
  if (h.avatar_url !== undefined) pe.photo = h.avatar_url || "";
  HOST_OF[eventKey] = handle;
  return handle;
}
export const isPast = (e) => (e.endDate || e.date) < today();
/** Find an event by a PAST id or an Events lineup title. */
export const byRef = (ref) => PAST.find((e) => e.id === ref) || findByKey(ref);
/** Everything a person hosted, newest first (past ones and the ones coming up). */
export const hostedOf = (p) => [...PAST.filter((e) => e.host === p.handle), ...EVENTS.filter((e) => HOST_OF[keyOf(e)] === p.handle).map((e) => ({ ...e, host: p.handle }))].sort((a, b) => b.date.localeCompare(a.date));
export const attendedOf = (p) => p.attended.map(byRef).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date));
export const hostOfEvent = (e) => HOST_OF[keyOf(e)];
