// PB&J's picks from the back office (the `featured` table): "What you missed" highlights and "Lists for you".
// Anyone may read the picks that are switched on; only staff can change them (see supabase/migrations/…_admin.sql).
// Like realEvents.js this never fails: without a connection the picks stay unknown and Spontys keeps showing its sample ones.
import { restTable, eventsOnline } from "./eventsStore.js";

let picks = null; // null until loaded (or when there is no connection), then the live picks in the staff's order
let loaded;
export const picksLoaded = () => picks !== null;
export const livePicks = (kind) => (picks || []).filter((p) => p.kind === kind);

export function loadFeatured({ timeoutMs = 4000 } = {}) {
  if (!eventsOnline()) return Promise.resolve(false);
  return (loaded ??= Promise.race([
    restTable("featured", "select=id,kind,title,subtitle,query,event_ids,position&live=eq.true&order=position.asc&limit=60").catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]).then((rows) => { picks = Array.isArray(rows) ? rows : null; return picks !== null; }));
}
