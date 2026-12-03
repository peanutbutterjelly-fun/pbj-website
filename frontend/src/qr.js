// A QR code for a guest's 8-character ticket code, drawn as SVG. Only what that needs: version 1 (21×21), error
// correction Q (about a quarter can be smudged), alphanumeric text up to 16 characters, one fixed mask.
const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
const SIZE = 21, DATA = 13, CHECK = 13;

const mul = (a, b) => { let r = 0; for (let i = 7; i >= 0; i--) { r = (r << 1) ^ ((r >> 7) * 0x11d); r ^= ((b >> i) & 1) * a; } return r; };
/** Reed-Solomon check bytes for the data bytes. */
function checkBytes(data) {
  const gen = new Array(CHECK).fill(0); gen[CHECK - 1] = 1;
  for (let i = 0, root = 1; i < CHECK; i++, root = mul(root, 2)) for (let j = 0; j < CHECK; j++) gen[j] = mul(gen[j], root) ^ (gen[j + 1] || 0);
  const out = new Array(CHECK).fill(0);
  for (const byte of data) { const f = byte ^ out.shift(); out.push(0); gen.forEach((g, i) => { out[i] ^= mul(g, f); }); }
  return out;
}
function codewords(text) {
  const bits = [];
  const put = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  put(2, 4); put(text.length, 9);
  for (let i = 0; i < text.length; i += 2) {
    if (i + 1 < text.length) put(CHARS.indexOf(text[i]) * 45 + CHARS.indexOf(text[i + 1]), 11);
    else put(CHARS.indexOf(text[i]), 6);
  }
  put(0, Math.min(4, DATA * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < DATA; pad ^= 0xec ^ 0x11) data.push(pad);
  return [...data, ...checkBytes(data)];
}
/** The grid, row by row: true is a dark square. null when the text can't be drawn. */
export function qrGrid(text) {
  if (!text || text.length > 16 || [...text].some((ch) => !CHARS.includes(ch))) return null;
  const grid = Array.from({ length: SIZE }, () => new Array(SIZE).fill(null));
  const set = (x, y, dark) => { grid[y][x] = Boolean(dark); };
  // the three corner squares, each with its light border
  for (const [cx, cy] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
    const x = cx + dx, y = cy + dy, ring = Math.max(Math.abs(dx), Math.abs(dy));
    if (x >= 0 && x < SIZE && y >= 0 && y < SIZE) set(x, y, ring !== 2 && ring !== 4);
  }
  for (let i = 8; i < SIZE - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  // format information: error correction Q, mask 0
  const info = 0b11 << 3; let rem = info;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
  const format = ((info << 10) | rem) ^ 0x5412, f = (i) => (format >> i) & 1;
  for (let i = 0; i <= 5; i++) set(8, i, f(i));
  set(8, 7, f(6)); set(8, 8, f(7)); set(7, 8, f(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, f(i));
  for (let i = 0; i < 8; i++) set(SIZE - 1 - i, 8, f(i));
  for (let i = 8; i < 15; i++) set(8, SIZE - 15 + i, f(i));
  set(8, SIZE - 8, 1);
  // the data, snaking up and down in two-column strips from the right
  const words = codewords(text); let n = 0;
  for (let right = SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < SIZE; v++) for (const x of [right, right - 1]) {
      const y = ((right + 1) & 2) === 0 ? SIZE - 1 - v : v;
      if (grid[y][x] !== null) continue;
      const bit = n < words.length * 8 ? (words[n >> 3] >> (7 - (n & 7))) & 1 : 0; n++;
      set(x, y, bit ^ ((x + y) % 2 === 0));
    }
  }
  return grid;
}
/** The same as an SVG, with the quiet border scanners need. Always dark on light, in both themes. "" when it can't be drawn. */
export function qrSvg(text, label = "QR code") {
  const grid = qrGrid(text);
  if (!grid) return "";
  const path = grid.map((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : "")).join("")).join("");
  return `<svg class="tk-qr" viewBox="0 0 ${SIZE + 8} ${SIZE + 8}" role="img" aria-label="${label}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path fill="#463721" d="${path}"/></svg>`;
}
