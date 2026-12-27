// Comments on a real event (the server: backend/app/api/routes/comments.py). Anyone can read them; writing needs a sign-in.
// commentsSection(slot, eventId, account) fills a box on the event page; commentCounts(ids) feeds the little bubble on cards.
import { boredSlice } from "./boredSlice.js";
import { apiReady, currentSession, apiCall } from "./auth.js";
import { esc, safeImg } from "./spontysStore.js";

const API = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const MAX = 500;
/** The server path for an event's comments, or for a post's (a post key has a colon in it: "post:t3"). */
const base = (id) => (id.includes(":") ? `/api/posts/${encodeURIComponent(id)}` : `/api/events/${encodeURIComponent(id)}`);

const ago = (iso) => { const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000); return s < 60 ? "now" : s < 3600 ? Math.floor(s / 60) + "m" : s < 86400 ? Math.floor(s / 3600) + "h" : Math.floor(s / 86400) + "d"; };

/** The path, with the person's sign-in when there is one (so "mine" and "can delete" come back right). null when the server can't be reached. */
async function call(path, opts) {
  if (!apiReady()) return null;
  const s = await currentSession().catch(() => null);
  try {
    if (s) return await apiCall(s, path, opts);
    if (opts?.method && opts.method !== "GET") return null;
    const r = await fetch(API + path);
    return r.ok ? r.json() : null;
  } catch (e) { if (e.status) throw e; return null; }
}

/** { event id or post key: number of comments } for up to 50 events at once ({} when unknown). */
export async function commentCounts(ids) {
  const real = [...new Set(ids)].filter((i) => /^([a-z0-9-]{3,40}|post:[\w-]{1,30}|mine:[0-9a-f-]{36}:[\w-]{1,30})$/.test(i)).slice(0, 50);
  if (!real.length) return {};
  return (await call(`/api/comment-counts?ids=${real.join(",")}`).catch(() => null)) || {};
}

const avatar = (b) => `<span class="cm-av">${safeImg(b.avatar_url) ? `<img src="${esc(safeImg(b.avatar_url))}" alt="" loading="lazy">` : esc((b.full_name || b.handle || "?").slice(0, 1).toUpperCase())}</span>`;

/** The comments box on an event page: the list, a box to write in, and delete for your own (or anything, if it is your event).
 *  focus: a comment's id (from a bell note): the server sends that one along even when it's past the newest 100, and once
 *  drawn the page scrolls to it and lights it up for a moment, so the host spots it in a long list. */
export function commentsSection(slot, eventId, account, { popup = false, onCount, focus = 0 } = {}) {
  let data = null, busy = false, draft = "";
  let replyTo = null; // { top: id of the thread, name: who is being answered, text: what the reply starts with }
  const open = new Set(); // threads whose replies are showing (a thread with one reply always shows it)
  const reveal = () => { // once, after the first answer from the server
    if (!focus) return;
    const el = slot.querySelector(`.cm-item[data-id="${focus}"]`);
    focus = 0;
    if (!el) return; // the comment was taken down meanwhile: the page already sits at the comments
    el.classList.add("cm-hit");
    el.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const form = (reply, ph) => `<form class="cm-form" ${reply ? `data-parent="${reply}"` : ""}><label class="hs-sr" for="cm-box${reply ? "-r" : ""}">${ph}</label><textarea id="cm-box${reply ? "-r" : ""}" maxlength="${MAX}" rows="2" placeholder="${ph}"></textarea>
        <div class="cm-row"><small class="cm-count">0/${MAX}</small><span class="cm-btns">${reply ? `<button type="button" class="btn small ghost" data-cancel>Cancel</button>` : ""}<button type="submit" class="btn small" disabled>${reply ? "Reply" : "Post"}</button></span></div></form>`;
  /** The server sends one flat list: top comments (newest first) and replies. Replies go under their comment, oldest first;
   *  a reply whose comment is past the newest 100 stands on its own. */
  const threads = () => {
    const all = data?.comments || [], ids = new Set(all.map((c) => c.id)), kids = new Map();
    all.filter((c) => c.parent_id && ids.has(c.parent_id)).forEach((c) => kids.set(c.parent_id, [...(kids.get(c.parent_id) || []), c]));
    return all.filter((c) => !c.parent_id || !ids.has(c.parent_id)).map((c) => ({ c, replies: (kids.get(c.id) || []).sort((x, y) => x.id - y.id) }));
  };
  const paint = () => {
    if (!slot.isConnected) return;
    const signed = account.isSignedIn();
    const row = (c, top, isReply) => `<div class="cm-item ${isReply ? "cm-reply" : ""}" data-id="${c.id}">
      ${c.by.handle ? `<a href="#/u/${esc(c.by.handle)}" aria-label="${esc(c.by.full_name || c.by.handle)}'s profile">${avatar(c.by)}</a>` : avatar(c.by)}
      <div><p class="cm-who"><a href="#/u/${esc(c.by.handle)}">${esc(c.by.full_name || c.by.handle)}</a>${c.by_host ? ` <span class="cm-host">Host</span>` : ""} <small>${ago(c.at)}</small></p><p class="cm-text">${esc(c.body)}</p>
        <p class="cm-act"><button type="button" class="cm-rep" data-reply="${top}" data-name="${esc(c.by.full_name || c.by.handle || "")}" data-at="${isReply ? esc(c.by.handle || "") : ""}">Reply</button></p></div>
      ${c.can_delete ? `<button type="button" class="cm-del" data-del="${c.id}" aria-label="Delete this ${isReply ? "reply" : "comment"}">Delete</button>` : ""}</div>`;
    const list = threads().map(({ c, replies }) => {
      const shown = replies.length === 1 || open.has(c.id) || replyTo?.top === c.id;
      return `<li class="cm-thread" data-thread="${c.id}">${row(c, c.id, false)}
        ${replies.length > 1 ? `<button type="button" class="cm-tog" data-tog="${c.id}" aria-expanded="${shown}">${shown ? "Hide replies" : `View ${replies.length} replies`}</button>` : ""}
        ${replies.length && shown ? `<ul class="cm-replies">${replies.map((r) => `<li>${row(r, c.id, true)}</li>`).join("")}</ul>` : ""}
        ${replyTo?.top === c.id ? `<div class="cm-replies">${form(c.id, `Reply to ${esc(replyTo.name)}`)}</div>` : ""}</li>`;
    }).join("");
    if (data) onCount?.(data.count);
    slot.innerHTML = `${popup ? "" : `<h2 class="ep-h" data-ic="chat" id="comments">Comments${data?.count ? ` · ${data.count}` : ""}</h2>`}
      ${signed ? form(0, "Ask a question or say hi")
        : `<p class="sp-sub">Sign in to join in.</p><button type="button" class="btn small" data-signin-cm>Sign in</button>`}
      ${data === null ? `<p class="sp-sub">Loading…</p>` : list ? `<ul class="cm-list">${list}</ul>` : boredSlice("No comments yet", "Be the first!", "bs-sm")}`;
    slot.querySelector("[data-signin-cm]")?.addEventListener("click", () => account.openSheet());
    slot.querySelectorAll("form.cm-form").forEach((f) => {
      const parent = f.dataset.parent ? +f.dataset.parent : null, box = f.querySelector("textarea"), btn = f.querySelector("button[type=submit]"), count = f.querySelector(".cm-count");
      box.value = parent ? replyTo?.text || "" : draft;
      if (parent) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
      btn.disabled = busy || !box.value.trim(); count.textContent = `${box.value.length}/${MAX}`;
      box.addEventListener("input", () => { if (!parent) draft = box.value; else if (replyTo) replyTo.text = box.value; count.textContent = `${box.value.length}/${MAX}`; btn.disabled = busy || !box.value.trim(); });
      f.querySelector("[data-cancel]")?.addEventListener("click", () => { replyTo = null; paint(); });
      f.addEventListener("submit", async (ev) => {
        ev.preventDefault(); const text = box.value.trim(); if (!text || busy) return;
        busy = true; btn.disabled = true;
        try {
          await call(`${base(eventId)}/comments`, { method: "POST", body: parent ? { body: text, parent_id: parent } : { body: text } });
          if (parent) { open.add(parent); replyTo = null; } else draft = "";
          await load();
        } catch (e) {
          busy = false; btn.disabled = false;
          count.textContent = e.status === 429 ? "That's a lot of comments for now. Try again a little later." : e.status === 404 && parent ? "That comment is gone." : "That didn't send. Try again.";
          return;
        }
        busy = false; paint();
      });
    });
    slot.querySelectorAll("[data-reply]").forEach((b) => b.addEventListener("click", () => {
      if (!account.isSignedIn()) { account.openSheet(); return; }
      replyTo = { top: +b.dataset.reply, name: b.dataset.name, text: b.dataset.at ? `@${b.dataset.at} ` : "" }; paint();
      slot.querySelector(`[data-thread="${b.dataset.reply}"] .cm-form`)?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }));
    slot.querySelectorAll("[data-tog]").forEach((b) => b.addEventListener("click", () => { const id = +b.dataset.tog; if (open.has(id)) open.delete(id); else open.add(id); if (replyTo?.top === id) replyTo = null; paint(); }));
    slot.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      try { await call(`/api/comments/${b.dataset.del}`, { method: "DELETE" }); await load(); } catch { b.disabled = false; }
    }));
  };
  const load = async () => {
    const got = await call(`${base(eventId)}/comments${focus ? `?focus=${focus}` : ""}`).catch(() => null);
    data = got || data || { count: 0, comments: [] };
    const hit = focus && data.comments.find((c) => c.id === focus);
    if (hit?.parent_id) open.add(hit.parent_id); // a bell note for a reply opens its thread
    paint();
    if (got) reveal();
  };
  paint(); load();
}

/** Puts the number of comments next to every bubble on screen (a bubble marked data-cm="<event id>"), as pages are drawn. */
export function watchCounts(app) {
  let queued = false;
  const run = async () => {
    queued = false;
    const els = [...app.querySelectorAll("[data-cm]:not([data-cmd])")]; if (!els.length) return;
    els.forEach((el) => { el.dataset.cmd = "1"; });
    const counts = await commentCounts(els.map((el) => el.dataset.cm));
    els.forEach((el) => { const n = counts[el.dataset.cm]; if (n && el.isConnected) { el.insertAdjacentHTML("beforeend", `<b class="fd-cn">${n}</b>`); el.setAttribute("aria-label", `${n} comment${n === 1 ? "" : "s"}`); } });
  };
  new MutationObserver(() => { if (!queued) { queued = true; setTimeout(run, 0); } }).observe(app, { childList: true, subtree: true });
}

/** The comments for one event in a pop-up window on top of whatever page you are on (so a tap on the bubble never takes you away from the feed). */
export function openComments(eventId, title, account, openEvent, cut) {
  const back = document.createElement("div"); back.className = "cm-back";
  back.innerHTML = `<div class="cm-sheet" role="dialog" aria-modal="true" aria-label="Comments on ${esc(title)}">
    <header class="cm-head"><div><h2 class="cm-h cut">Comments</h2><p class="cm-ev"><span>${esc(title)}</span><span class="cm-n"></span></p></div>
      <button type="button" class="cm-x" aria-label="Close"><svg viewBox="0 0 24 24" width="1.3em" height="1.3em" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>
    <section class="cm" id="cm-pop"></section>
    ${openEvent ? `<footer class="cm-foot"><a class="fd-link" href="${esc(openEvent)}" data-close>Open the event →</a></footer>` : ""}</div>`;
  document.body.append(back); requestAnimationFrame(() => back.classList.add("show"));
  const letters = cut ? cut(back) : [];
  const opener = document.activeElement;
  const onKey = (e) => { if (e.key === "Escape") close(); };
  const close = () => { document.removeEventListener("keydown", onKey); back.classList.remove("show"); setTimeout(() => { letters.forEach((l) => l.dispose()); back.remove(); }, 200); opener?.focus?.(); };
  document.addEventListener("keydown", onKey);
  back.addEventListener("click", (e) => { if (e.target === back || e.target.closest(".cm-x, [data-close]")) close(); });
  commentsSection(back.querySelector("#cm-pop"), eventId, account, { popup: true, onCount: (n) => { back.querySelector(".cm-n").textContent = n ? ` · ${n} ${n === 1 ? "comment" : "comments"}` : ""; } });
}
