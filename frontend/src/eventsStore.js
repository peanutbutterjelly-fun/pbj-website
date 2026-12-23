// Events in the database (see supabase/migrations/…_events.sql).
// Each event is split in two before saving:
//   public half  (events table): everything guests see. Organizers keep only their name here.
//   private half (event_private table): organizers' bank, PAN, GST, email and phone, and discount coupons. Only the host can read it.
// Guests' pages read listed events with a plain web request (no sign-in library), so they stay light.
import { client } from "./auth.js";
import { uploadImage } from "./images.js";

const SB_URL = (import.meta.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const STATUSES = ["draft", "published", "coming", "soldout", "cancelled"];
export const LISTED = ["published", "coming", "soldout"]; // shown on the Events page (cancelled ones stay reachable by link only)
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : null);
export const isoToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

// The last day anything happens: the event's own last date, or its latest repeat slot
// (a postponed event with no new date yet has no last day, so it never counts as over)
export const lastDayOf = (e) => e.postponed ? "" : [e.dateTo || e.dateFrom, ...(e.repeat?.on ? e.repeat.slots || [] : []).filter((t) => t && t.from).map((t) => t.to || t.from)].filter(Boolean).sort().pop() || "";

export const eventsOnline = () => Boolean(SB_URL && KEY);

// The exact place of an event whose host chose "share the location after booking" (and every women-only event).
// It goes in the private half, and only the host and ticket holders get it back (the database also moves it there on its own).
export const VENUE_FIELDS = ["venue", "venueAddress", "venueLat", "venueLon"];
export const locationHidden = (e) => !!(e.womenOnly || e.hideLocation);

// One dashboard event -> the two rows saved in the database
export function splitEvent(e) {
  const { organizers = [], coupons, ...rest } = e;
  let venue = null;
  if (locationHidden(e)) {
    venue = {};
    for (const k of VENUE_FIELDS) { if (rest[k] != null && rest[k] !== "") venue[k] = rest[k]; delete rest[k]; }
  }
  return {
    row: {
      id: e.id,
      status: STATUSES.includes(e.status) ? e.status : "draft",
      starts_on: e.postponed ? null : day(e.dateFrom),
      ends_on: day(lastDayOf(e)),
      data: { ...rest, organizers: organizers.map((o) => ({ holder: o.holder || "", ...(o.pbj ? { pbj: o.pbj } : {}) })) },
    },
    priv: { event_id: e.id, data: { organizers, ...(coupons ? { coupons } : {}), ...(venue ? { venue } : {}) } },
  };
}

// Photo links come from other people now, so only plain https addresses are kept (nothing that could break out of the page's HTML)
// (our own storage address is allowed too, which is plain http on a local copy of Supabase)
export const safeImg = (u) => (typeof u === "string" && /^[^\s'"()<>\\&;#]+$/.test(u) && (u.startsWith("https://") || (SB_URL && u.startsWith(`${SB_URL}/storage/v1/object/public/`))) ? u : "");
const list = (v) => (Array.isArray(v) ? v : []);

// ...and back again
function joinEvent(row, priv) {
  const e = { ...(row.data && typeof row.data === "object" ? row.data : {}), id: row.id, status: row.status };
  delete e.mine; // only fetchEvent decides that, from who's signed in
  if (row.reviewed_at || row.created_at) Object.defineProperty(e, "listedAt", { value: row.reviewed_at || row.created_at, enumerable: false }); // when it went public; never saved back with the event
  e.images = list(e.images).map(safeImg).filter(Boolean); // (a picture that never got a web link would show as a blank cover)
  for (const k of ["artists", "partners"]) e[k] = list(e[k]).map((p) => ({ ...p, logo: safeImg(p?.logo) }));
  if (priv) {
    e.organizers = priv.organizers || [];
    if (priv.coupons) e.coupons = priv.coupons;
    if (priv.venue && typeof priv.venue === "object") for (const k of VENUE_FIELDS) if (priv.venue[k] != null) e[k] = priv.venue[k];
  }
  return e;
}

// The same, read as the signed-in person: a ticket holder or host also sees their own event when it is no longer public
export async function fetchMyChatEvents(ids) {
  const good = [...new Set((ids || []).filter((id) => typeof id === "string" && EVENT_ID.test(id)))].slice(0, 200);
  if (!eventsOnline() || !good.length) return [];
  const sb = await client();
  const { data, error } = await sb.from("events").select("id, status, data").in("id", good);
  if (error) throw error;
  return data.map((r) => joinEvent(r));
}

// ---- for the host (signed in) ----

export async function loadMyEvents(session) {
  const sb = await client();
  const [ev, pv] = await Promise.all([
    sb.from("events").select("id, status, data, created_at").eq("host_id", session.user.id).order("created_at", { ascending: false }),
    sb.from("event_private").select("event_id, data").eq("host_id", session.user.id),
  ]);
  if (ev.error) throw ev.error;
  if (pv.error) throw pv.error;
  const privs = new Map(pv.data.map((p) => [p.event_id, p.data]));
  const events = ev.data.map((r) => joinEvent(r, privs.get(r.id)));
  events.missingPrivate = new Set(ev.data.filter((r) => !privs.has(r.id)).map((r) => r.id)); // saves that stopped halfway
  return events;
}

export async function saveEvents(list) {
  if (!list.length) return;
  const sb = await client();
  const parts = list.map(splitEvent);
  const a = await sb.from("events").upsert(parts.map((p) => p.row));
  if (a.error) throw a.error;
  const b = await sb.from("event_private").upsert(parts.map((p) => p.priv));
  if (b.error) throw b.error;
}

export async function deleteEvents(ids) {
  if (!ids.length) return;
  const sb = await client();
  const { error } = await sb.from("events").delete().in("id", ids); // the private half goes with it
  if (error) throw error;
}

// Events made before accounts existed hold their photos inline. Upload those and swap in the web links.
export async function liftInlineImages(session, value, uploaded = []) {
  const up = async (dataUrl) => { const url = await uploadImage(session, await (await fetch(dataUrl)).blob(), "events"); uploaded.push(url); return url; };
  if (typeof value === "string") {
    if (value.startsWith("data:image/")) return up(value);
    if (!value.includes("data:image/")) return value;
    let out = value;
    for (const m of new Set(value.match(/data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+/g) || [])) out = out.split(m).join(await up(m));
    return out;
  }
  if (Array.isArray(value)) { const out = []; for (const v of value) out.push(await liftInlineImages(session, v, uploaded)); return out; }
  if (value && typeof value === "object") { const out = {}; for (const [k, v] of Object.entries(value)) out[k] = await liftInlineImages(session, v, uploaded); return out; }
  return value;
}

// ---- for guests (no sign-in needed) ----

/** A plain public read of another table (e.g. `featured`), with the website key. Throws when the request fails. */
export async function restTable(table, query) {
  const res = await fetch(`${SB_URL}/rest/v1/${table}?${query}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
  if (!res.ok) throw new Error(`${table}-${res.status}`);
  return res.json();
}

async function rest(query) {
  const res = await fetch(`${SB_URL}/rest/v1/events?${query}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
  if (!res.ok) throw new Error(`events-${res.status}`);
  return (await res.json()).map((r) => joinEvent(r));
}

// Published events whose last day hasn't passed, soonest first
export async function fetchListedEvents() {
  if (!eventsOnline()) return [];
  return rest(`select=id,status,data,created_at,reviewed_at&status=in.(${LISTED.join(",")})&ends_on=gte.${isoToday()}&order=starts_on.asc&limit=200`);
}

// Several events by their ids, past ones too (for "I went" on another device). Same public read as one event below.
// Only real event ids go into the filter (the database allows nothing else); anything odd is dropped.
const EVENT_ID = /^[a-z0-9-]{3,40}$/;
export async function fetchEventsByIds(ids) {
  const good = [...new Set((ids || []).filter((id) => typeof id === "string" && EVENT_ID.test(id)))].slice(0, 200);
  if (!eventsOnline() || !good.length) return [];
  return rest(`select=id,status,data&id=in.(${good.map((id) => `"${id}"`).join(",")})&limit=200`);
}

// One event by its id: anyone sees it once it's listed. The host also sees their own draft (when `session` is given).
export async function fetchEvent(id, session = null) {
  if (!eventsOnline() || !id) return null;
  if (session) {
    const sb = await client();
    const { data, error } = await sb.from("events").select("id, status, data, host_id").eq("id", id).maybeSingle();
    if (error) throw error;
    return data ? { ...joinEvent(data), mine: data.host_id === session.user.id } : null;
  }
  return (await rest(`select=id,status,data&id=eq.${encodeURIComponent(id)}&limit=1`))[0] || null;
}

// ---- Event addresses: /e/<name>-<id> ----
// The name part is only for people (and it can change with the title); the id at the end is what finds the event.
const slugOf = (title) => String(title || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
export const eventPath = (e) => { const s = slugOf(e.title); return `/e/${s ? `${s}-` : ""}${encodeURIComponent(e.id)}`; };
// The event id from an address like /e/sunday-linocut-social-e1x2y3 (or the older /event.html?id=e1x2y3)
export function eventIdFromUrl(loc = location) {
  const m = loc.pathname.match(/^\/e\/([^/]+?)\/?$/);
  if (m) return decodeURIComponent(m[1]).split("-").pop() || null;
  return new URLSearchParams(loc.search).get("id");
}

// The exact place of a hidden-location event, for its host or a guest with a ticket (null for anyone else)
const API = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
export async function fetchVenue(id, session) {
  if (!API || !session || !id) return null;
  const res = await fetch(`${API}/api/events/${encodeURIComponent(id)}/venue`, { headers: { Authorization: `Bearer ${session.access_token}` } });
  if (!res.ok) return null;
  const v = await res.json();
  const out = {};
  for (const k of VENUE_FIELDS) if (v && v[k] != null && v[k] !== "") out[k] = v[k];
  return Object.keys(out).length ? out : null;
}

// Every date that moves with an event when its host picks a new first day: its range, repeat slots and fixed sales cut-offs
export function moveEvent(e, newFrom) {
  const days = Math.round((Date.parse(`${newFrom}T00:00:00Z`) - Date.parse(`${e.dateFrom}T00:00:00Z`)) / 864e5);
  const by = (v) => (day(v) ? new Date(Date.parse(`${v}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10) : v);
  e.dateFrom = newFrom;
  e.dateTo = by(e.dateTo) || newFrom;
  (e.repeat?.slots || []).forEach((t) => { t.from = by(t.from); t.to = by(t.to); });
  (e.tickets || []).forEach((t) => {
    if (t.saleEnd?.mode !== "custom") return; // the others are counted from the start time, so they follow by themselves
    t.saleEnd.date = by(t.saleEnd.date);
    if (t.saleEndAt) t.saleEndAt = by(t.saleEndAt.slice(0, 10)) + t.saleEndAt.slice(10);
  });
}
