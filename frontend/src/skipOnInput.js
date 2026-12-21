// The first scroll, tap or key press skips a one-off animation: whoever tries to move is done watching.
// Returns a function that removes the listeners (call it when the animation ends by itself).
export function skipOnInput(skip) {
  const events = ["wheel", "touchstart", "pointerdown", "keydown"];
  const off = () => events.forEach((t) => removeEventListener(t, on, true));
  const on = (e) => {
    if (e.type === "keydown" && (e.metaKey || e.ctrlKey || e.altKey)) return; // browser shortcuts are not "skip"
    off();
    skip();
  };
  events.forEach((t) => addEventListener(t, on, { capture: true, passive: true }));
  return off;
}
