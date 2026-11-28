'use strict';
// WebGL renderer (Three.js). Purely visual: it reads game state from G and never changes it.
// The simulation is 2D; here every tile becomes a block with depth, the play plane sits at z = 0,
// and a perspective camera looks at it from slightly above.
const Render3D = (() => {
  if (typeof THREE === 'undefined') return null;

  const HX = COLS / 2, HY = ROWS / 2;
  // Back wall and block fronts. Fronts stay close to the play plane so that, seen in perspective,
  // a block never hides a character standing right beside it.
  const ZB = -1.6, ZF = 0.35, DEPTH = ZF - ZB, ZC = (ZF + ZB) / 2;
  // Characters are always seen turned a little (YAW), showing a side face. The body is made narrower
  // than the collision box so that, turned, its outline is exactly the collision width.
  const BW = AW / TILE, BH = AH / TILE, BD = 0.4, YAW = 0.42;
  const BODY_W = (BW - BD * Math.sin(YAW)) / Math.cos(YAW);
  const FOV = 30;                       // menu camera
  const PLAY_D = 28, LIFT = 3.5;        // play camera: distance from the play plane, height above the view centre
  const FIT_W = COLS - 0.4, VIEW_CY = 0.6;   // tiles shown across; view centre sits a little high to leave room for the HUD
  const COLOR = { a: 0xffb020, b: 0xff5fd2, laser: 0xff3355, live: 0x7df9ff, portal: 0x5dffb0, spring: 0xd4ff4a, trim: 0x7ab4ff,
    key: 0xffe27a, ghost: 0xb98aff, sentinel: 0xff4055, sentinelCool: 0x5f7099, sealed: 0x9a8f6a };
  // One look per sector: wall hue, saturation and lightness, then trim, back wall, sky and ground light, lamps, haze and dust.
  const THEMES = [
    { hue: 0.63, sat: 0.46, lum: 0.36, trim: 0x7ab4ff, back: 0x232b50, sky: 0x9fb4ff, ground: 0x0b1026, lamp: 0x9fb8ff, strip: 0xbfd4ff, shaft: 0x6f8fff, haze: 0x2c49c8, dust: [0.45, 0.6, 1.0], decal: 0x6f8cff },
    { hue: 0.5, sat: 0.5, lum: 0.3, trim: 0x6ff0d8, back: 0x163a40, sky: 0x9ff0e4, ground: 0x061a1c, lamp: 0x9ff5e6, strip: 0xc4fff4, shaft: 0x4fd8c4, haze: 0x1a9a8c, dust: [0.4, 1.0, 0.85], decal: 0x5fe0cc },
    { hue: 0.75, sat: 0.36, lum: 0.34, trim: 0xc9a8ff, back: 0x2d2552, sky: 0xc4b4ff, ground: 0x120b26, lamp: 0xc4b0ff, strip: 0xe0d4ff, shaft: 0x9a7cff, haze: 0x5a37c8, dust: [0.7, 0.55, 1.0], decal: 0xa98cff },
    { hue: 0.07, sat: 0.2, lum: 0.27, trim: 0xffb46a, back: 0x2e2a2c, sky: 0xffd2a8, ground: 0x15100c, lamp: 0xffc890, strip: 0xffe6c4, shaft: 0xff9a50, haze: 0x9a5220, dust: [1.0, 0.7, 0.4], decal: 0xffa860 },
  ];
  const tileX = c => c + 0.5 - HX, tileY = r => HY - r - 0.5;
  const hdr = (hex, k) => new THREE.Color(hex).multiplyScalar(k);

  let G = null, host = null, renderer = null, scene = null, camera = null;
  let composer = null, finalPass = null;
  let quality = 'high', vw = 1, vh = 1, baseDist = 36;
  let room = null, keyLight = null, playerLight = null, hemi = null, points = null, dust = null;
  const ringPool = [], zapPool = [];
  const rigs = [], geo = {}, mat = {}, tex = {}, echoMats = [], numTex = new Map(), colorCache = new Map();
  const cam = { x: 0, y: 0, zoom: 1, ready: false, mode: '' };
  const tmpM = new THREE.Matrix4(), tmpC = new THREE.Color();

  function hash(c, r) {
    let h = (Math.imul(c, 374761393) + Math.imul(r, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }

  // ====================== procedural textures ======================
  function canvasTexture(size, draw, srgb) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    draw(c.getContext('2d'), size);
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  }
  function rrect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }

  // One wall tile: a bolted plate. `bump` draws the height map version (white = raised).
  function drawPanel(g, s, bump) {
    g.fillStyle = bump ? '#fff' : '#cdd3e8';
    g.fillRect(0, 0, s, s);
    if (!bump) {
      const gr = g.createLinearGradient(0, 0, 0, s);
      gr.addColorStop(0, 'rgba(255,255,255,0.14)'); gr.addColorStop(1, 'rgba(0,0,12,0.2)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
      for (let k = 0; k < 500; k++) {
        g.fillStyle = `rgba(0,0,20,${Math.random() * 0.05})`;
        g.fillRect(Math.random() * s, Math.random() * s, 2, 2);
      }
    }
    g.strokeStyle = bump ? '#000' : 'rgba(6,10,26,0.95)'; g.lineWidth = s * 0.04; g.strokeRect(0, 0, s, s);
    const m = s * 0.09;
    g.strokeStyle = bump ? '#666' : 'rgba(12,18,42,0.5)'; g.lineWidth = s * 0.016;
    rrect(g, m, m, s - 2 * m, s - 2 * m, s * 0.05); g.stroke();
    if (!bump) {
      g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = s * 0.006;
      rrect(g, m + s * 0.014, m + s * 0.014, s - 2 * m - s * 0.028, s - 2 * m - s * 0.028, s * 0.045); g.stroke();
    }
    for (const [bx, by] of [[0.18, 0.18], [0.82, 0.18], [0.18, 0.82], [0.82, 0.82]]) {
      g.beginPath(); g.arc(bx * s, by * s, s * 0.024, 0, Math.PI * 2);
      g.fillStyle = bump ? '#fff' : '#8992b6'; g.fill();
      g.lineWidth = s * 0.007; g.strokeStyle = bump ? '#333' : 'rgba(8,12,28,0.85)'; g.stroke();
    }
  }

  // Back wall: four large plates per repeat (each two tiles wide), with vents and seams.
  function drawBackWall(g, s, bump) {
    g.fillStyle = bump ? '#fff' : '#aeb6d2';
    g.fillRect(0, 0, s, s);
    if (!bump) for (let k = 0; k < 1400; k++) {
      g.fillStyle = `rgba(0,0,20,${Math.random() * 0.06})`;
      g.fillRect(Math.random() * s, Math.random() * s, 2, 2);
    }
    const cell = s / 2, dark = bump ? '#000' : 'rgba(5,8,20,0.6)', mid = bump ? '#888' : 'rgba(8,12,30,0.3)';
    g.strokeStyle = bump ? '#ddd' : 'rgba(0,0,0,0.05)'; g.lineWidth = 1;
    for (let k = 1; k < 4; k++) {
      g.beginPath(); g.moveTo(k * s / 4, 0); g.lineTo(k * s / 4, s); g.moveTo(0, k * s / 4); g.lineTo(s, k * s / 4); g.stroke();
    }
    for (let py = 0; py < 2; py++) for (let px = 0; px < 2; px++) {
      const x = px * cell, y = py * cell, kind = px + py * 2;
      g.strokeStyle = dark; g.lineWidth = s * 0.014; g.strokeRect(x, y, cell, cell);
      if (kind === 0) {
        g.fillStyle = mid;
        for (let k = 0; k < 4; k++) g.fillRect(x + cell * 0.3, y + cell * (0.36 + k * 0.08), cell * 0.4, cell * 0.028);
      } else if (kind === 3) {
        g.strokeStyle = mid; g.lineWidth = s * 0.008;
        rrect(g, x + cell * 0.14, y + cell * 0.14, cell * 0.72, cell * 0.72, cell * 0.06); g.stroke();
      } else if (kind === 1) {
        g.strokeStyle = mid; g.lineWidth = s * 0.008;
        g.beginPath(); g.moveTo(x + cell * 0.1, y + cell * 0.3); g.lineTo(x + cell * 0.9, y + cell * 0.3);
        g.moveTo(x + cell * 0.1, y + cell * 0.7); g.lineTo(x + cell * 0.9, y + cell * 0.7); g.stroke();
      } else {
        g.fillStyle = mid; g.fillRect(x + cell * 0.12, y + cell * 0.12, cell * 0.2, cell * 0.07);
      }
    }
  }

  function initTextures() {
    tex.panel = canvasTexture(256, (g, s) => drawPanel(g, s, false), true);
    tex.panelBump = canvasTexture(256, (g, s) => drawPanel(g, s, true), false);
    tex.wall = canvasTexture(512, (g, s) => drawBackWall(g, s, false), true);
    tex.wallBump = canvasTexture(512, (g, s) => drawBackWall(g, s, true), false);
    tex.glow = canvasTexture(128, (g, s) => {
      const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)');
      gr.addColorStop(0.6, 'rgba(255,255,255,0.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
    }, true);
    for (const t of [tex.wall, tex.wallBump]) t.repeat.set((COLS + 16) / 4, (ROWS + 12) / 4);
    // a cone of light widening downward, for the ceiling lamps
    tex.shaft = canvasTexture(256, (g, s) => {
      for (let y = 0; y < s; y++) {
        const k = y / s, half = s * (0.08 + 0.42 * k), a = Math.pow(1 - k, 1.6);
        const gr = g.createLinearGradient(s / 2 - half, 0, s / 2 + half, 0);
        gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, `rgba(255,255,255,${a})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.fillRect(0, y, s, 1);
      }
    }, true);
    tex.haze = canvasTexture(64, (g, s) => {
      const gr = g.createLinearGradient(0, 0, 0, s);
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(255,255,255,1)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
    }, true);
    // upward chevron that floats above springs
    tex.chevron = canvasTexture(64, (g, s) => {
      g.strokeStyle = '#fff'; g.lineWidth = 9; g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(12, 42); g.lineTo(32, 22); g.lineTo(52, 42); g.stroke();
    }, true);
    for (const t of [tex.shaft, tex.haze, tex.glow, tex.chevron]) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  }

  function numberTexture(n) {
    if (numTex.has(n)) return numTex.get(n);
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.font = '700 44px "Chakra Petch", system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#fff';
    g.fillText(String(n), 32, 35);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    numTex.set(n, t);
    return t;
  }

  // Huge room number painted on the back wall.
  function decalTexture(num, name) {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 512;
    const g = c.getContext('2d');
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '900 340px Orbitron, system-ui, sans-serif';
    g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillText(num, 512, 205);
    g.lineWidth = 5; g.strokeStyle = '#fff'; g.strokeText(num, 512, 205);
    g.font = '700 56px "Chakra Petch", system-ui, sans-serif';
    if ('letterSpacing' in g) g.letterSpacing = '20px';
    g.fillStyle = '#fff'; g.fillText(name, 522, 440);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  // ====================== shared geometry and materials ======================
  const TONE = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';

  function fieldMaterial(hex) {
    return new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(hex) }, uTime: { value: 0 }, uAlpha: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 uColor; uniform float uTime; uniform float uAlpha; varying vec2 vUv;
        void main(){
          float bars = pow(0.5 + 0.5 * sin(vUv.x * 25.0 + uTime * 2.0), 8.0);
          float scan = 0.5 + 0.5 * sin(vUv.y * 30.0 - uTime * 7.0);
          float edge = pow(abs(vUv.x - 0.5) * 2.0, 3.0);
          float a = (0.14 + 0.42 * bars + 0.1 * scan + 0.4 * edge) * uAlpha;
          gl_FragColor = vec4(uColor * (1.1 + 1.4 * bars + 1.0 * edge), a);${TONE}
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
  }

  // Echoes are holograms: bright at glancing angles, with scan lines drifting upward.
  function echoMaterial(i) {
    if (echoMats[i]) return echoMats[i];
    const m = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: echoColor(i) }, uTime: { value: 0 }, uAlpha: { value: 1 } },
      vertexShader: `varying vec3 vN; varying vec3 vV; varying float vY;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vY = position.y;
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uColor; uniform float uTime; uniform float uAlpha; varying vec3 vN; varying vec3 vV; varying float vY;
        void main(){
          float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.5);
          float scan = 0.8 + 0.2 * sin(vY * 46.0 - uTime * 5.0);
          gl_FragColor = vec4(uColor * (0.5 + 1.5 * f) * scan, uAlpha * (0.4 + 0.6 * f));${TONE}
        }`,
      transparent: true, depthWrite: false,
    });
    echoMats[i] = m;
    return m;
  }

  // Phase gates are sheets of light. The pattern is drawn in world space, so neighbouring tiles join up.
  // kind 0 = ghost gate (drifting hatching), kind 1 = live gate (a lattice of dots).
  function gateMaterial(hex, kind) {
    return new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(hex) }, uTime: { value: 0 }, uKind: { value: kind } },
      vertexShader: `varying vec3 vW;
        void main(){
          vec4 p = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            p = instanceMatrix * p;
          #endif
          vec4 wp = modelMatrix * p; vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: `uniform vec3 uColor; uniform float uTime; uniform float uKind; varying vec3 vW;
        void main(){
          vec2 q = vec2(vW.x, vW.y + vW.z * 0.6);
          float a;
          if (uKind < 0.5) { float h = 0.5 + 0.5 * sin((q.x + q.y) * 16.0 - uTime * 2.2); a = 0.10 + 0.5 * pow(h, 6.0); }
          else { vec2 g = fract(q * 3.0) - 0.5; float d = smoothstep(0.27, 0.10, length(g)); a = 0.08 + 0.5 * d * (0.7 + 0.3 * sin(uTime * 3.0 + q.x * 2.0)); }
          float depth = mix(0.35, 1.0, smoothstep(${ZB.toFixed(2)}, ${ZF.toFixed(2)}, vW.z));
          gl_FragColor = vec4(uColor * (1.0 + 1.3 * a), a * depth);${TONE}
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
  }

  // A sentinel's reach: a faint disc with a dashed rim and a radar sweep. While it recharges the rim
  // goes cold and relights clockwise, so the time left can be read at a glance.
  function zoneMaterial() {
    return new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(COLOR.sentinel) }, uTime: { value: 0 }, uCool: { value: 0 }, uProgress: { value: 0 }, uLock: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 uColor; uniform float uTime, uCool, uProgress, uLock; varying vec2 vUv;
        void main(){
          vec2 p = (vUv - 0.5) * 2.0; float r = length(p);
          if (r > 1.0) discard;
          float ang = atan(p.y, p.x) / 6.2832 + 0.5;
          float rim = smoothstep(0.958, 0.976, r);
          float dash = 0.5 + 0.5 * step(0.5, fract(ang * 36.0 + uTime * 0.25));
          float sweep = pow(fract(ang - uTime * 0.22), 10.0) * smoothstep(0.05, 0.5, r);
          float fill = 0.028 + 0.05 * r * r;
          float hot = fill * (1.0 + 2.2 * uLock) + rim * dash * (0.55 + 0.35 * uLock) + sweep * 0.12;
          float lit = step(fract(0.75 - ang), uProgress);
          float cold = fill * 0.5 + rim * (0.12 + 0.6 * lit);
          gl_FragColor = vec4(uColor * (1.0 + rim * 0.7), mix(hot, cold, uCool));${TONE}
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
  }

  function echoColor(i) {
    return new THREE.Color().setHSL(G.echoHue(i) / 360, 0.95, 0.72, THREE.SRGBColorSpace);
  }

  function initShared() {
    geo.box = new THREE.BoxGeometry(1, 1, 1);
    geo.block = new THREE.BoxGeometry(1, 1, DEPTH);
    geo.body = new THREE.RoundedBoxGeometry(BODY_W, BH, BD, 4, 0.12);
    geo.eye = new THREE.BoxGeometry(0.075, 0.2, 0.03);
    geo.cone = new THREE.ConeGeometry(0.15, 0.5, 6);
    geo.cyl = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
    geo.torus = new THREE.TorusGeometry(0.5, 0.028, 8, 56);
    geo.coil = new THREE.TorusGeometry(0.24, 0.045, 6, 20);
    geo.ring = new THREE.RingGeometry(0.86, 1, 48);
    geo.disc = new THREE.CircleGeometry(0.5, 32);
    geo.plane = new THREE.PlaneGeometry(1, 1);
    geo.gem = new THREE.OctahedronGeometry(0.2);
    geo.sphere = new THREE.SphereGeometry(1, 24, 16);
    geo.sentRing = new THREE.TorusGeometry(0.42, 0.04, 10, 44);

    mat.block = new THREE.MeshStandardMaterial({ map: tex.panel, bumpMap: tex.panelBump, bumpScale: 1.5, metalness: 0.35, roughness: 0.5 });
    mat.back = new THREE.MeshStandardMaterial({ color: 0x232b50, map: tex.wall, bumpMap: tex.wallBump, bumpScale: 1.0, metalness: 0.2, roughness: 0.75 });
    mat.trim = new THREE.MeshBasicMaterial({ color: hdr(COLOR.trim, 1.3) });
    mat.metal = new THREE.MeshStandardMaterial({ color: 0x1b2242, metalness: 0.7, roughness: 0.35 });
    // The player is self-lit with its own simple shading, so nearby lights can never wash it out.
    mat.live = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(COLOR.live) } },
      vertexShader: `varying vec3 vN; varying vec3 vW; varying vec3 vV;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal);
          vW = normalize(mat3(modelMatrix) * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uColor; varying vec3 vN; varying vec3 vW; varying vec3 vV;
        void main(){
          vec3 w = normalize(vW);
          float rim = pow(1.0 - max(dot(normalize(vN), normalize(vV)), 0.0), 2.2);
          vec3 col = uColor * (0.5 + 0.38 * (0.5 + 0.5 * w.y) + 0.14 * (0.5 - 0.5 * w.x)) + vec3(0.7, 1.0, 1.0) * rim * 0.45;
          gl_FragColor = vec4(col, 1.0);${TONE}
        }`,
    });
    mat.eyeDark = new THREE.MeshBasicMaterial({ color: 0x04121c });
    mat.eyeLight = new THREE.MeshBasicMaterial({ color: hdr(0xffffff, 1.5), transparent: true, opacity: 0.9, depthWrite: false });
    mat.coil = new THREE.MeshStandardMaterial({ color: 0x6f7d3a, emissive: COLOR.spring, emissiveIntensity: 0.3, metalness: 0.6, roughness: 0.35 });
    mat.lamp = new THREE.MeshBasicMaterial({ color: hdr(0xbfd4ff, 1.5) });
    mat.shaft = new THREE.MeshBasicMaterial({ map: tex.shaft, color: hdr(0x6f8fff, 0.5), transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });
    mat.haze = new THREE.MeshBasicMaterial({ map: tex.haze, color: hdr(0x2c49c8, 0.5), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
    mat.key = new THREE.MeshStandardMaterial({ color: 0x3a3010, emissive: COLOR.key, emissiveIntensity: 1.5, metalness: 0.3, roughness: 0.25, flatShading: true });
    mat.sentShell = new THREE.MeshStandardMaterial({ color: 0x0b0e1c, metalness: 0.85, roughness: 0.22 });
    mat.sentRing = new THREE.MeshStandardMaterial({ color: 0x8892b4, metalness: 0.9, roughness: 0.25 });
    mat.spike = new THREE.MeshStandardMaterial({ color: 0x40101c, emissive: 0xff2244, emissiveIntensity: 0.6, metalness: 0.5, roughness: 0.35 });
  }

  // ====================== particles ======================
  const MAXP = 1400, DUST = 240;
  function pointsMaterial() {
    return new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 600 } },
      vertexShader: `attribute vec3 aColor; attribute float aSize; attribute float aAlpha; uniform float uScale; varying vec3 vC; varying float vA;
        void main(){ vC = aColor; vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec3 vC; varying float vA;
        void main(){ float a = smoothstep(0.5, 0.12, length(gl_PointCoord - 0.5)) * vA; if (a < 0.004) discard;
          gl_FragColor = vec4(vC, a);${TONE} }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
  }
  function makePoints(count) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(count), 1));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(count), 1));
    const p = new THREE.Points(g, mat.points);
    p.frustumCulled = false;
    return p;
  }
  function initParticles() {
    mat.points = pointsMaterial();
    points = makePoints(MAXP);
    points.geometry.setDrawRange(0, 0);
    scene.add(points);

    dust = makePoints(DUST);
    const pos = dust.geometry.attributes.position.array, col = dust.geometry.attributes.aColor.array;
    const size = dust.geometry.attributes.aSize.array, alpha = dust.geometry.attributes.aAlpha.array;
    dust.userData.speed = new Float32Array(DUST);
    for (let k = 0; k < DUST; k++) {
      pos[k * 3] = (Math.random() - 0.5) * 36; pos[k * 3 + 1] = (Math.random() - 0.5) * 20; pos[k * 3 + 2] = ZB + 0.2 + Math.random() * 5;
      col[k * 3] = 0.45; col[k * 3 + 1] = 0.6; col[k * 3 + 2] = 1.0;
      size[k] = 0.05 + Math.random() * 0.09; alpha[k] = 0.12 + Math.random() * 0.3;
      dust.userData.speed[k] = 0.08 + Math.random() * 0.25;
    }
    scene.add(dust);
  }

  function linearColor(css) {
    let c = colorCache.get(css);
    if (!c) { c = new THREE.Color(css); colorCache.set(css, c); }
    return c;
  }

  function updateParticles(dt) {
    const list = G.particles, n = Math.min(list.length, MAXP);
    const g = points.geometry, pos = g.attributes.position.array, col = g.attributes.aColor.array;
    const size = g.attributes.aSize.array, alpha = g.attributes.aAlpha.array;
    for (let k = 0; k < n; k++) {
      const p = list[k], c = linearColor(p.color), fade = 1 - p.life / p.max;
      pos[k * 3] = p.x / TILE - HX; pos[k * 3 + 1] = HY - p.y / TILE; pos[k * 3 + 2] = p.z;
      col[k * 3] = c.r * 1.7; col[k * 3 + 1] = c.g * 1.7; col[k * 3 + 2] = c.b * 1.7;
      size[k] = p.size / TILE * 4.2; alpha[k] = Math.min(1, fade * 1.6);
    }
    g.setDrawRange(0, n);
    for (const key of ['position', 'aColor', 'aSize', 'aAlpha']) g.attributes[key].needsUpdate = true;

    const dp = dust.geometry.attributes.position.array, sp = dust.userData.speed, step = dt / 1000;
    for (let k = 0; k < DUST; k++) {
      dp[k * 3 + 1] += sp[k] * step;
      dp[k * 3] += Math.sin(dp[k * 3 + 1] * 0.7 + k) * 0.02 * step * 10;
      if (dp[k * 3 + 1] > 10) { dp[k * 3 + 1] = -10; dp[k * 3] = (Math.random() - 0.5) * 36; }
    }
    dust.geometry.attributes.position.needsUpdate = true;
  }

  function updateRings() {
    const list = G.rings;
    while (ringPool.length < list.length && ringPool.length < 24) {
      const m = new THREE.Mesh(geo.ring, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      scene.add(m);
      ringPool.push(m);
    }
    for (let k = 0; k < ringPool.length; k++) {
      const m = ringPool[k], r = list[k];
      m.visible = !!r;
      if (!r) continue;
      const u = r.life / r.max, ease = 1 - (1 - u) * (1 - u), rad = (r.r0 + (r.r1 - r.r0) * ease) / TILE;
      m.position.set(r.x / TILE - HX, HY - r.y / TILE + (r.flat ? 0.03 : 0), r.flat ? 0 : 0.3);
      m.rotation.x = r.flat ? -Math.PI / 2 : 0;
      m.scale.set(rad, r.flat ? rad * 0.24 : rad, 1);
      m.material.color.copy(linearColor(r.color)).multiplyScalar(1.5);
      m.material.opacity = (1 - u) * 0.9;
    }
  }

  // ====================== room construction ======================
  function disposeRoom() {
    scene.remove(room.group);
    room.group.traverse(o => {
      if (o.isInstancedMesh) o.dispose();
      if (o.userData.ownGeometry) o.geometry.dispose();
      if (o.userData.ownMaterial) { if (o.material.map && o.userData.ownMap) o.material.map.dispose(); o.material.dispose(); }
      if (o.isLight && o.dispose) o.dispose();
    });
    room = null;
  }

  function own(mesh, flags) {
    Object.assign(mesh.userData, flags);
    return mesh;
  }

  function applyTheme(th) {
    mat.trim.color.copy(hdr(th.trim, 1.3));
    mat.back.color.set(th.back);
    mat.lamp.color.copy(hdr(th.strip, 1.5));
    mat.shaft.color.copy(hdr(th.shaft, 0.5));
    mat.haze.color.copy(hdr(th.haze, 0.5));
    hemi.color.set(th.sky);
    hemi.groundColor.set(th.ground);
    const col = dust.geometry.attributes.aColor.array;
    for (let k = 0; k < DUST; k++) { col[k * 3] = th.dust[0]; col[k * 3 + 1] = th.dust[1]; col[k * 3 + 2] = th.dust[2]; }
    dust.geometry.attributes.aColor.needsUpdate = true;
  }

  function addBlocks(g, th) {
    const isWall = (c, r) => c < 0 || r < 0 || c >= COLS || r >= ROWS || g[r][c] === '#';
    const PX = 6, PT = 3, PB = 4, cells = [];
    for (let r = -PT; r < ROWS + PB; r++) for (let c = -PX; c < COLS + PX; c++) if (isWall(c, r)) cells.push([c, r]);
    const blocks = new THREE.InstancedMesh(geo.block, mat.block, cells.length);
    cells.forEach(([c, r], i) => {
      const inside = c >= 0 && c < COLS && r >= 0 && r < ROWS, h = hash(c, r);
      // blocks outside the room sit at slightly different depths so the surround reads as heavy machinery
      tmpM.makeTranslation(tileX(c), tileY(r), ZC + (inside ? 0 : (h - 0.6) * 0.5));
      blocks.setMatrixAt(i, tmpM);
      tmpC.setHSL((th.hue + (h - 0.5) * 0.025 + 1) % 1, th.sat, (inside ? th.lum : th.lum * 0.56) + (h - 0.5) * 0.05, THREE.SRGBColorSpace);
      blocks.setColorAt(i, tmpC);
    });
    blocks.castShadow = true; blocks.receiveShadow = true;
    room.group.add(blocks);

    // glowing strips along every exposed front edge
    const T = 0.05, strips = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (g[r][c] !== '#') continue;
      const x = tileX(c), y = tileY(r);
      if (!isWall(c, r - 1)) strips.push([x, y + 0.5, 1 + T, T, T]);
      if (!isWall(c, r + 1)) strips.push([x, y - 0.5, 1 + T, T, T]);
      if (!isWall(c - 1, r)) strips.push([x - 0.5, y, T, 1 + T, T]);
      if (!isWall(c + 1, r)) strips.push([x + 0.5, y, T, 1 + T, T]);
    }
    const trim = new THREE.InstancedMesh(geo.box, mat.trim, strips.length);
    strips.forEach(([x, y, sx, sy, sz], i) => {
      tmpM.makeScale(sx, sy, sz).setPosition(x, y, ZF);
      trim.setMatrixAt(i, tmpM);
    });
    room.group.add(trim);

    const back = new THREE.Mesh(new THREE.PlaneGeometry(COLS + 16, ROWS + 12), mat.back);
    back.position.z = ZB;
    back.receiveShadow = true;
    room.group.add(own(back, { ownGeometry: true }));
  }

  // Ceiling lamps: a fixture, a soft cone of light and a real light, wherever the ceiling is clear.
  function addLamps(g, th) {
    const taken = new Set();
    for (const want of [5, 12, 19, 25]) {
      const c = [0, 1, -1, 2, -2].map(d => want + d).find(k => !taken.has(k) && [1, 2, 3].every(r => g[r][k] === '.'));
      if (c === undefined) continue;
      taken.add(c);
      const x = tileX(c), top = HY - 1, z = -0.55;
      const housing = new THREE.Mesh(geo.box, mat.metal);
      housing.scale.set(1.3, 0.12, 0.6); housing.position.set(x, top - 0.06, z);
      const strip = new THREE.Mesh(geo.box, mat.lamp);
      strip.scale.set(1.05, 0.04, 0.34); strip.position.set(x, top - 0.14, z);
      const shaft = new THREE.Mesh(geo.plane, mat.shaft);
      shaft.scale.set(6.5, 10, 1); shaft.position.set(x, top - 0.14 - 5, z);
      const light = new THREE.PointLight(th.lamp, 9, 11, 2);
      light.position.set(x, top - 1.3, 0.3);
      room.group.add(housing, strip, shaft, light);
      room.lamps.push(light);
    }
    const haze = new THREE.Mesh(geo.plane, mat.haze);
    haze.scale.set(COLS, 5.5, 1); haze.position.set(0, -HY + 1 + 2.75, ZB + 0.06);
    room.group.add(haze);
  }

  function addDecal(th) {
    const s = G.session;
    const m = new THREE.MeshBasicMaterial({
      map: decalTexture(String(s.idx + 1).padStart(2, '0'), s.def.name), color: hdr(th.decal, 0.34),
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(9, 4.5), m);
    mesh.position.set(0, 2.4, ZB + 0.03);
    room.decal = own(mesh, { ownGeometry: true, ownMaterial: true, ownMap: true });
    room.group.add(mesh);
  }

  function addPlates(w) {
    for (const p of w.plates) {
      const x = tileX(p.c), floor = HY - (p.r + 1), hex = COLOR[p.id];
      const base = new THREE.Mesh(geo.box, mat.metal);
      base.scale.set(0.96, 0.05, 1.0); base.position.set(x, floor + 0.025, -0.15);
      const pad = own(new THREE.Mesh(geo.box, new THREE.MeshStandardMaterial({ color: 0x18181f, emissive: hex, emissiveIntensity: 0.9, roughness: 0.4 })), { ownMaterial: true });
      pad.position.set(x, floor, -0.15);
      const light = new THREE.PointLight(hex, 0, 7, 2);
      light.position.set(x, floor + 0.7, 0.7);
      room.group.add(base, pad, light);
      room.plates.push({ src: p, pad, light, floor, v: 0 });
    }
  }

  function addDoors(w) {
    for (const d of Object.values(w.doors)) {
      const c = d.cells[0].c, r0 = Math.min(...d.cells.map(k => k.r)), r1 = Math.max(...d.cells.map(k => k.r));
      const x = tileX(c), top = HY - r0, bottom = HY - (r1 + 1), h = top - bottom, hex = COLOR[d.id];
      const field = own(new THREE.Mesh(geo.box, fieldMaterial(hex)), { ownMaterial: true });
      const cap = new THREE.Mesh(geo.box, mat.metal);
      cap.scale.set(0.8, 0.14, DEPTH - 0.1); cap.position.set(x, top - 0.07, ZC);
      const lens = own(new THREE.Mesh(geo.box, new THREE.MeshBasicMaterial({ color: hdr(hex, 1.6) })), { ownMaterial: true });
      lens.scale.set(0.5, 0.04, DEPTH - 0.4); lens.position.set(x, top - 0.16, ZC);
      const sill = own(new THREE.Mesh(geo.box, new THREE.MeshBasicMaterial({ color: hdr(hex, 1.2) })), { ownMaterial: true });
      sill.scale.set(0.08, 0.02, DEPTH - 0.4); sill.position.set(x, bottom + 0.01, ZC);
      const light = new THREE.PointLight(hex, 0, 7, 2);
      light.position.set(x, bottom + h / 2, 0.9);
      room.group.add(field, cap, lens, sill, light);
      room.doors.push({ src: d, field, light, x, top, h });
    }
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

  function addBeams(g) {
    for (const s of beamRuns(g)) {
      const timed = s.ch === '!' || s.ch === ':';
      const hex = timed ? COLOR.laser : COLOR[PLATE_OF[s.ch]];
      const x = tileX(s.c), top = HY - s.r0, bottom = HY - (s.r1 + 1), h = top - bottom, mid = bottom + h / 2;
      const hot = hdr(hex, 2.4).lerp(new THREE.Color(3, 3, 3), 0.35);
      const core = own(new THREE.Mesh(geo.cyl, new THREE.MeshBasicMaterial({ color: hot })), { ownMaterial: true });
      core.scale.set(0.032, h, 0.032); core.position.set(x, mid, 0);
      const haloMat = new THREE.MeshBasicMaterial({ color: hdr(hex, 1.1), transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false });
      const halo = own(new THREE.Mesh(geo.cyl, haloMat), { ownMaterial: true });
      halo.scale.set(0.11, h, 0.11); halo.position.set(x, mid, 0);
      const sheetMat = new THREE.MeshBasicMaterial({ color: hdr(hex, 1.0), transparent: true, opacity: 0.045, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const sheet = own(new THREE.Mesh(geo.plane, sheetMat), { ownMaterial: true });
      sheet.rotation.y = Math.PI / 2; sheet.scale.set(DEPTH - 0.3, h, 1); sheet.position.set(x, mid, ZC);

      const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, bottom, 0), new THREE.Vector3(x, top, 0)]);
      const idle = own(new THREE.Line(lineGeo, new THREE.LineDashedMaterial({ color: hex, dashSize: 0.12, gapSize: 0.22, transparent: true, opacity: 0.3 })), { ownGeometry: true, ownMaterial: true });
      idle.computeLineDistances();

      const lensMat = new THREE.MeshBasicMaterial({ color: hdr(hex, 1.5) });
      for (const [y, dir] of [[top, -1], [bottom, 1]]) {
        const housing = new THREE.Mesh(geo.box, mat.metal);
        housing.scale.set(0.52, 0.16, DEPTH - 0.2); housing.position.set(x, y + dir * 0.08, ZC);
        const lens = new THREE.Mesh(geo.box, lensMat);
        lens.scale.set(0.16, 0.04, 0.6); lens.position.set(x, y + dir * 0.17, 0);
        room.group.add(housing, lens);
      }
      const light = new THREE.PointLight(hex, 0, 9, 2);
      light.position.set(x, mid, 0.9);
      room.group.add(core, halo, sheet, idle, light);
      room.group.userData.lensMats = (room.group.userData.lensMats || []).concat(lensMat);
      room.beams.push({ ch: s.ch, timed, id: timed ? null : PLATE_OF[s.ch], core, halo, sheet, idle, light, h, power: 0 });
    }
  }

  function addSpikes(g) {
    const cells = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (g[r][c] === '^') cells.push([c, r]);
    if (!cells.length) return;
    const mesh = new THREE.InstancedMesh(geo.cone, mat.spike, cells.length * 9);
    let i = 0;
    for (const [c, r] of cells) {
      const x = tileX(c), floor = HY - (r + 1);
      for (const dx of [-0.31, 0, 0.31]) for (const dz of [-0.62, -0.2, 0.2]) {
        tmpM.makeRotationY(hash(c * 7 + i, r) * 6).setPosition(x + dx, floor + 0.25, dz);
        mesh.setMatrixAt(i++, tmpM);
      }
    }
    mesh.castShadow = true;
    room.group.add(mesh);
  }

  function addSprings(g) {
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (g[r][c] !== '=') continue;
      const x = tileX(c), floor = HY - (r + 1);
      const base = new THREE.Mesh(geo.box, mat.metal);
      base.scale.set(0.8, 0.05, 0.72); base.position.set(x, floor + 0.025, -0.08);
      const coils = [0, 1, 2].map(() => {
        const m = new THREE.Mesh(geo.coil, mat.coil);
        m.rotation.x = Math.PI / 2; m.position.set(x, floor, -0.08);
        return m;
      });
      const pad = own(new THREE.Mesh(geo.box, new THREE.MeshStandardMaterial({ color: 0x20260c, emissive: COLOR.spring, emissiveIntensity: 1.0, roughness: 0.4 })), { ownMaterial: true });
      pad.scale.set(0.78, 0.07, 0.7);
      pad.castShadow = true;
      const arrows = [0, 1].map(() => {
        const m = own(new THREE.Mesh(geo.plane, new THREE.MeshBasicMaterial({ map: tex.chevron, color: hdr(COLOR.spring, 1.2), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })), { ownMaterial: true });
        m.scale.set(0.62, 0.62, 1);
        return m;
      });
      room.group.add(base, pad, ...coils, ...arrows);
      room.springs.push({ key: c + ',' + r, x, floor, coils, pad, arrows });
    }
  }

  function addPortal(w) {
    const group = new THREE.Group();
    group.position.set(tileX(w.exit.c), tileY(w.exit.r) + 0.02, 0.05);
    group.scale.set(1, 1.15, 1);
    const ringMat = new THREE.MeshBasicMaterial({ color: hdr(COLOR.portal, 1.9) });
    const rings = [1, 0.8, 0.6].map(s => {
      const m = new THREE.Mesh(geo.torus, ringMat);
      m.scale.setScalar(s);
      group.add(m);
      return m;
    });
    const discMat = new THREE.MeshBasicMaterial({ map: tex.glow, color: hdr(COLOR.portal, 1.3), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const disc = new THREE.Mesh(geo.disc, discMat);
    disc.scale.setScalar(1.7);
    group.add(disc);
    const light = new THREE.PointLight(COLOR.portal, 14, 9, 2);
    light.position.set(0, 0.1, 0.9);
    group.add(light);
    room.group.add(group);
    room.group.userData.portalMats = [ringMat, discMat];
    room.portal = { group, rings, disc, light, ringMat, discMat, open: w.keysLeft ? 0 : 1, spin: 0 };
  }

  function addKeys(w) {
    for (const k of w.keys) {
      const group = new THREE.Group();
      const gem = new THREE.Mesh(geo.gem, mat.key);
      gem.scale.set(1, 1.45, 1);
      const glow = own(new THREE.Mesh(geo.disc, new THREE.MeshBasicMaterial({ map: tex.glow, color: hdr(COLOR.key, 0.8), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })), { ownMaterial: true });
      glow.scale.setScalar(1.5); glow.position.z = -0.22;
      const light = new THREE.PointLight(COLOR.key, 5, 5, 2);
      light.position.z = 0.7;
      group.add(gem, glow, light);
      room.group.add(group);
      room.keys.push({ src: k, group, gem, glow, light, x: tileX(k.c), y: tileY(k.r), v: 1 });
    }
  }

  // Gates: a shell of light panes around every run of gate tiles, plus a bright frame along the front edges.
  function addGates(g) {
    const qTop = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    const qSide = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const q0 = new THREE.Quaternion(), v = (x, y, z) => new THREE.Vector3(x, y, z);
    const zb = ZB + 0.3, zf = ZF - 0.02, zm = (zb + zf) / 2, zd = zf - zb, T = 0.05;
    for (const [ch, hex, kind] of [['G', COLOR.ghost, 0], ['Y', COLOR.live, 1]]) {
      const cells = [];
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (g[r][c] === ch) cells.push([c, r]);
      if (!cells.length) continue;
      const open = (c, r) => c >= 0 && r >= 0 && c < COLS && r < ROWS && g[r][c] !== ch && g[r][c] !== '#';
      const panes = [], strips = [];
      for (const [c, r] of cells) {
        const x = tileX(c), y = tileY(r);
        panes.push(new THREE.Matrix4().compose(v(x, y, zf), q0, v(1, 1, 1)), new THREE.Matrix4().compose(v(x, y, zb), q0, v(1, 1, 1)));
        for (const [dc, dr] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
          if (!open(c + dc, r + dr)) continue;
          if (dc === 0) {
            panes.push(new THREE.Matrix4().compose(v(x, y - dr * 0.5, zm), qTop, v(1, zd, 1)));
            strips.push([x, y - dr * 0.5, 1 + T, T]);
          } else {
            panes.push(new THREE.Matrix4().compose(v(x + dc * 0.5, y, zm), qSide, v(zd, 1, 1)));
            strips.push([x + dc * 0.5, y, T, 1 + T]);
          }
        }
      }
      const sheet = new THREE.InstancedMesh(geo.plane, gateMaterial(hex, kind), panes.length);
      panes.forEach((m, i) => sheet.setMatrixAt(i, m));
      sheet.renderOrder = 3;
      room.group.add(own(sheet, { ownMaterial: true }));
      room.gates.push(sheet.material);
      if (strips.length) {
        const frame = new THREE.InstancedMesh(geo.box, new THREE.MeshBasicMaterial({ color: hdr(hex, 1.2) }), strips.length);
        strips.forEach(([x, y, sx, sy], i) => { tmpM.makeScale(sx, sy, T).setPosition(x, y, ZF); frame.setMatrixAt(i, tmpM); });
        room.group.add(own(frame, { ownMaterial: true }));
      }
    }
  }

  function addSentinels(w) {
    const R = SENT_RANGE / TILE;
    for (const s of w.sentinels) {
      const x = tileX(s.c), y = tileY(s.r);
      const zone = own(new THREE.Mesh(geo.plane, zoneMaterial()), { ownMaterial: true });
      zone.scale.set(R * 2, R * 2, 1); zone.position.set(x, y, 0.03); zone.renderOrder = 1;
      const eye = new THREE.Group();
      eye.position.set(x, y, -0.3);
      const shell = new THREE.Mesh(geo.sphere, mat.sentShell);
      shell.scale.setScalar(0.37);
      const ringA = new THREE.Mesh(geo.sentRing, mat.sentRing), ringB = new THREE.Mesh(geo.sentRing, mat.sentRing);
      ringA.scale.setScalar(1.2); ringB.scale.setScalar(1.5);
      const irisMat = new THREE.MeshBasicMaterial({ color: hdr(COLOR.sentinel, 2.2) });
      const iris = own(new THREE.Mesh(geo.disc, irisMat), { ownMaterial: true });
      iris.scale.setScalar(0.44);
      const pupil = new THREE.Mesh(geo.disc, mat.eyeDark);
      pupil.scale.setScalar(0.17);
      const glowMat = new THREE.MeshBasicMaterial({ map: tex.glow, color: hdr(COLOR.sentinel, 1.0), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
      const glow = own(new THREE.Mesh(geo.disc, glowMat), { ownMaterial: true });
      glow.scale.setScalar(2.6); glow.position.z = -0.25;
      const light = new THREE.PointLight(COLOR.sentinel, 6, 8, 2);
      light.position.z = 1.0;
      eye.add(shell, ringA, ringB, iris, pupil, glow, light);
      const fx = () => new THREE.MeshBasicMaterial({ color: hdr(COLOR.sentinel, 1.6), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const beam = own(new THREE.Mesh(geo.cyl, fx()), { ownMaterial: true });
      const reticle = own(new THREE.Mesh(geo.ring, fx()), { ownMaterial: true });
      beam.visible = reticle.visible = false;
      room.group.add(zone, eye, beam, reticle);
      room.sentinels.push({ src: s, x, y, zone, iris, pupil, irisMat, glowMat, light, beam, reticle, ringA, ringB, lx: 0, ly: 0, heat: 0, cool: 0 });
    }
  }

  function buildRoom() {
    if (room) {
      for (const m of (room.group.userData.lensMats || []).concat(room.group.userData.portalMats || [])) m.dispose();
      disposeRoom();
    }
    const w = G.world, th = THEMES[G.session.def.sector] || THEMES[0];
    room = { group: new THREE.Group(), plates: [], doors: [], beams: [], springs: [], lamps: [], keys: [], gates: [], sentinels: [], portal: null, decal: null };
    scene.add(room.group);
    applyTheme(th);
    addBlocks(w.g, th);
    addLamps(w.g, th);
    if (G.session.kind !== 'attract') addDecal(th);
    addPlates(w);
    addDoors(w);
    addBeams(w.g);
    addSpikes(w.g);
    addSprings(w.g);
    addPortal(w);
    addKeys(w);
    addGates(w.g);
    addSentinels(w);
    for (const l of room.lamps) l.visible = quality === 'high';
    cam.ready = false;
  }

  const colA = new THREE.Color(), colB = new THREE.Color();

  function updateRoom(t, dt) {
    const w = G.world;
    for (const p of room.plates) {
      p.v += ((p.src.pressed ? 1 : 0) - p.v) * 0.3;
      const h = 0.2 - 0.13 * p.v;
      p.pad.scale.set(0.8, h, 0.86);
      p.pad.position.y = p.floor + 0.05 + h / 2;
      p.pad.material.emissiveIntensity = 0.8 + 1.5 * p.v;
      p.light.intensity = 3 + 9 * p.v;
    }
    for (const d of room.doors) {
      // the field hangs from the cap at the top and retracts upward as the door opens
      const closed = 1 - (G.doorVis[d.src.id] || 0), h = Math.max(0.001, (d.h - 0.14) * closed);
      d.field.visible = closed > 0.02;
      d.field.scale.set(0.46, h, DEPTH - 0.4);
      d.field.position.set(d.x, d.top - 0.14 - h / 2, ZC);
      d.field.material.uniforms.uTime.value = t;
      d.field.material.uniforms.uAlpha.value = 0.55 + 0.45 * closed;
      d.light.intensity = 7 * closed;
    }
    for (const b of room.beams) {
      let on, warn = false;
      if (b.timed) {
        const ph = (b.ch === '!' ? G.tick : G.tick + LASER_PERIOD / 2) % LASER_PERIOD;
        on = ph < LASER_ON; warn = !on && ph > LASER_PERIOD - 18 && Math.floor(ph / 3) % 2 === 1;
      } else on = !w.held[b.id];
      b.power += ((on ? 1 : 0) - b.power) * 0.45;
      const flick = 0.85 + Math.random() * 0.3;
      b.core.visible = b.halo.visible = b.sheet.visible = on;
      b.halo.scale.set(0.11 * flick, b.h, 0.11 * flick);
      b.idle.visible = !on;
      b.idle.material.opacity = warn ? 0.9 : 0.28;
      b.light.intensity = 16 * b.power * flick;
    }
    for (const s of room.springs) {
      const v = G.springVis[s.key] || 0, lift = 0.34 + 0.5 * v;
      s.pad.position.set(s.x, s.floor + lift, -0.08);
      s.coils.forEach((c, k) => { c.position.y = s.floor + lift * (k + 1) / 4; });
      s.arrows.forEach((m, k) => {
        const ph = (t * 0.9 + k * 0.5) % 1;
        m.position.set(s.x, s.floor + 0.75 + ph * 0.8, 0.1);
        m.material.opacity = Math.sin(ph * Math.PI) * 0.85;
      });
    }
    // The exit is dull and slow while keys are missing, and flares green when the last one is taken.
    const p = room.portal, pulse = 0.5 + 0.5 * Math.sin(t * 3);
    p.open += ((w.keysLeft ? 0 : 1) - p.open) * 0.14;
    p.spin += dt / 1000 * (0.2 + 0.8 * p.open);
    const o = p.open, sp = p.spin, size = 0.8 + 0.2 * o;
    p.rings[0].rotation.set(sp * 0.9, sp * 0.6, 0);
    p.rings[1].rotation.set(-sp * 1.2, 0, sp * 0.8);
    p.rings[2].rotation.set(0, sp * 1.7, -sp * 1.1);
    p.group.scale.set(size, size * 1.15, size);
    p.disc.scale.setScalar(1.6 + 0.25 * pulse);
    p.ringMat.color.copy(colA.copy(hdr(COLOR.sealed, 0.75))).lerp(colB.copy(hdr(COLOR.portal, 1.9)), o);
    p.discMat.color.copy(colA.copy(hdr(COLOR.sealed, 0.35))).lerp(colB.copy(hdr(COLOR.portal, 1.3)), o);
    p.light.color.set(COLOR.sealed).lerp(colB.set(COLOR.portal), o);
    p.light.intensity = (3 + 9 * o) + 6 * pulse * o;

    for (const k of room.keys) {
      k.v += ((k.src.taken ? 0 : 1) - k.v) * 0.3;
      k.group.visible = k.v > 0.02;
      k.group.position.set(k.x, k.y + Math.sin(t * 2.2 + k.x) * 0.07, 0.05);
      k.group.scale.setScalar(Math.max(k.v, 0.001) * (1 + (1 - k.v) * 1.2));
      k.gem.rotation.y = t * 2 + k.x;
      k.light.intensity = 5 * k.v;
    }
    for (const m of room.gates) m.uniforms.uTime.value = t;
    updateSentinels(t);
  }

  function updateSentinels(t) {
    for (const s of room.sentinels) {
      const src = s.src, u = s.zone.material.uniforms;
      const locking = src.state === SENT_LOCKING, cooling = src.state === SENT_COOLING;
      const target = locking ? G.actors[src.target] : null;
      const prog = locking ? 1 - src.timer / SENT_LOCK : 0;
      s.cool += ((cooling ? 1 : 0) - s.cool) * 0.25;
      s.heat += (prog - s.heat) * 0.5;
      u.uTime.value = t; u.uCool.value = s.cool; u.uLock.value = s.heat;
      u.uProgress.value = cooling ? 1 - src.timer / SENT_COOL : 0;
      u.uColor.value.set(COLOR.sentinel).lerp(colB.set(COLOR.sentinelCool), s.cool);

      let lx = Math.sin(t * 0.9 + s.x) * 0.09, ly = Math.sin(t * 1.4 + s.x) * 0.03 - 0.03, tx = 0, ty = 0;
      const seen = !!target && target.alive;
      if (seen) {
        const p = G.displayPos(src.target);
        tx = (p.x + AW / 2) / TILE - HX; ty = HY - (p.y + AH / 2) / TILE;
        const d = Math.hypot(tx - s.x, ty - s.y) || 1;
        lx = (tx - s.x) / d * 0.11; ly = (ty - s.y) / d * 0.11;
      } else if (cooling) { lx = 0; ly = -0.09; }
      s.lx += (lx - s.lx) * 0.3; s.ly += (ly - s.ly) * 0.3;
      s.iris.position.set(s.lx, s.ly, 0.37);
      s.pupil.position.set(s.lx * 1.3, s.ly * 1.3, 0.38);
      s.irisMat.color.copy(colA.copy(hdr(COLOR.sentinel, 2.2 + 2 * s.heat))).lerp(colB.copy(hdr(COLOR.sentinelCool, 0.5)), s.cool);
      s.glowMat.opacity = (0.5 + 0.5 * s.heat) * (1 - 0.8 * s.cool);
      s.light.intensity = (6 + 16 * s.heat) * (1 - 0.85 * s.cool);
      const spin = t * (1 - 0.7 * s.cool);
      s.ringA.rotation.set(spin * 0.7, spin * 0.5, 0);
      s.ringB.rotation.set(-spin * 0.4, 0.4, spin * 0.9);

      // while locking on: a thin line to the target that thickens, and a closing ring around it
      s.beam.visible = s.reticle.visible = seen;
      if (!seen) continue;
      const len = Math.hypot(tx - s.x, ty - s.y), blink = prog > 0.6 ? 0.6 + 0.4 * Math.sin(t * 40) : 1;
      const wide = 0.012 + 0.03 * prog;
      s.beam.position.set((s.x + tx) / 2, (s.y + ty) / 2, 0.14);
      s.beam.rotation.z = Math.atan2(ty - s.y, tx - s.x) - Math.PI / 2;
      s.beam.scale.set(wide, len, wide);
      s.beam.material.opacity = (0.3 + 0.6 * prog) * blink;
      s.reticle.position.set(tx, ty, 0.34);
      s.reticle.rotation.z = t * 3;
      s.reticle.scale.setScalar(0.85 - 0.4 * prog);
      s.reticle.material.opacity = 0.9 * blink;
    }
  }

  // The shot itself: a white-hot line from the sentinel to where its target stood, gone in a moment.
  function updateZaps() {
    const list = G.zaps;
    while (zapPool.length < Math.min(list.length, 4)) {
      const core = new THREE.Mesh(geo.cyl, new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.2, 3.2) }));
      const halo = new THREE.Mesh(geo.cyl, new THREE.MeshBasicMaterial({ color: hdr(COLOR.sentinel, 1.6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      scene.add(core, halo);
      zapPool.push({ core, halo });
    }
    for (let k = 0; k < zapPool.length; k++) {
      const z = zapPool[k], q = list[k];
      z.core.visible = z.halo.visible = !!q;
      if (!q) continue;
      const u = q.life / q.max, x0 = q.x0 / TILE - HX, y0 = HY - q.y0 / TILE, x1 = q.x1 / TILE - HX, y1 = HY - q.y1 / TILE;
      const len = Math.hypot(x1 - x0, y1 - y0), ang = Math.atan2(y1 - y0, x1 - x0) - Math.PI / 2;
      const wide = (1 - u) * (0.7 + Math.random() * 0.6);
      for (const [m, rad] of [[z.core, 0.035], [z.halo, 0.15]]) {
        m.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0.2);
        m.rotation.z = ang;
        m.scale.set(Math.max(rad * wide, 0.001), len, Math.max(rad * wide, 0.001));
      }
      z.halo.material.opacity = 0.6 * (1 - u);
    }
  }

  // ====================== characters ======================
  function makeRig() {
    const group = new THREE.Group(), inner = new THREE.Group();
    group.add(inner);
    const body = new THREE.Mesh(geo.body, mat.live);
    body.position.y = BH / 2;
    const eyes = [-0.095, 0.095].map(x => {
      const e = new THREE.Mesh(geo.eye, mat.eyeDark);
      e.position.set(x, BH * 0.63, BD / 2 + 0.012);
      inner.add(e);
      return e;
    });
    inner.add(body);
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
    label.scale.set(0.42, 0.42, 1);
    label.position.y = BH + 0.3;
    group.add(label);
    const trail = [];
    for (let k = 0; k < 5; k++) {
      const m = new THREE.Mesh(geo.body, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
      m.visible = false;
      scene.add(m);
      trail.push(m);
    }
    scene.add(group);
    return { group, inner, body, eyes, label, trail, yaw: 0, lean: 0, blink: 1 + Math.random() * 3, kind: null, idx: -1 };
  }

  function styleRig(rig, kind, i) {
    rig.kind = kind; rig.idx = i;
    const live = kind === 'live';
    rig.body.material = live ? mat.live : echoMaterial(i);
    rig.body.castShadow = live;
    rig.body.renderOrder = live ? 2 : 1;
    for (const e of rig.eyes) e.material = live ? mat.eyeDark : mat.eyeLight;
    rig.label.visible = !live;
    const color = live ? hdr(COLOR.live, 0.9) : echoColor(i);
    if (!live) {
      rig.label.material.map = numberTexture(i + 1);
      rig.label.material.color.copy(color).multiplyScalar(1.3);
      rig.label.material.needsUpdate = true;
    }
    for (const m of rig.trail) m.material.color.copy(color);
  }

  function updateActors(t, dt) {
    const actors = G.actors, n = actors.length, live = G.liveIndex();
    const moving = !G.paused && (G.mode === 'run' || G.isReplay());
    while (rigs.length < n) rigs.push(makeRig());
    let lit = null;
    for (let i = 0; i < rigs.length; i++) {
      const rig = rigs[i], a = i < n ? actors[i] : null;
      const show = !!a && a.alive;
      rig.group.visible = show;
      if (!show) { for (const m of rig.trail) m.visible = false; continue; }
      const kind = i === live ? 'live' : 'echo';
      if (rig.kind !== kind || rig.idx !== i) styleRig(rig, kind, i);
      const v = G.vis[i], p = G.displayPos(i);
      const x = (p.x + AW / 2) / TILE - HX, y = HY - (p.y + AH) / TILE, z = kind === 'live' ? 0 : -0.05 - 0.01 * i;
      rig.group.position.set(x, y, z);
      rig.yaw += (a.face * YAW - rig.yaw) * 0.22;
      rig.lean += (-(a.vx / RUN) * 0.1 - rig.lean) * 0.25;
      rig.inner.rotation.set(0, rig.yaw, rig.lean);
      const air = a.ground ? 0 : Math.min(0.14, Math.abs(a.vy) * 0.012);
      const running = moving && a.ground && a.vx !== 0;
      const breathe = a.ground && !running ? Math.sin(t * 2.4 + i) * 0.018 : 0;
      rig.inner.position.y = running ? Math.abs(Math.sin(t * 17 + i)) * 0.05 : 0;
      rig.inner.scale.set(v.sx * (1 - air * 0.6 - breathe * 0.5), v.sy * (1 + air + breathe), v.sx * (1 - air * 0.6 - breathe * 0.5));

      rig.blink -= dt / 1000;
      const closed = rig.blink < 0.11;
      if (rig.blink < 0) rig.blink = 1.5 + Math.random() * 3.5;
      for (const e of rig.eyes) e.scale.y = closed ? 0.12 : 1;

      if (kind === 'echo') rig.body.material.uniforms.uTime.value = t;
      else lit = rig;

      const tr = v.trail;
      for (let k = 0; k < rig.trail.length; k++) {
        const m = rig.trail[k], q = tr[tr.length - 3 - k * 2];
        const far = q && (Math.abs(q.x - p.x) + Math.abs(q.y - p.y)) > 3;
        m.visible = moving && !!far;
        if (!m.visible) continue;
        m.position.set((q.x + AW / 2) / TILE - HX, HY - (q.y + AH) / TILE + BH / 2, z - 0.02 * (k + 1));
        m.rotation.y = rig.yaw;
        m.scale.setScalar(0.94 - k * 0.07);
        m.material.opacity = (kind === 'live' ? 0.2 : 0.12) * (1 - k / rig.trail.length);
      }
    }
    if (lit) {
      playerLight.position.set(lit.group.position.x, lit.group.position.y + BH * 0.6, 1.1);
      playerLight.intensity += (13 - playerLight.intensity) * 0.2;
    } else {
      playerLight.intensity *= 0.85;
    }
    return lit;
  }

  // ====================== camera ======================
  // Play view uses an off-axis ("shifted lens") projection: the camera sits above the room and drifts
  // sideways with the player, but always looks straight ahead. The play plane (z = 0) is therefore
  // drawn exactly, with no tilt, while block faces and the back wall shift around it with depth.
  function playCamera(dt, lit) {
    const k = 1 - Math.exp(-dt / 1000 * 3.2), fxs = G.fx;
    const fx = lit ? lit.group.position.x : room.portal.group.position.x;
    const fy = lit ? lit.group.position.y : room.portal.group.position.y;
    const tx = fx * 0.25, ty = VIEW_CY + LIFT + fy * 0.06, zoom = 1 + 0.14 * fxs.intro - 0.03 * fxs.win;
    if (!cam.ready || cam.mode !== 'play') { cam.x = tx; cam.y = ty; cam.zoom = zoom; cam.ready = true; cam.mode = 'play'; }
    cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k;
    cam.zoom += (zoom - cam.zoom) * (1 - Math.exp(-dt / 1000 * 8));
    const tanH = FIT_W / 2 / PLAY_D * cam.zoom, tanV = tanH / camera.aspect, near = camera.near;
    const sh = fxs.shake * 0.02 / PLAY_D;
    const ox = -cam.x / PLAY_D + (Math.random() - 0.5) * sh, oy = (VIEW_CY - cam.y) / PLAY_D + (Math.random() - 0.5) * sh;
    camera.position.set(cam.x, cam.y, PLAY_D);
    camera.rotation.set(0, 0, 0);
    camera.projectionMatrix.makePerspective(near * (ox - tanH), near * (ox + tanH), near * (oy + tanV), near * (oy - tanV), near, camera.far);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    return tanV;
  }

  // Menus: an ordinary camera, closer and lower, drifting slowly and nudged by the pointer.
  function menuCamera(t, dt) {
    const k = 1 - Math.exp(-dt / 1000 * 2.5);
    const tx = Math.sin(t * 0.21) * 2.4 + G.pointer.x * 1.8, ty = Math.sin(t * 0.33) * 0.6 - G.pointer.y * 1.0 - 1.5;
    if (!cam.ready || cam.mode !== 'menu') { cam.x = tx; cam.y = ty; cam.ready = true; cam.mode = 'menu'; }
    cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k;
    const d = baseDist * 0.8;
    camera.fov = FOV;
    camera.updateProjectionMatrix();
    camera.position.set(cam.x, cam.y + d * Math.sin(0.15), d * Math.cos(0.15));
    camera.lookAt(-3.2, -1.6, 0);
    return Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  }

  function updateCamera(t, dt, lit) {
    const tanV = G.view === 'play' ? playCamera(dt, lit) : menuCamera(t, dt);
    mat.points.uniforms.uScale.value = vh * renderer.getPixelRatio() / (2 * tanV);
  }

  // ====================== post-processing ======================
  const FinalShader = {
    uniforms: {
      tDiffuse: { value: null }, uTime: { value: 0 }, uRewind: { value: 0 }, uFlash: { value: 0 },
      uFlashColor: { value: new THREE.Color(1, 1, 1) }, uAberration: { value: 0.0012 }, uVignette: { value: 0.6 },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime, uRewind, uFlash, uAberration, uVignette; uniform vec3 uFlashColor; varying vec2 vUv;
      void main(){
        vec2 uv = vUv;
        // rewinding time: the picture tears sideways in bands
        float band = step(0.93, fract(uv.y * 9.0 - uTime * 7.0));
        uv.x += uRewind * (sin(uv.y * 120.0 + uTime * 50.0) * 0.002 + band * 0.022);
        vec2 d = (uv - 0.5) * (uAberration + uRewind * 0.014);
        vec3 col = vec3(texture2D(tDiffuse, uv + d).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - d).b);
        float lum = dot(col, vec3(0.3, 0.6, 0.1));
        col = mix(col, lum * vec3(0.55, 0.95, 1.15), uRewind * 0.6);
        float v = smoothstep(1.05, 0.35, length((vUv - 0.5) * vec2(1.25, 1.1)));
        col *= mix(1.0, v, uVignette);
        col += uFlashColor * uFlash;
        gl_FragColor = vec4(col, 1.0);
      }`,
  };

  function buildComposer() {
    if (composer) {
      for (const pass of composer.passes) if (pass.dispose) pass.dispose();   // composer.dispose() frees only its own targets
      composer.dispose(); composer = null; finalPass = null;
    }
    if (quality === 'low') return;
    const pr = renderer.getPixelRatio();
    const rt = new THREE.WebGLRenderTarget(Math.max(2, Math.round(vw * pr)), Math.max(2, Math.round(vh * pr)),
      { type: THREE.HalfFloatType, samples: quality === 'high' ? 4 : 0 });
    composer = new THREE.EffectComposer(renderer, rt);
    composer.addPass(new THREE.RenderPass(scene, camera));
    composer.addPass(new THREE.UnrealBloomPass(new THREE.Vector2(vw, vh), 0.6, 0.7, 0.6));
    finalPass = new THREE.ShaderPass(FinalShader);
    composer.addPass(finalPass);
    composer.addPass(new THREE.OutputPass());
    composer.setSize(vw, vh);
  }

  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    vw = w; vh = h;
    renderer.setSize(w, h);
    if (composer) composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    baseDist = Math.max((COLS + 1) / 2 / (tan * camera.aspect), (ROWS + 1.6) / 2 / tan);
  }

  // 'high': shadows, bloom, anti-aliasing.  'medium': bloom only.  'low': plain render.
  function setQuality(q) {
    quality = q;
    const dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(q === 'high' ? Math.min(dpr, 2) : q === 'medium' ? Math.min(dpr, 1.5) : 1);
    keyLight.castShadow = q === 'high';
    if (room) for (const l of room.lamps) l.visible = q === 'high';
    vw = host.clientWidth || vw; vh = host.clientHeight || vh;
    buildComposer();
    resize();
  }

  // ====================== setup and frame ======================
  function init(hostEl, state) {
    G = state; host = hostEl;
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    host.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x03050b);
    camera = new THREE.PerspectiveCamera(FOV, 1.6, 2, 140);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new THREE.RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.22;
    pmrem.dispose();

    hemi = new THREE.HemisphereLight(0x9fb4ff, 0x0b1026, 0.7);
    scene.add(hemi);
    keyLight = new THREE.DirectionalLight(0xdde6ff, 1.8);
    keyLight.position.set(-10, 15, 19);
    keyLight.target.position.set(0, 0, ZC);
    keyLight.shadow.mapSize.set(2048, 2048);
    const sc = keyLight.shadow.camera;
    sc.left = -22; sc.right = 22; sc.top = 15; sc.bottom = -15; sc.near = 2; sc.far = 60;
    keyLight.shadow.bias = -0.0005; keyLight.shadow.normalBias = 0.04; keyLight.shadow.radius = 3;
    scene.add(keyLight, keyLight.target);
    playerLight = new THREE.PointLight(COLOR.live, 0, 10, 2);
    scene.add(playerLight);

    initTextures();
    initShared();
    initParticles();
    setQuality('high');
    if (window.ResizeObserver) new ResizeObserver(resize).observe(host);
    else addEventListener('resize', resize);

    // text drawn into textures needs the web fonts; redraw once they arrive
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        for (const t of numTex.values()) t.dispose();
        numTex.clear();
        for (const rig of rigs) rig.kind = null;
        if (room && room.decal) {
          room.decal.material.map.dispose();
          const s = G.session;
          room.decal.material.map = decalTexture(String(s.idx + 1).padStart(2, '0'), s.def.name);
          room.decal.material.needsUpdate = true;
        }
      });
    }
  }

  function frame(now, dt) {
    if (!room) return;
    const t = now / 1000;
    updateRoom(t, dt);
    const lit = updateActors(t, dt);
    updateParticles(dt);
    updateRings();
    updateZaps();
    updateCamera(t, dt, lit);
    if (composer) {
      const u = finalPass.uniforms, fxs = G.fx;
      u.uTime.value = t;
      u.uRewind.value = fxs.rewind > 0 && !G.calm ? fxs.rewind / fxs.rewindTotal : 0;
      u.uFlash.value = fxs.flash;
      u.uFlashColor.value.setRGB(fxs.flashColor[0], fxs.flashColor[1], fxs.flashColor[2]);
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  }

  return { kind: '3d', init, buildRoom, frame, resize, setQuality };
})();
