# Coyote Jump

A small pixel platformer built around game feel. Plain HTML5 canvas and vanilla JS, no build step.

**Play:** https://grepawk.com/jumper/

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

## Level tools

Levels are JSON, defined by [`schema/level.schema.json`](schema/level.schema.json) (generated from `src/schema.js`;
example: [`examples/sample-level.json`](examples/sample-level.json)). `tools.json` has the 24 level-building tools
in OpenAI and Anthropic function-calling format, generated from `src/levelgen.js` by `node tools/build-tools.js`.
`validate_level` checks the schema and placement, then searches with the real player physics to prove the goal
is reachable, and returns errors with fix hints so a model can retry.

- **In code:** `new (require('./src/levelgen.js').Session)().call(name, args)` returns `{ok, ...}` or `{ok:false, error, hint}`.
- **MCP (stdio):** `{"command":"node","args":["/path/to/coyote-jump/tools/mcp-server.js"]}`.
- **CLI:** `node tools/cli.js apply examples/calls.json`, `validate level.json`, `url level.json`, `tools anthropic`.
- **Play a level:** `?l=<id>`, `?level=<base64url JSON>`, `?level_url=<url to JSON>`, or "Load JSON" in the game.

## Use from Claude

Add a custom connector: Claude → Settings → Connectors → Add custom connector.

- URL: `https://grepawk.com/jumper/mcp`
- Authentication: none

It is a Streamable HTTP MCP server with 36 tools: build, validate, save (returns an `edit_token`), open and edit a
saved level over several turns, publish new versions, browse and fork community levels. It never calls Grok.

## Backend

`server/jumper-api.js` serves Grok level generation, the community level store (SQLite) and `/jumper/mcp`.
Limits: 3 Grok generations per IP per hour and 100 per day overall; 20 saves per IP per hour; 2000 MCP tool
calls per IP per hour. The key comes only from the `XAI_API_TOKEN` environment variable, never from the repo.
Deploy with `deploy/install.sh`.

## Tests

```
npm test
```

Optional browser checks with Playwright: `test/e2e.cjs`, `test/bot.cjs`, `test/pause.cjs`.

## Run locally

Open `index.html`, or serve the folder with any static server (`python3 -m http.server`).
