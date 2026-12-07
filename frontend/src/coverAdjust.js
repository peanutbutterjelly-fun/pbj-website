// "Adjust" for a write-up's cover: drag the picture and zoom to choose what the wide cover strip shows.
// The photo itself is never cut. Only three numbers are kept: x and y (0 to 100, which part is in view) and z (zoom, 1 to 3).
const num = (v, lo, hi, d) => (Number.isFinite(+v) && v !== null && v !== "" ? Math.min(hi, Math.max(lo, +v)) : d);
export const cleanSpot = (s) => ({ x: num(s?.x, 0, 100, 50), y: num(s?.y, 0, 100, 50), z: num(s?.z, 1, 3, 1) });

/** Inline style for a cover <img> (object-fit: cover) showing the chosen part. */
export function spotStyle(s) {
  const { x, y, z } = cleanSpot(s), at = `${x.toFixed(1)}% ${y.toFixed(1)}%`;
  return `object-position:${at};transform-origin:${at};transform:scale(${z.toFixed(2)})`;
}

export function openCoverAdjust(src, spot, onDone) {
  let s = cleanSpot(spot);
  const before = document.activeElement;
  const back = document.createElement("div"); back.className = "wd-back";
  back.innerHTML = `<div class="wd-card cv-card" role="dialog" aria-modal="true" aria-label="Adjust cover"><h2>Adjust cover</h2>
    <div class="cv-frame" tabindex="0" aria-label="Cover preview. Drag, or use the arrow keys, to move the picture"><img alt="" draggable="false" /></div>
    <p class="sp-sub">Drag the picture to move it.</p>
    <label class="crop-zoom"><span>Zoom</span><input type="range" min="1" max="3" step="0.01" aria-label="Zoom" /></label>
    <div class="wd-btns"><button type="button" class="btn small ghost" data-reset>Reset</button><button type="button" class="btn small ghost" data-cancel>Cancel</button><button type="button" class="btn small" data-ok>Done</button></div></div>`;
  const frame = back.querySelector(".cv-frame"), img = frame.querySelector("img"), zoom = back.querySelector("input");
  const paint = () => { img.style.cssText = spotStyle(s); zoom.value = s.z; };
  img.src = src; paint();
  // move the picture by dx, dy screen pixels
  const move = (from, dx, dy) => {
    if (!img.naturalWidth) return;
    const w = frame.clientWidth, h = frame.clientHeight, k = Math.max(w / img.naturalWidth, h / img.naturalHeight) * s.z;
    const spareX = img.naturalWidth * k - w, spareY = img.naturalHeight * k - h;
    s = cleanSpot({ x: spareX > 0.5 ? from.x - (dx / spareX) * 100 : from.x, y: spareY > 0.5 ? from.y - (dy / spareY) * 100 : from.y, z: s.z });
    paint();
  };
  let drag = null;
  frame.addEventListener("pointerdown", (e) => { e.preventDefault(); drag = { px: e.clientX, py: e.clientY, from: s }; frame.setPointerCapture(e.pointerId); frame.classList.add("grab"); });
  frame.addEventListener("pointermove", (e) => { if (drag) move(drag.from, e.clientX - drag.px, e.clientY - drag.py); });
  const drop = () => { drag = null; frame.classList.remove("grab"); };
  frame.addEventListener("pointerup", drop); frame.addEventListener("pointercancel", drop);
  frame.addEventListener("keydown", (e) => { const d = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] }[e.key]; if (d) { e.preventDefault(); move(s, ...d); } });
  zoom.addEventListener("input", () => { s = cleanSpot({ ...s, z: zoom.value }); paint(); });
  const close = () => { document.removeEventListener("keydown", onKey); window.removeEventListener("hashchange", close); back.classList.remove("show"); setTimeout(() => back.remove(), 200); before?.focus?.(); };
  const onKey = (e) => {
    if (e.key === "Escape") return close();
    if (e.key !== "Tab") return;
    // keep keyboard focus inside the window: Tab from the last control goes back to the first, Shift+Tab from the first to the last
    const f = [...back.querySelectorAll("[tabindex='0'], input, button")], i = f.indexOf(document.activeElement);
    if (i < 0 || (e.shiftKey ? i === 0 : i === f.length - 1)) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
  };
  document.addEventListener("keydown", onKey); window.addEventListener("hashchange", close);
  back.addEventListener("click", (e) => {
    if (e.target === back || e.target.closest("[data-cancel]")) close();
    else if (e.target.closest("[data-reset]")) { s = cleanSpot(null); paint(); }
    else if (e.target.closest("[data-ok]")) { close(); onDone(s); }
  });
  document.body.append(back);
  requestAnimationFrame(() => { back.classList.add("show"); frame.focus(); });
}
