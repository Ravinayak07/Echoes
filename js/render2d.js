'use strict';
// Flat canvas renderer. Used when WebGL is unavailable (or with ?2d in the URL), and for the
// small room previews on the room select screen.
const Render2D = (() => {
  const VW = COLS * TILE, WH = ROWS * TILE, TOP = 56, VH = WH + TOP;
  const PLATE_COLORS = { a: '#ffb020', b: '#ff5fd2' };
  const LIVE = '#7df9ff', GHOST = '#b98aff', KEY = '#ffe27a', SENT = '#ff4d5e', SENT_COLD = '#6b7ba6';
  // wall fill and edge colour per sector, for the room previews and the flat renderer
  const WALLS = [['#2a3670', '#6f8cff'], ['#1c5357', '#6ff0d8'], ['#43357a', '#c9a8ff'], ['#4a3f3a', '#ffb46a']];
  const wallsOf = def => WALLS[def.sector] || WALLS[0];
  let G = null, canvas = null, ctx = null, tileLayer = null, beamSegs = [];
  const DPR = Math.min(window.devicePixelRatio || 1, 2);

  function init(host, state) {
    G = state;
    canvas = document.createElement('canvas');
    canvas.width = VW * DPR; canvas.height = VH * DPR;
    host.appendChild(canvas);
    ctx = canvas.getContext('2d');
    tileLayer = document.createElement('canvas');
    tileLayer.width = VW * DPR; tileLayer.height = WH * DPR;
  }

  function beamRuns(g) {
    const out = [];
    for (let c = 0; c < COLS; c++) {
      let r = 0;
      while (r < ROWS) {
        const ch = g[r][c];
        if ('!:12'.includes(ch)) {
          let r1 = r;
          while (r1 + 1 < ROWS && g[r1 + 1][c] === ch) r1++;
          out.push({ ch, c, r0: r, r1 });
          r = r1 + 1;
        } else r++;
      }
    }
    return out;
  }

  function buildRoom() {
    const t = tileLayer.getContext('2d'), g = G.world.g;
    const wall = (c, r) => c < 0 || r < 0 || c >= COLS || r >= ROWS || g[r][c] === '#';
    t.setTransform(DPR, 0, 0, DPR, 0, 0);
    t.clearRect(0, 0, VW, WH);
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (g[r][c] !== '#') continue;
      t.fillStyle = (c + r) % 2 ? '#131a33' : '#151d39';
      t.fillRect(c * TILE, r * TILE, TILE, TILE);
    }
    const edge = wallsOf(G.session.def)[1];
    t.strokeStyle = edge; t.lineWidth = 2; t.shadowColor = edge; t.shadowBlur = 10;
    t.beginPath();
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (g[r][c] !== '#') continue;
      const x = c * TILE, y = r * TILE;
      if (!wall(c, r - 1)) { t.moveTo(x, y + 1); t.lineTo(x + TILE, y + 1); }
      if (!wall(c, r + 1)) { t.moveTo(x, y + TILE - 1); t.lineTo(x + TILE, y + TILE - 1); }
      if (!wall(c - 1, r)) { t.moveTo(x + 1, y); t.lineTo(x + 1, y + TILE); }
      if (!wall(c + 1, r)) { t.moveTo(x + TILE - 1, y); t.lineTo(x + TILE - 1, y + TILE); }
    }
    t.stroke();
    t.shadowBlur = 0;
    beamSegs = beamRuns(g);
  }

  function rr(x, y, w, h, rad) {
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function drawActor(i, color, alpha, live, label) {
    const a = G.actors[i], v = G.vis[i], p = G.displayPos(i);
    const cx = p.x + AW / 2, fy = p.y + AH;
    v.trail.slice(-7).forEach((q, k) => {
      ctx.globalAlpha = alpha * 0.07 * (k + 1);
      ctx.fillStyle = color;
      rr(q.x + 2, q.y + 2, AW - 4, AH - 4, 4); ctx.fill();
    });
    ctx.save();
    ctx.translate(cx, fy);
    ctx.scale(v.sx, v.sy);
    ctx.globalAlpha = alpha;
    ctx.shadowColor = color; ctx.shadowBlur = live ? 20 : 12;
    ctx.fillStyle = color;
    rr(-AW / 2, -AH, AW, AH, 5); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#060a16';
    const ex = a.face * 2.5;
    ctx.fillRect(-5 + ex, -AH + 7, 3, 6);
    ctx.fillRect(2 + ex, -AH + 7, 3, 6);
    ctx.restore();
    if (label) {
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = color;
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(label, cx, p.y - 5);
    }
    ctx.globalAlpha = 1;
  }

  function drawBeam(x, y0, y1, color, on, warn, t) {
    if (on) {
      ctx.shadowColor = color; ctx.shadowBlur = 18;
      ctx.globalAlpha = 0.75 + Math.random() * 0.25;
      ctx.strokeStyle = color; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke();
      ctx.shadowBlur = 0; ctx.globalAlpha = 1;
      ctx.strokeStyle = '#fff4f6'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke();
    } else {
      ctx.globalAlpha = warn && Math.floor(t / 3) % 2 ? 0.6 : 0.18;
      ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash([3, 7]);
      ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    ctx.fillStyle = color;
    ctx.fillRect(x - 6, y0, 12, 5); ctx.fillRect(x - 6, y1 - 5, 12, 5);
  }

  function drawWorld(time) {
    const world = G.world;
    const bg = ctx.createLinearGradient(0, 0, 0, WH);
    bg.addColorStop(0, '#070a16'); bg.addColorStop(1, '#0e1430');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, VW, WH);

    const px = world.exit.c * TILE + TILE / 2, py = world.exit.r * TILE + TILE / 2 - 2;
    const sealed = world.keysLeft > 0, portal = sealed ? '154,143,106' : '93,255,176', turn = sealed ? time * 0.25 : time;
    ctx.shadowColor = `rgb(${portal})`; ctx.shadowBlur = sealed ? 8 : 22;
    ctx.fillStyle = `rgba(${portal},0.16)`;
    ctx.beginPath(); ctx.ellipse(px, py, 11, 16, 0, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 2.2;
    for (let k = 0; k < 3; k++) {
      const a0 = turn * (1.6 + k * 0.7) * (k % 2 ? -1 : 1) + k * 2;
      ctx.strokeStyle = `rgba(${portal},${0.95 - k * 0.25})`;
      ctx.beginPath(); ctx.ellipse(px, py, 7 + k * 4, 11 + k * 5, 0, a0, a0 + 4.3); ctx.stroke();
    }
    ctx.shadowBlur = 0;

    for (const p of world.plates) {
      const col = PLATE_COLORS[p.id], h = p.pressed ? 3 : 7;
      ctx.shadowColor = col; ctx.shadowBlur = p.pressed ? 22 : 10;
      ctx.fillStyle = col;
      rr(p.c * TILE + 3, (p.r + 1) * TILE - h, TILE - 6, h, 2); ctx.fill();
      ctx.shadowBlur = 0;
    }

    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (world.g[r][c] !== '=') continue;
      const x = c * TILE, y = (r + 1) * TILE, up = (G.springVis[c + ',' + r] || 0) * 8;
      ctx.strokeStyle = '#8aa83a'; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + 9, y); ctx.lineTo(x + 23, y - 3 - up / 3); ctx.lineTo(x + 9, y - 6 - up * 2 / 3); ctx.lineTo(x + 23, y - 9 - up);
      ctx.stroke();
      ctx.shadowColor = '#d4ff4a'; ctx.shadowBlur = 12;
      ctx.fillStyle = '#d4ff4a';
      rr(x + 4, y - 13 - up, TILE - 8, 4, 2); ctx.fill();
      ctx.shadowBlur = 0;
    }

    ctx.drawImage(tileLayer, 0, 0, VW, WH);

    // phase gates: hatching for the ghost gate, dots for the live gate
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const ch = world.g[r][c];
      if (ch !== 'G' && ch !== 'Y') continue;
      const x = c * TILE, y = r * TILE, col = ch === 'G' ? GHOST : LIVE;
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, TILE, TILE); ctx.clip();
      ctx.globalAlpha = 0.16; ctx.fillStyle = col; ctx.fillRect(x, y, TILE, TILE);
      ctx.globalAlpha = 0.7;
      if (ch === 'G') {
        ctx.strokeStyle = col; ctx.lineWidth = 2;
        const off = (time * 12) % 12;
        ctx.beginPath();
        for (let k = -TILE; k < TILE * 2; k += 12) { ctx.moveTo(x + k + off, y + TILE); ctx.lineTo(x + k + off + TILE, y); }
        ctx.stroke();
      } else {
        ctx.fillStyle = col;
        for (let dy = 5; dy < TILE; dy += 11) for (let dx = 5; dx < TILE; dx += 11) {
          ctx.beginPath(); ctx.arc(x + dx, y + dy, 2.2 + Math.sin(time * 3 + c + dx) * 0.5, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.restore();
    }

    for (const k of world.keys) {
      if (k.taken) continue;
      const ky = k.y + Math.sin(time * 2.2 + k.c) * 2.5, w = 6 + Math.abs(Math.cos(time * 2 + k.c)) * 3;
      ctx.shadowColor = KEY; ctx.shadowBlur = 16; ctx.fillStyle = KEY;
      ctx.beginPath(); ctx.moveTo(k.x, ky - 11); ctx.lineTo(k.x + w, ky); ctx.lineTo(k.x, ky + 11); ctx.lineTo(k.x - w, ky); ctx.closePath(); ctx.fill();
      ctx.shadowBlur = 0;
    }

    for (const s of world.sentinels) {
      const cooling = s.state === SENT_COOLING, locking = s.state === SENT_LOCKING, col = cooling ? SENT_COLD : SENT;
      ctx.globalAlpha = cooling ? 0.05 : 0.08; ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(s.x, s.y, SENT_RANGE, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = cooling ? 0.35 : 0.8; ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.setLineDash([6, 6]);
      ctx.lineDashOffset = -time * 14;
      ctx.beginPath(); ctx.arc(s.x, s.y, SENT_RANGE, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      if (cooling) {                          // the rim relights as it recharges
        ctx.globalAlpha = 0.9; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(s.x, s.y, SENT_RANGE, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - s.timer / SENT_COOL)); ctx.stroke();
      }
      const target = locking ? G.actors[s.target] : null;
      if (target && target.alive) {
        const p = G.displayPos(s.target), prog = 1 - s.timer / SENT_LOCK;
        ctx.globalAlpha = 0.4 + 0.6 * prog; ctx.lineWidth = 1 + 3 * prog;
        ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(p.x + AW / 2, p.y + AH / 2); ctx.stroke();
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.x + AW / 2, p.y + AH / 2, 24 - 10 * prog, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#0b0e1c'; ctx.strokeStyle = '#3a4468'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(s.x, s.y, 11, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.shadowColor = col; ctx.shadowBlur = 14; ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(s.x, s.y, 5, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
    }

    for (const d of Object.values(world.doors)) {
      const col = PLATE_COLORS[d.id];
      const c = d.cells[0].c, r0 = Math.min(...d.cells.map(k => k.r)), r1 = Math.max(...d.cells.map(k => k.r));
      const x = c * TILE, y = r0 * TILE, h = (r1 - r0 + 1) * TILE * (1 - (G.doorVis[d.id] || 0));
      if (h > 1) {
        ctx.globalAlpha = 0.28; ctx.fillStyle = col; ctx.fillRect(x + 4, y, TILE - 8, h);
        ctx.globalAlpha = 0.9; ctx.shadowColor = col; ctx.shadowBlur = 16;
        ctx.strokeStyle = col; ctx.lineWidth = 2;
        for (let k = 0; k < 3; k++) {
          const lx = x + 8 + k * 8 + Math.sin(time * 6 + k * 2) * 1.5;
          ctx.beginPath(); ctx.moveTo(lx, y); ctx.lineTo(lx, y + h); ctx.stroke();
        }
        ctx.shadowBlur = 0; ctx.globalAlpha = 1;
      }
      ctx.fillStyle = col; ctx.fillRect(x + 2, y - 3, TILE - 4, 4);
    }

    for (const s of beamSegs) {
      const x = s.c * TILE + TILE / 2, y0 = s.r0 * TILE, y1 = (s.r1 + 1) * TILE;
      if (s.ch === '!' || s.ch === ':') {
        const t = (s.ch === '!' ? G.tick : G.tick + LASER_PERIOD / 2) % LASER_PERIOD;
        drawBeam(x, y0, y1, '#ff3c5f', t < LASER_ON, t > LASER_PERIOD - 18, t);
      } else {
        const id = PLATE_OF[s.ch];
        drawBeam(x, y0, y1, PLATE_COLORS[id], !world.held[id], false, 0);
      }
    }

    ctx.fillStyle = '#ff4d6d'; ctx.shadowColor = '#ff2d55'; ctx.shadowBlur = 10;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (world.g[r][c] !== '^') continue;
      const x = c * TILE, y = (r + 1) * TILE;
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        const sx = x + 1 + k * 10;
        ctx.moveTo(sx, y); ctx.lineTo(sx + 5, y - 15); ctx.lineTo(sx + 10, y);
      }
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    const live = G.liveIndex();
    G.actors.forEach((a, i) => {
      if (a.alive && i !== live) drawActor(i, G.echoCss(i), 0.62, false, String(i + 1));
    });
    if (live >= 0 && G.actors[live].alive) drawActor(live, LIVE, 1, true, null);

    for (const p of G.particles) {
      ctx.globalAlpha = 1 - p.life / p.max;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    for (const z of G.zaps) {
      ctx.globalAlpha = 1 - z.life / z.max;
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 5 * (1 - z.life / z.max) + 1; ctx.shadowColor = SENT; ctx.shadowBlur = 18;
      ctx.beginPath(); ctx.moveTo(z.x0, z.y0); ctx.lineTo(z.x1, z.y1); ctx.stroke();
      ctx.shadowBlur = 0;
    }
    ctx.lineWidth = 2;
    for (const r of G.rings) {
      const u = r.life / r.max, rad = r.r0 + (r.r1 - r.r0) * (1 - (1 - u) * (1 - u));
      ctx.globalAlpha = (1 - u) * 0.8;
      ctx.strokeStyle = r.color;
      ctx.beginPath(); ctx.ellipse(r.x, r.y, rad, r.flat ? rad * 0.3 : rad, 0, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    if (G.fx.rewind > 0) {
      const k = G.fx.rewind / G.fx.rewindTotal;
      ctx.fillStyle = `rgba(125,249,255,${0.22 * k})`;
      ctx.fillRect(0, 0, VW, WH);
      ctx.fillStyle = `rgba(255,255,255,${0.35 * k})`;
      for (let b = 0; b < 6; b++) ctx.fillRect(0, ((b * 97 + G.fx.rewind * 43) % WH), VW, 3);
    }
    if (G.fx.flash > 0.01) {
      const f = G.fx.flashColor;
      ctx.fillStyle = `rgba(${Math.round(f[0] * 255)},${Math.round(f[1] * 255)},${Math.round(f[2] * 255)},${G.fx.flash * 0.5})`;
      ctx.fillRect(0, 0, VW, WH);
    }
  }

  function frame(now) {
    if (!G.world) return;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = '#05070e'; ctx.fillRect(0, 0, VW, VH);
    ctx.save();
    ctx.translate((Math.random() - 0.5) * G.fx.shake, TOP + (Math.random() - 0.5) * G.fx.shake);
    drawWorld(now / 1000);
    ctx.restore();
  }

  // Small static picture of a room for the room select screen.
  function thumb(def, s) {
    const w = makeWorld(def), g = w.g, [fill, edge] = wallsOf(def);
    const c2 = document.createElement('canvas');
    c2.width = COLS * s; c2.height = ROWS * s;
    const t = c2.getContext('2d');
    t.fillStyle = '#0a0f22'; t.fillRect(0, 0, c2.width, c2.height);
    for (const sen of w.sentinels) {
      const cx = (sen.c + 0.5) * s, cy = (sen.r + 0.5) * s, rad = SENT_RANGE / TILE * s;
      t.fillStyle = 'rgba(255,77,94,0.12)'; t.strokeStyle = 'rgba(255,77,94,0.7)'; t.lineWidth = 1;
      t.beginPath(); t.arc(cx, cy, rad, 0, Math.PI * 2); t.fill(); t.stroke();
    }
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const ch = g[r][c], x = c * s, y = r * s;
      if (ch === '#') {
        t.fillStyle = fill; t.fillRect(x, y, s, s);
        if (r > 0 && g[r - 1][c] !== '#') { t.fillStyle = edge; t.fillRect(x, y, s, 1); }
      } else if (ch === 'G' || ch === 'Y') { t.fillStyle = ch === 'G' ? GHOST : LIVE; t.globalAlpha = 0.5; t.fillRect(x, y, s, s); t.globalAlpha = 1; }
      else if (ch === 'k') {
        t.fillStyle = KEY;
        t.beginPath(); t.moveTo(x + s / 2, y); t.lineTo(x + s, y + s / 2); t.lineTo(x + s / 2, y + s); t.lineTo(x, y + s / 2); t.closePath(); t.fill();
      } else if (ch === 'T') { t.fillStyle = SENT; t.beginPath(); t.arc(x + s / 2, y + s / 2, s * 0.45, 0, Math.PI * 2); t.fill(); }
      else if (ch === '^') { t.fillStyle = '#ff4d6d'; t.fillRect(x + 1, y + s / 2, s - 2, s / 2); }
      else if (ch === '!' || ch === ':') { t.fillStyle = '#ff3c5f'; t.fillRect(x + s / 2 - 0.5, y, 1, s); }
      else if (ch === '1' || ch === '2') { t.fillStyle = PLATE_COLORS[PLATE_OF[ch]]; t.fillRect(x + s / 2 - 0.5, y, 1, s); }
      else if (ch === 'A' || ch === 'B') { t.fillStyle = PLATE_COLORS[PLATE_OF[ch]]; t.globalAlpha = 0.7; t.fillRect(x + 1, y, s - 2, s); t.globalAlpha = 1; }
      else if (ch === 'a' || ch === 'b') { t.fillStyle = PLATE_COLORS[ch]; t.fillRect(x, y + s - 2, s, 2); }
      else if (ch === '=') { t.fillStyle = '#d4ff4a'; t.fillRect(x, y + s - 2, s, 2); }
    }
    const dot = (cx, cy, col, rad) => {
      t.fillStyle = col; t.shadowColor = col; t.shadowBlur = 6;
      t.beginPath(); t.arc(cx, cy, rad, 0, Math.PI * 2); t.fill();
      t.shadowBlur = 0;
    };
    dot((w.exit.c + 0.5) * s, (w.exit.r + 0.5) * s, '#5dffb0', s * 0.55);
    dot((w.start.x + AW / 2) / TILE * s, (w.start.y + AH / 2) / TILE * s, LIVE, s * 0.45);
    return c2;
  }

  return { kind: '2d', init, buildRoom, frame, resize() {}, setQuality() {}, thumb };
})();
