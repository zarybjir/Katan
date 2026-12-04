// Bot: (pohled, obtížnost, rnd) → akce. Vybírá jen z pohled.legal, nevidí cizí karty.
// Vrací null jen tehdy, když čeká na odpovědi na vlastní nabídku obchodu.
import { graph } from '../core/hex.js';
import { RES, TERRAIN, PIPS, COST, BOT, BOT_OFFER, BOT_W, RULES } from '../data.js';
import { extBot } from '../ext/straze-bot.js'; // rozšíření
import { resWeights, myRes, vertexScore, reachScore, openSpots, roadScore, roadPlan, missing, goal } from './eval.js';

export function botAct(v, level, rnd) {
  const L = v.legal, me = v.you, cfg = BOT[level] || BOT.mid;
  if (!L.length) return null;
  const pl = v.players[me], hand = pl.hand;
  const noisy = x => x * (1 + cfg.noise * (rnd() * 2 - 1));
  const bestOf = (list, f) => { let b = null, bs = -1e9; for (const x of list) { const s = noisy(f(x)) + rnd() * 1e-6; if (s > bs) { bs = s; b = x; } } return b; };
  const w = resWeights(v, cfg.plan), have = myRes(v, me);
  const builds = k => L.filter(a => a.t === 'build' && a.kind === k);
  const spotMap = () => new Map(openSpots(v).map(id => [id, vertexScore(v, id, w, have)]));

  const first = L[0];
  // ---------- odhození karet ----------
  if (first.t === 'discard') {
    const h = { ...hand }, res = {};
    for (let i = 0; i < first.n; i++) {
      const r = bestOf(RES.filter(r => h[r] > 0), r => h[r]);
      h[r]--; res[r] = (res[r] || 0) + 1;
    }
    return { t: 'discard', res };
  }
  // ---------- obchod mezi hráči ----------
  if (v.trade) {
    const tr = v.trade;
    if (tr.from === me) {
      const yes = L.filter(a => a.t === 'confirm');
      // obchod jen s hráčem, který není těsně před vítězstvím; z ostatních s tím, kdo má nejméně bodů
      const safe = yes.filter(a => v.players[a.with].pts < v.target - 2);
      if (safe.length) return bestOf(safe, a => -v.players[a.with].pts);
      if (yes.length) return { t: 'cancel' };
      const waiting = v.players.some((_, i) => i !== me && tr.resp[i] === undefined);
      return waiting ? null : { t: 'cancel' };
    }
    const can = L.some(a => a.t === 'respond' && a.ok);
    const lead = Math.max(...v.players.map(q => q.pts)), fp = v.players[tr.from].pts;
    // nepomáhá hráči těsně před vítězstvím; těžký bot ani vedoucímu hráči v závěru hry
    if (!can || !cfg.trade || fp >= v.target - 2 || (cfg.block && fp === lead && fp >= v.target - 4 && fp > v.players[me].pts)) return { t: 'respond', ok: false };
    const g = myGoal();
    if (!g) return { t: 'respond', ok: false };
    const cost = COST[g], after = { ...hand };
    for (const r of RES) after[r] += (tr.give[r] || 0) - (tr.want[r] || 0);
    const d = missing(hand, cost) - missing(after, cost), tot = o => RES.reduce((a, r) => a + (o[r] || 0), 0);
    // přijme, co přiblíží cíl; nebo férovou výměnu přebytků, která cíli neuškodí
    const spare = RES.every(r => !tr.want[r] || hand[r] - tr.want[r] >= (cost[r] || 0));
    return { t: 'respond', ok: d > 0 || (d === 0 && spare && tot(tr.give) >= tot(tr.want)) };
  }
  // ---------- úvodní rozmístění ----------
  if (v.phase === 'setup') {
    if (first.kind === 'settle') return bestOf(L, a => vertexScore(v, a.at, w, have) + (cfg.expand ? cfg.expand * BOT_W.expand * reachScore(v, a.at, w) : 0));
    const sp = spotMap();
    return bestOf(L, a => roadScore(v, me, a.at, sp, w, have));
  }
  if (first.t === 'roll') { // hlídka před hodem, když bouře stojí u vlastní stavby (lehký bot ne)
    const gp = L.find(a => a.t === 'play' && a.card === 'guard');
    if (gp && cfg.plan && v.storm >= 0 && graph(v.map.hexes).hv[v.storm].some(id => v.bld[id] && v.bld[id].p === me)) return gp;
    return first;
  }
  // ---------- bouře ----------
  if (first.t === 'storm') {
    const g = graph(v.map.hexes);
    return bestOf(L, a => {
      const hx = v.map.hexes[a.hex];
      let s = 0;
      for (const id of g.hv[a.hex]) {
        const b = v.bld[id];
        if (!b) continue;
        const val = (PIPS[hx.n] || 0) * (b.c ? 2 : 1);
        s += b.p === me ? -50 : val * (cfg.block ? 1 + v.players[b.p].pts / 4 : 1);
      }
      if (a.from !== null) s += 2 + (cfg.block ? v.players[a.from].pts / 2 : 0) + Math.min(3, v.players[a.from].handN / 3);
      return s;
    });
  }
  // ---------- hlavní fáze ----------
  if (first.free) { // cesty zdarma: k cíli plánu, bez cíle podle nejbližšího místa
    const sp = spotMap(), plan = roadPlan(v, me, sp), b = plan.target && bestOf(L, a => plan.score(a.at));
    return b && plan.score(b.at) > 0 ? b : bestOf(L, a => roadScore(v, me, a.at, sp, w, have));
  }
  if (level === 'easy' && rnd() < 0.12) return { t: 'end' };
  const play = c => L.find(a => a.t === 'play' && a.card === c);
  if (play('guard')) return play('guard');
  const city = builds('city'), settle = builds('settle'), road = builds('road');
  if (city.length) return bestOf(city, a => vertexScore(v, a.at, w, null));
  if (settle.length) return bestOf(settle, a => vertexScore(v, a.at, w, have));
  if (v.ext) { const x = extBot(v, me, L, cfg, rnd); if (x) return x; } // rozšíření
  if (play('roads')) return play('roads');
  const g = myGoal();
  const sup = L.filter(a => a.t === 'play' && a.card === 'supply');
  if (sup.length && g) {
    const b = bestOf(sup, a => { const h = { ...hand }; for (const r of a.res) h[r]++; return -missing(h, COST[g]); });
    const h = { ...hand }; for (const r of b.res) h[r]++;
    if (missing(h, COST[g]) === 0 || pl.handN <= 3) return b;
  }
  const others = v.longLen.filter((_, i) => i !== me), chase = v.longLen[me] >= 4 && v.long !== me && v.longLen[me] + 1 >= Math.max(0, ...others);
  // cesta jen k cíli plánu (bez větvení); kvůli přebytku karet jen tehdy, když ještě nemá kam postavit osadu
  if (road.length && (g === 'road' || chase || (pl.handN >= BOT_W.roadHand && !spotReady()))) {
    if (!cfg.plan) return bestOf(road, () => rnd());
    const plan = roadPlan(v, me, spotMap()), b = plan.target && bestOf(road, a => plan.score(a.at));
    if (b && plan.score(b.at) > 0) return b;
    if (chase) return bestOf(road, a => roadScore(v, me, a.at, spotMap(), w, have));
  }
  // šetření na město: z přebytku (karta mimo cenu města) směna s bankou za chybějící kámen nebo obilí
  if (cfg.save && g === 'card' && missing(hand, COST.city) <= 2 && pl.left.city > 0 && Object.values(v.bld).some(b => b.p === me && !b.c)) {
    const c = COST.city, st = L.filter(a => a.t === 'bank' && c[a.get] && hand[a.get] < c[a.get] && !c[a.give] && hand[a.give] >= a.rate);
    if (st.length) return bestOf(st, a => -a.rate + hand[a.give] * 0.1);
  }
  if (L.some(a => a.t === 'buy') && (g === 'card' || pl.handN >= BOT_W.buyHand)) return { t: 'buy' };
  // směna s bankou, když přiblíží cíl a nesáhne na potřebné suroviny
  if (g) {
    const cost = COST[g];
    const tr = L.filter(a => a.t === 'bank' && hand[a.give] - a.rate >= (cost[a.give] || 0) && hand[a.get] < (cost[a.get] || 0));
    if (tr.length) return bestOf(tr, a => -a.rate);
    // před hrozícím odhozením (hlídka) směna z největšího přebytku za to, co k cíli chybí nejvíc
    if (cfg.dump && pl.handN > RULES.discardOver) {
      const need = r => (cost[r] || 0) - hand[r], over = r => hand[r] - (cost[r] || 0);
      const dt = L.filter(a => a.t === 'bank' && over(a.give) >= a.rate - 1 && a.give !== a.get);
      if (dt.length) return bestOf(dt, a => over(a.give) - a.rate + 2 * need(a.get) - hand[a.get] * 0.1);
    }
    // nabídka hráčům: chybí-li jedna surovina, nebo dvě při velkém přebytku; z velkého přebytku nabídne 2 za 1
    const miss = missing(hand, cost), extra = r => hand[r] - (cost[r] || 0);
    const most = Math.max(...RES.map(extra));
    if (cfg.trade && v.offers === 0 && L.some(a => a.t === 'offer') && (miss === 1 || (miss === 2 && most >= 3)) && rnd() < (miss === 1 ? BOT_OFFER : BOT_OFFER / 2)) {
      const want = bestOf(RES.filter(r => hand[r] < (cost[r] || 0)), r => (cost[r] || 0) - hand[r]);
      const give = bestOf(RES.filter(r => extra(r) > 0), r => extra(r));
      if (want && give) return { t: 'offer', give: { [give]: extra(give) >= 4 ? 2 : 1 }, want: { [want]: 1 } };
    }
  }
  return { t: 'end' };

  // volné místo pro osadu, kam už vede vlastní cesta
  function spotReady() { const gr = graph(v.map.hexes); return openSpots(v).some(id => gr.V[id].edges.some(e => v.roads[e] === me)); }
  function myGoal() {
    const mineV = Object.keys(v.bld).filter(id => v.bld[id].p === me);
    const hasCity = mineV.some(id => !v.bld[id].c);
    const hasSettle = spotReady();
    const hasRoad = Object.keys(v.roads).some(e => v.roads[e] === me);
    return goal(v, me, hasSettle, hasCity, hasRoad);
  }
}
