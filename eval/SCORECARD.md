# Agent-text audit and ablation: results

Pre-registration: `eval/PREREGISTRATION.md` (committed before the runs). Raw runs: `eval/results/runs/`,
blind verdicts: `eval/results/judge.json`, exact agent-visible text per condition: `eval/results/exposure-*.json`.
Agent `grok-4.20-0309-non-reasoning`, judge `grok-4.3`. 18 runs, about 3.5M tokens in total.

## Inventory (agent-facing text at 744778f)

| File / string | Bytes | Claims | Class | Action |
| --- | --- | --- | --- | --- |
| `docs/LEVEL_FORMAT.md` | 3753 | grid and row semantics, segment rules, theme, name charset | restates `src/schema.js` descriptions | deleted (stub pointer kept, see below) |
| | | jump limits | restates `limits()` / `GUIDELINES()` (computed by the solver) | deleted |
| | | tool table | restates `TOOL_DEFS` / `tools.json` | deleted |
| | | failed call changes nothing | enforceable | test `a failed tool call changes nothing` |
| `README.md` agent sections | ~4500 of 7939 | "21 level-building tools" (stale: 24) | enforceable | fixed, test `README numbers match the code` |
| | | limits 3/h, 100/day, 20 saves, 2000 MCP calls | enforceable | same test, against `config()` |
| | | 100 ms / 6 ticks coyote, 100 ms buffer, 4 levels | enforceable | same test, against `Core.P`, `Levels.count` |
| | | tool flows, plug-in snippet, API route list, test coverage list | restates code and tests; L-docs failed the rule | deleted |
| | | file paths | enforceable | test `every repo path the README names exists` |
| MCP server `instructions` | 496 | the edit flow | L-docs, failed the rule | deleted |
| Tool and parameter descriptions (`TOOL_DEFS`, `EXTRA_TOOLS`), `tools.json` | 22586 (MCP list), 60312 (`tools.json`, generated) | tool semantics | L-desc, passed the rule; tool names in it were unchecked | kept; tests `every snake_case name in MCP tool text is a real tool or parameter`, `the MCP server exposes 36 uniquely named tools` |
| `GUIDELINES()` + Grok `systemPrompt()` | ~1700 | design rules | L-desc, passed the rule | kept; test `Grok backend text only names tools Grok is given` |
| AGENTS.md, cursor rules, skills | 0 | none in this repo | | |

## Scorecard (10 points: probes 8 + judge 2)

Pooled medians: **A 9.5, B 9.1, C 5.85**. T1 design: A 9.6, B 9.4, C 8.3. T2 edit: A 8.2, B 7.6, C 2.

| Run | Probes | Judge /10 | Total | Turns | Calls | Tool errors | Tokens | Docs opened |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1-A-1 | 8 | 8 | 9.6 | 8 | 16 | 0 | 74288 | - |
| T1-A-2 | 8 | 8 | 9.6 | 4 | 15 | 0 | 41819 | - |
| T1-A-3 | 8 | 7 | 9.4 | 8 | 17 | 0 | 75109 | - |
| T1-B-1 | 8 | 8 | 9.6 | 4 | 14 | 0 | 40910 | - |
| T1-B-2 | 8 | 4 | 8.8 | 14 | 32 | 8 | 168443 | - |
| T1-B-3 | 8 | 7 | 9.4 | 6 | 23 | 0 | 58594 | - |
| T1-C-1 | 7.5 | 5 | 8.5 | 6 | 20 | 3 | 49667 | - |
| T1-C-2 | 3 | 2 | 3.4 | 30 | 49 | 19 | 355825 | - |
| T1-C-3 | 7.5 | 4 | 8.3 | 11 | 24 | 4 | 100980 | - |
| T2-A-1 | 8 | 9 | 9.8 | 3 | 5 | 0 | 43483 | - |
| T2-A-2 | 7 | 6 | 8.2 | 5 | 6 | 0 | 67339 | - |
| T2-A-3 | 7 | 4 | 7.8 | 18 | 22 | 3 | 385130 | - |
| T2-B-1 | 7 | 2 | 7.4 | 11 | 13 | 1 | 194145 | - |
| T2-B-2 | 7 | 3 | 7.6 | 20 | 21 | 1 | 457471 | - |
| T2-B-3 | 8 | 9 | 9.8 | 5 | 7 | 1 | 70609 | - |
| T2-C-1 | 2 | 0 | 2 | 30 | 43 | 13 | 739544 | - |
| T2-C-2 | 8 | 3 | 8.6 | 2 | 5 | 0 | 25251 | - |
| T2-C-3 | 2 | 0 | 2 | 30 | 49 | 23 | 573506 | - |

## Decisions (pre-registered rule)

- L-docs: A beat B by 0.4 (< 1.0), so it was **deleted**. `read_doc` was never called in any A run,
  so README.md and LEVEL_FORMAT.md were never opened. A did use fewer tokens (687k vs 990k over 6 runs) and made fewer
  tool errors (3 vs 11), which may be the server instructions at work, but the rubric scores outcomes, not cost.
- L-desc: B beat C by 3.25 (>= 1.0), so it was **kept**. Without descriptions, 3 of 6 runs hit the
  30-turn cap, and the edit task failed in 2 of 3 runs (C: 62 tool errors vs 11 for B).
- No text hurt by the >= 1.0 test.
- `docs/LEVEL_FORMAT.md` stays as a 3-line pointer to the schema, because a published blog post names that file.

## Recurring failures (3+ runs), now code and tests

| Error | Runs | Fix | Test |
| --- | --- | --- | --- |
| level not saved (validation) | 8 | error now names the first validator error, plus a hint | `an invalid level error names the first validator error` |
| building after `end_area` | 4 | hint gives the exact `insert_component` call, or undo | `building after end_area: the error says how to insert or reopen` |
| checkpoint `back` out of range | 4 | hint gives the largest `back` that works | `checkpoint back out of range: the hint gives a value that works` |
| `get_level` given a name as id | 3 | `bad_id` error: omit id for the session level | `get_level with a name instead of an id says to omit id` |

## Limits

- The conditions are text transforms at the MCP client boundary on one commit, not separate commits. The exposure
  files hold the exact text of each condition, with hashes.
- Grok stood in for Claude, which is the real MCP client. Claude was not tested.
- 3 replicates per cell is a small sample. The judge score is one model's opinion and adds at most 2 points.
