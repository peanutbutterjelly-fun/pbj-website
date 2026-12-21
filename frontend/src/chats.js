// Group chats and host updates for the Spontys app (data and delivery rules only, no screens).
//
// THE RULES
//  - Every event you buy a ticket for gets ONE group chat. Only the host posts in it, as official updates ("update" messages): members cannot write.
//  - Quick questions: the host or the sponty planner can ask the group one (a few tap-to-answer options, and optionally a short note). It is never
//    required, only one is open at a time, and they close it. Everyone sees the counts after answering; names and notes stay with the asker.
//  - Last-minute doubts: any member can send the host/planner one short private question (160 characters, up to 3 per chat). Only the host or planner
//    sees it. If it helps everyone, they post an update ("answering questions from the group") that the whole chat sees.
//  - Updates land in the chat the moment the host posts them.
//      Logged-in member -> the chat in Messages, a card on For you, and a badge on the bell and the Messages icon.
//      Guest (no account) -> the email or phone number saved in the browser when they bought the ticket (the "outbox" below).
//  - Sponty plans: tapping "I'm in" on the For you thread is only a REQUEST. The planner accepts people; once accepted you are added to
//    that plan's group chat with the other people who are going, and the planner can post updates to it.
//
// WHAT IS REAL AND WHAT IS A STAND-IN
//  Everything is kept in this browser (localStorage) until accounts and a database exist, so it works across tabs of the same browser
//  (a host tab posting an update shows up in an open chat tab straight away). Sending real emails or texts, and the planner's accept
//  button, need the backend; the outbox lists exactly what would be sent. See DEMO_AUTO_ACCEPT below.
import { EVENTS } from "./eventsData.js";
import { PEOPLE, POSTS, personBy, hostOfEvent } from "./people.js";
import { PREFIX, read, write } from "./spontysStore.js";
import { savedUserId } from "./auth.js";

export const DEMO_AUTO_ACCEPT = false; // stand-in for the planner pressing Accept: the request is accepted a few seconds later. Turn off when planners have a real Accept button.
const ACCEPT_AFTER_MS = 6000;
// Stand-in until accounts exist: anyone can open the host and planner screen of any chat in this browser, clearly marked as a demo.
// With this off, only the chat's own host or planner (matched by handle) sees it. The server must check this too once chats are real.
export const DEMO_HOST_VIEW = false;

// All kept under the shared Spontys prefix, so "Delete account" and signing out clear chats too
const CHATS = PREFIX + "chats", PLANS = PREFIX + "plans", READ = PREFIX + "chats-read", OUTBOX = PREFIX + "outbox", CONTACT = PREFIX + "buyer-contact";
const ping = () => window.dispatchEvent(new CustomEvent("pbj-chats")); // same tab; other tabs hear the "storage" event
const mid = () => "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

/** A time as milliseconds, whether it was saved as a number (this browser) or an ISO date string (the server, later). 0 when unreadable. */
export const ms = (at) => { const t = typeof at === "string" ? Date.parse(at) : Number(at); return Number.isFinite(t) ? t : 0; };
/** One chat with every list present and every time in milliseconds, so odd or half-saved data can't break a screen. */
const tidy = (c) => ({
  ...c, host: c.host || { handle: "@pbj", name: "PBJ" },
  members: Array.isArray(c.members) ? c.members : [], audience: Array.isArray(c.audience) ? c.audience : [],
  messages: (Array.isArray(c.messages) ? c.messages : []).map((m) => ({ ...m, at: ms(m.at) })),
  questions: Array.isArray(c.questions) ? c.questions : [], doubts: (Array.isArray(c.doubts) ? c.doubts : []).map((d) => ({ ...d, at: ms(d.at) })),
});
const store = () => { const s = read(CHATS, {}), out = {}; if (s && typeof s === "object") for (const [id, c] of Object.entries(s)) if (c && typeof c === "object") out[id] = tidy({ id, ...c }); return out; };
const save = (s) => { write(CHATS, s); ping(); };

/** A few other people who are going, picked the same way every time for the same chat (made-up people for now). */
const going = (seed, n) => {
  let h = 0; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const pool = PEOPLE.filter((p) => p.badge === "vibes" || p.badge === "sponty"), out = [];
  for (let i = 0; out.length < n && i < pool.length * 2; i++) { const p = pool[(h + i * 7) % pool.length]; if (p && !out.some((o) => o.handle === p.handle)) out.push({ handle: p.handle, name: p.name }); }
  return out;
};
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/* ---------- Reading ---------- */
export const chatList = () => Object.values(store()).sort((a, b) => (b.messages.at(-1)?.at || 0) - (a.messages.at(-1)?.at || 0));
/** Can this person run the chat (send updates, read doubts)? The chat's host or planner, or anyone while DEMO_HOST_VIEW is on. */
export const canRun = (c, myHandle = "") => Boolean(c) && (DEMO_HOST_VIEW || (Boolean(myHandle) && c.host?.handle === "@" + String(myHandle).replace(/^@/, "")));
export const chatById = (id) => store()[id] || null;
/** A host's dashboard chat (h:…). It shows on the member side only for a member who has joined it (see isMine). */
export const isHostChat = (c) => String(typeof c === "string" ? c : c?.id || "").startsWith("h:");
/** The chats this person is in as a member: event tickets and accepted plans. */
export const isMine = (c) => Boolean(c) && (!isHostChat(c) || c.members.some((m) => m.handle === "me")); // a host's chat is yours as a member only once you have joined it
export const memberChats = () => chatList().filter((c) => isMine(c) && !c.runByMe); // never a chat I run: those sit under "Your events"
export const chatIdForEvent = (title) => "e:" + slug(title);
export const chatIdForPlan = (postId) => "p:" + postId;
export const hasTicket = (title) => Boolean(store()[chatIdForEvent(title)]);
/** A ticket for this event: its chat here by title (the demo ones), or a chat that came from the server for the same real event. */
export const hasTicketFor = (e) => hasTicket(e.title) || Boolean(e.eventId && Object.values(store()).some((c) => c.server && c.eventId === e.eventId));

const seen = () => read(READ, {});

/* Chat life: a chat closes (read-only) CHAT_LIFE_DAYS after the event ends. Plans have no exact date yet, so they stay open. */
export const CHAT_LIFE_DAYS = 7;
export const closesAt = (c) => { const end = c?.endsOn || (c?.kind === "event" ? EVENTS.find((e) => e.title === c.ref)?.date : ""); if (!end) return null; const d = new Date(end + "T23:59:59"); d.setDate(d.getDate() + CHAT_LIFE_DAYS); return d; };
export const isClosed = (c) => { const d = closesAt(c); return !!d && d < new Date(); };

/* Mute: no badges or "Updates for you" cards for a muted chat (you can still open it). Kept in this browser for now. */
const MUTED = "pbj-chats-muted", REPORTS = "pbj-reports";
export const isMuted = (id) => Boolean(read(MUTED, {})[id]);
export function toggleMute(id) { const m = read(MUTED, {}); if (m[id]) delete m[id]; else m[id] = 1; write(MUTED, m); ping(); return Boolean(m[id]); }
/** Report a chat to the PBJ team. A real chat goes to the server (the back office list); a sample one is only kept in this browser. */
export function reportChat(id, reason, note = "") { if (isServerChat(id)) { const c = chatById(id); hooks.onReport?.(c, reason, note); return true; } const r = read(REPORTS, []); r.push({ id: mid(), at: Date.now(), chat: id, reason, note: String(note).trim().slice(0, 300) }); write(REPORTS, r.slice(-100)); return true; }
export const REPORT_REASONS = ["Spam or a scam", "Unsafe or threatening", "Rude or hateful", "Fake event or host", "Something else"];
// A real chat is shared by everyone in it, so what was read here is remembered per account
const readKey = (id) => (String(id).startsWith("s:") ? id + "@" + savedUserId() : id);
const readUpTo = (c) => Math.max(seen()[readKey(c.id)] || 0, c.readAt || 0); // read here, or (a real chat) on any device
export const unreadIn = (c) => c.messages.filter((m) => m.from !== "me" && m.role !== "system" && !m.retracted && m.at > readUpTo(c)).length;
export const unreadCount = () => memberChats().reduce((n, c) => n + (isMuted(c.id) ? 0 : unreadIn(c)), 0); // unread chat messages (the bell also counts the app's notifications)
/* What the app tells the person (new requests for a planner, "you're in" for a member): kept in memory, read from the server by chatSync.js */
let notif = { items: [], unread: 0, more: false };
export const notifications = () => notif;
export function setNotifications(n) { const next = { items: n?.items || [], unread: Number(n?.unread) || 0, more: Boolean(n?.more) }; if (JSON.stringify(next) !== JSON.stringify(notif)) { notif = next; ping(); } }
export const seenAt = (id) => Math.max(seen()[readKey(id)] || 0, chatById(id)?.readAt || 0);
export const markRead = (id) => { const s = seen(); s[readKey(id)] = Date.now(); write(READ, s); ping(); if (isServerChat(id)) hooks.onRead?.(id); };

/* ---------- Chats that live on the server (real tickets) ---------- */
// chatSync.js fills these in: it reads the person's chats from the server and puts them here as "s:<server id>", so every screen
// draws them like any other chat. Quick questions and private doubts have no server storage yet, so server chats never show them.
export const hooks = { onRead: null, onLeave: null, onCheckIn: null, onReport: null };
export const isServerChat = (c) => String(typeof c === "string" ? c : c?.id || "").startsWith("s:");
/** Replaces every server chat kept here with `list` (already in this file's chat shape). An empty list clears them (signed out). */
export function mergeServerChats(list) {
  const s = read(CHATS, {}), next = {};
  for (const [id, c] of Object.entries(s || {})) if (!id.startsWith("s:")) next[id] = c;
  for (const c of list) next[c.id] = c;
  if (JSON.stringify(next) !== JSON.stringify(s)) save(next);
}
/** Unread official updates from hosts, newest first (for the For you page). */
export const unreadUpdates = (n = 2) => memberChats().filter((c) => !isMuted(c.id)).flatMap((c) => c.messages.filter((m) => (m.role === "update" || m.role === "question") && !m.retracted && m.at > readUpTo(c)).map((m) => ({ chat: c, msg: m }))).sort((a, b) => b.msg.at - a.msg.at).slice(0, n);

/* ---------- Plans: "I'm in" is a request ---------- */
export const planStates = () => read(PLANS, {}); // { postId: "requested" | "accepted" }
export const planState = (postId) => planStates()[postId] || "none";

/* ---------- Writing ---------- */
function add(chatId, msg) {
  const s = store(), c = s[chatId]; if (!c) return null;
  const m = { id: mid(), at: Date.now(), ...msg }; c.messages.push(m); save(s); return m;
}

/** Buy a ticket: opens the event's group chat (once) and welcomes you in it. `who` = { loggedIn, email, phone, name }. */
export function buyTicket(title, who = { loggedIn: true }) {
  const e = EVENTS.find((x) => x.title === title); if (!e) return null;
  const id = chatIdForEvent(title), host = personBy(hostOfEvent(e)) || { handle: "@pbj", name: "PBJ" }, s = store();
  if (!s[id]) {
    s[id] = { id, kind: "event", ref: title, title, area: e.area, when: e.date, endsOn: e.date, host: { handle: host.handle, name: host.name }, members: [{ handle: "me", name: "You" }, ...going(title, 5)], audience: [], questions: [], doubts: [], messages: [] };
    save(s);
    add(id, { from: "system", role: "system", text: `You have a ticket for ${title}. Welcome to its group chat.` });
    add(id, { from: host.handle, role: "update", text: `Hi everyone, ${host.name} here. Thanks for coming to ${title}! I'll post every update here: timings, the exact spot, anything you should bring.` });
  }
  const s2 = store();
  // Who gets future updates: the member in the app, or a guest at the contact they gave while buying
  if (who.loggedIn) { if (!s2[id].audience.some((a) => a.type === "member")) s2[id].audience.push({ type: "member" }); }
  else if (who.email || who.phone) { s2[id].audience.push({ type: "guest", email: who.email || "", phone: who.phone || "" }); write(CONTACT, { email: who.email || "", phone: who.phone || "" }); }
  save(s2);
  return id;
}
/** The contact a guest gave in this browser when buying (the public ticket page reads it back so they aren't asked twice). */
export const guestContact = () => read(CONTACT, null);

// The demo's stand-in planner: one timer per waiting request, cleared when it is withdrawn
const timers = {};
const arm = (postId, wait = ACCEPT_AFTER_MS) => {
  if (!DEMO_AUTO_ACCEPT) return;
  clearTimeout(timers[postId]);
  timers[postId] = setTimeout(() => { delete timers[postId]; if (planState(postId) === "requested") acceptPlan(postId); }, wait);
};
/** Tap "I'm in" on a plan. Needs the planner to accept. Tapping again withdraws. */
export function requestPlan(postId) {
  const st = planStates();
  if (st[postId]) { clearTimeout(timers[postId]); delete timers[postId]; delete st[postId]; write(PLANS, st); ping(); return "none"; }
  st[postId] = "requested"; write(PLANS, st); ping(); arm(postId);
  return "requested";
}
// Requests still waiting from an earlier visit get their (demo) answer too
Object.entries(planStates()).forEach(([id, st]) => { if (st === "requested") arm(id, 1500); });
/** The planner accepts you: you are in the plan's group chat with the others who are going. */
export function acceptPlan(postId) {
  const po = POSTS.find((x) => x.id === postId); if (!po?.plan) return null;
  const st = planStates(); st[postId] = "accepted"; write(PLANS, st);
  const id = chatIdForPlan(postId), s = store(), planner = personBy(po.by) || { handle: po.by, name: po.by };
  if (!s[id]) {
    s[id] = { id, kind: "plan", ref: postId, title: po.plan.title, area: po.plan.area, when: po.plan.when, host: { handle: planner.handle, name: planner.name }, members: [{ handle: "me", name: "You" }, ...going(postId, Math.max(2, Math.min(5, po.plan.spots - 1)))], audience: [{ type: "member" }], questions: [], doubts: [], messages: [] };
    save(s);
    add(id, { from: "system", role: "system", text: `${planner.name} accepted you. You're in ${po.plan.title}.` });
    add(id, { from: planner.handle, role: "update", text: `Welcome in! ${po.plan.title}, ${po.plan.when}, ${po.plan.area}. I'll post the meeting spot and any change right here.` });
  }
  ping(); return id;
}

/** The host (or planner) posts an official update. It is in the chat instantly, and delivered by the rules at the top of this file. */
/** An answer to doubts is stored as "Re: question" then the reply on the next line. Splits it into pairs so screens can show the two apart. */
export function answerParts(text) {
  const parts = [];
  String(text).split("\n").forEach((line) => {
    if (line.startsWith("Re: ")) parts.push({ q: line.slice(4).trim(), a: "" });
    else if (!parts.length) parts.push({ q: "", a: line });
    else parts.at(-1).a += `${parts.at(-1).a ? "\n" : ""}${line}`;
  });
  return parts.map(({ q, a }) => {
    const same = !a.trim() && q.match(/^(.*?\?)\s+(.+)$/); // the reply was typed on the question's own line
    return same ? { q: same[1], a: same[2] } : { q, a: a.trim() };
  }).filter((p) => p.q || p.a);
}
export function postUpdate(chatId, text, opts = {}) {
  const c = chatById(chatId), t = String(text).trim().slice(0, 600); if (!c || !t || isClosed(c)) return null;
  if (opts.answersDoubts) { const s = store(), ids = Array.isArray(opts.answersDoubts) ? opts.answersDoubts : null; (s[chatId].doubts || []).forEach((d) => { if (d.status === "sent" && (!ids || ids.includes(d.id))) d.status = "answered"; }); save(s); } // the doubts it answers are marked (all waiting ones, or just the ids given)
  const m = add(chatId, { from: c.host.handle, role: "update", text: t, ...(opts.answersDoubts ? { fromDoubts: true } : {}) });
  // Guests are not in the app: their updates go to the email or number they gave when they bought the ticket (a backend job sends these)
  const out = read(OUTBOX, []);
  c.audience.filter((a) => a.type === "guest").forEach((g) => {
    if (g.email) out.push({ id: mid(), at: Date.now(), channel: "email", to: g.email, chat: chatId, text: t, status: "queued" });
    if (g.phone) out.push({ id: mid(), at: Date.now(), channel: "sms", to: g.phone, chat: chatId, text: t, status: "queued" });
  });
  write(OUTBOX, out.slice(-200));
  return m;
}
export const outbox = () => read(OUTBOX, []);


/* ---------- Quick questions (hosts and sponty planners) ---------- */
export const DEMO_SEED_ANSWERS = false; // stand-in: a few of the others going answer right away so the counts have something to show
export const openQuestion = (c) => (c?.questions || []).find((q) => q.status === "open") || null;
export const questionById = (c, qid) => (c?.questions || []).find((q) => q.id === qid) || null;
/** The host or planner asks the group a question: 2 to 4 options, and optionally a short note. Refused while another question is open. */
export function askQuestion(chatId, { text, options, allowNote = false }) {
  const s = store(), c = s[chatId], t = String(text || "").trim().slice(0, 140), opts = (options || []).map((o) => String(o).trim().slice(0, 40)).filter(Boolean).slice(0, 4);
  if (!c || !t || opts.length < 2 || openQuestion(c) || isClosed(c)) return null;
  const q = { id: "q" + mid(), text: t, options: opts.map((label, i) => ({ id: "o" + i, label })), allowNote: Boolean(allowNote), status: "open", at: Date.now(), answers: {} };
  if (DEMO_SEED_ANSWERS) c.members.filter((m) => m.handle !== "me").slice(0, 3).forEach((m, i) => { q.answers[m.handle] = { option: q.options[i % q.options.length].id, note: "", at: Date.now() }; });
  (c.questions ||= []).push(q); save(s);
  return add(chatId, { from: c.host.handle, role: "question", qid: q.id, text: t });
}
/** The planner closes the question. The final counts stay visible. */
export function closeQuestion(chatId, qid) {
  const s = store(), q = questionById(s[chatId], qid); if (!q || q.status !== "open") return false;
  q.status = "closed"; save(s); return true;
}
/** A member answers (and can change their answer until it closes). Optional short note when the planner allowed one. */
export function answerQuestion(chatId, qid, optionId, note = "") {
  const s = store(), c = s[chatId], q = questionById(c, qid);
  if (!q || q.status !== "open" || isClosed(c) || !q.options.some((o) => o.id === optionId)) return false;
  q.answers.me = { option: optionId, note: q.allowNote ? String(note).trim().slice(0, 140) : "", at: Date.now() }; save(s); return true;
}
/** How many chose each option (everyone can see this once they have answered, or it has closed). */
export const tally = (q) => q.options.map((o) => ({ ...o, n: Object.values(q.answers).filter((a) => a.option === o.id).length }));
/** The notes people left, with their names: for the planner only (the planner's screen reads this; members never see it). */
export const plannerNotes = (c, qid) => { const q = questionById(c, qid); return q ? Object.entries(q.answers).filter(([, a]) => a.note).map(([h, a]) => ({ handle: h, name: c.members.find((m) => m.handle === h)?.name || h, option: q.options.find((o) => o.id === a.option)?.label, note: a.note })) : []; };
export const DEMO_EVENT_QUESTIONS = [
  { text: "Veg or non-veg snacks?", options: ["Veg", "Non-veg", "Either is fine"], allowNote: true },
  { text: "Coming straight from work?", options: ["Yes, a bit late", "No, on time"], allowNote: false },
];
export const DEMO_QUESTIONS = [
  { text: "Where should we meet?", options: ["Gateway of India", "Colaba Causeway", "Wherever, I'll find you"], allowNote: true },
  { text: "Bringing a bike or renting one?", options: ["Bringing my own", "Renting there"], allowNote: false },
  { text: "What pace feels right?", options: ["Easy and chatty", "Medium", "Sporty"], allowNote: true },
];


/* ---------- Last-minute doubts: a member asks the host or planner privately ---------- */
export const DOUBT_MAX = 160, DOUBT_LIMIT = 3;
export const myDoubts = (c) => (c?.doubts || []).filter((d) => d.from === "me");
export const doubtsLeft = (c) => Math.max(0, DOUBT_LIMIT - myDoubts(c).length);
/** Doubts the host or planner has not answered yet (their screen reads this; members never see anyone else's). */
export const pendingDoubts = (c) => (c?.doubts || []).filter((d) => d.status === "sent");
/** A member sends one short doubt. Only the host or planner sees it. Refused when empty, too long, or the 3 are used up. */
export function sendDoubt(chatId, text) {
  const s = store(), c = s[chatId], t = String(text || "").trim();
  if (!c || !isMine(c) || !t || t.length > DOUBT_MAX || doubtsLeft(c) === 0 || isClosed(c)) return null; // members only (never the host's own chat)
  const d = { id: "d" + mid(), from: "me", text: t, at: Date.now(), status: "sent" };
  (c.doubts ||= []).push(d); save(s); return d;
}


/** The host or planner sets a doubt aside without answering it (it stops counting as waiting; the member still sees "Sent"). */
export function dismissDoubt(chatId, doubtId) { const s = store(), d = (s[chatId]?.doubts || []).find((x) => x.id === doubtId); if (!d || d.status !== "sent") return false; d.status = "dismissed"; save(s); return true; }
/** A doubt arriving from another member (the real backend calls this; here the demo screen uses it to add sample ones). */
export function receiveDoubt(chatId, fromHandle, text) {
  const s = store(), c = s[chatId], t = String(text || "").trim().slice(0, DOUBT_MAX); if (!c || !t) return null;
  const d = { id: "d" + mid(), from: fromHandle, text: t, at: Date.now(), status: "sent" }; (c.doubts ||= []).push(d); save(s); return d;
}
/** How many doubts are waiting across all chats (for a badge on the host and planner screen). */
export const waitingDoubts = () => chatList().reduce((n, c) => n + pendingDoubts(c).length, 0);
/** Who an update reaches: members in the app, and guests by email or text (the outbox). */
export const reach = (c) => ({ inApp: c.members.length, email: c.audience.filter((a) => a.type === "guest" && a.email).length, sms: c.audience.filter((a) => a.type === "guest" && a.phone).length });

/** Ready-made updates for the demo button. */
export const DEMO_DOUBT_UPDATE = "A few of you asked about getting there and parking. The nearest car park is behind the studio, and the lane entrance is the easiest to find. See you soon!";
export const DEMO_UPDATES = [
  "Doors open 15 minutes early. Come in through the side gate.",
  "Small change: we're starting at 7:45 PM instead of 7:30. See you soon!",
  "Reminder: bring a water bottle and a light jacket.",
  "Last few spots in the photo booth are going. Say hi if you see me.",
];

/** Listen for any change to chats, in this tab or another one. */
export function onChats(fn) {
  const f = () => fn();
  window.addEventListener("pbj-chats", f);
  window.addEventListener("storage", (e) => { if (!e.key || [CHATS, PLANS, READ].includes(e.key)) fn(); });
}

/* ---------- Host side: the chat of an event listed in the dashboard ---------- */
export const chatIdForHostEvent = (eventId) => "h:" + eventId;
/** Makes sure the event a host listed has its group chat (once), and keeps its title, place and date up to date. */
export function ensureHostChat(eventId, { title, area = "", when = "", endsOn = "", hostName = "" }) {
  const id = chatIdForHostEvent(eventId), s = store(), c = s[id], name = hostName || "The host";
  if (!c) { s[id] = { id, kind: "event", ref: title, title, area, when, endsOn, host: { handle: "@host", name }, members: [], audience: [], questions: [], doubts: [], messages: [] }; save(s); }
  else if (c.title !== title || c.area !== area || c.when !== when || c.endsOn !== endsOn || (hostName && c.host?.name !== hostName)) { Object.assign(c, { title, ref: title, area, when, endsOn }); if (hostName) c.host = { ...(c.host || { handle: "@host" }), name: hostName }; save(s); }
  return id;
}
/** Demo only: fills a host's chat with made-up people who have tickets (some in the app, some as guests by email or text). */
export function addSampleGuests(chatId, appOnly = false) {
  const s = store(), c = s[chatId]; if (!c || c.members.some((m) => m.handle !== "me")) return false;
  c.members = [...c.members.filter((m) => m.handle === "me"), ...going(chatId, 5)]; c.audience = appOnly ? [{ type: "member" }] : [{ type: "member" }, { type: "guest", email: "guest1@example.com", phone: "" }, { type: "guest", email: "guest2@example.com", phone: "+91 90000 00002" }, { type: "guest", email: "", phone: "+91 90000 00003" }];
  save(s); return true;
}

/** Demo only: the person using this browser joins a host's event chat as a member, so the host side and the member side can be tried in one browser. */
export function joinHostChat(chatId) {
  const s = store(), c = s[chatId]; if (!c || !isHostChat(c)) return false;
  if (!c.members.some((m) => m.handle === "me")) { c.members.unshift({ handle: "me", name: "You (member)" }); if (!c.audience.some((a) => a.type === "member")) c.audience.push({ type: "member" }); save(s); add(chatId, { from: "system", role: "system", text: "A member joined from their PBJ account." }); }
  return true;
}
/** A member leaves a chat: a host's chat just loses this member; a ticket or plan chat goes from Messages (and a plan becomes un-requested). */
export function leaveChat(chatId) {
  const s = store(), c = s[chatId]; if (!c) return false;
  if (isServerChat(c)) return Promise.resolve(hooks.onLeave?.(c)).then((ok) => { if (ok === false) return false; const now = store(); delete now[chatId]; save(now); return true; }); // gone only once the ticket is given back
  if (isHostChat(c)) { c.members = c.members.filter((m) => m.handle !== "me"); save(s); add(chatId, { from: "system", role: "system", text: "A member left the chat." }); return true; }
  delete s[chatId]; save(s);
  if (c.kind === "plan") { const st = planStates(); delete st[c.ref]; write(PLANS, st); ping(); }
  return true;
}

/* ---------- Host tools: guests, door check-in, updates (pin, edit, withdraw), automatic messages ---------- */
const codeOf = (seed) => { let h = 7; for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return "PBJ-" + h.toString(36).toUpperCase().padStart(6, "0").slice(-6); };
/** Everyone with a ticket for a chat as one list: people in the app, and guests who gave an email or number. Each has a ticket code for the door. */
export const attendees = (c) => !c ? [] : [
  ...c.members.map((m) => ({ key: m.handle, name: m.name, via: "In the app", contact: m.handle === "me" ? "Demo member" : m.handle, ...(m.ticketId ? { ticketId: m.ticketId, code: m.code, checkedIn: m.checkedIn || 0 } : {}) })),
  ...c.audience.filter((a) => a.type === "guest").map((g) => ({ key: "g:" + (g.email || g.phone), name: g.email || g.phone, via: "Guest login", contact: [g.email, g.phone].filter(Boolean).join(" · ") })),
].map((a) => ({ ...a, code: a.code || codeOf(c.id + a.key), checkedIn: a.checkedIn ?? (c.checkins?.[a.key] || 0) }));
/** Check someone in (or undo). Returns the attendee, or null if the chat or person isn't found. */
export function checkIn(chatId, key, on = true) {
  const s = store(), c = s[chatId], a = attendees(c).find((x) => x.key === key); if (!a) return null;
  if (a.ticketId) { // a real ticket: ticked here at once, and sent to the server (the door list is then read back)
    const m = c.members.find((x) => x.handle === key), before = m?.checkedIn || 0; if (m) m.checkedIn = on ? Date.now() : 0; save(s);
    hooks.onCheckIn?.(c, a, on, before); return { ...a, checkedIn: on ? Date.now() : 0 };
  }
  c.checkins ||= {}; if (on) c.checkins[key] = Date.now(); else delete c.checkins[key]; save(s); return { ...a, checkedIn: on ? c.checkins[key] : 0 };
}
/** Put a real ticket's door tick back as it was, when the server didn't take the change. */
export function restoreCheckIn(chatId, key, at) {
  const s = store(), m = s[chatId]?.members.find((x) => x.handle === key); if (!m) return;
  m.checkedIn = at || 0; save(s);
}
/** Door check-in by typing or scanning the code on the ticket. Returns { status: "ok" | "again" | "unknown", person }. */
export function checkInByCode(chatId, code) {
  const plain = (v) => String(v).toUpperCase().replace(/[\s-]/g, "");
  const c = chatById(chatId), a = attendees(c).find((x) => plain(x.code) === plain(code));
  if (!a) return { status: "unknown" };
  if (a.checkedIn) return { status: "again", person: a };
  return { status: "ok", person: checkIn(chatId, a.key, true) };
}
/** Automatic message in the chat (time, place or cancellation changed). `suggest` is a ready-made update the host can send in one tap. */
export function postSystem(chatId, text, suggest = "") {
  if (!chatById(chatId)) return null;
  const m = text ? add(chatId, { from: "system", role: "system", text }) : null; // no text: only the ready-made update (the server writes the notice itself)
  if (suggest) { const s = store(); s[chatId].suggest = suggest; save(s); }
  return m;
}
export function setHidden(chatId, hidden) { const s = store(); if (s[chatId]) { s[chatId].hidden = hidden; save(s); } }
export function clearSuggestion(chatId) { const s = store(); if (s[chatId]) { delete s[chatId].suggest; save(s); } }
export const EDIT_WINDOW_MIN = 15;
export const canEdit = (m) => m?.role === "update" && !m.retracted && Date.now() - m.at < EDIT_WINDOW_MIN * 60000;
/** Pin one update to the top of the chat (tap again to unpin). */
export function pinUpdate(chatId, msgId) { const s = store(), c = s[chatId]; if (!c?.messages.some((m) => m.id === msgId && m.role === "update" && !m.retracted)) return false; c.pinned = c.pinned === msgId ? "" : msgId; save(s); return true; }
/** Fix a typo within a few minutes. Email and text already sent can't be recalled; members see "edited". */
export function editUpdate(chatId, msgId, text) { const s = store(), m = s[chatId]?.messages.find((x) => x.id === msgId), t = String(text).trim().slice(0, 600); if (!m || !t || !canEdit(m) || isClosed(s[chatId])) return false; m.text = t; m.edited = true; save(s); return true; }
/** Withdraw a mistaken update: members see "withdrawn" instead of the text. */
export function retractUpdate(chatId, msgId) { const s = store(), c = s[chatId], m = c?.messages.find((x) => x.id === msgId); if (!m || m.role !== "update" || isClosed(c)) return false; m.retracted = true; if (c.pinned === msgId) c.pinned = ""; save(s); return true; }

/* ---------- Sponty plans: requests to join (planner's list) ---------- */
const REQS = "pbj-plan-requests";
const reqStore = () => read(REQS, {});
export const planRequests = (eventId) => reqStore()[eventId]?.list || [];
export const planAuto = (eventId) => Boolean(reqStore()[eventId]?.auto);
export function setPlanAuto(eventId, on) { const r = reqStore(); (r[eventId] ||= { list: [] }).auto = Boolean(on); write(REQS, r); ping(); }
export const spotsLeft = (eventId, capacity) => Math.max(0, capacity - planRequests(eventId).filter((q) => q.status === "accepted").length);
/** The host's view of a real chat: the updates and notices the server holds replace this browser's copies, so they show on every device. */
export function mergeServerHistory(chatId, messages) {
  const s = store(), c = s[chatId]; if (!c) return;
  const real = (messages || []).map((m) => ({ id: "s" + m.id, at: ms(m.created_at), from: c.host.handle, role: m.kind === "system" ? "system" : "update", text: m.body }));
  const next = [...c.messages.filter((m) => m.role !== "update" && m.role !== "system"), ...real].sort((a, b) => a.at - b.at);
  if (JSON.stringify(next) === JSON.stringify(c.messages)) return;
  c.messages = next; save(s);
}
/** Puts the people going (from the server's guest list) into the host's chat, so the guest list and door check-in draw real tickets with real codes. */
export function mergeServerGuests(chatId, guests) {
  const s = store(), c = s[chatId]; if (!c) return;
  const members = (guests || []).filter((g) => g.status === "going").map((g) => ({
    handle: g.handle ? "@" + g.handle : "t:" + g.ticket_id, name: g.full_name || g.handle || "Someone", ticketId: String(g.ticket_id), code: g.code, checkedIn: ms(g.checked_in_at),
  }));
  if (JSON.stringify(c.members) === JSON.stringify(members) && c.serverGuests) return;
  c.members = members; c.serverGuests = true; save(s);
}
/** Puts the guest list the server sent (GET /api/events/<id>/guests) in place of the requests kept here, so the planner's screen draws it as before.
 *  Ticket status: requested -> pending, going -> accepted, declined -> declined. Each request is identified by its ticket id. */
export function mergeServerRequests(eventId, guests, auto = false) {
  const r = reqStore(), b = (r[eventId] ||= { list: [] });
  const list = (guests || []).map((g) => ({
    id: String(g.ticket_id), handle: g.handle ? "@" + g.handle : "", name: g.full_name || g.handle || "Someone", note: g.note || "", at: ms(g.created_at),
    status: g.status === "going" ? "accepted" : g.status === "requested" ? "pending" : g.status === "waitlist" ? "waiting" : "declined", verified: true, server: true,
  }));
  if (JSON.stringify(b.list) === JSON.stringify(list) && b.server && b.auto === Boolean(auto)) return;
  b.list = list; b.server = true; b.auto = Boolean(auto); write(REQS, r); ping();
}
export const requestsFromServer = (eventId) => Boolean(reqStore()[eventId]?.server);
/** A request arrives (the server will call this; the demo button uses it). With auto-approval on, the person is accepted straight away while spots last. */
export function receiveRequest(eventId, person, capacity) {
  const r = reqStore(), b = (r[eventId] ||= { list: [] }); if (b.list.some((q) => q.handle === person.handle)) return null;
  const full = spotsLeft(eventId, capacity) === 0; // a full plan puts new people on the waiting list, in order
  const q = { id: "r" + mid(), handle: person.handle, name: person.name, at: Date.now(), status: full ? "waiting" : "pending", verified: true }; b.list.push(q); write(REQS, r);
  if (b.auto && !full) decideRequest(eventId, q.id, true, capacity); else ping();
  return q;
}
/** The planner accepts or declines. Accepting needs a free spot and puts the person into the plan's chat. */
export function decideRequest(eventId, reqId, accept, capacity) {
  const r = reqStore(), q = r[eventId]?.list.find((x) => x.id === reqId); if (!q || (q.status !== "pending" && q.status !== "waiting")) return false;
  if (accept && spotsLeft(eventId, capacity) === 0) return false;
  q.status = accept ? "accepted" : "declined"; q.decidedAt = Date.now(); write(REQS, r);
  if (accept && spotsLeft(eventId, capacity) === 0) { const r2 = reqStore(); r2[eventId].list.forEach((x) => { if (x.status === "pending") x.status = "waiting"; }); write(REQS, r2); } // the last spot is gone: everyone still asking joins the waiting list
  if (accept) { const id = chatIdForHostEvent(eventId), s = store(), c = s[id]; if (c && !c.members.some((m) => m.handle === q.handle)) { c.members.push({ handle: q.handle, name: q.name }); if (!c.audience.some((a) => a.type === "member")) c.audience.push({ type: "member" }); save(s); add(id, { from: "system", role: "system", text: `${q.name} joined the plan.` }); } }
  ping(); return true;
}
/** The planner removes someone who was accepted (frees the spot). */
export function removeFromPlan(eventId, reqId, capacity) {
  const r = reqStore(), q = r[eventId]?.list.find((x) => x.id === reqId); if (!q || q.status !== "accepted") return false;
  q.status = "removed"; write(REQS, r);
  const id = chatIdForHostEvent(eventId), s = store(), c = s[id]; if (c) { c.members = c.members.filter((m) => m.handle !== q.handle); save(s); }
  if (capacity) promoteWaiting(eventId, capacity);
  ping(); return true;
}
/** A spot opened: the first people on the waiting list move up. With auto-approval they join; otherwise they go back to "waiting for your decision". */
export function promoteWaiting(eventId, capacity) {
  const waiting = () => planRequests(eventId).filter((q) => q.status === "waiting");
  if (planAuto(eventId)) { while (spotsLeft(eventId, capacity) > 0 && waiting().length) decideRequest(eventId, waiting()[0].id, true, capacity); return; }
  const r = reqStore(), open = spotsLeft(eventId, capacity); waiting().slice(0, open).forEach((w) => { r[eventId].list.find((x) => x.id === w.id).status = "pending"; }); write(REQS, r);
}
