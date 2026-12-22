// Tells one scroll from the next. A trackpad keeps sending ever-smaller scrolls for a second or two after the fingers
// lift (the "coasting"), which must not count again. A new scroll is one that follows a short pause, or that builds up
// again after the last one had died down. Each new scroll, swipe or drag gets its own number.
let id = 0;
let lastAt = 0, last = 0, before = 0, peak = 0, low = 0;
export const scrollId = () => id;

window.addEventListener("wheel", (e) => {
  const size = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 16 : 1); // (some mice count in lines)
  if (!size || e.ctrlKey) return;
  const now = performance.now();
  const fresh = now - lastAt > 120 || (low < peak * 0.5 && size >= 8 && size > last && last > before && size > low * 2);
  if (fresh) { id++; peak = low = before = size; }
  else {
    if (size > peak) peak = low = size;
    else low = Math.min(low, size);
    before = last;
  }
  lastAt = now;
  last = size;
}, { capture: true, passive: true });
window.addEventListener("touchstart", () => id++, { capture: true, passive: true });
window.addEventListener("pointerdown", () => id++, { capture: true, passive: true });
