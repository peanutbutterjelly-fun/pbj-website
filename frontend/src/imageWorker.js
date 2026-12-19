// Shrinks photos on a background thread, so picking a big photo never freezes the page.
// Started and spoken to only by src/images.js; problems travel back as short codes.
import { shrinkPixels } from "./shrinkCore.js";

self.onmessage = async ({ data: { id, file, maxWidth, maxHeight } }) => {
  try {
    const img = await createImageBitmap(file).catch(() => { throw "type"; });
    try { self.postMessage({ id, blob: await shrinkPixels(img, file.type, maxWidth, maxHeight, (code) => code) }); }
    finally { img.close(); }
  } catch (code) { self.postMessage({ id, code: typeof code === "string" ? code : "type" }); }
};
