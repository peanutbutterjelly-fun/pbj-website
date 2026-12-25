// The host's formatted text, cleaned: only a safe list of tags and styles survives. No scripts, no event handlers,
// links must be http(s), pictures must be uploaded images or https, and videos must be YouTube embeds.
const OK = new Set(["P", "BR", "B", "STRONG", "I", "EM", "U", "S", "STRIKE", "UL", "OL", "LI", "A", "H1", "H2", "H3", "H4", "BLOCKQUOTE", "SPAN", "DIV", "FONT", "SUB", "SUP", "HR", "IMG", "IFRAME"]);
const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%/]+\)|[a-z]{3,20})$/i;
const SIZE = /^(\d+(\.\d+)?(px|em|rem|%|pt)|xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large)$/i;
const LENGTH = /^\d+(\.\d+)?(px|em|rem|%)$/;
const STYLE_OK = {
  "color": (v) => COLOR.test(v),
  "background-color": (v) => COLOR.test(v),
  "font-size": (v) => SIZE.test(v),
  "font-family": (v) => /^[\w\s,"'-]+$/.test(v),
  "font-weight": (v) => /^(normal|bold|[1-9]00)$/.test(v),
  "font-style": (v) => /^(normal|italic)$/.test(v),
  "text-decoration": (v) => /^(none|underline|line-through)( (underline|line-through))?$/.test(v),
  "text-align": (v) => /^(left|right|center|justify)$/.test(v),
  "margin-left": (v) => LENGTH.test(v),
  "padding-left": (v) => LENGTH.test(v),
  "text-indent": (v) => LENGTH.test(v),
  "line-height": (v) => /^\d+(\.\d+)?$/.test(v) && +v >= 0.8 && +v <= 4,
  "margin-bottom": (v) => LENGTH.test(v),
};
const safeStyle = (css) => css.split(";").map((d) => { const i = d.indexOf(":"); if (i < 0) return ""; const p = d.slice(0, i).trim().toLowerCase(), v = d.slice(i + 1).trim(); return STYLE_OK[p] && !/url\(|expression|javascript|[<>\\@]/i.test(v) && STYLE_OK[p](v) ? `${p}:${v}` : ""; }).filter(Boolean).join(";");
const YT = /^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{11}$/;
const IMGSRC = /^(data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=]+|https:\/\/[^\s"'<>]+)$/i;
function clean(html) {
  const doc = new DOMParser().parseFromString(`<div>${html || ""}</div>`, "text/html");
  const walk = (node) => {
    [...node.children].forEach((el) => {
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OBJECT|EMBED|SVG|MATH)$/i.test(el.tagName)) { el.remove(); return; }
      if (!OK.has(el.tagName)) { el.replaceWith(...el.childNodes); return walk(node); }
      const was = Object.fromEntries([...el.attributes].map((a) => [a.name.toLowerCase(), a.value]));
      [...el.attributes].forEach((a) => el.removeAttribute(a.name));
      const st = was.style ? safeStyle(was.style) : "";
      if (st && el.tagName !== "IMG" && el.tagName !== "IFRAME") el.setAttribute("style", st);
      if (/^(left|right|center|justify)$/i.test(was.align || "")) el.setAttribute("style", `${el.getAttribute("style") || ""};text-align:${was.align.toLowerCase()}`.replace(/^;/, ""));
      if (el.tagName === "FONT") {
        if (COLOR.test(was.color || "")) el.setAttribute("color", was.color);
        if (/^[1-7]$/.test(was.size || "")) el.setAttribute("size", was.size);
        if (/^[\w\s,"'-]+$/.test(was.face || "")) el.setAttribute("face", was.face);
      }
      if (el.tagName === "IMG") {
        if (!IMGSRC.test(was.src || "")) { el.remove(); return; }
        el.setAttribute("src", was.src); el.setAttribute("alt", (was.alt || "").slice(0, 200)); el.setAttribute("loading", "lazy");
      }
      if (el.tagName === "IFRAME") {
        if (!YT.test(was.src || "")) { el.remove(); return; }
        el.setAttribute("src", was.src); el.setAttribute("title", "Video"); el.setAttribute("frameborder", "0"); el.setAttribute("allowfullscreen", "");
      }
      walk(el);
    });
  };
  walk(doc.body.firstElementChild);
  doc.body.querySelectorAll("a").forEach((a) => { a.setAttribute("href", "#"); a.removeAttribute("href"); });
  return doc.body.firstElementChild.innerHTML;
}
const keepLinks = (html, original) => {
  // put real links back (http/https only), in order
  const hrefs = [...new DOMParser().parseFromString(`<div>${original || ""}</div>`, "text/html").querySelectorAll("a")].map((a) => a.getAttribute("href") || "");
  let i = 0;
  const box = document.createElement("div");
  box.innerHTML = html;
  box.querySelectorAll("a").forEach((a) => { const h = hrefs[i++] || ""; if (/^https?:\/\//i.test(h)) { a.href = h; a.target = "_blank"; a.rel = "noopener noreferrer"; } });
  return box.innerHTML;
};
export const rich = (html) => keepLinks(clean(html), html);
