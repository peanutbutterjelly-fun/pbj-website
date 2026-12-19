// The pixel work for shrinking photos, shared by the page (src/images.js) and its background
// thread (src/imageWorker.js). It runs in both places, so nothing here may assume a page:
// page-only APIs appear only as fallbacks next to their worker-safe form.

export const TYPES = ["image/jpeg", "image/png", "image/webp"];
export const MAX_MB = 20; // a picked file bigger than this is refused before any work
export const MAX_SIDE = 2560; // no stored photo is ever wider or taller than this many pixels
export const STORED_MAX = 4.5 * 1024 * 1024; // after shrinking: safely under the storage folder's 5 MB limit

const canvasOf = (w, h) => (typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h }));
const blobOf = (c, type, quality) => (c.convertToBlob ? c.convertToBlob({ type, quality }) : new Promise((r) => c.toBlob(r, type, quality)));

// Does the picture have see-through parts? Checked on a small 64×64 copy: squashing keeps any
// transparency visible in the blend, and scanning 4k pixels is instant where the full photo isn't.
function seeThrough(img) {
  const c = canvasOf(64, 64), g = c.getContext("2d");
  g.drawImage(img, 0, 0, 64, 64);
  const px = g.getImageData(0, 0, 64, 64).data;
  for (let i = 3; i < px.length; i += 4) if (px[i] < 255) return true;
  return false;
}

// Shrink a decoded picture (an ImageBitmap, or an <img> on old browsers) to at most maxWidth ×
// maxHeight pixels. Photos become JPEGs (small); a PNG or WebP with see-through parts (most
// logos) stays a PNG so its background stays see-through. fail(code) makes the error to throw,
// because the page and the worker report problems differently.
export async function shrinkPixels(img, fileType, maxWidth, maxHeight, fail) {
  const iw = img.width, ih = img.height;
  const clear = fileType !== "image/jpeg" && seeThrough(img);
  let width = Math.min(iw, maxWidth, (iw * maxHeight) / ih);
  // draw, and if the result is still over the storage limit (a big see-through PNG can be), try again smaller
  for (let tries = 0; tries < 6; tries++) {
    const c = canvasOf(Math.max(1, Math.round(width)), Math.max(1, Math.round(ih * (width / iw))));
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await blobOf(c, clear ? "image/png" : "image/jpeg", 0.82);
    if (!blob) throw fail("type");
    if (blob.size <= STORED_MAX) return blob;
    width *= 0.7;
  }
  throw fail("big");
}
