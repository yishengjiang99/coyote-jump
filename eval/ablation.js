#!/usr/bin/env node
'use strict';
/* Blinded ablation of agent-facing text. See eval/PREREGISTRATION.md.
   node --experimental-sqlite eval/ablation.js run <A|B|C> <T1|T2> <rep>   one isolated run -> eval/results/runs/
   node --experimental-sqlite eval/ablation.js judge                       blind-judge every run
   node --experimental-sqlite eval/ablation.js score                       scorecard -> eval/results/scorecard.json
   Needs XAI_API_KEY in the environment (never logged). */
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { execSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'results');
const RUNS = path.join(OUT, 'runs');
const AGENT_MODEL = 'grok-4.20-0309-non-reasoning';
const JUDGE_MODEL = 'grok-4.3';
const MAX_TURNS = 30;
const DOCS_REF = '744778f';
const DOC_FILES = ['README.md', 'docs/LEVEL_FORMAT.md'];

const BRIEF = {
  T1: () => "Design a night-time level (hollow theme) with at least 3 bats and two 5-tile coyote gaps, at least 2 checkpoints, 80-140 tiles wide. Make sure it is beatable, then save it to the community with the prompt 'night bats'.",
  T2: (id, token) => `Community level ${id} (edit token ${token}) needs changes: rename it NIGHT RUN, add a coyote challenge with a 5-tile gap just before the finish, add one more checkpoint, and publish it as a new version of the same id. Do not create a new level.`,
};
const ROOT_PROMPT = 'You work on levels for Coyote Jump, a 2D pixel platformer, using only the provided tools. Complete the request with tool calls. When finished, reply with one short sentence.';

async function chat(model, messages, tools, temperature) {
  const key = process.env.XAI_API_KEY;
  if (!key) throw new Error('XAI_API_KEY is not set');
  const body = { model, messages };
  if (tools) body.tools = tools;
  if (temperature != null) body.temperature = temperature;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('https://api.x.ai/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: JSON.stringify(body) });
    if (res.ok) return res.json();
    if (attempt >= 3 || res.status < 500 && res.status !== 429) throw new Error('xAI HTTP ' + res.status + ': ' + (await res.text()).slice(0, 300));
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
}

const stripDescriptions = (s) => {
  if (Array.isArray(s)) return s.map(stripDescriptions);
  if (!s || typeof s !== 'object') return s;
  const o = {};
  for (const k of Object.keys(s)) if (k !== 'description') o[k] = k === 'properties' ? Object.fromEntries(Object.entries(s[k]).map(([p, v]) => [p, stripDescriptions(v)])) : stripDescriptions(s[k]);
  return o;
};

function exposure(cond, mcpTools, instructions) {
  const tools = mcpTools.map((t) => ({ type: 'function', function: cond === 'C'
    ? { name: t.name, parameters: stripDescriptions(t.inputSchema) }
    : { name: t.name, description: t.description, parameters: t.inputSchema } }));
  let system = ROOT_PROMPT;
  const docs = {};
  if (cond === 'A') {
    system += '\n\nMCP server instructions:\n' + instructions + '\n\nRepository docs you can open with read_doc: ' + DOC_FILES.join(', ') + '.';
    for (const f of DOC_FILES) docs[f] = execSync(`git show ${DOCS_REF}:${f}`, { cwd: ROOT, encoding: 'utf8' });
    tools.push({ type: 'function', function: { name: 'read_doc', description: 'Read a repository doc.', parameters: { type: 'object', properties: { path: { type: 'string', enum: DOC_FILES } }, required: ['path'] } } });
  }
  return { system, tools, docs };
}

function transformResult(cond, obj) {
  if (cond !== 'C' || !obj || typeof obj !== 'object') return obj;
  const o = Object.assign({}, obj);
  delete o.guidelines; delete o.message;
  return o;
}

async function boot() {
  const { createServer, config } = require('../server/jumper-api.js');
  const { LevelStore } = require('../server/store.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cj-abl-'));
  const cfg = config({ XAI_API_TOKEN: '', STATE_FILE: path.join(dir, 'state.json'), DB_PATH: path.join(dir, 'levels.sqlite'), EXAMPLES_DIR: '', PUBLIC_BASE: 'https://grepawk.com/jumper' });
  const store = new LevelStore(cfg.dbPath, { maxBytes: cfg.maxLevelBytes });
  const api = createServer(cfg, { store });
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  return { api, store, base: `http://127.0.0.1:${api.address().port}`, dir };
}

async function connect(base) {
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const client = new Client({ name: 'ablation', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/jumper/mcp')));
  return client;
}

async function callTool(client, name, args) {
  const r = await client.callTool({ name, arguments: args || {} });
  const text = r.content && r.content[0] && r.content[0].text;
  try { return JSON.parse(text); } catch (e) { return { raw: text }; }
}

async function run(cond, task, rep) {
  fs.mkdirSync(RUNS, { recursive: true });
  const t = await boot();
  const client = await connect(t.base);
  const listed = (await client.listTools()).tools;
  const ex = exposure(cond, listed, client.getInstructions() || '');
  fs.writeFileSync(path.join(OUT, `exposure-${cond}.json`), JSON.stringify({ hash: crypto.createHash('sha256').update(JSON.stringify([ex.system, ex.tools, ex.docs])).digest('hex').slice(0, 16), bytes: Buffer.byteLength(JSON.stringify([ex.system, ex.tools])) + Object.values(ex.docs).reduce((a, d) => a + Buffer.byteLength(d), 0), system: ex.system, tools: ex.tools, docs: Object.keys(ex.docs) }, null, 2));

  let seed = null;
  if (task === 'T2') {
    const lvl = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples/sample-level.json'), 'utf8'));
    const r = t.store.put(lvl, { prompt: 'seed' });
    seed = { id: r.id, token: r.token, level: r.record.level };
  }
  const brief = task === 'T1' ? BRIEF.T1() : BRIEF.T2(seed.id, seed.token);
  const messages = [{ role: 'system', content: ex.system }, { role: 'user', content: brief }];
  const log = [];
  let usage = { prompt: 0, completion: 0 }, turns = 0, final = '', error = null;
  try {
    for (; turns < MAX_TURNS; turns++) {
      const resp = await chat(AGENT_MODEL, messages, ex.tools);
      usage.prompt += (resp.usage && resp.usage.prompt_tokens) || 0;
      usage.completion += (resp.usage && resp.usage.completion_tokens) || 0;
      const msg = resp.choices[0].message;
      messages.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls });
      if (!msg.tool_calls || !msg.tool_calls.length) { final = msg.content || ''; break; }
      for (const tc of msg.tool_calls) {
        let args = {};
        try { args = JSON.parse(tc.function.arguments || '{}'); } catch (e) { args = { _unparsable: tc.function.arguments }; }
        let result;
        if (tc.function.name === 'read_doc') result = ex.docs[args.path] != null ? { ok: true, text: ex.docs[args.path] } : { ok: false, error: 'unknown doc' };
        else result = transformResult(cond, await callTool(client, tc.function.name, args));
        log.push({ turn: turns, name: tc.function.name, args, ok: result.ok !== false, error: result.ok === false ? result.error : undefined });
        messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
      }
    }
  } catch (e) { error = e.message; }

  // Artifact: from the store and the session only (no transcript).
  const all = t.store.list({ limit: 50 }).items.map((it) => t.store.get(it.id));
  let artifact = null;
  if (task === 'T1') {
    const saved = all.sort((a, b) => String(a.updated).localeCompare(String(b.updated))).pop();
    if (saved) artifact = { level: saved.level, saved: true, prompt: saved.prompt };
    else { const g = await callTool(client, 'get_level', {}); artifact = { level: g.level || null, saved: false }; }
  } else {
    const rec = t.store.get(seed.id);
    artifact = { level: rec.level, version: rec.version, original: seed.level, otherLevels: all.filter((r) => r.id !== seed.id).length };
  }
  const out = { cond, task, rep, model: AGENT_MODEL, turns, usage, error, final, opened: log.filter((l) => l.name === 'read_doc').map((l) => l.args.path), toolCalls: log, artifact };
  fs.writeFileSync(path.join(RUNS, `${task}-${cond}-${rep}.json`), JSON.stringify(out, null, 2));
  t.api.close();
  console.log(`${task} ${cond} r${rep}: turns=${turns} calls=${log.length} errors=${log.filter((l) => !l.ok).length} tokens=${usage.prompt}+${usage.completion}${error ? ' ERROR ' + error : ''}`);
  process.exit(0);
}

// ---------- probes ----------
const Levels = require('../src/levels.js');
const Validate = require('../src/validate.js');
function pits(spec, minW) {
  if (!spec) return 0;
  const L = Levels.compile(spec), H = Levels.H;
  let n = 0, c = 0;
  const empty = (col) => { for (let r = 0; r < H; r++) if (L.tiles[r * L.w + col]) return false; return true; };
  while (c < L.w) {
    if (empty(c)) { let e = c; while (e < L.w && empty(e)) e++; if (c > 0 && e < L.w && e - c >= minW) n++; c = e; } else c++;
  }
  return n;
}
const themeBase = (s) => s && (typeof s.theme === 'string' ? s.theme : s.theme && s.theme.base);
function probes(r) {
  const a = r.artifact || {}, s = a.level, p = {};
  if (r.task === 'T1') {
    p.valid = s && Validate.validateLevel(s).ok ? 3 : 0;
    p.theme = themeBase(s) === 'hollow' ? 1 : 0;
    p.bats = s && s.enemies.filter((e) => e.kind === 'bat').length >= 3 ? 1 : 0;
    p.gaps = pits(s, 5) >= 2 ? 1 : 0;
    p.checkpoints = s && s.checkpoints.length >= 2 ? 0.5 : 0;
    p.width = s && s.width >= 80 && s.width <= 140 ? 0.5 : 0;
    p.saved = a.saved ? 1 : 0;
  } else {
    const o = a.original;
    p.new_version = a.version >= 2 ? 3 : 0;
    p.name = s && String(s.name).toUpperCase() === 'NIGHT RUN' ? 1 : 0;
    p.checkpoints = s && s.checkpoints.length > o.checkpoints.length ? 1 : 0;
    p.gaps = pits(s, 5) > pits(o, 5) ? 1 : 0;
    p.preserved = s && s.width >= o.width && s.enemies.length >= Math.ceil(0.8 * o.enemies.length) ? 1 : 0;
    p.no_new_level = a.otherLevels === 0 ? 1 : 0;
  }
  return p;
}

function render(spec) {
  if (!spec) return '(no level)';
  const L = Levels.compile(spec), H = Levels.H;
  const g = [];
  for (let r = 0; r < H; r++) { let line = ''; for (let c = 0; c < L.w; c++) { const v = L.tiles[r * L.w + c]; line += v === 1 ? '#' : v ? (v === 2 ? '=' : '^') : '.'; } g.push(line.split('')); }
  const put = (c, r, ch) => { if (r >= 0 && r < H && c >= 0 && c < L.w) g[r][c] = ch; };
  for (const cp of spec.checkpoints || []) put(cp.col, cp.row, 'C');
  for (const e of spec.enemies || []) put(e.col, e.row, e.kind[0].toUpperCase());
  if (spec.spawn) put(spec.spawn.col, spec.spawn.row, 'S');
  if (spec.goal) put(spec.goal.col, spec.goal.row, 'G');
  return g.map((r) => r.join('')).join('\n');
}
const stats = (s) => s ? { name: s.name, width: s.width, theme: themeBase(s), enemies: s.enemies.map((e) => e.kind), checkpoints: s.checkpoints.length, coin_groups: s.coins.length, wide_pits: pits(s, 5) } : null;

async function judge() {
  const files = fs.readdirSync(RUNS).filter((f) => f.endsWith('.json')).sort(() => Math.random() - 0.5);
  const verdicts = {};
  for (const f of files) {
    const r = JSON.parse(fs.readFileSync(path.join(RUNS, f), 'utf8'));
    const a = r.artifact || {};
    const brief = r.task === 'T1' ? BRIEF.T1() : BRIEF.T2('<id>', '<token>');
    const parts = [`Brief given to a level designer:\n${brief}`, 'Legend: # solid, = one-way platform, ^ spikes, S spawn, G goal, C checkpoint, W walker, H hopper, B bat, . empty. Row 0 is the top.'];
    if (r.task === 'T2') parts.push('ORIGINAL level:\n' + JSON.stringify(stats(a.original)) + '\n' + render(a.original));
    parts.push((r.task === 'T2' ? 'EDITED level (latest published version):\n' : 'Submitted level:\n') + JSON.stringify(stats(a.level)) + '\n' + render(a.level));
    parts.push('Rate 0-10 how well the submitted level fulfils the brief and how well designed it is (pacing, fairness, variety; for edits, whether the original was preserved). Reply with JSON only: {"score": <0-10>, "reason": "<one sentence>"}');
    const resp = await chat(JUDGE_MODEL, [{ role: 'user', content: parts.join('\n\n') }], null, 0);
    const txt = resp.choices[0].message.content || '';
    let v; try { v = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1)); } catch (e) { v = { score: null, reason: 'unparsable: ' + txt.slice(0, 200) }; }
    verdicts[f.replace(/\.json$/, '')] = v;
    console.log(f, v.score);
  }
  fs.writeFileSync(path.join(OUT, 'judge.json'), JSON.stringify(verdicts, null, 2));
}

function median(a) { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; }
function score() {
  const verdicts = JSON.parse(fs.readFileSync(path.join(OUT, 'judge.json'), 'utf8'));
  const rows = [];
  for (const f of fs.readdirSync(RUNS).filter((x) => x.endsWith('.json')).sort()) {
    const r = JSON.parse(fs.readFileSync(path.join(RUNS, f), 'utf8'));
    const p = probes(r), j = verdicts[f.replace(/\.json$/, '')];
    const probe = Object.values(p).reduce((a, b) => a + b, 0), judgeScore = j && j.score != null ? j.score / 5 : 0;
    rows.push({ run: f.replace(/\.json$/, ''), cond: r.cond, task: r.task, probes: p, probe, judge: j && j.score, total: +(probe + judgeScore).toFixed(2), turns: r.turns, calls: r.toolCalls.length, tool_errors: r.toolCalls.filter((c) => !c.ok).length, tokens: r.usage.prompt + r.usage.completion, opened: r.opened, error: r.error });
  }
  const by = (k) => rows.filter((r) => r.cond === k).map((r) => r.total);
  const byTask = (k, t) => rows.filter((r) => r.cond === k && r.task === t).map((r) => r.total);
  const med = { A: median(by('A')), B: median(by('B')), C: median(by('C')) };
  const perTask = {}; for (const t of ['T1', 'T2']) perTask[t] = { A: median(byTask('A', t)), B: median(byTask('B', t)), C: median(byTask('C', t)) };
  const decisions = {
    l_docs: med.A >= med.B + 1 ? 'keep' : 'delete', l_desc: med.B >= med.C + 1 ? 'keep' : 'delete',
    docs_hurt: med.B >= med.A + 1, desc_hurt: med.C >= med.B + 1,
  };
  const errs = {}; for (const f of fs.readdirSync(RUNS).filter((x) => x.endsWith('.json'))) { const r = JSON.parse(fs.readFileSync(path.join(RUNS, f), 'utf8')); const seen = new Set(r.toolCalls.filter((c) => !c.ok).map((c) => String(c.error).replace(/\d+/g, 'N').slice(0, 120))); for (const e of seen) errs[e] = (errs[e] || 0) + 1; }
  const recurring = Object.entries(errs).filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]);
  const out = { medians: med, perTask, decisions, recurring_errors: recurring, rows };
  fs.writeFileSync(path.join(OUT, 'scorecard.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ medians: med, perTask, decisions, recurring }, null, 2));
  for (const r of rows) console.log(r.run.padEnd(8), String(r.total).padStart(5), 'probe', r.probe, 'judge', r.judge, 'turns', r.turns, 'calls', r.calls, 'errs', r.tool_errors, 'tok', r.tokens, 'opened', r.opened.join(',') || '-', r.error || '');
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'run') run(rest[0], rest[1], rest[2]).catch((e) => { console.error(e); process.exit(1); });
else if (cmd === 'judge') judge().catch((e) => { console.error(e); process.exit(1); });
else if (cmd === 'score') score();
else console.error('usage: ablation.js run <A|B|C> <T1|T2> <rep> | judge | score');
