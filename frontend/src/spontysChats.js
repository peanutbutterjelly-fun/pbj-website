// Messages in the Spontys app: the list of group chats, one chat, the "Updates for you" card on For you, and the ticket sheet.
// The rules (who can post, who gets updates, how "I'm in" works) are written at the top of chats.js.
import { EVENTS } from "./eventsData.js";
import { personBy } from "./people.js";
import { syncServerChats, sendServerDoubt, answerServerQuestion, markNotificationsRead, loadOlderNotifications, ticketCard, saveHidden } from "./chatSync.js";
import { savedUserId } from "./auth.js";
import { PREFIX, read, write, safeImg } from "./spontysStore.js";
import { fetchMyChatEvents } from "./eventsStore.js";
import { myPosts, postsFor } from "./spontysPost.js";
import { answerParts, notifications, seenAt, canRun, chatList, memberChats, isMine, isHostChat, leaveChat, chatById, markRead, unreadCount, unreadUpdates, unreadIn, postUpdate, buyTicket, hasTicket, chatIdForEvent, onChats, askQuestion, closeQuestion, answerQuestion, openQuestion, questionById, tally, DOUBT_MAX, DOUBT_LIMIT, myDoubts, doubtsLeft, pendingDoubts, sendDoubt, isClosed, closesAt, isMuted, toggleMute, reportChat, REPORT_REASONS, CHAT_LIFE_DAYS } from "./chats.js";

const ago = (t) => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? "now" : s < 3600 ? Math.floor(s / 60) + "m" : s < 86400 ? Math.floor(s / 3600) + "h" : Math.floor(s / 86400) + "d"; };

const dayLabel = (t) => { const d = new Date(t), n = new Date(), y = new Date(n); y.setDate(n.getDate() - 1); const same = (a, b) => a.toDateString() === b.toDateString(); return same(d, n) ? "Today" : same(d, y) ? "Yesterday" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }); };
const full = (t) => new Date(t).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const iso = (t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? "" : d.toISOString(); }; // a bad time shows nothing instead of breaking the chat
const DOUBT_CLASS = { sent: "sent", answered: "answered", dismissed: "dismissed" };

export function initChats(k) {
  const { app, esc, toast, bread, ic, KINDS, PAPER } = k;
  // a dashboard chat ("h:<event id>") carries its event id in its own id
  const eventId = (c) => c.eventId || (isHostChat(c) ? c.id.slice(2) : "");
  // by id only, never by name: two events can share a name, and one must not wear the other's cover
  const ev = (c) => { const id = eventId(c); return id ? EVENTS.find((e) => e.eventId === id) : undefined; };
  const covers = new Map(); // event id -> the cover of an event that has left the lineup, read once ("" when it has none or the read found nothing: those chats keep the people icon)
  const cover = (c) => safeImg(ev(c)?.photos?.[0] || covers.get(eventId(c)) || "");
  const paintCovers = () => app.querySelectorAll("[data-cover]").forEach((el) => {
    const url = safeImg(covers.get(el.dataset.cover) || "");
    if (url) { el.className = "fd-thumb ph"; el.removeAttribute("style"); el.style.backgroundImage = `url('${url}')`; el.textContent = ""; }
  });
  function readCovers(list) {
    const ids = list.filter((c) => c.kind === "event" && eventId(c) && !ev(c) && !covers.has(eventId(c))).map(eventId);
    if (!ids.length) return;
    ids.forEach((id) => covers.set(id, ""));
    // a failed read keeps the "" placeholders: the icon fallback shows, and the same ids are not asked for again on every render
    fetchMyChatEvents(ids).then((rows) => { rows.forEach((r) => covers.set(r.id, r.images[0] || "")); paintCovers(); }).catch(() => {});
  }
  const tile = (c) => { const e = c.kind === "event" ? ev(c) : null, url = c.kind === "event" ? cover(c) : "";
    if (url) return `<span class="fd-thumb ph" style="background-image:url('${esc(url)}')"></span>`;
    return e ? `<span class="fd-thumb" style="background:${PAPER[e.paper] || "var(--bread)"};color:${e.paper === "jam" || e.paper === "brown" ? "var(--cream)" : "var(--brown)"}">${KINDS[e.kind] || "✨"}</span>` : `<span class="fd-thumb"${eventId(c) ? ` data-cover="${esc(eventId(c))}"` : ""} style="background:var(--bread);color:var(--brown)">${ic("people", "1.2em")}</span>`; };
  const who = (c, h) => (h === "me" ? "You" : h === c.host.handle ? c.host.name : c.members.find((m) => m.handle === h)?.name || personBy(h)?.name || h);
  const tag = (c) => (c.kind === "plan" ? "Planner update" : "Host update");
  const asker = (c) => (c.kind === "plan" ? "planner" : "host");
  const tagFor = (c, m) => (m.role === "question" ? `Question from the ${asker(c)}` : tag(c));
  const me = () => k.profile().handle || "";
  const bellLabel = (n) => (n ? n + " unread notification" + (n === 1 ? "" : "s") : "Notifications");
  // Host updates shown on the Notifications page count as seen there (for the bell only: the chat keeps its own unread line)
  const UPD_SEEN = PREFIX + "updates-seen";
  const seenUpdates = () => new Set(read(UPD_SEEN, []));
  const markUpdatesSeen = (ids) => { const s = seenUpdates(); ids.forEach((id) => s.add(id)); write(UPD_SEEN, [...s].slice(-300)); };
  const bellCount = () => { const seen = seenUpdates(); return notifications().unread + unreadUpdates(999).filter(({ msg: m }) => !seen.has(String(m.id))).length; }; // what the app told you + host updates not yet seen
  const paintBell = () => document.querySelectorAll("[data-bell]").forEach((b) => { const n = bellCount(); b.querySelector(".bl-dot")?.remove(); if (n) b.insertAdjacentHTML("beforeend", `<i class="bl-dot">${n > 9 ? "9+" : n}</i>`); b.setAttribute("aria-label", bellLabel(n)); });

  /** The bell on For you: shows how many unread notifications you have and opens the Notifications page. */
  const bell = () => { const n = bellCount(); return `<button type="button" class="sp-ico bell" data-bell aria-label="${bellLabel(n)}">${ic("bell", "1.3em")}${n ? `<i class="bl-dot">${n > 9 ? "9+" : n}</i>` : ""}</button>`; };

  /** "Updates for you" on For you: the newest official updates you haven't read yet, from hosts of events you have tickets for. */
  const updatesCard = () => { const list = unreadUpdates(2); if (!list.length) return "";
    return `<div class="fd-hrow"><h2 class="fd-h cut">Updates for you</h2><span class="fd-count">${unreadCount()}</span></div>
      <div class="fd-upds">${list.map(({ chat: c, msg: m }) => `<a class="fd-upd" href="#/chat/${esc(c.id)}"><span class="ch-tag">${tagFor(c, m)}</span><b>${esc(c.title)}</b><p>${esc(m.text)}</p><small>${esc(who(c, m.from))} · ${ago(m.at)} · open the group chat</small></a>`).join("")}</div>`; };

  /* ---------- Notifications: everything the app has told you, newest first (the bell opens this) ---------- */
  const NOTE_TILE = { thanks: "💛", doubt: "❓", event_alert: "✨", reminder: "⏰", friend_activity: "👋", requested: "🙋", joined: "🎟️", accepted: "🎉", declined: "💛", removed: "💛", waitlisted: "⏳", spot_open: "🎈", comment: "💬", update: "📣", changed: "🔁", cancelled: "🚫", saved_low: "⚡", saved_soldout: "🎫", saved_ended: "🏁" };
  const NOTE_GROUPS = [["all", "All", null], ["events", "Events", ["thanks", "event_alert", "reminder", "spot_open", "waitlisted", "comment", "changed", "cancelled", "saved_low", "saved_soldout", "saved_ended"]], ["friends", "Friends", ["friend_activity"]],
    ["requests", "Requests", ["requested", "joined", "accepted", "declined", "removed", "doubt"]], ["hosts", "Host updates", ["update"]]];
  const NOTES_SHOWN = 30; let noteFilter = "all", notesFor = ""; // notesFor: "Show older" was pressed by this account
  const held = new Set(); // notes that were unread when the page opened keep their highlight until you leave it
  window.addEventListener("pbj-signout", () => { noteFilter = "all"; notesFor = ""; held.clear(); });
  window.addEventListener("hashchange", () => { if (!location.hash.startsWith("#/notifications")) held.clear(); });
  /** A booking note ("You're in for … Say hi in the group chat.") opens that group chat, not the event page. The chat
   *  arrives with its own sync, so it's looked up here each time the page draws; until then the note opens the event. */
  const noteChat = (x) => (x.kind === "accepted" && x.event_id ? memberChats().find((c) => c.server && c.eventId === x.event_id) : null);
  /** Server notes and unread host updates in one list, newest first. */
  const allNotes = () => { const seen = seenUpdates(); return [
    ...notifications().items.map((x) => { const c = noteChat(x); return { id: "n" + x.id, nid: x.id, kind: x.kind, title: x.title, body: x.body, face: x.face, photo: x.photo, at: Date.parse(x.created_at) || 0, unread: !x.read_at, link: c ? `#/chat/${c.id}` : x.link || "#/notifications" }; }),
    ...unreadUpdates(999).map(({ chat: c, msg: m }) => ({ id: "u" + m.id, uid: String(m.id), kind: "update", title: m.text, body: c.title, at: m.at, unread: !seen.has(String(m.id)), link: `#/chat/${c.id}` })),
  ].sort((a, b) => b.at - a.at); };
  function renderNotifications() {
    document.title = "Notifications — PeanutButterJelly.fun";
    const all = allNotes(), groups = NOTE_GROUPS.filter(([id, , kinds]) => !kinds || all.some((x) => kinds.includes(x.kind)));
    if (!groups.some(([id]) => id === noteFilter)) noteFilter = "all";
    const kinds = NOTE_GROUPS.find(([id]) => id === noteFilter)[2], list = kinds ? all.filter((x) => kinds.includes(x.kind)) : all;
    const shown = notesFor && notesFor === savedUserId() ? list : list.slice(0, NOTES_SHOWN), older = list.length - shown.length;
    const fresh = notifications().items.filter((x) => !x.read_at).map((x) => x.id); // opening the page means you've seen them
    const freshUpdates = all.filter((x) => x.uid && x.unread).map((x) => x.uid); // ...host updates too
    all.forEach((x) => { if (x.unread) held.add(x.id); });
    list.forEach((x) => { x.unread = held.has(x.id); });
    let day = "";
    const rows = shown.map((x) => { const d = dayLabel(x.at), head = d !== day ? `<h2 class="fd-h cut nt-day">${d}</h2>` : ""; day = d;
      return `${head}<a class="ch-row ${x.unread ? "unread" : ""}" href="${esc(x.link)}">${x.face ? `<span class="nt-face">${bread({ name: x.title, photo: x.face })}</span>` : x.photo ? `<span class="fd-thumb ph" style="background-image:url('${esc(x.photo)}')"></span>` : `<span class="fd-thumb" style="background:var(--bread);color:var(--brown)">${NOTE_TILE[x.kind] || "🔔"}</span>`}<span class="ch-mid"><b>${esc(x.title)}</b>${x.body ? `<small class="ch-last">${esc(x.body)}</small>` : ""}</span><span class="ch-end"><small title="${esc(full(x.at))}">${ago(x.at)}</small>${x.unread ? `<i class="bl-dot">!</i>` : ""}</span></a>`; }).join("");
    app.innerHTML = `<header class="fd-top msg"><a class="sp-ico nt-back" href="#/" aria-label="Back"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></a><h1 class="cut">Notifications</h1><span></span></header>
      <div class="mg-main nt-page">
      ${groups.length > 1 ? `<div class="fd-chips nt-chips" role="tablist">${groups.map(([id, label]) => `<button type="button" class="fd-chip ${id === noteFilter ? "on" : ""}" data-nf="${id}" aria-pressed="${id === noteFilter}">${label}</button>`).join("")}</div>` : ""}
      ${rows ? `<div class="ch-list ch-notes nt-list">${rows}</div>${older > 0 || (notifications().more && noteFilter === "all") ? `<button type="button" class="btn small ghost" data-older>${older > 0 ? `Show ${older} older` : "Load older"}</button>` : ""}`
        : `<section class="sp-card msg-empty">${ic("bell", "3.4em")}<h2>Nothing yet</h2><p class="sp-sub">New events in Mumbai, reminders for events you're going to, friends going to the same events, your requests and updates from hosts all land here.</p></section>`}
      </div>`;
    if (fresh.length) markNotificationsRead(fresh);
    if (freshUpdates.length) { markUpdatesSeen(freshUpdates); paintBell(); }
    app.querySelectorAll("[data-nf]").forEach((b) => b.addEventListener("click", () => { noteFilter = b.dataset.nf; renderNotifications(); }));
    app.querySelector("[data-older]")?.addEventListener("click", async (e) => {
      if (older > 0) { notesFor = savedUserId(); renderNotifications(); return; }
      e.currentTarget.disabled = true; notesFor = savedUserId();
      if (!(await loadOlderNotifications())) toast("Couldn't load. Try again.");
      if (location.hash.startsWith("#/notifications")) renderNotifications();
    });
  }

  /* ---------- Messages: your group chats ---------- */
  /** One section of the Messages page: a heading and its chats. Empty sections are left out. */
  const chatSection = (head, chats) => !chats.length ? "" : `<h2 class="fd-h cut">${head}</h2><div class="ch-list">${chats.map((c) => { const kept = [...c.messages].reverse().filter((x) => !x.retracted), m = kept.find((x) => x.role !== "system") || kept[0], n = unreadIn(c);
    return `<a class="ch-row ${n ? "unread" : ""}" href="#/chat/${esc(c.id)}">${tile(c)}<span class="ch-mid"><b>${esc(c.title)}</b><small class="ch-last">${m?.role === "update" ? `<span class="ch-tag">Update</span> ` : m?.role === "question" ? `<span class="ch-tag">Question</span> ` : ""}${esc(m ? (m.from === "me" ? "You: " : m.role === "member" ? who(c, m.from) + ": " : "") + m.text : "")}</small><small class="ch-kind">${c.kind === "plan" ? "Sponty plan" : "Event"} · ${c.count ?? c.members.length} going${isClosed(c) ? " · Closed" : ""}${isMuted(c.id) ? " · Muted" : ""}</small></span><span class="ch-end"><small>${m ? ago(m.at) : ""}</small>${n ? `<i class="bl-dot ${isMuted(c.id) ? "muted" : ""}">${n}</i>` : ""}</span></a>`; }).join("")}</div>`;

  let msgTab = "in"; // "in" = events you're in, "mine" = events you host
  function renderMessages() {
    document.title = "Messages — PeanutButterJelly.fun";
    const name = (k.profile().name || "you").toLowerCase(), handle = k.profile().handle;
    // Two sections: the chats this person runs as a host (to see how the thread looks for their members),
    // and the chats of events they're going to or plans they got accepted into.
    const runs = (c) => c.runByMe || isHostChat(c) || canRun(c, handle); // my own event: tagged by the server, made by this device's dashboard, or under my handle
    const all = chatList().filter(runs);
    const real = new Set(all.filter((c) => c.server).map((c) => String(c.eventId)));
    const mine = all.filter((c) => !isHostChat(c) || !real.has(c.id.slice(2))); // one chat per event: the real one wins over this device's dashboard copy
    const list = memberChats().filter((c) => !runs(c));
    const unreadIn2 = list.reduce((n, c) => n + unreadIn(c), 0), shown = msgTab === "mine" ? mine : list;
    const empty = msgTab === "mine"
      ? `<section class="sp-card msg-empty">${ic("chat", "3.4em")}<h2>No event chats yet</h2><p class="sp-sub">List an event on the host dashboard and its chat shows up here.</p><div class="as-btns"><a class="btn small" href="/dashboard.html">List an event</a></div></section>`
      : `<section class="sp-card msg-empty">${ic("chat", "3.4em")}<h2>No group chats yet</h2><p class="sp-sub">Get a ticket or join a sponty plan and its chat shows up here.</p><div class="as-btns"><a class="btn small" href="#/">See what's on</a><button type="button" class="btn small ghost" data-people>Find people</button></div></section>`;
    app.innerHTML = `<header class="fd-top msg"><span></span><h1 class="cut">${esc(name)}</h1><button type="button" class="sp-ico" data-people aria-label="Find people">${ic("userplus", "1.3em")}</button></header>
      <div class="fd-tabs mg-tabs" role="tablist"><button type="button" role="tab" class="${msgTab === "in" ? "on" : ""}" data-mtab="in" aria-selected="${msgTab === "in"}">events you're in${unreadIn2 ? ` <i class="bl-dot">${unreadIn2}</i>` : ""}</button><button type="button" role="tab" class="${msgTab === "mine" ? "on" : ""}" data-mtab="mine" aria-selected="${msgTab === "mine"}">your events</button></div>
      <div class="mg-cols"><div class="mg-side"><section class="ch-how"><b>${msgTab === "mine" ? "Your events" : "Updates from your hosts"}</b><p>${msgTab === "mine" ? "This is each event chat you host, as your members see it. Send updates from the host dashboard and check here that they look right." : "Buy a ticket and the event's chat opens here. Only the host posts updates. Joined a Sponty plan? You're added once the planner accepts you."}</p></section>
      <a class="mg-entry" href="/dashboard.html"><b>Want to host?</b><span>Set up your host profile to run events and group chats</span></a></div>
      <div class="mg-main">
      ${shown.length ? chatSection(msgTab === "mine" ? "Your events" : "Events you're in", shown) : `<h2 class="fd-h cut">${msgTab === "mine" ? "Your events" : "Events you're in"}</h2>${empty}`}</div></div>`;
    readCovers(shown); paintCovers();
    app.querySelectorAll("[data-mtab]").forEach((b) => b.addEventListener("click", () => { msgTab = b.dataset.mtab; renderMessages(); }));
    // Find people buttons here are handled by the shared tap handler in spontysScreens.js (one tap, one window)
    // People who really host or plan (a host role on the account, a hosting or sponty plan post, or a chat they run) get the way into
    // their dashboard instead, with a count of members' doubts waiting for them (never their own questions)
    const entry = app.querySelector(".mg-entry"), asHost = () => {
      if (msgTab !== "mine") return; // "events you're in" keeps the "Want to host?" line; "your events" shows the way into the dashboard
      entry.href = "/dashboard.html"; entry.querySelector("b").textContent = "Run a chat"; entry.querySelector("span").textContent = "Open the host dashboard to send updates and answer doubts";
      const n = chatList().reduce((t, c) => t + pendingDoubts(c).filter((d) => d.from !== "me").length, 0); if (n) entry.insertAdjacentHTML("beforeend", `<i class="bl-dot">${n}</i>`);
    };
    const posted = [...myPosts(), ...(k.account.isSignedIn() ? postsFor("me")?.posts || [] : [])]; // on this device, and on the account
    // The account answer is remembered, so the card shows the right words straight away instead of flipping from "Want to host?" to "Run a chat"
    const HOST_KEY = "pbj-sponty-ishost", remembered = () => { try { return localStorage.getItem(HOST_KEY) === "1"; } catch { return false; } }, remember = (v) => { try { localStorage.setItem(HOST_KEY, v ? "1" : "0"); } catch {} };
    if (posted.some((p) => p.type === "host" || p.type === "plan") || chatList().some((c) => canRun(c, k.profile().handle)) || (k.account.isSignedIn() && remembered())) asHost();
    else if (k.account.configured()) k.account.hosting().then((d) => { remember(Boolean(d?.host_kind)); if (d?.host_kind && entry.isConnected) asHost(); }).catch(() => {});
  }

  // Updates and questions are the host's: their picture comes with the message, or with the chat
  const face = (c, m) => m.photo || (m.from === c.host?.handle ? c.host.photo : "");
  /** One question card in the chat: tap an option to answer; counts show once you have answered or it has closed. */
  const qCard = (c, m) => {
    const q = questionById(c, m.qid); if (!q) return "";
    const mine = q.answers.me, closed = q.status === "closed" || isClosed(c), show = Boolean(mine) || closed, t = tally(q), total = t.reduce((n, o) => n + o.n, 0) || 1, name = esc(who(c, m.from));
    return `<article class="ch-q ${closed ? "closed" : ""}" data-q="${esc(q.id)}" role="group" aria-labelledby="qt-${esc(q.id)}"><span class="ch-av">${bread({ name: who(c, m.from), photo: face(c, m) })}</span><div class="ch-bub">
      <header class="ch-h"><b>${name}</b><span class="ch-role">${asker(c).toUpperCase()}</span><time title="${esc(full(m.at))}" datetime="${iso(m.at)}">${ago(m.at)}</time></header>
      <p class="ch-qk">${closed ? "Question · closed" : "Question · optional"}</p><p class="ch-qt" id="qt-${esc(q.id)}">${esc(q.text)}</p>
      <div class="ch-opts">${t.map((o) => `<button type="button" class="ch-opt ${mine?.option === o.id ? "on" : ""}" data-opt="${esc(o.id)}" aria-pressed="${mine?.option === o.id}" ${closed ? "disabled" : ""}><span class="ch-fill" style="width:${show ? Math.round((o.n / total) * 100) : 0}%"></span><span class="ch-ol">${mine?.option === o.id ? "✓ " : ""}${esc(o.label)}</span>${show ? `<b aria-label="${o.n} chose this">${o.n}</b>` : ""}</button>`).join("")}</div>
      ${q.allowNote && mine && !closed ? `<form class="ch-qnote"><input name="n" value="${esc(mine.note || "")}" maxlength="140" placeholder="Add a note (optional)" aria-label="Add a short note" /><button type="submit" class="btn small ghost">Save</button></form>` : ""}
      <p class="ch-qf">${closed ? "Closed. Thanks for answering" : mine ? "You can change your answer until it closes" : "Tap an option to answer"}${show ? ` · ${Object.keys(q.answers).length} answered` : ""}</p></div></article>`; };

  /* ---------- One group chat ---------- */
  let demoN = 0, demoQ = 0;
  // One pair of window listeners for the whole app: every chat render used to add its own and never
  // remove them, so a long session piled up listeners that each re-painted a dead chat's boxes.
  let chatOffline = null;
  const connectivity = () => { if (location.hash.startsWith("#/chat/") && chatOffline) chatOffline(); };
  window.addEventListener("online", connectivity); window.addEventListener("offline", connectivity);

  function renderChat(id) {
    const c = chatById(id), mine = c && (isMine(c) || c.runByMe || isHostChat(c)) ? c : null; // yours as a member, or your own event read the way members read it
    window.__chatMissing = !mine;
    if (!mine) { window.__chatId = id; window.__chatPaint = null; document.title = "Messages — PeanutButterJelly.fun"; app.innerHTML = `<a class="back" href="#/messages">← Messages</a><section class="sp-card msg-empty"><h2>We couldn't find that chat</h2><p class="sp-sub">It opens when you get a ticket or are accepted into a plan.</p><a class="btn" href="#/messages">Back to messages</a></section>`; return; }
    document.title = `${c.title} — PeanutButterJelly.fun`;
    const lastSeen = seenAt(id); // what you had read before opening, so the "New" line can show
    window.__chatId = id; window.__chatPaint = null; // first let go of the last chat's painter, so marking this one read can't repaint (or mark read) the old one
    markRead(id);
    app.innerHTML = `<div class="ch-col"><a class="back" href="#/messages">← Messages</a>
      <header class="ch-head">${tile(c)}<div><h1 class="cut">${esc(c.title)}</h1><p class="sp-sub">${c.kind === "plan" ? "Sponty plan" : "Event"} · ${c.area ? esc(c.area) + " · " : ""}${asker(c) === "host" ? "Host" : "Planner"}: ${esc(c.host.name)}</p></div><button type="button" class="sp-ico ch-more" data-more aria-label="Chat options" aria-haspopup="dialog">${ic("dots", "1.3em")}</button></header>
      <p class="ch-off" id="ch-off" role="status" hidden>You're offline. You can read the chat, but you can't send until you're back online.</p>
      ${c.server && !c.cancelled && !isClosed(c) ? ticketCard(c.code) : ""}
      <button type="button" class="ch-people" data-going aria-label="${c.count ?? c.members.length} people going. See who is going" aria-haspopup="dialog">${c.members.slice(0, 5).map((m) => `<span class="ch-pav" title="${esc(m.name)}">${bread({ name: m.name })}</span>`).join("")}<span class="ch-going">${c.count ?? c.members.length} going</span><span class="ch-see">See who</span></button>
      <p class="ch-ro">${ic("chat", "1.2em")}<span>${isClosed(c) ? `This chat closed on ${closesAt(c).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} (${CHAT_LIFE_DAYS} days after the event). You can still read it.` : `Only ${esc(c.host.name)} posts here. Updates arrive the moment they are sent.${closesAt(c) ? ` It closes on ${closesAt(c).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}.` : ""}`}</span></p>
      <div class="ch-msgs" id="ch-msgs" role="log" aria-live="polite" aria-label="Group chat messages"></div>
      <div id="ch-compose"></div></div>`;
    readCovers([c]); paintCovers();
    const box = app.querySelector("#ch-msgs");
    const paint = () => {
      const cur = chatById(id); if (!cur) return;
      const nearBottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 240;
      let html = "", day = "", prev = null, shownNew = false;
      // Automatic notes stay brief: only the newest date change, and no welcome paragraph (the yellow box already says it)
      const isDate = (m) => m.role === "system" && /^(The host (set the date|changed the date or time)|The date (or time changed|is now set)):/.test(m.text); // the server's wording, then the older one
      const lastDate = [...cur.messages].reverse().find(isDate);
      const shown = cur.messages.filter((m) => !(isDate(m) && m !== lastDate) && !(m.role === "system" && m.text.startsWith("This is the group chat for this event.")));
      if (!shown.length) html = `<p class="ch-empty">No updates yet. ${esc(cur.host.name)} will post here, and you'll see it the moment they do.</p>`;
      const pin = cur.pinned && cur.messages.find((x) => x.id === cur.pinned && !x.retracted);
      if (pin) html = `<aside class="ch-pin" aria-label="Pinned update"><span class="ch-pinic" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h6l-1 5 3 3v2H7v-2l3-3z"/><path d="M12 14v6"/></svg></span><div class="ch-pinbody"><span class="ch-pinlab">Pinned by ${esc(cur.host.name)}</span><p>${esc(pin.text)}</p></div></aside>` + html;
      shown.forEach((m) => {
        if (m.retracted) { html += `<p class="ch-sys">${esc(cur.host.name)} withdrew an update.</p>`; prev = null; return; }
        const d = dayLabel(m.at); if (d !== day) { html += `<p class="ch-day"><span>${d}</span></p>`; day = d; prev = null; }
        if (!shownNew && lastSeen && m.at > lastSeen && m.role !== "system" && m.from !== "me") { html += `<p class="ch-new" id="ch-new"><span>New</span></p>`; shownNew = true; }
        if (m.role === "system") { html += `<p class="ch-sys">${esc(m.text)}</p>`; prev = null; return; }
        if (m.role === "question") { html += qCard(cur, m); prev = null; return; }
        const cont = prev && prev.from === m.from && m.at - prev.at < 5 * 60 * 1000 && prev.role === "update" && !m.fromDoubts && !prev.fromDoubts, nm = who(cur, m.from);
        html += `<article class="ch-upd ${cont ? "cont" : ""}" aria-label="${asker(cur)} update from ${esc(nm)}, ${ago(m.at)}"><span class="ch-av">${cont ? "" : bread({ name: nm, photo: face(cur, m) })}</span><div class="ch-bub">${cont ? "" : `<header class="ch-h"><b>${esc(nm)}</b><span class="ch-role">${asker(cur).toUpperCase()}</span><time title="${esc(full(m.at))}" datetime="${iso(m.at)}">${ago(m.at)}${m.edited ? " · edited" : ""}</time></header>`}${m.fromDoubts ? `<p class="ch-re">${ic("chat", "1em")} Answering questions from the group</p>` : ""}${m.fromDoubts ? answerParts(m.text).map((x) => `<div class="qa">${x.q ? `<p class="qa-q">${esc(x.q)}</p>` : ""}${x.a ? `<p class="ch-body">${esc(x.a)}</p>` : ""}</div>`).join("") : `<p class="ch-body">${esc(m.text)}</p>`}</div></article>`;
        prev = m;
      });
      box.innerHTML = html;
      const first = !box.dataset.n; box.dataset.n = cur.messages.length;
      if (first) setTimeout(() => (document.getElementById("ch-new") || box.lastElementChild)?.scrollIntoView({ block: document.getElementById("ch-new") ? "start" : "end" }), 80); // after the page has jumped to the top
      else if (nearBottom) box.lastElementChild?.scrollIntoView({ block: "end", behavior: "smooth" });
    };
    // Members cannot write in the chat. They can send the host or planner one short private doubt (and see its state); only the host or planner reads it.
    const compose = app.querySelector("#ch-compose");
    const paintCompose = () => {
      const cur = chatById(id); if (!cur) return;
      if (cur.cancelled || isClosed(cur)) app.querySelector(".ch-col > .tk-card")?.remove(); // cancelled or closed while the chat is open
      if (cur.cancelled) { compose.innerHTML = `<p class="ch-lock">${ic("chat", "1.2em")}<span>This event was cancelled by the host.</span></p>`; return; }
      const inp = compose.querySelector("input"), typing = inp?.value || "", focus = document.activeElement === inp, left = doubtsLeft(cur), mine = myDoubts(cur), who2 = esc(cur.host.name);
      if (isClosed(cur)) { compose.innerHTML = `<p class="ch-lock">${ic("chat", "1.2em")}<span>This chat is closed, so questions and doubts are off. Thanks for coming.</span></p>`; return; }
      compose.innerHTML = `<section class="ch-doubt" aria-labelledby="ch-dh"><h2 id="ch-dh">Last-minute doubt?</h2><p>Ask ${who2} privately. Only they see it. If it helps everyone, they'll post an update here.</p>
          ${left ? `<form id="ch-df" autocomplete="off"><div class="ch-dbox"><input name="d" maxlength="${DOUBT_MAX}" placeholder="Type your question" aria-label="Your question for ${who2}" /><button type="submit" class="btn small" ${navigator.onLine ? "" : "disabled"}>Send</button></div><small class="ch-dcount"><span id="ch-dn">0</span>/${DOUBT_MAX} · ${left} of ${DOUBT_LIMIT} left</small></form>` : `<p class="ch-dcount">You've used all ${DOUBT_LIMIT} questions for this chat.</p>`}
          ${mine.length ? `<ul class="ch-dlist">${mine.map((d) => `<li><span>${esc(d.text)}</span><i class="${DOUBT_CLASS[d.status] || "sent"}">${d.status === "answered" ? "Answered in an update" : "Sent · only " + who2 + " sees it"}</i></li>`).join("")}</ul>` : ""}</section>`;
      const f = compose.querySelector("#ch-df");
      if (f) {
        const n = compose.querySelector("#ch-dn"); f.d.value = typing; n.textContent = typing.length; if (focus) f.d.focus();
        f.d.addEventListener("input", () => { n.textContent = f.d.value.length; });
        f.addEventListener("submit", async (e) => {
          e.preventDefault(); const t = f.d.value, now = chatById(id);
          if (now.server) {
            if (!t.trim()) return;
            f.querySelector("[type=submit]").disabled = true; f.d.value = "";
            const r = await sendServerDoubt(now, t.trim().slice(0, DOUBT_MAX));
            toast(r.ok ? "Sent privately" : r.message);
            paintCompose(); const box2 = compose.querySelector("input"); if (!r.ok && box2) box2.value = t; // what you typed isn't lost
            return;
          }
          f.d.value = ""; if (sendDoubt(id, t)) toast("Sent privately"); else if (t.trim()) toast("Keep it under 160 characters"); });
      }
    };
    chatOffline = () => { const o = app.querySelector("#ch-off"); if (o) o.hidden = navigator.onLine; paintCompose(); };
    app.querySelector("#ch-off").hidden = navigator.onLine;
    app.querySelector("[data-more]").addEventListener("click", () => openOptions(id));
    app.querySelector("[data-going]").addEventListener("click", () => openGoing(id));
    paint(); paintCompose();
    const reply = async (qid, option, note, done) => {
      const now = chatById(id);
      if (!now.server) { if (answerQuestion(id, qid, option, note)) toast(done); return; }
      const r = await answerServerQuestion(now, qid, option, note);
      toast(r.ok ? done : r.message);
    };
    box.addEventListener("click", (e) => { const b = e.target.closest("[data-opt]"); if (!b) return; const card = b.closest("[data-q]"); const f = card.querySelector(".ch-qnote input"); reply(card.dataset.q, b.dataset.opt, f?.value || "", "Answer sent"); });
    box.addEventListener("submit", (e) => { const f = e.target.closest(".ch-qnote"); if (!f) return; e.preventDefault(); const card = f.closest("[data-q]"), cur = chatById(id), q = questionById(cur, card.dataset.q); if (q?.answers.me) reply(q.id, q.answers.me.option, f.n.value, "Note saved"); });
    // Called when a message or a setting changes while this chat is open. It marks read only when something is unread,
    // because markRead itself announces a change, which would call this again forever.
    window.__chatPaint = () => { if (window.__chatId !== id) return; const cur = chatById(id); if (cur && unreadIn(cur) > 0) markRead(id); paint(); paintCompose(); };
    // Live delivery only announces new messages; while a question is open, look again so closing it and new answers show too
    const watch = setInterval(() => { if (!box.isConnected) return clearInterval(watch); const cur = chatById(id); if (!document.hidden && cur?.server && openQuestion(cur)) syncServerChats(); }, 15000);
  }

  /* ---------- Chat options: mute, report ---------- */
  function sheet(html, onWire) {
    const back = document.createElement("div"); back.className = "wd-back";
    back.innerHTML = `<div class="wd-card ch-sheet" role="dialog" aria-modal="true">${html}</div>`;
    document.body.append(back);
    const letters = k.cut(back); // the title is cut like the site's headlines
    const close = () => { document.removeEventListener("keydown", onKey); back.classList.remove("show"); setTimeout(() => { letters.forEach((l) => l.dispose()); back.remove(); }, 200); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    back.addEventListener("click", (e) => { if (e.target === back || e.target.closest("[data-cancel]")) close(); });
    onWire(back, close); requestAnimationFrame(() => back.classList.add("show"));
  }
  function openOptions(id) {
    const c = chatById(id); if (!c) return;
    sheet(`<h2 class="cut">Chat options</h2><p class="sp-sub">${esc(c.title)}</p>
      <div class="ch-opts-list"><button type="button" class="btn small ghost" data-mute>${isMuted(id) ? "Unmute this chat" : "Mute this chat"}</button><p class="gt-note">Muted chats stop showing badges and "Updates for you" cards. You can still open them.</p>
      <button type="button" class="btn small ghost" data-report>Report this chat</button>
      <button type="button" class="btn small ghost ch-leave" data-leave>Leave this chat</button></div>
      <div class="wd-btns"><button type="button" class="btn small" data-cancel>Done</button></div>`, (back, close) => {
      back.querySelector("[data-mute]").addEventListener("click", () => { toast(toggleMute(id) ? "Chat muted" : "Chat unmuted"); close(); });
      back.querySelector("[data-report]").addEventListener("click", () => { close(); setTimeout(() => openReport(id), 220); });
      back.querySelector("[data-leave]").addEventListener("click", () => { close(); setTimeout(() => openLeave(id), 220); });
    });
  }
  function openGoing(id) {
    const c = chatById(id); if (!c) return;
    const total = c.count ?? c.members.length;
    // a real chat knows who is going by first name, if they chose to show it; everyone else is only counted
    const list = (cur) => {
      const rest = total - cur.members.length;
      return cur.members.map((m) => `<li><span class="ch-pav">${bread({ name: m.name })}</span><b>${esc(m.handle === "me" ? "You" : m.name)}</b>${m.handle === "me" ? (cur.server && cur.hidden !== false ? "<small>Name hidden</small>" : "") : cur.server ? "" : `<small>${esc(m.handle)}</small>`}</li>`).join("") + (rest > 0 ? `<li><b>+ ${rest} more</b></li>` : "");
    };
    sheet(`<h2 class="cut">Who's going</h2><p class="sp-sub">${esc(c.title)} · ${total} ${total === 1 ? "person" : "people"}</p>
      <ul class="ch-whos">${list(c)}</ul>
      ${c.server ? `<div class="ch-show"><div><b id="ch-show-t">Show my name</b><small id="ch-show-n">When on, others going see your first name. The ${asker(c)} always sees you.</small></div><button type="button" class="sp-switch" role="switch" aria-checked="${c.hidden === false}" aria-labelledby="ch-show-t" aria-describedby="ch-show-n" data-show></button></div>` : ""}
      <p class="gt-note">Only the ${asker(c)} writes in this chat. Everyone going can read it.</p>
      <div class="wd-btns"><button type="button" class="btn small" data-cancel>Done</button></div>`, (back) => {
      back.querySelector("[data-show]")?.addEventListener("click", async (e) => {
        const sw = e.currentTarget, on = sw.getAttribute("aria-checked") !== "true";
        sw.disabled = true; sw.setAttribute("aria-checked", on);
        const ok = await saveHidden(c, !on);
        sw.disabled = false;
        if (!ok) { sw.setAttribute("aria-checked", !on); toast("Couldn't save. Try again."); return; }
        back.querySelector(".ch-whos").innerHTML = list({ ...(chatById(id) || c), hidden: !on });
      });
    });
  }
  function openLeave(id) {
    const c = chatById(id); if (!c) return;
    sheet(`<h2 class="cut">Leave this chat?</h2><p class="sp-sub">${esc(c.title)}</p>
      <p class="gt-note">${c.kind === "plan" ? "You'll also give up your spot in the plan." : "You'll stop getting updates here."} You can join again later.</p>
      <div class="wd-btns"><button type="button" class="btn small ghost" data-cancel>Stay</button><button type="button" class="btn small" data-yes>Leave</button></div>`, (back, close) => {
      back.querySelector("[data-yes]").addEventListener("click", async (e) => {
        const yes = e.currentTarget; yes.disabled = true;
        const left = await leaveChat(id); close();
        if (!left) { toast("Couldn't leave. Try again."); return; }
        toast("You left the chat"); location.hash = "#/messages";
      });
    });
  }
  function openReport(id) {
    const c = chatById(id); if (!c) return;
    sheet(`<form id="ch-rep"><h2 class="cut">Report this chat</h2><p class="sp-sub">Tell PBJ what's wrong. The ${asker(c)} won't be told who reported.</p>
      <fieldset class="ch-reasons"><legend class="sr">Reason</legend>${REPORT_REASONS.map((r, i) => `<label class="ch-reason"><input type="radio" name="r" value="${esc(r)}" ${i === 0 ? "checked" : ""} /> ${esc(r)}</label>`).join("")}</fieldset>
      <textarea name="n" maxlength="300" placeholder="Anything else we should know? (optional)" aria-label="More details"></textarea>
      <div class="wd-btns"><button type="button" class="btn small ghost" data-cancel>Cancel</button><button type="submit" class="btn small">Send report</button></div></form>`, (back, close) => {
      back.querySelector("#ch-rep").addEventListener("submit", (e) => { e.preventDefault(); const f = e.target; reportChat(id, f.r.value, f.n.value); close(); toast("Report sent"); });
    });
  }

  /* ---------- Get a ticket (this is where the event's chat opens) ---------- */
  function openTicket(title, after) {
    const e = EVENTS.find((x) => x.title === title); if (!e) return;
    const free = /free/i.test(e.price);
    const back = document.createElement("div"); back.className = "wd-back";
    back.innerHTML = `<form class="wd-card" role="dialog" aria-modal="true" aria-label="Get your ticket"><h2>${free ? "Reserve your spot" : "Get your ticket"}</h2><p class="sp-sub">${esc(e.title)} · ${esc(e.price)}</p>
      <p class="gt-note">You're signed in, so the host's updates reach you in Messages, on For you and on the bell. If someone buys without an account, we send theirs to the email or number they give.</p>
      <p class="gt-note"><b>Demo:</b> no payment is taken.</p>
      <div class="wd-btns"><button type="button" class="btn small ghost" data-cancel>Cancel</button><button type="submit" class="btn small">${free ? "Reserve" : "Get ticket"}</button></div></form>`;
    document.body.append(back);
    const close = () => { document.removeEventListener("keydown", onKey); back.classList.remove("show"); setTimeout(() => back.remove(), 200); };
    const onKey = (ev2) => { if (ev2.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    back.addEventListener("click", (ev2) => { if (ev2.target === back || ev2.target.closest("[data-cancel]")) close(); });
    back.querySelector("form").addEventListener("submit", (ev2) => {
      ev2.preventDefault(); const id = buyTicket(title, { loggedIn: true }); close();
      toast("You're in!"); after?.(id);
    });
    requestAnimationFrame(() => { back.classList.add("show"); back.querySelector("button[type=submit]").focus({ preventScroll: true }); });
  }

  /** Re-draws what needs it when a message arrives (here or in another tab of this browser). */
  onChats(() => {
    const h = location.hash;
    if (h.startsWith("#/chat/") && window.__chatId) {
      const there = isMine(chatById(window.__chatId));
      if (window.__chatPaint && there) window.__chatPaint();
      else if (window.__chatPaint ? !there : window.__chatMissing && there) { window.__chatPaint = null; window.__chatMissing = false; renderChat(window.__chatId); }
    }
    else if (h.startsWith("#/messages")) renderMessages();
    else if (h.startsWith("#/notifications")) renderNotifications();
    paintBell();
    document.querySelectorAll(".sp-dock [data-r='messages']").forEach((a) => a.classList.toggle("has", unreadCount() > 0));
  });

  return { renderMessages, renderNotifications, renderChat, bell, updatesCard, openTicket, hasTicket, chatIdForEvent, unreadCount };
}
