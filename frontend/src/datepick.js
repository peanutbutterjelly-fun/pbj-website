// A calendar in the website's own style, used instead of the computer's date pop-up.
// enhanceDates(root, enhanceSelects) turns every <input type="date"> inside `root` into a button that opens it. The input stays
// (hidden) and keeps the date as YYYY-MM-DD, so forms and "change" listeners work as before. `min`, `max` and `data-from`
// (the earliest year offered) are respected. Month and year use the website's drop-down menus.
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const parse = (v) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v || ""); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const pretty = (v) => parse(v)?.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) || "";
const ICON = '<svg viewBox="0 0 24 24" width="1.2em" height="1.2em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';

// one listener for the whole page: a tap outside an open calendar closes it
document.addEventListener("click", (e) => document.querySelectorAll(".dp.open").forEach((w) => { if (!e.composedPath().includes(w)) w._close(); }), true);

export function enhanceDates(root, enhanceSelects) {
  root.querySelectorAll('input[type="date"]').forEach((input) => {
    const now = new Date(), today = iso(now.getFullYear(), now.getMonth(), now.getDate());
    const min = input.min, max = input.max, label = input.getAttribute("aria-label") || "Date";
    const lastYear = parse(max)?.getFullYear() ?? now.getFullYear() + 5;
    const firstYear = parse(min)?.getFullYear() ?? (+input.dataset.from || now.getFullYear() - 15);
    const wrap = document.createElement("div"); wrap.className = "dp";
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "dp-btn"; btn.setAttribute("aria-haspopup", "dialog"); btn.setAttribute("aria-expanded", "false");
    const cal = document.createElement("div");
    cal.className = "dp-cal"; cal.setAttribute("role", "dialog"); cal.setAttribute("aria-label", "Choose a date"); cal.hidden = true;
    let view = new Date();
    const face = () => {
      btn.innerHTML = `<span class="${input.value ? "" : "ph"}">${pretty(input.value) || "Pick a date"}</span>${ICON}`;
      btn.setAttribute("aria-label", input.value ? `${label}: ${pretty(input.value)}` : `${label}: pick a date`);
    };
    const paint = () => {
      const y = view.getFullYear(), m = view.getMonth(), days = new Date(y, m + 1, 0).getDate();
      const prevOff = iso(y, m, 1) <= (min || `${firstYear}-01-01`), nextOff = iso(y, m, days) >= (max || `${lastYear}-12-31`);
      let cells = "<span></span>".repeat(new Date(y, m, 1).getDay());
      for (let d = 1; d <= days; d++) {
        const v = iso(y, m, d), on = v === input.value;
        cells += `<button type="button" class="dp-day${on ? " on" : ""}${v === today ? " today" : ""}" data-d="${v}" aria-label="${pretty(v)}" aria-pressed="${on}"${(min && v < min) || (max && v > max) ? " disabled" : ""}>${d}</button>`;
      }
      const years = Array.from({ length: lastYear - firstYear + 1 }, (_, i) => lastYear - i);
      cal.innerHTML = `<div class="dp-head"><button type="button" class="dp-arrow" data-m="-1" aria-label="Previous month"${prevOff ? " disabled" : ""}><span aria-hidden="true">‹</span></button>
          <select data-sel="month" aria-label="Month">${MONTHS.map((n, i) => `<option value="${i}"${i === m ? " selected" : ""}>${n}</option>`).join("")}</select>
          <select data-sel="year" aria-label="Year">${years.map((n) => `<option value="${n}"${n === y ? " selected" : ""}>${n}</option>`).join("")}</select>
          <button type="button" class="dp-arrow" data-m="1" aria-label="Next month"${nextOff ? " disabled" : ""}><span aria-hidden="true">›</span></button></div>
        <div class="dp-grid">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((n) => `<i>${n}</i>`).join("")}${cells}</div>
        ${input.value ? '<button type="button" class="dp-clear" data-clear>Clear</button>' : ""}`;
      enhanceSelects(cal);
    };
    const close = () => { cal.hidden = true; wrap.classList.remove("open", "up"); btn.setAttribute("aria-expanded", "false"); };
    const open = () => {
      const start = parse(input.value) || parse(max && today > max ? max : today);
      view = new Date(start.getFullYear(), start.getMonth(), 1);
      paint(); cal.hidden = false; wrap.classList.add("open"); btn.setAttribute("aria-expanded", "true");
      const r = cal.getBoundingClientRect(); // open upwards when there is no room below
      wrap.classList.toggle("up", r.bottom > innerHeight - 90 && btn.getBoundingClientRect().top > r.height + 16);
    };
    const set = (v) => { input.value = v; face(); close(); btn.focus(); input.dispatchEvent(new Event("change", { bubbles: true })); };
    const go = (y, m) => { // never past the first or last month allowed
      let v = new Date(y, m, 1);
      const lo = parse(min) || new Date(firstYear, 0, 1), hi = parse(max) || new Date(lastYear, 11, 1);
      if (v < new Date(lo.getFullYear(), lo.getMonth(), 1)) v = new Date(lo.getFullYear(), lo.getMonth(), 1);
      if (v > hi) v = new Date(hi.getFullYear(), hi.getMonth(), 1);
      view = v; paint();
    };
    btn.addEventListener("click", () => (cal.hidden ? open() : close()));
    cal.addEventListener("click", (e) => {
      e.preventDefault(); // inside a <label>, a tap on empty space would otherwise press the button again and shut the calendar
      const m = e.target.closest("[data-m]"), d = e.target.closest("[data-d]");
      if (m && !m.disabled) { go(view.getFullYear(), view.getMonth() + +m.dataset.m); cal.querySelector(`[data-m="${m.dataset.m}"]:not(:disabled)`)?.focus(); }
      else if (d && !d.disabled) set(d.dataset.d);
      else if (e.target.closest("[data-clear]")) set("");
    });
    cal.addEventListener("change", (e) => {
      const s = e.target.closest("[data-sel]"); if (!s) return;
      e.stopPropagation(); // the form only hears about the date itself
      go(s.dataset.sel === "year" ? +s.value : view.getFullYear(), s.dataset.sel === "month" ? +s.value : view.getMonth());
      cal.querySelector(`.dd-btn[aria-label^="${s.dataset.sel === "year" ? "Year" : "Month"}"]`)?.focus(); // keep the keyboard (and Escape) in the calendar
    });
    wrap.addEventListener("keydown", (e) => { if (e.key === "Escape" && !cal.hidden) { e.stopPropagation(); close(); btn.focus(); } });
    wrap._close = close;
    input.before(wrap); input.type = "hidden"; wrap.append(btn, cal, input); face();
  });
}
