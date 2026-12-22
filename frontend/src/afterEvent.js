// The "After the event" card on a finished event's host pages: how it went, run it again, keep the guest list,
// and one thank-you message to the people who came. The numbers, the list and the message all come from the server
// (backend/app/api/routes/after_event.py), which only answers the event's host.
import { apiCall, apiReady, currentSession } from "./auth.js";

const plural = (n, one, many) => (n === 1 ? one : many);
// A spreadsheet must never read a name as a formula
const cell = (v) => { const s = String(v ?? ""); return `"${(/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
const STATUS = { going: "Had a spot", requested: "Asked, not answered", waitlist: "Waiting list", declined: "Declined" };

export function guestCsv(people) {
  const rows = [["Name", "Handle", "Status", "Spots", "Came", "Ticket code"],
    ...people.map((p) => [p.name, p.handle || "", STATUS[p.status] || p.status, p.spots, p.checked_in_at ? "Yes" : "No", p.code])];
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}

function save(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function mountAfter(k, ev, box, plan) {
  const { esc, toast, ic, runAgain } = k;
  const cancelled = ev.status === "cancelled";
  const session = apiReady() ? await currentSession() : null;
  let state = null, writing = false;
  const call = (path, opts) => apiCall(session, `/api/events/${encodeURIComponent(ev.id)}${path}`, opts);

  const numbers = () => {
    if (!state) return "";
    const items = [...(plan ? [[state.asked, "Asked to join"]] : []), [state.had_spot, plan ? "Accepted" : "Had a spot"],
      [state.used_check_in ? state.came : "—", "Came"]];
    return `<div class="hc-after-nums" style="--n:${items.length}">${items.map(([n, label]) => `<div><b>${n}</b><span>${label}</span></div>`).join("")}</div>
      ${!state.used_check_in && state.had_spot ? `<p class="hc-meta">Nobody was checked in at the door, so there's no count of who came.</p>` : ""}`;
  };

  const thanks = () => {
    if (!state || cancelled) return "";
    if (state.thanks) return `<p class="hc-meta">Thank-you sent to ${state.thanks.people} ${plural(state.thanks.people, "person", "people")}: “${esc(state.thanks.body)}”</p>`;
    if (!writing) return "";
    return `<form class="hc-after-form"><textarea name="t" maxlength="600" aria-label="Your thank-you message">${esc(`Thank you for coming to ${ev.title || "the event"}! It was lovely having you.`)}</textarea>
      <div class="hc-row"><small class="hc-meta">Goes to ${state.reach} ${plural(state.reach, "person", "people")}, once. It can't be taken back.</small>
      <span class="hc-acts"><button type="button" class="btn small ghost" data-cancel>Not now</button><button type="submit" class="btn small">Send thank-you</button></span></div></form>`;
  };

  const draw = () => {
    if (!box.isConnected) return;
    box.innerHTML = `<section class="card hc-card hc-after"><h2>After the event</h2>${numbers()}
      <div class="hc-after-acts">
        <button type="button" class="btn small" data-again>${ic("copy", "1.1em")}Run it again</button>
        ${state?.can_thank && !writing ? `<button type="button" class="btn small ghost" data-thank>${ic("chat", "1.1em")}Say thank you</button>` : ""}
        ${state && state.asked ? `<button type="button" class="btn small ghost" data-csv>Download guest list</button>` : ""}
      </div>${thanks()}</section>`;
    box.querySelector("[data-again]").addEventListener("click", () => runAgain(ev));
    box.querySelector("[data-thank]")?.addEventListener("click", () => { writing = true; draw(); box.querySelector("textarea").focus(); });
    box.querySelector("[data-cancel]")?.addEventListener("click", () => { writing = false; draw(); });
    box.querySelector("[data-csv]")?.addEventListener("click", async () => {
      try {
        const { people } = await call("/guest-list");
        save(`${(ev.title || "event").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "event"}-guests.csv`, guestCsv(people));
      } catch { toast("Couldn't download the list. Try again."); }
    });
    box.querySelector("form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const body = e.target.t.value.trim(), send = e.target.querySelector("[type=submit]");
      if (!body) { toast("Write a message first"); return; }
      send.disabled = true;
      try {
        const { people } = await call("/thanks", { method: "POST", body: { body } });
        toast(`Thank-you sent to ${people} ${plural(people, "person", "people")}`);
        writing = false; await load();
      } catch (err) { send.disabled = false; toast(err.detail && typeof err.detail === "string" ? err.detail : "Couldn't send it. Try again."); }
    });
  };

  const load = async () => {
    if (session) { try { state = await call("/after"); } catch { state = null; } } // offline: "Run it again" still works
    draw();
  };
  draw();
  await load();
}
