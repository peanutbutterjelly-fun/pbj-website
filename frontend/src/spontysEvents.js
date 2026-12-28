// Spontys: how events get onto a profile.
//   Attended: after an event, a person taps "I went", picks a mood and leaves a note. (Events they saved as Going ask "Did you go?" once the day has passed.)
//   Hosted:   a host writes the event up: details, how it went, and photos. Everyone can open it on an event page and browse it.
// The write-ups are kept in this browser (localStorage) for now. When signed in, their photos are uploaded to photo storage at a good
// medium size; without sign-in they stay in the browser too, so they have to be made small.
import { boredSlice } from "./boredSlice.js";
import { EVENTS } from "./eventsData.js";
import { openPhotos } from "./spontysPost.js";
import { loadPastEvent } from "./pastEvent.js";
import { PAST, PEOPLE, BADGES, personBy, isPast, hostOfEvent } from "./people.js";
import { hasTicket, hasTicketFor, chatIdForEvent } from "./chats.js";
import { rsvpState, takeTicket, giveBackTicket, ticketCard } from "./chatSync.js";
import { rememberJoin } from "./joinFlow.js";
import { commentsSection } from "./comments.js";
import { rich } from "./richText.js";
import { today } from "./assistant.js";
import { enhanceDates } from "./datepick.js";
import { openCoverAdjust, spotStyle, cleanSpot } from "./coverAdjust.js";
import { currentSession, apiCall } from "./auth.js";
import { shrinkImage, uploadImage, imageMessage, removeImages } from "./images.js";
import { loadMyEvents, eventsOnline } from "./eventsStore.js";
import { PREFIX, read, write as save, evId, safeImg, safeUrl, findByKey, keyOf } from "./spontysStore.js";

const ATT = PREFIX + "attended", REC = PREFIX + "recaps";
const MOODS = [["love", "🤩", "Loved it"], ["like", "🙂", "Liked it"], ["meh", "😐", "It was okay"]];
const CATS = [["music", "Music"], ["workshop", "Workshop"], ["comedy", "Comedy"], ["food", "Food"], ["art", "Art"], ["film", "Film"], ["games", "Games"], ["outdoors", "Outdoors"], ["market", "Market"], ["other", "Other"]];
const MAX_PHOTOS = 6;
// a price typed as a bare number gets the rupee sign
const money = (p) => { const t = String(p ?? "").trim(); return /^\d[\d,]*(\.\d+)?$/.test(t) ? (/^[0.,]+$/.test(t) ? "Free" : "₹" + t) : t; };
const PHOTO_SIDE = 2560; // uploaded photos: "medium", the longer side at most this many pixels (sharp, without filling storage fast)

/** A write-up that comes from one of your real PBJ events is also saved on the server, so its photos show in the Gallery on your public profile.
 *  A write-up for an event that was never on PBJ (no `src`) stays in this browser. Only photos you uploaded to your own folder are sent. */
async function shareRecap(r, remove) {
  if (!r?.src) return true;
  try {
    const s = await currentSession(); if (!s) return false;
    const path = `/api/events/${encodeURIComponent(r.src)}/recap`;
    if (remove) { await apiCall(s, path, { method: "DELETE" }); return true; }
    const mine = `/${s.user.id}/events/`, body = [String(r.summary || "").trim(), r.best ? `Best moment: ${String(r.best).trim()}` : ""].filter(Boolean).join("\n\n").slice(0, 2000);
    await apiCall(s, path, { method: "PUT", body: { body, photos: (r.photos || []).filter((u) => typeof u === "string" && u.includes(mine)).slice(0, 10) } });
    return true;
  } catch { return false; }
}

const ADD_BTN = `<div class="hw-acts"><button type="button" class="btn small hw-imp" data-import>Import from my dashboard</button><a class="btn small hw-add" href="#/recap">+ Add an event you hosted</a></div>`;
const HOW_TITLE = { attended: "How Attended works", hosted: "How Hosted works" };
const STEPS = {
  attended: [["Find a plan", "Save an event with the heart, or tap Going."], ["Go and have fun", "Once the day has passed, we ask \"Did you go?\" right here."], ["Say how it was", "Tap I went, pick a mood and leave a note. It lands on your profile for others to see."]],
  hosted: [["Host it", "Run your event or plan. Big or small, it counts."], ["Write it up", "Tap Add an event you hosted: the details, how it went, and your photos."], ["Let people browse", "Your recap gets its own page on your profile. Anyone can open it, see the photos and who came."]],
};

/** Only for copies without sign-in: shrinks a picked photo so a few fit in the browser's storage. Resolves to a JPEG data URL, or null. */
const shrink = (file) => new Promise((done) => {
  const img = new Image(), url = URL.createObjectURL(file);
  img.onload = () => {
    const s = Math.min(1, 800 / Math.max(img.width, img.height)), c = document.createElement("canvas");
    c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); done(c.toDataURL("image/jpeg", 0.72));
  };
  img.onerror = () => { URL.revokeObjectURL(url); done(null); };
  img.src = url;
});

export function initEvents(k) {
  const { app, esc, toast, bread, ic, when, PAPER, KINDS, bdg, fBtn, places, writePlaces, profile, enhanceSelects, ch, firstPage, account } = k;
  const attended = () => read(ATT, []), recaps = () => read(REC, []);
  const cover = (e) => safeImg(e.photos?.[0]); // the first photo, if it is a safe picture link
  const emoji = (e) => KINDS[e.kind] || "✨";
  const ink = (e) => (e.paper === "jam" || e.paper === "brown" ? "var(--cream)" : "var(--brown)");

  /** Any event by its id: a recap you wrote (r…), an event from the lineup (u…), a host's published event (db-…) or one that already happened (p…). */
  function find(id) {
    if (id.startsWith("r")) { const r = recaps().find((x) => x.id === id); return r && { ...r, price: money(r.price), paper: "sun", mine: true, host: "me" }; }
    if (id.startsWith("u")) { const e = EVENTS[+id.slice(1)]; return e && { ...e, id, host: hostOfEvent(e) }; }
    if (id.startsWith("db-")) return EVENTS.find((x) => x.id === id) || null; // a host's published event from the database (src/realEvents.js)
    return PAST.find((e) => e.id === id);
  }
  const thumb = (e) => (cover(e) ? `<span class="fd-thumb ph" style="background-image:url('${esc(cover(e))}')${e.spot ? `;background-position:${cleanSpot(e.spot).x}% ${cleanSpot(e.spot).y}%` : ""}"></span>` : `<span class="fd-thumb" style="background:${PAPER[e.paper] || "var(--bread)"};color:${ink(e)}">${emoji(e)}</span>`);
  const row = (e, tag = "", sub = "", note = "", cls = "pe-tag") => `<a class="fd-ev pe-ev" href="#/e/${esc(evId(e))}">${thumb(e)}<span class="fd-ev-t"><b>${esc(e.title)}</b><em>${esc(e.category || "Event")}</em><small>${esc(e.area || "")}${e.price ? " · " + esc(e.price) : ""} · ${when(e)}${sub}</small>${note}</span>${tag ? `<span class="${cls}">${tag}</span>` : "<span></span>"}</a>`;
  const how = (kind, open, extra = "") => `<details class="hw" ${open ? "open" : ""}><summary>${HOW_TITLE[kind] || "How it works"}</summary><ol>${STEPS[kind].map(([t, d]) => `<li><b>${t}</b><span>${d}</span></li>`).join("")}</ol>${extra}</details>`;

  /* ---------- "I went": mood and a note ---------- */
  function openWent(id, after) {
    const e = find(id); if (!e) return;
    const cur = attended().find((a) => a.ref === id);
    const back = document.createElement("div"); back.className = "wd-back";
    back.innerHTML = `<form class="wd-card" role="dialog" aria-modal="true" aria-label="How was it? ${esc(e.title)}" tabindex="-1"><h2 class="cut">How was it?</h2>
      <div class="wd-moods">${MOODS.map(([m, em, l]) => `<label class="wd-mood ${cur?.mood === m ? "on" : ""}" title="${l}"><input type="radio" name="mood" value="${m}" ${(cur?.mood || "love") === m ? "checked" : ""} /><span>${em}</span><small>${l}</small></label>`).join("")}</div>
      <button type="button" class="wd-add" data-note ${cur ? "hidden" : ""}>Add a note</button>
      <label class="wd-note" ${cur ? "" : "hidden"}>A note for others<textarea name="note" maxlength="200" placeholder="What made it good?">${esc(cur?.note || "")}</textarea></label>
      <div class="wd-btns">${cur ? '<button type="button" class="btn small ghost" data-remove>Remove</button>' : ""}<button type="submit" class="btn small" ${cur ? "" : "hidden"}>Save</button></div></form>`;
    document.body.append(back);
    const letters = k.cut(back); // the title is cut like the site's headlines
    const close = () => { document.removeEventListener("keydown", onKey); back.classList.remove("show"); setTimeout(() => { letters.forEach((l) => l.dispose()); back.remove(); }, 200); };
    const onKey = (ev) => { if (ev.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    back.addEventListener("click", (ev) => { if (ev.target === back || ev.target.closest("[data-cancel]")) close(); });
    back.querySelectorAll(".wd-mood input").forEach((r) => r.addEventListener("change", () => back.querySelectorAll(".wd-mood").forEach((l) => l.classList.toggle("on", l.contains(r) && r.checked))));
    // One tap on a face saves. Once the note box is open, a tap only picks the face and "Save" keeps both.
    const noteBox = back.querySelector(".wd-note");
    back.querySelectorAll(".wd-mood").forEach((l) => l.addEventListener("click", (ev) => { if (ev.detail && ev.target.tagName !== "INPUT" && noteBox.hidden) setTimeout(() => back.querySelector("form").requestSubmit(), 0); }));
    back.querySelector("[data-note]").addEventListener("click", (ev) => {
      ev.currentTarget.hidden = true; noteBox.hidden = false; back.querySelector("[type=submit]").hidden = false;
      back.querySelector(".wd-mood input:checked").closest(".wd-mood").classList.add("on"); back.querySelector("textarea").focus();
    });
    back.querySelector("[data-remove]")?.addEventListener("click", () => { if (!save(ATT, attended().filter((a) => a.ref !== id))) return toast("Couldn't save. Try again."); toast("Removed from attended"); close(); after?.(); });
    back.querySelector("form").addEventListener("submit", (ev) => {
      ev.preventDefault(); const f = new FormData(ev.target);
      if (!save(ATT, [{ ref: id, mood: f.get("mood"), note: String(f.get("note") || "").trim(), at: Date.now() }, ...attended().filter((a) => a.ref !== id)])) return toast("Couldn't save. Try again.");
      toast(cur ? "Saved" : "Added to attended"); close(); after?.();
    });
    requestAnimationFrame(() => { back.classList.add("show"); back.querySelector("form").focus({ preventScroll: true }); });
  }

  /* What a host wrote about a finished PBJ event, read once from the server (null while loading, or when there is none) */
  const hostRecaps = new Map();
  function hostRecap(e, id) {
    if (hostRecaps.has(e.eventId)) return hostRecaps.get(e.eventId);
    const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
    if (!base) return null;
    hostRecaps.set(e.eventId, null);
    fetch(`${base}/api/events/${encodeURIComponent(e.eventId)}/recap`).then((r) => (r.ok ? r.json() : null)).then((r) => {
      if (!r) return;
      hostRecaps.set(e.eventId, { summary: r.body || "", photos: (r.photos || []).filter((u) => safeImg(u)) });
      if (location.hash.split("?")[0] === "#/e/" + id) renderEvent(id);
    }).catch(() => hostRecaps.delete(e.eventId));
    return null;
  }

  /* ---------- Event page: details, the host's recap, who went ---------- */
  function renderEvent(id) {
    const e = find(id);
    if (!e && id.startsWith("db-")) loadPastEvent(id).then((ok) => { if (ok && location.hash.split("?")[0] === "#/e/" + id) renderEvent(id); });
    if (!e) { document.title = "Not found — PeanutButterJelly.fun"; app.innerHTML = `<a class="back" href="#/">← Back</a><section class="sp-card msg-empty"><h2>We couldn't find that event</h2><p class="sp-sub">It may have been removed.</p><a class="btn" href="#/">Back to the thread</a></section>`; return; }
    document.title = `${e.title} — PeanutButterJelly.fun`;
    const past = isPast(e) || e.mine, mine = attended().find((a) => a.ref === id), host = e.mine ? null : personBy(e.host);
    const me = profile(), who = PEOPLE.filter((p) => p.attended.includes(id) || p.attended.includes(e.title));
    const recap = e.mine ? e : e.recap ? { summary: e.recap, best: e.best, photos: [] } : e.real && past ? hostRecap(e, id) : null;
    const went = (e.going || e.came || who.length) + (mine ? 1 : 0);
    const inApp = !firstPage(); // only step back when the last page was inside the app, never off the site
    const back = e.mine ? "← Back to profile" : inApp ? "← Back" : "← Back to the thread";
    app.innerHTML = `<a class="back" href="${e.mine ? "#/profile" : "#/"}" data-back>${back}</a>
      <section class="ep-hero" style="${cover(e) ? (e.spot ? "" : `background-image:url('${esc(cover(e))}')`) : `background:${PAPER[e.paper] || "var(--bread)"};color:${ink(e)}`}">${cover(e) && e.spot ? `<img class="ep-cover" src="${esc(cover(e))}" alt="" style="${spotStyle(e.spot)}" />` : ""}<span class="ep-emoji">${cover(e) ? "" : emoji(e)}</span>${e.type === "guestlist" ? `<span class="ep-st ep-sp">Sponty plan</span>` : ""}${past ? `<span class="ep-st${e.type === "guestlist" ? " ep-st-r" : ""}">Past event</span>` : ""}</section>
      <div class="ep-side"><header class="ep-head"><h1 class="cut">${esc(e.title)}</h1><p class="ep-meta">${when(e)}${e.time ? " · " + esc(e.time) + (e.endTime ? " – " + esc(e.endTime) : "") : ""} · ${esc(e.area || "Mumbai")} · ${esc(e.price || "Free")}</p>
        <div class="ep-tiles"><div><span>When</span><b>${when(e)}</b></div>${e.time ? `<div><span>Time</span><b>${esc(e.time)}${e.endTime ? " – " + esc(e.endTime) : ""}</b></div>` : ""}<div><span>Where</span><b>${esc(e.area || "Mumbai")}</b></div><div><span>Price</span><b>${esc(e.price || "Free")}</b></div></div>
        <div class="ep-host">${e.mine || (host && me.handle && host.handle.toLowerCase() === ("@" + me.handle).toLowerCase().replace("@@", "@")) ? `<a class="ep-hav" href="#/profile">${bread(me)}</a><span><b>${esc(me.name || "You")}</b><small>Hosted by you</small></span>` : host ? `<a class="ep-hav" href="#/u/${esc(host.handle.slice(1))}">${bread({ name: host.name, photo: host.photo })}</a><span><span class="ep-nm"><a class="th-name" href="#/u/${esc(host.handle.slice(1))}">${esc(host.name)}</a>${fBtn(host.handle)}</span><span class="ep-idrow"><small>${esc(host.handle)}</small>${bdg(host.badge)}</span></span>` : e.hostName ? `<div class="ep-hav">${bread({ name: e.hostName })}</div><span><b>${esc(e.hostName)}</b><small>Host</small></span>` : ""}</div></header>
      <div class="ep-acts${past ? "" : " ep-go"}">${past ? "" : `${e.real ? `<span class="ep-rsvp" id="ep-rsvp" data-eid="${esc(e.eventId)}"><a class="btn" href="${esc(e.link)}">See the event and tickets</a></span>` : EVENTS.some((x) => x.title === e.title) ? (hasTicket(e.title) ? `<a class="btn" href="#/chat/${esc(chatIdForEvent(e.title))}">✓ You have a ticket · open chat</a>` : `<button type="button" class="btn" data-ticket="${esc(e.title)}">${/free/i.test(e.price || "") ? "Reserve a spot" : "Get ticket"}</button>`) : ""}<button type="button" class="fd-rx big" data-rx-open="${esc(keyOf(e))}" aria-haspopup="menu" aria-label="Love, like or be curious about this">${ic("heart", "1.5em")}</button>`}${e.mine ? `<a class="btn create-btn" href="#/recap/${esc(e.id)}"><svg viewBox="0 0 24 24" width="1.5em" height="1.5em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7"/><path d="M18.4 2.6a2 2 0 0 1 3 3L12 15l-4 1 1-4z"/></svg>Edit your event</a><button type="button" class="btn create-btn ep-del" data-del aria-label="Delete recap" title="Delete recap"><svg viewBox="0 0 24 24" width="1.5em" height="1.5em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg></button>` : ""}</div></div>
      ${past && !e.mine && !mine ? `<section class="sp-card ep-ask"><b>Were you there?</b><button type="button" class="btn create-btn" data-went="${esc(id)}">I went</button></section>` : ""}
      ${mine ? `<section class="sp-card ep-mine"><b>${MOODS.find((m) => m[0] === mine.mood)?.[1] || ""} ${MOODS.find((m) => m[0] === mine.mood)?.[2] || ""}</b>${mine.note ? `<p>${esc(mine.note)}</p>` : ""}<button type="button" class="fd-link" data-went="${esc(id)}">${mine.note ? "Edit" : "Add a note"}</button></section>` : ""}
      ${e.blurb || e.details ? `<h2 class="ep-h" data-ic="info">About</h2>${e.html && e.details ? `<div class="ep-text ep-about">${rich(e.html)}</div>` : `<p class="ep-text ep-full">${esc(e.details || e.blurb)}</p>`}` : ""}
      ${e.place ? `<h2 class="ep-h" data-ic="pin">Where</h2><div class="ep-place"><span><b>${esc(e.place.name)}</b>${e.place.address ? `<small>${esc(e.place.address)}</small>` : ""}</span><a class="btn small ghost" href="${esc(e.place.directions)}" target="_blank" rel="noopener noreferrer">Get directions</a></div>` : ""}
      ${past ? `<h2 class="ep-h" data-ic="star">How it went</h2>${recap ? `<p class="ep-text${e.real && !e.mine ? " ep-full" : ""}">${esc(recap.summary)}</p>${recap.best ? `<p class="ep-best">⭐ Best moment: ${esc(recap.best)}</p>` : ""}${recap.link ? `<div class="ep-link"><a href="${esc(recap.link)}" target="_blank" rel="noopener noreferrer">See the original event ↗</a></div>` : ""}${recap.photos?.length ? `<div class="ep-gal${recap.photos.length > 3 ? " has-more" : ""}">${recap.photos.slice(0, 3).map((p, i) => `<button type="button" data-ph="${i}" aria-label="Open photo"><img src="${esc(safeImg(p))}" alt="" loading="lazy" /></button>`).join("")}${recap.photos.length > 3 ? `<button type="button" class="ep-more" data-ph="3" aria-label="See all ${recap.photos.length} photos"><span>+${recap.photos.length - 3}</span></button>` : ""}</div>` : e.mine ? "" : `<p class="sp-sub">No photos from the host yet.</p>`}` : `<p class="sp-sub">The host hasn't written this one up yet.</p>`}` : ""}
      ${e.mine && !went ? "" : `<h2 class="ep-h" data-ic="people">${past ? "Turnout" : "Who's interested"}</h2>
      <p class="ep-text" id="ep-turnout">${e.real && !past ? "…" : went ? (past ? `${went} ${went === 1 ? "person" : "people"} came` : `${went} interested`) : (past ? "No one has said they went yet." : "Nobody yet. Be the first!")}</p>`}
      ${who.length ? `<div class="ep-who">${who.map((p) => `<a href="#/u/${esc(p.handle.slice(1))}" title="${esc(p.name)}">${bread({ name: p.name, photo: p.photo })}</a>`).join("")}</div>` : ""}
      ${e.real ? `<section class="cm" id="cm-slot"></section>` : ""}`;
    app.querySelectorAll("[data-went]").forEach((b) => b.addEventListener("click", () => openWent(id, () => renderEvent(id))));
    if (e.real) { // comments on a host's real event; ?c=<comment id> (a bell note) scrolls to that comment once loaded, ?c=1 just to the comments
      const c = Number((location.hash.match(/[?&]c=(\d+)/) || [])[1]) || 0;
      commentsSection(app.querySelector("#cm-slot"), e.eventId, account, { focus: c > 1 ? c : 0 });
      if (c) setTimeout(() => app.querySelector("#cm-slot")?.scrollIntoView({ block: "start" }), 50);
    }
    // A real, finished event: the turnout is the number the host ticked in at the door, not a guess
    // (the line is found before asking, so if the person moves to another event meanwhile, this count lands nowhere)
    const turnout = app.querySelector("#ep-turnout");
    if (past && e.real && e.eventId && turnout) rsvpState(e.eventId).then((st) => {
      const t = turnout; if (!t.isConnected || !st) return;
      const said = st.said_went ? `${st.said_went} ${st.said_went === 1 ? "member says" : "members say"} they went` : "";
      if (st.checked_in) t.innerHTML = `${st.checked_in} ${st.checked_in === 1 ? "person" : "people"} came<small class="ep-note">Counted at the door${said ? ` · ${said}` : ""}</small>`;
      else if (said) t.innerHTML = `${said}<small class="ep-note">Not counted at the door</small>`;
    });
    // A real event: the ticket is taken from the server (free RSVP), and the event's chat opens in Messages
    const slot = app.querySelector("#ep-rsvp");
    if (slot && !past) {
      const link = `<a class="fd-rx big ep-page" href="${esc(e.link)}" aria-label="Full event page" title="Full event page"><svg viewBox="0 0 24 24" width="1.5em" height="1.5em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6M11 13 20 4M15 4h5v5"/></svg></a>`;
      const paintRsvp = (st) => {
        if (!st && turnout?.textContent === "…") turnout.textContent = "Couldn't count who's going just now.";
        if (!slot.isConnected || !st) return;
        if (turnout?.isConnected) turnout.textContent = st.going ? `${st.going} ${st.going === 1 ? "person" : "people"} going` : "Nobody yet. Be the first!";
        if (st.me?.is_host) return;
        const acts = slot.closest(".ep-acts");
        if (acts.nextElementSibling?.matches(".tk-card")) acts.nextElementSibling.remove();
        if (st.me?.ticket === "going") acts.insertAdjacentHTML("afterend", ticketCard(st.me.code));
        const t = st.me?.ticket;
        // Once you've tapped in: a status pill, the heart, a round ✕ to step back, and one line saying what happens next
        const svg = (d) => `<svg viewBox="0 0 24 24" width="1.3em" height="1.3em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
        const clock = svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'), tick = svg('<path d="m5 13 4 4L19 7"/>');
        const drop = (label) => `<button type="button" class="fd-rx big ep-drop" data-giveback="${label}" aria-label="${label}" title="${label}">${svg('<path d="M6 6l12 12M18 6 6 18"/>')}</button>`;
        const note = (text) => `<span class="ep-left">${text}</span>`;
        if (t === "going") slot.innerHTML = `<a class="ep-status" href="#/chat/s:${esc(st.me.chat_id || "")}">${tick}You're going</a>${link}${drop("Give back your spot")}${note("Tap the yellow button for the group chat")}`;
        else if (t === "requested") slot.innerHTML = `<span class="ep-status">${clock}Request sent</span>${link}${drop("Withdraw request")}${note("Waiting for the host to say yes")}`;
        else if (t === "approved") slot.innerHTML = `<a class="btn" href="${esc(e.link)}">Pay to confirm</a>${drop("Give up your spot")}${note("You're accepted. Pay before your deadline")}`;
        else if (t === "waitlist") slot.innerHTML = `<span class="ep-status">${clock}On the list · #${st.me.waitlist_position || "?"}</span>${link}${drop("Leave the list")}${note("We'll tell you if a spot opens")}`;
        else if (st.open && !st.waitlist && st.spots_left === 0) slot.innerHTML = `<button type="button" class="btn" disabled>Spots sold out</button>${link}`; // a full Sponty plan still has its waiting list
        else if (st.open) slot.innerHTML = `<button type="button" class="btn" data-take>${st.waitlist && st.spots_left === 0 ? "Join the waiting list" : st.approval ? "Request to join" : st.waitlist ? "I'm in" : "Reserve a spot"}</button>${st.spots_left != null && !(st.waitlist && st.spots_left === 0) ? `<span class="ep-left">${st.spots_left} spot${st.spots_left === 1 ? "" : "s"} left</span>` : ""}${link}`;
        else return;
        slot.querySelector("[data-take]")?.addEventListener("click", async (b) => {
          // joining needs an account with a name: remember this plan, walk them through sign-in and the
          // basic-info step, and the join finishes by itself when they're done (resumeJoin in spontys.js)
          if (account.configured() && !account.isSignedIn()) { rememberJoin({ ev: e.eventId, hash: "#/e/" + evId(e) }); account.openSheet("Sign in to grab your spot. We'll bring you right back."); return; }
          if (account.isSignedIn() && !profile().name) { rememberJoin({ ev: e.eventId, hash: "#/e/" + evId(e) }); toast("First, tell people who you are"); location.hash = "#/edit"; return; }
          b.currentTarget.disabled = true;
          const r = await takeTicket(e.eventId);
          toast(r.ok ? (r.status === "requested" ? "Request sent!" : r.status === "waitlist" ? "You're on the list" : "You're in!") : r.message);
          paintRsvp(await rsvpState(e.eventId));
        });
        slot.querySelector("[data-giveback]")?.addEventListener("click", async (b) => {
          const x = b.currentTarget; // an ✕ is easy to hit by accident, so it takes two taps
          if (!x.dataset.sure) { x.dataset.sure = "1"; toast(`Tap ✕ again to ${x.dataset.giveback.toLowerCase()}`); setTimeout(() => delete x.dataset.sure, 4000); return; }
          x.disabled = true;
          toast((await giveBackTicket(e.eventId)) ? "Done. Your spot is free again" : "We couldn't do that just now. Try again in a bit");
          paintRsvp(await rsvpState(e.eventId));
        });
      };
      rsvpState(e.eventId).then(paintRsvp);
    }
    app.querySelector("[data-ticket]")?.addEventListener("click", (ev2) => ch.openTicket(ev2.currentTarget.dataset.ticket, () => renderEvent(id)));
    app.querySelector("[data-back]")?.addEventListener("click", (ev) => { if (inApp && !e.mine) { ev.preventDefault(); history.back(); } });
    app.querySelectorAll("[data-ph]").forEach((b) => b.addEventListener("click", () => openPhotos(recap.photos.map(safeImg), +b.dataset.ph, `${e.title} photos`)));
    const del = app.querySelector("[data-del]");
    del?.addEventListener("click", async () => {
      if (del.dataset.sure) {
        const rec = recaps().find((r) => r.id === id), gone = rec?.uploaded;
        del.disabled = true; // the server copy goes first: if that fails, the local one stays, so nothing lingers on the profile while the page says deleted
        if (!(await shareRecap(rec, true))) { del.disabled = false; return toast("We couldn't delete it from your profile just now. Try again in a bit."); }
        if (!save(REC, recaps().filter((r) => r.id !== id))) { del.disabled = false; return toast("Couldn't delete it. Try again."); }
        if (gone) currentSession().then((s) => removeImages(s, gone));
        toast("Recap deleted"); location.hash = "#/profile";
      }
      else { del.dataset.sure = "1"; del.title = "Tap again to delete"; del.setAttribute("aria-label", "Tap again to delete"); toast("Tap the bin again to delete"); setTimeout(() => { delete del.dataset.sure; del.title = "Delete recap"; del.setAttribute("aria-label", "Delete recap"); }, 4000); }
    });
  }

  /* ---------- Hosted: import a past event from the host dashboard ---------- */
  // A host's dashboard events live in the database. We copy the public details of a past one (never bank, PAN, coupons or contacts)
  // into the "Add your event" form, so they only add what the dashboard can't know: how it went, who came, photos.
  let pendingRecap = null;
  const plain = (html) => (new DOMParser().parseFromString(String(html || ""), "text/html").body.textContent || "").replace(/\s+/g, " ").trim();
  const prefillOf = (e) => {
    const paid = (e.tickets || []).filter((t) => t.paid && +t.price > 0).map((t) => +t.price);
    const cat = String(e.category || "").toLowerCase();
    return { srcId: e.id, title: e.title || "", date: e.dateFrom || "", area: e.venue || e.city || "", price: paid.length ? "₹" + Math.round(Math.min(...paid)) : "Free",
      kind: (CATS.find(([v]) => cat.includes(v)) || ["other"])[0], other: CATS.some(([v]) => cat.includes(v)) ? "" : String(e.category || "").slice(0, 30), details: plain(e.description).slice(0, 400), photos: (e.images || []).filter((u) => u && safeImg(u)).slice(0, MAX_PHOTOS) };
  };
  const endOf = (e) => e.dateTo || e.dateFrom || "";
  function openImport() {
    const back = document.createElement("div"); back.className = "im-back";
    back.innerHTML = `<div class="im-card" role="dialog" aria-modal="true" aria-labelledby="im-t"><button type="button" class="im-x" aria-label="Close">×</button>
      <h2 id="im-t" class="im-t cut">Import past event</h2><p class="im-sub">Pick a past event to fill in details automatically.</p>
      <div class="im-list" aria-live="polite"><p class="im-note">Loading your events…</p></div></div>`;
    const list = back.querySelector(".im-list");
    let letters = [];
    const close = () => { document.removeEventListener("keydown", onKey); back.classList.remove("show"); setTimeout(() => { letters.forEach((l) => l.dispose()); back.remove(); }, 200); };
    const onKey = (ev) => { if (ev.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    back.addEventListener("click", (ev) => { if (ev.target === back || ev.target.closest(".im-x")) close(); });
    document.body.append(back); // the title is cut like the site's headlines
    letters = k.cut(back); setTimeout(() => back.classList.add("show"), 20);
    const say = (html) => { list.innerHTML = html; };
    const session = account?.session?.();
    if (!eventsOnline()) return say(`<p class="im-note">Importing isn't available yet.</p>`);
    if (!session) { say(`<p class="im-note">Sign in to see your events.</p><button type="button" class="btn small" data-signin-im>Sign in</button>`); list.querySelector("[data-signin-im]").addEventListener("click", () => { close(); account.openSheet(); }); return; }
    loadMyEvents(session).then((all) => {
      const done = new Set(recaps().map((r) => r.src).filter(Boolean)), t = today();
      const past = all.filter((e) => e.title && endOf(e) && endOf(e) < t && e.status !== "draft" && e.status !== "cancelled").sort((a, b) => endOf(b).localeCompare(endOf(a)));
      if (!past.length) return say(`<p class="im-note">No past events yet.</p>`);
      say(past.map((e) => `<div class="im-row"><span class="im-rt"><b>${esc(e.title)}</b><small>${esc(endOf(e))}${e.city ? " · " + esc(e.city) : ""}</small></span>${done.has(e.id) ? `<span class="im-done">Added ✓</span>` : `<button type="button" class="btn small" data-use="${esc(e.id)}">Use</button>`}</div>`).join(""));
      list.addEventListener("click", (ev) => {
        const b = ev.target.closest("[data-use]"); if (!b) return;
        const e = past.find((x) => x.id === b.dataset.use); if (!e) return;
        pendingRecap = prefillOf(e); close(); location.hash = "#/recap";
      });
    }).catch(() => say(`<p class="im-note">Couldn't load your events. Try again.</p>`));
  }

  /* ---------- Hosted: write up an event ---------- */
  /** The write-up form. With `editId` it opens a published write-up to change it. */
  function renderRecapForm(editId) {
    const old = editId ? recaps().find((x) => x.id === editId) : null;
    if (editId && !old) return void location.replace("#/profile"); // deleted, or written on another device
    document.title = `${old ? "Edit your event" : "Add an event you hosted"} — PeanutButterJelly.fun`;
    const imported = old ? null : pendingRecap; pendingRecap = null;
    const pre = old ? { ...old, price: money(old.price), came: old.came || "", other: old.kind === "other" && old.category !== "Other" ? old.category : "" } : imported;
    const send = old ? "Save changes" : "Publish to my profile";
    let photos = pre ? [...(pre.photos || [])] : [];
    app.innerHTML = `<a class="back" href="${old ? `#/e/${esc(old.id)}` : "#/profile"}">← Back${old ? "" : " to profile"}</a><div class="sp-bar"><h1 class="cut">${old ? "Edit your event" : "Add your event"}</h1></div>
      <p class="sp-sub rf-intro">${old ? "Change anything, then save." : pre ? "We filled in what we could from your dashboard. Check it, then add how it went." : "Tell people what you hosted and how it went. It gets its own page on your profile."}</p>
      <form class="sp-card sp-form" id="rf" novalidate>
        <label>Link<input name="link" type="url" inputmode="url" placeholder="Paste your event link (optional)" autocomplete="off" /></label>
        <p class="rf-linknote" id="rf-linknote" hidden></p>
        <label>Name<input name="title" placeholder="Event name" autocomplete="off" /></label>
        <label>Date<input name="date" type="date" max="${today()}" /></label>
        <label>Where<input name="area" placeholder="Bandra West" autocomplete="off" /></label>
        <label>Price<input name="price" placeholder="Free or ₹500" autocomplete="off" /></label>
        <label>Kind<select class="sp-in" name="category" aria-label="Kind of event">${CATS.map(([v, l]) => `<option value="${v}">${v === "other" ? "More niche?" : l}</option>`).join("")}</select></label>
        <label id="rf-other" hidden>Defined niche<input name="other" maxlength="30" placeholder="Poetry night" autocomplete="off" /></label>
        <label>How many came<input name="came" type="number" min="0" placeholder="Rough number" /></label>
        <label>About the event<textarea name="details" maxlength="400" placeholder="A few lines"></textarea></label>
        <label>How it went<textarea name="summary" maxlength="800" placeholder="The vibe"></textarea></label>
        <label>Best moment<input name="best" maxlength="120" placeholder="One line" autocomplete="off" /></label>
        <div class="rf-photos"><b>Photos</b><p class="sp-sub">Up to ${MAX_PHOTOS}.</p><div class="rf-grid" id="rf-grid"></div>
          <label class="btn small ghost rf-add">+ Add photos<input type="file" accept="image/*" multiple id="rf-file" hidden /></label></div>
        <p class="rf-err" id="rf-err" role="alert" hidden></p>
        <div class="sp-save"><button class="btn" type="submit">${send}</button></div></form>`;
    if (pre) { const fm = app.querySelector("#rf"); ["link", "title", "date", "area", "price", "details", "other", "came", "summary", "best"].forEach((n) => { if (pre[n]) fm.elements[n].value = pre[n]; }); fm.elements.category.value = pre.kind; }
    enhanceSelects(app); enhanceDates(app, enhanceSelects);
    // picking "Other" asks what it was
    const form = app.querySelector("#rf"), otherRow = app.querySelector("#rf-other");
    const showOther = () => { otherRow.hidden = form.elements.category.value !== "other"; };
    form.elements.category.addEventListener("change", showOther); showOther();
    // A pasted link: one of your own PBJ events fills the form in; any other https link is kept as a button on the page
    const note = app.querySelector("#rf-linknote"); let srcFromLink = pre?.srcId || old?.src || "";
    const say = (m) => { note.textContent = m; note.hidden = !m; };
    // The date comes from the PBJ event, so it stays fixed. Everything else can still be changed.
    const lockDate = () => { const b = form.querySelector(".dp-btn"); if (b) { b.disabled = true; b.title = "Taken from your PBJ event"; } };
    if (srcFromLink) lockDate();
    form.elements.link.addEventListener("change", async () => {
      const raw = form.elements.link.value.trim(); say("");
      if (!raw) return;
      if (safeUrl(raw) === "#") return say("That link doesn't look right. Start it with https://");
      let u; try { u = new URL(raw); } catch { return say("That link doesn't look right. Start it with https://"); }
      if (!/(^|\.)peanutbutterjelly\.fun$/i.test(u.hostname) && u.origin !== location.origin) return say("We can't read other websites, so fill in the details yourself. Your link will show as a button on your page.");
      const m = u.pathname.match(/^\/e\/([^/]+)\/?$/);
      if (!m) return say("That's a PBJ link, but not an event page.");
      const session = await currentSession().catch(() => null);
      if (!session) return say("Sign in to fill this in from your PBJ event.");
      say("Looking up your event…");
      try {
        const slug = decodeURIComponent(m[1]), mineEv = (await loadMyEvents(session)).find((e) => slug === e.id || slug.endsWith("-" + e.id));
        if (!mineEv) return say("That event isn't yours, so we can't fill it in. You can still keep the link.");
        const fill = prefillOf(mineEv); srcFromLink = mineEv.id;
        ["title", "date", "area", "price", "details", "other"].forEach((n) => { if (fill[n] && !form.elements[n].value) form.elements[n].value = fill[n]; });
        form.elements.category.value = fill.kind; showOther();
        if (!photos.length) { photos = [...fill.photos].slice(0, MAX_PHOTOS); paint(); }
        form.elements.date.dispatchEvent(new Event("change", { bubbles: true }));
        lockDate();
        say("Filled in from your PBJ event. You can change anything except the date. Then add how it went.");
      } catch { say("Couldn't look that up. You can still keep the link."); }
    });
    const grid = app.querySelector("#rf-grid"), err = app.querySelector("#rf-err");
    const spots = new Map(); // the chosen part of a photo, for when it is the cover
    if (old?.spot && photos.length) spots.set(photos[0], old.spot);
    const srcOf = (p) => (typeof p === "string" ? safeImg(p) : p.preview);
    // previews of new photos hold memory until released: free one when its photo is removed, and all of them when the form is left
    const freePreview = (p) => { if (typeof p !== "string") URL.revokeObjectURL(p.preview); };
    window.addEventListener("hashchange", () => photos.forEach(freePreview), { once: true });
    const paint = () => {
      grid.innerHTML = photos.map((p, i) => `<figure class="rf-ph"><img src="${esc(srcOf(p))}" alt="Photo ${i + 1}"${i === 0 && spots.has(p) ? ` style="${spotStyle(spots.get(p))}"` : ""} /><button type="button" class="rm" data-rm="${i}" aria-label="Remove photo ${i + 1}">×</button>${i === 0 ? `<figcaption>Cover</figcaption><button type="button" class="act" data-adj>Adjust</button>` : `<button type="button" class="act" data-cover="${i}">Make cover</button>`}</figure>`).join("");
      app.querySelector(".rf-add").hidden = photos.length >= MAX_PHOTOS;
    };
    grid.addEventListener("click", (ev) => {
      const rm = ev.target.closest("[data-rm]"), mk = ev.target.closest("[data-cover]");
      if (rm) { photos.splice(+rm.dataset.rm, 1).forEach(freePreview); paint(); }
      else if (mk) { photos.unshift(...photos.splice(+mk.dataset.cover, 1)); paint(); grid.querySelector("[data-adj]")?.focus(); }
      else if (ev.target.closest("[data-adj]")) { const p = photos[0]; openCoverAdjust(srcOf(p), spots.get(p), (spot) => { spots.set(p, spot); paint(); grid.querySelector("[data-adj]")?.focus(); }); }
    });
    app.querySelector("#rf-file").addEventListener("change", async (ev) => {
      const files = [...ev.target.files].slice(0, MAX_PHOTOS - photos.length); ev.target.value = "";
      const signedIn = await currentSession().catch(() => null);
      for (const f of files) {
        if (!signedIn) { const d = await shrink(f); if (d) photos.push(d); else toast("Couldn't open that photo"); continue; }
        try { const blob = await shrinkImage(f, PHOTO_SIDE, PHOTO_SIDE); photos.push({ blob, preview: URL.createObjectURL(blob) }); } // uploaded on Publish
        catch (e) { toast(imageMessage(e)); }
      }
      paint();
    });
    paint();
    app.querySelector("#rf").addEventListener("submit", async (ev) => {
      ev.preventDefault(); const go = form.querySelector("[type=submit]"); if (go.disabled) return; const f = Object.fromEntries(new FormData(ev.target)), bad = (m) => { err.textContent = m; err.hidden = false; };
      if (!String(f.title).trim()) return bad("Give your event a name");
      if (!f.date) return bad("Pick the date it happened");
      if (!String(f.summary).trim()) return bad("Say a little about how it went");
      // new photos are uploaded now, so a write-up that is never published leaves nothing behind
      const links = [], uploaded = []; let session = null;
      go.disabled = true; err.hidden = true;
      try {
        for (const p of photos) {
          if (typeof p === "string") { links.push(p); continue; }
          go.textContent = "Uploading photos…"; session ||= await currentSession();
          const url = await uploadImage(session, p.blob); links.push(url); uploaded.push(url);
        }
      } catch (e) { removeImages(session, uploaded); go.disabled = false; go.textContent = send; return bad(imageMessage(e)); }
      if (!form.isConnected) return void removeImages(session, uploaded); // they left the page while it was uploading
      const kept = (old?.uploaded || []).filter((u) => links.includes(u)), mine = [...kept, ...uploaded]; // photos this write-up put in storage
      const r = { id: old?.id || "r" + Date.now().toString(36), ...(srcFromLink ? { src: srcFromLink } : {}), ...(safeUrl(String(f.link || "").trim()) !== "#" && String(f.link || "").trim() ? { link: safeUrl(String(f.link).trim()) } : {}), title: String(f.title).trim(), date: f.date, area: String(f.area).trim() || "Mumbai", price: money(f.price) || "Free", category: (f.category === "other" && String(f.other).trim()) || CATS.find((c) => c[0] === f.category)?.[1] || "Event", kind: f.category, came: +f.came || 0, details: String(f.details).trim(), summary: String(f.summary).trim(), best: String(f.best).trim(), photos: links, ...(spots.has(photos[0]) ? { spot: spots.get(photos[0]) } : {}), ...(mine.length ? { uploaded: mine } : {}), created: old?.created || Date.now() };
      if (!save(REC, old ? recaps().map((x) => (x.id === r.id ? r : x)) : [r, ...recaps()])) { removeImages(session, uploaded); go.disabled = false; go.textContent = send; return bad("That's too many photos for this browser to keep. Remove a few and try again"); }
      const dropped = (old?.uploaded || []).filter((u) => !links.includes(u));
      if (dropped.length) currentSession().then((s) => removeImages(s, dropped)); // photos taken out in this edit
      const shared = await shareRecap(r);
      if (old) { toast(shared ? "Changes saved" : "Saved here. We couldn't update your public page yet"); location.replace("#/e/" + r.id); } // so "back" doesn't return to the form
      else { toast(shared ? "Published to your profile" : "Published here. We couldn't update your public page yet"); location.hash = "#/e/" + r.id; }
    });
  }

  /* ---------- "Did you go?" ask: events saved as Going whose day has passed ---------- */
  const askList = () => {
    const have = new Set(attended().map((a) => a.ref));
    const saved = places().filter((x) => x.list === "going" && x.src).map((x) => findByKey(x.src)), ticketed = EVENTS.filter((e) => e.real && hasTicketFor(e)); // saved as Going, or joined / bought a ticket
    return [...new Set([...saved, ...ticketed])].filter((e) => e && isPast(e) && !have.has(evId(e)) && !(e.mine || e.host === "me"))
      .sort((a, b) => String(b.endDate || b.date).localeCompare(String(a.endDate || a.date))); // most recent first
  };
  /** A card for the top of For You asking about the most recent finished event. Empty when there is nothing to ask. */
  function askCard() {
    const ask = askList(); if (!ask.length) return "";
    const e = ask[0], more = ask.length - 1;
    return `<div class="sp-card hw-ask fd-didgo"><b>Did you go to ${esc(e.title)}?</b><span>${when(e)} · ${esc(e.area)}</span><div class="wd-btns"><button type="button" class="btn small ghost" data-nogo="${esc(keyOf(e))}">No</button><button type="button" class="btn small" data-went="${esc(evId(e))}">Yes, I went</button></div>${more ? `<a class="sp-sub" href="#/profile/attended">+${more} more in your Attended tab</a>` : ""}</div>`;
  }

  /* ---------- The Attended and Hosted tabs on your own profile ---------- */
  function ownTab(kind) {
    if (kind === "attended") {
      const done = attended();
      const ask = askList();
      const rows = done.map((a) => ({ a, e: find(a.ref) })).filter((x) => x.e);
      return `<div class="pe-list">${how("attended", !rows.length)}
        ${ask.map((e) => `<div class="sp-card hw-ask"><b>Did you go to ${esc(e.title)}?</b><span>${when(e)} · ${esc(e.area)}</span><div class="wd-btns"><button type="button" class="btn small ghost" data-nogo="${esc(keyOf(e))}">No</button><button type="button" class="btn small" data-went="${esc(evId(e))}">Yes, I went</button></div></div>`).join("")}
        ${rows.length ? `<div class="fd-results">${rows.map(({ a, e }) => row(e, MOODS.find((m) => m[0] === a.mood)?.slice(1).join(" ") || "", "", a.note ? `<q class="pe-note">${esc(a.note.slice(0, 40))}${a.note.length > 40 ? "…" : ""}</q>` : "", "pe-mood")).join("")}</div>` : ask.length ? "" : `<div class="empty"><h2>Nothing attended yet</h2><p>Open any past event and tap I went.</p></div>`}</div>`;
    }
    const live = hosting(), rows = writeUps(live), any = live.length + rows.length;
    return `<div class="pe-list">${how("hosted", !any, any ? "" : ADD_BTN)}${any ? ADD_BTN : ""}
      ${any ? `<div class="fd-results">${live.map((e) => row(e, "Yours", isPast(e) ? "" : " · coming up")).join("")}${rows.map((r) => row({ ...r, price: money(r.price), paper: "sun" }, "Yours", r.came ? ` · ${r.came} came` : "")).join("")}</div>` : `<div class="empty"><h2>Nothing hosted yet</h2><p>Your events, Spontys and write-ups will show up here.</p></div>`}</div>`;
  }
  function bindOwn(root, again) {
    root.querySelectorAll("[data-import]").forEach((b) => b.addEventListener("click", openImport));
    root.querySelectorAll("[data-went]").forEach((b) => b.addEventListener("click", () => openWent(b.dataset.went, again)));
    root.querySelectorAll("[data-nogo]").forEach((b) => b.addEventListener("click", () => { if (writePlaces(places().filter((x) => !(x.list === "going" && x.src === b.dataset.nogo)))) { toast("Okay, removed from Going"); again(); } }));
  }
  /** The events and Spontys listed on PBJ under your name, newest first. */
  const hosting = () => { const h = String(profile().handle || "").toLowerCase(); return h ? EVENTS.filter((e) => e.real && String(e.host || "").toLowerCase() === "@" + h).sort((a, b) => b.date.localeCompare(a.date)) : []; };
  /** Write-ups for anything not already in that list, so one event is never counted twice. */
  const writeUps = (live) => recaps().filter((r) => !live.some((e) => r.src === e.id || r.src === e.eventId || (r.title === e.title && r.date === e.date)));
  /** Counts for the tabs on your own profile. */
  const counts = () => { const live = hosting(); return { attended: attended().length, hosted: live.length + writeUps(live).length }; };

  /** Once per person and browser: write-ups made before they were shared with the server (from a real event) are sent now, so their photos reach the Gallery. */
  async function catchUp() {
    try {
      const s = await currentSession(); if (!s) return;
      const flag = PREFIX + "recaps-shared-" + s.user.id; if (localStorage.getItem(flag)) return;
      let all = true; for (const r of recaps()) if (r.src && !(await shareRecap(r))) all = false;
      if (all) localStorage.setItem(flag, "1");
    } catch { /* tries again next time */ }
  }
  return { renderEvent, renderRecapForm, ownTab, bindOwn, askCard, counts, evId, catchUp };
}
