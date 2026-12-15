// "Verify your identity": one pop-up and one yes/no answer, shared by the member app (the PBJ account, /account) and the host dashboard.
//   isVerified()                 -> true once the person has finished the check
//   needVerified(reason)         -> Promise<boolean>. Resolves true straight away if verified; otherwise opens the pop-up and
//                                   resolves true only if they finish, false if they tap "Not now" or close it.
//   idStatus()                   -> "none" | "verified"
// Who needs it: hosts publishing events, planners creating Sponty plans, and anyone joining a Sponty plan ("I'm in").
// Browsing needs nothing, so people can make an account and skip it at first.
//
// STAND-IN: no third-party ID service is connected yet, so finishing the pop-up marks the person verified right away
// (DEMO_AUTO_VERIFY) and the two photos are NOT kept or sent anywhere. When a real service is chosen, replace `runCheck`.
// The answer is kept in this browser under a Spontys key, so it is shared by both pages and cleared when the member signs out.
import "./verify.css";
import { savedUserId } from "./auth.js";
import { createCutLetter } from "./cutword.js";
import { PREFIX, read, write, esc } from "./spontysStore.js";

const KEY = PREFIX + "identity";
const DEMO_AUTO_VERIFY = true;
// The answer belongs to the account that gave it: someone else signing in on this browser is asked again
export const idStatus = () => { const v = read(KEY, null); return v?.status === "verified" && (v.uid || "") === savedUserId() ? "verified" : "none"; };
export const isVerified = () => idStatus() === "verified";
export const verifiedInfo = () => read(KEY, null);

/** Why the pop-up is showing: the line under the title. */
const WHY = {
  post: "To create events and plans, we need to know you're a real person.",
  host: "Before you host an event, we need to know you're a real person.",
  plan: "Before you plan a Sponty, we need to know you're a real person.",
  join: "Sponty plans are for verified people only. It keeps everyone safe.",
  profile: "A quick check so hosts and planners know you're real.",
};
const ID_TYPES = ["Aadhaar", "PAN", "Passport", "Driving licence"];
export const ICON = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z"/><path d="M9 12l2.2 2.2L15.5 10"/></svg>`;
const CAM = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>`;

// The real check would happen here (send the photos to the ID service, wait for its answer).
// stillOpen(): false once the person closed the pop-up, so a check they walked away from never marks them verified.
// Returns true only if the answer was really saved in this browser.
const runCheck = async ({ idType, stillOpen }) => {
  await new Promise((r) => setTimeout(r, 1300));
  if (!DEMO_AUTO_VERIFY || !stillOpen()) return false;
  return write(KEY, { status: "verified", at: Date.now(), idType, uid: savedUserId() }) === true;
};

// The title is cut paper letters, like the site's headlines. The letters are let go when the pop-up closes.
const cutTitle = (h, letters) => {
  const text = h.textContent.replace(/\s+/g, " ").trim();
  h.setAttribute("aria-label", text); h.textContent = "";
  text.split(" ").forEach((word, i, all) => {
    const w = document.createElement("span"); w.className = "w"; w.setAttribute("aria-hidden", "true");
    [...word].forEach((ch) => {
      const l = createCutLetter(ch, { fill: "var(--pop, #f0a830)", shadow: "var(--brown, #463721)" });
      if (l) { letters.push(l); w.append(l.el); } else w.append(document.createTextNode(ch));
    });
    h.append(w); if (i < all.length - 1) h.append(" ");
  });
};

let open = null;
/** True on the live site while there is no real ID service: nobody is asked, and nobody is shown as verified. */
export const checkOff = DEMO_AUTO_VERIFY && !import.meta.env.DEV;

export function needVerified(reason = "post") {
  // The pretend check is only for trying things out on this computer: the live site never shows a pop-up that asks for ID photos it can't check
  if (isVerified() || checkOff) return Promise.resolve(true);
  if (open) return open;
  open = new Promise((resolve) => {
    const prev = document.activeElement;
    const back = document.createElement("div");
    back.className = "vf-back";
    back.innerHTML = `<div class="vf-card" role="dialog" aria-modal="true" aria-labelledby="vf-title">
      <button type="button" class="vf-x" aria-label="Close">×</button>
      <div class="vf-body">
        <span class="vf-ico">${ICON}</span>
        <h2 id="vf-title" class="vf-title">Verify your identity</h2>
        <p class="vf-sub">${esc(WHY[reason] || WHY.post)}</p>
        <ul class="vf-why"><li>Only used to check it's really you</li><li>Other people never see your ID</li><li>Takes about a minute</li></ul>
        <form class="vf-form" novalidate>
          <fieldset class="vf-types"><legend>Pick an ID</legend>${ID_TYPES.map((t, i) => `<label class="vf-chip"><input type="radio" name="idt" value="${esc(t)}" ${i === 0 ? "checked" : ""}><span>${esc(t)}</span></label>`).join("")}</fieldset>
          <div class="vf-shots">
            <label class="vf-shot" data-shot="id" role="button" tabindex="0"><input type="file" accept="image/*" hidden><span class="vf-shot-i">${CAM}</span><b>Photo of your ID</b><small>Front side, clear and flat</small></label>
            <label class="vf-shot" data-shot="selfie" role="button" tabindex="0"><input type="file" accept="image/*" capture="user" hidden><span class="vf-shot-i">${CAM}</span><b>A selfie</b><small>Face the camera, good light</small></label>
          </div>
          <p class="vf-msg" role="alert" hidden></p>
          <button type="submit" class="vf-go" disabled>Verify me</button>
          <button type="button" class="vf-skip">Not now</button>
        </form>
      </div>
      <div class="vf-done" hidden><span class="vf-ico ok">${ICON}</span><h2 id="vf-done-title" class="vf-title">You're verified</h2><p class="vf-sub">Thanks! You can host events and join Sponty plans now.</p><button type="button" class="vf-go vf-cont">Continue</button></div>
    </div>`;
    const $ = (s) => back.querySelector(s);
    const form = $(".vf-form"), go = $(".vf-go"), msg = $(".vf-msg");
    const files = { id: null, selfie: null };
    const letters = [];
    let closed = false;
    const finish = (ok) => {
      if (closed) return;
      closed = true;
      document.removeEventListener("keydown", onKey);
      document.documentElement.classList.remove("vf-lock");
      back.classList.remove("show"); setTimeout(() => { letters.forEach((l) => l.dispose()); back.remove(); }, 220);
      open = null; try { prev?.focus?.(); } catch {}
      if (ok) window.dispatchEvent(new Event("pbj-identity"));
      resolve(ok);
    };
    // Keyboard: Escape closes; Tab and Shift+Tab go round the pop-up's own buttons and never reach the page behind it
    const tabbable = () => [...back.querySelectorAll("button, input:not([type=file]), [tabindex='0']")]
      .filter((el) => !el.disabled && el.getClientRects().length && !(el.type === "radio" && !el.checked));
    const onKey = (e) => {
      if (e.key === "Escape") { finish(isVerified()); return; }
      if (e.key !== "Tab") return;
      const list = tabbable(); if (!list.length) return;
      const first = list[0], last = list[list.length - 1], at = document.activeElement;
      if (!back.contains(at)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    back.addEventListener("click", (e) => { if (e.target === back) finish(false); });
    $(".vf-x").addEventListener("click", () => finish(false));
    $(".vf-skip").addEventListener("click", () => finish(false));
    $(".vf-cont").addEventListener("click", () => finish(true));
    back.querySelectorAll(".vf-shot").forEach((tile) => {
      const input = tile.querySelector("input");
      // The photo tiles work from the keyboard too: Enter or Space opens the photo picker
      tile.addEventListener("keydown", (e) => { if (e.target === tile && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); input.click(); } });
      input.addEventListener("change", () => {
        const f = input.files?.[0], k = tile.dataset.shot;
        if (!f || !/^image\//.test(f.type)) { files[k] = null; tile.classList.remove("got"); tile.querySelector("small").textContent = k === "id" ? "Front side, clear and flat" : "Face the camera, good light"; go.disabled = true; return; }
        files[k] = f; tile.classList.add("got"); tile.querySelector("small").textContent = "Added ✓ Tap to change";
        go.disabled = !(files.id && files.selfie); msg.hidden = true;
      });
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!(files.id && files.selfie)) return;
      go.disabled = true; go.textContent = "Checking…"; msg.hidden = true;
      let ok = false;
      try { ok = await runCheck({ idType: form.idt.value, stillOpen: () => !closed }); } catch { ok = false; }
      if (closed) return; // they closed the pop-up while it was checking: nothing more to show
      if (!ok) { go.disabled = false; go.textContent = "Verify me"; msg.textContent = "We couldn't check that just now. Please try again."; msg.hidden = false; return; }
      $(".vf-body").hidden = true; $(".vf-done").hidden = false; $(".vf-card").setAttribute("aria-labelledby", "vf-done-title"); cutTitle($(".vf-done .vf-title"), letters); $(".vf-cont").focus();
    });
    document.documentElement.classList.add("vf-lock");
    document.body.append(back);
    cutTitle($("#vf-title"), letters);
    setTimeout(() => { back.classList.add("show"); (back.querySelector(".vf-chip input") || $(".vf-x")).focus({ preventScroll: true }); }, 20);
  });
  return open;
}
