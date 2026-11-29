// Kreslení mapy na canvas, posun a zoom, výběr místa dotykem.
import { graph, hexXY } from '../core/hex.js';
import { TERRAIN_COLOR, TERRAIN_GFX, TERRAIN_HEX, TERRAIN_FILTER, RES_COLOR, PIPS, COLORS } from '../data.js';

// ---------- obrázky dílků ----------
// figurky obarvené na barvu hráče: bílý obrázek × barva, předkreslené jednou na hráče
const TINT = {};
function tinted(name, color) {
  const k = (theme.flat ? 'f' : '') + name + color;
  if (TINT[k]) return TINT[k];
  const img = sprite(name);
  if (!img) return null;
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  const x = c.getContext('2d');
  x.drawImage(img, 0, 0);
  x.globalCompositeOperation = 'multiply'; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
  if (color !== '#120c06' && color !== '#ffffff') { // zesvětlit stínování, aby figurka nezapadla do mapy
    x.globalCompositeOperation = 'screen'; x.globalAlpha = 0.26; x.drawImage(img, 0, 0); x.globalAlpha = 1;
  }
  x.globalCompositeOperation = 'destination-in'; x.drawImage(img, 0, 0);
  if (color === '#120c06' || color === '#ffffff' || !('filter' in x)) return (TINT[k] = c);
  // zářivější barva: zvýšená sytost a jas
  const d = document.createElement('canvas'); d.width = c.width; d.height = c.height;
  const y = d.getContext('2d'); y.filter = 'saturate(1.6) brightness(1.08)'; y.drawImage(c, 0, 0);
  return (TINT[k] = d);
}
// samostatné obrázky (bouře); načtou se jednou, do té doby se kreslí náhradní tvar
// obrázky jednoduchého vzhledu (ostatní – lávky, lodičky, spáry – se v něm nekreslí obrázkem)
const FLAT = { 'fig-osada': 'f-osada', 'fig-mesto': 'f-mesto', 'fig-cesta': 'f-cesta', boure: 'f-hlidka', 'vez-1': 'f-vez-1', 'vez-2': 'f-vez-2' };
const FLAT_GFX = { forest: ['f-les'], pasture: ['f-pastvina'], field: ['f-pole'], claypit: ['f-hliniste'], quarry: ['f-skaly'], waste: ['f-pustina'] };
function sprite(name, ext = 'webp') {
  if (theme.flat && !name.startsWith('cech-')) { name = FLAT[name] || (name.startsWith('res-') ? 'f-' + name : null); if (!name) return null; } // jednoduchý vzhled: vlastní sada f-*, ostatní se kreslí tvarem
  let img = IMG[name];
  if (!img) { img = IMG[name] = new Image(); img.onload = () => { for (const B of waiting) B.draw(); }; img.src = 'gfx/' + name + '.' + ext; }
  return img.complete && img.naturalWidth ? img : null;
}
// Načítají se jednou pro celou aplikaci; dokud nejsou načtené, dílek se kreslí barvou a značkou.
const IMG = {}, waiting = new Set();
function texture(t, q, r) {
  const list = (theme.flat ? FLAT_GFX : TERRAIN_GFX)[t];
  if (!list || !list.length) return null;
  const h = Math.abs(q * 73856093 ^ r * 19349663), name = list[h % list.length];
  let img = IMG[name];
  if (!img) {
    img = IMG[name] = new Image();
    img.onload = () => { for (const B of waiting) B.draw(); };
    img.src = 'gfx/' + name + '.jpg';
  }
  if (!(img.complete && img.naturalWidth)) return null;
  // úprava vzhledu krajiny (TERRAIN_FILTER), předpočítaná jednou do canvasu
  const f = !theme.flat && TERRAIN_FILTER[t], key = name + '|f';
  if (f && !IMG[key]) {
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d'); if ('filter' in x) x.filter = f; x.drawImage(img, 0, 0); c.naturalWidth = c.width; IMG[key] = c;
  }
  return { img: f ? IMG[key] : img, h };
}
import { pc } from './dom.js';
import { theme } from './icons.js';
import { drawTowers } from '../ext/straze-ui.js'; // rozšíření

const INK = '#1d2a38';
const S3W = Math.sqrt(3); // šířka dílku (špičkou nahoru) při výšce 2
const HEX_TILES = false; // hotové šestiúhelníkové dílky z gfx/hex-*.webp

export function createBoard(cv, onPick, onStray) {
  const ctx = cv.getContext('2d');
  const B = { v: null, g: null, targets: null, cam: { x: 0, y: 0, k: 40 }, fitted: false, mark: null };
  waiting.add(B);
  let dpr = 1, W = 0, H = 0, raf = 0;

  const size = () => {
    const r = cv.getBoundingClientRect();
    dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    W = r.width; H = r.height;
    cv.width = Math.max(1, Math.round(W * dpr)); cv.height = Math.max(1, Math.round(H * dpr));
  };
  B.resize = () => {
    size();
    // kamera se sama nemění: vystředí se jen poprvé (nebo na pokyn hráče přes B.fit)
    if (B.g && !B.fitted) B.fit();
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    paint(); // hned: změna rozměru canvas vymaže, odložené kreslení by mapu na snímek ukázalo prázdnou
  };
  B.setView = v => {
    const first = !B.v || B.v.map.hexes.length !== v.map.hexes.length;
    B.v = v; B.g = graph(v.map.hexes);
    if (first) { B.moved = false; B.fitted = false; B.fit(); } else B.draw();
  };
  B.setTargets = t => { B.targets = t; B.draw(); };
  B.setMark = m => { B.mark = m; };
  B.fit = () => {
    if (!B.g || !W) return;
    B.fitted = true;
    const xs = Object.values(B.g.V).map(v => v.x), ys = Object.values(B.g.V).map(v => v.y);
    const M = B.v.map.ports.length ? 1.95 : 1.1, x0 = Math.min(...xs) - M, x1 = Math.max(...xs) + M, y0 = Math.min(...ys) - M, y1 = Math.max(...ys) + M; // okraj pro přístavy
    B.cam.k = Math.min(W / (x1 - x0), H / (y1 - y0));
    B.cam.x = (x0 + x1) / 2; B.cam.y = (y0 + y1) / 2; B.minK = B.cam.k * 0.7;
    B.draw();
  };
  B.draw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); };

  // poloha místa na obrazovce (pro testy)
  B.px = (type, id) => {
    const g = B.g; let x, y;
    if (type === 'v') ({ x, y } = g.V[id]);
    else if (type === 'e') { x = (g.V[g.E[id].a].x + g.V[g.E[id].b].x) / 2; y = (g.V[g.E[id].a].y + g.V[g.E[id].b].y) / 2; }
    else ({ x, y } = hexXY(B.v.map.hexes[id].q, B.v.map.hexes[id].r));
    const r = cv.getBoundingClientRect();
    return { x: r.left + ((x - B.cam.x) * B.cam.k + W / 2) * (r.width / (W || 1)), y: r.top + ((y - B.cam.y) * B.cam.k + H / 2) * (r.height / (H || 1)) };
  };
  const toWorld = (px, py) => ({ x: (px - W / 2) / B.cam.k + B.cam.x, y: (py - H / 2) / B.cam.k + B.cam.y });

  // ---------- kreslení ----------
  function paint() {
    { const r = cv.getBoundingClientRect(); if (r.width && (Math.abs(r.width - W) > 0.5 || Math.abs(r.height - H) > 0.5)) size(); } // rozměr se změnil bez ohlášení
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    const v = B.v, g = B.g;
    if (!v) return;
    const k = B.cam.k * dpr;
    ctx.setTransform(k, 0, 0, k, cv.width / 2 - B.cam.x * k, cv.height / 2 - B.cam.y * k);
    B.mat = ctx.getTransform(); // přesně ta transformace, kterou se kreslí dílky; podle ní se vyhodnocuje dotyk
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const path = i => { ctx.beginPath(); g.hv[i].forEach((id, j) => { const p = g.V[id]; j ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }); ctx.closePath(); };
    // pobřeží se nekreslí: dílky leží přímo v moři (lem ani kameny zadavatel nechce)
    // přístavy: dřevěné molo od pobřeží k bóji s žetonem suroviny (2:1) nebo kotvou (3:1)
    for (const pt of v.map.ports) port(pt);
    // spáry mezi dílky: malovaný písek (spara.jpg) jako vzor, 512 px = 2 jednotky mapy
    let seam = '#d2b47c';
    const sp = sprite('spara', 'jpg');
    if (sp) { if (!B.seam) { B.seam = ctx.createPattern(sp, 'repeat'); B.seam.setTransform(new DOMMatrix().scale(2 / 512)); } seam = B.seam; }
    // dílky
    v.map.hexes.forEach((hx, i) => {
      const c = hexXY(hx.q, hx.r);
      const hl = HEX_TILES && TERRAIN_HEX[hx.t], ht = hl && sprite(hl[Math.abs(hx.q * 7 + hx.r * 13) % hl.length]);
      if (ht) { // hotový šestiúhelníkový dílek i s okrajem
        ctx.drawImage(ht, c.x - S3W / 2, c.y - 1, S3W, 2);
        if (hx.n) token(c.x, c.y, hx.n);
        if (B.targets && B.targets.h && B.targets.h.includes(i)) { path(i); ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.08; ctx.stroke(); }
        return;
      }
      path(i); ctx.fillStyle = TERRAIN_COLOR[hx.t] || '#d8c79c'; ctx.fill(); // 'blank' = náhled tvaru
      const tx = texture(hx.t, hx.q, hx.r);
      if (tx) { // téměř celý obrázek; malý posun a zrcadlení podle polohy dílku, aby stejné dílky nevypadaly stejně
        const { img, h } = tx, W0 = img.naturalWidth, s = W0 * 0.96, ox = (h % 3) / 2 * (W0 - s), oy = ((h >> 3) % 3) / 2 * (W0 - s);
        ctx.save(); ctx.clip(); ctx.translate(c.x, c.y); if (h & 1) ctx.scale(-1, 1);
        ctx.drawImage(img, ox, oy, s, s, -1.01, -1.01, 2.02, 2.02);
        ctx.restore();
        path(i); ctx.fillStyle = 'rgba(20,16,10,.06)'; ctx.fill(); // ztlumení krajiny, aby stavby vynikly
      }
      ctx.strokeStyle = seam; ctx.lineWidth = 0.13; path(i); ctx.stroke(); // nahnědlá spára mezi dílky
      ctx.strokeStyle = 'rgba(120,85,40,.35)'; ctx.lineWidth = 0.02; path(i); ctx.stroke();
      if (!tx && TERRAIN_COLOR[hx.t]) glyph(hx.t, c.x, c.y - 0.42);
      if (hx.n) token(c.x, c.y, hx.n);
      if (B.targets && B.targets.h && B.targets.h.includes(i)) { path(i); ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.08; ctx.stroke(); }
    });
    // bouře
    if (v.storm >= 0) {
      const hx = v.map.hexes[v.storm], c = hexXY(hx.q, hx.r), st = sprite('boure');
      if (st && theme.flat) { ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 0.1 * B.cam.k * dpr; ctx.shadowOffsetY = 0.04 * B.cam.k * dpr; ctx.drawImage(st, c.x - 0.62, c.y - 1.0, 1.24, 1.24); ctx.restore(); } // figurka hlídky stojí na dílku
      else if (st) ctx.drawImage(st, c.x - 0.42, c.y - 0.62, 0.84, 0.84); else cloud(c.x, c.y + 0.05);
    }
    // cesty
    for (const e of Object.keys(v.roads)) {
      const ed = g.E[e], a = g.V[ed.a], b = g.V[ed.b];
      const ax = a.x + (b.x - a.x) * 0.16, ay = a.y + (b.y - a.y) * 0.16, bx = b.x + (a.x - b.x) * 0.16, by = b.y + (a.y - b.y) * 0.16;
      road(ax, ay, bx, by, v.roads[e]);
    }
    // nabídka hran
    if (B.targets && B.targets.e) for (const e of B.targets.e) {
      const ed = g.E[e], a = g.V[ed.a], b = g.V[ed.b];
      ctx.beginPath(); ctx.moveTo(a.x + (b.x - a.x) * 0.2, a.y + (b.y - a.y) * 0.2); ctx.lineTo(b.x + (a.x - b.x) * 0.2, b.y + (a.y - b.y) * 0.2);
      ctx.strokeStyle = INK; ctx.lineWidth = 0.2; ctx.stroke();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.12; ctx.stroke();
    }
    // stavby
    for (const id of Object.keys(v.bld)) { const b = v.bld[id], p = g.V[id]; house(p.x, p.y, b.p, b.c); }
    if (v.ext) drawTowers(ctx, v, g, tinted, sprite, B.cam.k * dpr); // rozšíření
    // nabídka vrcholů
    if (B.targets && B.targets.v) for (const id of B.targets.v) {
      const p = g.V[id];
      ctx.beginPath(); ctx.arc(p.x, p.y, v.bld[id] ? 0.36 : 0.085, 0, 7); // nenápadná tečka, zásahová plocha je větší
      if (!v.bld[id]) { ctx.fillStyle = 'rgba(255,250,235,.7)'; ctx.fill(); }
      else { ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 0.05; ctx.stroke(); }
    }
    // značka poslední stavby
  }
  // žeton čísla: pergamenový kotouč bez lemu, patkové číslo; 6 a 8 (padají nejčastěji) červeně a větší
  function token(x, y, n) {
    const hot = n === 6 || n === 8, r = 0.33, ink = hot ? '#a3231b' : '#2e2214';
    const pg = ctx.createRadialGradient(x - 0.08, y - 0.1, 0.02, x, y, r);
    pg.addColorStop(0, '#fbf3dc'); pg.addColorStop(1, '#ead9ae');
    ctx.save();
    ctx.globalAlpha = theme.flat ? 1 : 0.75; // podklad průhledný na 25 %, aby žeton nerušil krajinu (v jednoduchém vzhledu plný)
    ctx.beginPath(); ctx.arc(x, y, r * 0.9, 0, 7); ctx.fillStyle = pg; ctx.fill();
    ctx.restore();
    ctx.save(); ctx.shadowColor = 'rgba(255,248,225,.9)'; ctx.shadowBlur = 0.06 * B.cam.k * dpr; // světlá záře kolem čísla pro čitelnost
    ctx.font = `700 ${hot ? 0.38 : 0.33}px Georgia, 'Noto Serif', 'Times New Roman', serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = ink; ctx.fillText(String(n), x, y + 0.01); ctx.fillText(String(n), x, y + 0.01);
    ctx.restore();
  }
  function text(t, x, y, size, color) {
    ctx.font = `700 ${size}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = color; ctx.fillText(t, x, y);
  }
  function port(pt) {
    const g = B.g, e = g.E[pt.e], a = g.V[e.a], b = g.V[e.b], hx = B.v.map.hexes[e.hex[0]], c = hexXY(hx.q, hx.r);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(mx - c.x, my - c.y), ux = (mx - c.x) / d, uy = (my - c.y) / d;
    const any0 = pt.type === 'any', dist = 0.64 + Math.abs(ux) * (any0 ? 0.31 : 0.47) + Math.abs(uy) * 0.22; // cedulka celá za lodičkou
    const px = mx + ux * dist, py = my + uy * dist;
    // lodička mezi lávkami, přídí ke břehu (lod-1…3.webp, druh podle id hrany)
    const lod = sprite('lod-' + (1 + [...pt.e].reduce((s, ch) => s + ch.charCodeAt(0), 0) % 3));
    if (lod) {
      const L = 0.42, W = L * lod.naturalWidth / lod.naturalHeight;
      ctx.save(); ctx.translate(mx + ux * 0.36, my + uy * 0.36); ctx.rotate(Math.atan2(-ux, uy));
      ctx.shadowColor = 'rgba(0,30,45,.4)'; ctx.shadowBlur = 0.05 * B.cam.k * dpr; ctx.shadowOffsetY = 0.02 * B.cam.k * dpr;
      ctx.drawImage(lod, -W / 2, -L / 2, W, L); ctx.restore();
    }
    // dvě lávky od rohů hrany k přístavu
    const jet = sprite('lavka');
    for (const v of [a, b]) {
      const sx = v.x + (mx - v.x) * 0.25, sy = v.y + (my - v.y) * 0.25, ex = px + (v.x - mx) * 0.3, ey = py + (v.y - my) * 0.3;
      const ang = Math.atan2(ey - sy, ex - sx), len = Math.hypot(ex - sx, ey - sy) * 0.3; // molo končí kus před cedulkou
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(ang);
      ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 0.06 * B.cam.k * dpr; ctx.shadowOffsetY = 0.03 * B.cam.k * dpr;
      if (jet) ctx.drawImage(jet, -0.02, -0.1, len + 0.04, 0.2);
      else {
        ctx.fillStyle = '#6e4a26'; ctx.fillRect(0, -0.065, len, 0.13);
        ctx.shadowColor = 'transparent'; ctx.strokeStyle = 'rgba(30,18,8,.65)'; ctx.lineWidth = 0.012;
        for (let t = 0.07; t < len; t += 0.07) { ctx.beginPath(); ctx.moveTo(t, -0.065); ctx.lineTo(t, 0.065); ctx.stroke(); }
      }
      ctx.restore();
    }
    // štítek přístavu: pergamenová cedulka s ikonkou suroviny a poměrem (3:1 jen poměr)
    const any = pt.type === 'any', tok = !any && sprite('res-' + pt.type);
    const w = any ? 0.62 : 0.94, hh = 0.44, X = px - w / 2, Y = py - hh / 2;
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 0.08 * B.cam.k * dpr; ctx.shadowOffsetY = 0.03 * B.cam.k * dpr;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(X, Y, w, hh, 0.07) : ctx.rect(X, Y, w, hh);
    ctx.fillStyle = '#f5ead0'; ctx.fill(); ctx.restore();
    ctx.strokeStyle = 'rgba(110,80,40,.55)'; ctx.lineWidth = 0.02; ctx.stroke();
    ctx.font = "700 0.23px Georgia, 'Noto Serif', serif"; ctx.textBaseline = 'middle'; ctx.fillStyle = '#3a2a16';
    if (any) { ctx.textAlign = 'center'; ctx.fillText('3:1', px, py + 0.01); }
    else {
      if (tok) ctx.drawImage(tok, X + 0.04, py - 0.18, 0.36, 0.36);
      else { ctx.beginPath(); ctx.arc(X + 0.17, py, 0.12, 0, 7); ctx.fillStyle = RES_COLOR[pt.type]; ctx.fill(); ctx.fillStyle = '#3a2a16'; }
      ctx.textAlign = 'left'; ctx.fillText('2:1', X + 0.45, py + 0.015);
    }
  }
  function anchor(x, y, s) { // kotva pro přístav 3:1
    ctx.save(); ctx.strokeStyle = '#f4e3b5'; ctx.fillStyle = '#f4e3b5'; ctx.lineWidth = s * 0.16; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(x, y - s * 0.62, s * 0.14, 0, 7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y - s * 0.48); ctx.lineTo(x, y + s * 0.62); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - s * 0.32, y - s * 0.22); ctx.lineTo(x + s * 0.32, y - s * 0.22); ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y + s * 0.05, s * 0.58, 0.25 * Math.PI, 0.75 * Math.PI); ctx.stroke();
    ctx.restore();
  }
  // cesta: trám v barvě hráče s tmavým obrysem, světlou hranou a stínem
  function road(ax, ay, bx, by, p) {
    const col = pc(p), img = tinted('fig-cesta', col);
    if (img) {
      const len = Math.hypot(bx - ax, by - ay) + 0.06, w = 0.16;
      ctx.save(); ctx.translate((ax + bx) / 2, (ay + by) / 2); ctx.rotate(Math.atan2(by - ay, bx - ax));
      ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 0.07 * B.cam.k * dpr; ctx.shadowOffsetY = 0.03 * B.cam.k * dpr;
      ctx.drawImage(img, -len / 2, -w / 2, len, w); ctx.restore();
      return;
    }
    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
    ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 0.09 * B.cam.k * dpr; ctx.shadowOffsetY = 0.035 * B.cam.k * dpr;
    ctx.strokeStyle = '#1b130b'; ctx.lineWidth = 0.13; ctx.stroke();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = col; ctx.lineWidth = 0.085; ctx.stroke();
    // světlá horní hrana a tmavší spodní, aby trám působil plasticky
    const nx = -(by - ay), ny = bx - ax, l = Math.hypot(nx, ny) || 1, ox = nx / l * 0.02, oy = ny / l * 0.02;
    const up = oy < 0 ? 1 : -1;
    ctx.beginPath(); ctx.moveTo(ax + ox * up, ay + oy * up); ctx.lineTo(bx + ox * up, by + oy * up);
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 0.022; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ax - ox * up, ay - oy * up); ctx.lineTo(bx - ox * up, by - oy * up);
    ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.lineWidth = 0.022; ctx.stroke();
    ctx.restore();
  }
  function house(x, y, p, city) {
    const fig = tinted(city ? 'fig-mesto' : 'fig-osada', pc(p));
    if (fig) {
      const s = city ? 0.95 : 0.7, ol = tinted(city ? 'fig-mesto' : 'fig-osada', '#ffffff'), o = 0.024;
      const X = x - s / 2, Y = y - s * 0.62;
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 0.12 * B.cam.k * dpr; ctx.shadowOffsetY = 0.05 * B.cam.k * dpr;
      if (ol) { ctx.globalAlpha = 0.9; for (const [dx, dy] of [[o, 0], [-o, 0], [0, o], [0, -o], [o, o], [-o, o], [o, -o], [-o, -o]]) ctx.drawImage(ol, X + dx, Y + dy, s, s); } // světlý obrys
      ctx.restore();
      ctx.drawImage(fig, X, Y, s, s);
      return;
    }
    const s = city ? 0.38 : 0.28; // kreslená figurka (jednoduchý vzhled nebo než se načte obrázek)
    ctx.beginPath();
    if (city) { ctx.moveTo(x - s, y + s * 0.8); ctx.lineTo(x - s, y - s * 0.2); ctx.lineTo(x - s * 0.1, y - s * 0.2); ctx.lineTo(x - s * 0.1, y - s * 0.7); ctx.lineTo(x + s * 0.45, y - s * 1.25); ctx.lineTo(x + s, y - s * 0.7); ctx.lineTo(x + s, y + s * 0.8); }
    else { ctx.moveTo(x - s, y + s * 0.85); ctx.lineTo(x - s, y - s * 0.15); ctx.lineTo(x, y - s * 1.05); ctx.lineTo(x + s, y - s * 0.15); ctx.lineTo(x + s, y + s * 0.85); }
    ctx.closePath();
    ctx.fillStyle = pc(p); ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 0.055; ctx.stroke();
  }
  function cloud(x, y) {
    ctx.fillStyle = 'rgba(40,48,66,.92)'; ctx.strokeStyle = '#11161f'; ctx.lineWidth = 0.04;
    ctx.beginPath();
    ctx.arc(x - 0.25, y + 0.02, 0.2, 0, 7); ctx.arc(x, y - 0.1, 0.27, 0, 7); ctx.arc(x + 0.27, y + 0.02, 0.2, 0, 7); ctx.rect(x - 0.25, y, 0.52, 0.22);
    ctx.fill();
    ctx.beginPath(); ctx.moveTo(x + 0.04, y + 0.2); ctx.lineTo(x - 0.1, y + 0.45); ctx.lineTo(x + 0.02, y + 0.45); ctx.lineTo(x - 0.06, y + 0.68); ctx.lineTo(x + 0.16, y + 0.36); ctx.lineTo(x + 0.04, y + 0.36); ctx.lineTo(x + 0.14, y + 0.2); ctx.closePath();
    ctx.fillStyle = '#ffd84a'; ctx.fill(); ctx.stroke();
  }
  // jednoduché značky dílků
  function glyph(t, x, y) {
    ctx.lineWidth = 0.035; ctx.strokeStyle = 'rgba(29,42,56,.6)';
    const tri = (cx, cy, w, hh, col) => { ctx.beginPath(); ctx.moveTo(cx - w, cy + hh); ctx.lineTo(cx, cy - hh); ctx.lineTo(cx + w, cy + hh); ctx.closePath(); ctx.fillStyle = col; ctx.fill(); ctx.stroke(); };
    if (t === 'forest') { tri(x - 0.22, y + 0.04, 0.15, 0.2, '#1f6b3a'); tri(x + 0.22, y + 0.04, 0.15, 0.2, '#1f6b3a'); tri(x, y - 0.02, 0.18, 0.26, '#2a7d47'); }
    else if (t === 'claypit') { ctx.fillStyle = '#9c3f25'; for (const [dx, dy] of [[-0.25, 0.06], [0.01, 0.06], [-0.12, -0.08], [0.14, -0.08]]) { ctx.beginPath(); ctx.rect(x + dx, y + dy, 0.24, 0.12); ctx.fill(); ctx.stroke(); } }
    else if (t === 'quarry') { tri(x - 0.13, y + 0.02, 0.24, 0.24, '#6f7782'); tri(x + 0.18, y + 0.07, 0.18, 0.18, '#5d6570'); ctx.beginPath(); ctx.moveTo(x - 0.21, y - 0.08); ctx.lineTo(x - 0.13, y - 0.22); ctx.lineTo(x - 0.05, y - 0.08); ctx.closePath(); ctx.fillStyle = '#f2f4f6'; ctx.fill(); }
    else if (t === 'field') { ctx.strokeStyle = '#a87d12'; ctx.lineWidth = 0.05; for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(x + i * 0.11, y + 0.2); ctx.lineTo(x + i * 0.11 + 0.04, y - 0.16); ctx.stroke(); } }
    else if (t === 'pasture') { for (const [dx, dy] of [[-0.17, 0.04], [0.17, -0.02]]) { ctx.beginPath(); ctx.ellipse(x + dx, y + dy, 0.15, 0.1, 0, 0, 7); ctx.fillStyle = '#f6f3ea'; ctx.fill(); ctx.stroke(); ctx.beginPath(); ctx.arc(x + dx + 0.14, y + dy - 0.03, 0.055, 0, 7); ctx.fillStyle = INK; ctx.fill(); } }
    else { ctx.strokeStyle = 'rgba(120,100,60,.7)'; ctx.lineWidth = 0.04; for (const dy of [0.3, 0.5]) { ctx.beginPath(); ctx.moveTo(x - 0.3, y + dy); ctx.quadraticCurveTo(x - 0.15, y + dy - 0.12, x, y + dy); ctx.quadraticCurveTo(x + 0.15, y + dy + 0.12, x + 0.3, y + dy); ctx.stroke(); } }
  }

  // ---------- vstup ----------
  // Klepnutí vs. posun: rozhoduje vzdálenost od místa dotyku (ne součet drobných pohybů prstu),
  // klepnutí se vyhodnotí v místě dotyku. SLOP je tolerance chvění prstu v CSS px.
  const SLOP = 16, pts = new Map();
  let start = null, panning = false, pinch = 0;
  // poloha prstu vůči canvasu z clientX/Y (offsetX se v některých WebView počítá jinak)
  // přepočet i na skutečnou velikost canvasu na obrazovce: když se rozměr změnil a překreslení ho ještě
  // nezachytilo, kresba je roztažená a bez přepočtu by dotyk dál od středu mapy padl vedle
  const at = e => {
    const r = cv.getBoundingClientRect();
    if (Math.abs(r.width - W) > 0.5 || Math.abs(r.height - H) > 0.5) B.draw();
    return { x: (e.clientX - r.left) * (W / (r.width || 1)), y: (e.clientY - r.top) * (H / (r.height || 1)) };
  };
  cv.addEventListener('pointerdown', e => {
    const o = at(e);
    if (e.isPrimary) pts.clear(); // první prst: zapomenout ztracené dotyky z dřívějška
    try { cv.setPointerCapture(e.pointerId); } catch {}
    pts.set(e.pointerId, { x: o.x, y: o.y });
    if (pts.size === 1) { start = { x: o.x, y: o.y, cx: e.clientX, cy: e.clientY }; panning = false; }
    else { start = null; pinch = 0; } // druhý prst = zoom, klepnutí se už nevyhodnotí
  });
  cv.addEventListener('pointermove', e => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const o = at(e), dx = o.x - p.x, dy = o.y - p.y;
    p.x = o.x; p.y = o.y;
    if (pts.size === 1) {
      if (!panning && start && Math.hypot(o.x - start.x, o.y - start.y) > SLOP) panning = true;
      if (panning) { B.cam.x -= dx / B.cam.k; B.cam.y -= dy / B.cam.k; B.moved = true; B.draw(); }
    } else if (pts.size === 2) {
      const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoom(d / pinch, (a.x + b.x) / 2, (a.y + b.y) / 2);
      pinch = d;
    }
  });
  const up = e => {
    const had = pts.delete(e.pointerId);
    if (!pts.size) pinch = 0;
    if (had && e.type === 'pointerup' && !panning && start && !pts.size) tap(start.cx, start.cy);
    if (!pts.size) start = null;
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('lostpointercapture', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, at(e).x, at(e).y); }, { passive: false });
  function zoom(f, px, py) {
    const w = toWorld(px, py), k = Math.max(B.minK || 10, Math.min((B.minK || 10) * 6, B.cam.k * f));
    B.cam.k = k; B.cam.x = w.x - (px - W / 2) / k; B.cam.y = w.y - (py - H / 2) / k; B.moved = true; B.draw();
  }
  // klepnutí: nejbližší nabízené místo v dosahu (zásahová plocha je větší než kresba)
  // dotyk se převede do souřadnic mapy obrácenou transformací posledního kreslení, přepočtenou na
  // skutečnou velikost canvasu na obrazovce – vybrané místo je tak vždy to, které je pod prstem nakreslené
  function tap(cx, cy) {
    const t = B.targets, g = B.g;
    if (!t || !g || !B.mat) return;
    const r = cv.getBoundingClientRect();
    const w = B.mat.inverse().transformPoint(new DOMPoint((cx - r.left) * cv.width / (r.width || 1), (cy - r.top) * cv.height / (r.height || 1))), reach = Math.max(0.42, 30 / B.cam.k);
    let best = null, bd = reach;
    for (const id of t.v || []) { const d = Math.hypot(g.V[id].x - w.x, g.V[id].y - w.y); if (d < bd) { bd = d; best = { type: 'v', id }; } }
    for (const id of t.e || []) { const e = g.E[id], d = Math.hypot((g.V[e.a].x + g.V[e.b].x) / 2 - w.x, (g.V[e.a].y + g.V[e.b].y) / 2 - w.y); if (d < bd) { bd = d; best = { type: 'e', id }; } }
    if (!best) for (const i of t.h || []) { const hx = B.v.map.hexes[i], c = hexXY(hx.q, hx.r); if (Math.hypot(c.x - w.x, c.y - w.y) < 0.87) best = { type: 'h', id: i }; }
    onPick(best); // null = klepnutí mimo nabízená místa
  }
  // pojistka: dotyk v ploše mapy, který zachytil jiný prvek než mapa (neviditelná vrstva nad ní),
  // se vyhodnotí stejně jako klepnutí na mapu a ohlásí se (onStray), aby šla příčina dohledat
  let sd = null;
  const stray = e => {
    if (!cv.isConnected) { document.removeEventListener('pointerdown', stray, true); document.removeEventListener('pointerup', stray, true); return; }
    const el = e.target;
    if (el === cv || !(el instanceof Element) || el.closest('.modal, #pass, .dice-fx, #log, #hint, button, input, select, .screen')) { sd = null; return; }
    const r = cv.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) { sd = null; return; }
    if (e.type === 'pointerdown') { sd = { x: e.clientX, y: e.clientY }; return; }
    if (sd && Math.hypot(e.clientX - sd.x, e.clientY - sd.y) <= SLOP) {
      if (onStray) onStray((el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ').join('.') : '') || el.tagName);
      tap(sd.x, sd.y);
    }
    sd = null;
  };
  document.addEventListener('pointerdown', stray, true); document.addEventListener('pointerup', stray, true);
  new ResizeObserver(B.resize).observe(cv);
  return B;
}
