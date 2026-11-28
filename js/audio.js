'use strict';
// Sound effects and generative ambient music, synthesised with the Web Audio API (no audio files).
// Browsers only allow audio after a user gesture, so call Sound.init() from input handlers.
const Sound = (() => {
  let ac = null, sfxBus = null, musicBus = null, padFilter = null, delay = null, noiseBuf = null;
  let t0 = 0, chordCount = 0, nextPluck = 0;
  const state = { sfx: true, music: true };

  const midi = m => 440 * Math.pow(2, (m - 69) / 12);
  // A minor, F, C, G: slow pad chords with a few sparse notes on top. Deliberately has no beat,
  // so it never fights the rhythm of the lasers.
  const CHORDS = [
    { bass: 33, pad: [45, 52, 57, 60, 64], lead: [69, 72, 76, 79, 81, 84] },
    { bass: 29, pad: [41, 48, 57, 60, 65], lead: [69, 72, 77, 79, 81, 84] },
    { bass: 36, pad: [48, 55, 60, 64, 67], lead: [67, 72, 76, 79, 84] },
    { bass: 31, pad: [43, 50, 59, 62, 67], lead: [67, 71, 74, 79, 83] },
  ];
  const CHORD_LEN = 8, MUSIC_LEVEL = 0.7, SFX_LEVEL = 2.2;

  function init() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { ac = new AC(); } catch (err) { ac = null; return; }

    const master = ac.createGain();
    master.gain.value = 0.9;
    const limiter = ac.createDynamicsCompressor();
    limiter.threshold.value = -10; limiter.ratio.value = 8;
    master.connect(limiter).connect(ac.destination);

    sfxBus = ac.createGain();
    sfxBus.gain.value = state.sfx ? SFX_LEVEL : 0;
    sfxBus.connect(master);

    musicBus = ac.createGain();
    musicBus.gain.value = 0;
    musicBus.connect(master);
    padFilter = ac.createBiquadFilter();
    padFilter.type = 'lowpass'; padFilter.frequency.value = 1100; padFilter.Q.value = 0.4;
    padFilter.connect(musicBus);
    delay = ac.createDelay(1);
    delay.delayTime.value = 0.42;
    const fbFilter = ac.createBiquadFilter();
    fbFilter.type = 'lowpass'; fbFilter.frequency.value = 2200;
    const fb = ac.createGain();
    fb.gain.value = 0.42;
    delay.connect(fbFilter).connect(fb).connect(delay);
    const wet = ac.createGain();
    wet.gain.value = 0.5;
    delay.connect(wet).connect(musicBus);

    noiseBuf = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.4), ac.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    resetMusicClock();
    setInterval(schedule, 200);
    applyMusic();
    document.addEventListener('visibilitychange', () => { if (document.hidden) ac.suspend(); else ac.resume(); });
  }

  // ---------- music ----------
  function resetMusicClock() {
    t0 = ac.currentTime + 0.15;
    chordCount = 0;
    nextPluck = t0 + 2;
  }

  function applyMusic() {
    if (ac) musicBus.gain.setTargetAtTime(state.music ? MUSIC_LEVEL : 0, ac.currentTime, 0.5);
  }

  function voice(freq, t, dur, vol, type, dest, attack, release) {
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.setValueAtTime(vol, t + dur - release);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    g.connect(dest);
    for (const detune of [-5, 6]) {
      const o = ac.createOscillator();
      o.type = type; o.frequency.value = freq; o.detune.value = detune;
      o.connect(g);
      o.start(t); o.stop(t + dur + 0.05);
    }
  }

  function pluck(freq, t) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'triangle'; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
    o.connect(g);
    g.connect(musicBus); g.connect(delay);
    o.start(t); o.stop(t + 1.3);
  }

  function schedule() {
    if (!ac || !state.music || ac.state !== 'running') return;
    const now = ac.currentTime, horizon = now + 0.6;
    if (t0 + chordCount * CHORD_LEN < now - 1) resetMusicClock();       // woke up after a long pause
    while (t0 + chordCount * CHORD_LEN < horizon) {
      const ch = CHORDS[chordCount % CHORDS.length], t = t0 + chordCount * CHORD_LEN, dur = CHORD_LEN + 2.5;
      for (const m of ch.pad) voice(midi(m), t, dur, 0.022, 'triangle', padFilter, 2.2, 3);
      voice(midi(ch.bass), t, dur, 0.07, 'sine', musicBus, 1.5, 3);
      chordCount++;
    }
    while (nextPluck < horizon) {
      const idx = Math.max(0, Math.floor((nextPluck - t0) / CHORD_LEN)) % CHORDS.length;
      const lead = CHORDS[idx].lead;
      if (Math.random() < 0.7) pluck(midi(lead[Math.floor(Math.random() * lead.length)]), Math.max(nextPluck, now));
      nextPluck += [0.5, 1, 1, 1.5, 2][Math.floor(Math.random() * 5)];
    }
  }

  // ---------- effects ----------
  function tone(f0, f1, dur, type, vol, when) {
    if (!ac || !state.sfx) return;
    const t = ac.currentTime + (when || 0);
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(sfxBus);
    o.start(t); o.stop(t + dur + 0.02);
  }

  function noise(dur, vol, cutoff) {
    if (!ac || !state.sfx) return;
    const t = ac.currentTime;
    const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = noiseBuf;
    f.type = 'lowpass'; f.frequency.value = cutoff;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(sfxBus);
    src.start(t); src.stop(t + dur + 0.02);
  }

  const sfx = {
    jump: quiet => tone(300, 560, 0.1, 'square', quiet ? 0.012 : 0.045),
    land: quiet => { tone(140, 60, 0.07, 'triangle', quiet ? 0.03 : 0.1); if (!quiet) noise(0.06, 0.05, 900); },
    spring: quiet => tone(220, 900, 0.18, 'sawtooth', quiet ? 0.015 : 0.05),
    die: () => { tone(420, 50, 0.4, 'sawtooth', 0.09); tone(90, 40, 0.3, 'square', 0.07); noise(0.3, 0.12, 2400); },
    plate: on => tone(on ? 620 : 420, on ? 760 : 320, 0.06, 'triangle', 0.07),
    door: open => tone(open ? 330 : 660, open ? 880 : 220, 0.16, 'sine', 0.07),
    rewind: () => { tone(1100, 110, 0.28, 'sine', 0.06); noise(0.25, 0.03, 5000); },
    win: () => [523, 659, 784, 1047, 1319].forEach((f, k) => tone(f, f, 0.22, 'triangle', 0.08, k * 0.08)),
    star: k => tone(880 * Math.pow(1.26, k), 880 * Math.pow(1.26, k), 0.3, 'triangle', 0.08),
    key: n => { const f = 880 * Math.pow(1.26, n - 1); tone(f, f, 0.16, 'triangle', 0.08); tone(f * 1.5, f * 1.5, 0.24, 'sine', 0.05, 0.06); },
    unlock: () => [659, 880, 1319].forEach((f, k) => tone(f, f, 0.3, 'triangle', 0.07, k * 0.06)),
    lock: quiet => { const v = quiet ? 0.012 : 0.03; tone(980, 980, 0.07, 'square', v); tone(1240, 1240, 0.09, 'square', v, 0.1); },
    zap: () => { tone(1800, 90, 0.22, 'sawtooth', 0.09); noise(0.2, 0.14, 6000); },
    ready: () => tone(300, 520, 0.12, 'sine', 0.035),
    phase: quiet => tone(quiet ? 520 : 760, quiet ? 900 : 1300, 0.12, 'sine', quiet ? 0.015 : 0.035),
    medal: () => { tone(1568, 1568, 0.12, 'square', 0.03); tone(2093, 2093, 0.3, 'triangle', 0.06, 0.09); },
    ui: () => tone(660, 880, 0.05, 'triangle', 0.035),
    back: () => tone(520, 380, 0.06, 'triangle', 0.035),
  };

  function set(key, on) {
    state[key] = !!on;
    if (!ac) return;
    if (key === 'sfx') sfxBus.gain.setTargetAtTime(on ? SFX_LEVEL : 0, ac.currentTime, 0.02);
    else applyMusic();
  }

  return { init, sfx, set, state };
})();
