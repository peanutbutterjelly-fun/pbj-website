import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { scrollId } from "./gesture.js";

const phoneQuery = window.matchMedia("(max-width: 767px)");

// Folder tabs. Computers: click opens. Phones: first tap peeks, second tap opens.
export function setupTabs({ onSwitch, hold, heading } = {}) {
  const tabs = [...document.querySelectorAll(".tab")];
  const panels = [...document.querySelectorAll(".panel")];
  let current = "home";
  let latest = null; // the folder glide that is running

  tabs.forEach((tab, i) => tab.style.setProperty("--i", i));

  const clearPeek = () => tabs.forEach((t) => t.classList.remove("peek"));

  function open(name, { toEnd = false, instant = false } = {}) {
    clearPeek();
    if (name === current) return;
    const from = panels.find((p) => p.dataset.panel === current);
    const to = panels.find((p) => p.dataset.panel === name);
    current = name;
    try { sessionStorage.setItem("pbj-tab", name); } catch (e) {} // a refresh comes back to this page

    tabs.forEach((t) =>
      t.dataset.tab === name ? t.setAttribute("aria-current", "page") : t.removeAttribute("aria-current")
    );

    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const at = (n) => tabs.findIndex((t) => t.dataset.tab === n);
    const back = at(name) < at(from.dataset.panel);
    const swap = () => {
      from.hidden = true;
      to.hidden = false;
      onSwitch?.(name);
      ScrollTrigger.refresh();
      if (toEnd) window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    };

    // (instant: used when a refresh puts you back on your page)
    if (instant || calm) return swap();

    // Folder glide: the two folders move as one long page, with the same long ease-out as the smooth scrolling.
    // The browser moves pictures of the pages, so Home's and List Your Event's pinned parts are not disturbed.
    // The tabs and the top bar stay where they are (see "Folder glide" in style.css).
    if (document.startViewTransition) {
      const root = document.documentElement;
      root.classList.add("folder-glide");
      root.toggleAttribute("data-glide-back", back);
      hold?.(true); // the tail of the scroll must not move the arriving page
      const glide = document.startViewTransition(swap);
      latest = glide;
      glide.ready.catch(() => {}); // (skipped when another folder is opened mid-glide)
      glide.finished.finally(() => {
        if (latest !== glide) return;
        root.classList.remove("folder-glide");
        root.removeAttribute("data-glide-back");
        hold?.(false);
      });
      return;
    }

    // Older browsers: the new page fades in
    swap();
    gsap.fromTo(to, { opacity: 0 }, { opacity: 1, duration: 0.35, ease: "power1.out", clearProps: "opacity" });
  }

  tabs.forEach((tab) => {
    tab.addEventListener("click", (e) => {
      e.stopPropagation();
      const name = tab.dataset.tab;
      if (phoneQuery.matches && !tab.classList.contains("peek") && name !== current) {
        clearPeek();
        tab.classList.add("peek");
        return;
      }
      open(name);
    });
  });

  document.addEventListener("click", clearPeek);

  // Scroll past the end of a folder and the next one opens; scroll up past the top and the previous one opens. One new
  // scroll or swipe made at the edge is enough. The tail of the scroll that carried the page there does not count.
  // "Meet Our Hosts" is a draggable grid that never scrolls the page, so there plain scrolling changes folder as everywhere
  // else, and moving the grid takes a deliberate gesture: computers and laptops hold Shift and scroll (the grid handles
  // that), phones use one finger to drag the grid and three fingers to change folder.
  const EDGE = 40; // smooth scrolling is still easing over the last few pixels
  // where the page was already heading before this scroll added to it (read before the smooth scrolling hears of it)
  let ahead = null;
  window.addEventListener("wheel", () => (ahead = heading?.() ?? null), { capture: true, passive: true });
  window.addEventListener("touchstart", () => (ahead = heading?.() ?? null), { capture: true, passive: true });
  // Smooth scrolling is still gliding into the end when the next scroll often arrives. That scroll counts too, as long as
  // the page is already heading for the end (`ahead`) and is close enough for the end to be in view.
  const atEdge = (dir) => {
    if (current === "hosts") return true;
    const end = document.documentElement.scrollHeight - window.innerHeight;
    const left = (y) => (dir > 0 ? end - y : y); // how far is still to go
    const now = left(window.scrollY);
    return now <= EDGE || (now <= window.innerHeight * 0.4 && left(ahead ?? window.scrollY) <= EDGE);
  };
  // a box that scrolls by itself (a list, a window) keeps the scroll while it still has somewhere to go
  const inScroller = (el, dir) => {
    for (; el instanceof Element && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      if (el.scrollHeight <= el.clientHeight + 2 || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
      if (dir > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 2 : el.scrollTop > 2) return true;
    }
    return false;
  };
  const held = () => document.documentElement.hasAttribute("data-loop-lock"); // List Your Event's sections are using the scroll
  let lockedUntil = 0;
  const step = (dir) => {
    const next = tabs[tabs.findIndex((t) => t.dataset.tab === current) + dir];
    if (!next || performance.now() < lockedUntil) return;
    lockedUntil = performance.now() + 1200;
    open(next.dataset.tab, { toEnd: dir < 0 });
  };

  // Wheel and trackpad (gesture.js tells one scroll from the next)
  let seen = 0;
  let armed = 0; // the direction of a new scroll that began at the edge
  let push = 0;
  window.addEventListener("wheel", (e) => {
    const amount = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    const dir = Math.sign(amount);
    if (!dir || e.ctrlKey) return;
    const fresh = scrollId() !== seen;
    seen = scrollId();
    const blocked = held() || (current === "hosts" && e.shiftKey) || inScroller(e.target, dir);
    // only a new scroll made at the edge can change folder: however hard the last one was flicked, it stops at the end
    if (fresh) { armed = !blocked && atEdge(dir) ? dir : 0; push = 0; }
    if (blocked || !atEdge(dir)) { armed = 0; return; }
    if (Math.sign(push) !== dir) push = 0;
    push += amount;
    if (armed === dir && Math.abs(push) >= 30) {
      armed = 0;
      push = 0;
      step(dir);
    }
  }, { passive: true });

  // Fingers: a swipe that starts at the edge
  let touch = null;
  window.addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    touch = { x: t.clientX, y: t.clientY, up: atEdge(-1), down: atEdge(1) };
  }, { passive: true });
  window.addEventListener("touchmove", (e) => {
    if (held()) touch = null; // a swipe that began while a section was moving stays spent
    if (!touch || (current === "hosts" && e.touches.length < 3)) return;
    const dx = touch.x - e.touches[0].clientX, dy = touch.y - e.touches[0].clientY;
    const dir = Math.sign(dy);
    if (Math.abs(dy) < 60 || Math.abs(dy) < Math.abs(dx) || !(dir > 0 ? touch.down : touch.up) || inScroller(e.target, dir)) return;
    touch = null;
    step(dir);
  }, { passive: true });

  tabs[0].setAttribute("aria-current", "page");

  // After a refresh, come back to the page you were on
  try {
    const saved = sessionStorage.getItem("pbj-tab");
    if (saved && saved !== "home" && tabs.some((t) => t.dataset.tab === saved)) open(saved, { instant: true });
  } catch (e) {}

  return { open, current: () => current };
}
