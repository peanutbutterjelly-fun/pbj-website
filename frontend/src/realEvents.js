// Hosts' published events from the database, shown in the Spontys app next to the hand-picked lineup (issue #29).
// Spontys reads one list of events everywhere (For you, Ask FUN, the event screen, profiles), the `EVENTS` array in eventsData.js.
// So when the Spontys page opens, the published events are fetched once, turned into the same shape as a lineup event, and added
// to that list. Every screen then shows them without knowing where they came from.
// They carry `real: true` and a `link` to their own public page (/e/<name>-<id>), where tickets are bought.
import { keySavedPicks } from "./spontysStore.js";
import { EVENTS } from "./eventsData.js";
import { addHost } from "./people.js";
import { fetchListedEvents, fetchEventsByIds, safeImg, eventPath, eventsOnline, locationHidden } from "./eventsStore.js";
import { guestPays, rupees } from "./gst.js";

// The lineup's little picture (and its colour) from the dashboard's category, by keyword
const KIND_BY_WORD = [
  [/music|gig|jazz|band|concert|dj|singing/i, "music"], [/comedy|stand.?up|open mic/i, "comedy"], [/film|cinema|movie|screening/i, "film"],
  [/food|dinner|brunch|supper|tasting|cook/i, "food"], [/art|paint|sketch|craft|print|pottery|clay/i, "art"], [/game|quiz|board/i, "games"],
  [/vinyl|record/i, "vinyl"], [/walk|trek|run|cycle|outdoor|hike/i, "outdoors"], [/market|flea|pop.?up|bazaar/i, "market"],
];
const PAPERS = ["sun", "jam", "cream", "peanut", "brown"];
const kindOf = (e) => (KIND_BY_WORD.find(([re]) => re.test(`${e.category || ""} ${(e.subs || []).join(" ")} ${e.title || ""}`)) || [null, "workshop"])[1];
const clock = (t) => { const h = Number(t?.h), m = String(t?.m ?? "00").padStart(2, "0"); return t?.h !== "" && Number.isFinite(h) ? `${h % 12 || 12}:${m} ${h >= 12 ? "PM" : "AM"}` : ""; };
// The host's description as plain text. DOMParser builds an inert document (nothing in it loads or runs), unlike a page element.
const plain = (html) => (new DOMParser().parseFromString(String(html || ""), "text/html").body.textContent || "").replace(/\s+/g, " ").trim();
const short = (s, n = 160) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s);

// The whole description for the event screen: plain text too, but each paragraph and list point keeps its own line
const paragraphs = (html) => {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  doc.querySelectorAll("script, style").forEach((n) => n.remove());
  doc.querySelectorAll("li").forEach((n) => n.prepend("• "));
  doc.querySelectorAll("p, div, li, h1, h2, h3, h4, blockquote, br").forEach((n) => n.after("\n"));
  return (doc.body.textContent || "").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
};

/** One dashboard event in the shape of a lineup event. */
export function asLineupEvent(e) {
  const prices = (e.tickets || []).filter((t) => t.enabled !== false && t.status !== "Sold Out").map((t) => (t.paid ? guestPays(t) : 0));
  const low = prices.length ? Math.min(...prices) : 0;
  const hidePlace = locationHidden(e); // the host chose to share the exact place only with guests
  // the exact place, only once the venue is decided and public: the same rule as the full event page
  const open = e.venueStatus === "Decided" && !!e.venue && !hidePlace, lat = Number(e.venueLat), lon = Number(e.venueLon);
  const geo = open && e.venueLat != null && e.venueLon != null && Number.isFinite(lat) && Number.isFinite(lon) ? [lat, lon] : null;
  const dest = geo ? geo.join(",") : [e.venue, e.venueAddress].filter(Boolean).join(", ");
  const photo = safeImg((e.images || []).filter(Boolean)[0]);
  let h = 0; for (const c of String(e.id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return {
    id: "db-" + e.id, real: true, eventId: e.id, type: e.type || "open", // what the host picked: guestlist (Sponty plan), exclusive or open
    listedAt: Date.parse(e.listedAt) || 0,
    title: e.title || "Untitled event",
    kind: kindOf(e), category: e.category || "Event",
    date: e.dateFrom, endDate: e.dateTo || e.dateFrom, time: clock(e.start),
    area: e.venueStatus === "Decided" && e.venue && !hidePlace ? e.venue : e.city || "Mumbai",
    venue: hidePlace ? "" : e.venue || "",
    price: low ? rupees(Math.round(low)) : "Free",
    blurb: short(plain(e.description)),
    details: paragraphs(e.description),
    html: e.description || "", // the same with the host's colours and bold; cleaned before it's shown
    endTime: e.showEnd ? clock(e.end) : "",
    place: open ? { name: e.venue, address: e.venueAddress || "", directions: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}` } : null,
    geo, // where the map pins it
    link: eventPath(e),
    paper: PAPERS[h % PAPERS.length],
    photos: photo ? [photo] : [],
    hostName: (e.organizers || []).map((o) => o.holder).filter(Boolean)[0] || "",
  };
}

let loaded;
/** Each event's host badge and how much people did around it lately (the server sends one number). Never fails: without it, those options simply find nothing. */
export async function fetchSignals(ids) {
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  if (!base || !ids.length) return {};
  try {
    const res = await fetch(`${base}/api/event-signals?ids=${ids.slice(0, 50).map(encodeURIComponent).join(",")}`, { signal: AbortSignal.timeout(3000) });
    return res.ok ? await res.json() : {};
  } catch { return {}; }
}
/** Adds hosts' published events to the lineup once per page. Never fails: without a connection, Spontys shows the lineup alone. */
export function loadRealEvents({ timeoutMs = 15000 } = {}) {
  if (!eventsOnline()) return Promise.resolve(0);
  return (loaded ??= Promise.race([
    fetchListedEvents().catch(() => []),
    new Promise((resolve) => setTimeout(() => resolve([]), timeoutMs)),
  ]).then(async (list) => {
    const have = new Set(EVENTS.map((e) => e.id));
    const add = list.filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.dateFrom || "")).map(asLineupEvent).filter((e) => !have.has(e.id));
    const sig = await fetchSignals(add.map((e) => e.eventId));
    add.forEach((e) => { e.hostBadge = sig[e.eventId]?.badge || ""; e.heat = sig[e.eventId]?.heat || 0;
      const h = sig[e.eventId]?.host; if (h) e.host = addHost(e.id, { ...h, badge: e.hostBadge }); }); // for the Exclusive, Sponty and Trending options
    EVENTS.push(...add);
    keySavedPicks();
    return add.length;
  }));
}

const askedHosts = new Set();
/** The lineup only holds what is still to come. This adds a host's finished events, so they stay on their Hosted tab and their
 *  page still opens. Resolves to how many were added (0 when already asked). Never fails: without the server, nothing changes. */
export async function loadHosted(handle) {
  const h = String(handle || "").replace(/^@/, "").toLowerCase(), base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  if (!h || !base || !eventsOnline() || askedHosts.has(h)) return 0;
  askedHosts.add(h);
  try {
    await loadRealEvents();
    const res = await fetch(`${base}/api/people/${encodeURIComponent(h)}/hosted`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`hosted-${res.status}`); // forget we asked, so a later visit tries again
    const data = await res.json();
    if (!data?.events?.length) return 0;
    const have = new Set(EVENTS.filter((e) => e.real).map((e) => e.eventId));
    const rows = await fetchEventsByIds(data.events.filter((id) => !have.has(id)));
    const add = rows.filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.dateFrom || "")).map(asLineupEvent).filter((e) => !EVENTS.some((x) => x.id === e.id));
    add.forEach((e) => { e.hostBadge = data.host.badge || ""; e.host = addHost(e.id, data.host); }); // by id only: two events can share a name
    let claimed = 0; // already in the lineup, but its host never arrived
    for (const e of EVENTS) if (e.real && !e.host && data.events.includes(e.eventId)) { e.hostBadge = data.host.badge || ""; e.host = addHost(e.id, data.host); claimed++; }
    EVENTS.push(...add);
    return add.length + claimed;
  } catch { askedHosts.delete(h); return 0; }
}
