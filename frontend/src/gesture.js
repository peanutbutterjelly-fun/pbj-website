// Tells one scroll from the next. A trackpad keeps sending ever-smaller scrolls for a second or two after the fingers
// lift (the "coasting"), which must not count again. A new scroll is one that follows a short pause, or that builds up
// again after the last one had died down. Each new scroll, swipe or drag gets its own number.
let id = 0;
let lastAt = -Infinity, last = 0, before = 0, peak = 0, low = 0, way = 0;
export const scrollId = () => id;

window.addEventListener("wheel", (e) => {
  const size = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 16 : 1); // (some mice count in lines)
  if (!size || e.ctrlKey) return;
  const now = performance.now();
  const dir = Math.sign(e.deltaY);
  const fresh = now - lastAt > 120 || dir !== way || (low < peak * 0.5 && size >= 8 && size > last && last > before && size > low * 2);
  if (fresh) { id++; peak = low = before = size; }
  else {
    if (size > peak) peak = low = size;
    else low = Math.min(low, size);
    before = last;
  }
  way = dir;
  lastAt = now;
  last = size;
}, { capture: true, passive: true });
window.addEventListener("touchstart", () => id++, { capture: true, passive: true });
// a drag with the mouse or a pen counts once it has actually moved, so that a plain click is not mistaken for a scroll
let down = null;
window.addEventListener("pointerdown", (e) => (down = e.pointerType !== "touch" ? e.clientY : null), { capture: true, passive: true });
window.addEventListener("pointerup", () => (down = null), { capture: true, passive: true });
window.addEventListener("pointermove", (e) => {
  if (down === null || !e.buttons || Math.abs(e.clientY - down) < 6) return;
  down = null;
  id++;
}, { capture: true, passive: true });
