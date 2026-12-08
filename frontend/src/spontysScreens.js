// Spontys dashboard screens: For You feed, Search, Messages and the "+" menu (modelled on Corner's app, see INSPIRATION.md).
// The events come from src/eventsData.js (the same sample lineup as the Events tab). Hosts, lists and "what you missed" are built from them.
// Nothing is sent anywhere yet: saves, likes and follows are kept in this browser (localStorage).
import { openComments } from "./comments.js";
import { needVerified } from "./verify.js";
import { openPost, myPosts, TYPES, shortDate } from "./spontysPost.js";
import { EVENTS } from "./eventsData.js";
import { apiCall } from "./auth.js";
import { upcoming, priceNum, lookUp, searchPicks, words, stepOutside, STEPS } from "./assistant.js";
import { PEOPLE, BADGES, BADGE_ORDER, POSTS, PAST, personBy, hostedOf, attendedOf, byRef, isPast, badgeOf } from "./people.js";
import { initEvents } from "./spontysEvents.js";
import { picksLoaded, livePicks } from "./featured.js";
import { initChats } from "./spontysChats.js";
import { planState, planStates, requestPlan, chatIdForPlan, onChats as onChatChange } from "./chats.js";
import { PREFIX, read, write, evId, safeUrl, safeImg } from "./spontysStore.js";

const FOLLOW = PREFIX + "follow";

export const ICONS = {
  people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6"/><circle cx="17" cy="9" r="2.4"/><path d="M16.5 14.3c3 0 4.8 2 4.8 4.7"/>',
  map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/>',
  send: '<path d="M21 3 3 10.5l7 3 3 7z"/><path d="M21 3 10 13.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  heart: '<path d="M12 20s-7-4.6-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.4-7 10-7 10z"/>',
  comment: '<path d="M4 5h16v11H9l-5 4z"/>',
  list: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h.01M8 12h.01M8 15h.01M11 9h6M11 12h6M11 15h6"/>',
  collab: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/>',
  tray: '<path d="M12 3v11M8 10l4 4 4-4M4 15v5h16v-5"/>',
  pin: '<path d="M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  chat: '<path d="M4 5h11v8H9l-3 3v-3H4z"/><path d="M9 17h6l3 3v-3h2v-8h-4"/>',
  userplus: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M18 8v6M15 11h6"/>',
  dots: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  chev: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  thumb: '<path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.3a2 2 0 0 0 2-1.7l1.4-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  circlePlus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const when = (e) => { const [y, m, d] = e.date.split("-").map(Number); return `${DAYS[new Date(y, m - 1, d).getDay()]} ${d} ${MONTHS[m - 1]}`; };
const handleOf = (e) => "@" + e.title.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ").slice(0, 2).join("");
const PAPER = { sun: "var(--bread)", jam: "var(--strawberry)", cream: "var(--card)", peanut: "var(--pop)", brown: "var(--brown)" };


// Pan-India city list (only Mumbai is live for now; the rest say "coming soon")
const CITIES = [["Ahmedabad","Gujarat","🪁"],["Amritsar","Punjab","🛕"],["Bengaluru","Karnataka","🌳"],["Bhopal","Madhya Pradesh","🏞️"],["Bhubaneswar","Odisha","🛕"],["Chandigarh","Chandigarh","🌹"],["Chennai","Tamil Nadu","🎭"],["Coimbatore","Tamil Nadu","🧶"],["Dehradun","Uttarakhand","⛰️"],["Delhi","Delhi","🏛️"],["Goa","Goa","🏖️"],["Guwahati","Assam","🍵"],["Gurugram","Haryana","🏢"],["Hyderabad","Telangana","🍲"],["Indore","Madhya Pradesh","🍛"],["Jaipur","Rajasthan","🏰"],["Jodhpur","Rajasthan","🔵"],["Kochi","Kerala","⛵"],["Kolkata","West Bengal","🍬"],["Kozhikode","Kerala","🌴"],["Lucknow","Uttar Pradesh","🕌"],["Ludhiana","Punjab","🧵"],["Madurai","Tamil Nadu","🪔"],["Mangaluru","Karnataka","🦀"],["Mumbai","Maharashtra","🎬"],["Mysuru","Karnataka","👑"],["Nagpur","Maharashtra","🍊"],["Nashik","Maharashtra","🍇"],["Noida","Uttar Pradesh","🌆"],["Patna","Bihar","📖"],["Puducherry","Puducherry","🥐"],["Pune","Maharashtra","📚"],["Raipur","Chhattisgarh","🌾"],["Rishikesh","Uttarakhand","🧘"],["Surat","Gujarat","💎"],["Trivandrum","Kerala","🥥"],["Udaipur","Rajasthan","🛶"],["Vadodara","Gujarat","🎶"],["Varanasi","Uttar Pradesh","🪔"],["Visakhapatnam","Andhra Pradesh","🌊"]];


// Love / Like / Curious: how a visitor feels about an event. Each pick files the event in the matching list on their profile,
// and the pick is read back from those lists, so moving or removing the event on the profile changes or clears the pick too.
const RX = {
  curious: { icon: "bookmark", label: "Want to go", list: "want", done: "Added to Want to go" },
  like: { icon: "thumb", label: "Recommend", list: "rec", done: "Added to Recommend" },
  love: { icon: "heart", label: "Favorite", list: "fav", done: "Added to Favorites" },
};

export function initScreens(k) {
  const { app, esc, svg, toast, bread, places, writePlaces, newId, enhanceSelects, account } = k;
  /** Each event's pick (love, like or curious), read from the saved lists. */
  const reactions = () => { const m = {}; places().forEach((x) => { const r = x.src && Object.keys(RX).find((id) => RX[id].list === x.list); if (r && !m[x.src]) m[x.src] = r; }); return m; };
  const ic = (n, s = "1.2em") => `<span class="ic" style="width:${s};height:${s}">${svg(ICONS[n] || "")}</span>`;
  const saved = (e) => places().some((x) => x.src === e.title);
  const follows = () => read(FOLLOW, []);

  const invite = async () => {
    const url = location.origin + "/";
    try { if (navigator.share) await navigator.share({ title: "PBJ", text: "Hidden gems around Mumbai", url }); else { await navigator.clipboard.writeText(url); toast("Link copied"); } } catch {}
  };

  // The one reaction button every event card has: shows your pick, opens the Love / Like / Curious tray
  const rxBtn = (e, cls = "") => { const r = reactions()[e.title]; return `<button type="button" class="fd-rx ${cls} ${r ? "on " + r : ""}" data-rx-open="${esc(e.title)}" aria-haspopup="menu" aria-label="${r ? "Your pick: " + RX[r].label : "Love, like or be curious about this"}">${ic(r ? RX[r].icon : "heart", "1.5em")}</button>`; };
  // An event's name as a link to its page. The link stretches over the whole card, so a tap anywhere but the heart opens it.
  const evGo = (e) => `<a class="ev-go" href="#/e/${esc(evId(e))}">${esc(e.title)}</a>`;
  // One event card: little coloured tile, name, kind, area · price, and a save button (saves to "Want to go")
  const evCard = (e) => `<div class="fd-ev" data-t="${esc(e.title)}"><span class="fd-thumb" style="background:${PAPER[e.paper] || "var(--bread)"};color:${e.paper === "jam" || e.paper === "brown" ? "var(--cream)" : "var(--brown)"}">${esc(e.title.slice(0, 1))}</span>
    <span class="fd-ev-t"><b>${evGo(e)}</b><em>${esc(e.category)}</em><small>${esc(e.area)} · ${esc(e.price)} · ${when(e)}</small></span>
    ${rxBtn(e)}</div>`;
  /* ---------- People: badges, follow buttons, the thread ---------- */
  const KINDS = { music: "🎷", workshop: "🏺", comedy: "🎤", vinyl: "💿", film: "🎬", food: "🍜", art: "🎨", games: "🎲", outdoors: "🚲", market: "🛍️" };
  const bdg = (b) => (badgeOf(b) ? `<span class="bd bd-${badgeOf(b)}">${esc(BADGES[badgeOf(b)].label)}</span>` : "");
  const isF = (h) => follows().includes(h);
  const fBtn = (h, cls = "") => `<button type="button" class="th-follow ${cls} ${isF(h) ? "on" : ""}" data-f="${esc(h)}" aria-pressed="${isF(h)}">${isF(h) ? "Following" : "Follow"}</button>`;
  // A host's published event (src/realEvents.js): its photo if it has one, else the lineup's coloured tile
  const listedRow = (e) => `<a class="fd-ev pe-ev" href="#/e/${esc(evId(e))}">${safeImg(e.photos?.[0]) ? `<span class="fd-thumb ph" style="background-image:url('${esc(safeImg(e.photos[0]))}')"></span>` : `<span class="fd-thumb" style="background:${PAPER[e.paper] || "var(--bread)"};color:${e.paper === "jam" || e.paper === "brown" ? "var(--cream)" : "var(--brown)"}">${KINDS[e.kind] || "✨"}</span>`}
    <span class="fd-ev-t"><b>${esc(e.title)}</b><em>${esc(e.category)}</em><small>${esc(e.area)} · ${esc(e.price)} · ${when(e)}</small></span><span class="pe-tag">New</span></a>`;
  const pastRow = (e) => `<a class="fd-ev pe-ev" href="#/e/${esc(evId(e))}"><span class="fd-thumb" style="background:${PAPER[e.paper] || "var(--bread)"};color:${e.paper === "jam" || e.paper === "brown" ? "var(--cream)" : "var(--brown)"}">${KINDS[e.kind] || "✨"}</span>
    <span class="fd-ev-t"><b>${esc(e.title)}</b><em>${esc(e.category)} · past</em><small><span class="ev-wide">${esc(e.area)} · ${esc(e.price)} · ${when(e)}${e.going ? ` · ${e.going} went` : ""}</span><span class="ev-slim">${when(e)} · ${esc(e.area)} · past</span></small></span><span class="pe-tag">Past</span></a>`;
  /** One row for any event: the live ones can be saved with the heart, the past ones show how many went. */
  const evRow = (e) => (isPast(e) ? pastRow(e) : `<div class="fd-ev pe-ev"><span class="fd-thumb" style="background:${PAPER[e.paper] || "var(--bread)"};color:${e.paper === "jam" || e.paper === "brown" ? "var(--cream)" : "var(--brown)"}">${KINDS[e.kind] || "✨"}</span>
    <span class="fd-ev-t"><b>${evGo(e)}</b><em>${esc(e.category)} · coming up</em><small>${esc(e.area)} · ${esc(e.price)} · ${when(e)} · ${esc(e.time)}</small></span>${rxBtn(e)}</div>`);
  // "I'm in" is a request: the planner accepts, and only then are you in the plan's group chat
  const planBtn = (po) => { const st = planState(po.id);
    return `<button type="button" class="btn small ${st === "none" ? "" : "ghost"}" data-in="${esc(po.id)}" data-st="${st}" aria-pressed="${st !== "none"}">${st === "accepted" ? "You're in ✓ Open chat" : st === "requested" ? "Requested · waiting" : "I'm in"}</button>`; };
  const planCard = (po) => { const acc = planState(po.id) === "accepted", left = Math.max(0, po.plan.spots - (acc ? 1 : 0));
    return `<div class="th-plan"><span class="th-plan-t"><b>${esc(po.plan.title)}</b><small>${esc(po.plan.when)} · ${esc(po.plan.area)}</small><small>Free · <span data-left="${esc(po.id)}">${left}</span> spot${left === 1 ? "" : "s"} left</small></span>
      ${planBtn(po)}</div>`; };
  /** The comment bubble: opens the comments on a host's real event; for anything else it still says "coming soon". */
  const cmtBtn = (ev) => (ev?.real ? `<a class="fd-cmt" href="#/e/${esc(ev.id)}" data-cm="${esc(ev.eventId)}" data-title="${esc(ev.title)}" aria-label="Comments">${ic("comment", "1.5em")}</a>` : `<button type="button" data-soon="Comments are coming soon" aria-label="Comment">${ic("comment", "1.5em")}</button>`);
  /** The comment bubble on a post: opens that post's comments (a shared sample post, or one of your own). */
  const postBtn = (key, who) => `<button type="button" class="fd-cmt" data-cm="${esc(key)}" data-title="${esc(who)}" aria-label="Comments">${ic("comment", "1.5em")}</button>`;
  const ownBtn = (id) => { const uid = account.session()?.user.id; return `<button type="button" class="fd-cmt" ${uid ? `data-cm="mine:${esc(uid)}:${esc(id)}"` : ""} data-cmown="${esc(id)}" data-title="Your post" aria-label="Comments">${ic("comment", "1.5em")}</button>`; };
  const person = (po) => personBy(po.by);
  /** One post in the thread: who, their badge, what they said, and the event or plan it points at. */
  const threadPost = (po) => {
    const pe = person(po); if (!pe) return "";
    const ev = po.ev ? upcoming().find((e) => e.title === po.ev) || byRef(po.ev) : null, past = po.past ? byRef(po.past) : null;
    const go = ev || past;
    return `<article class="fd-post th-post"${go ? ` data-go="#/e/${esc(evId(go))}"` : ""}><a class="fd-av th-av" href="#/u/${esc(pe.handle.slice(1))}" aria-label="${esc(pe.name)}'s profile">${bread({ name: pe.name })}</a><div class="fd-body">
      <header class="th-head"><span class="th-who"><a class="th-name" href="#/u/${esc(pe.handle.slice(1))}">${esc(pe.name)}</a><small>${esc(pe.handle)} · ${esc(po.ago)}</small></span>${fBtn(pe.handle)}</header>${bdg(pe.badge)}
      <p class="fd-text">${esc(po.text)}</p>${ev ? evCard(ev) : ""}${past ? pastRow(past) : ""}${po.plan ? planCard(po) : ""}
      <div class="fd-acts">${postBtn("post:" + po.id, pe.name + "'s post")}</div></div></article>`;
  };
  const thread = (list) => list.map(threadPost).join("");
  // Tapping a post goes to the event it talks about; a post without one opens its comments
  app.addEventListener("click", (e) => {
    const post = e.target.closest(".th-post");
    if (!post || e.defaultPrevented || e.target.closest("a, button, input, textarea, summary, [role=button], .th-plan") || String(getSelection())) return;
    if (post.dataset.go) location.hash = post.dataset.go; else post.querySelector(".fd-cmt")?.click();
  });
  /** Your own posts (made with "+" > add an event or gem), laid out like everyone else's. Kept in this browser for now, so only you see them. */
  const agoOf = (t) => { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 1 ? "just now" : m < 60 ? m + "m" : m < 1440 ? Math.round(m / 60) + "h" : Math.round(m / 1440) + "d"; };
  const RATE = { fav: "⭐ Favorite", rec: "👍 Recommend", ok: "🙂 Just okay" };
  const ownPost = (po) => {
    const me = k.profile(), t = TYPES[po.type] || TYPES.went, name = me.name || "You";
    const handle = "@" + ((me.handle || me.name || "you").toLowerCase().replace(/[^a-z0-9_.]/g, "") || "you");
    const ev = upcoming().find((e) => e.title === po.ref), past = !ev && po.ref ? PAST.find((e) => e.title === po.ref) : null;
    const meta = [po.area, po.when ? shortDate(po.when) : "", po.spots ? po.spots + " spots" : ""].filter(Boolean).join(" · ");
    const card = ev ? evCard(ev) : past ? pastRow(past)
      : `<div class="fd-ev"><span class="fd-thumb" style="background:var(--bread);color:var(--brown)">${t.em}</span><span class="fd-ev-t"><b>${esc(po.title)}</b><em>${esc(t.label)}</em><small>${esc(meta)}</small></span><span></span></div>`;
    const tags = [RATE[po.rate], ...(po.vibes || []), po.buddy ? "👯 Looking for a buddy" : ""].filter(Boolean);
    const go = ev || past;
    return `<article class="fd-post th-post th-own"${go ? ` data-go="#/e/${esc(evId(go))}"` : ""}><a class="fd-av th-av" href="#/profile" aria-label="Your profile">${bread(me)}</a><div class="fd-body">
      <header class="th-head"><span class="th-who"><a class="th-name" href="#/profile">${esc(name)}</a><small>${esc(handle)} · ${esc(agoOf(po.at))}</small></span><span class="th-you">Only you for now</span></header>${bdg(me.badge)}
      <p class="th-type">${t.em} ${esc(t.label)}</p>${po.text ? `<p class="fd-text">${esc(po.text)}</p>` : ""}
      ${po.photos?.length ? `<div class="mp-photos n${po.photos.length}">${po.photos.map((u) => (safeImg(u) ? `<img src="${esc(safeImg(u))}" alt="" loading="lazy" tabindex="0" role="button" aria-label="View photo larger" />` : "")).join("")}</div>` : ""}
      ${tags.length ? `<div class="po-chips mp-tags">${tags.map((x) => `<span class="po-chip">${esc(x)}</span>`).join("")}</div>` : ""}
      ${card}${po.link ? `<a class="mp-link" href="${esc(po.link)}" target="_blank" rel="noopener noreferrer">Open link ↗</a>` : ""}
      <div class="fd-acts">${ownBtn(po.id)}</div></div></article>`;
  };
  const mineFeed = () => myPosts().map(ownPost).join("");

  /** People you don't follow yet, a mix of every badge so hosts, planners and regulars all get a look in. */
  const suggest = (n) => { const left = BADGE_ORDER.map((b) => PEOPLE.filter((pe) => pe.badge === b && !isF(pe.handle))), out = []; for (let i = 0; out.length < n && left.some((l) => l[i]); i++) left.forEach((l) => { if (l[i] && out.length < n) out.push(l[i]); }); return out; };
  const peopleStrip = (list) => `<div class="th-strip">${list.map((pe) => { const n = hostedOf(pe).length; return `<div class="th-card"><a class="th-cav" href="#/u/${esc(pe.handle.slice(1))}">${bread({ name: pe.name })}</a><a class="th-cname" href="#/u/${esc(pe.handle.slice(1))}">${esc(pe.name)}</a>${bdg(pe.badge)}<small>${pe.followers.toLocaleString("en-IN")} followers${n ? ` · ${n} hosted` : ""}</small>${fBtn(pe.handle)}</div>`; }).join("")}</div>`;

  // The Love / Like / Curious tray
  let tray = null;
  const closeTray = () => { tray?.remove(); tray = null; };
  const syncRx = (title) => {
    const r = reactions()[title];
    document.querySelectorAll(`[data-rx-open="${CSS.escape(title)}"]`).forEach((b) => {
      b.className = b.className.replace(/\b(on|love|like|curious)\b/g, "").replace(/\s+/g, " ").trim() + (r ? " on " + r : "");
      b.innerHTML = ic(r ? RX[r].icon : "heart", "1.5em");
      b.setAttribute("aria-label", r ? "Your pick: " + RX[r].label : "Love, like or be curious about this");
    });
  };
  const setReaction = (title, r) => {
    const e = EVENTS.find((x) => x.title === title); if (!e) return;
    const cur = reactions()[title]; let list = places().filter((x) => x.src !== title);
    if (cur !== r) list = [{ id: newId(), title, area: e.area, list: RX[r].list, src: title }, ...list];
    if (!writePlaces(list)) return; // couldn't save, and writePlaces already said so
    toast(cur === r ? "Removed your pick" : RX[r].done); syncRx(title);
  };
  const openTray = (btn) => {
    closeTray();
    const title = btn.dataset.rxOpen, cur = reactions()[title];
    tray = document.createElement("div"); tray.className = "rx-tray"; tray.dataset.for = title; tray.setAttribute("role", "menu");
    tray.innerHTML = Object.entries(RX).map(([id, x]) => `<button type="button" role="menuitem" data-rx="${id}" class="${cur === id ? "on" : ""}">${ic(x.icon, "1.4em")}<span>${x.label}</span></button>`).join("");
    document.body.append(tray);
    const r = btn.getBoundingClientRect(), h = tray.offsetHeight, room = innerHeight - 110; // keep clear of the bottom bar
    tray.style.right = Math.max(8, innerWidth - r.right) + "px";
    if (r.bottom + h + 12 > room && r.top > h + 12) tray.style.bottom = innerHeight - r.top + 8 + "px"; else tray.style.top = r.bottom + 8 + "px";
    tray.addEventListener("click", (ev) => { const c = ev.target.closest("[data-rx]"); if (!c) return; setReaction(title, c.dataset.rx); closeTray(); });
    tray.querySelector("button").focus({ preventScroll: true });
  };
  document.addEventListener("click", (ev) => { if (tray && !ev.target.closest(".rx-tray") && !ev.target.closest("[data-rx-open]")) closeTray(); });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeTray(); });
  window.addEventListener("scroll", closeTray, { passive: true });

  /** Re-draws every "I'm in" button and the spots left (also when a planner accepts you a moment later). */
  const paintPlans = () => POSTS.filter((po) => po.plan).forEach((po) => {
    document.querySelectorAll(`[data-in="${CSS.escape(po.id)}"]`).forEach((b) => b.replaceWith(Object.assign(document.createElement("div"), { innerHTML: planBtn(po) }).firstElementChild));
    document.querySelectorAll(`[data-left="${CSS.escape(po.id)}"]`).forEach((n) => { n.textContent = Math.max(0, po.plan.spots - (planState(po.id) === "accepted" ? 1 : 0)); });
  });
  let lastPlans = planStates();
  onChatChange(() => {
    const now = planStates();
    Object.keys(now).forEach((id) => { if (now[id] === "accepted" && lastPlans[id] !== "accepted") { toast("You're in!"); } });
    lastPlans = now; paintPlans();
  });

  // Clicks shared by every screen: reactions, "soon" toasts, invite
  const wire = (root) => {
    root.addEventListener("click", (ev) => {
      const rx = ev.target.closest("[data-rx-open]");
      if (rx) { ev.stopPropagation(); tray && tray.dataset.for === rx.dataset.rxOpen ? closeTray() : openTray(rx); return; }
      const fb = ev.target.closest("[data-f]");
      if (fb) { const h = fb.dataset.f, set = new Set(follows()); set.has(h) ? set.delete(h) : set.add(h); write(FOLLOW, [...set]); const on = set.has(h);
        document.querySelectorAll(`[data-f="${CSS.escape(h)}"]`).forEach((b) => { b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); b.textContent = on ? "Following" : "Follow"; });
        document.querySelectorAll(`[data-fc="${CSS.escape(h)}"]`).forEach((n) => { n.textContent = (personBy(h)?.followers || 0) + (on ? 1 : 0); });
        toast(on ? `Following ${personBy(h)?.name || h}` : "Unfollowed"); return; }
      const jb = ev.target.closest("[data-in]");
      if (jb) { const id = jb.dataset.in, po = POSTS.find((x) => x.id === id), st = planState(id);
        const go = () => {
          if (st === "accepted") { location.hash = "#/chat/" + chatIdForPlan(id); return; }
          const now = requestPlan(id); paintPlans();
          toast(now === "requested" ? "Request sent!" : "Request withdrawn");
        };
        // asking to join (or opening a plan's chat) needs a verified identity; withdrawing a request never does
        if (st === "requested") go(); else needVerified("join").then((ok) => { if (ok) go(); });
        return; }
      const cm = ev.target.closest(".fd-cmt"); if (cm) {
        ev.preventDefault();
        let key = cm.dataset.cm;
        if (!key && cm.dataset.cmown) { const uid = account.session()?.user.id; if (!uid) { toast("Sign in to comment on your posts"); account.openSheet(); return; } key = `mine:${uid}:${cm.dataset.cmown}`; }
        openComments(key, cm.dataset.title || "this event", account, cm.getAttribute("href"), k.cut); return;
      } // the comments open in a window, right here
      const so = ev.target.closest("[data-soon]"); if (so) { toast(so.dataset.soon); return; }
      if (ev.target.closest("[data-people]")) { openPeople(); return; }
      if (ev.target.closest("[data-invite]")) invite();
    });
  };

  /* ---------- Find people (the person+ button on Messages) ---------- */
  function openPeople() {
    const people = PEOPLE.map((pe) => ({ name: pe.name, handle: pe.handle, badge: pe.badge }));
    const back = document.createElement("div"); back.className = "pp-back";
    back.innerHTML = `<div class="pp-card" role="dialog" aria-modal="true" aria-label="Find people"><h2 class="pp-title cut">Find people</h2><button type="button" class="pp-x" aria-label="Close">${ic("close", "1.6em")}</button>
      <div class="pp-list" aria-live="polite"><p class="pp-tag">Find your friends, and their friends, and everyone else!</p></div>
      <label class="pp-bar"><input type="search" placeholder="Search" aria-label="Search people by name" autocomplete="off" /></label></div>`;
    document.body.append(back);
    let letters = k.cut ? k.cut(back) : []; // the title is cut like the site's headlines
    const list = back.querySelector(".pp-list"), input = back.querySelector("input");
    const paint = (q) => {
      const t = q.trim().toLowerCase().replace(/^@/, "");
      const fol = follows(), hits = people.filter((p) => p.name.toLowerCase().includes(t) || p.handle.toLowerCase().includes(t));
      list.innerHTML = hits.length ? hits.map((p) => { const on = fol.includes(p.handle); return `<div class="pp-row"><a class="pp-av" href="#/u/${esc(p.handle.slice(1))}" data-close>${bread({ name: p.name })}</a><a class="pp-who" href="#/u/${esc(p.handle.slice(1))}" data-close><b>${esc(p.name)}</b><small>${esc(p.handle)}</small>${badgeOf(p.badge) ? `<small class="pp-role">${esc(BADGES[badgeOf(p.badge)].label)}</small>` : ""}</a><button type="button" class="pp-follow ${on ? "on" : ""}" data-h="${esc(p.handle)}" aria-pressed="${on}">${on ? "Following" : "Follow"}</button></div>`; }).join("") : `<p class="pp-tag">No one found. Try a different name.</p>`;
    };
    paint("");
    input.addEventListener("input", () => paint(input.value));
    list.addEventListener("click", (e) => {
      if (e.target.closest("[data-close]")) { close(); return; }
      const b = e.target.closest("[data-h]"); if (!b) return;
      const set = new Set(follows()); set.has(b.dataset.h) ? set.delete(b.dataset.h) : set.add(b.dataset.h); write(FOLLOW, [...set]);
      const on = set.has(b.dataset.h); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); b.textContent = on ? "Following" : "Follow";
    });
    const close = () => { document.removeEventListener("keydown", onKey); back.classList.remove("show"); setTimeout(() => { letters.forEach((l) => l.dispose()); back.remove(); }, 200); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    back.querySelector(".pp-x").addEventListener("click", close);
    requestAnimationFrame(() => { back.classList.add("show"); input.focus({ preventScroll: true }); });
  }

  /* ---------- Followers / Following (tap the counts on a profile) ---------- */
  function openFollowList(kind, handle, name, mine) {
    const title = kind === "followers" ? "Followers" : "Following", slug = String(handle).replace(/^@/, "");
    const back = document.createElement("div"); back.className = "pp-back";
    back.innerHTML = `<div class="pp-card" role="dialog" aria-modal="true" aria-label="${title}"><h2 class="pp-title cut">${title}</h2><button type="button" class="pp-x" aria-label="Close">${ic("close", "1.6em")}</button>
      <div class="pp-list" aria-live="polite"><p class="pp-tag">Loading…</p></div></div>`;
    document.body.append(back);
    const letters = k.cut ? k.cut(back) : [];
    const list = back.querySelector(".pp-list"), say = (t) => { list.innerHTML = `<p class="pp-tag">${esc(t)}</p>`; };
    const close = () => { document.removeEventListener("keydown", onKey); back.classList.remove("show"); setTimeout(() => { letters.forEach((l) => l.dispose()); back.remove(); }, 200); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    back.querySelector(".pp-x").addEventListener("click", close);
    list.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) close(); });
    requestAnimationFrame(() => back.classList.add("show"));
    const s = k.account.session();
    const row = (p) => { const h = "@" + p.handle, known = personBy(h.toLowerCase()), who = `<b>${esc(p.full_name || p.handle)}</b><small>@${esc(p.handle)}</small>`;
      return `<div class="pp-row"><span class="pp-av">${bread({ name: p.full_name || p.handle, photo: p.avatar_url })}</span>${known ? `<a class="pp-who" href="#/u/${esc(p.handle)}" data-close>${who}</a>` : `<span class="pp-who">${who}</span>`}<span></span></div>`; };
    // Your own "Following" is the same list the number counts: the people the account follows, plus the made-up people followed in this
    // browser (they live only here). An old @handle left in this browser (renamed or deleted since) is not shown.
    if (mine && kind === "following") {
      const sample = (real) => { const isReal = new Set(real.map((p) => String(p.handle).toLowerCase()));
        return follows().map((h) => String(h).replace(/^@/, "")).filter((h) => personBy("@" + h.toLowerCase()) && !isReal.has(h.toLowerCase())).map((h) => ({ handle: h, full_name: personBy("@" + h.toLowerCase()).name })); };
      const paint = (people) => { if (!people.length) return say("Not following anyone yet."); list.innerHTML = people.map(row).join(""); };
      if (!s) return paint(follows().map((h) => { const slug = String(h).replace(/^@/, ""); return { handle: slug, full_name: personBy(h)?.name }; }));
      apiCall(s, "/api/me/following").then((r) => { if (back.isConnected) paint([...sample(r), ...r]); }).catch(() => { if (back.isConnected) say("Couldn't load this list. Check your connection and try again."); });
      return;
    }
    if (personBy("@" + slug.toLowerCase())) say(`${name || "This person"} is a sample profile, so these numbers are made up. Real followers show up here once real people join.`);
    else if (!s) say("Sign in to see this list.");
    else apiCall(s, `/api/people/${encodeURIComponent(slug)}/${kind}`).then((r) => {
      if (!back.isConnected) return;
      if (r.private) return say("This profile is private.");
      if (!r.people.length) return say(kind === "followers" ? "No followers yet." : "Not following anyone yet.");
      list.innerHTML = r.people.map(row).join("");
    }).catch(() => say("Couldn't load this list. Check your connection and try again."));
  }

  /* ---------- City picker (the "MUM" button) ---------- */
  function openCities() {
    const back = document.createElement("div"); back.className = "ct-back";
    back.innerHTML = `<div class="ct-card" role="dialog" aria-modal="true" aria-label="Search cities"><header><h2 class="cut">Search cities</h2><button type="button" class="ct-x" aria-label="Close">${ic("close", "1.4em")}</button></header>
      <label class="ct-search">${ic("search", "1.3em")}<input type="search" placeholder="Find a city" aria-label="Find a city" autocomplete="off" /></label>
      <div class="ct-scroll"><h3>📍 Your cities</h3><div class="ct-mine"><button type="button" class="ct-chip" data-city="Mumbai">🎬 Mumbai</button></div>
      <h3 class="ct-all">🌏 All cities in India</h3><ul class="ct-list"></ul></div></div>`;
    document.body.append(back);
    const made = k.cut(back);
    const input = back.querySelector("input"), list = back.querySelector(".ct-list");
    let rowLetters = [];
    const paint = (q = "") => {
      rowLetters.forEach((l) => l.dispose()); rowLetters = [];
      const t = q.trim().toLowerCase(), hits = CITIES.filter(([c, st]) => !t || c.toLowerCase().includes(t) || st.toLowerCase().includes(t));
      list.innerHTML = hits.length ? hits.map(([c, st, e]) => `<li><button type="button" data-city="${esc(c)}" class="${c === "Mumbai" ? "live" : ""}"><span class="e">${e}</span><b class="cut" data-fill="var(--pop)">${esc(c)}</b><small>${esc(st)}</small>${c === "Mumbai" ? '<i class="ct-live">✓ live</i>' : '<i class="ct-soon">soon</i>'}</button></li>`).join("") : `<li class="ct-none">No city found. Try another name.</li>`;
      rowLetters = k.cut(list); // each city name is cut like the headlines
    };
    paint();
    input.addEventListener("input", () => paint(input.value));
    const close = () => { document.removeEventListener("keydown", onKey); back.classList.remove("show"); setTimeout(() => { made.forEach((l) => l.dispose()); rowLetters.forEach((l) => l.dispose()); back.remove(); }, 200); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    back.addEventListener("click", (e) => {
      if (e.target === back || e.target.closest(".ct-x")) return close();
      const b = e.target.closest("[data-city]"); if (!b) return;
      if (b.dataset.city === "Mumbai") close(); else toast(`${b.dataset.city} is coming soon`);
    });
    requestAnimationFrame(() => { back.classList.add("show"); input.focus({ preventScroll: true }); });
  }

  /* ---------- For you ---------- */
  const CHIPS = [["new", "var(--bread)"], ["trending", "var(--pop)"], ["exclusive", "var(--crust)"], ["sponty", "var(--strawberry)"]];
  let chip = null, tab = "foryou"; const missedGone = new Set();
  const filt = (list) => chip === "new" ? [...list].reverse() : chip === "trending" ? list.filter((_, i) => i % 2 === 0) : list;
  const LISTS = [
    { name: "this weekend plans", q: "this weekend", g: "linear-gradient(150deg,#c2184f,#f0a830)" },
    { name: "laughs & open mics", q: "comedy", g: "linear-gradient(150deg,#8a4b1e,#c2184f)" },
    { name: "lowkey under ₹500", q: "under ₹500", g: "linear-gradient(150deg,#f0a830,#ffe386)", dark: true },
  ];

  /** A pick's events, in the staff's order: the events they chose, then (for a list) the ones its search words find. Only events still to come. */
  const pickEvents = (p) => {
    const chosen = (p.event_ids || []).map((id) => EVENTS.find((e) => e.real && String(e.eventId) === String(id))).filter(Boolean);
    const found = p.query ? lookUp(p.query, []).events : [];
    return [...new Set([...chosen, ...found])].filter((e) => !isPast(e));
  };
  /** "What you missed": PBJ's picks when they are known (nothing if there are none), else the first sample events. */
  const highlights = (ups) => {
    if (!picksLoaded()) return ups.slice(0, 3);
    const out = [];
    livePicks("highlight").forEach((p) => { const e = pickEvents(p)[0]; if (e && !out.some((o) => o.e === e)) out.push({ e, p }); });
    return out.slice(0, 3).map(({ e, p }) => Object.assign(Object.create(e), { pickTitle: p.title })); // same event, with the pick's own words on top
  };
  const GRADS = [LISTS[0], LISTS[1], LISTS[2]];
  /** "Lists for you": PBJ's picks when they are known (nothing if there are none), else the three sample lists. */
  const listCards = () => {
    if (!picksLoaded()) return LISTS.map((l) => ({ name: l.name, href: `#/search?q=${encodeURIComponent(l.q)}`, g: l.g, dark: l.dark, n: lookUp(l.q, []).events.length }));
    return livePicks("list").map((p, i) => ({ name: p.title, href: `#/list/${encodeURIComponent(p.id)}`, g: GRADS[i % 3].g, dark: GRADS[i % 3].dark, n: pickEvents(p).length }));
  };
  const listsBlock = () => {
    const cards = listCards(); if (!cards.length) return ""; // no picks switched on in the back office: the block stays out of the way
    return `<div class="fd-row"><h2 class="fd-h cut">Lists for you</h2><button type="button" class="fd-link" data-soon="All lists are coming soon">view all</button></div>
      <div class="fd-lists">${cards.map((l) => `<a class="fd-list ${l.dark ? "dark" : ""}" href="${esc(l.href)}" style="background:${l.g}"><b>${esc(l.name)}</b><small>by @pbj</small><small>${l.n} event${l.n === 1 ? "" : "s"}</small></a>`).join("")}</div>`;
  };
  /** The page behind a pick in "Lists for you". */
  function renderList(id) {
    const p = livePicks("list").find((x) => String(x.id) === String(id)), evs = p ? pickEvents(p) : [];
    document.title = `${p ? p.title : "List"} — PeanutButterJelly.fun`;
    if (!p) { app.innerHTML = `<a class="back" href="#/">← Back</a><section class="sp-card msg-empty"><h2>We couldn't find that list</h2><p class="sp-sub">It may have been taken down.</p></section>`; return; }
    app.innerHTML = `<a class="back" href="#/">← Back</a><div class="sp-bar"><h1 class="cut">${esc(p.title)}</h1></div>${p.subtitle ? `<p class="sp-sub">${esc(p.subtitle)}</p>` : ""}
      ${evs.length ? `<div class="fd-results">${evs.map(evRow).join("")}</div>` : `<section class="sp-card msg-empty"><h2>Nothing here right now</h2><p class="sp-sub">New events are added all the time. Check back soon.</p></section>`}`;
    k.cut?.(app); // taps are already handled: wire(app) is called once, below
  }

  function renderFeed() {
    document.title = "For you — PeanutButterJelly.fun";
    const ups = upcoming(), list = filt(ups), hl = chip ? [] : highlights(ups).filter((e) => !missedGone.has(e.title)), rest = list.filter((e) => !hl.some((h) => h.title === e.title));
    const fol = follows();
    const head = `<header class="fd-top"><button type="button" class="fd-city" data-cities aria-haspopup="dialog">Mum${ic("chev", "1em")}</button>
      <div class="fd-tabs" role="tablist"><button type="button" role="tab" class="${tab === "foryou" ? "on" : ""}" data-tab="foryou" aria-selected="${tab === "foryou"}">for you</button><button type="button" role="tab" class="${tab === "friends" ? "on" : ""}" data-tab="friends" aria-selected="${tab === "friends"}">friends</button></div>
      ${ch.bell()}</header>`;
    const posts = POSTS.filter((po) => !chip || (chip === "trending" ? po.kind === "announce" || po.kind === "plan" : chip === "exclusive" ? person(po)?.badge === "exclusive" : chip === "sponty" ? person(po)?.badge === "sponty" : true));
    if (tab === "friends") {
      // PBJ is every new joiner's first friend, until they follow people of their own
      const mine = posts.filter((po) => fol.includes(po.by));
      app.innerHTML = head + `<div class="fd-cols"><div class="fd-main"><section class="fd-pbjnote"><div class="fd-av">${bread({ name: "PB" })}</div><p>${fol.length ? "Posts from the people you follow." : "PBJ is your first friend. Follow hosts and planners and their posts show up here."}</p><button type="button" class="btn small" data-invite>Invite friends</button></section>
        <div class="fd-feed b">${thread(mine) || `<p class="sp-sub fd-empty">${fol.length ? "Nothing new from the people you follow yet." : "Nothing here yet. Follow a few people and their posts will land here."}</p>`}</div></div>
        <aside class="fd-side"><div class="fd-row fd-r-p"><h2 class="fd-h cut">People to follow</h2></div>${peopleStrip(suggest(6))}</aside></div>`;
    } else app.innerHTML = head + `
      <div class="fd-chips">${CHIPS.map(([n, c]) => `<button type="button" class="fd-chip ${chip === n ? "on" : ""}" data-chip="${n}" aria-pressed="${chip === n}"><i style="background:${c}"></i>${n}</button>`).join("")}</div>
      <div class="fd-cols"><div class="fd-main">
      ${chip ? "" : ev.askCard()}
      ${chip ? "" : ch.updatesCard()}
      ${!chip && ups.some((e) => e.real) ? `<h2 class="fd-h cut fd-listed">Just listed</h2><div class="fd-listed-list">${ups.filter((e) => e.real).slice(0, 4).map(listedRow).join("")}</div>` : ""}
      <h2 class="fd-h cut fd-new">${chip ? esc(chip) + " for you" : "New for you"}</h2>
      <div class="fd-feed a">${chip ? "" : mineFeed()}${thread(posts.slice(0, 3)) || `<p class="sp-sub">Nothing matches that yet. Try another tag.</p>`}</div>
      <div class="fd-feed b">${thread(posts.slice(3))}</div>
      </div><aside class="fd-side">
      <section class="sp-card fd-invite"><div class="fd-bread">${bread({ name: "PB" })}</div><h2>Have friends with good taste?</h2><button type="button" class="btn" data-invite>${ic("send", "1.2em")} Invite them</button></section>
      ${hl.length ? `<div class="fd-hrow"><h2 class="fd-h cut">What you missed</h2>${hl.length > 1 ? `<span class="fd-count">${hl.length}</span>` : ""}</div><div class="fd-stack" data-n="${Math.min(hl.length, 3)}">
        ${hl.slice(1, 3).map((_, i) => `<div class="fd-missed back" style="--i:${i + 1}" aria-hidden="true"></div>`).join("")}
        <section class="fd-missed top"><button type="button" class="fd-x" data-gone="${esc(hl[0].title)}" aria-label="Dismiss">${ic("close", "1.1em")}</button>
        <div class="fd-mhead"><div class="fd-av">${bread({ name: "PB" })}</div><p class="fd-line"><b>pbj</b> <span class="fd-pick">${esc(hl[0].pickTitle || "PBJ highlight")}</span> <span>${when(hl[0])}</span></p></div>
        <div class="fd-poster" style="--bg:${hl[0].paper === "cream" ? "var(--crust)" : PAPER[hl[0].paper] || "var(--bread)"}"><span class="fd-big" aria-hidden="true">${esc(hl[0].title.slice(0, 1))}</span>
          ${rxBtn(hl[0], "poster")}
          <div class="fd-cap"><b><a href="#/e/${esc(evId(hl[0]))}">${esc(hl[0].title)}</a></b><em>${esc(hl[0].category)}</em><small>${esc(hl[0].area)} · ${esc(hl[0].price)}</small></div></div>
        <div class="fd-macts">${cmtBtn(hl[0])}
          ${hl.length > 1 ? `<div class="fd-pill"><button type="button" data-gone="${esc(hl[0].title)}" aria-label="Next highlight">${ic("arrow", "1.5em")}</button></div>` : ""}</div>
        </section></div>` : ""}
      ${listsBlock()}
      <div class="fd-row fd-r-p"><h2 class="fd-h cut">People to follow</h2><button type="button" class="fd-link" data-people>find people</button></div>
      ${peopleStrip(suggest(6))}
      </aside></div>
      <p class="sp-sub fd-note">Sample people and events for now. The real ones arrive with PBJ's hosts.</p>`;
    ev.bindOwn(app.querySelector(".fd-didgo") || document.createElement("div"), renderFeed);
    app.querySelector("[data-cities]")?.addEventListener("click", openCities);
    app.querySelector("[data-bell]")?.addEventListener("click", () => { location.hash = "#/notifications"; });
    app.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { tab = b.dataset.tab; renderFeed(); }));
    app.querySelectorAll("[data-chip]").forEach((b) => b.addEventListener("click", () => { chip = chip === b.dataset.chip ? null : b.dataset.chip; renderFeed(); }));
    const top = app.querySelector(".fd-missed.top");
    if (top) {
      const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
      const gone = top.querySelector("[data-gone]").dataset.gone;
      // the card swipes away, then the feed shows the next one (only if the feed is still on screen by then)
      const next = () => { missedGone.add(gone); if (top.isConnected) renderFeed(); };
      const dismiss = (dir = 1) => {
        if (still()) return next();
        top.style.transition = "transform .28s ease, opacity .28s"; top.style.transform = `translateX(${dir * 130}%) rotate(${dir * 8}deg)`; top.style.opacity = "0"; setTimeout(next, 260);
      };
      top.querySelectorAll("[data-gone]").forEach((g) => g.addEventListener("click", () => dismiss(1)));
      let x0 = null, onPicture = false; // a tap on the picture opens the event, a drag still swipes the card away
      top.addEventListener("pointerdown", (e) => { if (e.button || e.target.closest("button, a")) return; onPicture = !!e.target.closest(".fd-poster"); x0 = e.clientX; top.setPointerCapture(e.pointerId); });
      top.addEventListener("pointermove", (e) => { if (x0 == null) return; const dx = e.clientX - x0; top.style.transition = "none"; top.style.transform = `translateX(${dx}px) rotate(${dx / 30}deg)`; });
      const end = (e) => { if (x0 == null) return; const dx = e.clientX - x0; x0 = null; if (e.type === "pointerup" && onPicture && Math.abs(dx) < 8) location.hash = top.querySelector(".fd-cap a").getAttribute("href"); else if (Math.abs(dx) > 70) dismiss(dx > 0 ? 1 : -1); else { top.style.transition = still() ? "none" : "transform .3s cubic-bezier(.34,1.56,.64,1)"; top.style.transform = ""; } };
      top.addEventListener("pointerup", end); top.addEventListener("pointercancel", end);
    }
  }

  /* ---------- Search: Ask FUN (suggestion cards, then a map with numbered pins, a chat sheet that shows its steps, result cards, find more) ---------- */
  const IDEAS = [["🍷", "post-work drinks"], ["🍻", "plan a night out near me"], ["🆓", "something free to do"], ["💸", "date night under ₹1,000"], ["🌇", "rooftop with a view"], ["💃", "dancing, not clubbing"], ["🎧", "live music this weekend"], ["😂", "comedy nights"], ["🏺", "workshops to try"], ["🍜", "street food crawl"]];
  const ROWS = [[0, 1, 2, 3], [4, 5, 6, 7, 8, 9]];
  const KIND = { music: "🎷", workshop: "🏺", comedy: "🎤", vinyl: "💿", film: "🎬", food: "🍜", art: "🎨", games: "🎲" };
  const LISTNAME = { want: "Want to go", going: "Going", fav: "Favorite", rec: "Recommended", okay: "Okay" };
  const sleep = (ms) => new Promise((r) => setTimeout(r, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms));
  // India, drawn by hand (longitude, latitude), with Mumbai drawn in more detail for when the map zooms in
  const AREAS = { "Bandra West": [19.06, 72.83], "Kala Ghoda": [18.928, 72.832], "Andheri West": [19.136, 72.828], "Lower Parel": [19.0, 72.83], Versova: [19.131, 72.811], Fort: [18.934, 72.838], Colaba: [18.915, 72.825], Powai: [19.118, 72.905] };
  // Mumbai up close, traced by hand (latitude, longitude): the city, the mainland across the creek, Elephanta, the lakes and the Mithi river
  const COAST = [[19.315,72.815],[19.3,72.79],[19.285,72.78],[19.268,72.786],[19.25,72.79],[19.232,72.784],[19.215,72.79],[19.195,72.786],[19.175,72.784],[19.16,72.79],[19.165,72.803],[19.185,72.808],[19.196,72.815],[19.18,72.817],[19.16,72.81],[19.14,72.79],[19.131,72.797],[19.136,72.806],[19.145,72.815],[19.134,72.814],[19.12,72.818],[19.105,72.825],[19.088,72.826],[19.075,72.822],[19.062,72.821],[19.052,72.817],[19.043,72.818],[19.041,72.827],[19.048,72.838],[19.041,72.842],[19.032,72.838],[19.02,72.833],[19.008,72.817],[18.998,72.813],[18.99,72.815],[18.983,72.808],[18.975,72.808],[18.964,72.805],[18.952,72.797],[18.945,72.793],[18.947,72.803],[18.955,72.812],[18.944,72.822],[18.93,72.821],[18.924,72.815],[18.916,72.813],[18.91,72.818],[18.903,72.812],[18.893,72.808],[18.895,72.815],[18.908,72.823],[18.918,72.834],[18.935,72.842],[18.95,72.848],[18.965,72.852],[18.975,72.848],[18.99,72.857],[19.002,72.866],[19.012,72.875],[19.025,72.88],[19.02,72.9],[19.002,72.915],[19,72.932],[19.015,72.94],[19.04,72.945],[19.055,72.95],[19.075,72.945],[19.1,72.95],[19.125,72.955],[19.145,72.968],[19.17,72.978],[19.195,72.99],[19.22,72.985],[19.245,72.975],[19.262,72.955],[19.29,72.935],[19.3,72.9],[19.292,72.865],[19.305,72.84]];
  const MAINLAND = [[19.75,72.69],[19.6,72.73],[19.45,72.75],[19.38,72.76],[19.33,72.79],[19.335,72.82],[19.325,72.86],[19.31,72.9],[19.31,72.945],[19.285,72.96],[19.265,72.975],[19.24,72.995],[19.2,73.005],[19.17,72.995],[19.14,72.988],[19.1,72.985],[19.075,72.995],[19.05,73],[19.03,73.015],[19,73.01],[18.985,72.99],[18.96,72.975],[18.955,72.945],[18.935,72.935],[18.9,72.925],[18.865,72.915],[18.855,72.935],[18.8,72.93],[18.76,72.89],[18.7,72.87],[18.64,72.865],[18.55,72.91],[18.4,72.92],[18.2,72.95],[18.2,74],[19.75,74]];
  const ISLETS = [[[18.972,72.928],[18.968,72.94],[18.957,72.938],[18.954,72.928],[18.964,72.922]]];
  const LAKES = [[[19.196,72.914],[19.193,72.924],[19.186,72.922],[19.184,72.913],[19.19,72.91]],[[19.158,72.904],[19.154,72.917],[19.147,72.913],[19.138,72.918],[19.136,72.908],[19.145,72.901],[19.15,72.896]],[[19.13,72.897],[19.131,72.909],[19.125,72.913],[19.121,72.904],[19.125,72.897]]];
  const MITHI = [[19.048,72.838],[19.052,72.852],[19.065,72.866],[19.083,72.872],[19.098,72.884],[19.118,72.893],[19.125,72.898]];
  const INDIA = [[74.3, 37], [76.8, 35.9], [78.9, 35.5], [80.2, 35.3], [79.2, 33], [78.8, 31.2], [80, 30.2], [81, 30.1], [80.1, 28.8], [81.8, 27.9], [84, 27.3], [86, 26.6], [88.1, 26.4], [88, 27.9], [88.8, 27.3], [89.8, 26.7], [92, 26.9], [92.1, 27.8], [94, 27], [95.5, 28.2], [97.3, 28.2], [96, 27.3], [95.2, 26], [94.5, 24], [93.4, 22.8], [92.6, 21.9], [92.3, 24.3], [91.5, 24.1], [91.2, 25.2], [90, 25.2], [89.8, 26], [89, 26.3], [88.4, 25.9], [88.3, 25], [88.9, 24.2], [88.7, 23], [89, 21.7], [87, 21.4], [86.5, 20.3], [85, 19.3], [84, 18.3], [82.3, 16.7], [80.3, 15.5], [80.2, 13.4], [79.8, 11.5], [79.9, 10.3], [78.9, 9.2], [77.5, 8.1], [76.5, 8.9], [75.8, 11], [74.8, 12.9], [74, 15], [73.4, 16.5], [72.9, 18.9], [72.8, 19.1], [72.7, 20.5], [72.9, 21.2], [72.5, 22.3], [72, 21], [70.5, 20.8], [69, 22.3], [68.2, 23.5], [68.8, 23.9], [70, 24.1], [70.5, 25.5], [70.2, 26.2], [70.1, 27.6], [71.6, 28], [72.9, 29], [74.4, 30.1], [74.6, 31.1], [74.5, 32], [75, 32.8]];
  const MAP_CITIES = [["Delhi", 77.2, 28.6], ["Mumbai", 72.88, 19.07], ["Kolkata", 88.36, 22.57], ["Chennai", 80.27, 13.08], ["Bengaluru", 77.59, 12.97], ["Hyderabad", 78.48, 17.39], ["Ahmedabad", 72.57, 23.03], ["Pune", 73.86, 18.52], ["Jaipur", 75.79, 26.91], ["Lucknow", 80.95, 26.85], ["Goa", 73.83, 15.5], ["Kochi", 76.27, 9.93]];
  const MX = (lon) => (lon - 67) * 10, MY = (lat) => (38 - lat) * 10;
  const NS = "http://www.w3.org/2000/svg", sv = (tag, at = {}, parent) => { const n = document.createElementNS(NS, tag); for (const k in at) n.setAttribute(k, at[k]); parent?.append(n); return n; };

  let onResize = null, resume = null; // resume: the Ask FUN question you left to look at an event
  // Going anywhere but the event and straight back to Ask FUN forgets it, so a #/search?q= link always shows its own question
  const hashPath = (u) => { const h = (u.includes("#") ? u.slice(u.indexOf("#")) : "").split("?")[0]; try { return decodeURIComponent(h); } catch { return h; } };
  addEventListener("hashchange", (e) => {
    if (!resume) return;
    const from = hashPath(e.oldURL), to = hashPath(e.newURL), ev = hashPath(resume.href);
    if (to !== ev && !(from === ev && to === "#/search")) resume = null;
  });
  function renderSearch(q0 = "") {
    document.title = "Ask FUN — PeanutButterJelly.fun";
    app.innerHTML = `<div class="fs" id="fs">
      <section class="fs-hero"><h1 class="cut">Ask FUN</h1><p class="sp-sub">the more you save, the more personal it gets</p>
        <div class="fs-rows">${ROWS.map((r) => `<div class="fs-row">${r.map((n) => `<button type="button" class="fd-idea" data-idea="${esc(IDEAS[n][1])}"><span class="e">${IDEAS[n][0]}</span>${esc(IDEAS[n][1])}</button>`).join("")}</div>`).join("")}</div></section>
      <div class="fs-map" id="fs-map"><svg id="fs-svg" role="img" aria-label="Map of Mumbai with your results pinned"></svg><button type="button" class="fs-x" id="fs-x" aria-label="New search">${ic("close", "1.2em")}</button></div>
      <section class="fs-sheet" id="fs-sheet"><i class="fs-grab"></i><div id="fd-res" class="as-thread" aria-live="polite"></div></section>
      <div class="fs-dock"><div class="fs-chips" id="fs-chips"></div>
        <form class="fd-ask" id="fd-ask"><input name="q" placeholder="Ask FUN anything" aria-label="Ask FUN anything" autocomplete="off" /><button type="submit" class="fd-go" aria-label="Ask FUN">${ic("arrow", "1.3em")}</button></form></div></div>`;
    const fs = app.querySelector("#fs"), form = app.querySelector("#fd-ask"), res = app.querySelector("#fd-res"), chipsBox = app.querySelector("#fs-chips"), mapEl = app.querySelector("#fs-map"), svg = app.querySelector("#fs-svg");

    // ----- the map: all of India, zooming in to wherever the pins are -----
    const pts = (list) => list.map(([lo, la]) => `${MX(lo).toFixed(2)} ${MY(la).toFixed(2)}`);
    const defs = sv("defs", {}, svg), gr = (id, stops, at) => { const g = sv("linearGradient", { id, ...at }, defs); stops.forEach(([o, c]) => sv("stop", { offset: o, "stop-color": c }, g)); };
    gr("fsPinBody", [[0, "#FF7A93"], [0.38, "#E02A55"], [0.7, "#C2184F"], [1, "#7A0F34"]], { x1: 0, y1: 0, x2: 1, y2: 1 });
    gr("fsPinRing", [[0, "#7A0F34"], [1, "#F0577F"]], { x1: 0, y1: 0, x2: 1, y2: 1 });
    sv("rect", { x: -2000, y: -2000, width: 6000, height: 6000, fill: "var(--sea)" }, svg);
    const wide = sv("g", { class: "fs-wide" }, svg), near = sv("g", { class: "fs-near" }, svg);
    const outline = sv("path", { class: "land", d: `M${pts(INDIA).join("L")}Z` }, wide);
    // The real state-by-state map (loaded in the background); the hand-drawn outline above shows until it arrives
    import("@svg-maps/india").then(({ default: m }) => {
      const g = sv("g", { class: "fs-states", transform: `translate(${MX(68.1)} ${MY(35.5)}) scale(${(MX(97.4) - MX(68.1)) / 612} ${(MY(6.75) - MY(35.5)) / 696})` });
      m.locations.filter((l) => l.id !== "an" && l.id !== "ld").forEach((l) => sv("path", { class: "land state", d: l.path }, g));
      wide.insertBefore(g, outline); outline.remove();
    }).catch(() => {});
    MAP_CITIES.forEach(([n, lo, la]) => { sv("circle", { cx: MX(lo), cy: MY(la), r: 0.9, fill: "var(--ink)", opacity: 0.55 }, wide); const left = ["Mumbai", "Goa", "Kochi", "Bengaluru", "Ahmedabad"].includes(n), t = sv("text", { x: MX(lo) + (left ? -2 : 2), y: MY(la) + 1, class: "fs-lbl", "text-anchor": left ? "end" : "start" }, wide); t.textContent = n; });
    // drawn in the full map's own style (soft thin edge), so zooming in feels like the same map
    const path = (list) => "M" + pts(list.map(([la, lo]) => [lo, la])).join("L");
    // a closed shape with its corners rounded off: curve through the middle of each side, so no point looks sharp
    const round = (list) => { const q = list.map(([la, lo]) => [MX(lo), MY(la)]), mid = (a, b) => `${((a[0] + b[0]) / 2).toFixed(3)} ${((a[1] + b[1]) / 2).toFixed(3)}`; return `M${mid(q.at(-1), q[0])}` + q.map((p, i) => `Q${p[0].toFixed(3)} ${p[1].toFixed(3)} ${mid(p, q[(i + 1) % q.length])}`).join("") + "Z"; };
    [MAINLAND, COAST, ...ISLETS].forEach((l) => sv("path", { class: "land state", d: round(l) }, near));
    sv("path", { class: "river", d: path(MITHI) }, near);
    LAKES.forEach((l) => sv("path", { class: "lake", d: round(l) }, near));
    // each area name sits on its own side of its spot so neighbours (Fort / Kala Ghoda / Colaba, Versova / Andheri) never pile up
    const SIDE = { Versova: [-1, 0.03], "Andheri West": [1, 0.03], "Bandra West": [1, 0.03], "Lower Parel": [1, 0.03], Fort: [1, -0.02], "Kala Ghoda": [-1, 0.04], Colaba: [1, 0.07], Powai: [1, 0.03] };
    const areaLbl = {};
    Object.entries(AREAS).forEach(([n, [la, lo]]) => { const [d, dy] = SIDE[n] || [1, 0.03], t = sv("text", { x: MX(lo) + d * 0.09, y: MY(la) + dy, class: "fs-lbl", "text-anchor": d < 0 ? "end" : "start" }, near); t.textContent = n; areaLbl[n] = t; });
    const pinLayer = sv("g", {}, svg);
    let view = [MX(82.8), MY(21.5), 320, 340], pins = [], raf = 0;
    const size = () => ({ w: mapEl.clientWidth || 600, h: mapEl.clientHeight || 300 });
    const fitView = (list) => {
      const { w, h } = size(), a = w / h; let bw, bh, cx, cy;
      if (!list.length) { bw = (MX(97.5) - MX(68)) * 1.06; bh = (MY(37.2) - MY(6)) * 1.12; cx = MX(82.8); cy = MY(21.9); }
      else {
        const xs = list.map((p) => p[0]), ys = list.map((p) => p[1]); bw = (Math.max(...xs) - Math.min(...xs)) * 1.5 + 1.2; bh = (Math.max(...ys) - Math.min(...ys)) * 1.5 + 1.8;
        cx = (Math.max(...xs) + Math.min(...xs)) / 2; cy = (Math.max(...ys) + Math.min(...ys)) / 2;
      }
      const vw = Math.max(bw, bh * a, list.length ? 5 : 0), vh = vw / a; return [cx, list.length ? cy - vh * 0.07 : cy, vw, vh]; // a little headroom so the tallest pin isn't clipped
    };
    const paint = (v) => {
      view = v; const { w } = size();
      svg.setAttribute("viewBox", `${v[0] - v[2] / 2} ${v[1] - v[3] / 2} ${v[2]} ${v[3]}`);
      svg.style.setProperty("--lbl", `${v[2] / 48}px`);
      wide.setAttribute("opacity", clamp01((v[2] - 14) / 40)); // the country fades out as you zoom into the city
      svg.classList.toggle("zoomed", v[2] < 14);
    };
    const clamp01 = (x) => Math.max(0, Math.min(1, x));
    const flyTo = (to) => {
      cancelAnimationFrame(raf); const from = view.slice(), t0 = performance.now(), dur = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1100;
      const step = (t) => {
        const p = dur ? Math.min(1, (t - t0) / dur) : 1, e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; // zoom evenly (in log), start and end gently
        const vw = Math.exp(Math.log(from[2]) + (Math.log(to[2]) - Math.log(from[2])) * e), r = to[3] / to[2];
        paint([from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e, vw, vw * r]); if (p < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    };
    const clearPins = () => { pins = []; layer?.clear(); Object.values(areaLbl).forEach((t) => t.removeAttribute("visibility")); };
    const addPins = (list, from = 1) => { list.forEach((e, i) => {
      const [la, lo] = AREAS[e.area] || [19.07, 72.84], dup = pins.filter((p) => p.e.area === e.area).length;
      const x = MX(lo) + dup * 0.17 - 0.08, y = MY(la) + dup * 0.12, n = from + i;
      pins.push({ e, x, y, n }); Object.entries(AREAS).forEach(([an, [ala, alo]]) => { if (Math.hypot(MX(alo) - x, MY(ala) - y) < 0.45) areaLbl[an]?.setAttribute("visibility", "hidden"); }); // names under or right beside a pin would pile up
    }); showPins(); };
    // The pins are real 3D objects drawn by one small WebGL canvas over the map (pin3d.js, loaded when the first pins are needed)
    let layer = null, layerReady = null;
    const pickPin = (n) => { const c = res.querySelector(`.fs-ev[data-n="${n}"]`); if (c) { c.scrollIntoView({ block: "center", behavior: "smooth" }); c.classList.add("flash"); setTimeout(() => c.classList.remove("flash"), 900); hiPin(n); } };
    const hiPin = (n) => layer?.hi(n);
    const showPins = () => {
      layerReady ||= import("./pin3d.js").then((m) => (layer = m.makePinLayer(mapEl, () => ({ x0: view[0] - view[2] / 2, y0: view[1] - view[3] / 2, vw: view[2], vh: view[3] }), { onPick: pickPin, onHover: hiPin }))).catch(() => null);
      layerReady.then((l) => l?.set(pins.map((p) => ({ n: p.n, x: p.x, y: p.y }))));
    };
    res.addEventListener("pointerover", (ev) => { const c = ev.target.closest(".fs-ev[data-n]"); if (c) hiPin(+c.dataset.n); });
    res.addEventListener("pointerleave", () => hiPin(0));
    // tapping a result opens the event; remember the question so Back brings the same answers
    res.addEventListener("click", (ev) => { const a = ev.target.closest("a.ev-go"); if (a) resume = { q: a.closest(".as-answer")?.dataset.q || asked, href: a.getAttribute("href") }; }); // the question whose answer was tapped
    app.querySelector("#fs-x").addEventListener("click", () => renderSearch());

    // ----- the thread -----
    let run = 0, shown = [], first = true, asked = ""; // a newer question cancels the older one
    const live = () => { if (!fs.classList.contains("live")) { fs.classList.add("live"); paint(fitView([])); } window.scrollTo({ top: 0 }); };
    const bot = () => { const d = document.createElement("div"); d.className = "as-bot"; res.append(d); return d; };
    const evBig = (e, n) => `<article class="fs-ev" data-n="${n}" data-t="${esc(e.title)}"><div class="fs-art" style="background:${PAPER[e.paper] || "var(--bread)"}"><span>${KIND[e.kind] || "✨"}</span><b>${n}</b></div>
      <div class="fs-info"><h3>${evGo(e)}</h3><em>${esc(e.category)}</em><small><span>${esc(e.area)}</span> · <span>${esc(e.price)}</span> · <span>${when(e)}</span> · <span>${esc(e.time)}</span></small></div>${rxBtn(e)}</article><p class="fs-blurb">${esc(e.blurb)}</p>`;
    const setChips = (events, q) => {
      const out = []; if (events[0]) out.push(`more ${events[0].category.toLowerCase()}`);
      out.push(/free/i.test(q) ? "date night under ₹1,000" : "something free to do"); out.push(/weekend/i.test(q) ? "this month" : "this weekend");
      chipsBox.innerHTML = out.slice(0, 2).map((t) => `<button type="button" class="fs-chip" data-idea="${esc(t)}">${esc(t)}</button>`).join("");
    };
    const stepsList = async (box, rows, id) => {
      const bar = document.createElement("div"); bar.className = "fs-prog"; bar.innerHTML = "<i></i>"; box.append(bar);
      const ul = document.createElement("ul"); ul.className = "as-steps"; box.append(ul); await sleep(120); bar.firstChild.style.width = "6%";
      for (let i = 0; i < rows.length; i++) {
        if (id !== run) return false;
        const [e, label, sub] = rows[i], li = document.createElement("li"); li.innerHTML = `<span class="e">${e}</span><span>${esc(label)}<small></small></span>`; ul.append(li);
        li.scrollIntoView({ block: "nearest", behavior: "smooth" }); await sleep(450);
        li.querySelector("small").textContent = "↳ " + sub; li.classList.add("done"); bar.firstChild.style.width = `${((i + 1) / rows.length) * 100}%`; await sleep(250);
      }
      if (id === run) { await sleep(150); bar.classList.add("end"); }
      return id === run;
    };
    const stepOut = async (q) => {
      const id = ++run, box = bot();
      if (!(await stepsList(box, [["🌐", "stepping outside PBJ to look for you", "asking my outside friend"]], id))) return;
      const r = await stepOutside(q); if (id !== run) return;
      const ans = document.createElement("div"); ans.className = "as-answer"; box.append(ans);
      if (!r.ok) { ans.innerHTML = `<p>${r.reason === "not-connected" ? "I can't step outside PBJ just yet, because my outside connection isn't switched on. Everything on PBJ is still here for you." : "I couldn't reach outside PBJ just now. Please try again in a bit."}</p>`; return; }
      ans.innerHTML = `<p class="as-tag">From outside PBJ. Not checked by us, so double-check before you go.</p><p>${esc(r.answer)}</p>${r.items.length ? `<div class="fd-results">${r.items.map((it) => `<a class="fd-ev as-out" href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener noreferrer"><span class="fd-thumb">${esc(String(it.title || "?").slice(0, 1))}</span><span class="fd-ev-t"><b>${esc(it.title || "")}</b><small>${esc(it.note || "")}</small></span></a>`).join("")}</div>` : ""}`;
    };
    const go = async (q, quiet = false) => {
      q = q.trim(); if (!q) return;
      const id = ++run; asked = q; live(); first = false;
      const me = document.createElement("div"); me.className = "as-me"; me.textContent = q; res.append(me); me.scrollIntoView({ block: "nearest", behavior: "smooth" });
      clearPins(); shown = []; const box = bot();
      const { events, picks } = lookUp(q, places()), mine = searchPicks(q, places()), ws = words(q), areas = [...new Set(events.map((e) => e.area))];
      const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
      const rows = [["🔎", `scanning ${plural(upcoming().length, "upcoming event")} on PBJ`, `${events.length} look like a match`], ["📍", areas.length ? `checking ${areas.slice(0, 3).join(", ")}` : "checking the neighbourhoods", `${plural(areas.length, "neighbourhood")} in play`], ["👀", `looking for ${ws.slice(0, 4).join(", ") || "anything fun"}`, `found ${plural(events.length, "event")}`], ["💛", "matching it with your saves", mine.length ? `${plural(mine.length, "pick")} of yours fit` : "nothing saved for this yet"]];
      if (!quiet && !(await stepsList(box, rows, id))) return;
      const ans = document.createElement("div"); ans.className = "as-answer fs-card"; ans.dataset.q = q; box.append(ans);
      if (events.length) {
        const main = events.length > 4 ? events.slice(0, 3) : events, rest = events.slice(main.length); shown = events.slice();
        ans.innerHTML = `<h2 class="fs-h">${esc(q)}</h2>${main.map((e, i) => evBig(e, i + 1)).join("")}
          <div class="fs-help"><span>Was this helpful?</span><button type="button" class="fs-th" data-th="up" aria-label="Yes">${ic("thumb", "1.4em")}</button><button type="button" class="fs-th dn" data-th="down" aria-label="No">${ic("thumb", "1.4em")}</button></div>
          ${rest.length ? `<details class="fs-more"><summary>${plural(rest.length, "more event")} we considered</summary><div class="fd-results">${rest.map((e, i) => evBig(e, main.length + i + 1)).join("")}</div></details>` : ""}
          <button type="button" class="btn fs-find" data-find>find more</button>`;
        addPins(events); flyTo(fitView(pins.map((p) => [p.x, p.y]))); setChips(events, q);
        ans.querySelectorAll("[data-th]").forEach((b) => b.addEventListener("click", () => { ans.querySelectorAll("[data-th]").forEach((x) => x.classList.toggle("on", x === b)); toast(b.dataset.th === "up" ? "Thanks!" : "Noted"); }));
        const find = ans.querySelector("[data-find]");
        if (!upcoming().some((x) => !shown.includes(x))) find.textContent = "look beyond PBJ"; // nothing left here, so the button goes further out
        find.addEventListener("click", () => {
          const more = upcoming().filter((x) => !shown.includes(x));
          if (!more.length) { find.disabled = true; stepOut(q); return; }
          const from = shown.length + 1; shown = shown.concat(more); find.insertAdjacentHTML("beforebegin", `<h2 class="fs-h">more fun around Mumbai</h2>${more.map((x, i) => evBig(x, from + i)).join("")}`);
          addPins(more, from); flyTo(fitView(pins.map((p) => [p.x, p.y]))); find.textContent = "look beyond PBJ";
        });
      } else if (picks.length) {
        ans.innerHTML = `<p>Nothing new on PBJ for that, but you have ${plural(picks.length, "pick")} that match.</p><div class="fd-results">${picks.map((p) => { const e = upcoming().find((x) => x.title === p.title) || PAST.find((x) => x.title === p.title); return e ? evRow(e) : `<div class="fd-ev"><span class="fd-thumb">${esc(p.title.slice(0, 1))}</span><span class="fd-ev-t"><b>${esc(p.title)}</b><em>${esc(LISTNAME[p.list] || "Saved")}</em><small>${esc(p.area)}</small></span><span></span></div>`; }).join("")}</div>`; setChips([], q);
      } else {
        ans.innerHTML = `<p>I couldn't find anything for “${esc(q)}” on PBJ yet. Would you like to try something else, or should I step out of the zone to fetch what you need?</p><div class="as-btns"><button type="button" class="btn small ghost" data-else>Try something else</button><button type="button" class="btn small" data-out>Step out of the zone</button></div>`;
        ans.querySelector("[data-else]").addEventListener("click", (e) => { e.currentTarget.parentElement.remove(); form.q.value = ""; form.q.focus(); });
        ans.querySelector("[data-out]").addEventListener("click", (e) => { e.currentTarget.parentElement.remove(); stepOut(q); });
        setChips([], q);
      }
      ans.scrollIntoView({ block: "start", behavior: "smooth" });
    };
    form.addEventListener("submit", (e) => { e.preventDefault(); const q = form.q.value; form.q.value = ""; go(q); });
    fs.addEventListener("click", (e) => { const b = e.target.closest("[data-idea]"); if (b) { form.q.value = ""; go(b.dataset.idea); } });
    // one resize listener at a time: a new search replaces the last one's
    if (onResize) removeEventListener("resize", onResize);
    onResize = () => { if (!fs.isConnected) { removeEventListener("resize", onResize); onResize = null; } else if (fs.classList.contains("live")) paint(fitView(pins.map((p) => [p.x, p.y]))); };
    addEventListener("resize", onResize);
    const back = resume && (!q0 || q0 === resume.q) ? resume : null; resume = null; // a question in the address always wins
    if (back) go(back.q, true).then(() => { const a = res.querySelector(`a.ev-go[href="${back.href}"]`); if (!a) return; const more = a.closest("details"); if (more) more.open = true; a.scrollIntoView({ block: "center" }); });
    else if (q0) go(q0);
  }

  /* ---------- Someone's profile (opens from any name or photo in the thread) ---------- */
  const ptab = {};
  function renderPerson(slug) {
    const h = "@" + slug, pe = personBy(h);
    if (!pe) { document.title = "Not found — PeanutButterJelly.fun"; app.innerHTML = `<a class="back" href="#/">← Back</a><section class="sp-card msg-empty"><h2>We couldn't find that person</h2><p class="sp-sub">They may have changed their handle.</p><a class="btn" href="#/">Back to the thread</a></section>`; return; }
    document.title = `${pe.name} — PeanutButterJelly.fun`;
    const hosted = hostedOf(pe), att = attendedOf(pe), up = hosted.filter((e) => !isPast(e)), past = hosted.filter(isPast);
    const posts = POSTS.filter((po) => po.by === h), view = ptab[h] || (posts.length ? "posts" : hosted.length ? "hosted" : "attended"), on = isF(h), plans = posts.filter((po) => po.plan);
    const sect = (t, rows) => rows.length ? `<h3 class="pe-h">${t}</h3><div class="fd-results">${rows.map(evRow).join("")}</div>` : "";
    app.innerHTML = `<a class="back" href="#/">← Back to the thread</a><div class="pe-cols"><div class="pe-left">
      <section class="sp-card sp-head pe-head"><div class="pe-av">${bread({ name: pe.name })}</div><div class="pe-info">
        <div class="sp-name"><h1 class="cut">${esc(pe.name)}</h1></div>
        <div class="sp-idrow"><p class="sp-handle">${esc(pe.handle)}</p>${bdg(pe.badge)}</div>
        <div class="sp-counts pe-counts"><div role="button" tabindex="0" data-count="hosted"><b>${hosted.length}</b><span>hosted</span></div><div role="button" tabindex="0" data-count="attended"><b>${att.length}</b><span>attended</span></div><div role="button" tabindex="0" data-count="followers"><b data-fc="${esc(h)}">${pe.followers + (on ? 1 : 0)}</b><span>followers</span></div><div role="button" tabindex="0" data-count="following"><b>${pe.following}</b><span>following</span></div></div>
        <p class="sp-bio">${esc(pe.bio)}</p><p class="sp-meta">${esc(pe.area)}, Mumbai · joined ${esc(pe.joined)}</p>
        <div class="pe-btns">${fBtn(h, "big")}</div></div></section></div><div class="pe-right">
      <div class="pe-seg" role="tablist"><button type="button" role="tab" class="${view === "posts" ? "on" : ""}" data-pt="posts" aria-selected="${view === "posts"}">Posts <b>${posts.length}</b></button><button type="button" role="tab" class="${view === "hosted" ? "on" : ""}" data-pt="hosted" aria-selected="${view === "hosted"}">Hosted <b>${hosted.length}</b></button><button type="button" role="tab" class="${view === "attended" ? "on" : ""}" data-pt="attended" aria-selected="${view === "attended"}">Attended <b>${att.length}</b></button></div>
      <div class="pe-list">${view === "posts"
        ? (posts.length ? `<div class="pe-posts">${thread(posts)}</div>` : `<div class="empty"><h2>No posts yet</h2><p>${esc(pe.name)} hasn't posted anything yet.</p></div>`)
        : view === "hosted"
        ? (hosted.length ? sect("Coming up", up) + sect("Past events", past) : `<div class="empty"><h2>No events hosted yet</h2><p>${esc(pe.name)} hasn't hosted anything yet. Check out what they went to.</p></div>`) + (plans.length ? `<h3 class="pe-h">Open plans</h3>${plans.map((po) => planCard(po)).join("")}` : "")
        : (att.length ? `<div class="fd-results">${att.map(evRow).join("")}</div>` : `<div class="empty"><h2>Nothing attended yet</h2><p>Events ${esc(pe.name)} goes to will show up here.</p></div>`)}</div></div></div>`;
    app.querySelectorAll("[data-pt]").forEach((b) => b.addEventListener("click", () => { ptab[h] = b.dataset.pt; renderPerson(slug); }));
    app.querySelectorAll(".pe-counts [data-count]").forEach((c) => {
      const go = () => { const w = c.dataset.count; if (w === "hosted" || w === "attended") { ptab[h] = w; renderPerson(slug); } else openFollowList(w, h, pe.name); };
      c.addEventListener("click", go); c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    });
  }

  // The "create a post" sheet, new or editing one of yours (edit = the saved post).
  const postSheet = (edit, onSaved) => openPost({ toast, places, writePlaces, newId, kinds: KINDS, cut: k.cut, avatar: () => bread(k.profile()), enhanceSelects, edit, onSaved: onSaved || (() => k.showPosts?.()) });

  /* ---------- "+" menu ---------- */
  function openPlus(done) {
    const rows = [["circlePlus", "add an event or gem", "post"]];
    const back = document.createElement("div"); back.className = "pl-back";
    back.innerHTML = `<div class="pl-sheet" role="menu">${rows.map(([i, t, a], n) => `<button type="button" role="menuitem" data-a="${esc(a)}" style="--n:${n}">${ic(i, "1.6em")}<span>${esc(t)}</span></button>`).join("")}</div>`;
    const close = () => { document.removeEventListener("keydown", onKey); back.classList.remove("show"); setTimeout(() => back.remove(), 220); done?.(); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    back.addEventListener("click", (e) => {
      const b = e.target.closest("[data-a]");
      if (b) { close(); if (b.dataset.a === "post") postSheet(); else toast(b.dataset.a); }
      else close();
    });
    document.body.append(back); requestAnimationFrame(() => back.classList.add("show"));
    return close;
  }

  wire(app);
  const ch = initChats({ ...k, ic, KINDS, PAPER, openPeople });
  const ev = initEvents({ ...k, ic, when, PAPER, KINDS, bdg, fBtn, places, writePlaces, ch });
  return { openFollowList, renderList, editPost: (po, done) => postSheet(po, done), renderFeed, renderSearch, renderPerson, renderMessages: ch.renderMessages, renderNotifications: ch.renderNotifications, renderChat: ch.renderChat, openPlus, ic, ev, ch };
}
