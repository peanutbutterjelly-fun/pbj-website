// Long posts and bios are cut to a few lines on phones (spontys.css). This adds "More" only where something is actually hidden.
const LONG = ".th-post .fd-text, .sp-head .sp-bio";

function check() {
  document.querySelectorAll(LONG).forEach((el) => {
    if (!el.clientHeight || el.classList.contains("open")) return; // not on screen yet, or already opened
    const btn = el.nextElementSibling?.classList.contains("tx-more") ? el.nextElementSibling : null;
    const cut = el.scrollHeight > el.clientHeight + 2;
    if (cut && !btn) el.insertAdjacentHTML("afterend", '<button type="button" class="tx-more" aria-expanded="false">More</button>');
    else if (!cut && btn) btn.remove();
  });
}

let queued = false;
const later = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; check(); }); };
new MutationObserver(later).observe(document.body, { childList: true, subtree: true });
window.addEventListener("resize", later);
document.fonts?.ready.then(later);
document.addEventListener("click", (e) => {
  const btn = e.target.closest(".tx-more"); if (!btn) return;
  const open = btn.previousElementSibling.classList.toggle("open");
  btn.textContent = open ? "Less" : "More"; btn.setAttribute("aria-expanded", open);
});
