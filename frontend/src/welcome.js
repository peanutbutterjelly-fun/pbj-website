// The door to the host dashboard: sign in with an email link, then (the first time only) tell us who you are.
// welcomeGate() resolves with { session, me } once both are done. A person has one profile, edited in For You (/account#/profile).
import { shrinkImage, uploadImage, imageMessage, removeImages } from "./images.js";
import { authReady, client, cameFromLink, sendLink, signOut, takeNext, fetchMe, saveMe, googleButtonHtml, wireGoogle } from "./auth.js";

import { HOST_KINDS, KIND_ICON, currentKind } from "./hostKinds.js";
import { canRing, splitPhone, joinPhone, needsCode, DIAL_CODES, NEED_NUMBER, NEED_CODE, numbersOnly } from "./phone.js";

// Only show a photo from a normal web address (never javascript: or anything odd saved in the profile)
const safeImg = (u) => (/^https:\/\/[^\s'"()<>]+$/.test(u || "") ? u : "");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export async function welcomeGate(app, after) {
  if (!authReady()) return { session: null, me: null }; // sign-in isn't set up on this copy of the site: the dashboard stays open, as before
  document.documentElement.classList.add("gated");
  let session;
  try {
    const sb = await client();
    const linkError = cameFromLink() ? new URLSearchParams(location.hash.slice(1)).get("error_description") : null;
    session = (await sb.auth.getSession()).data.session;
    if (cameFromLink()) history.replaceState(null, "", location.pathname + location.search); // the dashboard uses the # part for its pages
    if (!session) session = await signInScreen(app, after, linkError);
    takeNext(); // they're here now, so forget where the link was meant to take them
  } catch {
    await problem(app, after, "Couldn't reach the sign-in service. Check your connection and try again.");
    return welcomeGate(app, after);
  }
  let me;
  try { me = await fetchMe(session); }
  catch (err) {
    if (err.message === "me-401") { // the sign-in has run out: sign in again rather than "try again" forever
      try { await signOut("local"); } catch { /* already gone */ }
      return welcomeGate(app, after);
    }
    await problem(app, after, "Couldn't load your profile. Check your connection and try again.");
    return welcomeGate(app, after);
  }
  if (!me.onboarded_at) {
    // Someone who just filled in "Your PBJ Account" has already told us who they are: save it and skip the welcome form
    const typed = takePending();
    if (typed && typed.email === (session.user.email || "").toLowerCase()) {
      try { me = { ...(await saveMe(session, { full_name: typed.full_name, host_kind: typed.host_kind, phone: typed.phone, link: typed.link, onboarded: true })), justOnboarded: true }; } catch { /* the welcome form below asks again */ }
    }
    if (!me.onboarded_at && me.full_name && me.host_kind) { try { me = { ...(await saveMe(session, { onboarded: true })), justOnboarded: true }; } catch { /* the welcome form below asks again */ } }
    if (!me.onboarded_at) me = { ...(await profileForm(app, after, session, me)), justOnboarded: true };
  }
  document.documentElement.classList.remove("gated");
  return { session, me };
}

function problem(app, after, text) {
  return new Promise((resolve) => {
    app.innerHTML = `<div class="welcome"><div class="card welcome-card"><p class="welcome-msg" data-tone="bad">${esc(text)}</p>
      <div class="nav single"><button class="btn" type="button">Try again</button></div></div></div>`;
    after();
    app.querySelector("button").addEventListener("click", resolve, { once: true });
  });
}

// The little PBJ gang on the left of the sign-up page: toast, a jar-shaped crust, jam and a peanut (flat shapes in the Deep Jam colours)
const ART = `<svg viewBox="0 0 400 330" role="img" focusable="false">
  <path d="M95 300V105a48 48 0 0 1 48-48h46a48 48 0 0 1 48 48v195z" fill="#8a4b1e"/>
  <path d="M107 300V108a38 38 0 0 1 38-38h42a38 38 0 0 1 38 38v192z" fill="#ffe386"/>
  <circle cx="148" cy="118" r="7" fill="#fff"/><circle cx="148" cy="118" r="3" fill="#463721"/><circle cx="186" cy="118" r="7" fill="#fff"/><circle cx="186" cy="118" r="3" fill="#463721"/>
  <rect x="164" y="138" width="5" height="22" rx="2" fill="#463721"/>
  <rect x="205" y="175" width="88" height="125" fill="#463721"/>
  <circle cx="235" cy="203" r="7" fill="#fff"/><circle cx="235" cy="203" r="3" fill="#463721"/><circle cx="263" cy="203" r="7" fill="#fff"/><circle cx="263" cy="203" r="3" fill="#463721"/>
  <path d="M20 300a105 105 0 0 1 210 0z" fill="#c2184f"/>
  <circle cx="92" cy="258" r="7" fill="#463721"/><circle cx="148" cy="258" r="7" fill="#463721"/><path d="M106 276a14 14 0 0 0 28 0z" fill="#463721"/>
  <path d="M268 300V218a42 42 0 0 1 84 0v82z" fill="#f0a830"/>
  <circle cx="288" cy="228" r="5" fill="#463721"/><rect x="300" y="248" width="62" height="5" rx="2" fill="#463721"/>
</svg>`;

// What someone typed into "Your PBJ Account" waits here until their email link brings them back, then fills in their profile for them.
const PENDING = "pbj-pending-profile";
const savePending = (d) => { try { localStorage.setItem(PENDING, JSON.stringify(d)); } catch { /* private mode: they fill the details in after signing in instead */ } };
const takePending = () => { try { const d = JSON.parse(localStorage.getItem(PENDING) || "null"); localStorage.removeItem(PENDING); return d; } catch { return null; } };

// Signed out: a small "Your PBJ Account" pop-up (or "Welcome back" for people who already have one). The link brings them straight back here.
function signInScreen(app, after, linkError) {
  return new Promise(async (resolve) => {
    document.title = "Your PBJ Account — PeanutButterJelly.fun";
    const kinds = HOST_KINDS.map(([k, , tag]) => `<li><button type="button" role="option" data-v="${esc(k)}" aria-selected="false"><span>${esc(k)}</span>${tag ? `<em class="su-tag">${esc(tag)}</em>` : ""}</button></li>`).join("");
    app.innerHTML = `<div class="welcome signin-wide"><div class="signin-split">
      <div class="signin-art" aria-hidden="true">${ART}</div>
      <div class="signin-panel">
      <div class="create-head"><h1 class="cut" id="w-title">Your PBJ Account</h1><p class="signin-sub"></p></div>
      <form class="signin-page" novalidate>
        ${googleButtonHtml()}
        <div class="signin-fields">
          <div class="field su-extra" id="w-f-name"><label for="w-name">Your name <span class="req">*</span></label>
            <input id="w-name" class="box" type="text" autocomplete="name" maxlength="120" /></div>
          <div class="field" id="w-f-email"><label for="w-email">Email <span class="req">*</span></label>
            <input id="w-email" class="box" type="email" autocomplete="email" inputmode="email" maxlength="200" /></div>
          <div class="field su-extra" id="w-f-kind"><label id="w-kind-lab">Who are you? <span class="req">*</span></label>
            <div class="su-dd"><input type="hidden" id="w-kind" />
              <button type="button" class="su-dd-btn" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="w-kind-lab w-kind-val"><span id="w-kind-val" class="su-ph">Pick the closest one</span><svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
              <ul class="su-dd-menu" role="listbox" aria-labelledby="w-kind-lab" hidden>${kinds}</ul></div></div>
          <div class="field su-extra"><label for="w-phone">Phone / WhatsApp <span class="opt">Optional</span></label>
            <input id="w-phone" class="box" type="tel" autocomplete="tel" maxlength="40" /></div>
          <div class="field su-extra"><label for="w-link">Instagram or website <span class="opt">Optional</span></label>
            <input id="w-link" class="box" type="text" inputmode="url" autocapitalize="off" spellcheck="false" maxlength="300" placeholder="instagram.com/yourpage" /></div>
        </div>
        <button class="signin-submit" type="submit"><span data-go>Create my account</span></button>
        <p class="welcome-msg" role="status" aria-live="polite"></p>
        <p class="signin-switch"><span data-q></span> <button type="button" class="signin-link" data-switch></button></p>
      </form></div></div></div>`;
    after();
    const form = app.querySelector("form"), go = form.querySelector(".signin-submit"), msg = form.querySelector(".welcome-msg");
    const $ = (id) => form.querySelector("#" + id);
    const say = (t, tone = "") => { msg.textContent = t; msg.dataset.tone = tone; };
    numbersOnly($("w-phone"));
    // Same email link either way: a new address makes the account, a known one signs in. Only the words and the extra boxes change.
    const WORDS = { create: ["Your PBJ Account", "So only you can see and manage your events. No password: we email you a link.", "Create my account", "Already have an account?", "Sign in"],
                    back: ["Welcome back", "Type your email and we send you a sign-in link. No password.", "Email me a link", "New here?", "Create an account"] };
    let mode = "create", headLetters = [];
    const words = () => {
      const [t, sub, btn, q, sw] = WORDS[mode], h = app.querySelector("h1");
      // the headline lettering is redone for the new words, and the old letters are let go so switching back and forth doesn't pile them up
      headLetters.forEach((l) => l.dispose());
      h.textContent = t; delete h.dataset.cut; h.removeAttribute("aria-label"); headLetters = after(h.parentElement) || [];
      app.querySelector(".signin-sub").textContent = sub; form.querySelector("[data-go]").textContent = btn;
      form.querySelector("[data-q]").textContent = q; form.querySelector("[data-switch]").textContent = sw;
      form.querySelectorAll(".su-extra").forEach((f) => { f.hidden = mode === "back"; });
      form.querySelectorAll(".bad").forEach((f) => f.classList.remove("bad"));
      document.title = t + " — PeanutButterJelly.fun"; say("");
    };
    // The role dropdown, in the website's own style (the top bar's cards): opens on tap, closes on outside tap or Escape
    const dd = form.querySelector(".su-dd"), ddBtn = dd.querySelector(".su-dd-btn"), ddMenu = dd.querySelector(".su-dd-menu");
    const ddClose = () => { ddMenu.hidden = true; ddBtn.setAttribute("aria-expanded", "false"); };
    const ddPick = (v) => {
      $("w-kind").value = v; $("w-kind-val").textContent = v || "Pick the closest one"; $("w-kind-val").classList.toggle("su-ph", !v);
      ddMenu.querySelectorAll("button").forEach((b) => { const on = b.dataset.v === v; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
      $("w-f-kind").classList.remove("bad");
    };
    ddBtn.addEventListener("click", (e) => { e.stopPropagation(); const open = ddMenu.hidden; ddMenu.hidden = !open; ddBtn.setAttribute("aria-expanded", open); if (open) (ddMenu.querySelector(".on") || ddMenu.querySelector("button")).focus(); });
    ddMenu.addEventListener("click", (e) => { e.stopPropagation(); const b = e.target.closest("button[data-v]"); if (!b) return; ddPick(b.dataset.v); ddClose(); ddBtn.focus(); });
    dd.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { ddClose(); ddBtn.focus(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); if (ddMenu.hidden) { ddBtn.click(); return; }
        const items = [...ddMenu.querySelectorAll("button")], i = items.indexOf(document.activeElement);
        items[Math.max(0, Math.min(items.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))].focus();
      }
    });
    form.addEventListener("click", ddClose);
    form.querySelector("[data-switch]").addEventListener("click", () => { mode = mode === "create" ? "back" : "create"; words(); });
    words();
    if (!matchMedia("(hover: none)").matches) $("w-name").focus({ preventScroll: true }); // on phones this would pop the keyboard up before they ask for it
    wireGoogle(form, "/dashboard.html", (t) => say(t, "bad"));
    if (linkError) say(linkError.includes("expired") ? "That link has expired. Ask for a new one." : linkError, "bad");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const address = $("w-email").value.trim(), name = $("w-name").value.trim(), kind = $("w-kind").value, creating = mode === "create";
      $("w-f-name").classList.toggle("bad", creating && !name);
      $("w-f-kind").classList.toggle("bad", creating && !kind);
      $("w-f-email").classList.toggle("bad", !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address));
      if (creating && !name) { $("w-name").focus(); say("Add your name.", "bad"); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address)) { $("w-email").focus(); say("Type a valid email address.", "bad"); return; }
      if (creating && !kind) { ddBtn.focus(); say("Pick the one closest to you.", "bad"); return; }
      go.disabled = true; say("Sending…");
      const blank = (v) => v.trim() || null;
      if (creating) savePending({ email: address.toLowerCase(), full_name: name, host_kind: kind, phone: blank($("w-phone").value), link: blank($("w-link").value) });
      try {
        const { error } = await sendLink(address, "/dashboard.html");
        if (error) say(error.status === 429 ? "Too many links asked for. Try again in a few minutes." : error.message, "bad");
        else say(`Check ${address} for your link. Tap it and you're in. You can close this tab.`, "good");
      } catch { say("Couldn't reach the sign-in service. Check your connection and try again.", "bad"); }
      go.disabled = false;
    });
    // Signing in on another tab (or the link opening this one) lets them straight in
    const sb = await client();
    const { data } = sb.auth.onAuthStateChange((_ev, s) => { if (s) { data.subscription.unsubscribe(); headLetters.forEach((l) => l.dispose()); headLetters = []; resolve(s); } });
  });
}

// "Tell us about you": the first time it leads into the dashboard; later (#/profile) it edits the same details.
export function profileForm(app, after, session, me) {
  return new Promise((resolve) => {
    me = { ...me, host_kind: currentKind(me.host_kind) };
    document.title = "Welcome — PeanutButterJelly.fun";
    // Anything already on their profile (made in For You) isn't asked again
    const need = { photo: !me.avatar_url && !me.full_name, name: !me.full_name, kind: !me.host_kind, phone: !canRing(me.phone), link: !me.link, about: !me.about };
    // the same cards, phone box and call switch as "Hosting with PBJ" in For You
    const kinds = HOST_KINDS.map(([k, d]) => `<label class="wk-kind"><input type="radio" name="kind" value="${esc(k)}" data-about="${esc(d)}" /><svg viewBox="0 0 24 24" aria-hidden="true">${KIND_ICON[k] || ""}</svg><b>${esc(k)}</b><span class="wk-sr">: ${esc(d)}</span></label>`).join("");
    const phone = splitPhone(me.phone);
    const LINK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.6 1.6M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.6-1.6"/></svg>';
    app.innerHTML = `<div class="welcome">
      <div class="create-head"><h1 class="cut">Welcome to PBJ</h1>
        <p>${me.full_name ? "Just the hosting details we don't have yet. The rest comes from your profile." : "A few quick things about you, then you can list your first event."}</p></div>
      <form class="card welcome-card" novalidate>
        <p class="welcome-who">Signed in as <b>${esc(session.user.email)}</b></p>
        ${need.photo ? `<div class="field w-photo"><span class="lab">Your photo <span class="opt">Optional</span></span>
          <div class="w-photo-row"><span class="w-avatar">${esc((session.user.email || "?").trim().slice(0, 1).toUpperCase())}</span>
            <label class="btn ghost small w-pick">Add photo<input type="file" accept="image/jpeg,image/png,image/webp" hidden /></label>
            <button type="button" class="btn ghost small w-unpick" hidden>Remove photo</button></div></div>` : ""}
        ${need.name ? `<div class="field" id="w-f-name"><label for="w-name">Your name <span class="req">*</span></label>
          <input id="w-name" class="box" type="text" autocomplete="name" maxlength="120" placeholder="e.g. Asha Kulkarni" />
          <p class="err">Please add your name.</p></div>` : ""}
        ${need.kind ? `<div class="field" id="w-f-kind"><span class="lab">I'm hosting as <span class="req">*</span></span>
          <div class="wk-kinds">${kinds}</div>
          <p class="wk-about" aria-hidden="true"></p>
          <p class="err">Pick the one closest to you.</p></div>` : ""}
        <div class="wk-fields">
        ${need.phone ? `<div class="field"><label for="w-phone">Phone / WhatsApp <span class="opt" data-need>Optional</span></label>
          <div class="wk-phone"><select id="w-code" class="box" aria-label="Country code">${DIAL_CODES.map(([c, n]) => `<option value="${c}" ${phone.code === c ? "selected" : ""}>${n} ${c}</option>`).join("")}<option value="" ${phone.code ? "" : "selected"}>Other</option></select>
          <input id="w-phone" class="box" type="tel" inputmode="tel" autocomplete="tel-national" maxlength="32" value="${esc(phone.number)}" /></div></div>` : ""}
        ${need.link ? `<div class="field"><label for="w-link">Instagram or website <span class="opt">Optional</span></label>
          <div class="wk-link">${LINK}<input id="w-link" class="box" type="text" inputmode="url" autocapitalize="off" spellcheck="false" maxlength="300" /></div></div>` : ""}
        </div>
        ${need.about ? `<div class="field"><label for="w-about">Tell us about you <span class="opt">Optional · on your public profile</span></label>
          <textarea id="w-about" class="box" rows="3" maxlength="600" placeholder="What do you host, and where in Mumbai?"></textarea></div>` : ""}
        <div class="wk-call"><b id="w-call-t">Book me a pilot host / sponsor call</b><button type="button" id="w-call" class="wk-switch" role="switch" aria-checked="${Boolean(me.wants_call)}" aria-labelledby="w-call-t" aria-describedby="w-call-note"></button></div>
        <fieldset class="wk-when" ${me.wants_call ? "" : "hidden"}><legend>Best time <i>optional</i></legend>${[["evening", "Weekday evening"], ["weekend", "Weekend"]].map(([v, l]) => `<label><input type="radio" name="when" value="${v}" ${me.call_when === v ? "checked" : ""} /><span>${l}</span></label>`).join("")}</fieldset>
        <p class="wk-small" id="w-call-note">We'll reach out within 2 working days. Your number is private: only used for this call and your events.</p>
        <p class="welcome-msg" role="status" aria-live="polite"></p>
        <div class="nav"><button class="btn ghost" type="button" data-out>Sign out</button><button class="btn" type="submit">Take me to my dashboard</button></div>
      </form></div>`;
    after();
    const form = app.querySelector("form"), msg = form.querySelector(".welcome-msg"), go = form.querySelector("[type=submit]");
    const $ = (id) => form.querySelector("#" + id);
    form.querySelectorAll("[name=kind]").forEach((r) => r.addEventListener("change", () => { form.querySelector(".wk-about").textContent = r.dataset.about; $("w-f-kind")?.classList.remove("bad"); }));
    const callOn = () => $("w-call").getAttribute("aria-checked") === "true";
    const phoneNow = () => ($("w-phone") ? joinPhone($("w-code").value, $("w-phone").value) : me.phone);
    const needs = () => { const on = callOn(); form.querySelector(".wk-when").hidden = !on; const n = form.querySelector("[data-need]"); if (n) n.textContent = on ? "Needed for the call" : "Optional"; };
    $("w-call").addEventListener("click", () => { $("w-call").setAttribute("aria-checked", String(!callOn())); needs(); settled(); });
    const settled = () => { if (msg.textContent === NEED_NUMBER || msg.textContent === NEED_CODE) msg.textContent = ""; }; // the warning goes once they act on it
    numbersOnly($("w-phone"));
    $("w-phone")?.addEventListener("input", settled);
    $("w-code")?.addEventListener("change", settled);
    needs();
    // The photo: uploading locks the picker (so two uploads can't race), and photos that end up unused are deleted
    const original = me.avatar_url || null;
    let avatar = original, uploading = false;
    const pic = form.querySelector(".w-photo input"), face = form.querySelector(".w-avatar"); // only there when there is no photo yet
    const pick = form.querySelector(".w-pick"), unpick = form.querySelector(".w-unpick");
    const initial = () => esc((name0() || session.user.email || "?").trim().slice(0, 1).toUpperCase());
    const name0 = () => form.querySelector("#w-name")?.value || me.full_name;
    const paintFace = () => {
      face.style.backgroundImage = avatar ? `url('${avatar}')` : "";
      face.innerHTML = avatar ? "" : initial();
      pick.firstChild.textContent = avatar ? "Change photo" : "Add photo";
      unpick.hidden = !avatar;
    };
    const lock = (on) => { uploading = on; pic.disabled = on; pick.classList.toggle("is-busy", on); unpick.disabled = on; };
    pic?.addEventListener("change", async () => {
      const file = pic.files[0]; pic.value = "";
      if (!file || uploading) return;
      lock(true); msg.textContent = "Uploading photo…"; msg.dataset.tone = "";
      let local = ""; // the photo shows at once from the browser's own copy; the upload finishes behind it
      try {
        const blob = await shrinkImage(file, 400);
        const prev = avatar;
        local = URL.createObjectURL(blob);
        avatar = local; paintFace();
        try {
          const url = await uploadImage(session, blob, "profile");
          if (prev !== original) removeImages(session, [prev]); // an earlier pick that was never saved
          avatar = url; msg.textContent = "";
        } catch (err) { avatar = prev; throw err; } // back to the photo they had
        paintFace();
      } catch (err) { paintFace(); msg.textContent = imageMessage(err); msg.dataset.tone = "bad"; }
      if (local) URL.revokeObjectURL(local);
      lock(false);
    });
    unpick?.addEventListener("click", () => {
      if (avatar !== original) removeImages(session, [avatar]);
      avatar = null;
      paintFace();
    });
    form.querySelector("[data-out]")?.addEventListener("click", async () => { try { await signOut(); } finally { location.reload(); } });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = need.name ? $("w-name").value.trim() : me.full_name, kind = need.kind ? form.querySelector("[name=kind]:checked")?.value : me.host_kind;
      $("w-f-name")?.classList.toggle("bad", !name);
      $("w-f-kind")?.classList.toggle("bad", !kind);
      if (!name) { $("w-name").focus(); return; }
      if (!kind) { form.querySelector("[name=kind]").focus(); return; }
      if (uploading) { msg.textContent = "Wait a moment, your photo is still uploading."; return; }
      // a pilot call needs a number to ring
      if ($("w-phone") && needsCode($("w-code").value, $("w-phone").value)) { msg.textContent = NEED_CODE; msg.dataset.tone = "bad"; $("w-phone").focus(); return; }
      if (callOn() && !canRing(phoneNow())) { msg.textContent = NEED_NUMBER; msg.dataset.tone = "bad"; $("w-phone")?.focus(); return; }
      go.disabled = true; msg.textContent = "Saving…"; msg.dataset.tone = "";
      const blank = (v) => v.trim() || null;
      const typed = (id, kept) => ($(id) ? blank($(id).value) : kept);
      try {
        const saved = await saveMe(session, {
          full_name: name, host_kind: kind, avatar_url: avatar, phone: $("w-phone") ? phoneNow() || null : me.phone, link: typed("w-link", me.link),
          about: typed("w-about", me.about), wants_call: callOn(), call_when: callOn() ? form.querySelector("[name=when]:checked")?.value || null : null, onboarded: true,
        });
        if (original && original !== avatar) removeImages(session, [original]); // the replaced photo stops being reachable
        resolve(saved);
      } catch {
        go.disabled = false;
        msg.textContent = "Couldn't save. Check your connection and try again."; msg.dataset.tone = "bad";
      }
    });
    if (matchMedia("(pointer: fine)").matches) $("w-name")?.focus({ preventScroll: true });
  });
}
