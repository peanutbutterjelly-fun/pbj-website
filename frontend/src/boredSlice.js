// The "nothing here yet" drawing: a bored slice of bread. It looks down, then up, and thinks "...".
// The bread is the owner's own drawing; the eyes and thought bubble are drawn here and moved by boredSlice.css.
// The ink (#201c1a) and paper (#FFF8E4 / #FFFEF8) colours are sampled from that drawing, not the site palette:
// the eyes have to match the bread image, which CSS can't recolour, so they stay the same in dark mode too.
import bread from "./bored-bread.webp";
import "./boredSlice.css";

if (typeof Image !== "undefined") new Image().src = bread; // fetch the drawing early, so it is there the moment a list comes up empty

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// each line wobbles and has grain, like the outline of the drawing.
// The filter is expensive (two turbulence passes over its whole box), so:
//  - it only goes on groups that never animate: the animated classes (.bs-look, .bs-eyes, .bs-bubble, .bs-dot)
//    sit ABOVE the filtered groups, so the browser can draw each one once and reuse it;
//  - lines that move together share one filtered group, and each box is only as big as what is inside it.
const crayon = (id, x, y, width, height) => `<filter id="${id}" filterUnits="userSpaceOnUse" x="${x}" y="${y}" width="${width}" height="${height}" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves="2" seed="3" result="w"/>
    <feDisplacementMap in="SourceGraphic" in2="w" scale="5" xChannelSelector="R" yChannelSelector="G" result="d"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.4" numOctaves="2" seed="8" result="g"/>
    <feColorMatrix in="g" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -4 3.3" result="m"/>
    <feComposite in="d" in2="m" operator="in"/></filter>`;
const filters = crayon("bs-eyes-ink", 300, 180, 360, 180) + crayon("bs-bubble-ink", 730, -30, 180, 240) + crayon("bs-dot-ink", 775, 30, 60, 120);

function drawing() {
  // big ringed eyes, sketched by hand: lumpy loops that overshoot, gone over twice, and a scribbled-in pupil. No mouth.
  const loop = (x, y, rx, ry, seed, turns = 1.12, rough = 0.07) => {
    const n = Math.round(13 * turns), pts = [];
    for (let i = 0; i <= n; i++) {
      const a = -2.2 + (i / 13) * Math.PI * 2, k = 1 + rough * Math.sin(seed * 7.3 + i * 2.6) + rough * 0.6 * Math.sin(seed * 3.1 + i * 5.7);
      pts.push([x + Math.cos(a) * rx * k, y + Math.sin(a) * ry * k]);
    }
    const mid = (p, q) => `${((p[0] + q[0]) / 2).toFixed(1)} ${((p[1] + q[1]) / 2).toFixed(1)}`;
    return `M${pts[0].map((v) => v.toFixed(1)).join(" ")} ` + pts.slice(1, -1).map((p, i) => `Q${p.map((v) => v.toFixed(1)).join(" ")} ${mid(p, pts[i + 2])}`).join(" ");
  };
  // one eye in its parts, so both eyes can share each filtered layer (they never overlap)
  const eye = (x, y, rx, ry, seed) => ({
    white: `<path d="${loop(x, y, rx, ry, seed, 1)} Z" fill="#FFF8E4" stroke="none"/>`,
    inside: `<path d="${loop(x, y, rx - 5, ry - 5, seed, 1, 0.05)} Z"/>`,
    pupil: `<path d="${loop(x, y, rx - 19, ry - 17, seed + 2, 1, 0.04)} Z" fill="#201c1a" stroke-width="6"/>
      <path d="${loop(x, y, rx - 26, ry - 24, seed + 5, 2.1, 0.08)}" stroke-width="11"/><path d="${loop(x, y, rx - 20, ry - 18, seed + 9, 1.3, 0.05)}" stroke-width="4"/>`,
    ring: `<path d="${loop(x, y, rx, ry, seed, 1.14)}" stroke-width="9"/><path d="${loop(x + 2, y - 2, rx + 1, ry - 1, seed + 4, 0.85, 0.08)}" stroke-width="5"/>`,
  });
  const eyes = [eye(392, 270, 59, 54, 1), eye(566, 264, 59, 54, 1)];
  const all = (part) => eyes.map((e) => e[part]).join("");
  const face = `<g stroke="#201c1a" fill="none" stroke-linecap="round" stroke-linejoin="round"><g class="bs-eyes">
    <g filter="url(#bs-eyes-ink)">${all("white")}</g>
    <clipPath id="bs-inside">${all("inside")}</clipPath><g clip-path="url(#bs-inside)"><g class="bs-look"><g filter="url(#bs-eyes-ink)">${all("pupil")}</g></g></g>
    <g filter="url(#bs-eyes-ink)">${all("ring")}</g></g></g>`;
  // the thought bubble, popping up as it looks up
  const bubble = `<g stroke="#201c1a" stroke-linecap="round" stroke-linejoin="round"><g transform="translate(-16 2)"><g class="bs-bubble">
      <g filter="url(#bs-bubble-ink)"><path fill="#FFFEF8" stroke-width="10" d="M778 158 C744 140 740 40 790 8 C840 -20 882 30 876 86 C870 142 834 176 800 166 L752 190 Z"/></g>
      ${[52, 88, 124].map((y, i) => `<g class="bs-dot" style="animation-delay:${i * 0.35}s"><path filter="url(#bs-dot-ink)" stroke-width="17" fill="none" d="M${808 - i * 2} ${y} l1 4"/></g>`).join("")}</g></g></g>`;
  return `<svg viewBox="0 -20 900 650" role="img" aria-label="A bored slice of bread on a plate"><defs>${filters}</defs><image href="${bread}" width="900" height="630"/>${face}${bubble}</svg>`;
}

// the drawing never changes, so build its markup once instead of on every feed re-render
const SVG = drawing();

/** The whole empty state: drawing, headline and one line under it. */
// "bs-wrap" lets a longer line wrap; "bs-sm" is the small one for a section inside a page.
export const boredSlice = (title, text, size = "") => `<div class="bs${size ? ` ${size}` : ""}">${SVG}<h2 class="fd-h${size.startsWith("bs-sm") ? "" : " cut"}">${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ""}</div>`;

// ".bs-fill" sits in the middle of whatever empty space it is in: it grows down to the bottom bar (or the end of
// its scrolling column) and centres itself there. Where there's no room to spare it simply keeps its own height.
const fill = () => document.querySelectorAll(".bs-fill").forEach((el) => {
  el.style.minHeight = "";
  if (!el.offsetParent) return;
  let box = el.parentElement;
  while (box && box !== document.body && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  const inner = box && box !== document.body && box !== document.documentElement ? box : null;
  const nav = [...document.querySelectorAll("nav")].map((n) => n.getBoundingClientRect()).find((r) => r.height && r.top > innerHeight * 0.6);
  const top = el.getBoundingClientRect().top + (inner ? inner.scrollTop : scrollY);
  const end = Math.min(inner ? inner.getBoundingClientRect().bottom : innerHeight, nav ? nav.top : innerHeight);
  el.style.minHeight = `${Math.max(0, Math.floor(end - top - 16))}px`;
});
if (typeof document !== "undefined") {
  let due = 0;
  const soon = () => { due ||= requestAnimationFrame(() => { due = 0; fill(); }); };
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true });
  addEventListener("resize", soon);
  addEventListener("load", soon);
}
