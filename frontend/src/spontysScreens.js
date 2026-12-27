// Spontys dashboard screens: For You feed, Search, Messages and the "+" menu (modelled on Corner's app, see INSPIRATION.md).
// The events come from src/eventsData.js (the same sample lineup as the Events tab). Hosts, lists and "what you missed" are built from them.
// Nothing is sent anywhere yet: saves, likes and follows are kept in this browser (localStorage).
import { fetchMyChatEvents, lastDayOf } from "./eventsStore.js";
import { openComments, commentsSection } from "./comments.js";
import { needVerified } from "./verify.js";
import { openPost, myPosts, TYPES, shortDate, postsLive, postsFor, morePosts, postNote, eventHref, openPhotos } from "./spontysPost.js";
import { EVENTS } from "./eventsData.js";
import { apiCall, currentSession } from "./auth.js";
import { upcoming, priceNum, lookUp, searchPicks, words, stepOutside, STEPS } from "./assistant.js";
import { PEOPLE, SAMPLE_HANDLES, ACCOUNT_TYPES, BADGES, BADGE_ORDER, POSTS, PAST, personBy, hostedOf, attendedOf, byRef, isPast, badgeOf, addPerson, joinedOn } from "./people.js";
import { initEvents } from "./spontysEvents.js";
import { picksLoaded, livePicks } from "./featured.js";
import { initChats } from "./spontysChats.js";
import { planState, planStates, requestPlan, chatIdForPlan, onChats as onChatChange } from "./chats.js";
import { PREFIX, read, write, evId, safeUrl, safeImg, findByKey, keyOf } from "./spontysStore.js";
import { rememberJoin } from "./joinFlow.js";
import { invitedBy, clearInvite, inviteLink } from "./invite.js";
import { boredSlice } from "./boredSlice.js";

const FOLLOW = PREFIX + "follow";
// browsers that visited before the sample people were removed may still follow them; forget those once
try { const f = read(FOLLOW, []); if (f.some((h) => SAMPLE_HANDLES.has(h))) write(FOLLOW, f.filter((h) => !SAMPLE_HANDLES.has(h))); } catch { /* storage blocked: nothing saved anyway */ }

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
const CITIES = [["Bengaluru","Karnataka","🌳"],["Delhi","Delhi","🏛️"],["Goa","Goa","🏖️"],["Mumbai","Maharashtra","🎬"],["Pune","Maharashtra","📚"]];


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
  const saved = (e) => places().some((x) => x.src === keyOf(e));
  const follows = () => read(FOLLOW, []);

  const invite = async () => {
    const url = inviteLink(account.session() ? k.profile().handle : ""); // your own link when you're signed in
    try { if (navigator.share) await navigator.share({ title: "PBJ", text: "Join me on PBJ: hidden gems around Mumbai", url }); else { await navigator.clipboard.writeText(url); toast("Link copied"); } } catch {}
  };

  // The one reaction button every event card has: shows your pick, opens the Love / Like / Curious tray
  const rxBtn = (e, cls = "") => { const r = reactions()[keyOf(e)]; return `<button type="button" class="fd-rx ${cls} ${r ? "on " + r : ""}" data-rx-open="${esc(keyOf(e))}" aria-haspopup="menu" aria-label="${r ? "Your pick: " + RX[r].label : "Love, like or be curious about this"}">${ic(r ? RX[r].icon : "heart", "1.5em")}</button>`; };
  // An event's name as a link to its page. The link stretches over the whole card, so a tap anywhere but the heart opens it.
  const evGo = (e) => `<a class="ev-go" href="#/e/${esc(evId(e))}">${esc(e.title)}</a>`;
  // One event card: little coloured tile, name, kind, area · price, and a save button (saves to "Want to go")
  // the cover photo when the host added one, else a coloured tile; a Sponty plan says so beside its kind
  const evThumb = (e, glyph) => (safeImg(e.photos?.[0]) ? `<span class="fd-thumb ph" style="background-image:url('${esc(safeImg(e.photos[0]))}')"></span>` : `<span class="fd-thumb" style="background:${PAPER[e.paper] || "var(--bread)"};color:${e.paper === "jam" || e.paper === "brown" ? "var(--cream)" : "var(--brown)"}">${glyph}</span>`);
  const evCat = (e) => `${e.type === "guestlist" ? '<span class="bd bd-type">Sponty</span> ' : ""}${esc(e.category)}`;
  const goneCovers = new Map(); // event id -> the cover of an event that has left the lineup ("" when it has none or the read failed)
  const goneWanted = new Set();
  const goneEnds = new Map(); // event id -> its last day, so a post's card is only marked past once the whole event is over
  const isOver = (id) => { const end = goneEnds.get(id); return !!end && end < new Date().toLocaleDateString("en-CA"); };
  const goneThumb = (id, glyph) => {
    const url = safeImg(goneCovers.get(id) || "");
    if (url) return `<span class="fd-thumb ph" style="background-image:url('${esc(url)}')"></span>`;
    if (!goneCovers.has(id)) {
      if (!goneWanted.size) setTimeout(readGoneCovers);
      goneWanted.add(id);
    }
    return `<span class="fd-thumb" data-gonecover="${esc(id)}" style="background:var(--bread);color:var(--brown)">${glyph}</span>`;
  };
  function readGoneCovers() {
    const ids = [...goneWanted];
    goneWanted.clear();
    ids.forEach((id) => goneCovers.set(id, ""));
    fetchMyChatEvents(ids).then((rows) => {
      // lastDayOf counts repeat dates, and gives "" for a postponed event, which is not past
      rows.forEach((r) => { goneCovers.set(r.id, r.images?.[0] || ""); goneEnds.set(r.id, lastDayOf(r)); });
      app.querySelectorAll("[data-gonepast]").forEach((el) => { el.hidden = !isOver(el.dataset.gonepast); });
      app.querySelectorAll("[data-gonecover]").forEach((el) => {
        const url = safeImg(goneCovers.get(el.dataset.gonecover) || "");
        if (url) { el.className = "fd-thumb ph"; el.removeAttribute("style"); el.style.backgroundImage = `url('${url}')`; el.textContent = ""; }
      });
    }).catch(() => {});
  }
  const evCard = (e) => `<div class="fd-ev" data-t="${esc(e.title)}">${evThumb(e, `${esc(e.title.slice(0, 1))}`)}
    <span class="fd-ev-t"><b>${evGo(e)}</b><em>${evCat(e)}</em><small>${esc(e.area)} · ${esc(e.price)} · ${when(e)}</small></span>
    ${rxBtn(e)}</div>`;
  /* ---------- People: badges, follow buttons, the thread ---------- */
  const KINDS = { music: "🎷", workshop: "🏺", comedy: "🎤", vinyl: "💿", film: "🎬", food: "🍜", art: "🎨", games: "🎲", outdoors: "🚲", market: "🛍️" };
  /** Brands, venues and communities show what they are beside the handle. People show nothing (that is the default). */
  const typePill = (t) => (ACCOUNT_TYPES[t] && t !== "person" ? `<span class="bd bd-type">${esc(ACCOUNT_TYPES[t].label)}</span>` : "");
  const bdg = (b) => (badgeOf(b) ? `<span class="bd bd-${badgeOf(b)}">${esc(BADGES[badgeOf(b)].label)}</span>` : "");
  const isF = (h) => follows().includes(h);
  const fBtn = (h, cls = "") => `<button type="button" class="th-follow ${cls} ${isF(h) ? "on" : ""}" data-f="${esc(h)}" aria-pressed="${isF(h)}">${isF(h) ? "Following" : "Follow"}</button>`;
  // A host's published event (src/realEvents.js): its photo if it has one, else the lineup's coloured tile
  const PLAN_TAG = '<span class="bd bd-type">Sponty plan</span>';
  const listedRow = (e) => `<a class="fd-ev pe-ev" href="#/e/${esc(evId(e))}">${evThumb(e, KINDS[e.kind] || "✨")}
    <span class="fd-ev-t"><b>${esc(e.title)}</b><em>${evCat(e)}</em><small>${esc(e.area)} · ${esc(e.price)} · ${when(e)}</small></span><span class="pe-tag">New</span></a>`;
  const pastRow = (e) => `<a class="fd-ev pe-ev" href="#/e/${esc(evId(e))}">${evThumb(e, KINDS[e.kind] || "✨")}
    <span class="fd-ev-t"><b>${esc(e.title)}</b><em>${e.type === "guestlist" ? `${PLAN_TAG} ` : ""}${esc(e.category)}</em><small><span class="ev-wide">${esc(e.area)} · ${esc(e.price)} · ${when(e)}${e.going ? ` · ${e.going} went` : ""}</span><span class="ev-slim">${when(e)} · ${esc(e.area)}</span></small><span class="ev-lbls">${e.type === "guestlist" ? PLAN_TAG : ""}<span class="pe-lbl">Past event</span></span></span><span class="pe-tag">Past event</span></a>`;
  /** One row for any event: the live ones can be saved with the heart, the past ones show how many went. */
  const evRow = (e) => (isPast(e) ? pastRow(e) : `<div class="fd-ev pe-ev">${evThumb(e, KINDS[e.kind] || "✨")}
    <span class="fd-ev-t"><b>${evGo(e)}</b><em>${evCat(e)}<span class="ev-up"> · coming up</span></em><small>${esc(e.area)} · ${esc(e.price)}<span class="ev-sep"> · </span><span class="ev-when">${when(e)}${e.time ? " · " + esc(e.time) : ""}</span></small></span>${rxBtn(e)}</div>`);
  // "I'm in" is a request: the planner accepts, and only then are you in the plan's group chat
  const planBtn = (po) => { const st = planState(po.id);
    return `<button type="button" class="btn small ${st === "none" ? "" : "ghost"}" data-in="${esc(po.id)}" data-st="${st}" aria-pressed="${st !== "none"}">${st === "accepted" ? "You're in ✓ Open chat" : st === "requested" ? "Requested · waiting" : "I'm in"}</button>`; };
  const planCard = (po) => { const acc = planState(po.id) === "accepted", left = Math.max(0, po.plan.spots - (acc ? 1 : 0));
    return `<div class="th-plan"><a class="th-plan-t" href="#/plan/${esc(po.id)}"><b>${esc(po.plan.title)}</b><small>${esc(po.plan.when)} · ${esc(po.plan.area)}</small><small>Free · <span data-left="${esc(po.id)}">${left}</span> spot${left === 1 ? "" : "s"} left</small></a>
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
    const ev = po.ev ? byRef(po.ev) : null, past = po.past ? byRef(po.past) : null;
    const go = ev || past;
    return `<article class="fd-post th-post"${go ? ` data-go="#/e/${esc(evId(go))}"` : ""}><a class="fd-av th-av" href="#/u/${esc(pe.handle.slice(1))}" aria-label="${esc(pe.name)}'s profile">${bread({ name: pe.name, photo: pe.photo })}</a><div class="fd-body">
      <header class="th-head"><span class="th-who"><a class="th-name" href="#/u/${esc(pe.handle.slice(1))}">${esc(pe.name)}</a><small>${esc(pe.handle)} · ${esc(po.ago)}</small></span>${fBtn(pe.handle)}</header>${bdg(pe.badge)}
      <p class="fd-text">${esc(po.text)}</p>${ev ? evCard(ev) : ""}${past ? pastRow(past) : ""}${po.plan ? planCard(po) : ""}
      <div class="fd-acts">${postBtn("post:" + po.id, pe.name + "'s post")}</div></div></article>`;
  };
  const thread = (list) => list.map(threadPost).join("");
  // Tapping a post goes to the event it talks about; a post without one opens its comments
  app.addEventListener("click", (e) => {
    const post = e.target.closest(".th-post");
    if (!post || e.defaultPrevented || e.target.closest("a, button, input, textarea, summary, [role=button], .th-plan") || String(getSelection())) return;
    const go = post.dataset.go || "";
    if (go.startsWith("#")) location.hash = go; else if (go.startsWith("/e/")) location.href = go; else post.querySelector(".fd-cmt")?.click();
  });
  /** A post made with "+" > add an event or gem, laid out like the sample thread: one kept in this browser (yours), or a real one from
   *  the server (anyone's, with who wrote it). */
  const agoOf = (t) => { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 1 ? "just now" : m < 60 ? m + "m" : m < 1440 ? Math.round(m / 60) + "h" : Math.round(m / 1440) + "d"; };
  const RATE = { fav: "😍 Loved it!", rec: "👍 Worth it!", ok: "🤷 Not for me" };
  // Tap a profile photo to see it large, the same viewer as on your own profile
  const zoomable = (pic, photo, name) => (safeImg(photo) ? `<button type="button" class="sp-zoom" data-zoom="${esc(safeImg(photo))}" data-zname="${esc(name)}" aria-label="View photo larger">${pic}</button>` : pic);
  document.addEventListener("click", (e) => { const b = e.target.closest?.(".gl-open"); if (!b) return; const all = [...b.parentElement.querySelectorAll(".gl-open img")]; openPhotos(all.map((x) => x.src), all.indexOf(b.querySelector("img")), "Gallery photo"); });
  const bindZoom = () => app.querySelectorAll("[data-zoom]").forEach((b) => b.addEventListener("click", () => openPhotos([b.dataset.zoom], 0, `${b.dataset.zname}'s profile photo`)));
  const authorPic = (by) => bread({ name: by.full_name || by.handle || "?", photo: by.avatar_url });
  const ownPost = (po) => {
    const me = k.profile(), t = TYPES[po.type] || TYPES.went, real = !!po.server, by = po.by || {};
    const mine = real ? po.mine : true, name = real ? by.full_name || by.handle || "Someone" : me.name || "You";
    const handle = real ? "@" + by.handle : "@" + ((me.handle || me.name || "you").toLowerCase().replace(/[^a-z0-9_.]/g, "") || "you");
    const home = mine ? "#/profile" : `#/u/${encodeURIComponent(by.handle || "")}`;
    // the event it points at: a real event from the server (its screen when the lineup has it), or a lineup or sample event by name
    const real_ev = real && po.event ? EVENTS.find((e) => e.eventId === po.event.id) : null;
    const local = real ? null : findByKey(po.refId || po.ref); // a post kept in this browser
    const ev = real ? (real_ev && !isPast(real_ev) ? real_ev : null) : local && !isPast(local) ? local : null;
    const past = real ? (real_ev && isPast(real_ev) ? real_ev : null) : !ev && po.ref ? PAST.find((e) => e.title === po.ref) : null;
    const meta = [po.area, po.when ? shortDate(po.when) : po.event?.day ? shortDate(po.event.day) : "", po.spots ? po.spots + " spots" : ""].filter(Boolean).join(" · ");
    const card = ev ? evCard(ev) : past ? pastRow(past)
      : real && po.event ? `<a class="fd-ev" href="${esc(eventHref(po.event))}">${goneThumb(po.event.id, t.em)}<span class="fd-ev-t"><b>${esc(po.event.title || po.title)}</b><em>${po.type === "plan" ? '<span class="bd bd-type">Sponty plan</span>' : "Event"}</em><small>${esc(meta)}</small></span><span class="pe-tag" data-gonepast="${esc(po.event.id)}"${isOver(po.event.id) ? "" : " hidden"}>Past event</span></a>`
      : `<${po.type === "plan" ? `a href="${po.eventId ? "#/e/db-" + esc(po.eventId) : "#/plan/" + esc(po.id)}"` : "div"} class="fd-ev"><span class="fd-thumb" style="background:var(--bread);color:var(--brown)">${t.em}</span><span class="fd-ev-t"><b>${esc(po.title)}</b><em>${po.type === "plan" ? '<span class="bd bd-type">Sponty plan</span>' : esc(t.label)}</em><small>${esc(meta)}</small></span><span></span></${po.type === "plan" ? "a" : "div"}>`;
    const tags = [RATE[po.rate], ...(po.vibes || []), ...(po.tags?.length ? po.tags : po.buddy ? ["👯 Looking for a buddy"] : [])].filter(Boolean);
    const go = ev || past ? `#/e/${evId(ev || past)}` : real && po.event ? eventHref(po.event) : "";
    const link = po.link && safeUrl(po.link) !== "#" ? safeUrl(po.link) : "";
    const side = !real && !postsLive() ? `<span class="th-you">Only you for now</span>` : !mine && by.handle ? fBtn("@" + by.handle) : "";
    return `<article class="fd-post th-post th-own"${real ? ` id="post-${esc(po.id)}"` : ""}${go ? ` data-go="${esc(go)}"` : ""}><a class="fd-av th-av" href="${esc(home)}" aria-label="${esc(mine ? "Your profile" : name + "'s profile")}">${real ? authorPic(by) : bread(me)}</a><div class="fd-body">
      <header class="th-head"><span class="th-who"><a class="th-name" href="${esc(home)}">${esc(name)}</a><small>${esc(handle)} · ${esc(agoOf(po.at))}</small></span>${side}</header>${bdg(real ? by.badge : me.badge)}
      ${postNote(po)}${po.type === "plan" ? "" : `<p class="th-type">${t.em} ${esc(t.label)}</p>`}${po.text ? `<p class="fd-text">${esc(po.text)}</p>` : ""}
      ${po.photos?.length ? `<div class="mp-photos n${po.photos.length}">${po.photos.map((u) => (safeImg(u) ? `<img src="${esc(safeImg(u))}" alt="" loading="lazy" tabindex="0" role="button" aria-label="View photo larger" />` : "")).join("")}</div>` : ""}
      ${tags.length ? `<div class="po-chips mp-tags">${tags.map((x) => `<span class="po-chip">${esc(x)}</span>`).join("")}</div>` : ""}
      ${card}${link ? `<a class="mp-link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Open link ↗</a>` : ""}
      <div class="fd-acts">${real ? postBtn(po.key, mine ? "Your post" : name + "'s post") : ownBtn(po.id)}${real && !mine ? `<button type="button" class="fd-rep" data-report-post="${esc(po.id)}">Report</button>` : ""}</div></div></article>`;
  };
  /** A post's category comes from the event it is about (found by its name), never from who posted it. A Sponty plan post is a Sponty plan. */
  const typeOfPost = (po) => (po.plan || po.type === "plan" ? "guestlist" : (findByKey(po.event ? "db-" + po.event.id : po.refId || po.ev || po.ref) || {}).type || "");
  const mineFeed = (keep = () => true) => myPosts().filter(keep).map(ownPost).join("");
  /** Real posts for a feed: what the server sent (null while it loads), shown with your posts still kept on this device on top. */
  const realPosts = (feed) => postsFor(feed);
  const signInCard = (what) => `<section class="sp-card fd-signin"><h2>${esc(what)}</h2><p class="sp-sub">Sign in to see what people around Mumbai are posting, and share your own hidden gems.</p><button type="button" class="btn small" data-signin-posts>Sign in</button></section>`;
  const moreBtn = (feed, c) => (c?.next ? `<button type="button" class="btn small ghost fd-more" data-more-posts="${esc(feed)}">More posts</button>` : "");
  /** For you's thread with the server: everyone's posts, newest first (your posts still kept only on this device go on top). */
  const feedBlock = ({ c, list }, signed, chip) => {
    if (!signed) return `<div class="fd-feed a">${signInCard("See what Mumbai is posting")}</div>`;
    const local = chip ? "" : mineFeed();
    if (!c) return `<div class="fd-feed a">${local}<p class="sp-sub fd-empty">Loading posts…</p></div>`;
    const items = list.map(ownPost);
    if (!items.length && !local) return `<div class="fd-feed a">${c.failed || chip ? (c.failed ? `<p class="sp-sub fd-empty">Couldn't load posts. Check your connection and try again.</p>` : boredSlice("Nothing matches yet", "Try another tag.", "bs-fill")) : boredSlice("All quiet in Mumbai", "Got a hidden gem? Tap + and share it.", "bs-fill")}</div>`;
    return `<div class="fd-feed a">${local}${items.slice(0, 3).join("")}</div><div class="fd-feed b">${items.slice(3).join("")}${moreBtn("foryou", c)}</div>`;
  };
  /** Report a real post to the PBJ team (the back office's Reports list). */
  const REPORT_WHY = ["Spam or scam", "Hurtful or hateful", "Fake or misleading", "Something else"];
  function reportPost(id) {
    const back = document.createElement("div"); back.className = "wd-back";
    back.innerHTML = `<form class="wd-card" role="dialog" aria-modal="true" aria-label="Report this post"><h2>Report this post</h2><p class="sp-sub">Tell PBJ what's wrong. The person won't be told who reported.</p>
      <fieldset class="ch-reasons"><legend class="hs-sr">Reason</legend>${REPORT_WHY.map((r, i) => `<label class="ch-reason"><input type="radio" name="r" value="${esc(r)}" ${i === 0 ? "checked" : ""} /> ${esc(r)}</label>`).join("")}</fieldset>
      <textarea name="n" maxlength="300" placeholder="Anything else we should know? (optional)" aria-label="More details"></textarea>
      <div class="wd-btns"><button type="button" class="btn small ghost" data-cancel>Cancel</button><button type="submit" class="btn small">Send report</button></div></form>`;
    document.body.append(back);
    const close = () => { document.removeEventListener("keydown", onKey); back.classList.remove("show"); setTimeout(() => back.remove(), 200); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    back.addEventListener("click", (e) => { if (e.target === back || e.target.closest("[data-cancel]")) close(); });
    back.querySelector("form").addEventListener("submit", async (e) => {
      e.preventDefault(); const f = e.target; close();
      try {
        const s = await currentSession(); if (!s) throw new Error("signed-out");
        await apiCall(s, "/api/reports", { method: "POST", body: { target_kind: "post", target_id: id, reason: f.r.value, note: f.n.value.trim().slice(0, 1000) || null } });
        toast("Report sent");
      } catch (err) { toast(err?.status === 429 ? "You've sent a lot of reports today. Our team will look at them; try again tomorrow." : "We couldn't send that report. Please try again in a bit."); }
    });
    requestAnimationFrame(() => { back.classList.add("show"); back.querySelector("button[type=submit]").focus({ preventScroll: true }); });
  }

  /** People you don't follow yet, a mix of every badge so hosts, planners and regulars all get a look in. */
  // "People to follow": real members ranked by the server (trending, plus people close to your own likes, saves, plans and follows).
  // When the server can't be reached, the strip is simply empty (there are no sample people any more).
  let realPeople = null, peopleLoading = false;
  let suggesting = Promise.resolve();
  const loadSuggested = () => {
    const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, ""); if (!base || peopleLoading) return suggesting;
    peopleLoading = true;
    const go = currentSession().catch(() => null).then((s) => (s ? apiCall(s, "/api/suggested-people?limit=12") : fetch(base + "/api/suggested-people?limit=12").then((r) => (r.ok ? r.json() : Promise.reject(r)))));
    return (suggesting = go.then((r) => { realPeople = (r.people || []).map((h) => Object.assign(addPerson(h), { reason: h.reason })).filter(Boolean); if (/^(#\/?(feed)?|)$/.test(location.hash)) renderFeed(); })
      .catch(() => {}).finally(() => { peopleLoading = false; }));
  };
  /** Whoever's invite link brought you here goes first, until you follow them. */
  const suggest = (n) => {
    const v = invitedBy();
    if (v && (isF("@" + v.h) || v.h === String(k.profile().handle || "").toLowerCase())) clearInvite();
    const list = others(n), mine = invitedBy();
    if (!mine) return list;
    return [{ handle: "@" + mine.h, name: mine.name, badge: mine.badge, reason: "Invited you", followers: 0 }, ...list.filter((pe) => pe.handle.toLowerCase() !== "@" + mine.h)].slice(0, n);
  };
  const others = (n) => {
    if (realPeople === null) loadSuggested();
    if (realPeople) return realPeople.filter((pe) => !isF(pe.handle)).slice(0, n); // the server answered: real people only, even if that is nobody yet
 const left = BADGE_ORDER.map((b) => PEOPLE.filter((pe) => pe.badge === b && !isF(pe.handle))), out = []; for (let i = 0; out.length < n && left.some((l) => l[i]); i++) left.forEach((l) => { if (l[i] && out.length < n) out.push(l[i]); }); return out; };
  const peopleStrip = (list) => `<div class="th-strip">${list.map((pe) => { const n = hostedOf(pe).length; return `<div class="th-card"><a class="th-cav" href="#/u/${esc(pe.handle.slice(1))}">${bread({ name: pe.name, photo: pe.photo })}</a><a class="th-cname" href="#/u/${esc(pe.handle.slice(1))}">${esc(pe.name)}</a>${bdg(pe.badge)}<small>${pe.reason ? esc(pe.reason) : `${pe.followers.toLocaleString("en-IN")} followers${n ? ` · ${n} hosted` : ""}`}</small>${fBtn(pe.handle)}</div>`; }).join("")}</div>`;

  // The Love / Like / Curious tray
  let tray = null;
  const closeTray = () => { tray?.remove(); tray = null; };
  const syncRx = (key) => {
    const r = reactions()[key];
    document.querySelectorAll(`[data-rx-open="${CSS.escape(key)}"]`).forEach((b) => {
      b.className = b.className.replace(/\b(on|love|like|curious)\b/g, "").replace(/\s+/g, " ").trim() + (r ? " on " + r : "");
      b.innerHTML = ic(r ? RX[r].icon : "heart", "1.5em");
      b.setAttribute("aria-label", r ? "Your pick: " + RX[r].label : "Love, like or be curious about this");
    });
  };
  const setReaction = (key, r) => {
    const e = findByKey(key); if (!e) return;
    const cur = reactions()[key]; let list = places().filter((x) => x.src !== key);
    if (cur !== r) list = [{ id: newId(), title: e.title, area: e.area, list: RX[r].list, src: key }, ...list];
    if (!writePlaces(list)) return; // couldn't save, and writePlaces already said so
    toast(cur === r ? "Removed your pick" : RX[r].done); syncRx(key);
  };
  const openTray = (btn) => {
    closeTray();
    const key = btn.dataset.rxOpen, cur = reactions()[key];
    tray = document.createElement("div"); tray.className = "rx-tray"; tray.dataset.for = key; tray.setAttribute("role", "menu");
    tray.innerHTML = Object.entries(RX).map(([id, x]) => `<button type="button" role="menuitem" data-rx="${id}" class="${cur === id ? "on" : ""}">${ic(x.icon, "1.4em")}<span>${x.label}</span></button>`).join("");
    document.body.append(tray);
    const r = btn.getBoundingClientRect(), h = tray.offsetHeight, room = innerHeight - 110; // keep clear of the bottom bar
    tray.style.right = Math.max(8, innerWidth - r.right) + "px";
    if (r.bottom + h + 12 > room && r.top > h + 12) tray.style.bottom = innerHeight - r.top + 8 + "px"; else tray.style.top = r.bottom + 8 + "px";
    tray.addEventListener("click", (ev) => { const c = ev.target.closest("[data-rx]"); if (!c) return; setReaction(key, c.dataset.rx); closeTray(); });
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
        // withdrawing a request needs nothing; joining needs an account with a name (and a verified identity when that's on)
        if (st === "requested") { go(); return; }
        if (account.configured() && !account.isSignedIn()) { rememberJoin({ post: id, hash: "#/plan/" + id }); account.openSheet("Sign in to join this plan. We'll bring you right back."); return; }
        if (account.isSignedIn() && !k.profile().name) { rememberJoin({ post: id, hash: "#/plan/" + id }); toast("First, tell people who you are"); location.hash = "#/edit"; return; }
        needVerified("join").then((ok) => { if (ok) go(); });
        return; }
      const cm = ev.target.closest(".fd-cmt"); if (cm) {
        ev.preventDefault();
        let key = cm.dataset.cm;
        if (!key && cm.dataset.cmown) { const uid = account.session()?.user.id; if (!uid) { toast("Sign in to comment on your posts"); account.openSheet(); return; } key = `mine:${uid}:${cm.dataset.cmown}`; }
        openComments(key, cm.dataset.title || "this event", account, cm.getAttribute("href"), k.cut); return;
      } // the comments open in a window, right here
      const rp = ev.target.closest("[data-report-post]"); if (rp) { reportPost(rp.dataset.reportPost); return; }
      if (ev.target.closest("[data-signin-posts]")) { account.openSheet(); return; }
      const mp = ev.target.closest("[data-more-posts]"); if (mp) { mp.disabled = true; mp.textContent = "Loading…"; morePosts(mp.dataset.morePosts); return; }
      const so = ev.target.closest("[data-soon]"); if (so) { toast(so.dataset.soon); return; }
      const bp = ev.target.closest("[data-back-people]"); if (bp) { ev.preventDefault(); const to = fromFind; resumeQ = fromFindQ; fromFind = null; location.hash = to; setTimeout(openPeople, 60); return; }
      if (ev.target.closest("[data-people]")) { openPeople(); return; }
      if (ev.target.closest("[data-invite]")) invite();
    });
  };

  /* Opening a profile from Find people remembers where you were, so Back reopens the list instead of dropping you on the thread. */
  let fromFind = null, fromFindQ = "", resumeQ = "";
  window.addEventListener("hashchange", () => { if (fromFind && !location.hash.startsWith("#/u/")) fromFind = null; });
  const backLink = (fallback) => fromFind ? `<a class="back" href="${esc(fromFind)}" data-back-people>← Back to find people</a>` : `<a class="back" href="#/">${fallback}</a>`;
  /* ---------- Find people (the person+ button on Messages) ---------- */
  function openPeople() {
    const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
    const back = document.createElement("div"); back.className = "pp-back";
    back.innerHTML = `<div class="pp-card" role="dialog" aria-modal="true" aria-label="Find people"><h2 class="pp-title cut">Find people</h2><button type="button" class="pp-x" aria-label="Close">${ic("close", "1.6em")}</button>
      <div class="pp-list" aria-live="polite"></div>
      <label class="pp-bar"><input type="search" placeholder="Search by name or @handle" aria-label="Search people by name" autocomplete="off" maxlength="60" /></label></div>`;
    document.body.append(back);
    let letters = k.cut ? k.cut(back) : []; // the title is cut like the site's headlines
    const list = back.querySelector(".pp-list"), input = back.querySelector("input");
    const row = (p) => { const on = isF(p.handle); return `<div class="pp-row"><a class="pp-av" href="#/u/${esc(p.handle.slice(1))}" data-close>${bread({ name: p.name, photo: p.photo })}</a><a class="pp-who" href="#/u/${esc(p.handle.slice(1))}" data-close><b>${esc(p.name)}</b><small>${esc(p.handle)}</small>${p.private ? `<small class="pp-role">Private account</small>` : badgeOf(p.badge) ? `<small class="pp-role">${esc(BADGES[badgeOf(p.badge)].label)}</small>` : ""}</a><button type="button" class="pp-follow ${on ? "on" : ""}" data-h="${esc(p.handle)}" aria-pressed="${on}">${on ? "Following" : "Follow"}</button></div>`; };
    const tag = (t) => `<p class="pp-tag">${esc(t)}</p>`;
    const inviteBtn = `<p class="pp-invite"><button type="button" class="btn small" data-invite>Invite your friends</button></p>`;
    const show = (head, people) => { const none = head === "No one by that name yet."; list.innerHTML = (none ? boredSlice("No one by that name", "Check the spelling, or invite them.", "bs-sm") : head ? tag(head) : "") + people.map(row).join("") + inviteBtn; list.classList.toggle("pp-mid", none && !people.length); };
    const known = () => PEOPLE.map((pe) => ({ name: pe.name, handle: pe.handle, badge: pe.badge, photo: pe.photo }));
    // Before a search: the people suggested to you. With the server: the answer is everyone it knows, not only the ones seen on this visit.
    const start = () => show("Find your friends, and their friends, and everyone else!", (base ? realPeople || [] : known()));
    let asked = 0, wait = 0; // only the newest search may draw
    const paint = (q) => {
      clearTimeout(wait);
      const n = ++asked, t = q.trim().replace(/^@/, "").toLowerCase();
      if (!base) { // a copy of the site without the server: only the people this visit already knows
        const hits = known().filter((p) => p.name.toLowerCase().includes(t) || p.handle.toLowerCase().includes(t));
        return t && !hits.length ? show("No one by that name yet.", []) : t ? show("", hits) : start();
      }
      if (t.length < 2) return start();
      wait = setTimeout(() => {
        list.innerHTML = tag("Searching…");
        currentSession().catch(() => null)
          .then((s) => (s ? apiCall(s, `/api/people?q=${encodeURIComponent(t)}`) : fetch(`${base}/api/people?q=${encodeURIComponent(t)}`).then((r) => (r.ok ? r.json() : Promise.reject(r)))))
          .then((r) => { if (n !== asked || !back.isConnected) return; const hits = (r.people || []).map((h) => ({ name: h.full_name || h.handle, handle: "@" + h.handle, badge: h.badge, private: h.private, photo: h.avatar_url })); show(hits.length ? "" : "No one by that name yet.", hits); })
          .catch(() => { if (n === asked && back.isConnected) show("Couldn't search just now. Check your connection and try again.", []); });
      }, 250);
    };
    paint("");
    if (resumeQ) { input.value = resumeQ; resumeQ = ""; paint(input.value); } // coming back from a profile: your search is still there
    if (base && realPeople === null) loadSuggested().then(() => { if (back.isConnected && input.value.trim().length < 2) start(); });
    input.addEventListener("input", () => paint(input.value));
    list.addEventListener("click", (e) => {
      if (e.target.closest("[data-invite]")) return void invite();
      if (e.target.closest("[data-close]")) { if (e.target.closest("a[href^=\"#/u/\"]")) fromFind = location.hash; fromFindQ = input.value; close(); return; }
      const b = e.target.closest("[data-h]"); if (!b) return;
      const set = new Set(follows()); set.has(b.dataset.h) ? set.delete(b.dataset.h) : set.add(b.dataset.h); write(FOLLOW, [...set]);
      const on = set.has(b.dataset.h); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); b.textContent = on ? "Following" : "Follow";
    });
    const close = () => { clearTimeout(wait); document.removeEventListener("keydown", onKey); back.classList.remove("show"); setTimeout(() => { letters.forEach((l) => l.dispose()); back.remove(); }, 200); };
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
    const list = back.querySelector(".pp-list"), say = (t) => { const none = /^(No |Not )/.test(t); list.classList.toggle("pp-mid", none); list.innerHTML = none ? boredSlice(t.replace(/\.$/, ""), "", "bs-sm") + `<p class="pp-invite"><button type="button" class="btn small" data-people>Find people</button></p>` : `<p class="pp-tag">${esc(t)}</p>`; };
    const close = () => { document.removeEventListener("keydown", onKey); back.classList.remove("show"); setTimeout(() => { letters.forEach((l) => l.dispose()); back.remove(); }, 200); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    back.querySelector(".pp-x").addEventListener("click", close);
    list.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) close(); if (e.target.closest("[data-people]")) { e.stopPropagation(); close(); openPeople(); } });
    requestAnimationFrame(() => back.classList.add("show"));
    const s = k.account.session();
    const row = (p) => { const who = `<b>${esc(p.full_name || p.handle)}</b><small>@${esc(p.handle)}</small>`;
      return `<div class="pp-row"><span class="pp-av">${bread({ name: p.full_name || p.handle, photo: p.avatar_url })}</span><a class="pp-who" href="#/u/${esc(p.handle)}" data-close>${who}</a><span></span></div>`; };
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
    if (!s) say("Sign in to see this list.");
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
  const CHIPS = [["new", "var(--bread)"], ["trending", "var(--pop)"], ["exclusive", "var(--crust)", "PBJ select"], ["sponty", "var(--strawberry)"], ["listed", "var(--brown)", "just listed"]];
  let chip = null, tab = "foryou";
  // "Don't miss these" cards you swiped away stay away on this device (for 30 days, then the list tidies itself)
  const GONE = PREFIX + "missed-gone", goneFresh = () => Object.fromEntries(Object.entries(read(GONE, {})).filter(([, t]) => Date.now() - t < 30 * 864e5));
  const missedGone = { has: (title) => title in goneFresh(), add: (title) => write(GONE, { ...goneFresh(), [title]: Date.now() }) };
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
  /** "Don't miss these": PBJ's picks when they are known (nothing if there are none), else the first sample events. */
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
  const SHOW_LISTS = false; // "Lists for you" is switched off until we choose to bring it in (2nd wave: made for each person)
  const listsBlock = () => {
    if (!SHOW_LISTS) return "";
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
      ${evs.length ? `<div class="fd-results">${evs.map(evRow).join("")}</div>` : boredSlice("Nothing here right now", "New events are added all the time.", "bs-fill")}`;
    k.cut?.(app); // taps are already handled: wire(app) is called once, below
  }

  // The Friends tab: what real people you follow did lately (hosting, going, commenting), from the server
  let friendsFeed = null, friendsLoading = false;
  const loadFriends = () => {
    if (friendsLoading) return; friendsLoading = true;
    currentSession().catch(() => null).then((s) => (s ? apiCall(s, "/api/me/friends-feed") : { items: [] }))
      .then((r) => { friendsFeed = r.items || []; if (tab === "friends" && /^(#\/?(feed)?|)$/.test(location.hash)) renderFeed(); })
      .catch(() => {}).finally(() => { friendsLoading = false; });
  };
  addEventListener("pbj-activity-pulled", () => { friendsFeed = null; }); // follows changed: ask again next time
  const VERB = { hosting: (t) => (t === "guestlist" ? "is planning a Sponty" : "is hosting"), went: () => "went to", comment: () => "commented on" };
  // "5 minutes ago", "3 hours ago", "1 day ago", "2 weeks ago": counted down, so it never claims more time than has passed
  const frAgo = (at) => { const m = Math.max(0, (Date.now() - Date.parse(at)) / 6e4); const [n, u] = m < 1 ? [0, ""] : m < 60 ? [Math.floor(m), "minute"] : m < 1440 ? [Math.floor(m / 60), "hour"] : m < 10080 ? [Math.floor(m / 1440), "day"] : [Math.floor(m / 10080), "week"];
    return n ? `${n} ${u}${n === 1 ? "" : "s"} ago` : "just now"; };
  // Friends tab, option D: a row of friend bubbles (who did something lately), then one row per friend summing up what they did.
  // Tap a bubble to see only that friend (tap again for everyone); tap a row to open its list of events.
  let frSel = null, frAuto = false; const frOpen = new Set();
  const NOUN = { hosting: ["event", "events", "hosting"], plan: ["Sponty", "Spontys", "planning"], went: ["event", "events", "went to"], comment: ["comment", "comments", ""] };
  const kindOf = (it) => (it.kind === "hosting" && it.type === "guestlist" ? "plan" : it.kind);
  const summary = (items) => {
    const n = {}; items.forEach((it) => { const k = kindOf(it); n[k] = (n[k] || 0) + 1; });
    const part = (k) => { const c = n[k]; if (!c) return ""; const [one, many, verb] = NOUN[k];
      return k === "comment" ? `${c} ${c === 1 ? one : many}` : k === "went" ? `went to ${c === 1 ? items.find((i) => i.kind === "went").title : c + " " + many}` : c === 1 ? `${verb} ${items.find((i) => kindOf(i) === k).title}` : `${verb} ${c} ${many}`; };
    return ["plan", "hosting", "went", "comment"].map(part).filter(Boolean).join(" · ");
  };
  const friendGroups = () => {
    const by = new Map();
    (friendsFeed || []).forEach((it) => { if (!by.has(it.handle)) by.set(it.handle, { handle: it.handle, name: it.full_name || it.handle, photo: it.avatar_url, items: [] }); by.get(it.handle).items.push(it); });
    return [...by.values()]; // already newest first, so friends come in order of their latest activity
  };
  const frWhen = (it) => [it.starts_on ? new Date(it.starts_on + "T00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }).replace(",", "") : "", it.venue || ""].filter(Boolean).join(" · ");
  const friendsBlock = () => {
    const groups = friendGroups(); if (!groups.length) return "";
    if (!frAuto) { frAuto = true; frOpen.add(groups[0].handle); }
    const fresh = (g) => Date.now() - Date.parse(g.items[0].at) < 864e5;
    const bubbles = `<div class="fr-bubbles" role="toolbar" aria-label="Friends">${groups.map((g) => `<button type="button" class="fr-bub ${fresh(g) ? "new" : ""} ${frSel === g.handle ? "on" : ""}" data-frsel="${esc(g.handle)}" aria-pressed="${frSel === g.handle}" aria-label="${esc(g.name)}${fresh(g) ? ", new today" : ""}">${bread({ name: g.name, photo: g.photo })}${fresh(g) ? `<i class="fr-dot" aria-hidden="true"></i>` : ""}<span>${esc(g.name.split(" ")[0])}</span></button>`).join("")}
      <button type="button" class="fr-bub add" data-people aria-label="Find people"><span class="fr-plus">${ic("plus", "1.4em")}</span><span>Find</span></button><button type="button" class="fr-bub add fr-inv" data-invite aria-label="Invite friends"><span class="fr-plus">${ic("userplus", "1.4em")}</span><span>Invite</span></button></div>`;
    const shown = frSel ? groups.filter((g) => g.handle === frSel) : groups;
    const rows = shown.map((g) => { const open = frOpen.has(g.handle);
      return `<section class="fr-group ${open ? "open" : ""}"><button type="button" class="fr-row" data-fropen="${esc(g.handle)}" aria-expanded="${open}"><span class="fr-av">${bread({ name: g.name, photo: g.photo })}</span>
        <span class="fr-sum"><b>${esc(g.name)}</b><small>${esc(summary(g.items))}</small></span><span class="fr-chev" aria-hidden="true">${ic("chev", "1em")}</span></button>
        ${open ? `<ul class="fr-items">${g.items.map((it) => `<li><a class="fr-hit" href="#/e/db-${esc(it.event_id)}"><span class="fr-top"><span class="fr-verb">${VERB[it.kind](it.type)}</span><span class="fr-ago">${it.kind === "hosting" ? "posted " : ""}${frAgo(it.at)}</span></span><span class="fr-ev">${esc(it.title || "an event")}</span>${frWhen(it) ? `<span class="fr-where">${esc(frWhen(it))}</span>` : ""}${it.text ? `<span class="fr-quote">"${esc(it.text)}"</span>` : ""}</a></li>`).join("")}<li class="fr-prof"><a class="btn small fr-btn" href="#/u/${esc(g.handle)}">See ${esc(g.name.split(" ")[0])}'s profile →</a></li></ul>` : ""}</section>`; }).join("");
    return bubbles + `<div class="fr-list">${rows}</div>`;
  };
  const friendItem = (it) => `<article class="fr-item"><a class="fr-av" href="#/u/${esc(it.handle)}">${bread({ name: it.full_name || it.handle, photo: it.avatar_url })}</a>
      <div class="fr-body"><p><a class="th-name" href="#/u/${esc(it.handle)}">${esc(it.full_name || it.handle)}</a> ${VERB[it.kind](it.type)} <a href="#/e/db-${esc(it.event_id)}"><b>${esc(it.title || "an event")}</b></a> <small>${frAgo(it.at)}</small></p>
      ${it.text ? `<p class="fr-text">${esc(it.text)}</p>` : ""}</div></article>`;
  function renderFeed() {
    document.title = "For you — PeanutButterJelly.fun";
    const ups = upcoming(), list = filt(ups), hl = highlights(ups).filter((e) => !missedGone.has(keyOf(e))), rest = list.filter((e) => !hl.some((h) => keyOf(h) === keyOf(e)));
    const fol = follows();
    // nobody to suggest yet: no empty "People to follow" heading, just a "find people" link by the invite button
    const sugg = suggest(6), findLink = sugg.length ? "" : `<button type="button" class="fd-link" data-people>find people</button>`;
    const peopleBlock = sugg.length ? `<div class="fd-row fd-r-p"><h2 class="fd-h cut">People to follow</h2><button type="button" class="fd-link" data-people>find people</button></div>${peopleStrip(sugg)}` : "";
    const listedAll = [...ups.filter((e) => e.real)].sort((a, b) => b.listedAt - a.listedAt), listedNow = chip === "listed" ? listedAll : listedAll.slice(0, 4); // newest first: 4 on the main feed, all of them under its own tab
    const head = `<header class="fd-top"><button type="button" class="fd-city" data-cities aria-haspopup="dialog">Mum${ic("chev", "1em")}</button>
      <div class="fd-tabs" role="tablist"><button type="button" role="tab" class="${tab === "foryou" ? "on" : ""}" data-tab="foryou" aria-selected="${tab === "foryou"}">for you</button><button type="button" role="tab" class="${tab === "friends" ? "on" : ""}" data-tab="friends" aria-selected="${tab === "friends"}">friends</button></div>
      ${ch.bell()}</header>`;
    // With the server set up, the thread is real posts (signed in) or a sign-in card (signed out); the made-up sample thread only shows
    // on copies of the site without the server, next to the posts kept in this browser.
    const live = postsLive(), signed = !!account.session();
    const DAY = 864e5, real = ups.filter((e) => e.real);
    const hoursOld = (ago) => { const m = /^(\d+)\s*([mhdw])/i.exec(ago || ""); return m ? Number(m[1]) * { m: 1 / 60, h: 1, d: 24, w: 168 }[m[2].toLowerCase()] : 0; };
    // what each option shows from hosts' real events, by its own rule
    const byOption = { new: () => real.filter((e) => e.listedAt && Date.now() - e.listedAt <= 7 * DAY).sort((a, b) => b.listedAt - a.listedAt), exclusive: () => real.filter((e) => e.type === "exclusive"), sponty: () => real.filter((e) => e.type === "guestlist"), trending: () => real.filter((e) => e.heat > 0).sort((a, b) => b.heat - a.heat) };
    const chipEvents = chip && byOption[chip] ? byOption[chip]() : [];
    const inChip = (po, at) => !chip || (chip === "new" ? Date.now() - at <= 7 * DAY : chip === "trending" ? po.kind === "announce" || po.kind === "plan" : chip === "exclusive" ? typeOfPost(po) === "exclusive" : chip === "sponty" ? typeOfPost(po) === "guestlist" : true);
    const posts = live ? [] : POSTS.filter((po) => inChip(po, Date.now() - hoursOld(po.ago) * 36e5));
    const fits = (po) => !chip || chip === "new" || (chip === "trending" ? po.type === "host" || po.type === "plan" : chip === "exclusive" ? po.by?.badge === "exclusive" : chip === "sponty" ? po.type === "plan" || po.by?.badge === "sponty" : true);
    const feedOf = (feed) => { const c = live && signed ? realPosts(feed) : null; return { c, list: (c?.posts || []).filter(fits) }; };
    const loadingLine = `<p class="sp-sub fd-empty">Loading posts…</p>`;
    if (tab === "friends") {
      if (friendsFeed === null) loadFriends();
      // PBJ is every new joiner's first friend, until they follow people of their own
      const mine = posts.filter((po) => fol.includes(po.by)), real = feedOf("friends");
      const body = live
        ? (!signed ? signInCard("Your friends' posts land here") : !real.c ? loadingLine
          : real.list.map(ownPost).join("") + moreBtn("friends", real.c) || (friendsFeed?.length ? "" : (real.c.failed ? `<p class="sp-sub fd-empty">Couldn't load posts. Check your connection and try again.</p>` : boredSlice("Nothing new yet", "Follow a few people and their posts will land here.", "bs-wrap bs-fill"))))
        : thread(mine) || (friendsFeed?.length ? "" : boredSlice(fol.length ? "Nothing new yet" : "Nothing here yet", "Follow a few people and their posts will land here.", "bs-wrap bs-fill"));
      app.innerHTML = head + `<div class="fd-cols"><div class="fd-main"><section class="fd-pbjnote ${fol.length ? "has-fol" : ""}"><div class="fd-av">${bread({ name: "PB" })}</div><p>${fol.length ? "Posts from the people you follow." : "PBJ is your first friend. Follow hosts and planners and their posts show up here."}</p><button type="button" class="btn small" data-invite>Invite friends</button>${findLink}</section>
        <div class="fr-wrap" aria-live="polite">${friendsFeed === null ? "" : friendsBlock()}</div>
        <div class="fd-feed b">${body}</div></div>
        <aside class="fd-side">${peopleBlock}</aside></div>`;
    } else app.innerHTML = head + `
      <div class="fd-chips">${CHIPS.map(([n, c, label]) => `<button type="button" class="fd-chip ${chip === n ? "on" : ""}" data-chip="${n}" aria-pressed="${chip === n}"><i style="background:${c}"></i>${label || n}</button>`).join("")}</div>
      <div class="fd-cols"><div class="fd-main">
      ${chip ? "" : ev.askCard()}
      ${chip ? "" : ch.updatesCard()}
      ${(!chip || chip === "listed") && ups.some((e) => e.real) ? `<div class="fd-row fd-listed-row"><h2 class="fd-h cut fd-listed">Just listed</h2>${chip === "listed" ? "" : `<button type="button" class="fd-link" data-listed>view all</button>`}</div><div class="fd-listed-list">${listedNow.length ? listedNow.map(listedRow).join("") : boredSlice("Nothing new yet", "Check back soon for new events from hosts.", "bs-sm")}</div>` : ""}
      ${chip === "listed" ? "" : `<h2 class="fd-h cut fd-new">${chip ? esc(chip) + " for you" : "New for you"}</h2>
      ${chipEvents.length ? `<div class="fd-listed-list">${chipEvents.map(listedRow).join("")}</div>` : ""}
      ${live ? (chipEvents.length && !feedOf("foryou").list.length ? "" : feedBlock(feedOf("foryou"), signed, chip)) : `<div class="fd-feed a">${chip === "trending" ? "" : mineFeed((po) => inChip(po, po.at))}${thread(posts.slice(0, 3)) || (chipEvents.length ? "" : boredSlice("Nothing matches yet", "Try another tag.", "bs-fill"))}</div>`}
      <div class="fd-feed b">${thread(posts.slice(3))}</div>`}
      </div><aside class="fd-side">
      <section class="sp-card fd-invite"><div class="fd-bread">${bread({ name: "PB" })}</div><h2>Have friends with good taste?</h2><button type="button" class="btn" data-invite>${ic("send", "1.2em")} Invite them</button>${findLink}</section>
      ${hl.length ? `<div class="fd-hrow"><h2 class="fd-h cut">Don't miss these</h2>${hl.length > 1 ? `<span class="fd-count">${hl.length}</span>` : ""}</div><div class="fd-stack" data-n="${Math.min(hl.length, 3)}">
        ${hl.slice(1, 3).map((_, i) => `<div class="fd-missed back" style="--i:${i + 1}" aria-hidden="true"></div>`).join("")}
        <section class="fd-missed top"><button type="button" class="fd-x" data-gone="${esc(keyOf(hl[0]))}" aria-label="Dismiss">${ic("close", "1.1em")}</button>
        <div class="fd-mhead"><div class="fd-av">${bread({ name: "PB" })}</div><p class="fd-line"><b>pbj</b> <span class="fd-pick">${esc(hl[0].pickTitle || "PBJ highlight")}</span> <span>${when(hl[0])}</span></p></div>
        <div class="fd-poster" style="--bg:${hl[0].paper === "cream" ? "var(--crust)" : PAPER[hl[0].paper] || "var(--bread)"}"><span class="fd-big" aria-hidden="true">${esc(hl[0].title.slice(0, 1))}</span>
          ${rxBtn(hl[0], "poster")}
          <div class="fd-cap"><b><a href="#/e/${esc(evId(hl[0]))}">${esc(hl[0].title)}</a></b><em>${esc(hl[0].category)}</em><small>${esc(hl[0].area)} · ${esc(hl[0].price)}</small></div></div>
        <div class="fd-macts">${cmtBtn(hl[0])}
          ${hl.length > 1 ? `<div class="fd-pill"><button type="button" data-gone="${esc(keyOf(hl[0]))}" aria-label="Next highlight">${ic("arrow", "1.5em")}</button></div>` : ""}</div>
        </section></div>` : ""}
      ${listsBlock()}
      ${peopleBlock}
      </aside></div>`;
    ev.bindOwn(app.querySelector(".fd-didgo") || document.createElement("div"), renderFeed);
    app.querySelectorAll("[data-frsel]").forEach((b) => b.addEventListener("click", () => { frSel = frSel === b.dataset.frsel ? null : b.dataset.frsel; if (frSel) frOpen.add(frSel); renderFeed(); }));
    app.querySelectorAll("[data-fropen]").forEach((b) => b.addEventListener("click", () => { const h = b.dataset.fropen; frOpen.has(h) ? frOpen.delete(h) : frOpen.add(h); renderFeed(); }));
    app.querySelector("[data-cities]")?.addEventListener("click", openCities);
    app.querySelector("[data-bell]")?.addEventListener("click", () => { location.hash = "#/notifications"; });
    app.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { tab = b.dataset.tab; renderFeed(); }));
    app.querySelector("[data-listed]")?.addEventListener("click", () => { chip = "listed"; renderFeed(); window.scrollTo({ top: 0 }); });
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
  // India, drawn by hand (longitude, latitude). Mumbai up close is the real shape, in mumbaiMap.js
  const AREAS = { "Bandra West": [19.058, 72.83], "Kala Ghoda": [18.928, 72.833], "Andheri West": [19.117, 72.834], "Lower Parel": [19.003, 72.83], Versova: [19.131, 72.819], Fort: [18.933, 72.835], Colaba: [18.915, 72.826], Powai: [19.119, 72.907] };
  const SPOTS = { ...AREAS, "Marine Drive": [18.943, 72.823], "Mohammed Ali Road": [18.957, 72.833], "Minara Masjid": [18.956, 72.832], "Horniman Circle": [18.932, 72.836], Churchgate: [18.932, 72.827], "Nariman Point": [18.927, 72.824], "Cuffe Parade": [18.916, 72.819], Byculla: [18.975, 72.833], Parel: [19.008, 72.843], Worli: [19.012, 72.818], Prabhadevi: [19.015, 72.828], Dadar: [19.022, 72.841], Matunga: [19.029, 72.848], Mahim: [19.042, 72.84], Sion: [19.043, 72.865], Bandra: [19.058, 72.83], "Bandra East": [19.062, 72.85], "Bandra Kurla Complex": [19.067, 72.866], BKC: [19.067, 72.866], "Pali Hill": [19.065, 72.827], "Pali Village": [19.064, 72.83], Khar: [19.072, 72.834], Santacruz: [19.084, 72.84], "Vile Parle": [19.104, 72.842], Juhu: [19.107, 72.828], Andheri: [19.117, 72.845], Lokhandwala: [19.143, 72.825], Goregaon: [19.165, 72.848], Malad: [19.185, 72.848], Kandivali: [19.205, 72.852], Borivali: [19.227, 72.857], Kurla: [19.069, 72.879], Chembur: [19.055, 72.898], Ghatkopar: [19.086, 72.91], Vikhroli: [19.115, 72.93], Mulund: [19.172, 72.953] };
  // where a place is: the longest neighbourhood name written in it as a whole word ("Fusion" is not Sion) ("Pali Village Cafe, Bandra West" is Pali Village), else mid-Mumbai
  const spotOf = (area) => { const t = String(area || "").toLowerCase(), k = Object.keys(SPOTS).filter((n) => new RegExp(`(^|[^a-z])${n.toLowerCase()}([^a-z]|$)`).test(t)).sort((a, b) => b.length - a.length)[0]; return SPOTS[k] || [19.07, 72.84]; };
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
      <div class="fs-map" id="fs-map"><svg id="fs-svg" role="img" aria-label="Map of Mumbai with your results pinned"></svg><button type="button" class="fs-x" id="fs-x" aria-label="New search">${ic("close", "1.2em")}</button><a class="fs-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a></div>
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
    // Mumbai up close, drawn in the full map's own style (soft thin edge); loaded in the background like the state map
    const city = sv("g", {}, near);
    import("./mumbaiMap.js").then(({ LAND, WATER, RIVER }) => {
      LAND.forEach((d) => sv("path", { class: "land state", d }, city));
      WATER.forEach((d) => sv("path", { class: "water", d }, city));
      RIVER.forEach((d) => sv("path", { class: "river", d }, city));
    }).catch(() => {});
    // each area name sits on its own side of its spot so neighbours (Fort / Kala Ghoda / Colaba, Versova / Andheri) never pile up
    const SIDE = { Versova: [-1, 0.03], "Andheri West": [1, 0.03], "Bandra West": [1, 0.03], "Lower Parel": [1, 0.03], Fort: [1, -0.02], "Kala Ghoda": [-1, 0.04], Colaba: [1, 0.07], Powai: [1, -0.09] };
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
      const at = (x) => x.geo || spotOf(x.area), [la, lo] = at(e), dup = pins.filter((p) => String(at(p.e)) === String([la, lo])).length; // a host's exact venue point wins over the name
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
    const evBig = (e, n) => `<article class="fs-ev" data-n="${n}" data-t="${esc(e.title)}">${safeImg(e.photos?.[0]) ? `<div class="fs-art ph" style="background-image:url('${esc(safeImg(e.photos[0]))}')"><b>${n}</b></div>` : `<div class="fs-art" style="background:${PAPER[e.paper] || "var(--bread)"}"><span>${KIND[e.kind] || "✨"}</span><b>${n}</b></div>`}
      <div class="fs-info"><h3>${evGo(e)}</h3><em>${evCat(e)}</em><small><span>${esc(e.area)}</span> · <span>${esc(e.price)}</span> · <span>${when(e)}</span> · <span>${esc(e.time)}</span></small></div>${rxBtn(e)}</article><p class="fs-blurb">${esc(e.blurb)}</p>`;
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
        ans.innerHTML = `<h2 class="fs-h cut">${esc(q)}</h2>${main.map((e, i) => evBig(e, i + 1)).join("")}
          <div class="fs-help"><span>Was this helpful?</span><button type="button" class="fs-th" data-th="up" aria-label="Yes">${ic("thumb", "1.4em")}</button><button type="button" class="fs-th dn" data-th="down" aria-label="No">${ic("thumb", "1.4em")}</button></div>
          ${rest.length ? `<details class="fs-more"><summary>${plural(rest.length, "more event")} we considered</summary><div class="fd-results">${rest.map((e, i) => evBig(e, main.length + i + 1)).join("")}</div></details>` : ""}
          <button type="button" class="btn fs-find" data-find>find more</button>`;
        addPins(main); flyTo(fitView(pins.map((p) => [p.x, p.y]))); setChips(events, q);
        k.cut?.(ans); // the question at the top is cut like the site headlines
        // the map only pins the events listed: opening "more events we considered" adds theirs, closing it takes them away
        ans.querySelector(".fs-more")?.addEventListener("toggle", () => {
          if (ans !== [...res.querySelectorAll(".as-answer.fs-card")].at(-1)) return; // an older answer: the map has moved on
          clearPins();
          ans.querySelectorAll(".fs-ev[data-n]").forEach((c) => { if (!c.closest("details:not([open])")) addPins([shown[c.dataset.n - 1]], +c.dataset.n); });
          flyTo(fitView(pins.map((p) => [p.x, p.y])));
        });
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
        ans.innerHTML = `<p>Nothing new on PBJ for that, but you have ${plural(picks.length, "pick")} that match.</p><div class="fd-results">${picks.map((p) => { const e = findByKey(p.src || p.title) || PAST.find((x) => x.title === p.title); return e ? evRow(e) : `<div class="fd-ev"><span class="fd-thumb">${esc(p.title.slice(0, 1))}</span><span class="fd-ev-t"><b>${esc(p.title)}</b><em>${esc(LISTNAME[p.list] || "Saved")}</em><small>${esc(p.area)}</small></span><span></span></div>`; }).join("")}</div>`; setChips([], q);
      } else {
        ans.innerHTML = `${boredSlice("Nothing found yet", "Nothing on PBJ for that.")}<p>Would you like to try something else, or should I step out of the zone to fetch what you need?</p><div class="as-btns"><button type="button" class="btn small ghost" data-else>Try something else</button><button type="button" class="btn small" data-out>Step out of the zone</button></div>`;
        ans.querySelector("[data-else]").addEventListener("click", (e) => { e.currentTarget.parentElement.remove(); form.q.value = ""; form.q.focus(); });
        ans.querySelector("[data-out]").addEventListener("click", (e) => { e.currentTarget.parentElement.remove(); stepOut(q); });
        k.cut?.(ans);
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

  /* ---------- A Sponty plan's own page (opens from the plan card in the thread): same look as an event page ---------- */
  function renderPlan(id) {
    // A sample plan from the thread, or one you made yourself (saved in this browser)
    const sample = POSTS.find((x) => x.id === id && x.plan), own = !sample && myPosts().find((x) => x.id === id && x.type === "plan");
    const me = k.profile(), myHandle = "@" + ((me.handle || me.name || "you").toLowerCase().replace(/[^a-z0-9_.]/g, "") || "you");
    const plan = sample ? sample.plan : own && { title: own.title, when: [shortDate(own.when)].filter(Boolean).join(""), area: own.area || "Mumbai", spots: own.spots || 0 };
    if (!plan) { document.title = "Not found — PeanutButterJelly.fun"; app.innerHTML = `<a class="back" href="#/">← Back</a><section class="sp-card msg-empty"><h2>We couldn't find that plan</h2><p class="sp-sub">It may have been removed.</p><a class="btn" href="#/">Back to the thread</a></section>`; return; }
    const text = sample ? sample.text : own.text, pe = sample ? personBy(sample.by) : null;
    document.title = `${plan.title} — PeanutButterJelly.fun`;
    const [day, time] = String(plan.when).split("·").map((x) => x.trim()), acc = sample && planState(sample.id) === "accepted", left = Math.max(0, plan.spots - (acc ? 1 : 0));
    const hostName = pe ? pe.name : me.name || "You", first = esc(hostName.split(" ")[0]);
    const hostRow = pe ? `<a class="ep-hav" href="#/u/${esc(pe.handle.slice(1))}">${bread({ name: pe.name, photo: pe.photo })}</a><span><span class="ep-nm"><a class="th-name" href="#/u/${esc(pe.handle.slice(1))}">${esc(pe.name)}</a>${fBtn(pe.handle)}</span><span class="ep-idrow"><small>${esc(pe.handle)}</small>${bdg(pe.badge)}</span></span>`
      : `<a class="ep-hav" href="#/profile">${bread(me)}</a><span><b>${esc(hostName)}</b><small>Planned by you</small></span>`;
    const note = sample ? `<span class="ep-left"><span data-left="${esc(sample.id)}">${left}</span> spot${left === 1 ? "" : "s"} left · ${first} says yes, then the group chat opens</span>` : `<span class="ep-left">${plan.spots ? plan.spots + " spot" + (plan.spots === 1 ? "" : "s") + " · " : ""}You'll get a request when someone taps I'm in</span>`;
    app.innerHTML = `<a class="back" href="#/" data-back>← Back to the thread</a>
      <section class="ep-hero" style="background:var(--strawberry);color:var(--cream)"><span class="ep-emoji">🤝</span><span class="ep-st">Sponty plan</span></section>
      <div class="ep-side"><header class="ep-head"><h1 class="cut">${esc(plan.title)}</h1><p class="ep-meta">${esc(plan.when)} · ${esc(plan.area)} · Free</p>
        <div class="ep-tiles">${day ? `<div><span>When</span><b>${esc(day)}</b></div>` : ""}${time ? `<div><span>Time</span><b>${esc(time)}</b></div>` : ""}<div><span>Where</span><b>${esc(plan.area)}</b></div><div><span>Price</span><b>Free</b></div></div>
        <div class="ep-host">${hostRow}</div></header>
      <div class="ep-acts ep-go">${sample ? planBtn(sample) : ""}${note}</div></div>
      <h2 class="ep-h" data-ic="info">About</h2><p class="ep-text ep-full">${esc(text)}</p>
      <h2 class="ep-h" data-ic="pin">Where</h2><div class="ep-place"><span><b>${esc(plan.area)}</b><small>The planner shares the exact spot with everyone who gets in.</small></span></div>
      <section class="cm" id="cm-slot"></section>`;
    // Comments: the server already keeps them for sample posts (post:<id>) and for your own posts (mine:<you>:<id>)
    const uid = account.session()?.user.id, key = sample ? `post:${sample.id}` : uid ? `mine:${uid}:${own.id}` : "";
    const slot = app.querySelector("#cm-slot");
    if (key) commentsSection(slot, key, account);
    else slot.innerHTML = `<h2 class="ep-h" data-ic="chat">Comments</h2><p class="ep-text">Sign in to see and write comments on your plan.</p>`;
  }

  /* ---------- Someone's profile (opens from any name or photo in the thread) ---------- */
  const ptab = {};
  function renderPerson(slug) {
    const h = "@" + slug, pe = personBy(h);
    if (!pe && postsLive() && /^[A-Za-z0-9_.]{3,30}$/.test(slug)) return renderMember(slug);
    if (!pe) { document.title = "Not found — PeanutButterJelly.fun"; app.innerHTML = `<a class="back" href="#/">← Back</a><section class="sp-card msg-empty"><h2>We couldn't find that person</h2><p class="sp-sub">They may have changed their handle.</p><a class="btn" href="#/">Back to the thread</a></section>`; return; }
    document.title = `${pe.name} — PeanutButterJelly.fun`;
    const hosted = hostedOf(pe), att = attendedOf(pe), up = hosted.filter((e) => !isPast(e)), past = hosted.filter(isPast);
    // A real member who also hosts events keeps their photo and posts on the server (the same reads renderMember uses),
    // so the host view must not paint the placeholder avatar or an empty posts tab over them.
    const key = slug.toLowerCase(), mem = pe.real ? members.get(key) : null;
    if (pe.real && mem === undefined && !memberTried.has(key) && /^[A-Za-z0-9_.]{3,30}$/.test(slug)) {
      memberTried.add(key);
      const API = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
      fetch(`${API}/api/people/${encodeURIComponent(slug)}`).then((r) => (r.ok ? r.json() : null))
        .then((p) => { members.set(key, p); if (p && app.isConnected && location.hash.toLowerCase().startsWith("#/u/" + key)) renderPerson(slug); }).catch(() => {});
    }
    const avatar = safeImg(mem ? mem.avatar_url : pe.photo);
    // a host known only from their list of events has no bio or join date yet: their profile answer has both
    const bio = pe.bio || mem?.about || "", joined = pe.joined || joinedOn(mem?.created_at);
    const area = pe.area || (mem?.city && mem.city !== "Mumbai" ? mem.city : "");
    const srv = pe.real ? (account.session() ? postsFor(h) : false) : null; // their server posts (false = signed out, null = still loading)
    const posts = pe.real ? (srv && !srv.private ? srv.posts : []) : POSTS.filter((po) => po.by === h);
    const view = ptab[h] || (posts.length ? "posts" : hosted.length ? "hosted" : "attended"), on = isF(h), plans = POSTS.filter((po) => po.by === h && po.plan);
    const hp = pe.real ? hostPage(slug.toLowerCase(), slug, () => { if (location.hash.toLowerCase().startsWith("#/u/" + slug.toLowerCase())) renderPerson(slug); })
      : { card: { private: false, account_type: pe.type || "person", ratings: 0, rating: null }, gallery: { photos: [] }, reviews: { reviews: [], ratings: 0 } };
    const sect = (t, rows) => rows.length ? `<h3 class="pe-h">${t}</h3><div class="fd-results">${rows.map(evRow).join("")}</div>` : "";
    app.innerHTML = `${backLink("← Back to the thread")}<div class="pe-cols"><div class="pe-left">
      <section class="sp-card sp-head pe-head"><div class="pe-av">${zoomable(bread({ name: pe.name, photo: avatar }), avatar, pe.name)}</div><div class="pe-info">
        <div class="sp-name"><h1 class="cut">${esc(pe.name)}</h1></div>
        <div class="sp-idrow"><p class="sp-handle">${esc(pe.handle)}</p>${typePill(hp?.card?.account_type)}${bdg(pe.badge)}${hp?.card && !hp.card.private ? rateLine(hp.card) : ""}</div>
        <div class="sp-counts pe-counts"><div role="button" tabindex="0" data-count="hosted"><b>${hosted.length}</b><span>hosted</span></div><div role="button" tabindex="0" data-count="attended"><b>${att.length}</b><span>attended</span></div><div role="button" tabindex="0" data-count="followers"><b data-fc="${esc(h)}">${pe.followers + (on ? 1 : 0)}</b><span>followers</span></div><div role="button" tabindex="0" data-count="following"><b>${pe.following}</b><span>following</span></div></div>
        <p class="sp-bio">${esc(bio)}</p><p class="sp-meta">${area ? esc(area) + ", " : ""}Mumbai${joined ? ` · joined ${esc(joined)}` : ""}</p>
        <div class="pe-btns">${fBtn(h, "big")}</div></div></section></div><div class="pe-right">
      <div class="pe-seg" role="tablist"><button type="button" role="tab" class="${view === "posts" ? "on" : ""}" data-pt="posts" aria-selected="${view === "posts"}">Posts ${pe.real && !(srv && !srv.private) ? "" : `<b>${posts.length}</b>`}</button><button type="button" role="tab" class="${view === "hosted" ? "on" : ""}" data-pt="hosted" aria-selected="${view === "hosted"}">Hosted <b>${hosted.length}</b></button><button type="button" role="tab" class="${view === "attended" ? "on" : ""}" data-pt="attended" aria-selected="${view === "attended"}">Attended <b>${att.length}</b></button>${[["gallery", "Gallery", hp?.gallery?.photos?.length || ""], ["reviews", "Reviews", hp?.reviews?.ratings || ""]].map(([t, l, n]) => `<button type="button" role="tab" class="${view === t ? "on" : ""}" data-pt="${t}" aria-selected="${view === t}">${l} ${n === "" ? "" : `<b>${n}</b>`}</button>`).join("")}</div>
      <div class="pe-list">${view === "gallery" ? galleryView(hp, pe.name) : view === "reviews" ? reviewsView(hp, pe.name) : view === "posts"
        ? (pe.real
          ? (srv === false ? signInCard(`See ${pe.name}'s posts`)
            : srv?.private ? `<div class="empty"><h2>This profile is private</h2><p>${esc(pe.name)} shares their posts with nobody for now.</p></div>`
            : !srv ? `<p class="sp-sub">Loading posts…</p>`
            : srv.posts.length ? `<div class="pe-posts">${srv.posts.map(ownPost).join("")}${moreBtn(h, srv)}</div>` : `<div class="empty"><h2>No posts yet</h2><p>${esc(pe.name)} hasn't posted anything yet.</p></div>`)
          : posts.length ? `<div class="pe-posts">${thread(posts)}</div>` : `<div class="empty"><h2>No posts yet</h2><p>${esc(pe.name)} hasn't posted anything yet.</p></div>`)
        : view === "hosted"
        ? (hosted.length ? sect("Coming up", up) + sect("Past events", past) : `<div class="empty"><h2>No events hosted yet</h2><p>${esc(pe.name)} hasn't hosted anything yet. Check out what they went to.</p></div>`) + (plans.length ? `<h3 class="pe-h">Open plans</h3>${plans.map((po) => planCard(po)).join("")}` : "")
        : (att.length ? `<div class="fd-results">${att.map(evRow).join("")}</div>` : `<div class="empty"><h2>Nothing attended yet</h2><p>Events ${esc(pe.name)} goes to will show up here.</p></div>`)}</div></div></div>`;
    bindZoom();
    app.querySelectorAll("[data-pt]").forEach((b) => b.addEventListener("click", () => { ptab[h] = b.dataset.pt; renderPerson(slug); }));
    app.querySelector(".pe-seg button.on")?.scrollIntoView({ block: "nearest", inline: "center" }); // phones: bring the open tab into view
    app.querySelector("[data-more-reviews]")?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      try { const API = (import.meta.env.VITE_API_URL || "").replace(/\/$/, ""), r = await fetch(`${API}/api/people/${encodeURIComponent(slug)}/reviews?before=${encodeURIComponent(hp.reviews.next)}`); if (!r.ok) throw 0; const more = await r.json(); hp.reviews = { ...hp.reviews, reviews: hp.reviews.reviews.concat(more.reviews), next: more.next }; renderPerson(slug); }
      catch { btn.disabled = false; toast("Couldn't load more. Try again."); }
    });
    app.querySelectorAll(".pe-counts [data-count]").forEach((c) => {
      const go = () => { const w = c.dataset.count; if (w === "hosted" || w === "attended") { ptab[h] = w; renderPerson(slug); } else openFollowList(w, h, pe.name); };
      c.addEventListener("click", go); c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    });
    // A real host: the follower counts live on the server, so fetch them now (anyone may ask) and fill them in.
    if (pe.real) apiCall(account.session(), `/api/people/${encodeURIComponent(slug)}/follows`).then((c) => {
      if (!c || c.private || !app.isConnected || !location.hash.toLowerCase().startsWith("#/u/" + slug.toLowerCase())) return;
      pe.followers = c.followers; pe.following = c.following;
      const fc = app.querySelector(`[data-fc="${h}"]`), fg = app.querySelector('.pe-counts [data-count="following"] b');
      if (fc) fc.textContent = c.followers + (isF(h) && !c.you_follow ? 1 : 0); if (fg) fg.textContent = c.following;
    }).catch(() => {});
  }

  /* ---------- A host's rating, gallery and reviews (public, from /api/people/<handle>/card, /gallery and /reviews) ---------- */
  const mtab = {}, hostPages = new Map(); // which tab is open per person; what the server said about them
  function hostPage(key, slug, redo) {
    if (!hostPages.has(key)) {
      hostPages.set(key, null);
      const API = (import.meta.env.VITE_API_URL || "").replace(/\/$/, ""), get = (part) => fetch(`${API}/api/people/${encodeURIComponent(slug)}/${part}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      Promise.all([get("card"), get("gallery"), get("reviews")]).then(([card, gallery, reviews]) => { hostPages.set(key, { card, gallery, reviews }); redo(); });
    }
    return hostPages.get(key);
  }
  const stars = (n) => `<span class="rv-stars" role="img" aria-label="${n} out of 5">${"★".repeat(Math.round(n))}<i>${"★".repeat(5 - Math.round(n))}</i></span>`;
  const rateLine = (cd) => { const n = cd?.ratings ? cd.rating.toFixed(1) : "0"; return `<p class="pe-rate" role="img" aria-label="${cd?.ratings ? `Rated ${n} out of 5` : "No ratings yet"}"><b>${n}</b><svg class="pe-star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.2l2.9 6.6 7.1.7-5.4 4.7 1.6 7-6.2-3.7-6.2 3.7 1.6-7L2 9.5l7.1-.7z"/></svg></p>`; };
  /** The rating for the badge row on your own profile: "4.2 ★", or "0 ★" with no ratings yet (or while it loads). */
  const ownRate = (handle, redo) => !account.isSignedIn() || !handle ? rateLine(null) : rateLine(hostPage(String(handle).toLowerCase(), handle, redo)?.card);
  const galleryView = (hp, name) => !hp?.gallery ? `<p class="sp-sub">Loading…</p>`
    : hp.gallery.photos.length ? `<div class="gl-grid">${hp.gallery.photos.map((ph) => `<button type="button" class="gl-pic gl-open" title="${esc(ph.title || "")}"><img src="${esc(safeImg(ph.url))}" alt="${esc(ph.title ? "From " + ph.title : "Event photo")}" loading="lazy" /></button>`).join("")}</div>`
    : `<div class="empty"><h2>No photos yet</h2><p>Photos from ${esc(name)}'s events show up here.</p></div>`;
  const reviewsView = (hp, name) => !hp?.reviews ? `<p class="sp-sub">Loading…</p>`
    : hp.reviews.reviews.length ? `<div class="rv-list">${hp.reviews.reviews.map((r) => `<article class="sp-card rv-card">${stars(r.stars)}${r.note ? `<p class="rv-note">“${esc(r.note)}”</p>` : ""}
        <div class="rv-by">${r.handle ? `<a class="th-name" href="#/u/${esc(r.handle)}">${esc(r.full_name || r.handle)}</a>` : `<b>A guest</b>`}<small>${r.handle && r.event_title ? `at ${r.event_id ? `<a href="#/e/db-${esc(r.event_id)}">${esc(r.event_title)}</a>` : esc(r.event_title)}` : ""}</small></div></article>`).join("")}${hp.reviews.next ? `<button type="button" class="btn" data-more-reviews>Show more</button>` : ""}</div>`
    : `<div class="empty"><h2>No reviews yet</h2><p>After guests go to ${esc(name)}'s events, what they say shows up here.</p></div>`;

  /** A real member's profile (opens from their name on a post or a comment): who they are, and their posts.
   *  A private profile shows only the name, photo and bio, as on the website, and no posts. */
  const members = new Map(); // handle -> their public profile, as last read
  const memberTried = new Set(); // handles renderPerson already asked the server about (so a missing profile is fetched once)
  const mcounts = new Map(); // handle -> follower and following counts, as last read
  let shownPost = ""; // the post a note opened, brought into view once
  function renderMember(slug) {
    const key = slug.toLowerCase(), me = members.get(key), here = () => location.hash.startsWith("#/u/") && decodeURIComponent(location.hash.slice(4).split("?")[0]).toLowerCase() === key;
    document.title = `${me?.full_name || "@" + slug} — PeanutButterJelly.fun`;
    const s = account.session();
    if (me === undefined) {
      app.innerHTML = `<a class="back" href="#/">← Back</a><p class="sp-sub">Loading…</p>`;
      const API = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
      fetch(`${API}/api/people/${encodeURIComponent(slug)}`).then((r) => (r.ok ? r.json() : r.status === 404 ? null : Promise.reject(r))).then((p) => { members.set(key, p); if (here()) renderMember(slug); })
        .catch(() => { if (here()) app.innerHTML = `<a class="back" href="#/">← Back</a><section class="sp-card msg-empty"><h2>Couldn't load this profile</h2><p class="sp-sub">Check your connection and try again.</p></section>`; });
      return;
    }
    if (me === null) { app.innerHTML = `<a class="back" href="#/">← Back</a><section class="sp-card msg-empty"><h2>We couldn't find that person</h2><p class="sp-sub">They may have changed their handle.</p><a class="btn" href="#/">Back to the thread</a></section>`; return; }
    const h = "@" + me.handle, c = s && !me.private ? postsFor("@" + me.handle) : null, name = me.full_name || me.handle;
    const pic = bread({ name, photo: me.avatar_url });
    // Events they host that are listed on PBJ (the same lineup the For you page reads)
    const hidden = !!(me.private || c?.private), hosted = EVENTS.filter((e) => e.real && e.host === h).sort((a, b) => b.date.localeCompare(a.date));
    const hp = hidden ? null : hostPage(key, slug, () => { if (here()) renderMember(slug); });
    const mview = mtab[h] || "posts", up = hosted.filter((e) => !isPast(e)), past = hosted.filter(isPast);
    const sect = (t, rows) => rows.length ? `<h3 class="pe-h">${t}</h3><div class="fd-results">${rows.map(evRow).join("")}</div>` : "";
    const hostedList = hosted.length ? sect("Coming up", up) + sect("Past events", past) : `<div class="empty"><h2>No events hosted yet</h2><p>${esc(name)} hasn't hosted anything yet.</p></div>`;
    const list = !s ? signInCard(`See ${name}'s posts`)
      : me.private || c?.private ? `<div class="empty"><h2>This profile is private</h2><p>${esc(name)} shares their posts with nobody for now.</p></div>`
      : !c ? `<p class="sp-sub">Loading posts…</p>`
      : c.posts.length ? `<div class="pe-posts">${c.posts.map(ownPost).join("")}${moreBtn("@" + me.handle, c)}</div>`
      : `<div class="empty"><h2>No posts yet</h2><p>${esc(name)} hasn't posted anything yet.</p></div>`;
    app.innerHTML = `${backLink("← Back to the thread")}<div class="pe-cols"><div class="pe-left">
      <section class="sp-card sp-head pe-head"><div class="pe-av">${zoomable(pic, me.avatar_url, name)}</div><div class="pe-info">
        <div class="sp-name"><h1 class="cut">${esc(name)}</h1></div>
        <div class="sp-idrow"><p class="sp-handle">${esc(h)}</p>${me.private ? "" : typePill(me.account_type) + bdg(me.badge)}${hp?.card && !hp.card.private ? rateLine(hp.card) : ""}</div>
        ${hidden ? "" : `<div class="sp-counts pe-counts"><div role="button" tabindex="0" data-mcount="hosted"><b>${hosted.length}</b><span>hosted</span></div><div role="button" tabindex="0" data-mcount="followers"><b data-mf="followers">${mcounts.get(key)?.followers ?? "…"}</b><span>followers</span></div><div role="button" tabindex="0" data-mcount="following"><b data-mf="following">${mcounts.get(key)?.following ?? "…"}</b><span>following</span></div></div>`}
        ${me.about ? `<p class="sp-bio">${esc(me.about)}</p>` : ""}${me.city ? `<p class="sp-meta">${esc(me.city)}</p>` : ""}
        ${s?.user && me.handle ? `<div class="pe-btns">${fBtn(h, "big")}</div>` : ""}</div></section></div><div class="pe-right">
      <div class="pe-seg" role="tablist"><button type="button" role="tab" class="${mview === "posts" ? "on" : ""}" data-mt="posts" aria-selected="${mview === "posts"}">Posts ${c && !c.private ? `<b>${c.posts.length}</b>` : ""}</button>${hidden ? "" : `<button type="button" role="tab" class="${mview === "hosted" ? "on" : ""}" data-mt="hosted" aria-selected="${mview === "hosted"}">Hosted <b>${hosted.length}</b></button>`}${hidden ? "" : [["gallery", "Gallery", hp?.gallery?.photos?.length || ""], ["reviews", "Reviews", hp?.reviews?.ratings || ""]].map(([t, l, n]) => `<button type="button" role="tab" class="${mview === t ? "on" : ""}" data-mt="${t}" aria-selected="${mview === t}">${l} ${n === "" ? "" : `<b>${n}</b>`}</button>`).join("")}</div>
      <div class="pe-list">${mview === "gallery" && hp ? galleryView(hp, name) : mview === "reviews" && hp ? reviewsView(hp, name) : mview === "hosted" && !hidden ? hostedList : list}</div></div></div>`;
    bindZoom();
    app.querySelectorAll("[data-mcount]").forEach((el) => {
      const go = () => { const w = el.dataset.mcount; if (w === "hosted") { mtab[h] = "hosted"; renderMember(slug); } else openFollowList(w, h, name); };
      el.addEventListener("click", go); el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    });
    if (!hidden && !mcounts.has(key)) apiCall(s, `/api/people/${encodeURIComponent(slug)}/follows`).then((r) => {
      if (!r || r.private) return; mcounts.set(key, r);
      if (!app.isConnected || !here()) return;
      app.querySelectorAll("[data-mf]").forEach((b) => { b.textContent = r[b.dataset.mf]; });
    }).catch(() => {});
    app.querySelectorAll("[data-mt]").forEach((b) => b.addEventListener("click", () => { mtab[h] = b.dataset.mt; renderMember(slug); }));
    app.querySelector("[data-more-reviews]")?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      try { const API = (import.meta.env.VITE_API_URL || "").replace(/\/$/, ""), r = await fetch(`${API}/api/people/${encodeURIComponent(slug)}/reviews?before=${encodeURIComponent(hp.reviews.next)}`); if (!r.ok) throw 0; const more = await r.json(); hp.reviews = { ...hp.reviews, reviews: hp.reviews.reviews.concat(more.reviews), next: more.next }; if (here()) renderMember(slug); }
      catch { btn.disabled = false; toast("Couldn't load more. Try again."); }
    });
    // opened from an "@x posted" note: bring that post into view, once it has loaded
    const want = new URLSearchParams(location.hash.split("?")[1] || "").get("post"), el = want && document.getElementById("post-" + want);
    if (el) el.classList.add("th-hi");
    if (el && shownPost !== want) { shownPost = want; requestAnimationFrame(() => el.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })); }
  }

  // The "create a post" sheet, new or editing one of yours (edit = the saved post). Signed out, the sign-in card opens instead.
  const postSheet = (edit, onSaved) => {
    if (!account.isSignedIn()) { account.openSheet("Sign in to post about events."); return; }
    return openPost({ toast, places, writePlaces, newId, kinds: KINDS, cut: k.cut, avatar: () => bread(k.profile()), enhanceSelects, edit, onSaved: onSaved || (() => k.showPosts?.()),
      signIn: () => account.openSheet(), who: () => k.profile().name });
  };

  /* ---------- "+" menu ---------- */
  function openPlus(done) {
    const rows = [["circlePlus", "add an event or gem", "post"]];
    if (rows.length === 1) { done?.(); postSheet(); return null; } // one choice only: no menu to tap through (the menu below comes back when there are more rows)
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
  /** A saved event as the same card the feed shows (with its heart), or "" when the saved entry isn't a known event. */
  const savedCard = (key) => { const e = findByKey(key); return e ? evCard(e) : ""; };
  return { ownRate, typePill, openFollowList, renderList, savedCard, editPost: (po, done) => postSheet(po, done), renderFeed, renderSearch, renderPerson, renderPlan, renderMessages: ch.renderMessages, renderNotifications: ch.renderNotifications, renderChat: ch.renderChat, openPlus, ic, ev, ch };
}
