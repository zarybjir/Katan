// ---------- QR kód ----------
// Vlastní malý generátor (bez cizí knihovny): bajtový režim, úroveň opravy L, verze 1–5 (jeden blok),
// maska 0. Stačí na odkaz pro připojení ke hře (do 106 bajtů). qr(text) → matice true/false nebo null.
const EC = [null, [19, 7], [34, 10], [55, 15], [80, 20], [108, 26]]; // [datová slova, opravná slova]
const EXP = new Array(512), LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function rsRem(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) { const g = Array(gen.length + 1).fill(0); gen.forEach((c, j) => { g[j] ^= c; g[j + 1] ^= mul(c, EXP[i]); }); gen = g; }
  const r = data.concat(Array(n).fill(0));
  for (let i = 0; i < data.length; i++) { const c = r[i]; if (c) for (let j = 0; j < gen.length; j++) r[i + j] ^= mul(gen[j], c); }
  return r.slice(data.length);
}

export function qr(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const ver = EC.findIndex((e, v) => v && e[0] - 2 >= bytes.length);
  if (ver < 1) return null;
  const [nd, ne] = EC[ver], size = 17 + 4 * ver;
  // data: režim 0100, délka 8 bitů, bajty, ukončení, výplň
  const bits = [];
  const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  put(4, 4); put(bytes.length, 8); bytes.forEach(b => put(b, 8));
  put(0, Math.min(4, nd * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => a * 2 + b, 0));
  for (let p = 0; data.length < nd; p++) data.push(p % 2 ? 0x11 : 0xec);
  const words = data.concat(rsRem(data, ne));
  // matice a pevné vzory
  const m = Array.from({ length: size }, () => Array(size).fill(false));
  const fn = Array.from({ length: size }, () => Array(size).fill(false));
  const set = (x, y, d) => { m[y][x] = d; fn[y][x] = true; };
  const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= size || y >= size) continue; const d = Math.max(Math.abs(dx), Math.abs(dy)); set(x, y, d !== 2 && d !== 4); } };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  for (let i = 0; i < size; i++) { if (!fn[6][i]) set(i, 6, i % 2 === 0); if (!fn[i][6]) set(6, i, i % 2 === 0); }
  if (ver > 1) { const a = size - 7; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(a + dx, a + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }
  // formát: úroveň L (01), maska 0
  let f = 1 << 3, rem = f;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  f = ((f << 10) | rem) ^ 0x5412;
  const fb = i => ((f >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) set(8, i, fb(i));
  set(8, 7, fb(6)); set(8, 8, fb(7)); set(7, 8, fb(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, fb(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, fb(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, fb(i));
  set(8, size - 8, true); // tmavý modul
  // data cik-cak zdola zprava, maska 0 ((x + y) sudé = obrátit)
  let k = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
      if (fn[y][x]) continue;
      const d = k < words.length * 8 ? ((words[k >>> 3] >>> (7 - (k & 7))) & 1) === 1 : false;
      k++;
      m[y][x] = d !== ((x + y) % 2 === 0);
    }
  }
  return m;
}

// SVG s tichou zónou 4 moduly
export function qrSvg(text, px = 200) {
  const m = qr(text);
  if (!m) return '';
  const n = m.length + 8;
  let d = '';
  m.forEach((row, y) => row.forEach((on, x) => { if (on) d += `M${x + 4} ${y + 4}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${px}" height="${px}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
