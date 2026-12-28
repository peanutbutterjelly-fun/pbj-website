// The payment screens, all drawn as a PBJ ticket: checkout (the order, plus where to reach the guest), then "Payment done" or "Payment failed".
// Payments aren't connected yet, so "Pay" charges nothing and only openPaymentResult (for the payment company, later) shows the result screens.
// "cover" (optional) is the event's photo, shown on the back of the order ticket.
// "lines" is one entry per kind of ticket ({ label, amount } before GST); gst, saved and total are numbers in rupees.
import { rupees } from "./gst.js";
import { createCutLetter } from "./cutword.js";
import { linkQrSvg } from "./qrLink.js";
import { FAIL_FACE } from "./failFace.js";
import { currentSession, fetchMe, hasSavedSession } from "./auth.js";
import { qrSvg } from "./qr.js";
import "./checkout.css";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const row = (label, value, cls = "") => `<p class="co-row ${cls}"><span>${esc(label)}</span><b>${value}</b></p>`;

// "Payment done": one long ticket stub. Thank you on top, the details under the first tear line, the ticket's QR code under the second.
// order.ticketId and order.payer ({ name, type, detail, brand }) come from the payment company once one is connected.
// Every size and position below is measured from the owner's reference, on a ticket 623 units wide (see checkout.css)
const at = (cls, y, html) => `<div class="sl-at ${cls}" style="--y:${y}">${html}</div>`;
// How it was paid. type: "upi" | "card" | "netbanking" | "wallet"; detail: the UPI ID, last four digits, bank or wallet name.
const PAID_BY = {
  upi: ["UPI", '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>'],
  card: ["Card ••••", '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6 15h4"/>'],
  netbanking: ["Net banking ·", '<path d="M3 9.5 12 4l9 5.5ZM6 12v5M10 12v5M14 12v5M18 12v5M3 20h18"/>'],
  wallet: ["Wallet ·", '<rect x="3" y="6" width="18" height="14" rx="2.5"/><path d="M5.5 6 16 3.5V6M21 11h-5a2 2 0 0 0 0 4h5"/>'],
};
const payBox = ({ name, type, detail, brand }) => {
  const [label, icon] = PAID_BY[type] || ["Paid online", PAID_BY.card[1]];
  const mark = brand === "mastercard" ? '<span class="sl-dots" aria-hidden="true"></span>'
    : `<svg class="sl-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>`;
  return `<div class="sl-pay">${mark}<p><b>${esc(name)}</b><span>${label}${type === "upi" ? " ·" : ""} ${esc(detail)}</span></p></div>`;
};
const slip = ({ when, total, ticketId, payer, free }) => {
  const qr = ticketId ? (free ? qrSvg(ticketId, "Your ticket as a QR code") : linkQrSvg(ticketId, "Your ticket's QR code")) : null;
  return `<div class="co-col co-done">
    <div class="co-printer" aria-hidden="true"><i class="co-led"></i></div>
    <div class="co-feed"><div class="co-slip">
      <div class="sl-a">
        ${at("sl-party", 89, '<span aria-hidden="true">🎉</span>')}
        ${at("sl-title", 188, '<h1 id="co-h" class="cut" aria-label="Thank you!"></h1>')}
        ${at("sl-sub", 247, "<p>Your ticket has been issued<br>successfully</p>")}
      </div>
      <div class="sl-b">
        <svg class="sl-dash" viewBox="0 0 623 2" preserveAspectRatio="none" aria-hidden="true"><path d="M110 1h4M119 1H513"/></svg>
        ${ticketId ? at("sl-l", 75, `<small>${free ? "Door code" : "Ticket ID"}</small>`) + at("sl-l", 112, `<b>${esc(free && /^[0-9A-F]{8}$/.test(ticketId) ? ticketId.slice(0, 4) + " " + ticketId.slice(4) : ticketId)}</b>`) : ""}
        ${at("sl-r", 75, "<small>Amount</small>") + at("sl-r", 112, `<b>${free ? "Free" : rupees(total)}</b>`)}
        ${at("sl-l", 177, "<small>Date &amp; time</small>") + at("sl-l", 214, `<b>${esc(when)}</b>`)}
        ${payer ? payBox(payer) : ""}
      </div>
      <div class="sl-c">
        <svg class="sl-perf" viewBox="0 0 623 5" preserveAspectRatio="none" aria-hidden="true"><path d="M-11.5 2.5H640"/></svg>
        ${qr ? at("sl-qr", 105, qr) : ""}
        ${at("sl-bye", 244, "<span>Have a nice day!</span>")}
      </div>
    </div>
      <div class="co-ready" hidden>
        <h2>${free ? "You're in!" : "Payment successful"}</h2>
        <p>You're all set. See you there!</p>
        <button type="button" class="co-print"><svg viewBox="0 0 24 24" width="1.3em" height="1.3em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M7 8V3h10v5M7 17H4v-7h16v7h-3M7 14h10v7H7Z"/></svg>Print ticket</button>
      </div>
    </div>
    <button type="button" class="btn co-pay">Back to event</button>
    <p class="co-msg" role="status" hidden></p>
  </div>`;
};

// The printer, copied from the owner's reference: the ticket peeks out, "Print ticket" feeds it out, then "Back to event" appears.
// How far the paper is out, read off the reference every tenth of a second: it starts gently, eases in the middle, then runs.
const FEED = [0, .03, .07, .125, .17, .21, .24, .26, .27, .29, .31, .32, .33, .36, .39, .43, .47, .53, .58, .65, .72, .78, .85, .92, 1];
const FEED_MS = 2400, STUB = 118; // STUB: how much of the 623-wide ticket peeks out before printing
// A receipt printer's motor moves the paper a line at a time: a quick push, then a tiny stop. STEPS of them follow the FEED curve.
const STEPS = 36;
const along = (t) => { const x = t * (FEED.length - 1), i = Math.min(Math.floor(x), FEED.length - 2); return FEED[i] + (FEED[i + 1] - FEED[i]) * (x - i); };
const motor = (out) => [...Array(STEPS).keys()].flatMap((k) => [
  { offset: k / STEPS, transform: out(along(k / STEPS)) },
  { offset: (k + 0.55) / STEPS, transform: out(along((k + 1) / STEPS)) },
]).concat({ offset: 1, transform: out(1) });
function printer(page) {
  const slip = page.querySelector(".co-slip"), ready = page.querySelector(".co-ready"), back = page.querySelector(".co-pay");
  if (!slip || matchMedia("(prefers-reduced-motion: reduce)").matches) return; // already printed, nothing moves
  const out = (p) => `translateY(calc(${-100 * (1 - p)}% + ${((1 - p) * slip.offsetWidth * STUB) / 623}px))`;
  const print = ready.querySelector(".co-print");
  slip.style.transform = out(0);
  ready.hidden = false;
  back.style.visibility = "hidden";
  print.focus({ preventScroll: true });
  print.addEventListener("click", async (click) => {
    print.disabled = true;
    const machine = page.querySelector(".co-printer");
    machine.classList.add("printing"); // its light blinks red while the paper feeds
    ready.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: "forwards" });
    await slip.animate(motor(out), { duration: FEED_MS, delay: 300, fill: "forwards" }).finished.catch(() => {});
    if (!page.contains(slip)) return;
    slip.getAnimations().forEach((a) => a.cancel());
    slip.style.transform = "";
    machine.classList.remove("printing");
    ready.hidden = true;
    back.style.visibility = "";
    back.animate([{ opacity: 0 }, { opacity: 1 }], 300);
    if (!click.detail) back.focus({ preventScroll: true }); // keyboard only, so a tap leaves no focus ring
  });
}

// The order ticket turns over, by the round button or a tap on the ticket, to show the event's cover photo under the same title
const TURN = '<svg viewBox="0 0 24 24" width="1.3em" height="1.3em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5"/></svg>';
function turner(page) {
  const flip = page.querySelector(".co-flip.has-cover");
  if (!flip) return;
  const btn = flip.querySelector(".co-turn"), front = flip.querySelector(".co-ticket"), back = flip.querySelector(".co-cover");
  const turn = () => {
    const on = flip.classList.toggle("turned");
    btn.setAttribute("aria-pressed", on);
    front.setAttribute("aria-hidden", on); front.inert = on; back.setAttribute("aria-hidden", !on);
    back.querySelector("img").alt = on ? "The event's cover photo" : "";
  };
  btn.addEventListener("click", turn);
  flip.querySelector(".co-card").addEventListener("click", (e) => { if (!e.target.closest(".co-sec")) turn(); });
}

// Why a payment failed, in plain words. order.reason is one of these keys; the payment company's own codes get matched to them
// once one is connected. Anything unknown says only that it didn't go through, so we never blame the bank without knowing.
const REASONS = {
  declined: "Your bank didn't approve the payment",
  balance: "There isn't enough balance in your account",
  details: "The details entered didn't match",
  timeout: "The payment timed out",
  cancelled: "You cancelled the payment",
  limit: "This is over your payment limit",
  card: "This card can't be used",
  unavailable: "Your bank isn't responding right now",
};
const NO_REASON = "The payment didn't go through";

// Where the guest can be reached. It sits on the checkout ticket, above the price; signed-in members find it filled in.
// Kept only while checkout is open: nothing is saved or sent until booking and payments are connected.
const field = (name, label, type, extra) => `<div class="co-field"><label for="co-${name}">${label}</label><input id="co-${name}" name="${name}" type="${type}" required aria-describedby="co-${name}-err" ${extra} /><small id="co-${name}-err" role="alert" hidden></small></div>`;
// Both parts of the ticket fold away to keep it short: the details to a "Send ticket to" summary, the prices to the total
const CHEV = '<svg class="co-chev" viewBox="0 0 24 24" width="1.3em" height="1.3em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const head = (id, label) => `<button type="button" class="co-head" aria-expanded="false" aria-controls="${id}"><span class="co-label">${label}</span>${CHEV}</button>`;
const WHO = `<div class="co-sec co-who">${head("co-form", "Send ticket to")}
  <p class="co-brief"></p>
  <form id="co-form" novalidate hidden>
  ${field("email", "Email", "email", 'autocomplete="email" inputmode="email" maxlength="120" placeholder="you@example.com"')}
  ${field("phone", "Phone", "tel", 'autocomplete="tel" inputmode="tel" maxlength="20" placeholder="+91 98765 43210"')}
  </form></div>`;
function fold(sec, open) {
  const btn = sec.querySelector(".co-head"), body = sec.querySelector(`#${btn.getAttribute("aria-controls")}`);
  btn.setAttribute("aria-expanded", open); body.hidden = !open;
}
const BAD = {
  email: (v) => (!v ? "Add your email" : /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? "" : "That email doesn't look right"),
  // an Indian mobile (with or without +91 or 0), or another country's number written with its + code
  phone: (v) => { const n = v.replace(/[\s().-]/g, ""); return !n ? "Add your phone number" : /^(\+91|91|0)?[6-9]\d{9}$/.test(n) || /^\+(?!91)\d{8,15}$/.test(n) ? "" : "Enter a 10-digit mobile number"; },
};
const say = (input, text) => {
  const err = input.parentElement.querySelector("small");
  err.textContent = text; err.hidden = !text; input.setAttribute("aria-invalid", Boolean(text));
};
function details(page, order) {
  const sec = page.querySelector(".co-who");
  const price = page.querySelector(".co-price");
  price?.querySelector(".co-head").addEventListener("click", () => fold(price, price.querySelector("#co-lines").hidden));
  if (!sec) return;
  const form = sec.querySelector("form");
  const kept = (order.contact ||= { email: "", phone: "" });
  const inputs = [...form.querySelectorAll("input")];
  const complete = () => inputs.every((i) => !BAD[i.name](i.value.trim()));
  const open = (yes) => {
    fold(sec, yes);
    const brief = sec.querySelector(".co-brief");
    brief.hidden = yes;
    brief.replaceChildren(...(complete() ? inputs.flatMap((i, k) => [...(k ? [document.createElement("br")] : []), i.value.trim()]) : ["Add your email and phone"]));
    sec.querySelector(".co-label").textContent = yes ? "Your details" : "Send ticket to";
  };
  let chosen = false; // once the guest opens or closes it, it stays as they left it
  sec.querySelector(".co-head").addEventListener("click", () => { chosen = true; open(form.hidden); });
  inputs.forEach((i) => {
    i.value = kept[i.name];
    i.addEventListener("input", () => { kept[i.name] = i.value; say(i, ""); page.querySelector(".co-msg").hidden = true; });
  });
  open(!complete());
  // a signed-in member's email and phone come from their PBJ account (never over something already typed)
  if (hasSavedSession()) {
    const fill = (name, value) => { const i = form.querySelector(`[name="${name}"]`); if (value && !i.value && document.activeElement !== i) { i.value = kept[name] = value; say(i, ""); } };
    currentSession().then(async (session) => {
      if (!session) return;
      fill("email", session.user?.email);
      fill("phone", (await fetchMe(session))?.phone);
      if (!chosen && complete() && !form.contains(document.activeElement)) open(false);
    }).catch(() => {}); // the boxes simply stay empty
  }
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    inputs.forEach((i) => say(i, BAD[i.name](i.value.trim())));
    const wrong = inputs.find((i) => i.getAttribute("aria-invalid") === "true");
    if (wrong) { open(true); return wrong.focus(); }
    const m = page.querySelector(".co-msg"); m.textContent = "Payments aren't switched on yet, so nothing was charged."; m.hidden = false;
  });
}

// "3 tickets", counted from lines like "2 × Early bird"
const tickets = (lines) => { const n = lines.reduce((a, l) => a + (parseInt(l.label, 10) || 1), 0); return `${n} ${n === 1 ? "ticket" : "tickets"}`; };

// Paid tickets can't be bought until a payment company is connected: flip this to true then.
const PAYMENTS_ON = false;

// What each screen says: its heading, the rows under the tear line, the line of text and the button
const VIEWS = {
  order: ({ lines, gst, saved, total, preview, free, note, ask }) => {
    const closed = !free && !PAYMENTS_ON && !preview; // nothing to pay with yet: show the order, no details to type
    return {
    closed,
    note: closed ? "Paid tickets aren't open yet. Nothing was charged." : free ? note || "" : "",
    heading: ask ? "Your request" : free ? "Your RSVP" : "Checkout",
    sums: `${closed || free ? "" : WHO}<div class="co-sec co-price">${head("co-lines", tickets(lines))}<div id="co-lines" hidden>${lines.map((l) => row(l.label, free ? "Free" : rupees(l.amount))).join("")}${gst > 0 ? row("GST", rupees(gst)) : ""}${saved > 0 ? row("Bulk discount", `− ${rupees(saved)}`) : ""}</div></div>${row("Total", free ? "Free" : rupees(total), "tot")}`,
    button: ask ? "Request to join" : free ? "Confirm RSVP" : closed ? "Opens soon" : `Pay ${rupees(total)}`,
    };
  },
  done: (order) => ({ heading: "Thank you!", custom: slip(order) }),
  failed: ({ title, total, reason }) => ({
    heading: "Payment failed",
    top: `${FAIL_FACE}<p class="co-oops cut" aria-label="Oops!"></p><h2>${esc(Object.hasOwn(REASONS, reason) ? REASONS[reason] : NO_REASON)}</h2><p>Ticket not booked. If money got deducted, check with your bank before trying again.</p>`,
    sums: `<p class="co-event">${esc(title)}</p>${row("Not paid", rupees(total), "tot")}`,
    button: "Try again",
  }),
};

let show = null; // paints a view on the screen that is open

function openScreen(order, first) {
  if (document.querySelector(".co")) return show(first);
  const from = document.activeElement;
  const page = document.createElement("div");
  page.className = "co"; page.setAttribute("role", "dialog"); page.setAttribute("aria-modal", "true"); page.setAttribute("aria-labelledby", "co-h");
  document.body.append(page);
  document.body.classList.add("co-open");
  let letters = [];
  const drop = () => { letters.forEach((l) => l.dispose()); letters = []; };
  show = (name) => {
    drop();
    const v = VIEWS[name](order);
    const info = `<div class="co-top"><h2>${esc(order.title)}</h2><p>${esc(order.when)}</p><p>${esc(order.place)}</p></div>`; // on both sides of the ticket
    const cover = name === "order" && order.cover; // only the order ticket turns over
    page.innerHTML = v.custom || `<div class="co-col${v.top ? " co-fail" : ""}">
      <button type="button" class="co-back">‹ Back</button>
      <h1 id="co-h" class="cut" aria-label="${v.heading}"></h1>
      <div class="co-flip${cover ? " has-cover" : ""}">
        <div class="co-card">
          <div class="co-ticket">
            ${v.top ? `<div class="co-top">${v.top}</div>` : info}
            <div class="co-sums">${v.sums}</div>
          </div>
          ${cover ? `<div class="co-cover" aria-hidden="true">${info}<div class="co-photo"><img src="${esc(cover)}" alt="" /></div></div>` : ""}
        </div>
        ${cover ? `<button type="button" class="co-turn" aria-pressed="false" aria-label="Turn the ticket over to see the event photo">${TURN}</button>` : ""}
      </div>
      ${name === "order" && !v.closed && !order.free ? `<button type="submit" form="co-form" class="btn co-pay">${v.button}</button>` : `<button type="button" class="btn co-pay"${v.closed ? " disabled" : ""}>${v.button}</button>`}
      <p class="co-msg" role="status"${v.note ? "" : " hidden"}>${v.note || ""}</p>
    </div>`;
    // the same moving paper-cut lettering as the site's other headings, on the heading and the "Oops!"
    const cut = (el, text, fill) => text.split(" ").forEach((word, i) => {
      const w = document.createElement("span"); w.className = "w"; w.setAttribute("aria-hidden", "true");
      [...word].forEach((ch) => { const l = createCutLetter(ch, { fill, shadow: "var(--brown)" }); if (l) { letters.push(l); w.append(l.el); } else w.append(ch); });
      el.append(...(i ? [" ", w] : [w]));
    });
    cut(page.querySelector("h1"), v.heading, "var(--pop)");
    const oops = page.querySelector(".co-oops");
    if (oops) cut(oops, "Oops!", "var(--strawberry)");
    page.querySelector(".co-back")?.addEventListener("click", () => history.back());
    turner(page);
    details(page, order);
    page.querySelector(".co-pay").addEventListener("click", async (ev) => {
      if (name === "done") return history.back();
      if (name === "failed") return show("order"); // (on checkout the button sends the details form, see details())
      if (name !== "order" || !order.free || !order.book) return;
      // A free RSVP books for real: the server gives the ticket (or puts them in line), then the receipt prints
      const b = ev.currentTarget, m = page.querySelector(".co-msg");
      b.disabled = true; m.hidden = true;
      const r = await order.book();
      if (!page.isConnected) return; // the screen was closed while the server answered
      if (r.ok && r.status === "going") { order.ticketId = r.code || ""; order.booked?.(r); show("done"); return; }
      b.disabled = false;
      m.textContent = r.ok && r.status === "requested" ? "Request sent! The host will let you know."
        : r.ok && r.status === "waitlist" ? "This one is full, so you're on the waiting list. We'll tell you if a spot opens."
        : r.message || "We couldn't book that just now. Try again in a bit.";
      m.hidden = false;
      if (r.ok) order.booked?.(r);
    });
    page.scrollTop = 0;
    (page.querySelector(".co-back") || page.querySelector(".co-pay")).focus({ preventScroll: true });
    printer(page);
  };
  // the phone's or browser's Back button closes the screen and stays on the event
  history.pushState({ pbjOrder: true }, "");
  const close = () => { removeEventListener("popstate", close); document.removeEventListener("keydown", onKey); drop(); page.remove(); document.body.classList.remove("co-open"); from?.focus?.(); };
  const onKey = (k) => { if (k.key === "Escape") history.back(); };
  addEventListener("popstate", close);
  document.addEventListener("keydown", onKey);
  show(first);
}

export const openOrderSummary = (order) => openScreen(order, "order");
/** For the payment company's answer, once one is connected: paid true shows "Payment done", false "Payment failed". */
export const openPaymentResult = (order, paid) => openScreen(order, paid ? "done" : "failed");
