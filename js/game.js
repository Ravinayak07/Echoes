'use strict';
// Browser side of Echoes: sessions, input, effects, menus, HUD and the main loop.
// Rules live in sim.js, rooms in levels.js, drawing in render3d.js (render2d.js is the fallback).
(function () {

// Recorded three-star runs played behind the menus, one after another: one room from each sector.
// Regenerate a line with `node tests/solve.js --encode <roomId>` if the physics or that room change.
const ATTRACT = [
  'v1/encore/0/w/3/2u_23e.05s.41.01d.115_0u.22y.61.2f.058.61.210.02b.2s.0m.21q',
  'v1/quartet/0/w/3/13p.2i.0z.1i_23z.1i.0z.2i_2a',
  'v1/puppet/0/w/2/22f.61.21r.01n.2m.61.210.04.213_26n',
  'v1/decoy/0/w/2/22m_26j',
];
let attractAt = 0;

const $ = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const isTouch = matchMedia('(pointer: coarse)').matches;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;   // no shake, flashes or screen tearing
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : (word.endsWith('o') ? 'es' : 's')}`;

// ====================== saved progress and settings ======================
const SAVE_KEY = 'echoes-save-v1';
const GFX_LEVELS = ['auto', 'high', 'medium', 'low'];
const save = { best: {}, times: {}, daily: {}, streak: 0, lastDaily: null, sfx: true, music: true, gfx: 'auto' };

function readStored() {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    return raw && typeof raw === 'object' ? raw : null;
  } catch (err) { return null; }                 // private mode or a corrupted save
}

// Folds stored progress into memory, keeping the better result for every room and day. The game can be
// open in two tabs at once (a share link opens a new one), and neither may wipe what the other earned.
function mergeProgress(raw) {
  if (!raw) return;
  const fewer = (into, from) => {
    if (!from || typeof from !== 'object') return;
    for (const [key, n] of Object.entries(from)) if (Number.isInteger(n) && n > 0 && (!into[key] || n < into[key])) into[key] = n;
  };
  fewer(save.best, raw.best);
  fewer(save.times, raw.times);
  fewer(save.daily, raw.daily);
  const streak = Number.isInteger(raw.streak) && raw.streak > 0 ? raw.streak : 0;
  if (typeof raw.lastDaily === 'string' && (!save.lastDaily || raw.lastDaily > save.lastDaily)) {
    save.lastDaily = raw.lastDaily;              // dates are YYYY-MM-DD, so text order is date order
    save.streak = streak;
  } else if (raw.lastDaily === save.lastDaily) save.streak = Math.max(save.streak, streak);
}

{
  const raw = readStored();
  mergeProgress(raw);
  if (raw) {
    if (typeof raw.sfx === 'boolean') save.sfx = raw.sfx;
    if (raw.muted === true) save.sfx = false;    // setting from an earlier version
    if (typeof raw.music === 'boolean') save.music = raw.music;
    if (GFX_LEVELS.includes(raw.gfx)) save.gfx = raw.gfx;
  }
}
function persist() {
  mergeProgress(readStored());
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (err) { /* storage unavailable */ }
}
addEventListener('storage', e => { if (e.key === SAVE_KEY) mergeProgress(readStored()); });
Sound.state.sfx = save.sfx;
Sound.state.music = save.music;

// ====================== progress ======================
const starsOf = l => (save.best[l.id] ? starsFor(l, save.best[l.id]) : 0);
const totalStars = () => LEVELS.reduce((sum, l) => sum + starsOf(l), 0);
const hasMedal = l => !!save.times[l.id] && save.times[l.id] <= l.par * 60;      // whole run inside the par time
const totalMedals = () => LEVELS.filter(hasMedal).length;
const roomsOf = s => LEVELS.map((l, i) => i).filter(i => LEVELS[i].sector === s);
const sectorOpen = s => totalStars() >= SECTORS[s].need;
// Inside an open sector a room opens once the one before it is cleared. One room may be skipped,
// so a single stubborn room never ends the game.
function unlocked(i) {
  const s = LEVELS[i].sector;
  if (!sectorOpen(s)) return false;
  const list = roomsOf(s), k = list.indexOf(i);
  const cleared = n => n >= 0 && !!save.best[LEVELS[list[n]].id];
  return k === 0 || cleared(k - 1) || cleared(k - 2);
}
const nextRoom = () => LEVELS.findIndex((l, i) => !save.best[l.id] && unlocked(i));
const secs = ticks => (ticks / 60).toFixed(1) + 's';

// ====================== shared state (read by the renderers) ======================
const G = {
  view: 'title',                 // 'title' | 'rooms' | 'play'
  session: null,                 // { kind: 'campaign'|'daily'|'shared'|'attract', idx, def, opts, key }
  world: null,
  echoes: [], actors: [], vis: [],
  tick: 0, mode: 'ready',        // 'ready' | 'run' | 'dead' | 'won' | 'watch'
  paused: false, alpha: 1,
  fx: { shake: 0, rewind: 0, rewindTotal: 16, flash: 0, flashColor: [1, 1, 1], intro: 0, win: 0 },
  particles: [], rings: [], zaps: [], springVis: {}, doorVis: {}, rewindFrom: null, pointer: { x: 0, y: 0 }, calm,
  loopLens: [], timed: true,     // how long each placed echo's loop ran, and whether this run can earn a time
  isReplay: () => G.mode === 'won' || G.mode === 'watch',
  // In a replay the last actor is the run that reached the exit, so it is drawn as the player.
  liveIndex: () => G.actors.length - 1,
  echoHue: i => (268 + i * 38) % 360,
  echoCss: i => `hsl(${G.echoHue(i)}, 95%, 72%)`,
  displayPos,
};
let rec = [], deadTimer = 0, replayLen = 0, winTicks = 0, runTicks = 0, newMedal = false, newSector = -1, autoplay = null;

// Where to draw actor i this frame: smoothed between simulation ticks, or zipping back to the
// start while time rewinds. Returns a shared object, so read it before calling again.
const dp = { x: 0, y: 0 };
function displayPos(i) {
  const a = G.actors[i];
  dp.x = a._px + (a.x - a._px) * G.alpha;
  dp.y = a._py + (a.y - a._py) * G.alpha;
  const from = G.fx.rewind > 0 && G.rewindFrom ? G.rewindFrom[i] : null;
  if (from) {
    const k = 1 - G.fx.rewind / G.fx.rewindTotal, e = k * k * (3 - 2 * k);
    dp.x = from.x + (a.x - from.x) * e;
    dp.y = from.y + (a.y - from.y) * e;
  }
  return dp;
}

// ====================== renderer ======================
let R = null;
function pickRenderer() {
  const host = $('view');
  if (!query.has('2d') && typeof Render3D !== 'undefined' && Render3D) {
    try { Render3D.init(host, G); return Render3D; }
    catch (err) { console.warn('3D graphics are not available here, using the flat renderer.', err); host.textContent = ''; }
  }
  Render2D.init(host, G);
  return Render2D;
}

const perf = { level: 'high', sum: 0, n: 0, warmup: 2 };
function applyGfx() {
  const forced = query.get('gfx');
  perf.level = GFX_LEVELS.includes(forced) && forced !== 'auto' ? forced : save.gfx === 'auto' ? (isTouch ? 'medium' : 'high') : save.gfx;
  perf.sum = perf.n = 0; perf.warmup = 2;
  R.setQuality(perf.level);
}
// On 'auto', step the quality down if the game cannot hold a smooth frame rate.
function perfSample(dt) {
  if (save.gfx !== 'auto' || query.has('gfx') || R.kind !== '3d' || dt > 200) return;
  perf.sum += dt;
  if (++perf.n < 120) return;
  const avg = perf.sum / perf.n;
  perf.sum = perf.n = 0;
  if (perf.warmup > 0) { perf.warmup--; return; }
  if (avg > 25 && perf.level !== 'low') {
    perf.level = perf.level === 'high' ? 'medium' : 'low';
    perf.warmup = 1;
    R.setQuality(perf.level);
  }
}

// ====================== daily room ======================
function dateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function dailySpec() {
  const now = new Date();
  const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
  const h = Math.imul(day, 2654435761) >>> 0;
  const idx = DAILY_POOL[h % DAILY_POOL.length];
  return { key: dateKey(now), idx, mirror: !!((h >>> 8) & 1), rush: !LEVELS[idx].noRush && ((h >>> 9) % 3) === 0 };
}
// The daily room is the same for everyone, so it only draws on rules every visitor can read at a glance:
// the first two sectors, minus the rooms that exist to teach.
const DAILY_POOL = LEVELS.map((l, i) => i).filter(i => LEVELS[i].sector <= 1 && !['boost', 'doorman', 'pair'].includes(LEVELS[i].id));
function dayBefore(key) {
  const [y, m, d] = key.split('-').map(Number);
  return dateKey(new Date(y, m - 1, d - 1));
}
function currentStreak() {
  const y = new Date(); y.setDate(y.getDate() - 1);
  return save.lastDaily === dateKey(new Date()) || save.lastDaily === dateKey(y) ? save.streak : 0;
}

// ====================== sessions and loops ======================
function startSession(kind, idx, opts, shared) {
  const o = opts || {};
  G.session = { kind, idx, def: LEVELS[idx], opts: { mirror: !!o.mirror, rush: !!o.rush }, key: o.key || null };
  G.world = makeWorld(G.session.def, G.session.opts);
  G.echoes = shared ? shared.echoes.map(e => e.slice()) : [];
  G.loopLens = [];
  G.timed = !G.echoes.length;                 // a run that starts with a friend's echoes has no honest time
  G.zaps.length = 0;
  G.mode = shared && shared.kind === 'w' ? 'watch' : 'ready';
  if (G.mode === 'watch') replayLen = (findWinTick() || G.world.loopTicks) + 100;
  G.paused = false;
  G.particles.length = 0;
  G.rings.length = 0;
  G.rewindFrom = null;
  G.fx.rewind = G.fx.flash = G.fx.shake = G.fx.win = 0;
  autoplay = null;
  startLoop();
  R.buildRoom();
}

// Runs the stored echoes without drawing to learn when the last one reaches the exit.
function findWinTick() {
  const w = makeWorld(G.session.def, G.session.opts);
  const acts = G.echoes.map(() => newActor(w));
  if (!acts.length) return null;
  for (let t = 0; t < w.loopTicks; t++) {
    stepWorld(w, acts, G.echoes.map(e => e[t] || 0), t, []);
    const lastActor = acts[acts.length - 1];
    if (lastActor.alive && atExit(w, lastActor)) return t + 1;
  }
  return null;
}

function startLoop() {
  const w = G.world;
  resetWorld(w);
  G.actors = G.echoes.map(() => newActor(w));
  if (!G.isReplay()) G.actors.push(newActor(w));
  for (const a of G.actors) { a._px = a.x; a._py = a.y; }
  G.vis = G.actors.map(() => ({ sx: 1, sy: 1, trail: [] }));
  rec = [];
  tapped.clear();
  G.tick = 0;
  G.springVis = {};
  updateDoors(w, G.actors, []);
}

// Call before startLoop: remembers where everyone is so they can be drawn zipping back to the start.
function rewind(ticks) {
  G.rewindFrom = G.actors.map(a => (a.alive ? { x: a.x, y: a.y } : null));
  G.fx.rewind = G.fx.rewindTotal = ticks;
}

function popIn() {
  const v = G.vis[G.vis.length - 1];
  if (v && !G.isReplay()) { v.sx = 0.3; v.sy = 0.3; }
}

// Placed echoes are capped so a finished run never holds more recordings than a share link may carry.
const MAX_ECHOES = 15;

function endLoop() {
  autoplay = null;
  if (G.echoes.length >= MAX_ECHOES) {
    toast(`That is the limit of ${MAX_ECHOES} echoes. Undo one, or restart the room.`);
    rewind(10);
    G.mode = 'ready';
    startLoop();
    popIn();
    return;
  }
  G.echoes.push(rec);
  G.loopLens.push(G.tick);
  rewind(16);
  G.mode = 'ready';
  startLoop();
  popIn();
  Sound.sfx.rewind();
}

function undo() {
  if (G.isReplay()) return;
  rewind(10);
  if (G.mode === 'ready' && G.echoes.length) { G.echoes.pop(); G.loopLens.pop(); }
  G.mode = 'ready';
  autoplay = null;
  startLoop();
  Sound.sfx.back();
}

function resetRoom() {
  G.echoes = [];
  G.loopLens = [];
  G.timed = true;
  G.mode = 'ready';
  G.paused = false;
  G.rewindFrom = null;
  autoplay = null;
  startLoop();
  showPanel(null);
  refreshChrome();
}

function onWin() {
  G.echoes.push(rec);
  autoplay = null;
  winTicks = G.tick;
  runTicks = G.loopLens.reduce((sum, t) => sum + t, 0) + G.tick;
  const n = G.echoes.length, def = G.session.def;
  const openBefore = SECTORS.map((_, s) => sectorOpen(s));
  const prev = save.best[def.id];
  if (!prev || n < prev) save.best[def.id] = n;
  newMedal = false;
  if (G.timed) {
    const had = hasMedal(def), prevTime = save.times[def.id];
    if (!prevTime || runTicks < prevTime) save.times[def.id] = runTicks;
    newMedal = !had && hasMedal(def);
  }
  if (G.session.kind === 'daily') {
    const today = G.session.key, before = save.daily[today];
    if (!before) {
      // counted from the day this daily belongs to, so finishing just after midnight keeps the streak
      save.streak = save.lastDaily === dayBefore(today) ? save.streak + 1 : 1;
      save.lastDaily = today;
    }
    if (!before || n < before) save.daily[today] = n;
  }
  persist();
  newSector = SECTORS.findIndex((_, s) => !openBefore[s] && sectorOpen(s));
  const wx = G.world.exit.c * TILE + TILE / 2, wy = G.world.exit.r * TILE + TILE / 2;
  burst(wx, wy, '#5dffb0', 70, 6.5);
  burst(wx, wy, '#ffffff', 24, 3.5);
  ring(wx, wy, '#5dffb0', 8, 130, 40);
  ring(wx, wy, '#ffffff', 4, 70, 24);
  flash(0.36, 1.2, 0.66, 0.28);
  G.fx.win = 1;
  Sound.sfx.win();
  replayLen = G.tick + 100;
  G.mode = 'won';
  G.rewindFrom = null;
  startLoop();
  showWin(n);
}

function tickOnce() {
  fxTick();
  if (G.paused) return;
  const silent = G.view !== 'play';
  if (G.mode === 'run') {
    for (const a of G.actors) { a._px = a.x; a._py = a.y; }
    const inp = autoplay ? (autoplay[G.tick] || 0) : heldMask();
    rec.push(inp);
    const inputs = G.echoes.map(e => e[G.tick] || 0);
    inputs.push(inp);
    const ev = [];
    stepWorld(G.world, G.actors, inputs, G.tick, ev);
    G.tick++;
    handleEvents(ev, silent);
    const me = G.actors[G.actors.length - 1];
    if (!me.alive) { G.mode = 'dead'; deadTimer = 42; autoplay = null; }
    else if (atExit(G.world, me)) onWin();
    else if (G.tick >= G.world.loopTicks || (autoplay && autoplay.thenEnd && G.tick >= autoplay.length)) endLoop();
  } else if (G.mode === 'dead') {
    if (--deadTimer <= 0) { rewind(12); G.mode = 'ready'; startLoop(); popIn(); }
  } else if (G.isReplay()) {
    for (const a of G.actors) { a._px = a.x; a._py = a.y; }
    const ev = [];
    stepWorld(G.world, G.actors, G.echoes.map(e => e[G.tick] || 0), G.tick, ev);
    G.tick++;
    handleEvents(ev, silent || G.mode === 'won');
    if (G.tick >= replayLen) {
      if (G.session.kind === 'attract') { attractAt++; startAttract(); G.fx.rewind = G.fx.rewindTotal = 14; }   // on to the next demo
      else { rewind(14); startLoop(); }
    }
  }
}

// ====================== effects ======================
function flash(amount, r, g, b) {
  G.fx.flash = calm ? 0 : amount;
  G.fx.flashColor = [r, g, b];
}

function burst(x, y, color, n, speed) {
  for (let k = 0; k < n; k++) {
    const ang = Math.random() * Math.PI * 2, sp = speed * (0.3 + Math.random());
    G.particles.push({
      x, y, z: (Math.random() - 0.5) * 0.4, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 1, vz: (Math.random() - 0.5) * 0.09,
      life: 0, max: 22 + Math.random() * 26, color, size: 1.5 + Math.random() * 2.5, grav: 0.12,
    });
  }
}
function dust(x, y, n, color) {
  for (let k = 0; k < n; k++) {
    G.particles.push({
      x: x + (Math.random() - 0.5) * 14, y, z: (Math.random() - 0.5) * 0.5, vx: (Math.random() - 0.5) * 2.4, vy: -Math.random() * 1.2, vz: (Math.random() - 0.5) * 0.03,
      life: 0, max: 14 + Math.random() * 10, color: color || '#9fb4ff', size: 1.5 + Math.random() * 1.5, grav: 0.12,
    });
  }
}

// An expanding ring of light. `flat` rings lie on the floor; the others face the camera.
function ring(x, y, color, r0, r1, life, flat) {
  G.rings.push({ x, y, color, r0, r1, life: 0, max: life, flat: !!flat });
}

const PLATE_CSS = { a: '#ffb020', b: '#ff5fd2' };
const KEY_CSS = '#ffe27a', SENT_CSS = '#ff4d5e';
function handleEvents(ev, silent) {
  const live = G.liveIndex(), sfx = Sound.sfx;
  for (const e of ev) {
    const a = e.i !== undefined ? G.actors[e.i] : null;
    const quiet = e.i !== live;
    if (e.t === 'jump') {
      G.vis[e.i].sx = 0.72; G.vis[e.i].sy = 1.32;
      dust(a.x + AW / 2, a.y + AH, 5);
      if (!silent) sfx.jump(quiet);
    } else if (e.t === 'land') {
      G.vis[e.i].sx = 1.35; G.vis[e.i].sy = 0.68;
      dust(a.x + AW / 2, a.y + AH, 6);
      if (!quiet) ring(a.x + AW / 2, a.y + AH, '#9fb4ff', 5, 24, 12, true);
      if (!silent) sfx.land(quiet);
    } else if (e.t === 'spring') {
      G.vis[e.i].sx = 0.6; G.vis[e.i].sy = 1.5;
      G.springVis[e.c + ',' + e.r] = 1;
      dust(e.c * TILE + TILE / 2, (e.r + 1) * TILE - 6, 10, '#d4ff4a');
      ring(e.c * TILE + TILE / 2, (e.r + 1) * TILE, '#d4ff4a', 8, 46, 18, true);
      if (!silent) sfx.spring(quiet);
    } else if (e.t === 'die') {
      const col = quiet ? G.echoCss(e.i) : '#7df9ff', cx = a.x + AW / 2, cy = a.y + AH / 2;
      burst(cx, cy, col, 60, 6.5);
      burst(cx, cy, '#ff4d6d', 24, 4);
      ring(cx, cy, col, 6, 78, 26);
      ring(cx, cy, '#ff4d6d', 4, 44, 18);
      G.fx.shake = calm ? 0 : quiet ? 6 : 18;
      if (!quiet) flash(0.26, 1.3, 0.2, 0.3);
      if (!silent) sfx.die();
    } else if (e.t === 'plate') {
      if (e.on) {
        dust(e.c * TILE + TILE / 2, (e.r + 1) * TILE - 4, 8, PLATE_CSS[e.id]);
        ring(e.c * TILE + TILE / 2, (e.r + 1) * TILE, PLATE_CSS[e.id], 8, 34, 16, true);
      }
      if (!silent) sfx.plate(e.on);
    } else if (e.t === 'door') {
      if (!silent) sfx.door(e.open);
    } else if (e.t === 'key') {
      const x = e.c * TILE + TILE / 2, y = e.r * TILE + TILE / 2;
      burst(x, y, KEY_CSS, 26, 4.2);
      ring(x, y, KEY_CSS, 5, 46, 20);
      if (!silent) sfx.key(G.world.keys.length - e.left);
      if (e.left === 0) {                      // the exit opens
        const ex = G.world.exit.c * TILE + TILE / 2, ey = G.world.exit.r * TILE + TILE / 2;
        burst(ex, ey, '#5dffb0', 34, 4.5);
        ring(ex, ey, '#5dffb0', 8, 90, 30);
        ring(ex, ey, KEY_CSS, 4, 56, 22);
        if (!silent) sfx.unlock();
      }
    } else if (e.t === 'lock') {
      if (!silent) sfx.lock(quiet);
    } else if (e.t === 'zap') {
      const s = G.world.sentinels[e.k];
      G.zaps.push({ x0: s.x, y0: s.y, x1: a.x + AW / 2, y1: a.y + AH / 2, life: 0, max: 16 });
      ring(s.x, s.y, SENT_CSS, 6, 60, 16);
      if (!silent) sfx.zap();
    } else if (e.t === 'ready') {
      if (!silent) sfx.ready();
    } else if (e.t === 'gate') {
      burst(a.x + AW / 2, a.y + AH / 2, quiet ? '#c68bff' : '#7df9ff', 10, 2.2);
      if (!silent) sfx.phase(quiet);
    }
  }
  G.actors.forEach((a, i) => {
    if (!a.alive) return;
    const tr = G.vis[i].trail;
    tr.push({ x: a.x, y: a.y });
    if (tr.length > 14) tr.shift();
  });
}

let fxClock = 0;
function fxTick() {
  fxClock++;
  const fx = G.fx;
  for (const v of G.vis) { v.sx += (1 - v.sx) * 0.2; v.sy += (1 - v.sy) * 0.2; }
  const list = G.particles;
  for (let k = list.length - 1; k >= 0; k--) {
    const p = list[k];
    p.x += p.vx; p.y += p.vy; p.z += p.vz; p.vy += p.grav; p.vx *= 0.97; p.life++;
    if (p.life >= p.max) list.splice(k, 1);
  }
  for (let k = G.rings.length - 1; k >= 0; k--) if (++G.rings[k].life >= G.rings[k].max) G.rings.splice(k, 1);
  for (let k = G.zaps.length - 1; k >= 0; k--) if (++G.zaps[k].life >= G.zaps[k].max) G.zaps.splice(k, 1);
  const w = G.world;
  if (w) {
    for (const d of Object.values(w.doors)) G.doorVis[d.id] = (G.doorVis[d.id] || 0) + ((d.open ? 1 : 0) - (G.doorVis[d.id] || 0)) * 0.25;
    for (const key in G.springVis) G.springVis[key] *= 0.86;
    if (fxClock % (w.keysLeft ? 9 : 3) === 0) {            // sparks spiralling into the exit; few while it is locked
      const ang = Math.random() * Math.PI * 2, rad = 20 + Math.random() * 12;
      const cx = w.exit.c * TILE + TILE / 2, cy = w.exit.r * TILE + TILE / 2;
      list.push({
        x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad, z: (Math.random() - 0.5) * 0.6,
        vx: -Math.cos(ang) * 0.8 - Math.sin(ang) * 0.5, vy: -Math.sin(ang) * 0.8 + Math.cos(ang) * 0.5, vz: 0,
        life: 0, max: 26, color: w.keysLeft ? '#8f8a6a' : '#5dffb0', size: 1.6, grav: 0,
      });
    }
  }
  fx.shake *= 0.86;
  fx.flash *= 0.88;
  fx.intro *= 0.95;
  fx.win *= 0.965;
  if (fx.rewind > 0) fx.rewind--;
}

// ====================== menus ======================
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.8 6.1 6.7.8-4.9 4.6 1.3 6.6L12 17.4l-5.9 3.3 1.3-6.6-4.9-4.6 6.7-.8z"/></svg>';
const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const BOLT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 2 4.5 13.6h5.6L8.9 22l9.6-12.4h-5.9z"/></svg>';
const boltHtml = on => `<i class="bolt${on ? ' on' : ''}">${BOLT}</i>`;
const starsHtml = n => [0, 1, 2].map(k => `<i class="star${k < n ? ' on' : ''}" style="--k:${k}">${STAR}</i>`).join('');

const PANELS = ['title', 'rooms', 'pause', 'win'];
function showPanel(name) {
  for (const p of PANELS) $(p).hidden = p !== name;
}

function refreshChrome() {
  const playing = G.view === 'play';
  $('hud').hidden = !playing;
  $('btn-pause').hidden = !playing || !$('win').hidden;
  $('watchbar').hidden = !(playing && G.mode === 'watch');
  $('touch').hidden = !(playing && isTouch && !G.isReplay() && !G.paused);
  if (!playing) $('intro').hidden = true;
}

function refreshOpts() {
  const values = { sfx: ['Sound', save.sfx ? 'on' : 'off'], music: ['Music', save.music ? 'on' : 'off'], gfx: ['Graphics', save.gfx] };
  for (const b of document.querySelectorAll('.opt')) {
    const [name, value] = values[b.dataset.opt];
    b.hidden = b.dataset.opt === 'gfx' && R.kind !== '3d';
    b.textContent = name + ' ';
    const v = document.createElement('b');
    v.textContent = value;
    b.append(v);
  }
}

function startAttract() {
  const demo = decodeShare(ATTRACT[attractAt % ATTRACT.length], LEVELS);
  if (demo) startSession('attract', demo.idx, demo, demo);
  else startSession('attract', 0);
}

function goTitle() {
  G.view = 'title';
  startAttract();
  const next = nextRoom();
  const solved = LEVELS.filter(l => save.best[l.id]).length;
  $('t-play-label').textContent = solved === 0 ? 'Play' : next >= 0 ? `Continue · room ${next + 1}`
    : solved === LEVELS.length ? 'Play again' : 'Earn more stars';
  const d = dailySpec(), done = save.daily[d.key], streak = currentStreak();
  $('t-daily-sub').textContent = done
    ? `Cleared today in ${plural(done, 'loop')} · streak ${streak}`
    : `${LEVELS[d.idx].name}${d.mirror ? ', mirrored' : ''}${d.rush ? ', short timer' : ''}${streak ? ` · streak ${streak}` : ''}`;
  $('t-rooms-sub').textContent = `${totalStars()} of ${LEVELS.length * 3} stars · ${totalMedals()} of ${LEVELS.length} time medals`;
  showPanel('title');
  refreshChrome();
}

// ---------- room select: one tab per sector ----------
const SECTOR_CSS = ['#7ab4ff', '#6ff0d8', '#c9a8ff', '#ffb46a'];
let sectorView = 0;

function goRooms(sector) {
  G.view = 'rooms';
  if (Number.isInteger(sector)) sectorView = sector;
  if (!G.session || G.session.kind !== 'attract') startAttract();
  drawRooms();
  showPanel('rooms');
  refreshChrome();
}

function drawRooms() {
  const stars = totalStars();
  $('rooms').style.setProperty('--sec', SECTOR_CSS[sectorView]);
  $('rooms-stars').innerHTML = `<i class="star on">${STAR}</i>`;
  $('rooms-stars').append(`${stars} / ${LEVELS.length * 3}`);
  const tabs = $('rooms-tabs');
  tabs.textContent = '';
  SECTORS.forEach((sec, s) => {
    const list = roomsOf(s), open = sectorOpen(s);
    const b = document.createElement('button');
    b.className = 'tab' + (s === sectorView ? ' on' : '') + (open ? '' : ' locked');
    b.style.setProperty('--sec', SECTOR_CSS[s]);
    b.setAttribute('aria-label', `Sector ${s + 1}, ${sec.name}${open ? '' : `, opens at ${sec.need} stars`}`);
    const num = document.createElement('span'); num.className = 'tn'; num.textContent = '0' + (s + 1);
    const name = document.createElement('span'); name.className = 'tname'; name.textContent = sec.name;
    const info = document.createElement('small');
    info.innerHTML = open ? `<i class="star on">${STAR}</i>` : LOCK;
    info.append(open ? `${list.reduce((sum, i) => sum + starsOf(LEVELS[i]), 0)} / ${list.length * 3}` : `${sec.need}`);
    b.append(num, name, info);
    b.addEventListener('click', () => { sectorView = s; drawRooms(); });
    tabs.append(b);
  });
  const sec = SECTORS[sectorView], open = sectorOpen(sectorView);
  $('rooms-tag').textContent = open ? sec.tag
    : `Opens at ${sec.need} stars. You have ${stars}. Clearing a room in fewer loops earns more.`;
  const grid = $('rooms-grid');
  grid.textContent = '';
  for (const i of roomsOf(sectorView)) {
    const l = LEVELS[i], ok = unlocked(i), bestLoops = save.best[l.id];
    const b = document.createElement('button');
    b.className = 'room';
    b.disabled = !ok;
    b.setAttribute('aria-label', `Room ${i + 1}, ${l.name}${ok ? '' : ', locked'}`);
    b.append(Render2D.thumb(l, 6));
    if (!ok) {
      const lock = document.createElement('span');
      lock.className = 'lock';
      lock.innerHTML = LOCK;
      b.append(lock);
    }
    const meta = document.createElement('span'); meta.className = 'meta';
    const n = document.createElement('span'); n.className = 'n'; n.textContent = String(i + 1).padStart(2, '0');
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = l.name;
    const st = document.createElement('span'); st.className = 'st';
    st.innerHTML = starsHtml(bestLoops ? starsFor(l, bestLoops) : 0) + boltHtml(hasMedal(l));
    meta.append(nm, st);
    b.append(n, meta);
    b.addEventListener('click', () => play('campaign', i));
    grid.append(b);
  }
}

let introTimer = 0;
function play(kind, idx, opts, shared) {
  G.view = 'play';
  startSession(kind, idx, opts, shared);
  showPanel(null);
  const s = G.session, def = s.def;
  $('hud-num').textContent = s.kind === 'daily' ? 'DAILY' : String(idx + 1).padStart(2, '0');
  $('hud-name').textContent = def.name;
  $('hud-tags').textContent = [s.opts.mirror ? 'MIRRORED' : '', s.opts.rush ? 'SHORT TIMER' : ''].filter(Boolean).join(' · ');
  $('hud-hint').textContent = isTouch ? def.hint.replace('press E', 'tap ECHO') : def.hint;
  $('hud-goal').innerHTML = starsHtml(3) + `<b>IN ${def.gold}</b>`;
  $('hud-par').innerHTML = boltHtml(true) + '<b id="hud-run"></b>';
  hud.run = null;
  if (G.mode === 'watch') {
    $('watch-text').textContent = `A friend cleared ${def.name} in ${plural(G.echoes.length, 'loop')}. Can you beat that?`;
  } else {
    if (shared) toast(`A friend left ${plural(G.echoes.length, 'echo')} here. Finish the room.`);
    const el = $('intro');
    $('intro-sector').textContent = s.kind === 'daily' ? 'ROOM OF THE DAY' : `SECTOR ${def.sector + 1} · ${SECTORS[def.sector].name}`;
    $('intro-num').textContent = s.kind === 'daily' ? 'DAILY' : String(idx + 1).padStart(2, '0');
    $('intro-name').textContent = def.name;
    el.hidden = false;
    el.classList.remove('run');
    void el.offsetWidth;                       // restart the animation
    el.classList.add('run');
    clearTimeout(introTimer);
    introTimer = setTimeout(() => { el.hidden = true; }, 1950);
    G.fx.intro = 1;
  }
  refreshChrome();
}

function playDaily() {
  const d = dailySpec();
  play('daily', d.idx, d);
}

function beginOwnRun() {
  G.echoes = [];
  G.loopLens = [];
  G.timed = true;
  G.mode = 'ready';
  G.rewindFrom = null;
  startLoop();
  refreshChrome();
}

function setPaused(on) {
  if (G.view !== 'play' || G.mode === 'won') return;
  G.paused = on;
  held.clear();
  tapped.clear();
  $('p-help').hidden = G.isReplay();
  showPanel(on ? 'pause' : null);
  refreshChrome();
}

function showWin(n) {
  const s = G.session, def = s.def, earned = starsFor(def, n), next = s.idx + 1;
  const hasNext = s.kind === 'campaign' && next < LEVELS.length && unlocked(next);
  const last = s.kind === 'campaign' && next >= LEVELS.length;
  const medal = G.timed && runTicks <= def.par * 60;
  $('win-title').textContent = s.kind === 'daily' ? 'Daily room cleared' : last ? 'Final room cleared' : 'Room cleared';
  $('win-stars').innerHTML = starsHtml(earned);
  const m = $('win-medal');
  m.className = medal ? 'on' : '';
  m.innerHTML = boltHtml(medal);
  m.append(medal ? `Time medal · ${secs(runTicks)} of ${def.par}s` : G.timed ? `Time medal at ${def.par}s · you took ${secs(runTicks)}` : 'No time medal on a run a friend started');
  const stats = $('win-stats');
  stats.textContent = '';
  const rows = [[n, n === 1 ? 'Loop' : 'Loops'], [secs(G.timed ? runTicks : winTicks), G.timed ? 'Run time' : 'Final run'], [save.best[def.id], 'Best loops']];
  if (save.times[def.id]) rows.push([secs(save.times[def.id]), 'Best time']);
  if (s.kind === 'daily') rows.push([save.streak, 'Day streak']);
  for (const [value, label] of rows) {
    const d = document.createElement('div'), b = document.createElement('b'), sp = document.createElement('span');
    b.textContent = value; sp.textContent = label;
    d.append(b, sp);
    stats.append(d);
  }
  const shut = SECTORS.findIndex((_, k) => !sectorOpen(k)), missing = shut >= 0 ? SECTORS[shut].need - totalStars() : 0;
  $('win-note').textContent = newSector >= 0 ? `Sector ${newSector + 1}, ${SECTORS[newSector].name}, is now open.`
    : earned < 3 ? `Three stars takes ${plural(def.gold, 'loop')}.`
    : shut >= 0 ? `${plural(missing, 'more star')} to open sector ${shut + 1}, ${SECTORS[shut].name}.` : '';
  $('win-next').textContent = hasNext ? 'Next room' : 'Rooms';
  $('win-retry').textContent = earned < 3 ? 'Try for fewer' : medal ? 'Play again' : 'Try for time';
  showPanel('win');
  refreshChrome();
  for (let k = 0; k < earned; k++) setTimeout(() => { if (!$('win').hidden) Sound.sfx.star(k); }, 380 + k * 220);
  if (medal) setTimeout(() => { if (!$('win').hidden) Sound.sfx.medal(); }, 380 + earned * 220 + 120);
}

function winNext() {
  const s = G.session, next = s.idx + 1;
  if (s.kind === 'campaign' && next < LEVELS.length && unlocked(next)) play('campaign', next);
  else goRooms(s.kind === 'campaign' && next < LEVELS.length ? LEVELS[next].sector : s.def.sector);
}

// ====================== heads-up display ======================
const hud = {};
function hudSet(key, value, apply) {
  if (hud[key] === value) return;
  hud[key] = value;
  apply(value);
}
function updateHud() {
  if (G.view !== 'play' || !G.world) return;
  const replay = G.isReplay(), n = G.echoes.length;
  const leftTicks = G.world.loopTicks - G.tick, left = leftTicks / 60;
  hudSet('state', replay ? 'replay' : G.mode, v => { $('hud').dataset.state = v; });
  hudSet('time', left.toFixed(1), v => { $('hud-time').textContent = v; });
  hudSet('bar', Math.round(leftTicks / G.world.loopTicks * 400) / 400, v => { $('hud-bar-fill').style.transform = `scaleX(${v})`; });
  hudSet('low', !replay && left < 3, v => { $('hud').classList.toggle('low', v); });
  hudSet('prompt', G.mode !== 'ready' ? '' : n ? `Time is frozen · move to start loop ${n + 1}` : 'Time is frozen · move to start',
    v => { $('hud-prompt').textContent = v; });
  hudSet('loop', `LOOP ${replay ? n : n + 1}`, v => { $('hud-loop').textContent = v; });
  // the whole run so far against the par time, and the keys taken in this loop
  const run = G.loopLens.reduce((sum, t) => sum + t, 0) + G.tick, par = G.session.def.par;
  hudSet('run', !G.timed || replay ? '' : `${(run / 60).toFixed(1)} / ${par}s`, v => {
    $('hud-par').hidden = !v;
    if (v) $('hud-run').textContent = v;
  });
  hudSet('over', run > par * 60, v => { $('hud-par').classList.toggle('over', v); });
  hudSet('keys', G.world.keys.map(k => (k.taken ? '1' : '0')).join(''), v => {
    const box = $('hud-keys');
    box.hidden = !v;
    box.textContent = '';
    for (const ch of v) {
      const pip = document.createElement('i');
      pip.className = ch === '1' ? 'kpip on' : 'kpip';
      box.append(pip);
    }
  });
  hudSet('pips', n + (replay ? 'r' : 'l'), () => {
    const box = $('hud-pips');
    box.textContent = '';
    const count = replay ? n : n + 1;
    for (let i = 0; i < count; i++) {
      const pip = document.createElement('span');
      const live = i === count - 1;
      pip.className = live ? 'pip live' : 'pip';
      if (!live) pip.style.color = G.echoCss(i);
      box.append(pip);
    }
  });
}

// ====================== sharing ======================
function shareUrl(kind) {
  const s = G.session, flags = (s.opts.mirror ? 'm' : '') + (s.opts.rush ? 'r' : '');
  return location.href.split('#')[0] + '#' + encodeShare(s.def.id, flags, kind, G.echoes);
}

let toastTimer = 0;
function toast(text, link) {
  $('toast-text').textContent = text;
  const box = $('toast-link');
  box.hidden = !link;
  $('toast').hidden = false;
  if (link) { box.value = link; box.focus(); box.select(); }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, link ? 14000 : 2800);
}

async function share(kind) {
  const url = shareUrl(kind), name = G.session.def.name;
  const text = kind === 'w'
    ? `I cleared the ${name} room in Echoes in ${plural(G.echoes.length, 'loop')}${G.timed ? ` and ${secs(runTicks)}` : ''}. Watch my run, then try to beat it:`
    : `I am stuck in the ${name} room in Echoes. My echoes are already in place. Can you finish it?`;
  try {
    if (isTouch && navigator.share) { await navigator.share({ text, url }); return; }
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast('Link copied. Paste it to a friend.');
  } catch (err) {
    if (err && err.name === 'AbortError') return;      // share sheet dismissed
    toast('Copy this link:', url);
  }
}

function route() {
  let h;
  try { h = decodeURIComponent(location.hash.slice(1)); }
  catch (err) { goTitle(); toast('That link is not valid.'); return; }     // e.g. a stray % in the address
  if (h.startsWith('v1/')) {
    const shared = decodeShare(h, LEVELS);
    if (shared) { play('shared', shared.idx, shared, shared); return; }
    goTitle();
    toast('That share link is not valid.');
  } else if (h.startsWith('room/')) {
    const i = LEVELS.findIndex(l => l.id === h.slice(5));
    if (i >= 0) play('campaign', i); else goTitle();
  } else if (h === 'daily') playDaily();
  else if (h === 'rooms') goRooms(homeSector());
  else goTitle();
}

// ====================== input ======================
const KEY_BITS = {
  ArrowLeft: LEFT, KeyA: LEFT, ArrowRight: RIGHT, KeyD: RIGHT,
  ArrowUp: JUMPB, KeyW: JUMPB, Space: JUMPB,
  TouchLeft: LEFT, TouchRight: RIGHT, TouchJump: JUMPB,
};
const held = new Set();
const tapped = new Set();      // keys pressed since the last tick, so even a tap shorter than one tick counts
function heldMask() {
  let m = 0;
  for (const code of held) m |= KEY_BITS[code];
  for (const code of tapped) m |= KEY_BITS[code];
  tapped.clear();
  return m;
}

function press(code) {
  Sound.init();
  if (G.view !== 'play' || G.paused) return;
  if (G.mode === 'watch') { beginOwnRun(); return; }
  held.add(code);
  tapped.add(code);
  if (G.mode === 'ready') { G.mode = 'run'; G.fx.rewind = 0; }   // moving cuts the rewind animation short
}

function act(name) {
  Sound.init();
  if (G.view !== 'play' || G.paused) return;
  if (name === 'echo' && G.mode === 'run') endLoop();
  else if (name === 'undo') undo();
}

function setOpt(key) {
  if (key === 'gfx') {
    save.gfx = GFX_LEVELS[(GFX_LEVELS.indexOf(save.gfx) + 1) % GFX_LEVELS.length];
    applyGfx();
  } else {
    save[key] = !save[key];
    Sound.set(key, save[key]);
  }
  persist();
  refreshOpts();
}

addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target instanceof HTMLInputElement) return;
  const code = e.code, onButton = document.activeElement && document.activeElement.tagName === 'BUTTON';
  if (code === 'KeyM') { Sound.init(); setOpt('sfx'); return; }
  if (G.view !== 'play') {
    if (code === 'Enter' && G.view === 'title' && !onButton) $('t-play').click();
    if (code === 'Escape' && G.view === 'rooms') { Sound.sfx.back(); goTitle(); }
    return;
  }
  if (code === 'Escape' || code === 'KeyP') {
    if (G.mode === 'won') goRooms(G.session.def.sector); else setPaused(!G.paused);
    return;
  }
  if (G.paused) return;
  if (KEY_BITS[code]) {
    e.preventDefault();
    if (onButton) document.activeElement.blur();   // so Space moves the player, not the last button
    if (!e.repeat || !held.has(code)) press(code);    // a repeat only counts if the hold was dropped, e.g. by a pause
  } else if (code === 'KeyE' || code === 'Enter') {
    if (e.repeat || (onButton && code === 'Enter')) return;
    e.preventDefault();
    if (G.mode === 'won' && code === 'Enter') winNext();
    else if (G.mode === 'watch') beginOwnRun();
    else act('echo');
  } else if (code === 'KeyZ') {
    if (!e.repeat) act('undo');
  } else if (code === 'KeyR') {
    resetRoom();
  }
});
addEventListener('keyup', e => held.delete(e.code));
addEventListener('blur', () => { held.clear(); if (G.view === 'play' && G.mode === 'run' && !autoplay) setPaused(true); });
addEventListener('hashchange', route);

for (const b of document.querySelectorAll('.tbtn')) {
  const hold = b.dataset.hold;
  const release = () => { b.classList.remove('down'); if (hold) held.delete(hold); };
  b.addEventListener('pointerdown', e => {
    e.preventDefault();
    b.classList.add('down');
    if (hold) press(hold); else act(b.dataset.act);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(type, release);
  b.addEventListener('contextmenu', e => e.preventDefault());
}

const stage = $('stage');
stage.addEventListener('pointermove', e => {
  const r = stage.getBoundingClientRect();
  G.pointer.x = (e.clientX - r.left) / r.width * 2 - 1;
  G.pointer.y = (e.clientY - r.top) / r.height * 2 - 1;
});
stage.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b && !b.classList.contains('tbtn')) { Sound.init(); Sound.sfx.ui(); }
});

const click = (id, fn) => $(id).addEventListener('click', () => { Sound.init(); fn(); });
const homeSector = () => { const next = nextRoom(); return next >= 0 ? LEVELS[next].sector : sectorView; };
click('t-play', () => {
  const next = nextRoom();
  if (next >= 0) play('campaign', next);
  else if (LEVELS.every(l => save.best[l.id])) play('campaign', 0);
  else goRooms(SECTORS.findIndex((_, s) => !sectorOpen(s)));     // a sector is still shut: show what it needs
});
click('t-daily', playDaily);
click('t-rooms', () => goRooms(homeSector()));
click('rooms-back', goTitle);
click('btn-pause', () => setPaused(!G.paused));
click('p-resume', () => setPaused(false));
click('p-restart', resetRoom);
click('p-help', () => share('h'));
click('p-rooms', () => goRooms(G.session.def.sector));
click('p-title', goTitle);
click('win-next', winNext);
click('win-retry', resetRoom);
click('win-share', () => share('w'));
click('watch-play', beginOwnRun);
for (const b of document.querySelectorAll('.opt')) b.addEventListener('click', () => setOpt(b.dataset.opt));

// ====================== main loop ======================
const STEP = 1000 / 60;
let last = performance.now(), acc = 0;
function frame(now) {
  const dt = Math.min(now - last, 250);
  last = now;
  acc += dt;
  let steps = 0;
  while (acc >= STEP) {
    tickOnce();
    acc -= STEP;
    if (++steps >= 6) { acc = 0; break; }       // never spiral after a long stall
  }
  G.alpha = !G.paused && (G.mode === 'run' || G.isReplay()) ? acc / STEP : 1;
  updateHud();
  R.frame(now, dt);
  perfSample(dt);
  requestAnimationFrame(frame);
}

R = pickRenderer();
applyGfx();
refreshOpts();
route();
requestAnimationFrame(frame);

// Small hook for automated checks: read state, or feed a recorded input string to the player.
window.__echoes = {
  info: () => ({
    view: G.view, mode: G.mode, tick: G.tick, loops: G.echoes.length, paused: G.paused, renderer: R.kind, quality: perf.level,
    room: G.session && G.session.def.id, keysLeft: G.world ? G.world.keysLeft : 0, run: runTicks, stars: totalStars(), actors: G.actors.map(a => ({ x: Math.round(a.x), y: Math.round(a.y), alive: a.alive })),
  }),
  // thenEnd: press E for the player as soon as the recording runs out
  auto: (runs, thenEnd) => {
    if (G.view !== 'play' || G.mode !== 'ready') return false;
    autoplay = decodeRuns(runs, 2000);
    if (autoplay) { autoplay.thenEnd = !!thenEnd; G.mode = 'run'; G.fx.rewind = 0; }
    return !!autoplay;
  },
};

})();
