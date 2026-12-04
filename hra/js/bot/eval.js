// Ohodnocení pozic pro boty. Pracuje nad pohledem hráče (ne nad stavem).
import { graph } from '../core/hex.js';
import { RES, TERRAIN, PIPS, COST, BOT_BIAS, BOT_W } from '../data.js';

// váhy surovin podle vzácnosti na mapě
export function resWeights(v, plan) {
  const w = Object.fromEntries(RES.map(r => [r, 1]));
  if (!plan) return w;
  const sum = Object.fromEntries(RES.map(r => [r, 0]));
  for (const h of v.map.hexes) { const r = TERRAIN[h.t]; if (r) sum[r] += PIPS[h.n] || 0; }
  const avg = RES.reduce((a, r) => a + sum[r], 0) / 5;
  for (const r of RES) w[r] = Math.max(0.7, Math.min(1.5, avg / (sum[r] || 1)));
  return w;
}

// co už hráč vyrábí
export function myRes(v, p) {
  const g = graph(v.map.hexes), out = {};
  for (const id of Object.keys(v.bld)) if (v.bld[id].p === p)
    for (const h of g.V[id].hex) { const r = TERRAIN[v.map.hexes[h].t]; if (r) out[r] = (out[r] || 0) + (PIPS[v.map.hexes[h].n] || 0); }
  return out;
}

// hodnota vrcholu pro osadu
export function vertexScore(v, id, w, have) {
  const g = graph(v.map.hexes), seen = new Set();
  let s = 0;
  for (const h of g.V[id].hex) {
    const hx = v.map.hexes[h], r = TERRAIN[hx.t];
    if (!r) continue;
    s += (PIPS[hx.n] || 0) * w[r];
    if (!seen.has(r)) { seen.add(r); s += have && !have[r] ? BOT_W.newRes : BOT_W.sameRes; }
  }
  for (const pt of v.map.ports) { const e = g.E[pt.e]; if (e.a === id || e.b === id) s += pt.type === 'any' ? BOT_W.port3 : BOT_W.port2; }
  return s;
}

// výhled pro úvodní osadu: nejlepší volné místo o dvě hrany dál (dosažitelné dvěma cestami)
export function reachScore(v, id, w) {
  const g = graph(v.map.hexes), near = new Set([id, ...g.V[id].adj]), spots = new Set(openSpots(v));
  let best = 0;
  for (const a of g.V[id].adj) for (const b of g.V[a].adj)
    if (!near.has(b) && spots.has(b) && !g.V[b].adj.includes(id)) best = Math.max(best, vertexScore(v, b, w, null));
  return best;
}

// volné vrcholy, kde by šla postavit osada (bez ohledu na cesty)
export function openSpots(v) {
  const g = graph(v.map.hexes);
  return Object.values(g.V).filter(x => !v.bld[x.id] && !x.adj.some(a => v.bld[a])).map(x => x.id);
}

// hodnota cesty: nejlepší dosažitelný volný vrchol za jejím koncem, dělený vzdáleností
export function roadScore(v, p, e, spots, w, have) {
  const g = graph(v.map.hexes), ed = g.E[e];
  let best = 0;
  // počítá se jen od nového konce cesty (napojený konec nic nepřidá); cesta mezi dvěma už
  // napojenými vrcholy nevede nikam nového a má skóre 0
  const linked = x => (v.bld[x] && v.bld[x].p === p) || g.V[x].edges.some(id => id !== e && v.roads[id] === p);
  for (const start of [ed.a, ed.b].filter(x => !linked(x))) {
    if (v.bld[start] && v.bld[start].p !== p) continue;
    const dist = new Map([[start, 0]]), q = [start];
    while (q.length) {
      const x = q.shift(), d = dist.get(x);
      if (spots.has(x)) { const sc = spots.get(x) / (1 + d); if (sc > best) best = sc; }
      if (d >= 3 || (v.bld[x] && v.bld[x].p !== p)) continue;
      for (const y of g.V[x].adj) {
        const id = x < y ? x + '|' + y : y + '|' + x;
        if (dist.has(y) || (v.roads[id] !== undefined && v.roads[id] !== p)) continue;
        dist.set(y, d + 1); q.push(y);
      }
    }
  }
  return best;
}

// plán cest: jeden cíl (nejlepší volné místo pro osadu, kam ještě nevede vlastní cesta, hodnota / (1 + počet
// chybějících cest)) a ohodnocení cesty podle toho, jak se novým koncem k cíli přiblíží. Díky jednomu cíli se síť
// nevětví; cíl se v dalším tahu vybere stejně, dokud ho nikdo nezabere.
export function roadPlan(v, p, spots, depth = BOT_W.planDepth) {
  const g = graph(v.map.hexes);
  const foe = x => v.bld[x] && v.bld[x].p !== p;
  const free = (x, y) => { const id = x < y ? x + '|' + y : y + '|' + x; return v.roads[id] === undefined || v.roads[id] === p; };
  const bfs = src => {
    const d = new Map(src.map(x => [x, 0])), q = [...src];
    while (q.length) {
      const x = q.shift(), k = d.get(x);
      if (k >= depth || (foe(x) && k > 0)) continue;
      for (const y of g.V[x].adj) if (!d.has(y) && free(x, y)) { d.set(y, k + 1); q.push(y); }
    }
    return d;
  };
  const net = Object.keys(g.V).filter(x => !foe(x) && ((v.bld[x] && v.bld[x].p === p) || g.V[x].edges.some(e => v.roads[e] === p)));
  const dn = bfs(net);
  let target = null, bs = 0;
  for (const [x, val] of spots) { const d = dn.get(x); if (d > 0 && val / (1 + d) > bs) { bs = val / (1 + d); target = x; } }
  if (!target) return { target: null, score: () => 0 };
  const dt = bfs([target]);
  // nový konec cesty (vrchol, který ještě není v síti); čím blíž k cíli, tím lépe, mimo cestu k cíli 0
  const inNet = new Set(net);
  return { target, score: e => { const ed = g.E[e], x = inNet.has(ed.a) ? ed.b : ed.a, d = dt.get(x); return d === undefined || d >= dn.get(target) ? 0 : 10 - d; } };
}

export const missing = (hand, cost) => RES.reduce((a, r) => a + Math.max(0, (cost[r] || 0) - (hand[r] || 0)), 0);

// cíl hráče: co se vyplatí stavět a co k tomu chybí
export function goal(v, p, hasSettleSpot, hasCitySpot, hasRoadSpot) {
  const me = v.players[p], opts = [];
  if (hasCitySpot && me.left.city > 0) opts.push('city');
  if (hasSettleSpot && me.left.settle > 0) opts.push('settle');
  if (!hasSettleSpot && hasRoadSpot && me.left.road > 0 && me.left.settle > 0) opts.push('road');
  if (v.deckN > 0) opts.push('card');
  let best = null, bm = 99;
  for (const k of opts) { const m = missing(me.hand, COST[k]) - BOT_BIAS[k]; if (m < bm) { bm = m; best = k; } }
  return best;
}
