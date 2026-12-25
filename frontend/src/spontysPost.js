// "Create a post": the sheet behind "+ > add an event or gem" on the member app.
// Step 1 finds the event (or lets you type your own), step 2 is the post itself: what it is (I went / I'm going / I'm hosting / Sponty plan),
// a few quirky details, photos and a story.
// Signed in (with the server set up), posts live on the account and every signed-in member can see them (backend/app/api/routes/posts.py).
// Photos go to the person's own folder in storage (images/<id>/posts/). "I'm hosting" and "Sponty plan" first make the REAL event or
// plan, the same way the host dashboard saves one (eventsStore.saveEvents), so people can join it from the feed.
// On a copy of the site without the server, posts are kept in this browser (localStorage) as before. The first time someone signs in
// on a browser that kept some, they are moved up to the account (moveLocalPosts).
// A post can also drop its event into the right list on the profile (Favorites, Recommend or Going), so the lists and the posts stay in step.
import "./post.css";
import { needVerified } from "./verify.js";
import { EVENTS } from "./eventsData.js";
import { PAST } from "./people.js";
import { PREFIX, read, write, esc, safeImg, safeUrl, findByKey, keyOf } from "./spontysStore.js";
import { apiReady, currentSession, apiCall, fetchMe } from "./auth.js";
import { uploadImage, removeImages, imageMessage } from "./images.js";
import { saveEvents, deleteEvents } from "./eventsStore.js";
import { asLineupEvent } from "./realEvents.js";
import { DEFAULT_TERMS, CATEGORIES } from "./eventDefaults.js";

const KEY = PREFIX + "posts";
const MAX_PHOTOS = 3;
const PHOTO_MAX = 1280; // the longest side of a saved photo, in pixels
export const myPosts = () => read(KEY, []);
const PLACES = PREFIX + "places", ATT = PREFIX + "attended";
// The profile list a post drops its event into: Favorites or Recommend for a rated "I went", otherwise Going ("" = none)
const listFor = (type, rate) => (type === "went" ? (rate === "fav" ? "fav" : rate === "rec" ? "rec" : "going") : type === "going" ? "going" : "");
/** The saved-pick key for a name kept by an older post: its event's id once exactly one event has that name. */
const keyFor = (name) => { const e = findByKey(name); return e ? keyOf(e) : name; };
/** Takes a post's event back out of the list the post put it in. Entries the person added on their own stay. */
const dropPlace = (post) => {
  const list = listFor(post.type, post.rate), all = read(PLACES, []);
  // Newer posts remember the list entry they made; older ones (and posts read from the account) are matched by the event's name and the list.
  const mine = (x) => (post.placeId ? x.id === post.placeId : (x.src === (post.refId || keyFor(post.title)) || x.src === post.title) && x.list === list);
  if (list && all.some(mine)) write(PLACES, all.filter((x) => !mine(x)));
};
/** Deletes a post kept in this browser, and takes its event back out of its list.
 *  Returns false (and changes nothing) when the browser couldn't save. */
export const removePost = (id) => {
  const post = myPosts().find((p) => p.id === id);
  if (!write(KEY, myPosts().filter((p) => p.id !== id))) return false;
  if (!post) return true;
  if (post.eventId) deleteEvents([post.eventId]).catch(() => {});
  if (post.uploads && Object.keys(post.uploads).length) currentSession().then((ss) => removeImages(ss, Object.values(post.uploads))).catch(() => {}); // and its photos // the plan goes offline too, with its comments and requests
  dropPlace(post);
  return true;
};

/* ---------- Posts on the server ---------- */
/** True when posts live on the server (it is set up on this copy of the site). Reading them needs a sign-in. */
export const postsLive = () => apiReady();
const session = () => currentSession().catch(() => null);
/** A real event from the lineup by its key (a post's refId, or its name on older posts), or null for the made-up sample ones. */
const realEvent = (key) => { const e = findByKey(key); return e?.real && e.eventId ? e : null; };
/** A post from the server in the shape the cards use (the same shape as a post kept in this browser, plus who wrote it). */
export const fromServer = (p) => ({
  id: String(p.id), server: true, type: p.kind, title: p.title || "", area: p.area || "", text: p.body || "",
  photos: (p.photos || []).map(safeImg).filter(Boolean), link: p.link && safeUrl(p.link).startsWith("https://") ? safeUrl(p.link) : "",
  rate: p.rating || "", vibes: p.vibes || [], buddy: !!p.buddy, tags: p.tags?.length ? p.tags : undefined, at: Date.parse(p.created_at) || Date.now(), edited: p.edited_at ? Date.parse(p.edited_at) : 0,
  mine: !!p.mine, by: p.by || {}, event: p.event || null, ref: p.event?.title || null, refId: p.event?.id ? "db-" + p.event.id : null, key: p.comment_key || "post:" + p.id,
  hidden: !!p.hidden, hiddenReason: p.hidden_reason || "",
});

// What the screens last read, by feed: "foryou", "friends", "me" (your own) or "@handle" (someone's). Cleared when the account changes.
const cache = new Map(), tried = new Map();
export const forgetPosts = () => { cache.clear(); tried.clear(); };
window.addEventListener("pbj-signout", forgetPosts);
const loaded = (feed) => window.dispatchEvent(new CustomEvent("pbj-posts-loaded", { detail: feed }));
/** The posts a screen should show now (null while they load). Reads them when they are missing or a minute old; the
 *  "pbj-posts-loaded" event says when they arrived, so the screen can redraw. */
export function postsFor(feed) {
  const c = cache.get(feed) || null;
  if ((!c || Date.now() - c.at > 60000) && Date.now() - (tried.get(feed) || 0) > 15000) {
    tried.set(feed, Date.now());
    loadPosts(feed).then((r) => { if (r || cache.has(feed)) loaded(feed); });
  }
  return c;
}
/** The next page of a feed (the "More posts" button). */
export const morePosts = (feed) => loadPosts(feed, { more: true }).then(() => loaded(feed));
/** Reads a feed (or one more page of it) from the server. Resolves with { posts, next, private }, or null when it can't be read. */
export async function loadPosts(feed, { more = false } = {}) {
  const s = postsLive() ? await session() : null;
  if (!s) return null;
  const old = cache.get(feed), before = more && old?.next ? `&before=${encodeURIComponent(old.next)}` : "";
  try {
    let handle = feed.startsWith("@") ? feed.slice(1) : "";
    if (feed === "me") handle = (await fetchMe(s))?.handle || "";
    if (feed === "me" && !handle) { cache.set(feed, { posts: [], next: null, at: Date.now() }); return cache.get(feed); } // no handle yet: no posts yet
    const path = handle ? `/api/people/${encodeURIComponent(handle)}/posts?limit=30${before}` : `/api/posts?feed=${feed}&limit=30${before}`;
    const r = await apiCall(s, path), posts = (r.posts || []).map(fromServer);
    const entry = { posts: more && old ? [...old.posts, ...posts.filter((p) => !old.posts.some((o) => o.id === p.id))] : posts, next: r.next || null, private: !!r.private, at: Date.now() };
    cache.set(feed, entry);
    return entry;
  } catch {
    if (!old) cache.set(feed, { posts: [], next: null, failed: true, at: Date.now() });
    return null;
  }
}
const forget = (id) => cache.forEach((v) => { v.posts = v.posts.filter((p) => p.id !== id); });

const asBlob = async (dataUrl) => (await fetch(dataUrl)).blob();
/** Uploads the photos that are still only in this browser (data: pictures) to the person's posts folder. Returns every link, and the new ones. */
async function uploadPhotos(s, photos) {
  const urls = [], made = [];
  try {
    for (const u of photos) {
      if (String(u).startsWith("data:")) { const url = await uploadImage(s, await asBlob(u), "posts"); urls.push(url); made.push(url); }
      else if (safeImg(u)) urls.push(u);
    }
  } catch (e) { removeImages(s, made); throw e; } // nothing half-uploaded is left behind
  return { urls, made };
}
const send = async (s, body, id) => fromServer(await apiCall(s, id ? `/api/posts/${encodeURIComponent(id)}` : "/api/posts", { method: id ? "PATCH" : "POST", body }));

/** Deletes one of your posts on the server, with its photos. An event a hosting post made stays (its host cancels it in the dashboard). */
export async function deleteServerPost(post) {
  const s = await session(); if (!s) throw Object.assign(new Error("signed-out"), { status: 401 });
  await apiCall(s, `/api/posts/${encodeURIComponent(post.id)}`, { method: "DELETE" });
  forget(post.id); dropPlace(post); removeImages(s, post.photos || []);
}

let moving = null;
/** The first sign-in on a browser that kept posts: moves its "I went" and "I'm going" posts up to the account, oldest first, and clears each
 *  one here only once the account has it (a failure stops and tries again next time, so nothing is lost). "I'm hosting" and "Sponty plan"
 *  posts kept here never had a real event behind them, so they stay on this device until the person posts them again. */
export function moveLocalPosts() {
  return (moving ??= oneTab(async () => {
    let moved = 0;
    try {
      const s = postsLive() ? await session() : null; if (!s) return 0;
      for (const p of myPosts().filter((x) => x.type === "went" || x.type === "going").reverse()) {
        if (!myPosts().some((x) => x.id === p.id)) continue; // another tab already moved it
        let made = [];
        try {
          const up = await uploadPhotos(s, (p.photos || []).slice(0, MAX_PHOTOS)); made = up.made;
          const link = safeUrl(p.link || ""), body = { kind: p.type, title: String(p.title || "").slice(0, 80).trim() || "My post", body: String(p.text || "").slice(0, 280), area: p.area ? String(p.area).slice(0, 40) : null,
            rating: p.type === "went" && p.rate ? p.rate : null, vibes: (p.vibes || []).slice(0, 3).map((v) => String(v).slice(0, 40)), buddy: !!p.buddy, tags: (p.tags || []).slice(0, 8).map((v) => String(v).slice(0, 40)),
            link: link.startsWith("https://") ? link : null, photos: up.urls, event_id: realEvent(p.refId || p.ref)?.eventId || null };
          try { await send(s, body); } catch (e) { if (e.status === 404 && body.event_id) await send(s, { ...body, event_id: null }); else throw e; } // the event is gone: keep the post without it
          write(KEY, myPosts().filter((x) => x.id !== p.id)); moved++;
        } catch (e) {
          removeImages(s, made);
          if (e.status === 422) continue; // the server can't take this one as it is: it stays here, the rest still move
          break; // offline, signed out or too many at once: try again next time
        }
      }
    } finally { moving = null; if (moved) { forgetPosts(); window.dispatchEvent(new Event("pbj-posts-moved")); } }
    return moved;
  }));
}
/** Runs the move in one tab at a time, so two open tabs can't both send the same post. Browsers without the locks feature claim the
 *  job in storage for a minute instead (a tab that finds it claimed by another skips this round). */
const CLAIM = PREFIX + "moving-posts";
function oneTab(job) {
  if (navigator.locks?.request) return navigator.locks.request("pbj-move-posts", job);
  const me = Math.random().toString(36).slice(2), now = Date.now(), held = read(CLAIM, null);
  if (held && held.by !== me && now - held.at < 60000) return Promise.resolve(0);
  write(CLAIM, { by: me, at: now });
  if (read(CLAIM, null)?.by !== me) return Promise.resolve(0);
  return job().finally(() => { if (read(CLAIM, null)?.by === me) write(CLAIM, null); });
}

/* ---------- The event behind "I'm hosting" and "Sponty plan" ---------- */
const madeFor = new Map(); // events made while their post hasn't gone through yet, by kind, name, day and time
/** Makes the real event the same way the host dashboard saves one: a free event, or a Sponty plan (people ask and the planner accepts),
 *  with one free ticket for the spots, on the day and time picked, in Mumbai. Published at once (the identity check comes first).
 *  Paid tickets, a longer description and everything else are changed in the dashboard. */
async function makeEvent(s, st, title, story, cover, who) {
  const plan = st.type === "plan", place = st.area && st.area !== "Other" ? st.area : (st.place || "").trim();
  const [h, m] = st.time.split(":");
  const ev = {
    id: "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), status: "published", type: plan ? "guestlist" : "open",
    title, description: story ? `<p>${esc(story)}</p>` : "", terms: DEFAULT_TERMS, category: "Community Meetup", subs: [CATEGORIES["Community Meetup"][0]], city: "Mumbai",
    venueStatus: place ? "Decided" : "To be announced", venue: place, images: cover ? [cover] : [], youtube: "",
    dateFrom: st.when, dateTo: st.when, start: { h, m }, end: { h: "", m: "" }, showEnd: false,
    tickets: [{ id: "t" + Date.now().toString(36), type: "guest", name: plan ? "Guest Ticket" : "Free entry", paid: false, qty: String(st.spots), order: "single", groupSize: "", price: "", gst: "No GST",
      saleEnd: { mode: "start", date: "", h: "", m: "" }, tag: "", includes: "", enabled: true, status: "Live" }],
    organizers: plan ? [] : [{ holder: who || "", email: s.user.email || "" }], submitted: true, submittedAt: Date.now(),
  };
  await saveEvents([ev]);
  if (!EVENTS.some((e) => e.eventId === ev.id)) EVENTS.push(asLineupEvent(ev)); // it shows in the feed straight away
  return ev;
}

/** The four kinds of post: label, small picture, and the line that says what it is. */
export const TYPES = {
  went: { label: "I went", em: "🎉", hint: "Share how it was" },
  going: { label: "I'm going", em: "🎟️", hint: "Say you're coming" },
  host: { label: "I'm hosting", em: "🎤", hint: "Tell people about your event" },
  plan: { label: "Sponty plan", em: "⚡", hint: "A spontaneous plan" },
};
const RATES = { fav: ["😍", "Loved it!"], rec: ["👍", "Worth it!"], ok: ["🤷", "Not for me"] };
const VIBES = ["🔥 Unreal", "😂 Chaos", "🥹 Wholesome", "🕺 Danced all night", "🤫 Hidden gem", "🍜 Food slapped", "🎟️ Worth every ₹", "👯 Bring a friend"];
const STARTERS = {
  went: ["Plot twist: ", "Best moment: ", "Would go again because ", "Pro tip: "],
  going: ["Most excited for ", "Who's coming? ", "I'll be the one in "],
  host: ["Bring: ", "Vibe: ", "Dress code: ", "What to expect: "],
  plan: ["Meet at ", "Bring ", "Rain plan: ", "Be there by "],
};
const HOLD = {
  went: "what did you think?",
  going: "Share what's exciting and why more people should join.",
  host: "What's happening, what to bring, what to expect.",
  plan: "What's the plan? Keep it short and fun.",
};
// "I'm going" extras: things that help someone join you or meet you there.
const GOING = ["👯 Looking for a buddy to come with me", "🎟️ Have a spare ticket", "🚕 Can share a ride", "✨ First time going", "🙋 Say hi if you see me"];
const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));
const AREAS = ["Bandra West", "Bandra East", "Khar", "Juhu", "Andheri", "Colaba", "Fort", "Lower Parel", "Worli", "Powai", "Versova", "Dadar", "Matunga", "Kala Ghoda", "Other"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const shortDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ""); if (!m) return ""; const d = new Date(+m[1], +m[2] - 1, +m[3]); return `${DAY[d.getDay()]} ${+m[3]} ${MON[+m[2] - 1]}`; };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ""); return m ? `${+m[3]} ${MON[+m[2] - 1]} ${m[1]}` : ""; };
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

const CLOSE = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
const PLUS = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const SEARCH = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>';
const CAM = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';

// Opens a picked photo the way the phone took it (upright, even when it is stored sideways), then draws a smaller copy so a few fit in the browser's small storage.
const loadPhoto = async (file) => {
  try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch {}
  return new Promise((done) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); done(img); };
    img.onerror = () => { URL.revokeObjectURL(url); done(null); };
    img.src = url;
  });
};
const drawSmall = (img, max, q) => {
  const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height, s = Math.min(1, max / Math.max(w0, h0)), c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w0 * s)); c.height = Math.max(1, Math.round(h0 * s));
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", q);
};
/** A picked file becomes { small: what gets saved, big: a larger copy kept only while the sheet is open, for cropping }; null if it can't be opened. */
const prepPhoto = async (file) => {
  const img = await loadPhoto(file); if (!img) return null;
  try { return { small: drawSmall(img, PHOTO_MAX, 0.85), big: drawSmall(img, 2000, 0.85) }; } catch { return null; } finally { img.close?.(); }
};
const XICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
const CROP = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2"/></svg>';

/** "Crop and adjust": pick a shape, drag the photo into place, zoom and rotate. Resolves with the new picture (a data URL), or null if cancelled. */
function cropEditor(src, toast, cut) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => { toast("Couldn't open that photo for editing"); resolve(null); };
    img.onload = () => {
      const RATIOS = { sq: ["Square", 1], pt: ["Portrait", 4 / 5], ls: ["Landscape", 16 / 10] };
      const m = { ratio: "sq", rot: 0, z: 1, ox: 0, oy: 0 }, iw = img.naturalWidth, ih = img.naturalHeight;
      let SW = 0, sc = 1;
      const back = document.createElement("div"); back.className = "cr-back";
      back.innerHTML = `<div class="cr-sheet" role="dialog" aria-modal="true" aria-label="Crop and adjust">
        <header class="po-head"><h2 class="po-title cut">Crop and adjust</h2><button type="button" class="po-x" data-cancel aria-label="Close">${CLOSE}</button></header>
        <div class="cr-stage" id="cr-stage"><img class="cr-img" alt="" draggable="false" /></div>
        <p class="cr-hint">Drag the photo to move it</p>
        <div class="po-chips cr-ratios">${Object.entries(RATIOS).map(([k, [l]]) => `<button type="button" class="po-chip ${k === m.ratio ? "on" : ""}" data-ratio="${k}" aria-pressed="${k === m.ratio}">${l}</button>`).join("")}</div>
        <label class="cr-zoom"><span class="po-lab">Zoom</span><input type="range" min="1" max="3" step="0.01" value="1" aria-label="Zoom" /></label>
        <div class="cr-row"><button type="button" class="cr-btn" data-rot>Rotate</button><button type="button" class="cr-btn" data-reset>Reset</button></div>
        <div class="cr-foot"><button type="button" class="cr-btn" data-cancel>Cancel</button><button type="button" class="po-save cr-done" data-done>Done</button></div></div>`;
      const $ = (q) => back.querySelector(q), stage = $("#cr-stage"), im = $(".cr-img"), zoom = $(".cr-zoom input");
      im.src = src; im.style.width = iw + "px"; im.style.height = ih + "px";
      const layout = () => {
        const r = RATIOS[m.ratio][1]; stage.style.setProperty("--r", r);
        SW = stage.clientWidth; const SH = SW / r, sideways = m.rot % 180 !== 0, rw = sideways ? ih : iw, rh = sideways ? iw : ih;
        sc = Math.max(SW / rw, SH / rh) * m.z;
        const mx = Math.max(0, (rw * sc - SW) / 2), my = Math.max(0, (rh * sc - SH) / 2);
        m.ox = Math.min(mx, Math.max(-mx, m.ox)); m.oy = Math.min(my, Math.max(-my, m.oy));
        im.style.transform = `translate(-50%, -50%) translate(${m.ox}px, ${m.oy}px) rotate(${m.rot}deg) scale(${sc})`;
      };
      let letters = []; // the title is cut like the site's headlines
      const done = (v) => { document.removeEventListener("keydown", onKey, true); back.classList.remove("show"); setTimeout(() => { letters.forEach((l) => l.dispose()); back.remove(); }, 200); resolve(v); };
      const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(null); } };
      document.addEventListener("keydown", onKey, true);
      let drag = null;
      stage.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY }; stage.setPointerCapture(e.pointerId); });
      stage.addEventListener("pointermove", (e) => { if (!drag) return; m.ox += e.clientX - drag.x; m.oy += e.clientY - drag.y; drag = { x: e.clientX, y: e.clientY }; layout(); });
      const up = () => { drag = null; }; stage.addEventListener("pointerup", up); stage.addEventListener("pointercancel", up);
      stage.addEventListener("wheel", (e) => { e.preventDefault(); m.z = Math.min(3, Math.max(1, m.z - e.deltaY * 0.002)); zoom.value = m.z; layout(); }, { passive: false });
      zoom.addEventListener("input", () => { m.z = +zoom.value; layout(); });
      back.addEventListener("click", (e) => {
        if (e.target === back || e.target.closest("[data-cancel]")) return done(null);
        const rt = e.target.closest("[data-ratio]");
        if (rt) { m.ratio = rt.dataset.ratio; m.ox = m.oy = 0; back.querySelectorAll("[data-ratio]").forEach((x) => { const on = x === rt; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); }); layout(); }
        else if (e.target.closest("[data-rot]")) { m.rot = (m.rot + 90) % 360; m.ox = m.oy = 0; layout(); }
        else if (e.target.closest("[data-reset]")) { Object.assign(m, { ratio: "sq", rot: 0, z: 1, ox: 0, oy: 0 }); zoom.value = 1; back.querySelectorAll("[data-ratio]").forEach((x) => { const on = x.dataset.ratio === "sq"; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); }); layout(); }
        else if (e.target.closest("[data-done]")) {
          const r = RATIOS[m.ratio][1], OUT = PHOTO_MAX, w = r >= 1 ? OUT : Math.round(OUT * r), h = r >= 1 ? Math.round(OUT / r) : OUT, c = document.createElement("canvas");
          c.width = w; c.height = h; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h);
          x.translate(w / 2, h / 2); x.scale(w / SW, w / SW); x.translate(m.ox, m.oy); x.rotate((m.rot * Math.PI) / 180); x.scale(sc, sc); x.drawImage(img, -iw / 2, -ih / 2);
          done(c.toDataURL("image/jpeg", 0.85));
        }
      });
      document.body.append(back); letters = cut ? cut(back) : []; layout(); setTimeout(() => { back.classList.add("show"); layout(); }, 20);
    };
    img.src = src;
  });
}

/**
 * opts: { toast, places, writePlaces, newId, kinds, onSaved, cut, avatar, enhanceSelects, edit, signIn, who }
 * (cut = the site's cut-letter heading maker, signIn = opens the sign-in sheet, who = the person's name for a hosted event)
 * Returns a function that closes the sheet.
 */
export function openPost(opts) {
  const { toast, places, writePlaces, newId, kinds = {}, onSaved, cut, avatar, enhanceSelects: enhance, edit, signIn, who } = opts;
  // A new post goes to the server when it is set up; an edit goes wherever the post already lives
  const live = edit ? !!edit.server : postsLive();
  // what an edit may switch to: a hosting post or Sponty plan has its event behind it, so it stays what it is
  const kindsShown = edit?.server ? (edit.type === "host" || edit.type === "plan" ? [edit.type] : ["went", "going"]) : Object.keys(TYPES);
  const prev = document.activeElement;
  const t0 = today();
  const picks = [
    ...EVENTS.filter((e) => e.date >= t0).sort((a, b) => a.date.localeCompare(b.date)).map((e) => ({ key: keyOf(e), title: e.title, kind: e.kind, area: e.area, date: e.date, photo: safeImg((e.photos || [])[0] || ""), past: false })),
    ...PAST.map((e) => ({ title: e.title, kind: e.kind, area: e.area, date: e.date, photo: safeImg((e.photos || [])[0] || ""), past: true })),
  ];
  const st = { type: "went", ref: null, title: "", area: AREAS[0], rate: "", vibes: [], tags: [], place: "", when: "", time: "", spots: 8, text: "", link: "", photos: [], big: [], made: null };
  // Editing one of your own posts: start from what it already says.
  if (edit) Object.assign(st, { type: edit.type, ref: edit.ref || null, refId: edit.refId || null, title: edit.title, area: edit.area || AREAS[0], rate: edit.rate || "", vibes: (edit.vibes || []).slice(), tags: (edit.tags || (edit.buddy ? [GOING[0]] : [])).slice(), ...(edit.area && !AREAS.includes(edit.area) ? { area: "Other", place: edit.area } : {}), time: edit.time || "", when: edit.when || "", spots: edit.spots || 8, text: edit.text || "", link: edit.link || "", photos: (edit.photos || []).slice() });

  const back = document.createElement("div");
  back.className = "po-back";
  back.innerHTML = `<div class="po-sheet" role="dialog" aria-modal="true" aria-labelledby="po-t"></div>`;
  const sheet = back.firstElementChild;
  const $ = (s) => sheet.querySelector(s);

  // The title is cut like the site's headlines; the old letters are let go whenever the title is redrawn or the sheet closes.
  let letters = [];
  const cutTitle = () => {
    letters.forEach((l) => l.dispose()); letters = cut ? cut(sheet) : [];
    // A long title stays on one line and rolls past like a ticker; a short one just sits there.
    const marq = sheet.querySelector(".po-marq"), track = marq?.firstElementChild;
    if (!track || track.children.length < 2) return;
    const first = track.children[0], motion = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (first.scrollWidth <= marq.clientWidth + 2 || !motion) { track.children[1].remove(); return; }
    marq.style.setProperty("--po-dur", Math.max(8, Math.round(track.scrollWidth / 2 / 45)) + "s");
    marq.classList.add("run");
  };
  const close = () => {
    document.removeEventListener("keydown", onKey);
    document.documentElement.classList.remove("po-lock");
    back.classList.remove("show"); setTimeout(() => { letters.forEach((l) => l.dispose()); back.remove(); }, 240);
    try { prev?.focus?.(); } catch {}
  };
  const onKey = (e) => { if (e.key === "Escape" && !sheet.querySelector(".dd.open") && !document.querySelector(".cr-back")) close(); };
  document.addEventListener("keydown", onKey);
  back.addEventListener("click", (e) => { if (e.target === back) close(); });

  /* ---------- Step 1: find the event ---------- */
  function stepFind() {
    back.classList.add("po-find"); // step 1 is a full-screen list with the search bar at the bottom
    sheet.innerHTML = `<header class="po-head"><h2 id="po-t" class="po-title cut">Create a post</h2><button type="button" class="po-x" aria-label="Close">${CLOSE}</button></header>
      <p class="po-lab" id="po-lab">Suggested</p>
      <div class="po-list" id="po-list"></div>
      <label class="po-search">${SEARCH}<input type="search" id="po-q" placeholder="Search" autocomplete="off" aria-label="Find an event to post about" /></label>`;
    cutTitle();
    $(".po-x").addEventListener("click", close);
    const q = $("#po-q"), list = $("#po-list"), lab = $("#po-lab");
    const row = (x, i) => `<button type="button" class="po-row" data-i="${i}"><span class="po-pic">${x.photo ? `<img src="${esc(x.photo)}" alt="" loading="lazy" />` : esc(kinds[x.kind] || "🎟️")}</span><span class="po-rt"><b>${esc(x.title)}</b><small>${esc(x.area)}${x.date ? " · " + esc(shortDate(x.date)) : ""}${x.past ? " · past" : ""}</small></span><span class="po-add" aria-hidden="true">${PLUS}</span></button>`;
    const draw = () => {
      const v = q.value.trim().toLowerCase();
      const hit = v ? picks.filter((x) => (x.title + " " + x.area + " " + x.kind).toLowerCase().includes(v)) : picks;
      lab.textContent = v ? (hit.length ? "Matches" : "No match yet") : "Suggested";
      const own = v
        ? `<button type="button" class="po-row own" data-own="${esc(q.value.trim().slice(0, 80))}"><span class="po-pic">✨</span><span class="po-rt"><b>Post about “${esc(q.value.trim().slice(0, 60))}”</b><small>Your own event, plan or hidden gem</small></span><span class="po-add" aria-hidden="true">${PLUS}</span></button>`
        : `<button type="button" class="po-row own" data-own=""><span class="po-pic">✨</span><span class="po-rt"><b>Something else</b><small>Your own event, plan or hidden gem</small></span><span class="po-add" aria-hidden="true">${PLUS}</span></button>`;
      list.innerHTML = hit.map((x) => row(x, picks.indexOf(x))).join("") + own;
    };
    q.addEventListener("input", draw); draw();
    list.addEventListener("click", (e) => {
      const b = e.target.closest(".po-row"); if (!b) return; // (a name typed into the search is kept to 80 characters, like the name box)
      if (b.dataset.i !== undefined) { const x = picks[+b.dataset.i]; Object.assign(st, { ref: x.title, refId: x.key || null, title: x.title, area: AREAS.includes(x.area) ? x.area : "Other", place: AREAS.includes(x.area) ? "" : x.area || "", type: x.past ? "went" : "going" }); }
      else Object.assign(st, { ref: null, refId: null, title: b.dataset.own.slice(0, 80), type: "went" });
      stepWrite();
    });
    q.focus({ preventScroll: true });
  }

  /* ---------- Step 2: the post ---------- */
  // A row of chips plus "+ Add yours", which turns into a small box to type your own.
  const chipRow = (opts, picked, key) => {
    const all = [...opts, ...picked.filter((v) => !opts.includes(v))];
    return `<div class="po-chips">${all.map((v) => `<button type="button" class="po-chip ${picked.includes(v) ? "on" : ""}" data-${key}="${esc(v)}" aria-pressed="${picked.includes(v)}">${esc(v)}</button>`).join("")}<span class="po-own" data-own="${key}"><button type="button" class="po-chip po-addown">+ Add yours</button></span></div>`;
  };
  const placeOf = () => (st.area === "Other" ? st.place.trim() || "Other" : st.area);
  const varBlock = () => {
    if (st.type === "went") return `<div class="po-sec"><p class="po-lab">How was it?</p><div class="po-rates">${Object.entries(RATES).map(([k, [em, l]]) => `<button type="button" class="po-rate ${st.rate === k ? "on" : ""}" data-rate="${k}" aria-pressed="${st.rate === k}"><span>${em}</span>${l}</button>`).join("")}</div></div>
      <div class="po-sec"><p class="po-lab">The vibe <small>(pick up to 3)</small></p>${chipRow(VIBES, st.vibes, "vibe")}</div>`;
    if (st.type === "going") return `<div class="po-sec"><p class="po-lab">Add a note <small>(optional)</small></p>${chipRow(GOING, st.tags, "tag")}</div>`;
    // an edit changes the post only: the day, time, place and spots belong to the event, which the host changes in the dashboard
    if (edit?.server) return `<p class="po-hint">To change the day, time, place or spots, edit your ${st.type === "plan" ? "plan" : "event"} in the <a href="/dashboard.html">host dashboard</a>.</p>`;
    return `<div class="po-sec po-two"><div><span class="po-lab">When</span><button type="button" class="po-datebtn" id="po-datebtn" aria-expanded="false" aria-controls="po-cal"><span id="po-datelabel" class="${st.when ? "" : "ph"}">${st.when ? esc(longDate(st.when)) : "Select date…"}</span><span aria-hidden="true">▾</span></button></div>
        <div><span class="po-lab">Spots open</span><span class="po-step"><button type="button" data-spots="-1" aria-label="Fewer spots">−</button><input id="po-spots" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="2" aria-label="Spots open" value="${st.spots}" /><button type="button" data-spots="1" aria-label="More spots">+</button></span></div></div>
      <div class="po-cal" id="po-cal" hidden></div>
      <div class="po-sec"><span class="po-lab">Time</span><div class="time-row po-timerow">${["h", "m"].map((k) => `<div class="combo"><button type="button" class="box datebtn" id="po-t${k}" aria-haspopup="listbox" aria-expanded="false" aria-label="${k === "h" ? "Hour" : "Minutes"}"><span class="tl"></span><svg viewBox="0 0 24 24" width="1.4em" height="1.4em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button><div class="pop" hidden><ul role="listbox" aria-label="${k === "h" ? "Hour" : "Minutes"}"></ul></div></div>`).join("")}</div></div>
      <div class="po-sec"><label class="po-lab" for="po-area">Where</label><select id="po-area" class="po-in sp-in">${AREAS.map((a) => `<option ${a === st.area ? "selected" : ""}>${a}</option>`).join("")}</select>
        <input id="po-place" class="po-in sp-in po-place" maxlength="60" placeholder="Type the place, like Sion Fort or Carter Road" value="${esc(st.place)}" ${st.area === "Other" ? "" : "hidden"} /></div>
      ${live ? `<p class="po-hint">${st.type === "plan" ? "Posting makes a real Sponty plan: people ask to join and you accept them." : "Posting makes a real free event with these spots. For paid tickets, use the host dashboard."}</p>` : ""}`;
  };
  // "add photos": little tilted polaroids in a row. The last one is a dashed "+" polaroid that opens the picker (up to 3 photos).
  const TILT = [-4, 3, -2];
  const photoRow = () => Array.from({ length: 3 }, (_, i) => st.photos[i]
    ? `<span class="po-pol" style="--r:${TILT[i % 3]}deg"><img src="${esc(st.photos[i])}" alt="" /><button type="button" class="po-crop" data-crop="${i}" aria-label="Crop and adjust this photo">${CROP}</button><button type="button" data-rm="${i}" aria-label="Remove photo">${XICON}</button>${(st.type === "plan" || st.type === "host") && st.photos.length > 1 ? (i === 0 ? `<span class="po-cover">Cover</span>` : `<button type="button" class="po-mkcover" data-cover="${i}">Make cover</button>`) : ""}</span>`
    : `<label class="po-pol add" style="--r:${TILT[i % 3]}deg" aria-label="Add photos"><span class="po-pol-in">${PLUS}</span><input type="file" accept="image/*" multiple hidden /></label>`).join("");

  function stepWrite() {
    back.classList.remove("po-find");
    sheet.innerHTML = `<header class="po-head">${edit ? "" : `<button type="button" class="po-back-btn" aria-label="Back to events">‹</button>`}<div class="po-marq" id="po-t" role="heading" aria-level="2" aria-label="${esc(st.ref ? st.title : "Your post")}"><div class="po-track"><h2 class="po-title cut">${esc(st.ref ? st.title : "Your post")}</h2><h2 class="po-title cut" aria-hidden="true">${esc(st.ref ? st.title : "Your post")}</h2></div></div><button type="button" class="po-x" aria-label="Close">${CLOSE}</button></header>
      ${st.ref ? "" : `<div class="po-sec"><label class="po-lab" for="po-name">What's it called?</label><input id="po-name" class="po-in" maxlength="80" placeholder="Event, plan or hidden gem" value="${esc(st.title)}" autocomplete="off" /></div>`}
      <div class="po-types" role="tablist">${Object.entries(TYPES).filter(([k]) => kindsShown.includes(k)).map(([k, t]) => `<button type="button" role="tab" class="po-type ${st.type === k ? "on" : ""}" data-type="${k}" aria-selected="${st.type === k}"><span>${t.em}</span>${t.label}</button>`).join("")}</div>
      <div class="po-var">${varBlock()}</div>
      <div class="po-sec"><p class="po-lab">Add photos <small>(up to ${MAX_PHOTOS})</small></p><div class="po-strip" id="po-ph">${photoRow()}</div></div>
      <div class="po-sec po-say"><span class="po-me" aria-hidden="true">${avatar ? avatar() : ""}</span>
        <div class="po-bubble"><textarea id="po-text" rows="4" maxlength="280" aria-label="What did you think?" placeholder="${esc(HOLD[st.type])}">${esc(st.text)}</textarea>
          <label class="po-link"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg><input id="po-link" type="url" placeholder="add link" value="${esc(st.link)}" aria-label="Add a link (optional)" autocomplete="off" /><small id="po-count">${st.text.length}/280</small></label></div></div>
      <div class="po-starts" id="po-starts">${STARTERS[st.type].map((s) => `<button type="button" data-start="${esc(s)}">${esc(s.trim())}</button>`).join("")}</div>
      <p class="po-msg" role="alert" hidden></p>
      <button type="button" class="po-save">${edit ? "Save changes" : "Post it"}</button>`;
    wireWrite();
  }

  function wireWrite() {
    cutTitle();
    const msg = $(".po-msg"), text = $("#po-text");
    const say = (m) => { msg.textContent = m; msg.hidden = !m; };
    $(".po-x").addEventListener("click", close);
    $(".po-back-btn")?.addEventListener("click", stepFind);
    $("#po-name")?.addEventListener("input", (e) => { st.title = e.target.value; });
    text.addEventListener("input", () => { st.text = text.value; $("#po-count").textContent = text.value.length + "/280"; });
    $("#po-link").addEventListener("input", (e) => { st.link = e.target.value; });
    sheet.querySelectorAll("[data-type]").forEach((b) => b.addEventListener("click", () => {
      st.type = b.dataset.type; if (!st.ref) st.title = $("#po-name")?.value ?? st.title;
      sheet.querySelectorAll("[data-type]").forEach((x) => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-selected", on); });
      $(".po-var").innerHTML = varBlock(); wireVar();
      text.placeholder = HOLD[st.type];
      $("#po-starts").innerHTML = STARTERS[st.type].map((s) => `<button type="button" data-start="${esc(s)}">${esc(s.trim())}</button>`).join("");
    }));
    $("#po-starts").addEventListener("click", (e) => {
      const b = e.target.closest("[data-start]"); if (!b) return;
      text.value = (text.value && !/\s$/.test(text.value) ? text.value + " " : text.value) + b.dataset.start; st.text = text.value.slice(0, 280); text.value = st.text;
      $("#po-count").textContent = st.text.length + "/280"; text.focus();
    });
    const ph = $("#po-ph"), save = $(".po-save"), saveLabel = save.textContent;
    const drawPhotos = () => { ph.innerHTML = photoRow(); bindPhotos(); };
    // While a photo is still being made smaller, "Post it" waits, so the post is never saved without it
    let busy = 0;
    const setBusy = (d, label = "Adding photo…") => { busy += d; save.disabled = busy > 0; save.textContent = busy > 0 ? label : saveLabel; };
    const bindPhotos = () => {
      ph.querySelectorAll("input").forEach((inp) => inp.addEventListener("change", async (e) => {
        setBusy(1);
        try { for (const f of [...e.target.files].slice(0, MAX_PHOTOS - st.photos.length)) {
          const r = await prepPhoto(f);
          if (r) { st.big[st.photos.length] = r.big; st.photos.push(r.small); }
          else toast(/heic|heif/i.test(f.type + f.name) ? "HEIC won't open here. Use a JPEG." : "Couldn't open that photo");
        } } finally { setBusy(-1); }
        drawPhotos();
      }));
      ph.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); st.photos.splice(+b.dataset.rm, 1); st.big.splice(+b.dataset.rm, 1); drawPhotos(); }));
      // The first photo is the plan's cover; "Make cover" moves another one to the front
      ph.querySelectorAll("[data-cover]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); const i = +b.dataset.cover;
        st.photos.unshift(...st.photos.splice(i, 1)); const big = st.big[i]; st.big.splice(i, 1); st.big.unshift(big); drawPhotos(); }));
      ph.querySelectorAll("[data-crop]").forEach((b) => b.addEventListener("click", async (e) => {
        e.preventDefault(); e.stopPropagation();
        const i = +b.dataset.crop, out = await cropEditor(st.big[i] || st.photos[i], toast, cut);
        if (out) { st.photos[i] = out; drawPhotos(); }
      }));
    };
    bindPhotos(); wireVar();
    let saving = false;
    save.addEventListener("click", () => {
      if (busy || saving) return;
      saving = true;
      attempt().finally(() => { saving = false; });
    });
    async function attempt() {
      const title = (st.ref ? st.title : ($("#po-name")?.value ?? st.title)).trim();
      const story = text.value.trim(), link = st.link.trim();
      if (!title) { say("Give it a name first."); $("#po-name")?.focus(); return; }
      if (link && !safeUrl(link).startsWith("https://")) { say("That link doesn't look right. Start it with https://"); return; }
      if (!story && !st.photos.length && !st.rate && !st.vibes.length) { say("Add a line, a photo or a vibe first."); text.focus(); return; }
      const host = st.type === "host" || st.type === "plan";
      // Only hosting an event or planning a Sponty needs the identity check. Sharing how an event went, or that you are going, does not.
      const wasHost = edit && (edit.type === "host" || edit.type === "plan"); // already a hosting post, so it was checked when it was made
      if (live && host && !edit) { // the real event needs a day and a start time, and a line about what's happening
        if (!st.when || !/^\d{2}:\d{2}$/.test(st.time)) { say("Pick the day and the start time."); return; }
        if (new Date(`${st.when}T${st.time}`) <= new Date()) { say("That start time has already passed. Pick a later time."); return; }
        if (!story) { say("Say what's happening first."); text.focus(); return; }
      }
      if (host && !wasHost && !(await needVerified(st.type === "host" ? "host" : "plan"))) { say("Verify your identity to post this kind of event."); return; }
      if (live) return saveLive(title, story, link, host);
      const post = { id: newId(), type: st.type, title, ref: st.ref, refId: st.refId || null, area: placeOf(), text: story, photos: st.photos.slice(), link: link ? safeUrl(link) : "",
        rate: st.type === "went" ? st.rate : "", vibes: st.type === "went" ? st.vibes.slice() : [], tags: st.type === "going" ? st.tags.slice() : [], buddy: st.type === "going" && st.tags.includes(GOING[0]),
        when: host ? st.when : "", time: host ? st.time : "", spots: host ? st.spots : 0, at: Date.now() };
      if (edit) { post.id = edit.id; post.at = edit.at; post.edited = Date.now(); }
      // The same event also lands in the right list on the profile. The post remembers that entry, so deleting the post can take it out again.
      const list = listFor(st.type, st.rate), place = list ? { id: newId(), title, area: placeOf(), list, src: st.refId || title } : null;
      if (place) post.placeId = place.id;
      if (!write(KEY, edit ? myPosts().map((x) => (x.id === edit.id ? post : x)) : [post, ...myPosts()])) { say("Couldn't save. The browser storage is full, so try fewer photos."); return; }
      const src = st.refId || title, gone = edit ? edit.refId || keyFor(edit.title) : src; // an edit may have changed the event, so clear the old list entry too
      if (list || edit) writePlaces([...(place ? [place] : []), ...places().filter((x) => x.src !== src && x.src !== gone)]);
      close(); toast(edit ? "Saved ✓" : "Posted ✓"); onSaved?.(post);
    }

    /** Posting to the account: photos up first, then (for "I'm hosting" and "Sponty plan") the real event, then the post itself. */
    async function saveLive(title, story, link, host) {
      const s = await currentSession().catch(() => null);
      if (!s) { say("Sign in to share your post."); signIn?.(); return; }
      setBusy(1, edit ? "Saving…" : "Posting…");
      let made = [], cover = "";
      // an event already made for this same post (the post failed, and the sheet was closed and opened again) is used again
      const again = [st.type, title, st.when, st.time].join("|");
      if (host && !edit && !st.made && madeFor.has(again)) st.made = madeFor.get(again);
      try {
        if (host && !edit && !st.made) { // the event's cover is its own copy, so changing the event's photos never touches the post's
          if (String(st.photos[0] || "").startsWith("data:")) cover = await uploadImage(s, await asBlob(st.photos[0]), "events");
          try { st.made = await makeEvent(s, st, title, story, cover, who?.()); } catch (e) { removeImages(s, [cover]); throw Object.assign(e, { event: true }); }
          madeFor.set(again, st.made);
        }
        const up = await uploadPhotos(s, st.photos); made = up.made;
        const ev = st.made ? null : realEvent(st.refId || st.ref);
        const body = { kind: st.type, title, body: story, area: placeOf().slice(0, 40) || null, rating: st.type === "went" ? st.rate || null : null, vibes: st.type === "went" ? st.vibes.slice() : [],
          buddy: st.type === "going" && st.tags.includes(GOING[0]), tags: st.type === "going" ? st.tags.slice(0, 8) : [], link: link ? safeUrl(link) : null, photos: up.urls };
        if (!edit) body.event_id = st.made ? st.made.id : ev?.eventId || null;
        const post = await send(s, body, edit?.id);
        if (edit) removeImages(s, (edit.photos || []).filter((u) => !up.urls.includes(u))); // photos taken off the post
        // The same event also lands in the right list on the profile (and "I went" on a real event that has started marks it attended)
        const list = listFor(st.type, st.rate), place = list ? { id: newId(), title, area: placeOf(), list, src: st.refId || title } : null;
        const src = st.refId || title, gone = edit ? edit.refId || keyFor(edit.title) : src;
        if (list || edit) writePlaces([...(place ? [place] : []), ...places().filter((x) => x.src !== src && x.src !== gone)]);
        if (!edit && st.type === "went" && ev && ev.date && ev.date <= today()) {
          const att = read(ATT, []);
          if (!att.some((a) => a.ref === ev.id)) write(ATT, [{ ref: ev.id, mood: { fav: "love", rec: "like", ok: "meh" }[st.rate] || "love", note: "", at: Date.now() }, ...att]);
        }
        madeFor.delete(again);
        forgetPosts(); close(); toast(edit ? "Saved ✓" : st.made ? `Posted ✓ Your ${st.type === "plan" ? "plan" : "event"} is live` : "Posted ✓"); onSaved?.(post);
      } catch (e) {
        removeImages(s, made);
        setBusy(-1);
        const what = st.type === "plan" ? "plan" : "event";
        say(e.event ? `Couldn't create your ${what}. Check your connection and try again.`
          : st.made ? `Your ${what} is live, but the post didn't go through${e.status === 429 ? " (that's a lot of posts in an hour)" : ""}. ` +
            `Tap "Post it" ${e.status === 429 ? "a little later" : "again"} to post about it; it won't make a second ${what}.`
          : e.status === 429 ? "That's a lot of posts in an hour. Try again a little later."
          : e.status === 401 ? "You've been signed out. Sign in again to post."
          : typeof e.detail === "string" ? e.detail
          : (!e.status && imageMessage(e)) || "Couldn't post. Check your connection and try again.");
        return;
      }
    }
  }

  function wireVar() {
    sheet.querySelectorAll("[data-rate]").forEach((b) => b.addEventListener("click", () => {
      st.rate = st.rate === b.dataset.rate ? "" : b.dataset.rate;
      sheet.querySelectorAll("[data-rate]").forEach((x) => { const on = x.dataset.rate === st.rate; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
    }));
    sheet.querySelectorAll("[data-vibe]").forEach((b) => b.addEventListener("click", () => {
      const v = b.dataset.vibe, i = st.vibes.indexOf(v);
      if (i >= 0) st.vibes.splice(i, 1); else if (st.vibes.length < 3) st.vibes.push(v); else { toast("Three vibes is plenty"); return; }
      b.classList.toggle("on", i < 0); b.setAttribute("aria-pressed", i < 0);
    }));
    sheet.querySelectorAll("[data-tag]").forEach((b) => b.addEventListener("click", () => {
      const v = b.dataset.tag, i = st.tags.indexOf(v);
      if (i >= 0) st.tags.splice(i, 1); else if (st.tags.length < 8) st.tags.push(v); else { toast("Eight notes is plenty"); return; }
      b.classList.toggle("on", i < 0); b.setAttribute("aria-pressed", i < 0);
    }));
    // "+ Add yours": type a few words, Enter or Add puts it in as a picked chip
    sheet.querySelectorAll("[data-own]").forEach((wrap) => wrap.querySelector(".po-addown").addEventListener("click", () => {
      const key = wrap.dataset.own, list = key === "vibe" ? st.vibes : st.tags;
      if (key === "vibe" && list.length >= 3) { toast("Three vibes is plenty"); return; }
      if (key === "tag" && list.length >= 8) { toast("Eight notes is plenty"); return; }
      wrap.innerHTML = `<input class="po-chip po-owntxt" maxlength="30" placeholder="Your own words" aria-label="Your own ${key === "vibe" ? "vibe" : "note"}" /><button type="button" class="po-chip po-ownok">Add</button>`;
      const inp = wrap.querySelector("input"); inp.focus();
      const add = () => { const v = inp.value.replace(/\s+/g, " ").trim().toUpperCase(); if (v && !list.includes(v)) list.push(v); $(".po-var").innerHTML = varBlock(); wireVar(); };
      wrap.querySelector(".po-ownok").addEventListener("click", add);
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } else if (e.key === "Escape") { e.stopPropagation(); $(".po-var").innerHTML = varBlock(); wireVar(); } });
    }));
    // The date picker looks like the one on the host dashboard: month and year lists, arrows, a grid of days, Clear and Apply.
    const btn = sheet.querySelector("#po-datebtn"), cal = sheet.querySelector("#po-cal");
    if (btn && cal) {
      const startView = () => { const d = st.when ? new Date(st.when + "T00:00") : new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); };
      let view = startView();
      const label = () => { const l = sheet.querySelector("#po-datelabel"); l.textContent = st.when ? longDate(st.when) : "Select date…"; l.classList.toggle("ph", !st.when); };
      const paint = () => {
        const first = view.getDay(), days = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate(), now = new Date(), y0 = now.getFullYear();
        const atStart = view.getFullYear() === y0 && view.getMonth() === now.getMonth();
        let cells = ""; for (let i = 0; i < first; i++) cells += "<span></span>";
        for (let d = 1; d <= days; d++) { const v = isoOf(new Date(view.getFullYear(), view.getMonth(), d)); cells += `<button type="button" class="po-day ${v === st.when ? "on" : ""} ${v === t0 ? "today" : ""}" data-d="${v}" ${v < t0 ? "disabled" : ""} aria-pressed="${v === st.when}">${d}</button>`; }
        cal.innerHTML = `<div class="po-cal-head"><button type="button" data-m="-1" aria-label="Previous month" ${atStart ? "disabled" : ""}>‹</button>
          <select data-sel="month" aria-label="Month">${MONTHS.map((m, i) => `<option value="${i}" ${i === view.getMonth() ? "selected" : ""}>${m}</option>`).join("")}</select>
          <select data-sel="year" aria-label="Year">${Array.from({ length: 5 }, (_, i) => `<option ${y0 + i === view.getFullYear() ? "selected" : ""}>${y0 + i}</option>`).join("")}</select>
          <button type="button" data-m="1" aria-label="Next month">›</button></div>
          <div class="po-cal-grid">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((x) => `<i>${x}</i>`).join("")}${cells}</div>
          <div class="po-cal-range"><span>Date: <b>${st.when ? esc(longDate(st.when)) : "—"}</b></span></div>
          <div class="po-cal-foot"><button type="button" class="po-cal-clear" data-clear>Clear</button><button type="button" class="po-cal-apply" data-done>Apply</button></div>`;
        enhance?.(cal.querySelector(".po-cal-head"));
      };
      const setOpen = (on) => { cal.hidden = !on; btn.setAttribute("aria-expanded", on); if (on) { view = startView(); paint(); } };
      btn.addEventListener("click", () => setOpen(cal.hidden));
      cal.addEventListener("change", (e) => { const sel = e.target.closest("[data-sel]"); if (!sel) return; view = sel.dataset.sel === "month" ? new Date(view.getFullYear(), +sel.value, 1) : new Date(+sel.value, view.getMonth(), 1); paint(); });
      cal.addEventListener("click", (e) => {
        const m = e.target.closest("[data-m]"), d = e.target.closest("[data-d]");
        if (m && !m.disabled) { view = new Date(view.getFullYear(), view.getMonth() + +m.dataset.m, 1); paint(); }
        else if (d) { st.when = d.dataset.d; label(); paint(); }
        else if (e.target.closest("[data-clear]")) { st.when = ""; label(); paint(); }
        else if (e.target.closest("[data-done]")) setOpen(false);
      });
    }
    sheet.querySelector("#po-area")?.addEventListener("change", (e) => { st.area = e.target.value; const pl = $("#po-place"); if (pl) { pl.hidden = st.area !== "Other"; if (!pl.hidden) pl.focus(); } });
    sheet.querySelector("#po-place")?.addEventListener("input", (e) => { st.place = e.target.value; });
    if (enhance && sheet.querySelector("#po-area")) enhance(sheet.querySelector("#po-area").parentElement);
    // HH and MM dropdowns, the same as the events dashboard's Start time
    if (sheet.querySelector("#po-th")) {
      const t = { h: (st.time || "").split(":")[0] || "", m: (st.time || "").split(":")[1] || "" };
      [["h", HOURS, "HH"], ["m", MINUTES, "MM"]].forEach(([k, opts, ph]) => {
        const btn = sheet.querySelector(`#po-t${k}`), pop = btn.nextElementSibling, ul = pop.querySelector("ul");
        const label = () => { const l = btn.querySelector(".tl"); l.textContent = t[k] || ph; l.classList.toggle("ph", !t[k]); };
        const setOpen = (on) => { pop.hidden = !on; btn.setAttribute("aria-expanded", on); if (on) { ul.innerHTML = opts.map((o) => `<li role="option" tabindex="-1" data-v="${o}" aria-selected="${o === t[k]}" class="${o === t[k] ? "sel" : ""}">${o}</li>`).join(""); ul.querySelector(".sel")?.scrollIntoView({ block: "nearest" }); } };
        label();
        btn.addEventListener("click", () => setOpen(pop.hidden));
        btn.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } });
        ul.addEventListener("click", (e) => { const li = e.target.closest("[data-v]"); if (!li) return; t[k] = li.dataset.v; if (k === "h" && !t.m) t.m = "00"; st.time = t.h ? `${t.h}:${t.m || "00"}` : ""; sheet.querySelectorAll(".po-timerow .tl").forEach((l, i) => { const v = i ? t.m : t.h; l.textContent = v || (i ? "MM" : "HH"); l.classList.toggle("ph", !v); }); setOpen(false); });
        const outside = (e) => { if (!sheet.isConnected) { document.removeEventListener("click", outside); return; } if (!pop.hidden && !e.composedPath().includes(pop.parentElement)) setOpen(false); };
        document.addEventListener("click", outside);
      });
    }
    sheet.querySelectorAll("[data-spots]").forEach((b) => b.addEventListener("click", () => { st.spots = Math.min(99, Math.max(1, st.spots + +b.dataset.spots)); sheet.querySelector("#po-spots").value = st.spots; }));
    const sp = sheet.querySelector("#po-spots");
    sp?.addEventListener("input", () => { sp.value = sp.value.replace(/\D/g, ""); if (sp.value) st.spots = Math.min(99, Math.max(1, +sp.value)); });
    sp?.addEventListener("blur", () => { sp.value = st.spots; });
  }

  if (edit) stepWrite(); else stepFind();
  document.documentElement.classList.add("po-lock");
  document.body.append(back);
  setTimeout(() => back.classList.add("show"), 20);
  return close;
}

/** A short line under a post: taken down by staff (only its author sees that), or kept only on this device. */
export const postNote = (p) => (p.hidden ? `<p class="mp-note">Taken down by PBJ${p.hiddenReason ? `: ${esc(p.hiddenReason)}` : ""}. Only you can see it.</p>`
  : !p.server && postsLive() ? `<p class="mp-note">Only on this device. ${p.type === "host" || p.type === "plan" ? "Post it again to make the real event." : "It moves to your account when you sign in."}</p>` : "");

/** One of your posts as a card (used on the profile "Posts" tab). */
export function postCard(p, kinds = {}) {
  const t = TYPES[p.type] || TYPES.went, rate = RATES[p.rate], day = p.when || p.event?.day || "";
  const meta = [p.area, day ? shortDate(day) : "", p.spots ? p.spots + " spots" : ""].filter(Boolean).join(" · ");
  const link = p.link && safeUrl(p.link) !== "#" ? safeUrl(p.link) : "";
  return `<article class="mp-card" data-pid="${esc(p.id)}">
    <header><span class="mp-type">${t.em} ${esc(t.label)}</span>${p.mine === false ? "" : `<span class="mp-acts"><button type="button" class="mp-edit" data-pedit="${esc(p.id)}">Edit</button><button type="button" class="mp-del" data-pdel="${esc(p.id)}" aria-label="Delete this post">×</button></span>`}</header>
    ${postNote(p)}<h3>${esc(p.title)}</h3>${meta ? `<p class="mp-meta">${esc(meta)}</p>` : ""}
    ${p.event?.id ? `<a class="mp-link" href="${esc(eventHref(p.event))}">${p.type === "plan" ? "Open the plan" : "Open the event"} →</a>` : ""}
    ${p.photos?.length ? `<div class="mp-photos n${p.photos.length}">${p.photos.map((u) => safeImg(u) ? `<img src="${esc(safeImg(u))}" alt="" loading="lazy" tabindex="0" role="button" aria-label="View photo larger" />` : "").join("")}</div>` : ""}
    ${p.text ? `<p class="mp-text">${esc(p.text)}</p>` : ""}
    ${rate || p.vibes?.length || p.tags?.length || p.buddy ? `<div class="po-chips mp-tags">${rate ? `<span class="po-chip on">${rate[0]} ${esc(rate[1])}</span>` : ""}${(p.vibes || []).map((v) => `<span class="po-chip">${esc(v)}</span>`).join("")}${(p.tags || (p.buddy ? ["👯 Looking for a buddy"] : [])).map((v) => `<span class="po-chip on">${esc(v)}</span>`).join("")}</div>` : ""}
    ${link ? `<a class="mp-link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Open link ↗</a>` : ""}
  </article>`;
}
/** Where a post's event opens: its screen in the app when the lineup has it, else its own public page. */
export const eventHref = (ev) => {
  const e = EVENTS.find((x) => x.eventId === ev.id);
  return e ? `#/e/${e.id}` : `/e/${encodeURIComponent(ev.id)}`;
};

/** Photo viewer: tap any photo on a post to see it big and clear; arrows, swipe or the keyboard move between a post's photos.
 *  label: what screen readers hear for the viewer and the photo (say, "Asha's profile photo"). */
export function openPhotos(photos, start = 0, label = "") {
  const list = photos.filter(Boolean); if (!list.length) return;
  let i = Math.min(Math.max(0, start), list.length - 1);
  const prev = document.activeElement, back = document.createElement("div");
  back.className = "pv-back"; back.setAttribute("role", "dialog"); back.setAttribute("aria-modal", "true"); back.setAttribute("aria-label", label || "Photo viewer");
  back.innerHTML = `<button type="button" class="pv-x" data-x aria-label="Close">${CLOSE}</button>
    <img class="pv-img" alt="${esc(label)}" draggable="false" />
    ${list.length > 1 ? `<button type="button" class="pv-nav prev" data-n="-1" aria-label="Previous photo">‹</button><button type="button" class="pv-nav next" data-n="1" aria-label="Next photo">›</button><p class="pv-count"></p>` : ""}`;
  const im = back.querySelector(".pv-img"), count = back.querySelector(".pv-count");
  const show = () => { im.src = list[i]; if (count) count.textContent = `${i + 1} / ${list.length}`; };
  const go = (d) => { if (list.length > 1) { i = (i + d + list.length) % list.length; show(); } };
  const done = () => { document.removeEventListener("keydown", onKey, true); document.documentElement.classList.remove("po-lock"); back.classList.remove("show"); setTimeout(() => back.remove(), 200); try { prev?.focus?.(); } catch {} };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(); } else if (e.key === "ArrowLeft") go(-1); else if (e.key === "ArrowRight") go(1); };
  document.addEventListener("keydown", onKey, true);
  let x0 = null;
  back.addEventListener("pointerdown", (e) => { x0 = e.clientX; });
  back.addEventListener("pointerup", (e) => { if (x0 !== null && Math.abs(e.clientX - x0) > 50) go(e.clientX < x0 ? 1 : -1); x0 = null; });
  back.addEventListener("click", (e) => {
    const n = e.target.closest("[data-n]");
    if (n) go(+n.dataset.n); else if (e.target.closest("[data-x]") || e.target === back) done();
  });
  show(); document.documentElement.classList.add("po-lock"); document.body.append(back);
  setTimeout(() => { back.classList.add("show"); back.querySelector("[data-x]").focus({ preventScroll: true }); }, 20);
}
const openFrom = (img) => {
  const box = img.closest(".mp-photos"); if (!box) return;
  const imgs = [...box.querySelectorAll("img")]; openPhotos(imgs.map((x) => x.currentSrc || x.src), imgs.indexOf(img));
};
document.addEventListener("click", (e) => { const img = e.target.closest?.(".mp-photos img"); if (img) openFrom(img); });
document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".mp-photos img")) { e.preventDefault(); openFrom(e.target); } });
