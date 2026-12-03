# Coyote Jump

A small pixel platformer built around game feel. Plain HTML5 canvas and vanilla JS, no build step.

**Play:** https://yishengjiang99.github.io/coyote-jump/

Controls: arrows or WASD to move, Space (or Up/W) to jump, hold for a high jump and tap for a hop.
`M` mutes, `C` toggles the coyote meter, `P` pauses. Touch buttons appear on phones and tablets.

## What is coyote time?

In a strict platformer, if you press jump a few milliseconds after running off a ledge, you fall.
It feels like the game ate your input ("but I pressed it!"). Coyote time keeps the jump available
for a short grace window after you leave the edge (named after Wile E. Coyote hanging in the air
before he drops). It is invisible when it works and the game just feels fair. The idea is to build
for how people actually behave, not for frame-perfect robots.

## How it is implemented (`src/core.js`)

- **Coyote time:** 100 ms (6 ticks). Standing on the ground refills it, leaving the ground counts it
  down, and jumping (or a stomp bounce) sets it to 0. That is what prevents a double jump.
- **Jump buffering:** 100 ms. A jump press is remembered, so pressing slightly before you land still
  jumps the moment you touch down.
- **Variable jump height:** release jump early and upward speed is capped, so you get a short hop.
  A light apex hang makes the top of the jump easier to control.
- **Fixed 60 Hz timestep** with interpolated rendering, so physics is identical on any display.
- **Tile collision:** axis-separated AABB against a tile grid, snapped flush to tile edges (no snagging
  on flat ground), plus one-way platforms.
- The coyote meter (top left) shows the window, and a cyan outline marks the ledge you just left.
  The feature itself is always on.

The 5-tile gaps in the later levels are only comfortable because of coyote time.

## Game

4 levels, 3 enemy types (a walker that turns at ledges and walls, a bat on a sine path, a hopper),
coins, checkpoints, a goal flag, lives, title and win screens. Stomp enemies from above; touching
them from the side costs a life. Sound effects and the music loop are synthesized with WebAudio
(audio starts on your first key press or tap).

## Tests

```
npm test
```

Unit tests cover the coyote window (exactly 6 ticks), no double jump, the jump buffer, variable jump
height, collision, enemies, and a search that proves every level can be traversed. Optional
browser checks with Playwright (`test/e2e.cjs`, `test/bot.cjs`) load the page, fail on any JS error,
and have a bot clear levels 1 and 2 using only late (coyote) jumps.

## Run locally

Open `index.html`, or serve the folder with any static server (`python3 -m http.server`).
