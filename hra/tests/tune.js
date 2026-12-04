// Ladění vah botů hrami: bot se změněnou vahou hraje proti botům s výchozími vahami (stejné seedy pro všechny
// varianty), vypíše podíl výher. Spuštění: node hra/tests/tune.js [hráčů] [her] [úroveň]
// Změna, která vyhrává výrazně víc než 1/hráčů, se zapíše do BOT_W / BOT_BIAS v data.js.
import { newGame, view } from '../js/core/state.js';
import { apply } from '../js/core/rules.js';
import { next } from '../js/core/rng.js';
import { botAct } from '../js/bot/bot.js';
import { BOT_W, BOT_BIAS } from '../js/data.js';
const N = +process.argv[2] || 3, G = +process.argv[3] || 600, lv = process.argv[4] || 'hard';
const base = { W: { ...BOT_W }, B: { ...BOT_BIAS } };
const use = p => { Object.assign(BOT_W, p.W); Object.assign(BOT_BIAS, p.B); };

// podíl výher varianty (sedí na střídajícím se místě, ostatní výchozí)
function duel(variant) {
  let win = 0;
  for (let seed = 1; seed <= G; seed++) {
    const s = newGame({ seed: seed + 5000, names: Array.from({ length: N }, (_, i) => 'B' + i) });
    const mine = seed % N, R = { rng: seed * 77 }, rnd = () => next(R);
    for (let k = 0; s.phase !== 'end' && k < 20000; k++) {
      for (let p = 0; p < N; p++) {
        use(p === mine ? variant : base);
        const v = view(s, p); if (!v.legal.length) continue;
        const a = botAct(v, lv, rnd); if (!a) continue;
        const r = apply(s, p, a); if (!r.ok) throw new Error(r.err);
        break;
      }
    }
    if (s.winner === mine) win++;
  }
  use(base);
  return win / G;
}

const se = Math.sqrt((1 / N) * (1 - 1 / N) / G);
console.log(`${N} hráči, ${lv}, ${G} her na variantu; rovnost ${(100 / N).toFixed(1)} %, směrodatná chyba ${(se * 100).toFixed(1)} %`);
const tries = [];
for (const [k, val] of Object.entries(base.W)) for (const d of Number.isInteger(val) ? [-1, 1] : [0.5, 1.5]) tries.push(['W', k, Number.isInteger(val) ? val + d : +(val * d).toFixed(2)]);
for (const [k, val] of Object.entries(base.B)) for (const d of [-0.5, 0.5]) tries.push(['B', k, val + d]);
for (const [g, k, val] of tries) {
  const p = { W: { ...base.W }, B: { ...base.B } }; p[g][k] = val;
  const w = duel(p);
  console.log(`${g === 'W' ? 'BOT_W' : 'BOT_BIAS'}.${k} ${base[g][k]} → ${val}: ${(w * 100).toFixed(1)} %${w - 1 / N > 2 * se ? '  ← lepší' : w - 1 / N < -2 * se ? '  (horší)' : ''}`);
}
