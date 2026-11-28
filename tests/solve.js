// Proves every room is solvable in its `gold` loop count (also mirrored and under the daily
// "rush" timer), that the obvious shortcuts fail, and that the par time is reachable.
// Run: node tests/solve.js
// Extra: node tests/solve.js --encode <roomId>          share string for that room's gold run
//        node tests/solve.js --show <roomId>            draw the room as text
//        node tests/solve.js --trace <roomId> [label]   what happens in each loop of a case
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const src = ['js/sim.js', 'js/levels.js'].map(f => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
const G = new Function(src + `
  return { TILE, COLS, ROWS, AW, AH, RUN, LEFT, RIGHT, JUMPB, LASER_PERIOD, LASER_ON, LEVELS, SECTORS, makeWorld, resetWorld,
           newActor, stepWorld, atExit, encodeShare, decodeShare };`)();
const { TILE, AW, AH, RUN, LEFT, RIGHT, JUMPB, LASER_PERIOD: P, LASER_ON: ON } = G;
const X = c => c * TILE + 7;            // x of an actor standing centred in column c
const FLOOR = 16 * TILE;
const TOP = r => r * TILE;              // y of the top of row r (what you stand on when row r is floor)

// A plan is a list of steps:
//   {goto:x}  run to x          {jump:dirMask}  press jump for one tick with a direction
//   {until:t} wait for a tick   {landed:1}      wait until standing
//   {wait:n}  stand still n ticks               {hold:mask, n}  hold those buttons for n ticks
//   {off:'!'} wait until that laser group is safely off
//   {high:h}  wait until standing on something at least h px above the bottom floor
//   {rising:0} wait until no longer moving upward (the top of a jump or bounce)
// A loop that is not the last one ends (the player presses E) when its plan runs out.
function run(world, echoes, plan, final, log) {
  G.resetWorld(world);
  const actors = echoes.map(() => G.newActor(world));
  const me = G.newActor(world);
  actors.push(me);
  const rec = [];
  let s = 0, waited = 0, lastX = null, stuck = 0, count = 0;
  for (let t = 0; t < world.loopTicks; t++) {
    if (s >= plan.length && !final) return { rec, result: 'end', t };
    let inp = 0;
    while (s < plan.length) {
      const p = plan[s];
      if (p.goto !== undefined) {
        const dx = p.goto - me.x;
        if (Math.abs(dx) < RUN || (stuck > 3 && me.ground)) { s++; stuck = 0; continue; }
        inp = dx > 0 ? RIGHT : LEFT; break;
      } else if (p.jump !== undefined) { inp = JUMPB | p.jump; s++; break; }
      else if (p.landed) { if (me.ground && waited++ >= 4) { waited = 0; s++; continue; } break; }
      else if (p.until !== undefined) { if (t >= p.until) { s++; continue; } break; }
      else if (p.wait !== undefined) { if (count++ >= p.wait) { count = 0; s++; continue; } break; }
      else if (p.hold !== undefined) { if (count++ >= p.n) { count = 0; s++; continue; } inp = p.hold; break; }
      else if (p.high !== undefined) { if (me.ground && FLOOR - (me.y + AH) >= p.high) { s++; continue; } break; }
      else if (p.rising !== undefined) { if (!me.ground && me.vy >= 0) { s++; continue; } break; }
      else if (p.off) {
        const ph = (p.off === '!' ? t : t + P / 2) % P;
        if (ph >= ON + 2 && ph <= P - 20) { s++; continue; }
        break;
      } else throw new Error('bad step ' + JSON.stringify(p));
    }
    rec.push(inp);
    const ev = [];
    G.stepWorld(world, actors, echoes.map(e => e[t] || 0).concat(inp), t, ev);
    if (log) for (const e of ev) if (!['jump', 'land', 'gate'].includes(e.t)) log.push(`    t=${t} ${JSON.stringify(e)}`);
    stuck = (lastX === me.x && (inp & (LEFT | RIGHT))) ? stuck + 1 : 0;
    lastX = me.x;
    if (!me.alive) return { rec, result: 'die', t: t + 1, note: `died t=${t} x=${me.x.toFixed(0)} y=${me.y.toFixed(0)}` };
    if (G.atExit(world, me)) return { rec, result: 'win', t: t + 1 };
  }
  return { rec, result: 'fail', t: world.loopTicks, note: `ended x=${me.x.toFixed(0)} y=${me.y.toFixed(0)} step ${s}/${plan.length}, keys left ${world.keysLeft}` };
}

const COLSPX = 30 * TILE;
const flip = m => (m & ~(LEFT | RIGHT)) | (m & LEFT ? RIGHT : 0) | (m & RIGHT ? LEFT : 0);
const mirrorPlan = plan => plan.map(p =>
  p.goto !== undefined ? { goto: COLSPX - AW - p.goto }
  : p.jump !== undefined ? { jump: flip(p.jump) }
  : p.hold !== undefined ? { hold: flip(p.hold), n: p.n }
  : p);

// Plays the loops of a case in order. `total` is the run time a player would be credited with:
// every loop up to the moment it ended, plus the last loop up to the exit.
function attempt(def, loops, opts, log) {
  const world = G.makeWorld(def, opts);
  const plans = opts && opts.mirror ? loops.map(mirrorPlan) : loops;
  const echoes = [];
  let last = null, total = 0;
  for (let k = 0; k < plans.length; k++) {
    const final = k === plans.length - 1;
    if (log) log.push(`  loop ${k + 1}`);
    last = run(world, echoes, plans[k], final, log);
    if (log) log.push(`    -> ${last.result} at t=${last.t}${last.note ? ' (' + last.note + ')' : ''}`);
    total += last.t;
    // In the game a death voids the loop and reaching the exit ends the room, so neither can be an earlier loop.
    if (!final && (last.result === 'die' || last.result === 'win')) {
      return { last: { result: 'void', note: `loop ${k + 1} of ${plans.length} would ${last.result} (${last.note || 't=' + last.t})` }, echoes, total };
    }
    echoes.push(last.rec);
  }
  return { last, echoes, total };
}

// ---------- reference solutions ----------
const over = (wallX, exitC) => [{ goto: wallX - 50 }, { jump: RIGHT }, { goto: wallX }, { landed: 1 }, { jump: RIGHT }, { goto: X(exitC) }];
const rhythm = [{ goto: 208 }, { off: '!' }, { goto: 296 }, { jump: RIGHT }, { goto: 358 }, { landed: 1 }, { goto: 400 }, { off: ':' },
  { goto: 488 }, { jump: RIGHT }, { goto: 550 }, { landed: 1 }, { goto: 592 }, { off: '!' }, { goto: 660 }];
const climb1 = [{ goto: 348 }, { jump: RIGHT }, { goto: 398 }];
const relayTail = [{ goto: 508 }, { jump: RIGHT }, { goto: 558 }, { landed: 1 }, { jump: RIGHT }, { goto: 652 }, { landed: 1 },
  { off: '!' }, { goto: 742 }, { off: ':' }, { goto: X(28) }];
const gauntlet = [{ goto: 180 }, { off: '!' }, { goto: 236 }, { jump: RIGHT }, { goto: 292 }, { landed: 1 }, { off: ':' },
  { goto: 364 }, { jump: RIGHT }, { goto: 420 }, { landed: 1 }, { off: '!' }, { goto: X(16) }];
const encoreTail = [{ goto: 570 }, { landed: 1 }, { off: '!' }, { goto: 660 }, { off: ':' }, { goto: 760 }];

const CASES = {
  boost: [
    { label: 'solo', expect: 'fail', loops: [[{ goto: X(26) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 430 }], over(430, 26)] },
  ],
  doorman: [
    { label: 'two loops', expect: 'fail', loops: [[{ goto: X(5) }], [{ goto: 622 }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: X(5) }], [{ goto: 622 }], over(622, 26)] },
  ],
  rhythm: [
    { label: 'run straight', expect: 'die', loops: [[{ goto: X(27) }]] },
    { label: 'gold', expect: 'win', loops: [rhythm.concat([{ goto: 718 }]), rhythm.concat(over(718, 27))] },
  ],
  tower: [
    { label: 'one echo', expect: 'fail', loops: [[{ goto: 398 }], climb1.concat([{ landed: 1 }, { jump: RIGHT }, { goto: X(26) }])] },
    { label: 'walk off the top', expect: 'die', loops: [[{ goto: 398 }], climb1,
      [{ until: 70 }].concat(climb1, [{ landed: 1 }, { jump: RIGHT }, { goto: 440 }, { landed: 1 }, { goto: X(26) }])] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 398 }], climb1,
      [{ until: 70 }].concat(climb1, [{ landed: 1 }, { jump: RIGHT }, { goto: 452 }, { landed: 1 }, { jump: RIGHT }, { goto: X(26) }])] },
  ],
  switch: [
    { label: 'solo', expect: 'die', loops: [[{ goto: X(26) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: X(5) }],
      [{ goto: 452 }, { jump: RIGHT }, { goto: 518 }, { landed: 1 }, { goto: 560 }, { off: '!' }, { goto: X(26) }]] },
  ],
  spring: [
    { label: 'run straight', expect: 'die', loops: [[{ goto: X(26) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 530 }, { landed: 1 }, { off: '!' }, { goto: 600 }, { goto: 690 }, { off: ':' }, { goto: X(26) }]] },
  ],
  relay: [
    { label: 'three loops, no double duty', expect: 'fail', loops: [[{ goto: X(4) }], [{ goto: 558 }], relayTail] },
    { label: 'four loops', expect: 'win', loops: [[{ goto: X(4) }], [{ goto: 558 }], [{ goto: X(13) }], relayTail] },
    { label: 'gold', expect: 'win', loops: [[{ goto: X(4) }], [{ goto: 558 }, { until: 270 }, { goto: X(13) }], relayTail] },
  ],
  floors: [
    { label: 'two loops', expect: 'die', loops: [[{ goto: 80 }, { goto: X(11) }], [{ goto: 80 }, { goto: X(26) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 80 }, { goto: X(11) }], [{ until: 130 }, { goto: X(22) }],
      [{ goto: 80 }, { goto: 540 }, { until: 330 }, { goto: X(26) }]] },
  ],
  elevator: [
    { label: 'solo', expect: 'fail', loops: [[{ goto: X(11) }, { high: 150 }, { jump: RIGHT }, { goto: X(26) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: X(11) }],
      [{ until: 100 }, { goto: X(11) }, { high: 240 }, { jump: RIGHT }, { goto: X(26) }]] },
  ],
  gauntlet: [
    { label: 'solo', expect: 'die', loops: [gauntlet.concat([{ goto: X(27) }])] },
    { label: 'gold', expect: 'win', loops: [gauntlet, gauntlet.concat([{ goto: X(27) }])] },
  ],
  piggyback: [
    { label: 'one still echo', expect: 'fail', loops: [[{ goto: 430 }], over(430, 26)] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 430 }, { until: 300 }, { jump: 0 }],
      [{ until: 40 }, { goto: 380 }, { jump: RIGHT }, { goto: 430 }, { landed: 1 }, { until: 312 }, { jump: RIGHT }, { goto: X(26) }]] },
  ],
  encore: [
    { label: 'two loops', expect: 'fail', loops: [[{ goto: X(5) }], [{ goto: X(27) }]] },
    { label: 'five loops', expect: 'win', loops: [[{ goto: X(5) }], [{ goto: 462 }],
      [{ until: 150 }, { goto: 412 }, { jump: RIGHT }, { goto: 462 }], [{ goto: X(10) }],
      [{ until: 260 }, { goto: 412 }, { jump: RIGHT }, { goto: 462 }, { landed: 1 }, { jump: RIGHT }].concat(encoreTail, [{ goto: X(27) }])] },
    { label: 'gold', expect: 'win', loops: [[{ goto: X(5) }],
      [{ goto: 462 }, { until: 330 }, { jump: 0 }, { until: 380 }, { goto: X(10) }],
      [{ until: 30 }, { goto: 412 }, { jump: RIGHT }, { goto: 462 }, { landed: 1 }, { until: 340 }, { jump: RIGHT }]
        .concat(encoreTail, [{ until: 480 }, { goto: X(27) }])] },
  ],

  // ---------- sector 2: keys ----------
  pair: [
    { label: 'solo', expect: 'fail', loops: [[{ goto: 170 }, { jump: LEFT }, { goto: X(2) }, { goto: 776 }, { jump: RIGHT }, { goto: X(27) }, { goto: X(16) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 170 }, { jump: LEFT }, { goto: X(2) }],
      [{ goto: 776 }, { jump: RIGHT }, { goto: X(27) }, { goto: X(16) }]] },
  ],
  errand: [
    { label: 'no errand', expect: 'fail', loops: [[{ goto: 519 }], over(519, 26)] },
    { label: 'three loops', expect: 'win', loops: [[{ goto: X(2) }], [{ goto: 519 }], over(519, 26)] },
    { label: 'gold', expect: 'win', loops: [[{ goto: X(2) }, { goto: 519 }], [{ goto: X(13) }, { until: 228 }].concat(over(519, 26))] },
  ],
  well: [
    { label: 'jump in', expect: 'die', loops: [[{ goto: X(13) }]] },
    { label: 'walk past', expect: 'fail', loops: [[{ goto: X(11) }, { jump: RIGHT }, { goto: X(21) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: X(13) }, { wait: 6 }], [{ goto: X(11) }, { jump: RIGHT }, { goto: X(21) }]] },
  ],
  knock: [
    { label: 'hold, then walk in', expect: 'die', loops: [[{ goto: X(13) }], [{ goto: X(25) }, { goto: X(3) }]] },
    { label: 'three loops', expect: 'win', loops: [[{ goto: X(13) }], [{ goto: X(25) }], [{ goto: X(9) }, { until: 160 }, { goto: X(3) }]] },
    { label: 'gold', expect: 'win', loops: [[{ hold: RIGHT, n: 170 }], [{ goto: X(13) }, { until: 75 }, { goto: X(9) }, { until: 150 }, { goto: X(3) }]] },
  ],
  porter: [
    { label: 'one still echo', expect: 'fail', loops: [[{ goto: 131 }],
      [{ goto: 131 }, { jump: 0 }, { landed: 1 }, { jump: LEFT }, { goto: X(2) }, { goto: 760 }, { jump: RIGHT }, { goto: 810 }, { landed: 1 }, { jump: RIGHT }, { goto: X(27) }, { goto: X(16) }]] },
    { label: 'three loops', expect: 'win', loops: [[{ goto: 131 }], [{ goto: 810 }],
      [{ goto: 131 }, { jump: 0 }, { landed: 1 }, { jump: LEFT }, { goto: X(2) }].concat(over(810, 27), [{ goto: X(16) }])] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 131 }, { until: 150 }, { goto: 810 }],
      [{ goto: 131 }, { jump: 0 }, { landed: 1 }, { jump: LEFT }, { goto: X(2) }].concat(over(810, 27), [{ goto: X(16) }])] },
  ],

  // ---------- sector 3: gates ----------
  ghostdoor: [
    { label: 'solo', expect: 'fail', loops: [[{ goto: X(2) }]] },
    { label: 'gold', expect: 'win', loops: [[{ hold: RIGHT, n: 120 }], [{ goto: X(6) }, { until: 110 }, { goto: X(2) }]] },
  ],
  overunder: [
    { label: 'solo', expect: 'fail', loops: [[{ goto: X(26) }]] },
    { label: 'gold', expect: 'win', loops: [[{ hold: RIGHT, n: 262 }], [{ goto: 686 }, { until: 262 }, { goto: X(26) }]] },
  ],
  understudy: [
    { label: 'solo', expect: 'fail', loops: [[{ goto: X(26) }]] },
    { label: 'no jumps', expect: 'fail', loops: [[{ goto: 615 }], [{ goto: X(21) }, { until: 200 }, { goto: X(26) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 340 }, { jump: RIGHT }, { goto: 470 }, { jump: RIGHT }, { goto: 615 }],
      [{ goto: X(21) }, { until: 190 }, { goto: X(26) }]] },
  ],
  ghostride: [
    { label: 'solo', expect: 'fail', loops: [[{ goto: X(27) }]] },
    { label: 'gold', expect: 'win', loops: [[{ hold: RIGHT, n: 250 }],
      [{ hold: RIGHT, n: 20 }, { jump: RIGHT }, { hold: RIGHT, n: 225 }, { jump: RIGHT }, { goto: X(27) }]] },
  ],
  puppet: [
    { label: 'run straight', expect: 'fail', loops: [[{ goto: X(27) }], [{ goto: X(26) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 296 }, { off: '!' }, { goto: 350 }, { jump: RIGHT }, { goto: 556 }, { off: ':' }, { goto: 625 },
      { jump: RIGHT }, { goto: 745 }, { landed: 1 }, { off: '!' }, { goto: X(27) }], [{ goto: X(26) }]] },
  ],
  customs: [
    { label: 'no step', expect: 'fail', loops: [[{ hold: RIGHT, n: 330 }], [{ goto: X(15) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 300 }],
      [{ goto: 250 }, { jump: RIGHT }, { goto: 300 }, { landed: 1 }, { jump: RIGHT }, { hold: RIGHT, n: 220 }], [{ goto: X(15) }]] },
  ],

  // ---------- sector 4: sentinels ----------
  decoy: [
    { label: 'solo', expect: 'die', loops: [[{ goto: X(26) }]] },
    { label: 'echo stops short', expect: 'die', loops: [[{ goto: 330 }], [{ goto: X(26) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 372 }], [{ goto: X(26) }]] },
  ],
  bait: [
    { label: 'there and back on one decoy', expect: 'die', loops: [[{ goto: 395 }], [{ goto: X(27) }, { goto: X(2) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 395 }], [{ goto: X(27) }], [{ goto: X(2) }]] },
  ],
  tailgate: [
    { label: 'arrive late', expect: 'die', loops: [[{ goto: 462 }], [{ until: 30 }, { goto: 412 }, { jump: RIGHT }, { goto: 462 }, { landed: 1 }, { jump: RIGHT }, { goto: X(26) }]] },
    { label: 'three loops', expect: 'win', loops: [[{ goto: 445 }], [{ until: 20 }, { goto: 462 }], [{ until: 40 }].concat(over(462, 26))] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 462 }], [{ hold: RIGHT, n: 60 }, { jump: RIGHT }, { goto: 462 }, { landed: 1 }, { jump: RIGHT }, { goto: X(26) }]] },
  ],
  slam: [
    { label: 'solo', expect: 'die', loops: [[{ goto: X(26) }]] },
    { label: 'arrive late', expect: 'die', loops: [[{ goto: 390 }], [{ until: 25 }, { goto: X(26) }]] },
    { label: 'three loops', expect: 'win', loops: [[{ goto: 356 }], [{ goto: 390 }], [{ until: 20 }, { goto: X(26) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 390 }], [{ goto: X(26) }]] },
  ],
  quartet: [
    { label: 'solo', expect: 'fail', loops: [[{ goto: X(1) }, { goto: 100 }, { landed: 1 }, { goto: X(1) }, { goto: X(28) }]] },
    { label: 'two loops', expect: 'fail', loops: [[{ goto: X(1) }, { goto: 100 }, { landed: 1 }, { goto: X(1) }],
      [{ goto: X(28) }, { goto: 842 }, { landed: 1 }, { goto: X(28) }, { goto: X(15) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: X(1) }, { goto: 100 }, { landed: 1 }, { goto: X(1) }],
      [{ goto: X(28) }, { goto: 842 }, { landed: 1 }, { goto: X(28) }], [{ goto: X(15) }]] },
  ],
  threejobs: [
    { label: 'nobody jumps', expect: 'fail', loops: [[{ goto: 131 }, { until: 100 }, { goto: X(13) }],
      [{ goto: 131 }, { jump: 0 }, { landed: 1 }, { jump: LEFT }, { goto: X(2) }, { goto: 460 }, { jump: RIGHT }, { goto: X(27) }]] },
    { label: 'three loops', expect: 'win', loops: [[{ goto: 131 }, { until: 100 }, { goto: X(13) }], [{ goto: X(16) }, { wait: 6 }],
      [{ goto: 131 }, { jump: 0 }, { landed: 1 }, { jump: LEFT }, { goto: X(2) }, { goto: 460 }, { jump: RIGHT }, { goto: X(27) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 131 }, { until: 100 }, { goto: X(13) }, { until: 350 }, { goto: X(16) }, { wait: 6 }],
      [{ goto: 131 }, { jump: 0 }, { landed: 1 }, { jump: LEFT }, { goto: X(2) }, { goto: 460 }, { jump: RIGHT }, { goto: X(27) }]] },
  ],
  marionettes: [
    { label: 'one echo below', expect: 'fail', loops: [over(462, 28), [{ goto: X(26) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 462 }], over(462, 28), [{ goto: X(26) }]] },
  ],
  trapdoor: [
    { label: 'solo', expect: 'die', loops: [[{ goto: X(26) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 358 }], [{ goto: 356 }, { wait: 20 }, { goto: X(26) }]] },
  ],
  seance: [
    { label: 'walk over the tile', expect: 'fail', loops: [[{ hold: RIGHT, n: 90 }], [{ hold: RIGHT, n: 250 }],
      [{ hold: RIGHT, n: 90 }, { jump: RIGHT }, { hold: RIGHT, n: 150 }, { jump: RIGHT }, { goto: X(28) }]] },
    { label: 'gold', expect: 'win', loops: [[{ hold: RIGHT, n: 90 }], [{ goto: 80 }, { jump: RIGHT }, { hold: RIGHT, n: 245 }],
      [{ hold: RIGHT, n: 90 }, { jump: RIGHT }, { hold: RIGHT, n: 152 }, { jump: RIGHT }, { goto: X(28) }]] },
  ],
  pecking: [
    { label: 'no fetcher', expect: 'die', loops: [[{ goto: 172 }], [{ goto: 545 }], [{ goto: X(27) }, { goto: X(1) }]] },
    { label: 'gold', expect: 'win', loops: [[{ goto: 172 }], [{ goto: 545 }], [{ goto: X(27) }], [{ goto: X(1) }]] },
  ],
};

// ---------- run ----------
const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv.slice(i + 1) : null; };
const findRoom = id => { const d = G.LEVELS.find(l => l.id === id); if (!d) { console.error('no room called ' + id); process.exit(1); } return d; };

if (arg('--encode')) {
  const def = findRoom(arg('--encode')[0]);
  const gold = CASES[def.id].find(c => c.label === 'gold');
  console.log(G.encodeShare(def.id, '0', 'w', attempt(def, gold.loops).echoes));
  process.exit(0);
}
if (arg('--show')) {
  const def = findRoom(arg('--show')[0]), w = G.makeWorld(def);
  console.log('    ' + Array.from({ length: 30 }, (_, c) => Math.floor(c / 10) || ' ').join(''));
  console.log('    ' + Array.from({ length: 30 }, (_, c) => c % 10).join(''));
  w.g.forEach((row, r) => console.log(String(r).padStart(3) + ' ' + row.join('')));
  process.exit(0);
}
if (arg('--trace')) {
  const [id, label] = arg('--trace');
  const def = findRoom(id);
  for (const c of CASES[def.id] || []) {
    if (label && c.label !== label) continue;
    const log = [];
    const { last, total } = attempt(def, c.loops, null, log);
    console.log(`${def.name} / ${c.label}: ${last.result}${last.note ? ' (' + last.note + ')' : ''}, total ${(total / 60).toFixed(1)}s`);
    console.log(log.join('\n'));
  }
  process.exit(0);
}

let bad = 0;
const check = (ok, text) => { if (!ok) bad++; console.log(`${ok ? '  ok  ' : '  FAIL'} ${text}`); };

function replayWins(def, echoes) {
  const w = G.makeWorld(def), acts = echoes.map(() => G.newActor(w));
  for (let t = 0; t < w.loopTicks; t++) {
    G.stepWorld(w, acts, echoes.map(e => e[t] || 0), t, []);
    const lastActor = acts[acts.length - 1];
    if (lastActor.alive && G.atExit(w, lastActor)) return true;
  }
  return false;
}

const ids = new Set();
for (const def of G.LEVELS) {
  console.log(def.name);
  check(!ids.has(def.id), `id "${def.id}" is unique`);
  ids.add(def.id);
  check(Number.isInteger(def.sector) && !!G.SECTORS[def.sector], 'belongs to a sector');
  const world = G.makeWorld(def);
  check(world.start && world.exit, 'has a start and an exit');
  const cases = CASES[def.id];
  if (!cases) { check(false, 'no reference solution'); continue; }
  for (const c of cases) {
    const { last, echoes, total } = attempt(def, c.loops);
    check(last.result === c.expect, `${c.label}: expected ${c.expect}, got ${last.result}${last.note ? ` (${last.note})` : ''}`
      + (last.result === 'win' ? ` in ${c.loops.length} loops, ${(total / 60).toFixed(1)}s in all` : ''));
    if (c.label !== 'gold') continue;
    check(c.loops.length === def.gold, `gold run uses ${c.loops.length} loops, room says gold is ${def.gold}`);
    check(total <= def.par * 60, `par ${def.par}s is reachable (reference run takes ${(total / 60).toFixed(1)}s)`);
    check(total >= def.par * 60 * 0.7, `par ${def.par}s is not far above the reference run (${(total / 60).toFixed(1)}s)`);
    for (const opts of [{ mirror: true }, { rush: true }, { mirror: true, rush: true }]) {
      if (opts.rush && def.noRush) continue;
      const v = attempt(def, c.loops, opts).last;
      check(v.result === 'win', `gold run ${opts.mirror ? 'mirrored ' : ''}${opts.rush ? 'rush ' : ''}→ ${v.result}${v.note ? ` (${v.note})` : ''}`);
    }
    // the share link round trip must reproduce the win exactly
    const dec = G.decodeShare(G.encodeShare(def.id, '0', 'w', echoes), G.LEVELS);
    check(!!dec && replayWins(def, dec.echoes), 'share link replay reproduces the win');
  }
}

// the title screen demos embedded in game.js must still be winning replays
const block = /const ATTRACT = \[([^\]]*)\]/.exec(fs.readFileSync(path.join(root, 'js/game.js'), 'utf8'));
const demos = block ? [...block[1].matchAll(/'([^']+)'/g)].map(m => m[1]) : [];
console.log('TITLE DEMOS');
check(demos.length > 0, 'game.js lists at least one demo');
for (const str of demos) {
  const dec = G.decodeShare(str, G.LEVELS);
  check(!!dec && replayWins(G.LEVELS[dec.idx], dec.echoes), `demo of ${str.split('/')[1]} wins`);
}

console.log(bad ? `\n${bad} check(s) failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
