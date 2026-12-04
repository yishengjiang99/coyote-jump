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
- **Play a level:** `?l=<id>` (short community link), `?level=<base64url JSON>`, `?level_url=<url to JSON>`,
  or paste JSON via "Load JSON" in the game.
  Sample: [`?level_url=examples/sample-level.json`](https://grepawk.com/jumper/?level_url=examples/sample-level.json).

### Generate, share, and browse (grepawk.com/jumper)

The title screen has a prominent **Describe a level** box (200-character cap, difficulty, remaining-generation
count) and a scrollable **community level** browser (new or popular) with mini-map cards. Tap a card to play it.
After a Grok generation or a pasted custom level, the server stores a validated copy under an 8-character id.
Share copies `https://grepawk.com/jumper/?l=<id>` (uses the system share sheet on phones). Fork makes your own
editable copy (token in `localStorage`) and shows "forked from X". Unknown ids fall back to the built-in campaign.

`server/jumper-api.js` exposes:

- `POST /jumper/api/generate {prompt?, difficulty?}` — Grok agent loop (max 4 model turns, 90 s), auto-saves, returns `{level, id, url}`.
- `GET /jumper/api/levels?sort=new|popular&cursor=` — paginated community list (no full JSON).
- `POST /jumper/api/levels` / `GET /jumper/api/levels/:id` — save or load a validated level (64 KB cap).
- `POST /jumper/api/levels/:id/fork` and `.../report` — fork, or flag for moderation (hidden after 3 unique reports).

Limits: 3 Grok generations per IP per hour and 100 per day overall (persisted), 1 at a time; 20 saves/forks per IP per hour;
prompt capped at 200 characters. The key comes only from the `XAI_API_TOKEN` environment variable (systemd
`EnvironmentFile`), never from the repo. Community levels live in SQLite at `/var/lib/coyote-jumper/levels.sqlite`.
Deploy with `deploy/install.sh`. The GitHub Pages build calls the same API (CORS allowed).

### Use from Claude

Add a custom connector: Claude → Settings → Connectors → Add custom connector.

- URL: `https://grepawk.com/jumper/mcp`
- Authentication: none

This is a Streamable HTTP MCP server. There is no Grok generation over MCP, so calls are free (rate-limited
to 2000 tool calls and 20 saves/forks/updates per IP per hour). Sessions are stateful with a 30-minute TTL.
The local stdio server is unchanged: `node tools/mcp-server.js`.

Typical multi-turn flow:

1. Build: `new_level` → `start_area` → `ground` / `gap` / … → `end_area` → `validate_level`.
2. `save_level` `{prompt:"…"}` → `{id, play_url, edit_token}`. **Keep the token.**
3. Later, even in a new Claude chat: `open_level` `{id}` then `describe_level` (component indexes and x ranges).
4. Edit: `insert_component` `{at:2, type:"coyote_challenge", params:{gap_width:5}}`, or `replace_component` /
   `remove_component` / `move_enemy` / `set_meta`. Each call returns the validator result and a short summary.
5. `update_level` `{id, edit_token}` publishes a new version. The same `play_url` (`?l=<id>`) always serves the
   latest. `list_versions` `{id}` lists them. A wrong token tells you to `fork_level` instead.

Also: `list_levels` / `browse_levels`, `fork_level` (new id + token), `get_level` `{id, version?}`.

## Tests

```
npm test
```

Unit tests cover the coyote window (exactly 6 ticks), no double jump, the jump buffer, variable jump
height, collision, enemies, a search that proves every level can be traversed, the level schema, every
component and tool, the validator, the CLI and MCP server, and the backend (against a mock Grok server), the SQLite community store, share/fork/list, and the Streamable HTTP MCP server. Optional
browser checks with Playwright (`test/e2e.cjs`, `test/bot.cjs`) load the page, fail on any JS error,
and have a bot clear levels 1 and 2 using only late (coyote) jumps.

## Run locally

Open `index.html`, or serve the folder with any static server (`python3 -m http.server`).
