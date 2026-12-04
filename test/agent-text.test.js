// Agent-facing text is checked against the code here instead of being trusted (see eval/PREREGISTRATION.md).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const Core = require('../src/core.js');
const Levels = require('../src/levels.js');
const { Session, TOOL_DEFS, GUIDELINES } = require('../src/levelgen.js');
const { mcpTools } = require('../server/mcp-http.js');
const { config, AGENT_TOOLS, systemPrompt } = require('../server/jumper-api.js');

const README = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
const TOOLS = mcpTools();
const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

function texts(schema, out) {
  if (Array.isArray(schema)) { for (const s of schema) texts(s, out); return out; }
  if (!schema || typeof schema !== 'object') return out;
  if (typeof schema.description === 'string') out.push(schema.description);
  for (const k of Object.keys(schema)) if (k !== 'description') texts(schema[k], out);
  return out;
}
function paramNames(schema, out) {
  if (Array.isArray(schema)) { for (const s of schema) paramNames(s, out); return out; }
  if (!schema || typeof schema !== 'object') return out;
  if (schema.properties) for (const p of Object.keys(schema.properties)) out.add(p);
  for (const k of Object.keys(schema)) paramNames(schema[k], out);
  return out;
}
const PARAMS = paramNames(TOOLS.map((t) => t.inputSchema), new Set());
const identifiers = (s) => s.match(/\b[a-z]+(?:_[a-z]+)+\b/g) || [];

test('the MCP server exposes 36 uniquely named tools (the blog posts say 36)', () => {
  assert.strictEqual(TOOLS.length, 36);
  assert.strictEqual(TOOL_NAMES.size, 36);
});

test('every snake_case name in MCP tool text is a real tool or parameter', () => {
  for (const t of TOOLS) {
    for (const s of [t.description, ...texts(t.inputSchema, [])]) {
      for (const id of identifiers(s)) assert.ok(TOOL_NAMES.has(id) || PARAMS.has(id), `${t.name}: "${id}" is not a tool or parameter`);
    }
  }
});

test('Grok backend text only names tools Grok is given', () => {
  const grokTools = new Set(AGENT_TOOLS);
  const grokText = [systemPrompt(), ...GUIDELINES(), ...TOOL_DEFS.filter((d) => grokTools.has(d.name)).flatMap((d) => [d.description, ...texts(d.parameters, [])])];
  for (const s of grokText) for (const id of identifiers(s)) {
    if (TOOL_NAMES.has(id)) assert.ok(grokTools.has(id), `Grok text mentions ${id}, which Grok cannot call`);
  }
  for (const n of AGENT_TOOLS) assert.ok(TOOL_DEFS.some((d) => d.name === n), n);
});

test('README numbers match the code', () => {
  const cfg = config({});
  const claims = [
    [/the (\d+) level-building tools/, TOOL_DEFS.length],
    [/MCP server with (\d+) tools/, TOOLS.length],
    [/(\d+) Grok generations per IP per hour/, cfg.ipLimit],
    [/(\d+) per day overall/, cfg.dailyCap],
    [/(\d+) saves per IP per hour/, cfg.saveIpLimit],
    [/(\d+) MCP tool\s+calls per IP per hour/, cfg.mcpIpLimit],
    [/\*\*Coyote time:\*\* (\d+) ms/, Math.round(Core.P.COYOTE_TICKS * 1000 / 60)],
    [/100 ms \((\d+) ticks\)/, Core.P.COYOTE_TICKS],
    [/\*\*Jump buffering:\*\* (\d+) ms/, Math.round(Core.P.BUFFER_TICKS * 1000 / 60)],
    [/^(\d+) levels, 3 enemy types/m, Levels.count],
  ];
  for (const [re, want] of claims) {
    const m = README.match(re);
    assert.ok(m, `README no longer matches ${re}; update this test with the README`);
    assert.strictEqual(Number(m[1]), want, `README says ${m[0]}, code says ${want}`);
  }
  assert.match(README, /https:\/\/grepawk\.com\/jumper\/mcp/);
});

test('every repo path the README names exists', () => {
  const paths = new Set();
  for (const m of README.matchAll(/\]\((?!https?:)([^)#?]+)\)/g)) paths.add(m[1]);
  for (const m of README.matchAll(/`((?:src|server|tools|test|schema|examples|deploy|docs)\/[\w./-]+|tools\.json|index\.html)`/g)) paths.add(m[1]);
  assert.ok(paths.size > 5);
  for (const p of paths) assert.ok(fs.existsSync(path.join(root, p)), `README names ${p}, which does not exist`);
});

test('a failed tool call changes nothing', () => {
  const s = new Session();
  s.call('new_level', { name: 'Atomic' }); s.call('start_area', {}); s.call('ground', { length: 4 });
  const before = JSON.stringify(s.call('get_level', {}).level);
  const bad = [['gap', { width: 9 }], ['checkpoint', { back: 20 }], ['ground', { length: 3, top: 1 }], ['stairs', { steps: 6, step_height: 3 }], ['nope', {}]];
  for (const [name, args] of bad) {
    assert.strictEqual(s.call(name, args).ok, false, name);
    assert.strictEqual(JSON.stringify(s.call('get_level', {}).level), before, `${name} changed the level`);
  }
});

// Recurring agent mistakes from eval/results (3+ of 18 runs each).
test('building after end_area: the error says how to insert or reopen', () => {
  const s = new Session();
  for (const [n, a] of [['new_level', { name: 'Done' }], ['start_area', {}], ['ground', { length: 6 }], ['end_area', {}]]) assert.ok(s.call(n, a).ok, n);
  const r = s.call('coyote_challenge', {});
  assert.strictEqual(r.ok, false);
  assert.match(r.hint, /insert_component \{type:"coyote_challenge"/);
  assert.match(r.hint, /undo/);
});

test('checkpoint back out of range: the hint gives a value that works', () => {
  const s = new Session();
  s.call('new_level', { name: 'Back' }); s.call('start_area', {}); s.call('ground', { length: 5 });
  const r = s.call('checkpoint', { back: 12 });
  assert.strictEqual(r.ok, false);
  const max = Number(r.hint.match(/between 0 and (\d+)/)[1]);
  assert.strictEqual(s.call('checkpoint', { back: max + 1 }).ok, false);
  assert.strictEqual(s.call('checkpoint', { back: max }).ok, true);
});
