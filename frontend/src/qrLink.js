// A QR code for a web address (an event's link), drawn as SVG. Byte mode, error correction M (about 15% can be smudged),
// versions 1 to 10 (up to 213 characters). Written here so the site needs no extra download. Checked with jsQR.

// Per version (level M): [check bytes per block, blocks in group 1, data bytes each, blocks in group 2, data bytes each]
const BLOCKS = [null, [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const mul = (a, b) => { let r = 0; for (let i = 7; i >= 0; i--) { r = (r << 1) ^ ((r >> 7) * 0x11d); r ^= ((b >> i) & 1) * a; } return r; };
function checkBytes(data, n) {
  const gen = new Array(n).fill(0); gen[n - 1] = 1;
  for (let i = 0, root = 1; i < n; i++, root = mul(root, 2)) for (let j = 0; j < n; j++) gen[j] = mul(gen[j], root) ^ (gen[j + 1] || 0);
  const out = new Array(n).fill(0);
  for (const byte of data) { const f = byte ^ out.shift(); out.push(0); gen.forEach((g, i) => { out[i] ^= mul(g, f); }); }
  return out;
}
const bch = (value, poly, bits) => { let v = value << bits; const top = Math.floor(Math.log2(poly)); while (v && Math.floor(Math.log2(v)) >= top) v ^= poly << (Math.floor(Math.log2(v)) - top); return (value << bits) | v; };

/** The grid, row by row: true is a dark square. null when the text is too long. */
export function linkGrid(text) {
  const bytes = [...new TextEncoder().encode(text)];
  let ver = 1;
  for (; ver <= 10; ver++) { const [, b1, d1, b2, d2] = BLOCKS[ver]; if (bytes.length + (ver < 10 ? 2 : 3) <= b1 * d1 + b2 * d2) break; }
  if (ver > 10) return null;
  const [ec, b1, d1, b2, d2] = BLOCKS[ver], capacity = b1 * d1 + b2 * d2;
  // Data: mode, length, bytes, end marker, padding
  const bits = []; const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  put(4, 4); put(bytes.length, ver < 10 ? 8 : 16); bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, capacity * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);
  // Split into blocks, add check bytes, interleave
  const blocks = []; let at = 0;
  for (let i = 0; i < b1 + b2; i++) { const n = i < b1 ? d1 : d2; const d = data.slice(at, at + n); at += n; blocks.push({ d, c: checkBytes(d, ec) }); }
  const words = [];
  for (let i = 0; i < Math.max(d1, d2); i++) blocks.forEach((b) => { if (i < b.d.length) words.push(b.d[i]); });
  for (let i = 0; i < ec; i++) blocks.forEach((b) => words.push(b.c[i]));

  const N = 17 + 4 * ver;
  const g = Array.from({ length: N }, () => new Array(N).fill(false));
  const fixed = Array.from({ length: N }, () => new Array(N).fill(false));
  const set = (x, y, dark) => { if (x >= 0 && y >= 0 && x < N && y < N) { g[y][x] = dark; fixed[y][x] = true; } };
  const finder = (x0, y0) => { for (let y = -1; y <= 7; y++) for (let x = -1; x <= 7; x++) { const edge = x === 0 || y === 0 || x === 6 || y === 6, core = x >= 2 && x <= 4 && y >= 2 && y <= 4; set(x0 + x, y0 + y, x >= 0 && y >= 0 && x <= 6 && y <= 6 && (edge || core)); } };
  finder(0, 0); finder(N - 7, 0); finder(0, N - 7);
  for (let i = 8; i < N - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  const al = ALIGN[ver];
  for (const ay of al) for (const ax of al) {
    if ((ax === 6 && ay === 6) || (ax === 6 && ay === al.at(-1)) || (ax === al.at(-1) && ay === 6)) continue;
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(ax + x, ay + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  }
  set(8, N - 8, true); // the dark module
  // Reserve the format and version areas before placing data
  for (let i = 0; i < 9; i++) { if (!fixed[8][i]) set(i, 8, false); if (!fixed[i][8]) set(8, i, false); }
  for (let i = 0; i < 8; i++) { set(N - 1 - i, 8, false); set(8, N - 1 - i, false); }
  set(8, N - 8, true);
  if (ver >= 7) for (let i = 0; i < 18; i++) { set(N - 11 + (i % 3), Math.floor(i / 3), false); set(Math.floor(i / 3), N - 11 + (i % 3), false); }

  // Data, in the zig-zag order, with mask 0 ((x + y) % 2 == 0 flips)
  const stream = []; words.forEach((w) => { for (let i = 7; i >= 0; i--) stream.push((w >> i) & 1); });
  let k = 0;
  for (let col = N - 1, up = true; col > 0; col -= 2, up = !up) {
    if (col === 6) col--;
    for (let r = 0; r < N; r++) {
      const y = up ? N - 1 - r : r;
      for (const x of [col, col - 1]) {
        if (fixed[y][x]) continue;
        const bit = k < stream.length ? stream[k++] : 0;
        g[y][x] = Boolean(bit) !== ((x + y) % 2 === 0);
      }
    }
  }
  // Format info: level M (00), mask 0
  const fmt = bch(0b00000, 0x537, 10) ^ 0x5412;
  const fm = (x, y, i) => { g[y][x] = Boolean((fmt >> i) & 1); };
  for (let i = 0; i <= 5; i++) fm(8, i, i); // around the top-left finder
  fm(8, 7, 6); fm(8, 8, 7); fm(7, 8, 8);
  for (let i = 9; i < 15; i++) fm(14 - i, 8, i);
  for (let i = 0; i < 8; i++) fm(N - 1 - i, 8, i); // split between the other two finders
  for (let i = 8; i < 15; i++) fm(8, N - 15 + i, i);
  g[N - 8][8] = true;
  if (ver >= 7) {
    const vi = bch(ver, 0x1f25, 12);
    for (let i = 0; i < 18; i++) { const b = Boolean((vi >> i) & 1); g[Math.floor(i / 3)][N - 11 + (i % 3)] = b; g[N - 11 + (i % 3)][Math.floor(i / 3)] = b; }
  }
  return g;
}

/** The QR code as an SVG (dark squares in the current text colour), or "" when the text is too long. */
export function linkQrSvg(text, label = "QR code") {
  const g = linkGrid(text);
  if (!g) return "";
  const N = g.length, q = 2; let d = "";
  g.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x + q} ${y + q}h1v1h-1z`; }));
  return `<svg viewBox="0 0 ${N + 2 * q} ${N + 2 * q}" role="img" aria-label="${label.replace(/"/g, "&quot;")}" shape-rendering="crispEdges"><path d="${d}" fill="currentColor"/></svg>`;
}
