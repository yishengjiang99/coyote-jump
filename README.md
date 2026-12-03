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

## Generate levels with an LLM

Levels are JSON ([format](docs/LEVEL_FORMAT.md), [schema](schema/level.schema.json)). `tools.json` has
21 level-building tools in OpenAI and Anthropic function-calling format (components such as `gap`, `stairs`,
`floating_platforms`, `enemy_gauntlet`, `coyote_challenge`, plus `validate_level` and `play_url`).
`validate_level` checks the schema and placement, then runs a search with the real player physics to prove
the goal is reachable. If not, it says why and how to fix it, so the model can retry.

Example prompt: *"Design a night-time level with bats and two 5-tile coyote gaps."* A typical tool-call sequence
(full version in [`examples/calls.json`](examples/calls.json)):

```
new_level{name:"Moonlit Ledges", theme:"hollow"} -> start_area -> ground{length:6,coins:4} -> gap{width:3}
-> enemy_gauntlet{kinds:["walker","hopper"]} -> coyote_challenge{gap_width:5,rise:1} -> stairs{steps:3}
-> floating_platforms{count:3} -> spike_hop -> enemy_gauntlet{kinds:["bat","walker","bat"]} -> end_area
-> validate_level   => {valid:true, ...}   -> play_url
```

Plug it in (no keys are stored in this repo):

- **Any OpenAI-style API:** pass `tools.openai` as `tools`, and for each tool call run
  `session.call(name, JSON.parse(args))` and send the result back as the `tool` message.
  **Anthropic:** pass `tools.anthropic`, answer each `tool_use` block with a `tool_result`.

  ```js
  const { Session } = require('./src/levelgen.js');
  const session = new Session();
  const result = session.call(toolName, args);   // {ok, ...} or {ok:false, error, hint}
  const level = session.level();                 // finished level JSON, or null
  ```
- **MCP (stdio):** `node tools/mcp-server.js`, e.g. `{"command":"node","args":["/path/to/coyote-jump/tools/mcp-server.js"]}`.
- **CLI:** `node tools/cli.js apply examples/calls.json`, `validate level.json`, `url level.json`, `tools anthropic`.
- **Play a level:** `?level=<base64url JSON>`, `?level_url=<url to JSON>`, or paste JSON via "Custom level" in the game.
  Sample: [`?level_url=examples/sample-level.json`](https://yishengjiang99.github.io/coyote-jump/?level_url=examples/sample-level.json).

### Generate with Grok (grepawk.com/jumper)

The title screen has a "Generate a level with Grok" button. `server/jumper-api.js` (no dependencies) exposes
`POST /jumper/api/generate {prompt?, difficulty?}`, runs an agent loop against the xAI API using these tools
(max 6 model turns, 90 s timeout), validates the result server-side and returns the level JSON. Limits: 5 per
IP per hour and 300 per day overall (persisted), prompt capped at 200 characters. The key comes only from the
`XAI_API_TOKEN` environment variable (systemd `EnvironmentFile`), never from the repo. Deploy with
`deploy/install.sh`. The GitHub Pages build calls the same API (CORS allowed).

## Tests

```
npm test
```

Unit tests cover the coyote window (exactly 6 ticks), no double jump, the jump buffer, variable jump
height, collision, enemies, a search that proves every level can be traversed, the level schema, every
component and tool, the validator, the CLI and MCP server, and the backend (against a mock Grok server). Optional
browser checks with Playwright (`test/e2e.cjs`, `test/bot.cjs`) load the page, fail on any JS error,
and have a bot clear levels 1 and 2 using only late (coyote) jumps.

## Run locally

Open `index.html`, or serve the folder with any static server (`python3 -m http.server`).
