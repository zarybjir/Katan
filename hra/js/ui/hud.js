// Herní obrazovka: hráči, mapa, ruka, tlačítka akcí, deník.
import { theme } from './icons.js';
import { describe } from './text.js';
import { h, clear, modal, closeModals, toast, pc, dot, setColors } from './dom.js';
import { createBoard } from './board.js';
import { icon, resIcons } from './icons.js';
import { pirateBadge, guardDialog, guildPick, sayExt, EXT_KIND, EXT_COST } from '../ext/straze-ui.js'; // rozšíření
import { dice, deal, bankFlow, between, banner, cardShow, expand, sources, animDialog, setSpeed, after, setFlyHook, notice, PIPS, FLY, GAP, DICE_ROLL } from './anim.js';
import { sfx, snd } from './sound.js';
import { resTile, tradeDialog, respondDialog, offerDialog, discardDialog, cardsDialog } from './trade.js';
import { fmtRes } from './text.js';
import { RES, RES_NAME, RES_COLOR, COST, TERRAIN, KIND_NAME, KIND_TEXT, COLORS, RULES, BOT_LEVEL, CARDS, CARD_TEXT } from '../data.js';

// S: { view(), seats, log, multi, pending, cur, act(a), accept(), leave(), netInfo() }
export function createGame(root, S) {
  let mode = null, over = false;
  const el = {
    players: h('div', { id: 'players' }), cv: h('canvas', { id: 'board' }), log: h('div', { id: 'log', onclick: showLog }),
    hint: h('div', { id: 'hint' }), hand: h('div', { id: 'hand' }), actions: h('div', { id: 'actions' }), pass: h('div', { id: 'pass' }),
  };
  clear(root).append(el.players, h('div', { id: 'mid' }, el.cv, el.log, el.hint, h('div', { id: 'bank', title: 'banka' }, icon('bank', 30))), h('div', { id: 'bar' }, el.hand, el.actions), el.pass);
  // ---------- zobrazené počty surovin ----------
  // off[p][r]: o kolik se zobrazený počet liší od skutečného, dokud suroviny letí (r = 'cards' u skrytých karet)
  let off = {};
  const o = (p, r) => (off[p] && off[p][r]) || 0;
  const oN = p => Object.values(off[p] || {}).reduce((a, x) => a + x, 0);
  setFlyHook({
    who: el => { const c = el.closest('.chip[data-p]'); if (c) return +c.dataset.p; const v = S.view(); return v && v.you >= 0 && el.closest('#hand') ? v.you : null; },
    add: (p, k, d) => { (off[p] || (off[p] = {}))[k] = o(p, k) + d; refreshCounts(); },
    reset: () => { off = {}; },
  });
  function refreshCounts() {
    const v = S.view(); if (!v) return;
    const me = v.you, mine = v.players[me];
    if (mine && mine.hand) document.querySelectorAll('#hand .have[data-res]').forEach(e => { const r = e.dataset.res, n = Math.max(0, mine.hand[r] + o(me, r)); e.lastChild.textContent = n; e.classList.toggle('zero', !n); });
    document.querySelectorAll('[data-hn]').forEach(e => { const p = +e.dataset.hn; e.lastChild.textContent = Math.max(0, v.players[p].handN + oN(p)); });
  }
  const board = createBoard(el.cv, pick, d => toast('Dotyk na mapě zachytil prvek ' + d));
  const G = { update, board };

  const act = a => { mode = null; S.act(a); };

  function pick(t) {
    const v = S.view(), L = v.legal;
    if (!t) { // klepnutí vedle zvýrazněných míst
      if (mode || v.phase === 'setup' || (L[0] && (L[0].t === 'storm' || L[0].free))) toast('Vybrat lze jen zvýrazněné místo.');
      return;
    }
    if (t.type === 'h') {
      const c = L.filter(a => a.t === 'storm' && a.hex === t.id);
      if (!c.length) return;
      // potvrzení přesunu vždy; když je u dílku někdo s kartami, zároveň výběr, komu vzít kartu
      const none = c[0].from === null;
      const m = modal(none ? 'Hlídka: přesun' : 'Hlídka: komu vzít kartu', h('div', { class: 'col' },
        h('p', { class: 'dim' }, none ? 'Hlídka se přesune na vybraný dílek. U dílku není nikdo, komu by šlo vzít kartu.' : 'Hlídka se přesune na vybraný dílek. Jednomu hráči s budovou u dílku se vezme náhodná karta.'),
        none ? h('button', { class: 'btn', id: 'storm-ok', onclick: () => { m.close(); act(c[0]); } }, 'Přesunout sem') : c.map(a => h('button', { class: 'btn', 'data-from': a.from, onclick: () => { m.close(); act(a); } },
          `${v.players[a.from].name} (karet: ${v.players[a.from].handN})`)),
        h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Jiný dílek')), { key: 'storm' });
      return;
    }
    if (mode === 'guild') return L.some(a => a.t === 'guild' && a.at === t.id) ? guildPick(L, t.id, act) : toast('Na tomto místě teď stavět nelze.'); // rozšíření
    const a = L.find(a => a.t === 'build' && a.at === t.id && (!mode || a.kind === mode));
    if (!a) return toast('Na tomto místě teď stavět nelze.');
    if (a.kind !== 'city') return act({ t: 'build', kind: a.kind, at: a.at });
    const m = modal('Stavba města', h('div', { class: 'col' }, h('p', { class: 'trade-line' }, 'Osada se změní na město. Cena: ', resIcons(COST.city)),
      h('div', { class: 'row' }, h('button', { class: 'btn', id: 'city-ok', onclick: () => { m.close(); act({ t: 'build', kind: 'city', at: a.at }); } }, 'Postavit'), h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Zpět'))));
  }

  function update() {
    const v = S.view();
    if (!v) return;
    setColors(v.colors);
    // předání zařízení mezi hráči na jednom zařízení
    clear(el.pass);
    if (S.pending !== null && S.pending !== undefined) {
      closeModals('auto');
      el.pass.className = 'show';
      el.pass.append(h('div', { class: 'box' }, h('h2', null, 'Předání zařízení'),
        h('p', null, dot(S.pending), `Pokračuje ${v.players[S.pending].name}.`),
        h('button', { class: 'btn', id: 'pass-ok', onclick: () => S.accept() }, 'Pokračovat')));
      return;
    }
    el.pass.className = '';
    const me = v.you, L = v.legal, mine = v.players[me];
    const builds = k => L.filter(a => (a.t === 'build' && a.kind === k) || (k === 'guild' && a.t === 'guild')); // rozšíření: cech
    const free = L.length && L[0].free;
    if (mode && !builds(mode).length) mode = null;
    setColors(v.colors);
    board.setView(v);
    const pb = document.getElementById('pirates'); if (pb) pb.remove(); if (v.ext) document.getElementById('mid').append(pirateBadge(v)); // rozšíření

    // ---------- hráči ----------
    // nahoře soupeři (divák vidí všechny), dole vlastní pruh se surovinami
    const tag = (s, i) => s.kind === 'bot' ? ' ·bot' : s.away ? ' ·bot' : s.online === false ? ' ·odpojeno' : '';
    const waits = i => v.phase !== 'end' && (i === v.turn || !!(v.discard && v.discard[i]));
    const stat = (kind, n, title, p) => h('span', { class: 'stat s-' + kind, title, 'data-hn': kind === 'cards' ? p : null }, icon(kind, 18), h('b', null, String(kind === 'cards' ? Math.max(0, n + oN(p)) : n)));
    const stats = (p, i) => [stat('cards', p.handN, 'karty surovin', i), stat('special', p.cardN, 'výpravy'), stat('guard', p.guards, 'zahrané hlídky'), stat('points', p.pts, 'body'),
      v.long === i && h('span', { class: 'bonus', title: 'nejdelší cesta' }, '⟿'), v.guard === i && h('span', { class: 'bonus', title: 'nejvíc hlídek' }, '⛨')];
    clear(el.players);
    v.players.forEach((p, i) => {
      if (i === me) return;
      el.players.append(h('button', { class: 'chip' + (waits(i) ? ' turn' : ''), 'data-p': i, style: `--c:${pc(i)}`, onclick: () => playerInfo(v, i) },
        h('span', { class: 'nm' }, p.name + tag(S.seats[i] || {}, i)),
        h('span', { class: 'st' }, stats(p, i))));
    });

    // ---------- nabídka míst na mapě ----------
    let targets = null;
    if (v.phase === 'setup' && L.length) targets = L[0].kind === 'settle' ? { v: L.map(a => a.at) } : { e: L.map(a => a.at) };
    else if (L.length && L[0].t === 'storm') targets = { h: [...new Set(L.map(a => a.hex))] };
    else if (free) targets = { e: L.map(a => a.at) };
    else if (mode) targets = mode === 'road' ? { e: builds('road').map(a => a.at) } : { v: [...new Set(builds(mode).map(a => a.at))] };
    board.setTargets(targets);

    // ---------- nápověda ----------
    const nm = v.players[v.turn].name;
    let hint;
    if (v.phase === 'end') hint = `Hra skončila. Vítězí ${v.players[v.winner].name}.`;
    else if (!L.length) hint = v.phase === 'discard' ? 'Čeká se na odhození karet.' : v.trade ? 'Probíhá nabídka obchodu.' : `Na tahu: ${nm}` + (v.phase === 'setup' ? ' (rozmístění)' : v.phase === 'storm' ? ' (přesun hlídky)' : '');
    else if (v.phase === 'setup') {
      const two = v.setup.i >= v.players.length; // druhé kolo jde v opačném pořadí a dává suroviny
      hint = `Rozmístění, ${two ? '2' : '1'}. kolo: ` + (L[0].kind === 'settle' ? 'výběr místa pro osadu' + (two ? ' (dá suroviny z okolních dílků)' : '') : 'cesta k osadě');
    }
    else if (L[0].t === 'roll') hint = L.some(a => a.t === 'play') ? 'Tah začíná hodem kostkami. Hlídku lze zahrát už před hodem.' : 'Tah začíná hodem kostkami.';
    else if (L[0].t === 'storm') hint = 'Hlídka: výběr dílku, kam se přesune';
    else if (L[0].t === 'discard') hint = 'Hlídka: odhození karet';
    else if (free) hint = `Stavba cesty zdarma (zbývá ${v.freeRoads})`;
    else if (mode) hint = `Výběr místa: ${KIND_NAME[mode] || EXT_KIND[mode]}`; // rozšíření
    else if (v.trade) hint = 'Probíhá nabídka obchodu.';
    else hint = 'Probíhá vlastní tah.';
    clear(el.hint).append(h('span', { class: 'grow' }, hint), h('button', { class: 'btn small', id: 'a-prices', onclick: () => prices(v) }, 'Ceník'));
    if (v.rolled) el.hint.append(h('span', { class: 'dice', title: `Poslední hod: ${v.rolled[0] + v.rolled[1]}` }, v.rolled.map(n => h('span', { class: 'mini-die' }, Array.from({ length: 9 }, (_, i) => h('i', { class: PIPS[n].includes(i + 1) ? 'on' : '' }))))));

    // ---------- vlastní pruh ----------
    clear(el.hand);
    el.hand.className = waits(me) ? 'turn' : '';
    if (mine && mine.hand) {
      el.hand.style.setProperty('--c', pc(me));
      el.hand.append(h('div', { class: 'res-row' }, RES.map(r => { const n = Math.max(0, mine.hand[r] + o(me, r)); return h('span', { class: 'have' + (n ? '' : ' zero'), 'data-res': r }, icon(r, 30), h('b', null, String(n))); })),
        h('button', { class: 'mine', onclick: () => playerInfo(v, me) }, dot(me), stats(mine, me)));
    }

    // ---------- tlačítka ----------
    // řádek nápovědy: v podrobném rozložení na liště, jinak na moři nad ní
    const hp = theme.compact ? root.querySelector('#mid') : root.querySelector('#bar');
    if (hp && el.hint.parentNode !== hp) theme.compact ? hp.append(el.hint) : hp.prepend(el.hint);
    clear(el.actions); el.actions.classList.toggle('ext', !!v.ext && !theme.compact); // rozšíření: 5 tlačítek ve 2. řádku
    el.actions.classList.toggle('compact', theme.compact);
    const btn = (id, label, on, click, cls = '') => h('button', { class: 'btn act ' + cls, id: 'a-' + id, disabled: !on, onclick: click }, label);
    // tlačítko, které při nedostupnosti nezamrzne, ale ukáže ceník s tím, co chybí
    const soft = (id, label, on, click, cls = '') => h('button', { class: 'btn act ' + cls + (on ? '' : ' off'), id: 'a-' + id, onclick: on ? click : () => prices(S.view()) }, label);
    const cost = k => resIcons(COST[k], 14);
    if (L.some(a => a.t === 'roll')) { // před hodem jde otevřít karty (hlídku lze zahrát už teď)
      const nc = mine.cards.length + mine.fresh.length, r = btn('roll', 'Hodit kostkami', true, () => act({ t: 'roll' }), 'wide');
      r.classList.add('roll2');
      const gp = L.find(a => a.t === 'play' && a.card === 'guard');
      el.actions.append(r, gp ? btn('guard', [h('span', { class: 'kh' }, icon('guard', 20), 'Hlídka')], true, () => act(gp)) // zahrát hlídku hned, před hodem
        : btn('cards', `Karty (${nc})`, nc > 0, () => cardsDialog(v, act)));
    }
    else if (mine) { // mimo vlastní tah zůstávají tlačítka na místě, jen nedostupná (lišta není prázdná)
      const own = v.phase === 'main' && v.turn === me && !free && !v.trade, nc = mine.cards.length + mine.fresh.length;
      // tlačítka staveb: v podrobné liště přímo, v úsporné v dialogu Stavět (done = zavření dialogu)
      const buildBtns = done => [
        ...['road', 'settle', 'city'].map(k => soft(k, [h('span', { class: 'kh' }, icon(k, 20), KIND_NAME[k][0].toUpperCase() + KIND_NAME[k].slice(1)), cost(k)], own && builds(k).length > 0, () => { done(); mode = mode === k ? null : k; update(); }, own && mode === k ? 'on' : '')),
        soft('buy', [h('span', { class: 'kh' }, icon('card', 20), 'Výprava'), cost('card')], own && L.some(a => a.t === 'buy'), () => { done(); act({ t: 'buy' }); }),
        ...(v.ext ? [btn('ext', 'Stráže', true, () => { done(); guardDialog(v, builds, own, k => { mode = k; update(); }); }, own && ['tower', 'tup', 'guild'].includes(mode) ? 'on' : '')] : []), // rozšíření
      ];
      const cards = btn('cards', theme.compact ? [icon('special', 22), `Karty (${nc})`] : `Karty (${nc})`, nc > 0, () => cardsDialog(v, act));
      const trade = btn('trade', theme.compact ? [icon('bank', 22), 'Obchod'] : 'Obchod', own && L.some(a => a.t === 'bank' || a.t === 'offer'), () => tradeDialog(v, act));
      const end = btn('end', 'Konec tahu', own && L.some(a => a.t === 'end'), () => act({ t: 'end' }), 'end');
      if (theme.compact) {
        el.actions.append(btn('build', [icon('settle', 22), mode ? 'Zrušit výběr' : 'Stavět'], own, () => {
          if (mode) { mode = null; return update(); }
          const m = modal('Stavba', h('div', { class: 'bgrid' }, buildBtns(() => m.close())));
        }, mode ? 'on' : ''), trade, cards, end);
      } else { const bb = buildBtns(() => {}), ext = v.ext ? bb.pop() : null; el.actions.append(...bb, cards, trade, ...(ext ? [ext] : []), end); }
    }
    const mb = h('button', { class: 'btn act ghost' + (theme.compact ? ' menu-top' : ''), id: 'a-menu', onclick: menu }, '☰');
    (theme.compact ? el.players : el.actions).append(mb); // v úsporném rozložení je menu nahoře vedle hráčů

    // ---------- deník ----------
    clear(el.log);
    for (const line of S.log.slice(-2)) el.log.append(h('div', null, line));

    // ---------- automatické dialogy ----------
    closeModals('auto');
    const d = L.find(a => a.t === 'discard');
    if (d) discardDialog(v, d.n, act);
    else if (L.some(a => a.t === 'respond')) respondDialog(v, act);
    else if (v.trade && v.trade.from === me) offerDialog(v, act);
    if (v.phase === 'end' && !over) { over = true; gameOver(v); }
  }

  function playerInfo(v, i) {
    const p = v.players[i], s = S.seats[i] || {};
    const kind = s.kind === 'bot' ? `bot (${BOT_LEVEL[s.level]})` : s.away ? 'hraje bot (hráč je nečinný)' : s.online === false ? 'odpojeno' : 'hráč';
    modal(p.name, h('div', { class: 'col' },
      h('p', null, `Body: ${p.pts} z ${v.target}`), h('p', null, `Karty surovin: ${p.handN}, výpravy: ${p.cardN}`),
      h('p', null, `Nejdelší cesta: ${v.longLen[i]}` + (v.long === i ? ` (bonus ${RULES.longPts} body)` : '')),
      h('p', null, `Zahrané hlídky: ${p.guards}` + (v.guard === i ? ` (bonus ${RULES.guardPts} body)` : '')),
      h('p', null, `Zbývá: cesty ${p.left.road}, osady ${p.left.settle}, města ${p.left.city}`), h('p', { class: 'dim' }, kind)));
  }
  function showLog() {
    const box = h('div', { class: 'col loglist' }, S.log.slice(-80).map(l => h('div', null, l)));
    modal('Deník', box);
    box.scrollTop = 1e6;
  }
  function menu() {
    const info = S.netInfo && S.netInfo();
    const m = modal('Hra', h('div', { class: 'col' },
      info && h('div', { class: 'col' }, info.map(l => h('p', { class: 'dim' }, l))),
      S.away && S.away() && h('button', { class: 'btn', onclick: () => { m.close(); S.back(); } }, 'Převzít hru zpět od bota'),
      h('button', { class: 'btn', onclick: () => { m.close(); prices(S.view()); } }, 'Ceník'),
      h('button', { class: 'btn', onclick: () => { m.close(); rules(); } }, 'Pravidla'),
      h('button', { class: 'btn', id: 'g-sums', onclick: () => { m.close(); sumsDialog(S.view()); } }, 'Četnost hodů'),
      h('button', { class: 'btn', id: 'g-set', onclick: () => { m.close(); S.settingsDialog(); } }, 'Nastavení'),
      h('button', { class: 'btn', onclick: () => { m.close(); board.moved = false; board.fit(); } }, 'Vystředit mapu'),
      h('button', { class: 'btn ghost', id: 'leave', onclick: () => { m.close(); const c = modal('Opustit hru', h('div', { class: 'col' }, h('p', null, S.host ? 'Hra zůstane uložená a půjde v ní pokračovat. Připojení hráči budou odpojeni.' : 'Do hry se lze vrátit přes nabídku Připojit se.'),
        h('div', { class: 'row' }, h('button', { class: 'btn', id: 'leave-ok', onclick: () => { c.close(); S.leave(); } }, 'Opustit'), h('button', { class: 'btn ghost', onclick: () => c.close() }, 'Zpět')))); } }, 'Opustit hru'),
      S.version && h('p', { class: 'dim small' }, 'verze ' + S.version)));
  }
  // ceník: co lze koupit, cena, k čemu to je a co hráči chybí
  function prices(v) {
    const me = v.you, pl = me >= 0 ? v.players[me] : null, hand = pl && pl.hand, L = v.legal;
    const mine = v.phase === 'main' && v.turn === me && !v.trade;
    const row = k => {
      const c = COST[k], can = k === 'card' ? L.some(a => a.t === 'buy') : L.some(a => a.t === 'build' && a.kind === k && !a.free);
      const lackO = hand ? Object.fromEntries(RES.filter(r => (c[r] || 0) > hand[r]).map(r => [r, c[r] - hand[r]])) : {}, miss = Object.keys(lackO);
      const left = k === 'card' ? v.deckN : pl ? pl.left[k] : null;
      let st;
      if (!hand) st = '';
      else if (can) st = k === 'card' ? 'Lze koupit.' : 'Lze postavit.';
      else if (miss.length) st = h('span', { class: 'trade-line' }, 'Chybí: ', resIcons(lackO, 20));
      else if (left === 0) st = k === 'card' ? 'Balíček je prázdný.' : 'Nezbývá žádný dílek.';
      else if (!mine) st = 'Nakupovat lze jen během vlastního tahu.';
      else st = k === 'city' ? 'Není osada, kterou by šlo vylepšit.' : 'Není volné místo napojené na vlastní cestu.';
      return h('div', { class: 'price' + (can ? ' can' : ''), 'data-kind': k },
        h('div', { class: 'line' }, icon(k, 34), h('b', { class: 'grow' }, KIND_NAME[k][0].toUpperCase() + KIND_NAME[k].slice(1)),
          left !== null && h('span', { class: 'dim' }, (k === 'card' ? 'v balíčku: ' : 'zbývá: ') + left)),
        h('div', { class: 'chips' }, resIcons(c, 30, hand ? lackO : null)),
        h('p', { class: 'dim' }, KIND_TEXT[k]),
        st && h('p', { class: 'st' }, st));
    };
    modal('Ceník', h('div', { class: 'col' }, ['road', 'settle', 'city', 'card'].map(row),
      h('p', { class: 'dim' }, `Chybějící suroviny lze získat obchodem: s bankou ${RULES.bankRate}:1, v přístavu ${RULES.portRate}:1 nebo ${RULES.portResRate}:1, nebo nabídkou ostatním hráčům.`)), { cls: 'prices' });
  }
  function rules() {
    modal('Pravidla', h('div', { class: 'col rules' },
      ['road', 'settle', 'city', 'card'].map(k => h('p', { class: 'trade-line', title: KIND_NAME[k] }, icon(k, 30), ' = ', resIcons(COST[k], 26))),
      h('p', null, 'Hod kostkami určí číslo. Dílky s tímto číslem dají sousedním osadám jednu surovinu, městům dvě.'),
      h('p', null, `Osada je za 1 bod, město za 2. Nejdelší cesta (od ${RULES.longMin} úseků) a nejvíc zahraných hlídek (od ${RULES.guardMin}) dávají po ${RULES.longPts} bodech.`),
      h('p', null, `Od ${RULES.stormFrom}. kola při součtu 7 vyráží hlídka: kdo má víc než ${RULES.discardOver} karet, polovinu odhodí. Hráč na tahu hlídku přesune; dílek s hlídkou nevyrábí. V prvních kolech sedmička nic nedělá.`),
      h('p', null, `Směna s bankou je ${RULES.bankRate}:1, v přístavu ${RULES.portRate}:1 nebo ${RULES.portResRate}:1 za vyznačenou surovinu.`),
      h('p', null, 'Na začátku si každý postupně postaví osadu a k ní cestu. Pak ještě jednou v opačném pořadí; za druhou osadu hráč dostane po jedné surovině z každého sousedního dílku.'),
      h('p', null, 'Osada nesmí stát hned vedle jiné stavby a musí navazovat na vlastní cestu.'),
      Object.keys(CARDS).map(c => h('p', null, h('b', null, CARDS[c] + ': '), CARD_TEXT[c]))));
  }
  // četnost padlých součtů: sloupce s počtem, čárka ukazuje očekávaný počet
  function sumsDialog(v) {
    const c = v.sums || Array(13).fill(0), n = c.reduce((a, b) => a + b, 0), exp = k => n * (6 - Math.abs(7 - k)) / 36;
    const max = Math.max(1, ...c.slice(2), ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(exp));
    modal('Četnost hodů', h('div', { class: 'col' },
      h('p', { class: 'dim sums-leg' }, h('b', null, `Hodů: ${n}`), h('span', null, h('i', { class: 'leg-bar' }), 'padlo'), h('span', null, h('i', { class: 'leg-line' }), 'teoreticky pro dvě kostky')),
      h('div', { class: 'sums' }, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(k => h('div', { class: 'sum-col' + (k === 6 || k === 8 ? ' hot' : '') },
        h('b', null, String(c[k])),
        h('div', { class: 'sum-bar' }, h('i', { style: `height:${c[k] / max * 100}%` }), h('u', { style: `bottom:${exp(k) / max * 100}%` })),
        h('span', null, String(k)))))));
  }
  function gameOver(v) {
    const order = v.players.map((p, i) => ({ p, i })).sort((a, b) => b.p.pts - a.p.pts);
    modal('Konec hry', h('div', { class: 'col' },
      h('p', null, `Vítězí ${v.players[v.winner].name}.`),
      // rozpis bodů: osady, města, bonusy, rozšíření a zbytek jsou objevy (karty s bodem)
      h('table', { class: 'score' }, h('tr', null, h('th'), ...['Osady', 'Města', 'Cesta', 'Hlídky', ...(v.ext ? ['Obrana'] : []), 'Objevy', 'Celkem'].map(t => h('th', null, t))),
        order.map(o => {
          const b = Object.values(v.bld).filter(x => x.p === o.i), st = b.filter(x => !x.c).length, ct = b.length - st;
          const lp = v.long === o.i ? RULES.longPts : 0, gp = v.guard === o.i ? RULES.guardPts : 0, xp = v.ext ? v.ext.vp[o.i] || 0 : 0;
          const cells = [st, ct * 2, lp, gp, ...(v.ext ? [xp] : []), o.p.pts - st - ct * 2 - lp - gp - xp];
          return h('tr', { class: o.i === v.winner ? 'win' : '' }, h('td', null, dot(o.i), ' ', o.p.name), ...cells.map(c => h('td', null, c ? String(c) : '·')), h('td', null, h('b', null, String(o.p.pts))));
        })),
      h('button', { class: 'btn ghost', id: 'over-sums', onclick: () => sumsDialog(v) }, 'Četnost hodů'),
      h('button', { class: 'btn', id: 'over-menu', onclick: () => { closeModals(); S.leave(true); } }, 'Do nabídky')), { key: 'over' });
  }
  // animace událostí (po překreslení, aby cílové prvky existovaly)
  G.animate = ev => {
    const v = S.view(), a = S.anim;
    if (!v || !ev.length) return;
    // vlastní suroviny letí z/do svého políčka v ruce, ostatní z/do štítku hráče
    const target = (p, r) => p === v.you ? (r && document.querySelector(`#hand .have[data-res=${r}]`)) || document.getElementById('hand') : document.querySelector(`.chip[data-p="${p}"]`);
    let sum = 0, fromBank = false;
    snd.on = a.sound !== false; setSpeed(a.speed);
    const coin = () => sfx.coin(), gainS = r => sfx.gain(r);
    const nm = p => (v.players[p] ? v.players[p].name : '');
    const say = t => { if (a.banner !== false) banner(t); };
    const later = t => after(() => say(t), a.dice ? DICE_ROLL + 300 : 0); // až po dohození kostek
    const gains = [];
    // zvuk se ozve při doletu suroviny; když je animace vypnutá, hned
    const flow = (el, kinds, toBank, delay = 0) => {
      if (a.burn) kinds.forEach((k, i) => bankFlow(el(k), [k], toBank, delay + GAP * i, toBank ? coin : gainS)); // el(k): prvek pro danou surovinu
      else kinds.forEach((k, i) => after(() => (toBank ? coin() : gainS(k)), delay + 120 * i));
    };
    // volitelně: akce soupeřů v krátké bublině (bez hodů a zisků z hodu)
    if (a.acts) { const names = v.players.map(q => q.name); for (const e of ev) if (e.p !== undefined && e.p !== v.you && ['build', 'guild', 'bank', 'offer', 'trade', 'storm', 'steal', 'buy', 'play', 'discard'].includes(e.e)) { const t = describe(e, names); if (t) notice(t); } }
    for (const e of ev) {
      if (e.e === 'roll') { sum = e.d[0] + e.d[1]; if (a.dice) dice(e.d); sfx.dice(); }
      else if (e.e === 'seven') {
        if (e.calm) later(`Sedmička: hlídka vyráží až od ${RULES.stormFrom}. kola`);
        else { after(() => sfx.storm(), a.dice ? DICE_ROLL : 0);
        later(e.discard && e.discard[v.you] ? `Hlídka: odhození ${e.discard[v.you]} karet` : e.p === v.you ? 'Přesun hlídky' : `Hlídka: přesun – ${nm(e.p)}`); }
      }
      else if (e.e === 'turn' && v.phase !== 'setup') { if (e.p === v.you) sfx.turn(); later(`Na tahu: ${nm(e.p)}`); }
      else if (e.e === 'storm' && e.p !== v.you) say(`${nm(e.p)} přesouvá hlídku`);
      else if (e.e === 'steal') {
        sfx.steal();
        const k = [e.res || 'cards'];
        if (a.burn) between(target(e.from, e.res), target(e.p, e.res), k, 300, gainS);
        if (e.from === v.you) say(`${nm(e.p)} bere kartu` + (e.res ? ': ' + RES_NAME[e.res] : ''));
        else if (e.p === v.you && e.res) say(`Karta od hráče ${nm(e.from)}: ${RES_NAME[e.res]}`);
      }
      else if (e.e === 'trade') {
        say(`Obchod: ${nm(e.p)} a ${nm(e.with)}`);
        if (a.burn) { // každá surovina letí z políčka dárce do políčka příjemce
          const g = expand(e.give), w = expand(e.want);
          g.forEach((k, i) => between(target(e.p, k), target(e.with, k), [k], GAP * i, gainS));
          w.forEach((k, i) => between(target(e.with, k), target(e.p, k), [k], GAP * (g.length + i) + 300, gainS));
        }
      }
      else if (e.e === 'offer' && e.p !== v.you) { sfx.offer(); say(`Nabídka obchodu: ${nm(e.p)}`); }
      else if (sayExt(e, v.players.map(q => q.name))) say(sayExt(e, v.players.map(q => q.name))); // rozšíření
      else if (e.e === 'win') { sfx.win(); say(`Vítězí ${nm(e.p)}`); }
      else if (e.e === 'play') { sfx.card(); if (e.card === 'supply') fromBank = true; if (a.banner !== false) cardShow(e.card, `${CARDS[e.card]}: ${nm(e.p)}`); if (e.card === 'guard' && e.p === v.you) say('Přesun hlídky'); }
      else if (e.e === 'build') { sfx.build(e.kind); if (e.paid) flow(k => target(e.p, k), expand(COST[e.kind] || EXT_COST[e.kind]), true); } // rozšíření: ceny věží
      else if (e.e === 'guild') { sfx.build('city'); flow(k => target(e.p, k), expand(EXT_COST.guild), true); } // rozšíření
      else if (e.e === 'gain' && Object.keys(e.res).length) { if (fromBank) flow(k => target(e.p, k), expand(e.res), false); else gains.push(e); }
      else if (e.e === 'discard') flow(k => target(e.p, k), e.res ? expand(e.res) : Array(e.n).fill('cards'), true);
      else if (e.e === 'buy') { sfx.card(); flow(k => target(e.p, k), expand(COST.card), true); if (e.card && a.banner !== false) after(() => cardShow(e.card, 'Nová výprava: ' + CARDS[e.card]), 600); }
      else if (e.e === 'bank') { flow(k => target(e.p, k), Array(e.rate).fill(e.give), true); flow(k => target(e.p, k), [e.get], false, GAP * e.rate + FLY); }
    }
    const wait = sum && a.dice ? DICE_ROLL + 300 : 0;
    if (gains.length && a.deal) {
      // suroviny z hodu se v počtech neukážou hned, ale až s doletem žetonu (i během kostek)
      const add = (p, r, d) => { (off[p] || (off[p] = {}))[r] = o(p, r) + d; };
      for (const g of gains) for (const r in g.res) add(g.p, r, -g.res[r]);
      refreshCounts();
      after(() => {
        const sent = deal(gains, (p, r) => sources(S.view(), board, sum, p, r), target, gainS, true);
        for (const g of gains) for (const r in g.res) add(g.p, r, g.res[r] - ((sent[g.p] || {})[r] || 0)); // co nevyletělo, vrátit hned
        refreshCounts();
      }, wait);
    }
    else if (gains.length) after(() => expand(Object.assign({}, ...gains.map(g => g.res))).slice(0, 6).forEach((r, i) => after(() => gainS(r), 120 * i)), wait);
  };
  G.toast = toast;
  return G;
}
