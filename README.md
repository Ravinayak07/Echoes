<div align="center">

<a href="https://ravinayak07.github.io/Echoes/">
  <img src="assets/og-image.jpg" alt="Echoes: every one of them is you" width="820">
</a>

# ECHOES

### A time-loop platformer where every helper on screen is you.

<a href="https://ravinayak07.github.io/Echoes/"><img src="https://img.shields.io/badge/%E2%96%B6%20PLAY%20NOW-in%20your%20browser-7df9ff?style=for-the-badge&labelColor=03050b" alt="Play now in your browser"></a>

<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-a855f7?style=flat-square&labelColor=1a1d2e" alt="MIT license"></a>
<a href="#-contributing"><img src="https://img.shields.io/badge/PRs-welcome-2dd4bf?style=flat-square&labelColor=1a1d2e" alt="Pull requests welcome"></a>
<img src="https://img.shields.io/badge/build%20step-none-f59e0b?style=flat-square&labelColor=1a1d2e" alt="No build step">
<img src="https://img.shields.io/badge/rooms-33-3b82f6?style=flat-square&labelColor=1a1d2e" alt="33 rooms">
<img src="https://img.shields.io/badge/three.js-WebGL-ff5c8a?style=flat-square&labelColor=1a1d2e" alt="Three.js WebGL">
<img src="https://img.shields.io/badge/server-none-7df9ff?style=flat-square&labelColor=1a1d2e" alt="No server">

</div>

---

## 🌀 The idea

Each loop lasts only a few seconds. When the timer runs out, **time rewinds**, and your past self replays exactly what you did.

Those echoes are **solid**. You can stand on them, stack them, and send them to hold down plates and keep doors open while you run for the exit. Every puzzle comes down to one question: *what should the earlier you be doing right now?*

> 💡 Runs are **deterministic**. A share link stores your inputs, not a video, and the game replays them exactly. That makes the share links, the "ask a friend" hand-offs and the test suite possible.

---

## 🎨 Four sectors, four rules

<table>
<tr>
<td width="50%" align="center">
  <img src="docs/screenshots/1-loop-tower.jpg" alt="Sector 1, LOOP: room TOWER">
  <br>
  <img src="https://img.shields.io/badge/SECTOR%201-LOOP-3b82f6?style=for-the-badge&labelColor=03050b" alt="Sector 1: LOOP">
  <br>
  <sub><b>Work with your own past.</b><br>Echoes are solid, and they hold plates and doors for you.</sub>
</td>
<td width="50%" align="center">
  <img src="docs/screenshots/2-split-pair.jpg" alt="Sector 2, SPLIT: room PAIR">
  <br>
  <img src="https://img.shields.io/badge/SECTOR%202-SPLIT-2dd4bf?style=for-the-badge&labelColor=03050b" alt="Sector 2: SPLIT">
  <br>
  <sub><b>Be in several places at once.</b><br>The exit opens only when every key is taken within the same loop.</sub>
</td>
</tr>
<tr>
<td width="50%" align="center">
  <img src="docs/screenshots/3-phase-over-under.jpg" alt="Sector 3, PHASE: room OVER / UNDER">
  <br>
  <img src="https://img.shields.io/badge/SECTOR%203-PHASE-a855f7?style=for-the-badge&labelColor=03050b" alt="Sector 3: PHASE">
  <br>
  <sub><b>Gates only one of you can cross.</b><br>Violet gates let echoes through but not you. Cyan gates let you through but not echoes.</sub>
</td>
<td width="50%" align="center">
  <img src="docs/screenshots/4-hunt-decoy.jpg" alt="Sector 4, HUNT: room DECOY">
  <br>
  <img src="https://img.shields.io/badge/SECTOR%204-HUNT-f59e0b?style=for-the-badge&labelColor=03050b" alt="Sector 4: HUNT">
  <br>
  <sub><b>It can only watch one of you.</b><br>Sentinels lock onto the nearest of you, fire, then need time to recharge.</sub>
</td>
</tr>
</table>

---

## ✨ What's inside

| | |
|---|---|
| 🧩 **33 hand-made rooms** | Spread across four sectors. Sectors unlock at 14, 30 and 46 stars, and you can skip one room per sector. |
| ⭐ **Stars and medals** | Earn stars by clearing a room in few loops. Earn the time medal by finishing the whole run (all loops added up) inside the room's par time. |
| 📅 **Daily room** | One room from the first two sectors, sometimes mirrored or with a shorter timer. Comes with a day streak. |
| 🔗 **Replay share links** | Send a link that plays back your actual solution, or an "ask a friend" link that hands over your echoes mid-room. |
| 📱 **Keyboard and touch** | Plays on desktop and phone. A flat 2D renderer takes over when WebGL is unavailable. |
| 🔒 **No account, no server** | Progress and settings stay in your browser (`localStorage`). |
| 🎵 **Synthesised audio** | Sound effects and ambient music are generated in the browser. There are no audio files. |

---

## 🎮 Controls

| Action | Keyboard | Touch |
|---|---|---|
| Run | <kbd>A</kbd> <kbd>D</kbd> or <kbd>←</kbd> <kbd>→</kbd> | ◀ ▶ |
| Jump | <kbd>W</kbd>, <kbd>↑</kbd> or <kbd>Space</kbd> | ▲ |
| End the loop and leave an echo | <kbd>E</kbd> | ECHO |
| Undo (retry the loop, then remove the last echo) | <kbd>Z</kbd> | ↶ |
| Restart room | <kbd>R</kbd> | pause menu |
| Pause | <kbd>Esc</kbd> | pause button |

URL options: `?gfx=high|medium|low` forces a graphics level, and `?2d` forces the flat renderer.

---

## 🚀 Run it locally

You only need **Node.js**. There are no dependencies to install for playing or testing.

```bash
git clone https://github.com/Ravinayak07/Echoes.git
cd Echoes
npm start        # http://localhost:5173
```

You can also open `index.html` directly in a browser.

---

## 🤝 Contributing

**Contributions are very welcome.** New rooms, bug fixes, art, sound and accessibility improvements are all in scope. First-time contributors are welcome too, and the game is small enough to read in an afternoon: plain JavaScript, with no framework and no bundler.

### Ways to help

- 🧩 **Design a room.** This is the most fun way in. See [Adding a room](#-adding-a-room) below.
- 🐛 **Report a bug with a share link.** Because runs are deterministic, a share link reproduces the bug exactly. Paste it into the issue.
- ♿ **Accessibility.** Colour-blind friendly palettes, remappable keys, screen-reader support for menus.
- 📱 **Performance** on low-end phones and older GPUs.
- 🎨 **Visuals and sound.** New effects, ambient tracks, sector themes.
- 💡 **Ideas for a fifth sector.** Open an issue and describe the new rule.

### Workflow

1. Fork the repo and create a branch: `git checkout -b my-room`
2. Make your change and run `npm test`. It must pass.
3. Open a pull request. Describe what you changed, and for a new room include a share link to your solution.

> ⚠️ Changing a room or any physics constant in `js/sim.js` means re-running `npm test`. Saved progress is keyed by room `id`, so please **don't rename existing room ids**.

---

## 🗺️ Project layout

| Path | What it is |
|---|---|
| 🧠 `js/sim.js` | The rules: physics, plates, doors, lasers, springs, keys, gates, sentinels, and the share-link codec. No DOM access. |
| 🧱 `js/levels.js` | Sectors, room definitions, star thresholds and par times. |
| 🎛️ `js/game.js` | Sessions, input, effects, menus, HUD, saving, sharing. |
| 🌌 `js/render3d.js` | The WebGL renderer (Three.js). Purely visual. |
| 🖼️ `js/render2d.js` | Flat canvas fallback when WebGL is unavailable (or with `?2d`), and room thumbnails. |
| 🔊 `js/audio.js` | Sound effects and ambient music, synthesised in the browser. |
| 📦 `vendor/three.bundle.js` | Prebuilt Three.js. Rebuild with `npm install && npm run vendor` after upgrading `three`. |
| ✅ `tests/solve.js` | Proves every room is solvable at its three-star loop count. |
| 🖥️ `tools/serve.js` | The local server behind `npm start`. |

The game code is plain scripts with no build step. Only the Three.js bundle is prebuilt.

---

## ✅ Tests

```bash
npm test
```

For every room, the tests:

- play a scripted three-star solution,
- check that the obvious shortcuts fail,
- repeat the solution mirrored and under the daily short timer,
- check that the par time can be met,
- confirm that a share link reproduces the win.

The title screen plays four recorded runs (`ATTRACT` in `js/game.js`). If the test for one of them fails, regenerate it with `node tests/solve.js --encode <roomId>` and paste the result in.

Two helpers for designing rooms:

```bash
node tests/solve.js --show  <roomId>   # draw a room as text
node tests/solve.js --trace <roomId>   # list what happens in each loop of its test cases
```

---

## 🧩 Adding a room

1. Add an entry to `LEVELS` in `js/levels.js`, in the position it should have within its sector. A room is drawn as a `map` of **17 rows of 30 characters**. The tile legend is at the top of `js/sim.js`.
2. Add its reference solution to `CASES` in `tests/solve.js` and run `npm test`.
3. Set `par` a little above the run time the test reports.
4. Play it yourself and share the link in your pull request.

---

## 🌍 Hosting

The game is static files: `index.html`, `style.css`, `js/`, `vendor/` and `assets/`. Any static host works. This repo deploys to **GitHub Pages** from the `main` branch, and every push to `main` updates the live game.

---

## 📜 License and credits

Echoes is released under the [MIT License](LICENSE).

- **Fonts:** [Orbitron](https://fonts.google.com/specimen/Orbitron) and [Chakra Petch](https://fonts.google.com/specimen/Chakra+Petch), both under the SIL Open Font License (see `assets/fonts`).
- **3D rendering:** [Three.js](https://threejs.org/) (MIT).

<div align="center">

---

**If Echoes made you think twice about your past self, give it a ⭐**

<a href="https://ravinayak07.github.io/Echoes/"><img src="https://img.shields.io/badge/%E2%96%B6%20PLAY%20ECHOES-7df9ff?style=for-the-badge&labelColor=03050b" alt="Play Echoes"></a>

</div>
