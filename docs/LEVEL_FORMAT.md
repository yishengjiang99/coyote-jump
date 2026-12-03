# Level format and level tools

A level is plain JSON. The machine-readable schema is [`schema/level.schema.json`](../schema/level.schema.json)
(generated from `src/schema.js`). A working example is [`examples/sample-level.json`](../examples/sample-level.json).

```json
{
  "version": 1,
  "name": "MOONLIT LEDGES",
  "width": 123,
  "theme": "hollow",
  "spawn": { "col": 2, "row": 8 },
  "segments": [
    { "type": "ground",   "from": 0,  "to": 15, "top": 9 },
    { "type": "platform", "from": 56, "to": 59, "row": 3 },
    { "type": "spikes",   "from": 82, "to": 84, "row": 5 },
    { "type": "block",    "from": 10, "to": 12, "top": 4, "bottom": 6 }
  ],
  "coins": [
    { "type": "coin", "col": 49, "row": 5 },
    { "type": "line", "col": 10, "row": 7, "count": 4, "dx": 1 },
    { "type": "arc",  "from": 15, "to": 17, "row": 8, "height": 2 }
  ],
  "checkpoints": [{ "col": 30, "row": 8 }],
  "goal": { "col": 120, "row": 8 },
  "enemies": [
    { "kind": "walker", "col": 21, "row": 8 },
    { "kind": "hopper", "col": 28, "row": 8 },
    { "kind": "bat",    "col": 92, "row": 2, "range": 36, "amp": 10 }
  ]
}
```

- The grid is 12 rows tall (row 0 top, row 11 bottom), 16 px tiles, `width` tiles wide. `to` is exclusive (except coin `arc`, inclusive).
- `ground` fills from `top` down to the bottom. Usual floor is row 9; allowed tops are rows 1-11 (the tools use 2-10).
- `platform` is one-way: you can jump up through it and land on top.
- `spikes` cost a life and send you to the last checkpoint. Put them on ground (`row` = ground top - 1).
- `spawn`, `checkpoints`, `goal` and `walker`/`hopper` `row` is the row the thing stands IN, so ground is at `row + 1`.
- `bat` is centred on its tile, flies a sine path (`range` px sideways, `amp` px up and down) and needs no ground.
- `theme` is `meadow`, `sky`, `hollow`, `canyon`, or an object that overrides a preset: `{ "base": "hollow", "grass": "#7fd6c2", "sky": ["#101030", "#304070"] }`.
- `name` is up to 20 characters: letters, digits, space and `.!?'-`.

## Jump limits (what "beatable" means)

Flat gaps up to 5 tiles, 5 when the far side is 1-2 rows higher, 3 when it is 3 rows higher. Max step up is 3 rows.
A 5-tile gap is comfortable only because of coyote time (a 100 ms late-jump window). The validator runs a
search with the real player physics from spawn to goal (enemies are ignored, spikes and pits are lethal) and
reports where and why it gets stuck, with a hint.

## Tools

`tools.json` has every tool in OpenAI (`openai`) and Anthropic (`anthropic`) function-calling format. They are
generated from `src/levelgen.js`: `node tools/build-tools.js`.

| Tool | What it does |
| --- | --- |
| `new_level` | Reset and name a level, pick a theme. Returns guidelines and jump limits. |
| `start_area` | First ground and the spawn. |
| `ground` | Flat run, optional height change and coin line. |
| `gap` | Pit with a coin arc (max 5 wide). |
| `stairs` | Steps up or down. |
| `floating_platforms` | One-way platforms over a pit. |
| `enemy_gauntlet` | Ground with walkers, hoppers, bats. |
| `coyote_challenge` | Runway, 5-tile gap, landing. |
| `spike_hop` | Spikes to jump over. |
| `checkpoint`, `coin_trail` | Flag / coins on the last ground piece. |
| `end_area` | Final ground and the goal; finishes the level. |
| `add_segment`, `add_enemy`, `add_coins`, `set_cursor`, `set_theme` | Low-level absolute placement. |
| `undo`, `get_level` | Edit and inspect. |
| `validate_level` | Schema + placement + beatability, with errors and hints. |
| `play_url` | Validated link that plays the level in the browser. |

Components build left to right with a cursor. Each call returns `{ok, ...}`; on failure `{ok:false, error, hint}`
and nothing changes, so a model can retry.
