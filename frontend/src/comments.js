// Comments on a real event (the server: backend/app/api/routes/comments.py). Anyone can read them; writing needs a sign-in.
// commentsSection(slot, eventId, account) fills a box on the event page; commentCounts(ids) feeds the little bubble on cards.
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

const avatar = (b) => (safeImg(b.avatar_url) ? `<img class="cm-av" src="${esc(safeImg(b.avatar_url))}" alt="" loading="lazy">` : `<span class="cm-av">${esc((b.full_name || b.handle || "?").slice(0, 1).toUpperCase())}</span>`);

/** The comments box on an event page: the list, a box to write in, and delete for your own (or anything, if it is your event). */
export function commentsSection(slot, eventId, account, { popup = false, onCount } = {}) {
  let data = null, busy = false;
  const paint = () => {
    if (!slot.isConnected) return;
    const signed = account.isSignedIn();
    // Replies sit under the comment they answer (one level: you reply to a comment, never to a reply)
    const all = data?.comments || [], ids = new Set(all.map((c) => c.id)), kids = {}, tops = [];
    for (const c of all) { if (c.parent_id && ids.has(c.parent_id)) (kids[c.parent_id] ??= []).unshift(c); else tops.push(c); }
    const item = (c, replies = "") => `<li class="cm-item" data-id="${c.id}">
      ${c.by.handle ? `<a href="#/u/${esc(c.by.handle)}" aria-label="${esc(c.by.full_name || c.by.handle)}'s profile">${avatar(c.by)}</a>` : avatar(c.by)}
      <div><p class="cm-who"><a href="#/u/${esc(c.by.handle)}">${esc(c.by.full_name || c.by.handle)}</a>${c.by_host ? `<span class="cm-host">Host</span>` : ""} <small>${ago(c.at)}</small></p><p class="cm-text">${esc(c.body)}</p>
      ${signed && c.can_reply ? `<button type="button" class="cm-rbtn" data-reply="${c.id}">Reply</button>` : ""}</div>
      ${c.can_delete ? `<button type="button" class="cm-del" data-del="${c.id}" aria-label="Delete this comment">Delete</button>` : ""}${replies}</li>`;
    const list = tops.map((c) => item(c, kids[c.id] ? `<ul class="cm-replies">${kids[c.id].map((r) => item(r)).join("")}</ul>` : "")).join("");
    if (data) onCount?.(data.count);
    slot.innerHTML = `${popup ? "" : `<h2 class="ep-h" data-ic="chat" id="comments">Comments${data?.count ? ` · ${data.count}` : ""}</h2>`}
      ${signed ? `<form class="cm-form"><label class="hs-sr" for="cm-box">Write a comment</label><textarea id="cm-box" maxlength="${MAX}" rows="2" placeholder="Ask a question or say hi"></textarea>
        <div class="cm-row"><small class="cm-count">0/${MAX}</small><button type="submit" class="btn small" disabled>Post</button></div></form>`
        : `<p class="sp-sub">Sign in to join in.</p><button type="button" class="btn small" data-signin-cm>Sign in</button>`}
      ${data === null ? `<p class="sp-sub">Loading…</p>` : list ? `<ul class="cm-list">${list}</ul>` : `<p class="sp-sub cm-none">No comments yet. Be the first!</p>`}`;
    slot.querySelector("[data-signin-cm]")?.addEventListener("click", () => account.openSheet());
    const form = slot.querySelector(".cm-form"), box = form?.querySelector("textarea"), btn = form?.querySelector("button");
    box?.addEventListener("input", () => { form.querySelector(".cm-count").textContent = `${box.value.length}/${MAX}`; btn.disabled = busy || !box.value.trim(); });
    form?.addEventListener("submit", async (ev) => {
      ev.preventDefault(); const text = box.value.trim(); if (!text || busy) return;
      busy = true; btn.disabled = true;
      try {
        await call(`${base(eventId)}/comments`, { method: "POST", body: { body: text } });
        await load();
      } catch (e) {
        busy = false; btn.disabled = false;
        slot.querySelector(".cm-count").textContent = e.status === 429 ? "That's a lot of comments for now. Try again a little later." : "That didn't send. Try again.";
        return;
      }
      busy = false; paint();
    });
    // The host's Reply opens a small box right under the comment (one per comment; Cancel closes it)
    slot.querySelectorAll("[data-reply]").forEach((b) => b.addEventListener("click", () => {
      const li = b.closest(".cm-item");
      const open = li.querySelector(".cm-rform");
      if (open) { open.querySelector("textarea").focus(); return; }
      const f = document.createElement("form"); f.className = "cm-form cm-rform";
      f.innerHTML = `<label class="hs-sr" for="cm-r${b.dataset.reply}">Write a reply</label><textarea id="cm-r${b.dataset.reply}" maxlength="${MAX}" rows="2" placeholder="Reply as the host"></textarea>
        <div class="cm-row"><small class="cm-count">0/${MAX}</small><span class="cm-rrow"><button type="button" class="cm-rbtn" data-cancel>Cancel</button><button type="submit" class="btn small" disabled>Reply</button></span></div>`;
      const sub = li.querySelector(".cm-replies"); sub ? li.insertBefore(f, sub) : li.append(f);
      const rbox = f.querySelector("textarea"), rbtn = f.querySelector('button[type="submit"]');
      rbox.focus();
      rbox.addEventListener("input", () => { f.querySelector(".cm-count").textContent = `${rbox.value.length}/${MAX}`; rbtn.disabled = busy || !rbox.value.trim(); });
      f.querySelector("[data-cancel]").addEventListener("click", () => f.remove());
      f.addEventListener("submit", async (ev) => {
        ev.preventDefault(); const text = rbox.value.trim(); if (!text || busy) return;
        busy = true; rbtn.disabled = true;
        try { await call(`${base(eventId)}/comments`, { method: "POST", body: { body: text, parent_id: Number(b.dataset.reply) } }); busy = false; await load(); }
        catch (e) { busy = false; rbtn.disabled = false; f.querySelector(".cm-count").textContent = e.status === 429 ? "That's a lot of comments for now. Try again a little later." : "That didn't send. Try again."; }
      });
    }));
    slot.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      try { await call(`/api/comments/${b.dataset.del}`, { method: "DELETE" }); await load(); } catch { b.disabled = false; }
    }));
  };
  const load = async () => { data = (await call(`${base(eventId)}/comments`).catch(() => null)) || data || { count: 0, comments: [] }; paint(); };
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
