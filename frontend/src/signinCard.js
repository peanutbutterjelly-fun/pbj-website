// The one sign-in pop-up, shared everywhere: the same card as the home page's top-nav "[Sign in]" —
// an email field, the round arrow button, and "tap the link in your email". Pages that can't anchor it
// to the nav show it centered over a dimmed backdrop. Google sign-in appears when it's switched on.
import { sendLink, googleButtonHtml, wireGoogle } from "./auth.js";
import "./signinCard.css";

const escText = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** The card itself (for a place that already has a shell to put it in). */
export const signinCardHtml = (message = "") => `
  <p class="sic-head" id="sic-head">Sign in</p>
  ${message ? `<p class="sic-why">${escText(message)}</p>` : ""}
  <form class="sic-form" novalidate>
    ${googleButtonHtml()}
    <div class="sic-row">
      <input type="email" name="email" autocomplete="email" inputmode="email" placeholder="Punch in your email here" aria-label="Your email" required />
      <button type="submit" class="sic-go" aria-label="Email me a link" title="Email me a link"><svg viewBox="0 0 24 24" width="1.4em" height="1.4em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>
    </div>
    <p class="sic-msg" role="status" aria-live="polite" hidden></p>
  </form>`;

/** Wire the card: the email goes out as a sign-in link that lands back on `next`. */
export function wireSigninCard(root, next = location.pathname) {
  const say = (text, tone = "") => { const m = root.querySelector(".sic-msg"); if (!m) return; m.textContent = text; m.dataset.tone = tone; m.hidden = !text; };
  wireGoogle(root, next, (t) => say(t, "bad"));
  root.querySelector(".sic-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = root.querySelector("input[name=email]"), address = input.value.trim();
    if (!input.checkValidity() || !address) { say("Type a valid email address.", "bad"); input.focus(); return; }
    const go = root.querySelector(".sic-go"); go.disabled = true; say("Sending…");
    try {
      const { error } = await sendLink(address, next);
      if (error) say(error.status === 429 ? "Too many links asked for. Try again in a few minutes." : "Couldn't send the link. Check the address and try again.", "bad");
      else say(`Check ${address} for your sign-in link.`, "good");
    } catch { say("Couldn't reach the sign-in service. Check your connection and try again.", "bad"); }
    finally { go.disabled = false; }
  });
}

/** The card as a centered pop-up. message is the one line of context ("Sign in to join this plan…"). */
export function openSigninCard({ message = "", next = location.pathname } = {}) {
  const old = document.querySelector(".sic-back"); old?.sicClose?.(); old?.remove(); // its closer drops the Escape listener too
  const back = document.createElement("div"); back.className = "sic-back";
  back.innerHTML = `<div class="sic-card" role="dialog" aria-modal="true" aria-labelledby="sic-head"><button type="button" class="sic-x" aria-label="Close">×</button>${signinCardHtml(message)}</div>`;
  const wasOn = document.activeElement;
  const close = () => { document.removeEventListener("keydown", onKey); back.classList.remove("show"); setTimeout(() => back.remove(), 200); if (document.body.contains(wasOn)) wasOn.focus?.({ preventScroll: true }); };
  back.sicClose = close;
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  back.addEventListener("click", (e) => { if (e.target === back || e.target.closest(".sic-x")) close(); });
  wireSigninCard(back, next);
  document.body.append(back);
  requestAnimationFrame(() => { back.classList.add("show"); back.querySelector("input")?.focus({ preventScroll: true }); });
  return close;
}
