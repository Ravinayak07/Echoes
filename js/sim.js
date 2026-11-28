'use strict';
// Deterministic platformer simulation at a fixed 60 ticks per second.
// Echoes replay recorded inputs (not positions), so they react to the world as it is now.
// This file has no DOM access: the browser game and the node solver in tests/ both use it.

const TILE = 32, COLS = 30, ROWS = 17;
const AW = 18, AH = 26;
const RUN = 3.2, GRAV = 0.55, JUMP = 10, SPRING = 18, MAXFALL = 11, COYOTE = 5, BUFFER = 6;
const LEFT = 1, RIGHT = 2, JUMPB = 4;
const LASER_PERIOD = 100, LASER_ON = 58;
// Sentinel: reach (measured between centres), ticks it needs to lock on, ticks it needs to recharge.
const SENT_RANGE = 4.5 * TILE, SENT_LOCK = 48, SENT_COOL = 130;
const SENT_IDLE = 0, SENT_LOCKING = 1, SENT_COOLING = 2;

// Tiles
//   #  wall          S  start        E  exit
//   a b  plates      A B  doors (solid until their plate is held)
//   1 2  kill beams (lethal until plate a / b is held)
//   ! :  timed lasers on opposite rhythms
//   ^  spikes        =  spring
//   k  key: the exit stays shut until every key has been collected within the current loop
//   G  ghost gate: echoes pass through it, the live player cannot
//   Y  live gate: the live player passes through it, echoes cannot
//   T  sentinel: locks onto the nearest actor in range, fires after a moment, then recharges
//
// "Live" always means the last actor in the list: the player now, or in a replay the run that won.
const PLATE_OF = { A: 'a', B: 'b', 1: 'a', 2: 'b' };

function rect(g, c0, r0, c1, r1, ch) {
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) g[r][c] = ch;
}

function makeWorld(def, opts) {
  const mirror = !!(opts && opts.mirror), rush = !!(opts && opts.rush);
  const g = [];
  for (let r = 0; r < ROWS; r++) {
    g.push(Array(COLS).fill('.'));
    for (let c = 0; c < COLS; c++) if (r === 0 || r === ROWS - 1 || c === 0 || c === COLS - 1) g[r][c] = '#';
  }
  // A room is either drawn as 17 rows of 30 characters ('.' is air), or built with code, or both.
  if (def.map) def.map.forEach((row, r) => {
    for (let c = 0; c < COLS; c++) if (row[c] && row[c] !== '.' && row[c] !== ' ') g[r][c] = row[c];
  });
  if (def.build) def.build(g);
  if (mirror) g.forEach(row => row.reverse());
  const w = {
    g, plates: [], doors: {}, held: { a: false, b: false }, start: null, exit: null,
    keys: [], keysLeft: 0, sentinels: [],
    face: mirror ? -1 : 1,
    loopTicks: Math.round(def.seconds * 60 * (rush ? 0.75 : 1)),
  };
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const ch = g[r][c];
    if (ch === 'S') w.start = { x: c * TILE + (TILE - AW) / 2, y: (r + 1) * TILE - AH };
    else if (ch === 'E') w.exit = { c, r };
    else if (ch === 'a' || ch === 'b') w.plates.push({ id: ch, c, r, pressed: false });
    else if (ch === 'A' || ch === 'B') {
      const id = PLATE_OF[ch];
      (w.doors[id] = w.doors[id] || { id, cells: [], open: false }).cells.push({ c, r });
    } else if (ch === 'k') w.keys.push({ c, r, x: c * TILE + TILE / 2, y: r * TILE + TILE / 2, taken: false });
    else if (ch === 'T') w.sentinels.push({ c, r, x: c * TILE + TILE / 2, y: r * TILE + TILE / 2, state: SENT_IDLE, timer: 0, target: -1 });
  }
  w.keysLeft = w.keys.length;
  return w;
}

function resetWorld(w) {
  for (const p of w.plates) p.pressed = false;
  for (const d of Object.values(w.doors)) d.open = false;
  w.held.a = w.held.b = false;
  for (const k of w.keys) k.taken = false;
  w.keysLeft = w.keys.length;
  for (const s of w.sentinels) { s.state = SENT_IDLE; s.timer = 0; s.target = -1; }
}

function newActor(w) {
  return { x: w.start.x, y: w.start.y, vx: 0, vy: 0, prevY: w.start.y,
           ground: false, alive: true, coyote: 0, buffer: 0, prevInp: 0, face: w.face, live: false, gate: false };
}

function overlap(a, x0, y0, x1, y1) {
  return a.x < x1 && a.x + AW > x0 && a.y < y1 && a.y + AH > y0;
}

function solid(w, c, r, live) {
  if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return true;
  const ch = w.g[r][c];
  if (ch === '#') return true;
  if (ch === 'A' || ch === 'B') return !w.doors[PLATE_OF[ch]].open;
  if (ch === 'G') return live;
  if (ch === 'Y') return !live;
  return false;
}

function hitsSolid(w, a) {
  const c0 = Math.floor(a.x / TILE), c1 = Math.floor((a.x + AW - 0.001) / TILE);
  const r0 = Math.floor(a.y / TILE), r1 = Math.floor((a.y + AH - 0.001) / TILE);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (solid(w, c, r, a.live)) return true;
  return false;
}

function laserOn(ch, tick) {
  const t = ch === '!' ? tick : tick + LASER_PERIOD / 2;
  return t % LASER_PERIOD < LASER_ON;
}

function updateDoors(w, actors, events) {
  w.held.a = w.held.b = false;
  for (const p of w.plates) {
    const x0 = p.c * TILE + 2, y1 = (p.r + 1) * TILE;
    const now = actors.some(a => a.alive && overlap(a, x0, y1 - 8, x0 + TILE - 4, y1));
    if (now !== p.pressed) events.push({ t: 'plate', on: now, id: p.id, c: p.c, r: p.r });
    p.pressed = now;
    if (now) w.held[p.id] = true;
  }
  for (const d of Object.values(w.doors)) {
    const occupied = actors.some(a => a.alive && d.cells.some(k =>
      overlap(a, k.c * TILE, k.r * TILE, (k.c + 1) * TILE, (k.r + 1) * TILE)));
    const now = w.held[d.id] || (d.open && occupied);   // never closes on someone inside it
    if (now !== d.open) events.push({ t: 'door', open: now, id: d.id });
    d.open = now;
  }
}

function stepActor(w, actors, i, inp, tick, events) {
  const a = actors[i];
  if (!a.alive) return;
  a.live = i === actors.length - 1;
  a.prevY = a.y;
  const dir = (inp & RIGHT ? 1 : 0) - (inp & LEFT ? 1 : 0);
  a.vx = dir * RUN;
  if (dir) a.face = dir;
  if ((inp & JUMPB) && !(a.prevInp & JUMPB)) a.buffer = BUFFER; else if (a.buffer > 0) a.buffer--;
  a.prevInp = inp;
  if (a.ground) a.coyote = COYOTE; else if (a.coyote > 0) a.coyote--;
  if (a.buffer > 0 && a.coyote > 0) {
    a.vy = -JUMP; a.buffer = 0; a.coyote = 0;
    events.push({ t: 'jump', i });
  }
  a.vy = Math.min(a.vy + GRAV, MAXFALL);

  a.x += a.vx;
  if (hitsSolid(w, a)) {
    if (a.vx > 0) a.x = Math.floor((a.x + AW) / TILE) * TILE - AW;
    else if (a.vx < 0) a.x = Math.floor(a.x / TILE) * TILE + TILE;
  }

  const wasGround = a.ground, fallSpeed = a.vy;
  let onTile = false;
  a.ground = false;
  a.y += a.vy;
  if (hitsSolid(w, a)) {
    if (a.vy > 0) { a.y = Math.floor((a.y + AH) / TILE) * TILE - AH; a.ground = true; onTile = true; }
    else a.y = Math.floor(a.y / TILE) * TILE + TILE;
    a.vy = 0;
  }
  // Earlier echoes are one-way platforms: you can land on, and ride, their heads.
  if (a.vy >= 0 && !a.ground) {
    for (let j = 0; j < i; j++) {
      const p = actors[j];
      if (!p.alive) continue;
      if (a.x < p.x + AW && a.x + AW > p.x && a.prevY + AH <= p.prevY + 0.01 && a.y + AH >= p.y) {
        const oldY = a.y;
        a.y = p.y - AH;
        if (hitsSolid(w, a)) { a.y = oldY; continue; }
        a.vy = 0; a.ground = true;
      }
    }
  }
  if (a.ground && !wasGround && fallSpeed > 3) events.push({ t: 'land', i });

  const c0 = Math.floor(a.x / TILE), c1 = Math.floor((a.x + AW - 0.001) / TILE);
  const r0 = Math.floor(a.y / TILE), r1 = Math.floor((a.y + AH - 0.001) / TILE);

  // springs
  if (onTile) {
    for (let c = c0; c <= c1; c++) {
      if (w.g[r1][c] === '=' && overlap(a, c * TILE + 4, (r1 + 1) * TILE - 8, (c + 1) * TILE - 4, (r1 + 1) * TILE)) {
        a.vy = -SPRING; a.ground = false; a.coyote = 0;
        events.push({ t: 'spring', i, c, r: r1 });
        break;
      }
    }
  }

  // keys: any actor collects them, and a key stays collected even if that actor dies a moment later
  if (w.keysLeft) {
    for (const k of w.keys) {
      if (k.taken || !overlap(a, k.x - 9, k.y - 9, k.x + 9, k.y + 9)) continue;
      k.taken = true;
      w.keysLeft--;
      events.push({ t: 'key', i, c: k.c, r: k.r, left: w.keysLeft });
    }
  }

  // hazards (and, for effects only, the moment an actor steps into a gate it may pass)
  let inGate = false;
  for (let r = r0; r <= r1 && a.alive; r++) for (let c = c0; c <= c1; c++) {
    const ch = w.g[r][c], x = c * TILE, y = r * TILE;
    if (ch === 'G' || ch === 'Y') inGate = true;
    let hit = false;
    if (ch === '^') hit = overlap(a, x + 4, y + TILE / 2 + 2, x + TILE - 4, y + TILE);
    else if (ch === '!' || ch === ':') hit = laserOn(ch, tick) && overlap(a, x + 12, y, x + 20, y + TILE);
    else if (ch === '1' || ch === '2') hit = !w.held[PLATE_OF[ch]] && overlap(a, x + 12, y, x + 20, y + TILE);
    if (hit) { a.alive = false; events.push({ t: 'die', i }); break; }
  }
  if (inGate && !a.gate && a.alive) events.push({ t: 'gate', i });
  a.gate = inGate;
}

// Sentinels decide first and fire afterwards, so the outcome never depends on the order they are stored in.
function updateSentinels(w, actors, events) {
  const R2 = SENT_RANGE * SENT_RANGE, shots = [];
  const dist2 = (s, a) => { const dx = a.x + AW / 2 - s.x, dy = a.y + AH / 2 - s.y; return dx * dx + dy * dy; };
  for (let k = 0; k < w.sentinels.length; k++) {
    const s = w.sentinels[k];
    if (s.state === SENT_COOLING) {
      if (--s.timer <= 0) { s.state = SENT_IDLE; s.target = -1; events.push({ t: 'ready', k }); }
      continue;
    }
    if (s.state === SENT_LOCKING) {
      const a = actors[s.target];
      if (a && a.alive && dist2(s, a) <= R2) {
        if (--s.timer <= 0) shots.push(k);
        continue;
      }
      s.state = SENT_IDLE; s.target = -1;        // lost it: look again straight away
    }
    let best = -1, bestD = Infinity;
    for (let i = 0; i < actors.length; i++) {
      if (!actors[i].alive) continue;
      const d = dist2(s, actors[i]);
      if (d <= R2 && d < bestD) { bestD = d; best = i; }   // nearest wins; on a tie, the earlier echo
    }
    if (best >= 0) { s.state = SENT_LOCKING; s.target = best; s.timer = SENT_LOCK; events.push({ t: 'lock', k, i: best }); }
  }
  for (const k of shots) {
    const s = w.sentinels[k], a = actors[s.target];
    events.push({ t: 'zap', k, i: s.target });
    if (a.alive) { a.alive = false; events.push({ t: 'die', i: s.target }); }
    s.state = SENT_COOLING; s.timer = SENT_COOL;
  }
}

function stepWorld(w, actors, inputs, tick, events) {
  updateDoors(w, actors, events);
  for (let i = 0; i < actors.length; i++) stepActor(w, actors, i, inputs[i], tick, events);
  if (w.sentinels.length) updateSentinels(w, actors, events);
}

function atExit(w, a) {
  if (w.keysLeft) return false;
  const x = w.exit.c * TILE, y = w.exit.r * TILE;
  return overlap(a, x + 8, y + 2, x + TILE - 8, y + TILE);
}

// ---------- replay codec: recordings travel inside share links ----------
// A recording is run-length encoded as "<input 0-7><length base36>" joined by dots.
function encodeRuns(rec) {
  let end = rec.length;
  while (end > 0 && rec[end - 1] === 0) end--;      // trailing idle is implied
  const out = [];
  for (let i = 0; i < end;) {
    let j = i;
    while (j < end && rec[j] === rec[i]) j++;
    out.push(rec[i].toString(8) + (j - i).toString(36));
    i = j;
  }
  return out.join('.');
}

function decodeRuns(str, maxTicks) {
  const rec = [];
  if (!str) return rec;
  for (const part of str.split('.')) {
    const m = /^([0-7])([0-9a-z]{1,3})$/.exec(part);
    if (!m) return null;
    const n = parseInt(m[2], 36);
    if (rec.length + n > maxTicks) return null;
    for (let k = 0; k < n; k++) rec.push(Number(m[1]));
  }
  return rec;
}

// kind: 'w' = watch a finished run, 'h' = help finish a room with these echoes already in place
function encodeShare(id, flags, kind, echoes) {
  return ['v1', id, flags || '0', kind, echoes.length, echoes.map(encodeRuns).join('_')].join('/');
}

function decodeShare(str, levels) {
  const p = String(str).split('/');
  if (p.length !== 6 || p[0] !== 'v1') return null;
  const idx = levels.findIndex(l => l.id === p[1]);
  if (idx < 0) return null;
  const n = Number(p[4]);
  if (!Number.isInteger(n) || n < 0 || n > 16) return null;
  const parts = n ? p[5].split('_') : [];
  if (parts.length !== n) return null;
  const echoes = parts.map(s => decodeRuns(s, 2000));
  if (echoes.some(e => !e)) return null;
  return { idx, mirror: p[2].includes('m'), rush: p[2].includes('r'), kind: p[3] === 'h' ? 'h' : 'w', echoes };
}
