# Echoes

A time-loop platformer for the browser. Each loop lasts a few seconds; when it ends, time rewinds and
your past self replays exactly what you did. Echoes are solid, so you can stand on them, and they hold
plates and doors for you. Every helper on screen is you.

## Play

Open `index.html` in a browser, or run a local server:

```
npm start        # http://localhost:5173
```

| Action | Keyboard | Touch |
|---|---|---|
| Run | A / D or arrow keys | ◀ ▶ |
| Jump | W, up arrow or Space | ▲ |
| End the loop and leave an echo | E | ECHO |
| Undo (retry the loop, then remove the last echo) | Z | ↶ |
| Restart room | R | pause menu |
| Pause | Esc | pause button |

## What is in the game

- 33 rooms in four sectors. Each sector adds one rule:

  | Sector | Rule |
  |---|---|
  | 1 LOOP | Echoes are solid, and they hold plates and doors for you. |
  | 2 SPLIT | Keys. The exit opens only when every key is taken within the same loop. |
  | 3 PHASE | Gates. Violet ones let echoes through but not you; cyan ones let you through but not echoes. |
  | 4 HUNT | Sentinels. One locks onto the nearest of you, fires, then needs time to recharge. |

- Stars for clearing a room in few loops, and a time medal for finishing the whole run (all loops added up)
  inside the room's par time. Sectors open at 14, 30 and 46 stars. Inside a sector one room may be skipped.
- A daily room: one room from the first two sectors, sometimes mirrored or with a shorter timer, plus a day streak.
- Share links that carry the actual replay, and "ask a friend" links that hand over your echoes mid-room.
  Links work because the simulation is deterministic: the link stores inputs, and the game replays them.
- Progress and settings are saved in the browser (`localStorage`). There is no server and no account.

## Project layout

| Path | What it is |
|---|---|
| `js/sim.js` | The rules: physics, plates, doors, lasers, springs, keys, gates, sentinels, and the share-link codec. No DOM access. |
| `js/levels.js` | Sectors, room definitions, star thresholds and par times. |
| `js/game.js` | Sessions, input, effects, menus, HUD, saving, sharing. |
| `js/render3d.js` | The WebGL renderer (Three.js). Purely visual. |
| `js/render2d.js` | Flat canvas fallback when WebGL is unavailable (or with `?2d`), and room thumbnails. |
| `js/audio.js` | Sound effects and ambient music, synthesised in the browser. |
| `vendor/three.bundle.js` | Prebuilt Three.js. Rebuild with `npm run vendor` after upgrading `three`. |
| `tests/solve.js` | Proves every room is solvable at its three-star loop count. |
| `tools/serve.js` | The local server behind `npm start`. |

The game code is plain scripts with no build step. Only the Three.js bundle is prebuilt.

## Tests

```
npm test
```

For every room this plays a scripted three-star solution, checks that the obvious shortcuts fail, repeats
the solution mirrored and under the daily short timer, checks the par time can be met, and confirms a share
link reproduces the win.

Changing a room, or any physics constant in `js/sim.js`, means re-running the tests. The title screen plays
four recorded runs (`ATTRACT` in `js/game.js`); if the test for one of them fails, regenerate it with
`node tests/solve.js --encode <roomId>` and paste the result in.

Two helpers for designing rooms: `node tests/solve.js --show <roomId>` draws a room as text, and
`node tests/solve.js --trace <roomId>` lists what happens in each loop of its test cases.

## Adding a room

1. Add an entry to `LEVELS` in `js/levels.js`, in the position it should have within its sector. A room is
   drawn as a `map` of 17 rows of 30 characters (tile legend is at the top of `js/sim.js`).
2. Add its reference solution to `CASES` in `tests/solve.js` and run `npm test`. Set `par` a little above the
   run time the test reports.

Saved progress is keyed by room `id`, so do not rename the ids of rooms people may already have cleared.

## Putting it online

The game is static files: `index.html`, `style.css`, `js/`, `vendor/` and `assets/`. Any static host works.
After it has an address, change `og:image` in `index.html` to the full `https://` URL of
`assets/og-image.jpg` so link previews on social media show the picture.

URL options: `?gfx=high|medium|low` forces a graphics level, `?2d` forces the flat renderer.

## Credits

Fonts: Orbitron and Chakra Petch, both under the SIL Open Font License (see `assets/fonts`).
3D rendering: Three.js (MIT).
