// A finished event is no longer in the lineup: this loads one by its id, for its own page.
import { EVENTS } from "./eventsData.js";
import { addHost } from "./people.js";
import { fetchEventsByIds, eventsOnline } from "./eventsStore.js";
import { asLineupEvent, loadRealEvents, fetchSignals } from "./realEvents.js";

const askedEvents = new Set();
/** A finished event opened straight from a link or a Gallery photo: loads it (and who hosted it). Resolves true when it was added. */
export async function loadPastEvent(id) {
  const eventId = String(id).replace(/^db-/, "");
  if (!eventsOnline() || askedEvents.has(eventId)) return false;
  askedEvents.add(eventId);
  try {
    await loadRealEvents();
    if (EVENTS.some((e) => e.eventId === eventId)) return true;
    const [row] = await fetchEventsByIds([eventId]);
    if (!row || !/^\d{4}-\d{2}-\d{2}$/.test(row.dateFrom || "")) return false;
    const e = asLineupEvent(row), sig = (await fetchSignals([eventId]))[eventId];
    e.hostBadge = sig?.badge || "";
    if (sig?.host) { const who = { ...sig.host, badge: e.hostBadge }; e.host = addHost(e.title, who); addHost(e.id, who); } // by name and by id
    if (!EVENTS.some((x) => x.id === e.id)) EVENTS.push(e);
    return true;
  } catch { askedEvents.delete(eventId); return false; }
}
