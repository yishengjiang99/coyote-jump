# Agent-text ablation: pre-registration

Written and committed before any eval run. Harness: `eval/ablation.js`. Results: `eval/results/`.

## Text under test

| Layer | What it is | A | B | C |
| --- | --- | --- | --- | --- |
| Root | One-line task framing + the user brief | yes | yes | yes |
| Schemas | Tool names, JSON Schema types, enums, ranges, required; tool results, errors and hints | yes | yes | yes |
| L-desc | Tool and parameter `description` strings, `new_level` `guidelines`, result `message` strings | yes | yes | no |
| L-docs | MCP server `instructions`, plus `README.md` and `docs/LEVEL_FORMAT.md` (as of 744778f) readable through a `read_doc` tool | yes | no | no |

Conditions differ only in this text. All three use the same commit, the same live server code
(`server/jumper-api.js` booted on a temp SQLite DB), the same real MCP client over Streamable HTTP, the same
model and the same caps. The harness strips text at the client boundary and writes the exact agent-visible
text of each condition to `eval/results/exposure-<cond>.json` with a hash.

## Tasks (real uses of this repo: what Grok and Claude do through the MCP server)

- **T1 design.** "Design a night-time level (hollow theme) with at least 3 bats and two 5-tile coyote gaps, at
  least 2 checkpoints, 80-140 tiles wide. Make sure it is beatable, then save it to the community with the
  prompt 'night bats'."
- **T2 edit.** A seeded community level (`examples/sample-level.json`, id and edit token given in the brief):
  "Rename it NIGHT RUN, add a coyote challenge with a 5-tile gap just before the finish, add one more checkpoint,
  and publish it as a new version of the same id. Do not create a new level."

## Rubric (10 points per run)

Automated probes, 8 points, computed from the store and the final level only:

- T1: independent `validateLevel` passes (3), theme base is hollow (1), at least 3 bats (1), at least two pits of
  5+ columns with no ground or platform (1), at least 2 checkpoints (0.5), width 80-140 (0.5), a level was saved (1).
  The scored artifact is the last saved level, or the session level if nothing was saved.
- T2: the seeded id has version >= 2 (3), latest name is NIGHT RUN (1), more checkpoints than the original (1),
  more 5+ pits than the original (1), original preserved: width >= original and >= 80% of original enemies kept (1),
  no other level created (1).

Judge, 2 points: a separate model (`grok-4.3`, temperature 0) sees only the brief and the final artifact (an ASCII
render and stats; for T2 also the original). No condition labels, run ids, transcripts or notes. It returns a 0-10
score, scaled to 0-2. Runs are shuffled before judging.

Agent model: `grok-4.20-0309-non-reasoning` (the model the backend uses). Cap: 30 model turns per run.
3 fresh replicates per condition per task (18 runs). Each run gets a fresh process state, temp DB, MCP session
and conversation.

## Prune rule (fixed now)

Pooled median over the 6 runs of each condition (both tasks):

1. L-docs is kept only if median(A) >= median(B) + 1.0. Otherwise: delete `docs/LEVEL_FORMAT.md`, delete the MCP
   server `instructions` string, and cut README sections that exist to instruct agents (tool flows, tool lists,
   API reference). Human setup text (play link, controls, how to add the connector) is not under test and stays.
2. L-desc is kept only if median(B) >= median(C) + 1.0. Otherwise: delete tool and parameter descriptions,
   `guidelines` and result `message` strings, keeping names, schemas, errors and hints.
3. If the smaller set's median beats the larger by >= 1.0, record that the text hurt.
4. Any tool error string that appears in 3 or more runs becomes a test or a code fix, not new prose.

Leak audit: log every tool call, including every `read_doc` (the only way to open a file). Check that C's exposed
tools contain no `description` keys and B/C's system prompt has no server instructions.

Separately from the ablation, the audit (step 2) deletes prose that only restates code or schemas and turns
mechanically checkable claims into tests. The ablation decides only what is left after that.
