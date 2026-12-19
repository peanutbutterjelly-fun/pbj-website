// The thread from a plan's RSVP button to a finished account.
// When someone signed out (or without a name yet) taps "I'm in", what they wanted is remembered here,
// they go through sign-in and the basic-info step, and then the join is finished for them — no hunting
// for the button again. The memory lives in this browser and goes stale after two days.
import { PREFIX, read, write } from "./spontysStore.js";

const KEY = PREFIX + "after-signin";

/** Remember what they were joining: { ev } (a real event/plan id) or { post } (a sample plan post id), plus hash, the screen to come back to. */
export const rememberJoin = (want) => write(KEY, { ...want, at: Date.now() });

/** The join still waiting to be finished, or null. */
export const pendingJoin = () => {
  const v = read(KEY, null);
  return v && Date.now() - (v.at || 0) < 48 * 3600 * 1000 ? v : null;
};

export const clearJoin = () => write(KEY, null);
