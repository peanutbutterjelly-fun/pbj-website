// Spontys dashboard (first slice): profile, six list tiles, edit profile and settings, in the style of Corner's profile (see INSPIRATION.md).
// Nothing is sent anywhere yet: everything is kept in this browser (localStorage) until accounts and a database exist.
import { apiCall, fetchMe, onAuthChange, authReady, hasSavedSession, cameFromLink } from "./auth.js";
import { enhanceDates } from "./datepick.js";
import { HOST_KINDS, KIND_ICON } from "./hostKinds.js";
import { today } from "./assistant.js";
import { DIAL_CODES, splitPhone, joinPhone, canRing, needsCode, NEED_NUMBER, NEED_CODE, numbersOnly } from "./phone.js";
import { initScreens, ICONS } from "./spontysScreens.js";
import { BADGES, BADGE_ORDER, ACCOUNT_TYPES, TYPE_ORDER, badgeOf, personBy } from "./people.js";
import { createCutLetter } from "./cutword.js";
import { watchCounts } from "./comments.js";
import { unreadCount, requestPlan } from "./chats.js";
import { pendingJoin, clearJoin } from "./joinFlow.js";
import { goBackAfterProfile, wantsFullProfile, missingForSponty } from "./profileFirst.js";
import { takeTicket } from "./chatSync.js";
import { myPosts, removePost, postCard, openPhotos, postsLive, postsFor, deleteServerPost, moveLocalPosts, forgetPosts } from "./spontysPost.js";
import { needVerified, isVerified, checkOff, ICON as SHIELD } from "./verify.js";
import { initAccount } from "./spontysAccount.js";
import { loadRealEvents, loadHosted } from "./realEvents.js";
import { loadFeatured } from "./featured.js";
import { startChatSync } from "./chatSync.js";
import { startActivitySync } from "./activitySync.js";
import "./clampText.js";
import { PREFIX, read, write as store, clearAll, esc, safeImg } from "./spontysStore.js";
import { takeInvite } from "./invite.js";
const app = document.getElementById("app");
const PROFILE = PREFIX + "profile", PLACES = PREFIX + "places", PREFS = PREFIX + "prefs";
/** Saves to this browser and says so when it couldn't (with a hint, where there is one). Returns true when it worked. */
const write = (k, v, why = "Couldn't save. Try again.") => store(k, v) || (toast(why), false);
// Did this visit start on this page? (Back buttons go back only when there is somewhere inside the app to go back to.)
if (!history.state?.pbjFirst) history.replaceState({ ...(history.state || {}), pbjFirst: true }, "");
const firstPage = () => Boolean(history.state?.pbjFirst);
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  all: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  want: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  fav: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  rec: '<path d="M7 11v9H3v-9zM7 11l4-8c2 0 3 1 3 3v3h5a2 2 0 0 1 2 2l-1.5 7a2 2 0 0 1-2 1.6H7"/>',
  okay: '<circle cx="12" cy="12" r="9"/><path d="M8 15h8M9 9.5h.01M15 9.5h.01"/>',
  no: '<path d="M17 13V4h4v9zM17 13l-4 8c-2 0-3-1-3-3v-3H5a2 2 0 0 1-2-2l1.5-7A2 2 0 0 1 6.5 4H17"/>',
  tick: '<path d="M3 9a2 2 0 0 0 0 6v3a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-3a2 2 0 0 1 0-6V6a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1z"/><path d="M13 5v3M13 11v2M13 16v3"/>',
  share: '<path d="M12 15V3M8 7l4-4 4 4M5 12v8h14v-8"/>',
  dots: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  pen: '<path d="M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7"/><path d="M18.4 2.6a2 2 0 0 1 3 3L12 15l-4 1 1-4z"/>',
};
// Tiles: All, Favorites, Want to go, Going and Recommend (Okay and Not for me are held back). "all" shows everything.
const TILES = [
  ["all", "All", "all"], ["fav", "Favorites", "fav"], ["want", "Want to go", "want"], ["going", "Going", "tick"], ["rec", "Recommend", "rec"],
  ];


// Profile photo in the outline of a bread slice (the photo is clipped to the slice; no photo shows the initial on a bread-coloured slice)
const BREAD = "M50 0C28 0 10 6 4 16C-1 24-1 32 3 37C5.5 40 6.5 42 5.5 44C3.5 47 3.5 55 3.6 70L3.6 91C3.6 97 6 99.6 12 99.6L88 99.6C94 99.6 96.4 97 96.4 91L96.4 70C96.5 55 96.5 47 94.5 44C93.5 42 94.5 40 97 37C101 32 101 24 96 16C90 6 72 0 50 0Z";
const bread = (p, id = "") => `<div class="sp-avatar" ${id ? `id="${id}"` : ""} role="img" aria-label="Profile photo"><svg viewBox="-3 -3 106 106" preserveAspectRatio="none"><defs><clipPath id="breadclip"><path d="${BREAD}"/></clipPath></defs><path class="crumb" d="${BREAD}"/>${safeImg(p.photo) ? `<g clip-path="url(#breadclip)"><image href="${esc(safeImg(p.photo))}" x="-3" y="-4" width="106" height="108" preserveAspectRatio="xMidYMid slice" transform="translate(0 50) scale(1 .94) translate(0 -50)"/></g>` : `<text x="50" y="62">${esc((p.name || "?").slice(0, 1))}</text>`}<path class="edge" d="${BREAD}"/></svg></div>`;

const profile = () => ({ badge: "vibes", accountType: "person", name: "", handle: "", cities: "Mumbai", bio: "", instagram: "", youtube: "", x: "", birthday: "", photo: "", ...read(PROFILE, {}) });
const places = () => read(PLACES, []);
const prefs = () => ({ pushes: true, reminders: true, friends: true, comments: true, requests: true, publicProfile: true, ...read(PREFS, {}) });
const newId = () => "p" + Date.now().toString(36);

function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add("show"));
  setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 400); }, 2200);
}


/* ---------- Drop-down menus in the website's own style (same card, bounce-in and peanut highlight as the top bar's [ WHO ARE YOU ] menu) ---------- */
// One listener for the whole page closes any open menu (each menu keeps its own close function on its wrapper)
const closeMenus = (except) => document.querySelectorAll(".dd.open").forEach((w) => { if (w !== except) w._close?.(); });
document.addEventListener("click", () => closeMenus());
function enhanceSelects(root) {
  root.querySelectorAll("select").forEach((sel) => {
    const wrap = document.createElement("div");
    wrap.className = "dd " + (sel.classList.contains("sp-in") ? "dd-field" : "pill");
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "dd-btn"; btn.setAttribute("aria-haspopup", "listbox"); btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-label", sel.getAttribute("aria-label") || "Choose");
    const menu = document.createElement("ul");
    menu.className = "dd-menu"; menu.setAttribute("role", "listbox"); menu.hidden = true;
    const paint = () => {
      btn.innerHTML = `<span>${esc(sel.selectedOptions[0]?.textContent || "")}</span>${svg('<path d="m6 9 6 6 6-6"/>')}`;
      menu.innerHTML = [...sel.options].map((o) => `<li><button type="button" role="option" data-v="${esc(o.value)}" class="${o.selected ? "on" : ""}" aria-selected="${o.selected}"><span>${esc(o.textContent)}</span>${o.selected ? "<b aria-hidden=\"true\">✓</b>" : ""}</button></li>`).join("");
    };
    const close = () => { menu.hidden = true; btn.setAttribute("aria-expanded", "false"); wrap.classList.remove("open"); };
    const open = () => {
      closeMenus(wrap);
      menu.hidden = false; btn.setAttribute("aria-expanded", "true"); wrap.classList.add("open");
      const r = menu.getBoundingClientRect(); // flip upwards when there is no room below
      wrap.classList.toggle("up", r.bottom > innerHeight - 8 && btn.getBoundingClientRect().top > r.height + 16);
      menu.querySelector(".on")?.scrollIntoView({ block: "nearest" });
    };
    btn.addEventListener("click", (e) => { e.stopPropagation(); menu.hidden ? open() : close(); });
    menu.addEventListener("click", (e) => {
      e.stopPropagation();
      const b = e.target.closest("button[data-v]"); if (!b) return;
      sel.value = b.dataset.v; paint(); close(); btn.focus();
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });
    wrap.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { close(); btn.focus(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); if (menu.hidden) open();
        const items = [...menu.querySelectorAll("button")], i = items.indexOf(document.activeElement);
        items[Math.max(0, Math.min(items.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))].focus();
      }
    });
    wrap._close = close; wrap._paint = paint; // _paint: shows the select's value again after code changes it
    sel.hidden = true; sel.before(wrap); wrap.append(btn, menu, sel); paint();
  });
}


/* Crop window: drag to move the picture, slider / scroll wheel / two-finger pinch to zoom, inside the same toast frame as the profile.
   Resolves to the cropped picture (a JPEG data URL), or null when cancelled. */
function cropper(img) {
  return new Promise((resolve) => {
    const back = document.createElement("div");
    back.className = "sp-lb sp-crop show";
    back.innerHTML = `<div class="sp-crop-card" role="dialog" aria-modal="true" aria-label="Adjust your photo">
      <h2>Adjust your photo</h2><p class="sp-sub">Drag to move it. Zoom to fit the toast.</p>
      <div class="sp-stage" id="cs"><img alt="" draggable="false" /><svg viewBox="-3 -3 106 106" preserveAspectRatio="none" aria-hidden="true"><path class="dim" fill-rule="evenodd" d="M-3 -3H103V103H-3Z ${BREAD}"/><path class="edge" d="${BREAD}"/></svg></div>
      <label class="sp-zoomrow">Zoom<input type="range" min="1" max="4" step="0.01" value="1" id="cz" aria-label="Zoom" /></label>
      <div class="sp-crop-btns"><button type="button" class="btn ghost small" data-no>Cancel</button><button type="button" class="btn small" data-yes>Use photo</button></div></div>`;
    document.body.append(back);
    const stage = back.querySelector("#cs"), pic = stage.querySelector("img"), zoomEl = back.querySelector("#cz");
    pic.src = img.src;
    const W = stage.clientWidth, H = stage.clientHeight;
    const base = Math.max(W / img.naturalWidth, H / img.naturalHeight); // smallest size that still covers the frame
    let zoom = 1, ox = 0, oy = 0;
    const clamp = () => {
      const sc = base * zoom, mx = Math.max(0, (img.naturalWidth * sc - W) / 2), my = Math.max(0, (img.naturalHeight * sc - H) / 2);
      ox = Math.max(-mx, Math.min(mx, ox)); oy = Math.max(-my, Math.min(my, oy));
    };
    const paint = () => {
      clamp();
      const sc = base * zoom;
      pic.style.width = img.naturalWidth * sc + "px"; pic.style.height = img.naturalHeight * sc + "px";
      pic.style.transform = `translate(calc(-50% + ${ox}px), calc(-50% + ${oy}px))`;
      zoomEl.value = zoom;
    };
    const setZoom = (z) => { zoom = Math.max(1, Math.min(4, z)); paint(); };
    zoomEl.addEventListener("input", () => setZoom(+zoomEl.value));
    stage.addEventListener("wheel", (e) => { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); }, { passive: false });
    // drag with one finger or the mouse; pinch with two
    const pts = new Map(); let pinch = 0;
    stage.addEventListener("pointerdown", (e) => { stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; stage.classList.add("grab"); });
    stage.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch) setZoom(zoom * (d / pinch)); pinch = d;
      } else { ox += e.clientX - prev[0]; oy += e.clientY - prev[1]; paint(); }
    });
    const up = (e) => { pts.delete(e.pointerId); pinch = 0; if (!pts.size) stage.classList.remove("grab"); };
    stage.addEventListener("pointerup", up); stage.addEventListener("pointercancel", up);
    const finish = (v) => { document.removeEventListener("keydown", onKey); back.remove(); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape") finish(null); };
    document.addEventListener("keydown", onKey);
    back.querySelector("[data-no]").addEventListener("click", () => finish(null));
    back.addEventListener("click", (e) => { if (e.target === back) finish(null); });
    back.querySelector("[data-yes]").addEventListener("click", () => {
      const sc = base * zoom, sw = W / sc, sh = H / sc;
      const sx = img.naturalWidth / 2 - ox / sc - sw / 2, sy = img.naturalHeight / 2 - oy / sc - sh / 2;
      const outW = Math.min(900, Math.round(sw)), outH = Math.round(outW * H / W); // never bigger than the real picture
      const c = document.createElement("canvas"); c.width = outW; c.height = outH;
      c.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
      finish(c.toDataURL("image/jpeg", 0.88));
    });
    paint();
    back.querySelector("[data-yes]").focus();
  });
}

/* Tap the photo to see it large and clear (tap anywhere or press Esc to close) */
function lightbox(src, name) {
  // The same photo viewer as on posts: fitted to the screen, never cropped or cut off. Screen readers hear whose photo it is.
  const u = safeImg(src); if (u) openPhotos([u], 0, name ? `${name}'s profile photo` : "Your profile photo");
}

/* ---------- Profile ---------- */
let tile = "all", pview = "saved";
// Your own Gallery: every photo the public Gallery could show, with the ones you hid marked. null = not loaded yet.
let ownGal = null, galOpen = false, galFor = "";
const loadOwnGallery = (redo) => {
  const s = account.session(); if (!s || galFor === s.user.id) return; const uid = (galFor = s.user.id);
  const mine = () => galFor === uid && account.session()?.user.id === uid; // the answer is only for the account that asked for it
  apiCall(s, "/api/me/gallery").then((r) => { if (!mine()) return; ownGal = r.photos || []; redo(); })
    // a failed read shows an empty gallery instead of asking again on every repaint, forever
    .catch(() => { if (!mine()) return; ownGal = []; redo(); });
};
const galPic = (ph, hidden) => `<div class="gl-pic gl-own${hidden ? " gl-off" : ""}"><img src="${esc(safeImg(ph.url))}" alt="${esc(ph.title ? "From " + ph.title : "Event photo")}" loading="lazy" /><button type="button" class="gl-x" ${hidden ? "data-gshow" : "data-ghide"}="${esc(ph.url)}" aria-label="${hidden ? "Bring back to your Gallery" : "Hide from your Gallery"}">${hidden ? "↺" : "×"}</button></div>`;
const ownGallery = () => `<div class="mp-list">${ownGalleryBody()}</div>`;
const ownGalleryBody = () => {
  if (!account.isSignedIn()) return `<div class="empty"><h2>Nothing to show yet</h2><p>Photos from events you host show up here.</p></div>`;
  if (ownGal === null) return `<p class="sp-sub">Loading…</p>`;
  const shown = ownGal.filter((x) => !x.hidden), off = ownGal.filter((x) => x.hidden);
  // the note explains the ×, so an empty Gallery has no use for it
  return `${ownGal.length ? `<p class="sp-sub gl-note">This is your public Gallery. Tap × to hide a photo from it. It stays on the event.</p>` : ""}
    ${shown.length ? `<div class="gl-grid">${shown.map((x) => galPic(x, false)).join("")}</div>` : `<div class="empty"><h2>${off.length ? "All hidden" : "No photos yet"}</h2><p>${off.length ? "Bring some back below." : "Photos from events you host show up here."}</p></div>`}
    ${off.length ? `<button type="button" class="fd-link gl-hid" data-gtoggle aria-expanded="${galOpen}">Hidden · ${off.length} ${galOpen ? "▴" : "▾"}</button>${galOpen ? `<div class="gl-grid">${off.map((x) => galPic(x, true)).join("")}</div>` : ""}` : ""}`;
};
const bindGallery = (root) => {
  const flip = async (url, hide) => {
    const s = account.session(); if (!s) return;
    const row = ownGal.find((x) => x.url === url); if (!row) return;
    row.hidden = hide; renderProfile(); // shown at once, undone below if the server says no
    try { await apiCall(s, "/api/me/gallery/hidden", { method: hide ? "PUT" : "DELETE", body: { url } }); }
    catch { row.hidden = !hide; renderProfile(); toast("Couldn't update your Gallery. Try again."); }
  };
  const pics = [...root.querySelectorAll(".gl-own img")];
  pics.forEach((img, i) => {
    const open = () => openPhotos(pics.map((x) => x.src), i, "Gallery photo");
    img.tabIndex = 0; img.setAttribute("role", "button"); // reachable and openable from the keyboard too
    img.addEventListener("click", open);
    img.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
  });
  root.querySelectorAll("[data-ghide]").forEach((b) => b.addEventListener("click", () => flip(b.dataset.ghide, true)));
  root.querySelectorAll("[data-gshow]").forEach((b) => b.addEventListener("click", () => flip(b.dataset.gshow, false)));
  root.querySelector("[data-gtoggle]")?.addEventListener("click", () => { galOpen = !galOpen; renderProfile(); });
};
/** Your posts: the ones on your account (signed in, with the server set up) and any still kept only on this device. null while they load. */
const allMyPosts = () => {
  if (!postsLive() || !account.isSignedIn()) return myPosts();
  const c = postsFor("me");
  return c ? [...myPosts(), ...c.posts] : null;
};
const ownPosts = (l) => `<div class="mp-list">${l === null ? `<p class="sp-sub">Loading posts…</p>` : l.length ? l.map((x) => postCard(x)).join("") + (postsFor("me")?.next && account.isSignedIn() ? `<button type="button" class="btn small ghost fd-more" data-more-posts="me">More posts</button>` : "") : `<div class="empty"><h2>No posts yet</h2><p>Tap + and choose "add an event or gem" to share an event you went to, are going to or are hosting.</p></div>`}</div>`;
function renderProfile() {
  if (!account.isSignedIn()) { ownGal = null; galFor = ""; } // never show a signed-out visitor the last person's photos
  document.title = "My Profile — PeanutButterJelly.fun";
  const p = profile(), list = places();
  const count = (k) => (k === "all" ? list.length : list.filter((x) => x.list === k).length);
  const shown = tile === "all" ? list : list.filter((x) => x.list === tile);
  const handle = (p.handle || p.name || "you").toLowerCase().replace(/[^a-z0-9_.]/g, "");
  const complete = p.name && p.bio && safeImg(p.photo);
  const mine = allMyPosts();
  app.innerHTML = `${account.nudge()}
    <section class="sp-card sp-head">
      ${safeImg(p.photo) ? `<button type="button" class="sp-zoom" id="sp-zoom" aria-label="View photo larger">${bread(p)}</button>` : `<a class="sp-zoom" href="#/edit" aria-label="Add a photo">${bread(p)}</a>`}
      <div>
        <div class="sp-name"><h1 class="cut">${esc(p.name || "Your name")}</h1>
          <div class="sp-icons"><a class="sp-ico" href="#/edit" aria-label="Edit profile">${svg(I.pen)}</a><a class="sp-ico" href="#/settings" aria-label="Settings">${svg(I.dots)}</a></div></div>
        <div class="sp-idrow"><p class="sp-handle">@${esc(handle)}</p>${screens.typePill(p.accountType)}<span class="bd bd-${badgeOf(p.badge) || "vibes"}">${esc(BADGES[badgeOf(p.badge) || "vibes"].label)}</span>${handle ? screens.ownRate(p.handle, () => { if (location.hash.startsWith("#/profile")) renderProfile(); }) : ""}${isVerified() ? `<span class="sp-idok">ID verified ✓</span>` : ""}</div>
        <div class="sp-counts"><div role="button" tabindex="0" data-count="hosted"><b>${screens.ev.counts().hosted}</b><span>hosted</span></div><div role="button" tabindex="0" data-count="attended"><b>${screens.ev.counts().attended}</b><span>attended</span></div><div role="button" tabindex="0" data-count="followers"><b>0</b><span>followers</span></div><div role="button" tabindex="0" data-count="following"><b>${read(PREFIX + "follow", []).length || 1}</b><span>following</span></div></div>
        ${p.bio ? `<p class="sp-bio">${esc(p.bio)}</p>` : ""}<p class="sp-meta">${esc(p.cities)}</p>
        ${complete ? "" : `<div class="sp-nudge"><a class="btn" href="#/edit">Complete your profile</a></div>`}
      </div>
    </section>
    ${isVerified() || checkOff ? "" : `<section class="sp-card sp-verify"><span class="sp-verify-i">${SHIELD}</span><div class="sp-verify-tx"><b class="sp-verify-t">Verify your identity</b><p>Needed to host events, plan a Sponty or join one. Skip it while you browse.</p></div><button type="button" class="btn small" id="sp-verify">Verify now</button></section>`}
    <div class="pe-seg" role="tablist">${[["saved", "Saved", list.length], ["attended", "Attended", screens.ev.counts().attended], ["hosted", "Hosted", screens.ev.counts().hosted], ["posts", "Posts", mine ? mine.length : "…"], ["gallery", "Gallery", account.isSignedIn() && ownGal ? ownGal.filter((x) => !x.hidden).length : ""]].map(([k, l, n]) => `<button type="button" role="tab" class="${pview === k ? "on" : ""}" data-pv="${k}" aria-selected="${pview === k}">${l} ${n === "" ? "" : `<b>${n}</b>`}</button>`).join("")}</div>
    ${pview === "saved" ? "" : pview === "posts" ? ownPosts(mine) : pview === "gallery" ? ownGallery() : screens.ev.ownTab(pview)}
    <div class="sp-tiles" role="tablist" ${pview === "saved" ? "" : "hidden"}>${TILES.map(([k, label, ico]) => `<button type="button" class="sp-tile ${tile === k ? "on" : ""}" data-tile="${k}" role="tab" aria-selected="${tile === k}">${svg(I[ico])}<b>${count(k)}</b><span>${label}</span></button>`).join("")}</div>
    <div class="sp-bar"><h2 class="cut">${esc(TILES.find((t) => t[0] === tile)[1])}</h2></div>
    <div class="sp-posts">${shown.length ? shown.map((x) => screens.savedCard(x.src) || `<article class="sp-post" data-id="${esc(x.id)}"><div class="pic">${esc(x.title.slice(0, 1).toUpperCase())}</div>
      <div><h3>${esc(x.title)}</h3><p>${esc(x.area)}</p></div>
      <div class="side"><select aria-label="List">${TILES.filter((t) => t[0] !== "all").map(([k, l]) => `<option value="${k}" ${x.list === k ? "selected" : ""}>${l}</option>`).join("")}</select><button class="x" aria-label="Remove">×</button></div></article>`).join("")
      : `<div class="empty"><h2>Nothing here yet</h2><p>${tile === "all" ? "Save events with the bookmark and they will show up here, ready to sort into your lists." : "Nothing in this list yet. Move something here from another list."}</p></div>`}</div>`;
  enhanceSelects(app);
  // Signed out, Following is this browser's list. Signed in, the real counts come from the account, plus the made-up people followed here (they
  // live only in this browser), so an old @handle left in this browser is never counted. The handle is the one the account has saved, never one
  // made up from the name here (that could be someone else's). They are your own counts, so a private profile still sees them.
  const myFollows = read(PREFIX + "follow", []);
  const num = (k) => app.querySelector(`.sp-counts:not(.pe-counts) [data-count="${k}"] b`);
  num("following").textContent = myFollows.length; // none followed shows 0
  if (account.isSignedIn()) {
    const s = account.session(), samples = myFollows.filter((h) => personBy(String(h).toLowerCase()));
    Promise.all([fetchMe(s).then((me) => (me?.handle ? apiCall(s, `/api/people/${encodeURIComponent(me.handle)}/follows`) : null)), samples.length ? apiCall(s, "/api/me/following").catch(() => []) : []]).then(([c, real]) => {
      const following = num("following"), followers = num("followers"); if (!c || !following || !followers || !app.isConnected) return;
      const isReal = new Set(real.map((p) => "@" + String(p.handle).toLowerCase())); // a sample handle someone real now has is counted once, by the account
      following.textContent = c.following + samples.filter((h) => !isReal.has(String(h).toLowerCase())).length; followers.textContent = c.followers;
    }).catch(() => {});
  }
  if (pview !== "saved") app.querySelectorAll(".sp-bar, .sp-posts").forEach((n) => { n.hidden = true; });
  if (pview === "posts") app.querySelectorAll("[data-pedit]").forEach((b) => b.addEventListener("click", () => { const po = (mine || []).find((x) => x.id === b.dataset.pedit); if (po) screens.editPost(po, renderProfile); }));
  // Deleting a post takes two taps: the first turns the button into "Delete?", the second really deletes it. It relaxes back after a few seconds.
  // A hosting post or Sponty plan only takes the post away: the event stays live (people may have joined), and the toast says where to cancel it.
  if (pview === "posts") app.querySelectorAll("[data-pdel]").forEach((b) => {
    let timer = 0;
    b.addEventListener("click", async () => {
      if (!b.classList.contains("armed")) { b.classList.add("armed"); b.textContent = "Delete?"; b.setAttribute("aria-label", "Tap again to delete this post"); timer = setTimeout(() => { b.classList.remove("armed"); b.textContent = "×"; b.setAttribute("aria-label", "Delete this post"); }, 4000); return; }
      clearTimeout(timer);
      const po = (mine || []).find((x) => x.id === b.dataset.pdel);
      if (po?.server) {
        b.disabled = true;
        try { await deleteServerPost(po); } catch { b.disabled = false; toast("Couldn't delete the post. Try again."); return; }
        renderProfile(); toast(po.event && (po.type === "host" || po.type === "plan") ? `Post deleted. Your ${po.type === "plan" ? "plan" : "event"} is still live: cancel it in the host dashboard if needed.` : "Post deleted");
      } else if (removePost(b.dataset.pdel)) { renderProfile(); toast("Post deleted"); } else toast("Couldn't delete the post. Try again.");
    });
  });
  else if (pview === "gallery") bindGallery(app);
  else if (pview !== "saved") screens.ev.bindOwn(app, renderProfile);
  app.querySelectorAll("[data-pv]").forEach((b) => b.addEventListener("click", () => { pview = b.dataset.pv; renderProfile(); }));
  if (account.isSignedIn()) loadOwnGallery(() => { if (location.hash.startsWith("#/profile")) renderProfile(); });
  app.querySelectorAll(".sp-counts [data-count]").forEach((c) => {
    const go = () => {
      const w = c.dataset.count;
      if (w === "hosted" || w === "attended") { pview = w; renderProfile(); app.querySelector(".pe-seg")?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
      if (!account.isSignedIn()) { toast("Sign in to see this list"); account.openSheet(); return; }
      screens.openFollowList(w, handle, p.name, true);
    };
    c.addEventListener("click", go); c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
  });
  app.querySelector("#sp-zoom")?.addEventListener("click", () => lightbox(p.photo, p.name));
  app.querySelector("#sp-verify")?.addEventListener("click", () => needVerified("profile").then((ok) => { if (ok) { renderProfile(); toast("You're verified"); } }));
  app.querySelector("[data-signin]")?.addEventListener("click", () => account.openSheet());
  app.querySelectorAll("[data-tile]").forEach((b) => b.addEventListener("click", () => { tile = b.dataset.tile; renderProfile(); }));
  // a saved event opens like it does anywhere else: tap the card (the heart keeps its own job)
  app.querySelectorAll(".sp-posts .fd-ev[data-t]").forEach((card) => card.addEventListener("click", (e) => { const go = card.querySelector("a.ev-go"); if (go && !e.target.closest("a, button")) location.hash = go.getAttribute("href"); }));
  app.querySelectorAll(".sp-post").forEach((row) => {
    // (a Love / Like / Curious pick is read from these lists, so moving or removing an event here changes or clears the pick too)
    row.querySelector("select").addEventListener("change", (e) => { write(PLACES, places().map((x) => (x.id === row.dataset.id ? { ...x, list: e.target.value } : x))); renderProfile(); });
    row.querySelector(".x").addEventListener("click", () => { write(PLACES, places().filter((x) => x.id !== row.dataset.id)); renderProfile(); });
  });
}

/* ---------- Edit profile ---------- */
function renderEdit() {
  document.title = "Edit profile — PeanutButterJelly.fun";
  const p = profile();
  const field = (name, label, ph = "", type = "text") => `<label>${label}<input name="${name}" type="${type}" value="${esc(p[name])}" placeholder="${ph}" autocomplete="off" /></label>`;
  app.innerHTML = `${subTop("Edit profile", "#/profile", "Back to profile")}
    <form class="sp-card sp-form" id="sp-edit" novalidate>
      ${pendingJoin() ? `<p class="sp-resume">🎟️ One quick step: add your name and save, and you'll go straight back to the plan you're joining.</p>` : ""}
      ${wantsFullProfile() ? `<p class="sp-resume">🎟️ Sponty planners pick who joins. Add your photo, name, @username and a bio, save, and you'll go back to the plan.</p>` : ""}
      <p class="sp-sub">Your name, photo, bio, areas, badge and socials show on your public profile.</p>
      <div class="sp-photo"><label>${bread(p, "sp-pre")}<span class="pen">${svg(I.pen)}</span><input type="file" accept="image/*" id="sp-file" /></label></div>
      ${field("name", "Name", "Your name")}${field("handle", "@", "handle")}${field("cities", "Areas", "Mumbai, Bandra…")}
      <label>Bio<textarea name="bio" maxlength="600" placeholder="A line about you">${esc(p.bio)}</textarea></label><p class="sp-count" id="sp-cnt">${p.bio.length}/600</p>
      <fieldset class="bd-pick" aria-labelledby="ty-title"><div class="hs-head"><h2 id="ty-title">I am a…</h2></div>
        ${TYPE_ORDER.map((k) => `<label class="bd-opt ${(p.accountType || "person") === k ? "on" : ""}"><input type="radio" name="accountType" value="${k}" ${(p.accountType || "person") === k ? "checked" : ""} /><span class="bd bd-type">${esc(ACCOUNT_TYPES[k].label)}</span><small>${esc(ACCOUNT_TYPES[k].blurb)}</small></label>`).join("")}</fieldset>
      <fieldset class="bd-pick" aria-labelledby="bd-title"><div class="hs-head"><h2 id="bd-title">Your badge</h2></div><p class="sp-sub">Pick the one that fits you. It shows next to your name everywhere.</p>
        ${BADGE_ORDER.map((k) => { const locked = account.configured() && k === "exclusive" && p.badge !== k; // "exclusive" opens up once the PBJ team gives it
          return `<label class="bd-opt ${p.badge === k ? "on" : ""} ${locked ? "locked" : ""}"><input type="radio" name="badge" value="${k}" ${p.badge === k ? "checked" : ""} ${locked ? "disabled" : ""} /><span class="bd bd-${k}">${esc(BADGES[k].label)}</span><small>${esc(BADGES[k].blurb)}</small>${locked ? `<small class="bd-lock"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>Needs approval</small>` : ""}</label>`; }).join("")}</fieldset>
      ${field("instagram", "Instagram", "@")}${field("youtube", "YouTube", "@")}${field("x", "X", "@")}
      <p class="rf-err sp-err" id="sp-err" role="alert" hidden></p>
      <div class="sp-save"><button class="btn sun" type="submit">Save</button></div></form>`;
  editTouched = false;
  for (const ev of ["input", "change", "click"]) app.querySelector("#sp-edit").addEventListener(ev, () => { editTouched = true; }, true); // caught on the way down, so menus that stop their own taps still count
  app.querySelectorAll(".bd-opt input").forEach((r) => r.addEventListener("change", () => app.querySelectorAll(".bd-opt").forEach((l) => l.classList.toggle("on", l.contains(r) && r.checked))));
  const bioEl = app.querySelector("textarea");
  bioEl.addEventListener("input", () => { app.querySelector("#sp-cnt").textContent = bioEl.value.length + "/600"; });
  let photo = p.photo;
  app.querySelector("#sp-file").addEventListener("change", (e) => {
    const file = e.target.files[0]; if (!file) return;
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = async () => {
      const out = await cropper(img); // the visitor moves and zooms the picture inside the toast frame
      URL.revokeObjectURL(url);
      e.target.value = ""; // so picking the same file again still works
      if (!out) return;
      photo = out;
      const pre = app.querySelector("#sp-pre"); pre.outerHTML = bread({ ...p, photo }, "sp-pre");
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast("Couldn't open that photo"); };
    img.src = url;
  });
  app.querySelector("#sp-edit").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target)), err = app.querySelector("#sp-err"), btn = e.target.querySelector("[type=submit]");
    f.handle = String(f.handle).toLowerCase().replace(/[^a-z0-9_.]/g, "");
    const next = { ...profile(), ...f, badge: badgeOf(f.badge) || profile().badge, photo };
    if (!write(PROFILE, next, photo ? "Couldn't save. Try a smaller photo." : undefined)) return; // always kept on this device first (the photo stays picked, so they can try a smaller one)
    // then on the account when signed in (it waits for a sign-in still being restored, and retries a photo that hasn't made it yet)
    btn.disabled = true; err.hidden = true;
    const r = await account.save(next);
    btn.disabled = false;
    if (!r.ok) { err.textContent = r.message; err.hidden = false; err.scrollIntoView({ block: "center" }); return; }
    toast("Saved");
    if (pendingJoin()) resumeJoin(); // back to the plan they were joining, RSVP finished for them
    else if (wantsFullProfile() && missingForSponty(asServer(next)).length) { err.textContent = `Saved. To ask to join, also add ${missingForSponty(asServer(next)).join(", ")}.`; err.hidden = false; err.scrollIntoView({ block: "center" }); }
    else if (!goBackAfterProfile(asServer(next))) location.hash = "#/profile";
  });
}

const asServer = (p) => ({ avatar_url: p.photo, full_name: p.name, handle: p.handle, about: p.bio });

/* ---------- Welcome: first-time hosting questions, one step at a time (nothing here is shown on the public profile) ---------- */
const CALL_SAYS = { new: "Call requested. We'll reach out within 2 working days.", contacted: "We've reached out to you.", booked: "Your call is booked.", done: "Your call is done. To ask again, switch it off, save, then switch it on." };
let welcomeChecked = false; // asked once per sign-in whether this person still needs the welcome steps
window.addEventListener("pbj-signout", () => { welcomeChecked = false; });
/** First sign-in: someone who has not finished the welcome steps (skipping them counts as finished, kept on their account) is taken there once. */
function checkWelcome() {
  if (welcomeChecked || !account.isSignedIn() || !account.configured() || pendingJoin() || location.hash.startsWith("#/welcome")) return;
  welcomeChecked = true;
  account.hosting().then((d) => { if (d && !d.onboarded && !d.welcomeDone && !d.host_kind && !location.hash.startsWith("#/welcome")) location.hash = "#/welcome"; }).catch(() => { welcomeChecked = false; });
}
const ATTEND = ["Attend events", "Find and join events near you"]; // not a host role: saved as no host role, and the host-only steps are skipped
const ATTEND_ICON = '<path d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z"/><path d="M14 7v10" stroke-dasharray="2 2"/>';
const STEPS = [
  ["What's your name?", "", "text"],
  ["How will you use PBJ?", "", "cards"],
  ["What's your number?", "optional", "text"],
  ["Where can people find you?", "optional", "text"],
  ["Want a quick call with us?", "optional", "last"],
];
function renderWelcome() {
  document.title = "Welcome — PeanutButterJelly.fun";
  app.innerHTML = `<div class="sp-form ob" id="sp-welcome"><p class="sp-sub">Spreading the jam…</p></div>`;
  const box = app.querySelector("#sp-welcome");
  if (!account.configured()) { location.hash = "#/profile"; return; }
  account.hosting().then((d) => {
    if (!box.isConnected) return;
    if (d?.onboarded || d?.welcomeDone) { location.hash = "#/profile"; return; } // the welcome steps are for the first sign-in only
    if (!d) { account.ready().then(() => { if (!account.isSignedIn()) account.openSheet("Sign in to set up hosting."); }); box.innerHTML = `<p class="sp-sub">Sign in to set up hosting.</p>`; return; }
    drawWelcome(box, d);
  }).catch(() => { if (box.isConnected) box.innerHTML = `<p class="sp-sub">Couldn't load this just now. Try again in a bit.</p><div class="ob-nav"><a class="btn ghost" href="#/profile">Back to profile</a></div>`; });
}
function drawWelcome(box, d) {
  const LINK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700l-1.600 1.600M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700l1.600-1.600"/></svg>';
  const aboutOf = (k) => [ATTEND, ...HOST_KINDS].find(([n]) => n === k)?.[1] || "";
  const phone = splitPhone(d.phone), first = { saved: d.phone, ...phone };
  let asked = Boolean(d.wants_call), step = 0;
  const okBtn = (extra = "") => `<button type="button" class="ob-ok" data-ok ${extra}>OK ✓</button>`;
  box.innerHTML = `<div class="ob-top"><span class="ob-at"><span class="ob-count" aria-live="polite"></span><small data-hint></small></span><button type="button" class="ob-back" data-back><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>Back</button></div>
    <div class="ob-bar" aria-hidden="true">${STEPS.map(() => "<i></i>").join("")}</div>
    <div class="ob-main">
    <div class="ob-qrow"><h1 class="ob-q cut" tabindex="-1" data-q></h1></div>
    <section class="ob-step" data-step="0"><div class="ob-row"><input name="host_name" class="ob-in" type="text" autocomplete="name" autocapitalize="words" maxlength="120" value="${esc(profile().name)}" aria-label="Your name" placeholder="Type your answer…" />${okBtn()}</div></section>
    <section class="ob-step" data-step="1"><fieldset class="hs-kinds"><legend class="hs-sr">I'm hosting as</legend>${[...HOST_KINDS, ATTEND].map(([k]) => `<label class="hs-kind"><input type="radio" name="host_kind" value="${esc(k)}" ${d.host_kind === k ? "checked" : ""} /><svg viewBox="0 0 24 24" aria-hidden="true">${k === ATTEND[0] ? ATTEND_ICON : KIND_ICON[k] || ""}</svg><b>${esc(k)}</b><span class="hs-sr">: ${esc(aboutOf(k))}</span></label>`).join("")}</fieldset>
      <p class="hs-about" aria-live="polite">${esc(aboutOf(d.host_kind))}</p></section>
    <section class="ob-step" data-step="2"><div class="ob-row"><em class="hs-code"><select name="host_code" aria-label="Country code">${DIAL_CODES.map(([c, n]) => `<option value="${c}" ${phone.code === c ? "selected" : ""}>${n} ${c}</option>`).join("")}<option value="" ${phone.code ? "" : "selected"}>Other</option></select></em><input name="host_phone" class="ob-in" type="tel" inputmode="tel" autocomplete="tel-national" maxlength="32" aria-label="Phone number" value="${esc(phone.number)}" />${okBtn()}</div><p class="hs-err" id="ob-phone-err" role="alert" hidden></p><p class="ob-hint">Only PBJ sees this. It's never on your profile.</p></section>
    <section class="ob-step" data-step="3"><div class="ob-row"><em class="hs-box with-icon ob-grow">${LINK}<input name="host_link" class="ob-in" value="${esc(d.link)}" type="text" inputmode="url" autocapitalize="off" spellcheck="false" maxlength="300" aria-label="Instagram or website" placeholder="instagram.com/yourpage" /></em>${okBtn()}</div><p class="ob-hint">Only PBJ sees this. It's never on your profile.</p></section>
    <section class="ob-step" data-step="4"><div class="hs-callbox"><div class="hs-call"><b id="ob-call-t">Book me a pilot host / sponsor call</b><button type="button" class="sp-switch" role="switch" aria-checked="${asked}" aria-labelledby="ob-call-t" data-call></button></div>
      <fieldset class="hs-when" data-call-only><legend>Best time <i>optional</i></legend>${[["evening", "Weekday evening"], ["weekend", "Weekend"]].map(([v, l]) => `<label class="hs-time"><input type="radio" name="host_when" value="${v}" ${d.call_when === v ? "checked" : ""} /><span>${l}</span></label>`).join("")}</fieldset>
      <p class="hs-small" data-call-only>We'll reach out within 2 working days.</p>
      ${asked ? `<div class="hs-asked" data-asked><p role="status">${CALL_SAYS[d.call_status] || CALL_SAYS.new}</p></div>` : ""}</div></section>
    <p class="rf-err sp-err" role="alert" hidden></p>
    </div>
    <div class="ob-foot"><button type="button" class="ob-cta" data-next>Continue</button><button type="button" class="ob-later fd-link" data-later>I'll set this up later</button></div>`;
  enhanceSelects(box);
  const $ = (sel) => box.querySelector(sel), err = $(".sp-err"), pErr = $("#ob-phone-err");
  const call = $("[data-call]"), num = $("[name=host_phone]"), code = $("[name=host_code]"), nameIn = $("[name=host_name]"), link = $("[name=host_link]");
  // iPhones zoom the page in when a box with text under 16px is tapped. This stops that here only; people can still pinch to zoom there
  const viewport = document.querySelector('meta[name="viewport"]');
  if (viewport && /iP(hone|ad|od)/.test(navigator.userAgent)) {
    const was = viewport.content;
    viewport.content = `${was}, maximum-scale=1`;
    window.addEventListener("hashchange", () => { viewport.content = was; }, { once: true });
  }
  numbersOnly(num); // before the other listeners, so they only ever see the cleaned number
  const callOn = () => call.getAttribute("aria-checked") === "true";
  const typed = () => ({ code: code.value, number: num.value });
  const changed = () => { const t = typed(); return t.code !== first.code || t.number !== first.number; };
  const phoneNow = () => (changed() ? joinPhone(code.value, num.value) : first.saved); // left alone: saved exactly as it was
  const phoneProblem = () => (changed() && needsCode(code.value, num.value) ? NEED_CODE : callOn() && !canRing(phoneNow()) ? NEED_NUMBER : "");
  const showPhone = () => { const w = phoneProblem(); pErr.textContent = w; pErr.hidden = !w; num.toggleAttribute("aria-invalid", Boolean(w)); return w; };
  const kind = () => $("[name=host_kind]:checked")?.value || "";
  const attending = () => kind() === ATTEND[0];
  const hostKind = () => (attending() ? "" : kind()); // people who only attend have no host role
  const last = STEPS.length - 1;
  // the question gets the site's cut-paper heading lettering, redone for each step (old letters are let go)
  let letters = [];
  const setHeading = (h, text) => {
    letters.forEach((l) => l.dispose()); letters = [];
    h.textContent = text; delete h.dataset.cut; h.removeAttribute("aria-label");
    const before = cutLetters.length; cutHeadings(h.parentElement); letters = cutLetters.splice(before);
  };
  window.addEventListener("hashchange", () => letters.forEach((l) => l.dispose()), { once: true });
  // the inline button reads "Skip →" while an optional box is empty, "OK ✓" once something is typed
  const okLabels = () => {
    const filled = [null, null, num.value.trim() || changed(), link.value.trim()];
    box.querySelectorAll(".ob-step").forEach((s) => { const b = s.querySelector("[data-ok]"); if (b && Number(s.dataset.step) >= 2) b.textContent = filled[s.dataset.step] || (s.dataset.step === "2" && callOn()) ? "OK ✓" : "Skip →"; });
  };
  const paint = () => {
    $(".ob-count").textContent = `${step + 1} / ${STEPS.length}`;
    box.querySelectorAll(".ob-bar i").forEach((b, i) => b.classList.toggle("on", i <= step));
    box.querySelectorAll(".ob-step").forEach((s) => { s.hidden = Number(s.dataset.step) !== step; });
    setHeading($("[data-q]"), STEPS[step][0]); $("[data-hint]").textContent = STEPS[step][1];
    $("[data-back]").style.visibility = step === 0 ? "hidden" : "visible";
    const kindOf = STEPS[step][2];
    $("[data-next]").hidden = kindOf === "text"; $("[data-next]").classList.toggle("ob-end", step === last); $("[data-next]").textContent = step === last ? "Finish →" : "Continue →";
    $("[data-later]").hidden = step !== last;
    box.querySelectorAll("[data-call-only]").forEach((e) => { e.hidden = !callOn(); });
    okLabels(); err.hidden = true;
  };
  box.querySelectorAll("[name=host_kind]").forEach((r) => r.addEventListener("change", () => { $(".hs-about").textContent = aboutOf(r.value); err.hidden = true; }));
  call.addEventListener("click", () => { call.setAttribute("aria-checked", String(!callOn())); paint(); });
  num.addEventListener("input", () => { okLabels(); if (!pErr.hidden) showPhone(); });
  code.addEventListener("change", () => { okLabels(); if (!pErr.hidden) showPhone(); });
  link.addEventListener("input", okLabels);
  const go = (n) => { step = n; paint(); const t = [nameIn, null, num, link][n]; if (t && matchMedia("(pointer: fine)").matches) t.focus({ preventScroll: true }); else $(".ob-q").focus({ preventScroll: true }); window.scrollTo({ top: 0 }); };
  $("[data-back]").addEventListener("click", () => go(step - 1));
  const finish = async (btn) => {
    if (!attending() && callOn() && !canRing(phoneNow())) { go(2); showPhone(); num.focus(); return; } // a call needs a number to ring
    btn.disabled = true; err.hidden = true;
    const name = nameIn.value.trim();
    let r = { ok: true };
    if (name !== profile().name) { const next = { ...profile(), name }; if (write(PROFILE, next)) r = await account.save(next); }
    if (r.ok) r = await account.saveHosting({ host_kind: hostKind(), phone: phoneNow(), link: link.value, wants_call: !attending() && callOn(), call_when: attending() ? "" : $("[name=host_when]:checked")?.value || "", welcomeDone: true, onboarded: !attending() });
    btn.disabled = false;
    if (!r.ok) { err.textContent = r.message; err.hidden = false; return; }
    if (goBackAfterProfile(asServer(profile()))) return; // they came here to RSVP
    box.innerHTML = `<div class="ob-done"><span class="ob-tile"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.500 4.500L19 7.500"/></svg></span><h1 class="ob-q cut" data-done>You're all set</h1><p class="ob-hint">${!attending() && callOn() && !asked ? "We'll be in touch about your call. " : ""}Next step is to set up your PBJ profile.</p><div class="ob-foot"><a class="ob-cta" href="#/edit">Complete your profile</a></div></div>`;
    letters.forEach((l) => l.dispose()); letters = [];
    const before = cutLetters.length; cutHeadings(box); letters = cutLetters.splice(before);
    window.scrollTo({ top: 0 });
  };
  const advance = (btn) => {
    if (step === 0 && !nameIn.value.trim()) { err.textContent = "Add your name."; err.hidden = false; nameIn.focus(); return; }
    if (step === 1 && !kind()) { err.textContent = "Pick the one closest to you."; err.hidden = false; return; }
    if (step === 1 && attending()) { finish(btn); return; } // nothing more to ask someone who only attends
    if (step === 2 && changed() && needsCode(code.value, num.value)) { showPhone(); num.focus(); return; }
    if (step < last) go(step + 1); else finish(btn);
  };
  $("[data-later]").addEventListener("click", (e) => { call.setAttribute("aria-checked", "false"); finish(e.currentTarget); }); // no call for now
  // the name LOOKS all-caps (the .ob-in style), but is saved exactly as typed: "Riya Shah" must not become "RIYA SHAH"
  box.querySelectorAll("[data-ok]").forEach((b) => b.addEventListener("click", () => advance(b)));
  $("[data-next]").addEventListener("click", (e) => advance(e.currentTarget));
  box.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input.ob-in")) { e.preventDefault(); advance($(".ob-step:not([hidden]) [data-ok]")); } });
  paint();
  if (matchMedia("(pointer: fine)").matches) nameIn.focus({ preventScroll: true });
}

/* ---------- Settings ---------- */
const MAIL = "hello@peanutbutterjelly.fun";
// A pop-up with a heading and a cross: Escape, the backdrop or leaving the screen closes it too
function openHelp(title, cls, html) {
  const from = document.activeElement, back = document.createElement("div");
  back.className = "ct-back";
  back.innerHTML = `<div class="ct-card em-card ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><header><h2 class="cut">${esc(title)}</h2><button type="button" class="ct-x" aria-label="Close">${svg('<path d="m6 6 12 12M18 6 6 18"/>')}</button></header>${html}</div>`;
  document.body.append(back);
  const letters = cutHeadings(back);
  const close = () => {
    document.removeEventListener("keydown", onKey); window.removeEventListener("hashchange", close);
    back.classList.remove("show"); setTimeout(() => { letters.forEach((l) => l.dispose()); back.remove(); }, 200); from?.focus?.({ preventScroll: true });
  };
  const onKey = (e) => {
    if (e.key === "Escape") return close();
    if (e.key !== "Tab") return;
    // Tab stays inside the pop-up instead of wandering into the page behind it
    const stops = [...back.querySelectorAll("button, a[href], textarea")].filter((el) => !el.disabled);
    const first = stops[0], last = stops[stops.length - 1], here = document.activeElement;
    if (e.shiftKey && (here === first || !back.contains(here))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (here === last || !back.contains(here))) { e.preventDefault(); first.focus(); }
  };
  document.addEventListener("keydown", onKey); window.addEventListener("hashchange", close);
  back.addEventListener("click", async (e) => {
    if (e.target === back || e.target.closest(".ct-x")) return close();
    if (!e.target.closest("[data-copy]")) return;
    try { await navigator.clipboard.writeText(MAIL); toast("Email copied"); } catch { toast("Couldn't copy. Press and hold the address."); }
  });
  requestAnimationFrame(() => back.classList.add("show"));
  return { back, close };
}
// An email link alone does nothing on a device with no email app, so the address is shown and can be copied
function openEmail(title, subject) {
  const { back } = openHelp(title, "", `<p class="em-say">Email us at<b>${MAIL}</b></p>
    <div class="em-btns"><button type="button" class="btn" data-copy>Copy email</button><a class="btn ghost" href="mailto:${MAIL}?subject=${encodeURIComponent(subject)}">Open email app</a></div>`);
  requestAnimationFrame(() => back.querySelector("[data-copy]").focus({ preventScroll: true }));
}
// What they have typed is kept while the page is open, so closing the box by mistake loses nothing
let feedbackDraft = "";
window.addEventListener("pbj-signout", () => { feedbackDraft = ""; }); // the next person on this device starts blank
function openFeedback() {
  // data-copy: tapping the address also copies it, in case no email app opens
  const { back, close } = openHelp("Give feedback", "fb-card", `<p class="em-say">Email us at 💌 <a href="mailto:${MAIL}?subject=PBJ%20feedback" data-copy>${MAIL}</a> or<br>submit your feedback below</p>
    <form class="fb-form"><textarea name="body" maxlength="2000" placeholder="Type your honest feedback here…" aria-label="Your feedback"></textarea>
    <button type="submit" class="btn">Submit feedback</button></form>`);
  const form = back.querySelector(".fb-form"), box = form.elements.body, send = form.querySelector("[type=submit]");
  box.value = feedbackDraft;
  const ready = () => { feedbackDraft = box.value; send.disabled = !box.value.trim(); };
  box.addEventListener("input", ready); ready();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = box.value.trim(); if (!body) return;
    if (!account.isSignedIn()) { if (account.configured()) { close(); account.openSheet("Sign in to send your feedback."); } else toast("Not connected yet. Email us instead."); return; }
    send.disabled = true; send.textContent = "Sending…";
    try {
      await apiCall(account.session(), "/api/feedback", { method: "POST", body: { body } });
      feedbackDraft = ""; close(); toast("Thank you! We got your feedback.");
    } catch (err) {
      send.textContent = "Submit feedback"; send.disabled = false;
      toast(err.status === 429 ? "That's a lot of feedback. Try again in an hour." : "Couldn't send it. Try again, or email us.");
    }
  });
  if (matchMedia("(pointer: fine)").matches) requestAnimationFrame(() => box.focus({ preventScroll: true })); // on phones the keyboard waits for a tap
}

function renderSettings() {
  document.title = "Settings — PeanutButterJelly.fun";
  app.innerHTML = `<a class="back" href="#/profile">← Back to profile</a><div class="sp-bar"><h1 class="cut">Settings</h1></div><div class="sp-list">
    <a class="sp-link" href="#/edit">Edit profile</a>
    <a class="sp-link" href="/dashboard.html">Events dashboard</a>
    <a class="sp-link" href="#/settings/privacy">Privacy</a>
    <a class="sp-link" href="#/settings/notifications">Notifications</a>
    <a class="sp-link" href="#/settings/birthday">Birthday</a>
    <h2 class="sp-group cut">Help</h2>
    <button class="sp-link" type="button" id="sp-feedback">Send feedback</button>
    <button class="sp-link" type="button" data-mail="Contact PBJ">Contact us</button>
    <button class="sp-link" id="sp-legal" type="button">Legal</button>
    <button class="sp-link" id="sp-out" type="button">Sign out</button>
    <button class="sp-link danger" id="sp-del" type="button">Delete account</button></div>`;
  enhanceDates(app, enhanceSelects);
  app.querySelector("#sp-legal").addEventListener("click", () => toast("Legal pages are coming soon"));
  app.querySelector("#sp-out").addEventListener("click", () => account.openSheet());
  app.querySelector("#sp-out").textContent = account.isSignedIn() ? "Account and sign out" : account.configured() ? "Sign in" : "Sign in (not connected yet)";
  app.querySelectorAll("[data-mail]").forEach((b) => b.addEventListener("click", () => openEmail(b.textContent, b.dataset.mail)));
  app.querySelector("#sp-feedback").addEventListener("click", openFeedback);
  const del = app.querySelector("#sp-del");
  del.addEventListener("click", () => {
    // Signed in: the account lives on our server; deleting it there needs typing DELETE first
    if (account.isSignedIn()) { account.deleteForGood(); return; }
    if (del.dataset.sure) { clearAll(); toast("Everything cleared"); location.hash = "#/profile"; route(); }
    else { del.dataset.sure = "1"; del.textContent = "Tap again to delete everything"; setTimeout(() => { delete del.dataset.sure; del.textContent = "Delete account"; }, 4000); }
  });
}


/* ---------- Privacy: its own screen. Each line here must match what the server really hides (people.py, activity.py) ---------- */
const SEEN_BY = [["public", "Anyone"], ["followers", "People who follow me"], ["private", "Only me"]];
function renderPrivacy() {
  document.title = "Privacy — PeanutButterJelly.fun";
  const saved = profile().attendedVisibility;
  let kept = SEEN_BY.some(([v]) => v === saved) ? saved : "followers"; // the choice last saved; one that fails to save goes back to it
  app.innerHTML = `${subTop("Privacy")}
    <div class="sp-row pv-card"><b>Private account</b><button type="button" class="sp-switch" role="switch" aria-checked="${!prefs().publicProfile}" aria-label="Private account" data-private></button></div>
    <section class="pv-say"><h2>With a public account</h2><p>Anyone can see your profile: photo, bio, links, followers and who you follow.</p>
      <h2>With a private account</h2><p>Others see only your name, username, photo and bio. Your current followers stay.</p>
      <p>Your links, follower lists and the events you went to are hidden.</p></section>
    <section class="pv-went"><h2 id="pv-went">Events you went to</h2>
      <div class="pv-card pv-picks" role="radiogroup" aria-labelledby="pv-went">${SEEN_BY.map(([v, label]) => `<label><span>${label}</span><input type="radio" name="pv-seen" value="${v}" ${v === kept ? "checked" : ""} /></label>`).join("")}</div>
      <p class="pv-note"></p></section>`;
  const sw = app.querySelector("[data-private]"), radios = [...app.querySelectorAll("[name=pv-seen]")];
  const paint = () => {
    const hidden = sw.getAttribute("aria-checked") === "true";
    radios.forEach((r) => (r.disabled = hidden));
    app.querySelector(".pv-note").textContent = hidden ? "Your account is private, so only you see these." : "Who sees the Attended tab on your profile. Saved and Going are always only yours.";
  };
  paint();
  sw.addEventListener("click", async () => {
    const hide = sw.getAttribute("aria-checked") !== "true";
    if (!write(PREFS, { ...prefs(), publicProfile: !hide })) return;
    sw.setAttribute("aria-checked", String(hide)); paint();
    const r = await account.saveNotifyPref("publicProfile", !hide); // kept on the account: the server decides who sees what
    if (!r.ok) { write(PREFS, { ...prefs(), publicProfile: hide }); sw.setAttribute("aria-checked", String(!hide)); paint(); toast(r.message); }
  });
  let picks = 0;
  radios.forEach((radio) => radio.addEventListener("change", async () => {
    const mine = ++picks;
    const want = radio.value, undo = () => { if (radio.checked) radios.find((x) => x.value === kept).checked = true; };
    if (!write(PROFILE, { ...profile(), attendedVisibility: want })) return undo();
    const r = await account.saveAttended(want); // only this setting is sent
    if (r.ok) { kept = want; toast("Saved"); return; }
    if (mine !== picks) return; // a newer pick is on its way
    store(PROFILE, { ...profile(), attendedVisibility: kept }); undo(); toast("Couldn't save. Try again."); // only the account can keep this one
  }));
  // what the account says wins over this device's copy
  account.notifyPrefs().then((got) => {
    if (!got || !sw.isConnected) return;
    write(PREFS, { ...prefs(), ...got });
    sw.setAttribute("aria-checked", String(!got.publicProfile)); paint();
  });
}

/* ---------- Notifications: one row for each kind of note PBJ really sends (backend notifier.py, events.py, comments.py) ---------- */
// Back arrow on the left, heading centred (Privacy, Notifications, Birthday and Edit profile all share it)
const subTop = (title, back = "#/settings", label = "Back to settings") => `<div class="pv-top"><a class="sp-ico" href="${back}" aria-label="${label}">${svg('<path d="m15 5-7 7 7 7"/>')}</a><h1 class="cut">${title}</h1></div>`;
const NOTES = [
  ["pushes", "📣", "Event alerts", "New events in Mumbai"],
  ["reminders", "⏰", "Reminders", "Before events you're going to, and news on ones you saved"],
  ["friends", "👯", "Friends activity", "When friends (people you follow who follow you back) are going to an event you are going to"],
  ["comments", "💬", "Comments", "When someone comments on an event you host or a post you made"],
  ["requests", "🙋", "Join requests", "When someone asks to join, or joins, your Sponty plan"],
  ["", "🎟️", "Your bookings", "Your spot, cancellations and new dates or places"],
];
function renderNotifications() {
  document.title = "Notification settings — PeanutButterJelly.fun";
  const on = prefs();
  app.innerHTML = `${subTop("Notification settings")}<ul class="nt-set">${NOTES.map(([k, icon, label, say]) => `<li><span class="nt-ico" aria-hidden="true">${icon}</span><div><b>${label}</b><p>${say}</p></div>
    ${k ? `<button type="button" class="sp-switch" role="switch" aria-checked="${on[k]}" aria-label="${label}" data-pref="${k}"></button>` : '<span class="nt-always">Always on</span>'}</li>`).join("")}</ul>`;
  const tapped = new Set();
  app.querySelectorAll("[data-pref]").forEach((b) => b.addEventListener("click", async () => {
    tapped.add(b.dataset.pref);
    const key = b.dataset.pref, next = b.getAttribute("aria-checked") !== "true";
    if (!write(PREFS, { ...prefs(), [key]: next })) return;
    b.setAttribute("aria-checked", String(next));
    const r = await account.saveNotifyPref(key, next); // kept on the account: the server checks it before it writes a note
    if (!r.ok) { write(PREFS, { ...prefs(), [key]: !next }); b.setAttribute("aria-checked", String(!next)); toast(r.message); }
  }));
  // what the account says wins over this device's copy
  account.notifyPrefs().then((got) => {
    if (!got || !app.querySelector(".nt-set")) return;
    const fresh = Object.entries(got).filter(([k]) => !tapped.has(k));
    write(PREFS, { ...prefs(), ...Object.fromEntries(fresh) });
    for (const [k, v] of fresh) app.querySelector(`[data-pref="${k}"]`)?.setAttribute("aria-checked", String(v));
  });
}

/* ---------- Birthday: three wheels (month, day, year) and the star sign they make ---------- */
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// each sign with the month and day it starts on; Capricorn also covers the first days of January
const SIGNS = [[1, 20, "♒", "Aquarius"], [2, 19, "♓", "Pisces"], [3, 21, "♈", "Aries"], [4, 20, "♉", "Taurus"], [5, 21, "♊", "Gemini"], [6, 21, "♋", "Cancer"],
  [7, 23, "♌", "Leo"], [8, 23, "♍", "Virgo"], [9, 23, "♎", "Libra"], [10, 23, "♏", "Scorpio"], [11, 22, "♐", "Sagittarius"], [12, 22, "♑", "Capricorn"]];
const signOf = (m, d) => SIGNS.filter(([sm, sd]) => m > sm || (m === sm && d >= sd)).pop() || SIGNS[11];
const ROW = 48; // one line of a wheel, in pixels (same as .bd-wheel li)
let birthdayTouched = false;
function renderBirthday() {
  document.title = "Your birthday — PeanutButterJelly.fun";
  birthdayTouched = false;
  const now = today(), thisYear = Number(now.slice(0, 4));
  const saved = /^\d{4}-\d{2}-\d{2}$/.test(profile().birthday || "") ? profile().birthday : "";
  const [y0, m0, d0] = (saved || "2000-01-01").split("-").map(Number);
  const wheels = {
    month: { label: "Month", items: MONTHS.map((name, i) => [i + 1, name]), value: m0 },
    day: { label: "Day", items: Array.from({ length: 31 }, (_, i) => [i + 1, i + 1]), value: d0 },
    year: { label: "Year", items: Array.from({ length: thisYear - 1919 }, (_, i) => [1920 + i, 1920 + i]), value: Math.max(1920, y0) },
  };
  app.innerHTML = `${subTop("Your birthday")}<p class="bd-say">Helps keep PBJ safe for everyone<br>(🔒 private)</p>
    <p class="bd-sign" role="img"></p>
    <div class="bd-wheels">${Object.entries(wheels).map(([k, w]) => `<ul class="bd-wheel" data-wheel="${k}" role="listbox" tabindex="0" aria-label="${w.label}">${w.items.map(([v, text]) => `<li role="option" id="bd-${k}-${v}" data-v="${v}">${text}</li>`).join("")}</ul>`).join("")}</div>
    <button type="button" class="btn bd-save" ${saved ? "" : "disabled"}>Save</button>
    ${saved ? '<button type="button" class="bd-remove">Remove my birthday</button>' : ""}`;
  const touch = () => { birthdayTouched = true; app.querySelector(".bd-save").disabled = false; };
  const els = Object.fromEntries(Object.keys(wheels).map((k) => [k, app.querySelector(`[data-wheel="${k}"]`)]));
  const shown = (k) => [...els[k].children].filter((li) => !li.hidden);
  const paint = () => {
    const days = new Date(wheels.year.value, wheels.month.value, 0).getDate(); // February and the short months have fewer
    [...els.day.children].forEach((li) => (li.hidden = Number(li.dataset.v) > days));
    if (wheels.day.value > days) { wheels.day.value = days; els.day.scrollTop = (days - 1) * ROW; }
    for (const [k, w] of Object.entries(wheels)) {
      [...els[k].children].forEach((li) => li.setAttribute("aria-selected", String(Number(li.dataset.v) === w.value)));
      els[k].setAttribute("aria-activedescendant", `bd-${k}-${w.value}`);
    }
    const [, , glyph, name] = signOf(wheels.month.value, wheels.day.value), sign = app.querySelector(".bd-sign");
    sign.textContent = `${glyph}\uFE0E`; sign.setAttribute("aria-label", name); // \uFE0E: the plain sign, not the emoji tile
  };
  const pick = (k, index, smooth = true) => {
    const list = shown(k), li = list[Math.max(0, Math.min(list.length - 1, index))];
    els[k].scrollTo({ top: list.indexOf(li) * ROW, behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
  };
  for (const [k, el] of Object.entries(els)) {
    el.addEventListener("scroll", () => {
      const li = shown(k)[Math.round(el.scrollTop / ROW)];
      if (li && Number(li.dataset.v) !== wheels[k].value) { wheels[k].value = Number(li.dataset.v); touch(); paint(); }
    }, { passive: true });
    el.addEventListener("click", (e) => { const li = e.target.closest("li"); if (li) { touch(); pick(k, shown(k).indexOf(li)); } });
    el.addEventListener("keydown", (e) => {
      const step = { ArrowUp: -1, ArrowDown: 1, PageUp: -5, PageDown: 5 }[e.key];
      if (!step) return;
      e.preventDefault(); pick(k, shown(k).findIndex((li) => Number(li.dataset.v) === wheels[k].value) + step, false);
    });
  }
  paint();
  for (const [k, w] of Object.entries(wheels)) els[k].scrollTop = w.items.findIndex(([v]) => v === w.value) * ROW;
  app.querySelector(".bd-save").addEventListener("click", async (e) => {
    const date = [wheels.year.value, wheels.month.value, wheels.day.value].map((n) => String(n).padStart(2, "0")).join("-");
    if (date > now) { toast("That day hasn't happened yet."); return; }
    const next = { ...profile(), birthday: date }; if (!write(PROFILE, next)) return;
    e.target.disabled = true;
    const r = await account.save(next);
    e.target.disabled = false; toast(r.ok ? "Saved" : r.message);
    if (r.ok && location.hash.startsWith("#/settings/birthday")) { renderBirthday(); cutHeadings(); }
  });
  app.querySelector(".bd-remove")?.addEventListener("click", async (e) => {
    const was = profile(), next = { ...was, birthday: "" }; if (!write(PROFILE, next)) return;
    e.target.disabled = true;
    const r = await account.save(next);
    if (!r.ok) { store(PROFILE, was); e.target.disabled = false; toast(r.message); return; }
    toast("Birthday removed");
    if (location.hash.startsWith("#/settings/birthday")) { renderBirthday(); cutHeadings(); }
  });
}

/* ---------- Paper-cut headings: the same hand-cut wobbling lettering as the website's headlines (see cutword.js) ---------- */
let cutLetters = [];
// Cuts every ".cut" heading inside `root` into paper-cut letters and returns the letters made (a window disposes of its own when it closes)
function cutHeadings(root = app) {
  const made = [];
  root.querySelectorAll(".cut:not([data-cut])").forEach((h) => {
    h.dataset.cut = "1";
    const text = h.textContent.replace(/\s+/g, " ").trim();
    h.setAttribute("aria-label", text);
    h.textContent = "";
    text.split(" ").forEach((word, i, all) => {
      const w = document.createElement("span");
      w.className = "w"; w.setAttribute("aria-hidden", "true");
      [...word].forEach((ch) => {
        const letter = createCutLetter(ch, { fill: h.dataset.fill || "var(--pop)", shadow: h.dataset.shadow || "var(--brown)" });
        if (letter) { (app.contains(root) ? cutLetters : made).push(letter); w.append(letter.el); } else w.append(document.createTextNode(ch));
      });
      h.append(w);
      if (i < all.length - 1) h.append(" ");
    });
  });
  return made;
}
// Whenever a screen replaces the page's content, the old letters are let go and the new headings are cut
watchCounts(app);
new MutationObserver(() => { cutLetters.forEach((l) => l.dispose()); cutLetters = []; cutHeadings(app); }).observe(app, { childList: true });
// Pop-ups get the same paper-cut heading, whichever screen opens them (they sit outside the page, and some redraw themselves)
const popups = new Map(); // pop-up -> its letters and its watcher
const cutPopup = (back) => {
  const mine = popups.get(back);
  mine.letters = mine.letters.filter((l) => l.el.isConnected || (l.dispose(), false));
  back.querySelectorAll(".wd-card h2:not(.cut)").forEach((h) => h.classList.add("cut"));
  mine.letters.push(...cutHeadings(back));
};
new MutationObserver((changes) => changes.forEach((c) => {
  c.addedNodes.forEach((n) => {
    if (!n.classList?.contains("wd-back")) return;
    const watch = new MutationObserver(() => cutPopup(n));
    popups.set(n, { letters: [], watch });
    cutPopup(n); watch.observe(n, { childList: true, subtree: true });
  });
  c.removedNodes.forEach((n) => { const mine = popups.get(n); if (!mine) return; mine.watch.disconnect(); mine.letters.forEach((l) => l.dispose()); popups.delete(n); });
})).observe(document.body, { childList: true });

// Edit profile is redrawn with the account's newer copy too (say, a badge just approved), but never once the person has started changing it
let editTouched = false;
const account = initAccount({ esc, toast, onProfile: () => { refreshDock(); resumeJoin(); checkWelcome(); if ((/^#\/(profile|settings)/.test(location.hash) && !(location.hash.startsWith("#/settings/birthday") && birthdayTouched)) || (location.hash.startsWith("#/edit") && !editTouched)) route(); } });

/** Finishes a join that was waiting on sign-in or a name: brings the person back to the plan and completes the RSVP.
 *  Runs whenever the profile settles (after the email link signs them in, and after Edit profile saves); does nothing
 *  when there is nothing waiting. A missing name sends them to the basic-info step first. */
let resuming = false;
async function resumeJoin() {
  const want = pendingJoin();
  if (!want || resuming || !account.isSignedIn()) return;
  if (!profile().name) { if (!location.hash.startsWith("#/edit")) location.hash = "#/edit"; return; }
  resuming = true; clearJoin();
  try {
    if (want.hash && location.hash !== want.hash) location.hash = want.hash; // routes to the plan's screen
    if (want.ev) {
      const r = await takeTicket(want.ev);
      toast(r.ok ? (r.status === "requested" ? "Request sent! The host will let you know." : r.status === "waitlist" ? "You're on the list. We'll tell you if a spot opens" : "You're in! 🎉") : r.message || "We couldn't finish the join. Tap the button to try again.");
      route(); // repaint with the fresh state
    } else if (want.post) {
      const now = requestPlan(want.post);
      toast(now === "requested" ? "Request sent!" : "Request withdrawn");
      route();
    }
  } finally { resuming = false; }
}
const screens = initScreens({ showPosts: () => { pview = "posts"; tile = "all"; if (location.hash === "#/" || location.hash === "" || location.hash === "#") { route(); window.scrollTo({ top: 0 }); } else location.hash = "#/"; }, account, cut: cutHeadings, app, esc, svg, toast, bread, places, writePlaces: (v) => { const ok = write(PLACES, v); if (ok && /^#\/profile\/?$/.test(location.hash) && pview === "saved") setTimeout(renderProfile, 0); return ok; }, newId, enhanceSelects, profile, firstPage });

/* ---------- Bottom bar (For you, Map, Messages, Search, Profile) and the round "+" button ---------- */
const dock = document.createElement("nav");
dock.className = "sp-dock"; dock.setAttribute("aria-label", "Main");
const di = (n) => svg(ICONS[n]);
const refreshDock = () => {
  const p = profile();
  dock.innerHTML = `<div class="sp-pill"><a href="#/" data-r="feed" aria-label="For you">${di("people")}</a><a href="#/messages" data-r="messages" aria-label="Messages">${di("send")}</a><a href="#/search" data-r="search" aria-label="Search">${di("search")}</a><a href="#/profile" data-r="profile" class="me" aria-label="My profile">${bread(p)}</a></div><button type="button" class="sp-plus" id="sp-plus" aria-label="Create" aria-haspopup="menu">${di("plus")}</button>`;
  let closeMenu = null;
  dock.querySelector("#sp-plus").addEventListener("click", (e) => {
    const b = e.currentTarget;
    if (closeMenu) { closeMenu(); closeMenu = null; return; }
    b.classList.add("open"); closeMenu = screens.openPlus(() => { b.classList.remove("open"); closeMenu = null; });
  });
  markDock();
};
const markDock = () => {
  dock.querySelector("[data-r='messages']")?.classList.toggle("has", unreadCount() > 0);
  const h = location.hash, cur = h.startsWith("#/messages") || h.startsWith("#/chat/") ? "messages" : h.startsWith("#/search") ? "search" : h.startsWith("#/profile") || h.startsWith("#/edit") || h.startsWith("#/settings") ? "profile" : "feed";
  dock.querySelectorAll("[data-r]").forEach((a) => { a.classList.toggle("on", a.dataset.r === cur); a.toggleAttribute("aria-current", a.dataset.r === cur); });
};
document.body.append(dock);

function route() {
  const h = location.hash;
  const col = !(h.startsWith("#/profile") || h.startsWith("#/edit") || h.startsWith("#/welcome") || h.startsWith("#/settings"));
  app.classList.toggle("narrow", h.startsWith("#/edit") || h.startsWith("#/welcome") || h.startsWith("#/settings"));
  app.classList.toggle("col", col);
  app.classList.toggle("wide", h.startsWith("#/search"));
  app.classList.toggle("pwide", h.startsWith("#/u/")); app.classList.toggle("ewide", /^#\/(e|plan)\//.test(h));
  app.classList.toggle("msgwide", h.startsWith("#/messages")); app.classList.toggle("chwide", h.startsWith("#/chat/"));
  app.classList.toggle("feedwide", !/^#\/(profile|edit|welcome|settings|messages|notifications|chat\/|search|u\/|e\/|plan\/|recap|list\/)/.test(h));
  // a profile's finished events arrive from the server a moment later: draw the page again when they do
  const whose = h.startsWith("#/profile") ? profile().handle : h.startsWith("#/u/") ? decode(h.slice(4).split("?")[0]) : "";
  if (whose) loadHosted(whose).then((n) => { if (n && (location.hash || "#/").startsWith(h.startsWith("#/profile") ? "#/profile" : h)) { const y = window.scrollY; route(); window.scrollTo({ top: y }); } });
  if (h.startsWith("#/welcome")) renderWelcome();
  else if (h.startsWith("#/edit")) renderEdit();
  else if (h.startsWith("#/settings/privacy")) renderPrivacy();
  else if (h.startsWith("#/settings/notifications")) renderNotifications();
  else if (h.startsWith("#/settings/birthday")) renderBirthday();
  else if (h.startsWith("#/settings")) renderSettings();
  else if (h.startsWith("#/profile")) {
    // #/profile/attended (and the other tabs) opens that tab, then the address goes back to #/profile so later visits start as usual
    const v = h.split("/")[2]; if (["saved", "attended", "hosted", "posts"].includes(v)) { pview = v; history.replaceState(null, "", "#/profile"); }
    renderProfile();
  }
  else if (h.startsWith("#/messages")) screens.renderMessages();
  else if (h.startsWith("#/notifications")) screens.renderNotifications();
  else if (h.startsWith("#/chat/")) screens.renderChat(decode(h.slice(7).split("?")[0]));
  else if (h.startsWith("#/e/")) screens.ev.renderEvent(decode(h.slice(4).split("?")[0]));
  else if (h.startsWith("#/recap")) screens.ev.renderRecapForm(h.split("/")[2]);
  else if (h.startsWith("#/plan/")) screens.renderPlan(decode(h.slice(7).split("?")[0]));
  else if (h.startsWith("#/u/")) screens.renderPerson(decode(h.slice(4).split("?")[0]));
  else if (h.startsWith("#/search")) screens.renderSearch(decode(h.split("?q=")[1] || ""));
  else if (h.startsWith("#/list/")) screens.renderList(decode(h.slice(7).split("?")[0]));
  else screens.renderFeed();
  refreshDock();
  window.scrollTo({ top: 0 });
}
const setHdr = () => document.documentElement.style.setProperty("--hdr", (document.querySelector(".dash-top")?.offsetHeight || 80) + "px");
window.addEventListener("resize", setHdr);
window.addEventListener("hashchange", route);
setHdr();
route();
// Hosts' published events arrive from the database a moment later: redraw the screens that list them (not Ask FUN, where someone may be typing)
// Arriving on someone's invite link: remember who it was, show them in "People to follow", and open sign-in if you're new
takeInvite().then((v) => {
  if (!v) return;
  if (/^(#\/?(feed)?|)$/.test(location.hash)) route();
  if (!hasSavedSession()) account.openSheet();
});
window.addEventListener("pbj-past-events", () => setTimeout(() => { if (/^(#\/?(feed)?|#\/profile.*|)$/.test(location.hash)) route(); }, 400)); // a finished event you had a ticket for arrived: "Did you go?" can show
loadRealEvents().then((n) => { if (n && /^(#\/?(feed)?|#\/e\/db-.*|#\/u\/.*|#\/profile.*|#\/messages\/?|)$/.test(location.hash)) route(); }).finally(() => { startActivitySync(); startPosts(); screens.ev.catchUp(); }); // follows, picks and "I went" sync once the real events are known
// Real posts arrive from the server a moment after a screen asks for them (and posts kept in this browser move up to the account on the
// first sign-in): redraw the screens that show posts, keeping the scroll place
const postScreens = /^(#\/?(feed)?|#\/u\/.*|#\/profile.*|)$/;
const redrawPosts = () => { if (postScreens.test(location.hash)) { const y = window.scrollY; route(); window.scrollTo({ top: y }); } };
window.addEventListener("pbj-posts-loaded", redrawPosts);
window.addEventListener("pbj-posts-moved", redrawPosts);
function startPosts() {
  // only for someone signed in (or arriving from a sign-in link): everyone else never loads the sign-in library for this
  if (!postsLive() || !authReady() || !(hasSavedSession() || cameFromLink())) return;
  let who;
  onAuthChange((event, s) => {
    const now = s?.user?.id || "";
    if (who !== undefined && now !== who) { forgetPosts(); redrawPosts(); } // someone else signed in (or out): their posts, not the last person's
    who = now;
    if (s) moveLocalPosts();
  }).catch(() => {});
}
// PBJ's picks from the back office arrive a moment later too: redraw the For you page (or an open list) once they are here
loadFeatured().then((ok) => { if (ok && /^(#\/?(feed)?|#\/list\/.*|)$/.test(location.hash)) route(); });
// Follows, picks and "I went" from the account arrive a moment later too (the first pull): redraw the screens that show them, keeping the
// scroll place (not Ask FUN, a form or a chat, where someone may be typing)
window.addEventListener("pbj-activity-pulled", () => { if (/^(#\/?(feed)?|#\/e\/.*|#\/u\/.*|#\/list\/.*|#\/profile.*|)$/.test(location.hash)) { const y = window.scrollY; route(); window.scrollTo({ top: y }); } });
// Real tickets and group chats come from the server a moment later, then refresh while the page is open
startChatSync();
window.addEventListener("pbj-report-failed", (e) => toast(e.detail));
