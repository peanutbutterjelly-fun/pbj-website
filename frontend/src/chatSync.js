// Real tickets and group chats for the Spontys app: talks to the server (backend/app/api/routes/events.py, mine.py, chats.py)
// and keeps this browser's copy of the person's chats (chats.js) in step with it.
//   - the person's chats are read from the server when For you opens, every 2 minutes while the page is showing (a safety net: live delivery is the normal way), and when the tab is focused again
//   - taking a ticket, giving it back and reading a chat go to the server
//   - a host's update (from the dashboard) is posted to the event's real chat
// Without an account or a connection nothing here fails loudly: the screens keep what they have.
import { PROFILE_FIRST, PROFILE_FULL, finishProfile } from "./profileFirst.js";
import { apiReady, currentSession, apiCall, savedUserId } from "./auth.js";
import { qrSvg } from "./qr.js";
import { safeImg, keySavedPicks } from "./spontysStore.js";
import { EVENTS } from "./eventsData.js";
import { fetchEventsByIds, isoToday } from "./eventsStore.js";
import { asLineupEvent } from "./realEvents.js";
import { mergeServerChats, mergeServerRequests, mergeServerGuests, mergeServerHistory, restoreCheckIn, setNotifications, setHidden, notifications, hooks, chatById } from "./chats.js";

const ms = (t) => { const n = Date.parse(t); return Number.isFinite(n) ? n : 0; };
const at = (h) => (h ? "@" + String(h).replace(/^@/, "") : "@host");

/** The code for the door: only for an event you're going to. A Sponty plan has no ticket; the planner ticks people off by name. */
const doorCode = (t) => (t?.status === "going" && t.event_type && t.event_type !== "guestlist" && t.event_status !== "cancelled" ? t.code || "" : "");

/** The server's messages, quick questions and doubts, in the shape chats.js keeps. The server has already left out
 *  whatever this person may not see; counts arrive as numbers, so they become nameless answers the screens can count. */
export function toLocalTalk(c) {
  const host = at(c.host_handle);
  const questions = (c.questions || []).map((q) => {
    const answers = {};
    if (q.answers) q.answers.forEach((a) => { answers[at(a.handle)] = { option: "o" + a.choice, note: a.note || "" }; });
    else {
      if (q.mine) answers.me = { option: "o" + q.mine.choice, note: q.mine.note || "" };
      (q.counts || []).forEach((n, i) => { for (let k = q.mine?.choice === i ? 1 : 0; k < n; k++) answers[`x${i}-${k}`] = { option: "o" + i, note: "" }; });
    }
    return { id: "sq" + q.id, text: q.text, options: q.options.map((label, i) => ({ id: "o" + i, label })), allowNote: q.allow_note, status: q.open ? "open" : "closed", at: ms(q.created_at), answers };
  });
  const doubts = (c.doubts || []).map((d) => ({ id: "sd" + d.id, from: d.mine ? "me" : at(d.handle), text: d.text, at: ms(d.created_at), status: d.status }));
  const text = new Map((c.questions || []).map((q) => [q.id, q.text]));
  const messages = (c.messages || []).map((m) => ({
    id: "s" + m.id, serverId: m.id, at: ms(m.created_at), from: m.sender_handle ? at(m.sender_handle) : host, photo: m.sender_avatar || "",
    ...(m.question_id ? { role: "question", qid: "sq" + m.question_id, text: text.get(m.question_id) || m.body }
      : { role: m.kind === "system" ? "system" : "update", text: m.body, ...(m.from_doubts ? { fromDoubts: true } : {}) }),
  }));
  return { questions, doubts, messages };
}

/** One chat from the server (GET /api/chats/<id>), plus its event's dates and city (from /api/me/tickets), in the shape chats.js keeps. */
export function toLocalChat(c, ticket = {}) {
  const hostHandle = at(c.host_handle), host = { handle: hostHandle, name: c.host_name || "The host", photo: c.host_avatar || "" };
  const end = ticket.ends_on || ticket.starts_on || "";
  return {
    id: "s:" + c.id, server: true, serverId: c.id, eventId: c.event_id, kind: "event",
    runByMe: c.myRole === "host", // my own event's chat: shown under "Your events", never counted as unread for me
    ref: c.title, title: c.title, area: ticket.city || "", when: ticket.starts_on || "", endsOn: end ? String(end).slice(0, 10) : "",
    cancelled: c.event_status === "cancelled", readAt: ms(c.last_read_at), code: doorCode(ticket),
    host, hidden: c.hidden !== false, count: Math.max(1, (Number(c.members) || 0) - 1), // the server counts the host too
    members: [{ handle: "me", name: "You" }, ...(c.people || []).map((p, i) => ({ handle: "going" + i, name: p.name }))],
    audience: [{ type: "member" }], ...toLocalTalk(c),
  };
}

/** GET /api/me/notifications -> what the bell and Messages draw. A planner's notes open the dashboard, a guest's open the event, and
 *  "@x posted" opens that post on its author's profile. event_id stays on the item so a "you're in" note can open the
 *  event's group chat once that chat has arrived (spontysChats.js looks it up when it draws the page). */
export function toLocalNotifications(n) {
  const list = n?.notifications || [];
  return {
    unread: Number(n?.unread) || 0, // everything unread, including older ones not loaded yet
    items: list.map((x) => ({
      id: x.id, kind: x.kind, title: x.body, body: x.event_title || "", read_at: x.read_at, created_at: x.created_at, event_id: x.event_id || null,
      face: safeImg(x.actor_avatar || ""), // the picture of whoever did it (asked to join, commented, posted); "" when nobody did
      photo: safeImg(x.event_photo || ""), // the event's first photo, for notes nobody did (you're in, reminders, alerts)
      link: x.post_id && x.post_handle ? `#/u/${encodeURIComponent(x.post_handle)}?post=${encodeURIComponent(x.post_id)}`
        : x.kind === "doubt" && x.event_id ? `/dashboard.html#/event/${x.event_id}/doubts`
        : x.kind === "requested" || x.kind === "joined" ? (x.event_id ? `/dashboard.html#/event/${x.event_id}/requests` : "/dashboard.html")
        : x.event_id && x.kind !== "cancelled" ? `#/e/db-${x.event_id}${x.kind === "comment" ? `?c=${x.comment_id || 1}` : ""}` : "#/notifications", // a comment note scrolls to that comment (c=1: just to the comments); a cancelled event has no page to open
    })),
  };
}

const PAGE = 100; // how many notifications come in one read
let noOlder = false; // the oldest one has been reached
/** The newest page, plus the older ones already loaded (or pushed off the page by newer ones). */
function showNotifications(n) {
  const page = toLocalNotifications(n), full = page.items.length >= PAGE;
  const oldest = full ? page.items[page.items.length - 1].id : 0;
  const kept = full ? notifications().items.filter((x) => x.id < oldest) : [];
  setNotifications({ unread: page.unread, items: [...page.items, ...kept], more: full && !noOlder });
}
/** Loads the next older page. Resolves false when it couldn't. */
export async function loadOlderNotifications() {
  const asked = epoch, have = notifications(), oldest = have.items[have.items.length - 1]?.id;
  if (!oldest) return true;
  try {
    const s = await currentSession();
    if (!s) return false;
    const n = await apiCall(s, `/api/me/notifications?limit=${PAGE}&before=${oldest}`);
    if (asked !== epoch) return true; // the account changed meanwhile
    const next = toLocalNotifications(n).items.filter((x) => x.id < oldest);
    noOlder = next.length < PAGE;
    const now = notifications();
    setNotifications({ unread: Number(n.unread) || 0, items: [...now.items, ...next], more: !noOlder });
    return true;
  } catch { return false; }
}

let chatMeta = new Map(); // chat id -> { meta, at }: the listing fingerprint its stored copy was fetched at, and when
const CHAT_CACHE_MS = 10 * 60 * 1000; // a few things don't move the fingerprint (a member hiding their name, a withdrawn update): cap how long a copy is trusted
let running = false, again = false;
let epoch = 0, account = ""; // epoch moves on when someone signs out or the account changes: answers asked for before that are thrown away
/** Nothing of the last account stays in memory or on screen. */
function forgetAccount() { epoch++; account = ""; noOlder = false; chatMeta = new Map(); mergeServerChats([]); setNotifications(null); }
/** Reads the person's chats from the server. Resolves true when it worked, false when signed out, offline or the server said no. */
export async function syncServerChats() {
  if (!apiReady()) return false;
  if (running) { again = true; return false; }
  running = true;
  const asked = epoch;
  try {
    const session = await currentSession();
    if (!session) { mergeServerChats([]); setNotifications(null); return false; } // signed out: nothing of someone else's stays behind
    const stale = () => asked !== epoch || savedUserId() !== session.user.id;
    if (account && account !== session.user.id) chatMeta = new Map(); // another account: nothing of the old one's is "already fetched"
    account = session.user.id;
    const [chats, tickets] = await Promise.all([apiCall(session, "/api/me/chats"), apiCall(session, "/api/me/tickets")]);
    const byEvent = new Map(tickets.map((t) => [t.event_id, t]));
    const gotPast = await addPastTicketed(tickets);
    // a chat you run as the host is run from the dashboard; here it appears under "Your events", read the way members read it.
    // The full thread is fetched only for chats whose listing row moved since the last sync (new message, unread count,
    // member count, title, my ticket); the rest keep the copy already stored, so a poll with nothing new costs no chat reads.
    const next = new Map();
    const locals = await Promise.all(chats.map(async (c) => {
      const t = byEvent.get(c.event_id) || {};
      const meta = [c.last_at, c.unread, c.members, c.title, c.role, t.status, t.code, t.starts_on, t.ends_on].join("|");
      const had = chatMeta.get(c.id);
      if (had?.meta === meta && Date.now() - had.at < CHAT_CACHE_MS) { const kept = chatById("s:" + c.id); if (kept) { next.set(c.id, had); return kept; } }
      const f = await apiCall(session, `/api/chats/${c.id}`).catch(() => null);
      if (!f) return chatById("s:" + c.id); // one failed read keeps the old copy; not marked fetched, so the next sync tries again
      next.set(c.id, { meta, at: Date.now() });
      return toLocalChat({ ...f, myRole: c.role }, t);
    }));
    if (stale()) { again = true; return false; }
    chatMeta = next;
    mergeServerChats(locals.filter(Boolean));
    if (gotPast) window.dispatchEvent(new Event("pbj-past-events")); // the finished event and its chat are both here now: "Did you go?" can show
    apiCall(session, `/api/me/notifications?limit=${PAGE}`).then((n) => { if (!stale()) showNotifications(n); }).catch(() => {});
    if (started) listenLive();
    return true;
  } catch { return false; } finally { running = false; if (again) { again = false; setTimeout(syncServerChats, 0); } }
}

/** Events you hold a ticket for that have finished are no longer in the lineup (it only lists what is still to come). Load them, so "Did you go?" can ask about them. */
const askedPast = new Set();
async function addPastTicketed(tickets) {
  try {
    const known = new Set(EVENTS.filter((e) => e.real).map((e) => e.eventId));
    const today = isoToday();
    const missing = tickets.filter((t) => t.status === "going" && (t.ends_on || t.starts_on || "9") < today && !known.has(t.event_id) && !askedPast.has(t.event_id)).map((t) => t.event_id).slice(0, 50);
    if (!missing.length) return 0;
    missing.forEach((id) => askedPast.add(id));
    const have = new Set(EVENTS.map((e) => e.id));
    const add = (await fetchEventsByIds(missing)).filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.dateFrom || "")).map(asLineupEvent).filter((e) => !have.has(e.id));
    EVENTS.push(...add);
    keySavedPicks();
    return add.length;
  } catch { return 0; /* the reminder just waits for next time */ }
}

/** Starts the refresh loop (once). Returns nothing; it stops itself being noisy when the page is hidden. */
let started = false;
export function startChatSync() {
  if (started) return;
  started = true;
  syncServerChats();
  setInterval(() => { if (!document.hidden) syncServerChats(); }, 120000); // a safety net: live delivery (below) is the normal way
  document.addEventListener("visibilitychange", () => { if (!document.hidden) syncServerChats(); });
  window.addEventListener("pbj-signout", () => { forgetAccount(); stopLive(); });
  // signed out or switched account in another tab
  window.addEventListener("storage", (e) => {
    if (!e.key?.endsWith("-auth-token") || savedUserId() === account) return;
    forgetAccount(); stopLive(); syncServerChats();
  });
}

/** Live delivery: the database tells this page the moment a chat message or notification for this person is saved (Supabase Realtime;
 *  it only sends rows this person is allowed to read), and the chats are read again. If it can't connect, the safety-net refresh above still runs. */
let live = null, connecting = false;
async function listenLive() {
  if (live || connecting) return;
  connecting = true;
  const asked = epoch;
  try {
    const { client } = await import("./auth.js");
    const sb = await client();
    if (asked !== epoch) return; // signed out or switched while connecting
    let wait;
    const again = () => { clearTimeout(wait); wait = setTimeout(syncServerChats, 400); }; // several rows at once are read together
    live = sb.channel("pbj-live-" + asked)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, again)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications" }, again)
      .subscribe();
  } catch { live = null; } finally {
    connecting = false;
    if (asked !== epoch && savedUserId()) listenLive(); // the account changed while connecting: connect for the new one
  }
}
/** Stops live delivery (signing out). */
export async function stopLive() {
  const old = live; live = null;
  try { if (old) { const { client } = await import("./auth.js"); (await client()).removeChannel(old); } } catch { /* nothing to stop */ }
}

hooks.onRead = async (id) => {
  try { const s = await currentSession(); if (s) await apiCall(s, `/api/chats/${id.slice(2)}/read`, { method: "POST" }); } catch { /* read marks are best effort */ }
};
hooks.onLeave = async (c) => {
  try {
    const s = await currentSession();
    if (!s) return false;
    if (c.eventId) await apiCall(s, `/api/events/${encodeURIComponent(c.eventId)}/ticket`, { method: "DELETE" });
    return true;
  } catch { return false; }
};

/** Shows or hides my first name in who's going (hidden until I choose to show it). true when the server saved it. */
export async function saveHidden(c, hidden) {
  try {
    const s = await currentSession();
    if (!s) return false;
    await apiCall(s, `/api/chats/${c.serverId}/hidden`, { method: "PUT", body: { hidden } });
    setHidden(c.id, hidden); syncServerChats();
    return true;
  } catch { return false; }
}

/* ---------- Tickets ---------- */
/** A guest's ticket for the door: one line that opens to a QR code, with the code under it in case a camera can't read it ("" when there is none). */
export const ticketCard = (code) => (/^[0-9A-F]{8}$/.test(code || "") ? `<details class="tk-card"><summary>Show ticket</summary><div class="tk-in">${qrSvg(code, "Your ticket as a QR code")}<small>Show this at the door</small><b>${code.slice(0, 4)} ${code.slice(4)}</b></div></details>` : "");
/** For an event page: spots left, whether asking is open, and my ticket. null when it can't be read. */
export async function rsvpState(eventId) {
  if (!apiReady()) return null;
  try {
    const s = await currentSession();
    if (!s) return await fetch(`${(import.meta.env.VITE_API_URL || "").replace(/\/$/, "")}/api/events/${encodeURIComponent(eventId)}/rsvp`).then((r) => (r.ok ? r.json() : null));
    const st = await apiCall(s, `/api/events/${encodeURIComponent(eventId)}/rsvp`);
    // the rsvp answer carries my door code; older servers didn't, so fall back to reading my tickets once
    if (st.me?.ticket === "going" && !st.me.code) {
      const mine = (await apiCall(s, "/api/me/tickets").catch(() => [])).find((t) => t.event_id === eventId);
      st.me.code = doorCode(mine);
    }
    return st;
  } catch { return null; }
}
/** Take a ticket (or, for a Sponty event, ask for one). Resolves { ok, status, message }. */
export async function takeTicket(eventId) {
  const s = await currentSession().catch(() => null);
  if (!s) return { ok: false, signedOut: true, message: "Sign in first so your ticket and chat are saved to your account." };
  try {
    const r = await apiCall(s, `/api/events/${encodeURIComponent(eventId)}/ticket`, { method: "PUT", body: {} });
    await syncServerChats();
    return { ok: true, status: r.status, chatId: r.chat_id ? "s:" + r.chat_id : null };
  } catch (err) {
    const d = typeof err.detail === "string" ? err.detail : "";
    if (d === PROFILE_FIRST || d === PROFILE_FULL) { const me = await apiCall(s, "/api/me").catch(() => null); if (me) finishProfile(me, d === PROFILE_FULL); } // unreadable: stay here and show the message
    return { ok: false, message: d || "We couldn't get your ticket just now. Try again in a bit." };
  }
}
export async function giveBackTicket(eventId) {
  const s = await currentSession().catch(() => null);
  if (!s) return false;
  try { await apiCall(s, `/api/events/${encodeURIComponent(eventId)}/ticket`, { method: "DELETE" }); await syncServerChats(); return true; } catch { return false; }
}

/* ---------- Host updates ---------- */
const failed = (err) => ({ ok: false, message: typeof err.detail === "string" ? err.detail : "We couldn't send that just now. Try again in a bit." });
/** Does something in the chat of an event you host. The chat opens when the first guest gets in. */
async function inHostChat(eventId, path, options) {
  const s = await currentSession().catch(() => null);
  if (!s) return { ok: false, message: "Sign in to send updates." };
  try {
    const mine = await apiCall(s, "/api/me/chats");
    const chat = mine.find((c) => c.event_id === eventId && c.role === "host");
    if (!chat) return { ok: false, message: "Nobody has a ticket yet, so there's no chat to send to. It opens when the first guest gets in." };
    await apiCall(s, `/api/chats/${chat.id}${path}`, options);
    return { ok: true };
  } catch (err) { return failed(err); }
}
const num = (id) => Number(String(id).replace(/^s[qd]/, "")); // "sq12" / "sd12" -> 12
/** The host posts an update to the event's real chat; `answers` are the doubts it answers. Resolves { ok } or { ok: false, message }. */
export const postServerUpdate = (eventId, text, answers = []) => inHostChat(eventId, "/updates", { method: "POST", body: { body: text, ...(answers.length ? { answers: answers.map(num) } : {}) } });
export const askServerQuestion = (eventId, { text, options, allowNote }) => inHostChat(eventId, "/questions", { method: "POST", body: { text, options, allow_note: allowNote } });
export const closeServerQuestion = (eventId, qid) => inHostChat(eventId, `/questions/${num(qid)}/close`, { method: "POST" });
export const dismissServerDoubt = (eventId, did) => inHostChat(eventId, `/doubts/${num(did)}/dismiss`, { method: "POST" });

/* ---------- A member's answers and doubts ---------- */
async function asMember(c, path, options) {
  const s = await currentSession().catch(() => null);
  if (!s) return { ok: false, message: "Sign in to send this." };
  try {
    await apiCall(s, `/api/chats/${c.serverId}${path}`, options);
    await syncServerChats();
    return { ok: true };
  } catch (err) { syncServerChats(); return failed(err); }
}
export const sendServerDoubt = (c, text) => asMember(c, "/doubts", { method: "POST", body: { text } });
export const answerServerQuestion = (c, qid, optionId, note = "") => asMember(c, `/questions/${num(qid)}/answer`, { method: "PUT", body: { choice: Number(String(optionId).slice(1)), note } });

/* ---------- The host's guest list (a Sponty plan's requests) ---------- */
// Each read gets a number; an older read that finishes after a newer one has started is dropped, so it can't put back an old list
const guestReads = new Map();
/** Reads who asked, who is going and who was declined, and puts it where the Requests tab draws it. Resolves { spotsLeft, capacity } or null. */
export async function loadGuests(eventId) {
  const n = (guestReads.get(eventId) || 0) + 1; guestReads.set(eventId, n);
  const stale = () => guestReads.get(eventId) !== n;
  const s = await currentSession().catch(() => null);
  if (!s) return null;
  try {
    const g = await apiCall(s, `/api/events/${encodeURIComponent(eventId)}/guests`);
    if (stale()) return null;
    mergeServerRequests(eventId, g.guests, g.auto_approve);
    mergeServerGuests("h:" + eventId, g.guests);
    if (g.chat_id) await apiCall(s, `/api/chats/${g.chat_id}`).then((c) => { if (!stale()) mergeServerHistory("h:" + eventId, toLocalTalk(c)); }).catch(() => {});
    return { spotsLeft: g.spots_left, capacity: g.capacity, auto: g.auto_approve };
  } catch { return null; }
}
/** The host accepts, declines or removes one person (action: "accept" | "decline" | "remove"). Resolves { ok } or { ok: false, message }. */
export async function decideGuest(eventId, ticketId, action) {
  const s = await currentSession().catch(() => null);
  if (!s) return { ok: false, message: "Sign in to answer requests." };
  try {
    await apiCall(s, `/api/events/${encodeURIComponent(eventId)}/guests/${encodeURIComponent(ticketId)}/${action}`, { method: "POST" });
    await loadGuests(eventId);
    return { ok: true };
  } catch (err) {
    await loadGuests(eventId);
    return { ok: false, message: typeof err.detail === "string" ? err.detail : "We couldn't do that just now. Try again in a bit." };
  }
}

/* ---------- Notifications and the planner's auto-approve switch ---------- */
/** The person has seen their notifications. */
let marking = false;
export async function markNotificationsRead(ids) {
  if (marking || !ids?.length) return;
  marking = true;
  try {
    const s = await currentSession().catch(() => null);
    if (s) {
      for (let i = 0; i < ids.length; i += 200) await apiCall(s, "/api/me/notifications/read", { method: "POST", body: { ids: ids.slice(i, i + 200) } }); // the server takes 200 at a time
      const now = notifications(), read = new Set(ids), at = new Date().toISOString(); // older pages aren't read again, so mark them here
      setNotifications({ ...now, items: now.items.map((x) => (read.has(x.id) && !x.read_at ? { ...x, read_at: at } : x)) });
      await syncServerChats();
    }
  } catch { /* the badge clears next time */ } finally { marking = false; }
}
/** The planner switches first come, first served on or off. Resolves { ok } or { ok: false, message }. */
export async function setAutoApprove(eventId, on) {
  const s = await currentSession().catch(() => null);
  if (!s) return { ok: false, message: "Sign in to change this." };
  try { await apiCall(s, `/api/events/${encodeURIComponent(eventId)}/auto-approve`, { method: "PUT", body: { on } }); await loadGuests(eventId); return { ok: true }; }
  catch (err) { return { ok: false, message: typeof err.detail === "string" ? err.detail : "We couldn't change that just now. Try again in a bit." }; }
}

/* ---------- Door check-in ---------- */
hooks.onCheckIn = async (c, a, on, before = 0) => {
  const eventId = String(c.id).slice(2);
  guestReads.set(eventId, (guestReads.get(eventId) || 0) + 1); // a read already on its way holds the old tick: drop it
  let ok = false;
  try {
    const s = await currentSession();
    if (s) { await apiCall(s, `/api/events/${encodeURIComponent(eventId)}/guests/${encodeURIComponent(a.ticketId)}/check-in`, { method: on ? "POST" : "DELETE" }); ok = true; }
  } catch { /* told below */ }
  if (!ok) { // put the tick back and say so, rather than show a check-in the server never saved
    restoreCheckIn(c.id, a.key, before);
    window.dispatchEvent(new CustomEvent("pbj-checkin-failed", { detail: `${on ? "Check-in" : "Undo"} for ${a.name} didn't go through. Check your connection and try again.` }));
  }
  loadGuests(eventId);
};

/* ---------- Reports ---------- */
// A report on a real chat goes to the PBJ team's back office list (POST /api/reports). The person is told it was sent; a failure shows up as a second toast.
hooks.onReport = async (c, reason, note) => {
  try {
    const s = await currentSession();
    if (!s) throw new Error("signed-out");
    await apiCall(s, "/api/reports", { method: "POST", body: { target_kind: "chat", target_id: c.serverId, reason: String(reason).slice(0, 80), note: String(note || "").trim().slice(0, 1000) || null } });
  } catch (err) {
    window.dispatchEvent(new CustomEvent("pbj-report-failed", { detail: err?.status === 429 ? "You've sent a lot of reports today. Our team will look at them; try again tomorrow." : "We couldn't send that report. Please try again in a bit." }));
  }
};
