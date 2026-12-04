const test = require('node:test');
const assert = require('node:assert');
const path = require('path'), fs = require('fs'), { spawn, spawnSync } = require('child_process');
const Schema = require('../src/schema.js');
const Levels = require('../src/levels.js');
const Validate = require('../src/validate.js');
const LevelURL = require('../src/levelurl.js');
const { Session, TOOL_DEFS, toolsJson } = require('../src/levelgen.js');
const root = path.join(__dirname, '..');

const run = (s, calls) => calls.map(([n, a]) => s.call(n, a || {}));
const okAll = (rs) => rs.forEach((r, i) => assert.ok(r.ok, `call ${i}: ${JSON.stringify(r)}`));
const base = (s) => run(s, [['new_level', { name: 'T' }], ['start_area', {}]]);

test('schema: accepts the shipped sample and rejects malformed levels with paths', () => {
  const sample = JSON.parse(fs.readFileSync(path.join(root, 'examples/sample-level.json'), 'utf8'));
  assert.deepStrictEqual(Schema.validate(Schema.LEVEL, sample), []);
  const bad = Validate.validateLevel({ version: 1, name: 'x', width: 10, spawn: { col: 1 }, segments: [{ type: 'ground', from: 0, to: 5 }, { type: 'lava' }], goal: { col: 1, row: 2 } });
  assert.ok(!bad.ok);
  const msgs = bad.errors.map((e) => e.message).join('\n');
  assert.match(msgs, /width must be >= 24/);
  assert.match(msgs, /spawn\.row is required/);
  assert.match(msgs, /segments\[0\]\.top is required/);
  assert.match(msgs, /type must be one of "ground"/);
  assert.ok(!Validate.validateLevel(null).ok);
});

test('tools.json and schema file are in sync with the source', () => {
  const r = spawnSync('node', [path.join(root, 'tools/build-tools.js'), '--check']);
  assert.strictEqual(r.status, 0, String(r.stderr));
  const t = toolsJson();
  assert.strictEqual(t.openai.length, TOOL_DEFS.length);
  for (const f of t.openai) {
    assert.strictEqual(f.type, 'function');
    assert.strictEqual(f.function.parameters.type, 'object', f.function.name + ' needs an object root schema');
    assert.ok(f.function.description.length > 20);
  }
  assert.deepStrictEqual(t.anthropic.map((x) => x.name), t.openai.map((x) => x.function.name));
  for (const x of t.anthropic) assert.strictEqual(x.input_schema.type, 'object');
});

test('components advance the cursor and build valid terrain', () => {
  const s = new Session(); base(s);
  assert.strictEqual(s.b.x, 8);
  okAll(run(s, [['ground', { length: 5, coins: 3 }], ['gap', { width: 3 }], ['stairs', { steps: 2, direction: 'up' }], ['floating_platforms', { count: 2, gap: 2 }], ['ground', { length: 6 }], ['spike_hop', {}], ['end_area', {}]]));
  const lvl = s.level();
  assert.ok(lvl && lvl.width >= 24 && lvl.goal);
  assert.ok(lvl.segments.some((x) => x.type === 'platform') && lvl.segments.some((x) => x.type === 'spikes'));
  const rep = Validate.validateLevel(lvl);
  assert.ok(rep.ok, JSON.stringify(rep.errors));
});

test('gap component rejects unjumpable widths and tells the model why', () => {
  const s = new Session(); base(s);
  const r = s.call('gap', { width: 6 });
  assert.ok(!r.ok); assert.match(r.error, /width must be <= 5/);
  const r2 = s.call('coyote_challenge', { gap_width: 5, rise: 3 });
  assert.ok(!r2.ok); assert.match(r2.error, /not jumpable \(max 3\)/); assert.match(r2.hint, /gap_width <= 3/);
  assert.strictEqual(s.b.x, 8, 'a failed call changes nothing');
});

test('ordering errors: checkpoint after a gap, components before start, after end', () => {
  const s = new Session();
  assert.match(s.call('ground', { length: 5 }).error, /No start area/);
  base(s); s.call('gap', { width: 2 });
  assert.match(s.call('checkpoint', {}).error, /No ground at the cursor/);
  s.call('ground', { length: 8 }); s.call('end_area', {});
  assert.match(s.call('ground', { length: 3 }).error, /already finished/);
  assert.ok(!s.call('nope', {}).ok);
  assert.match(s.call('ground', { length: 'x' }).error, /Invalid arguments/);
});

test('undo restores the previous state', () => {
  const s = new Session(); base(s);
  s.call('ground', { length: 5 }); const x = s.b.x;
  s.call('gap', { width: 3 }); assert.strictEqual(s.b.x, x + 3);
  assert.ok(s.call('undo').ok); assert.strictEqual(s.b.x, x);
  assert.ok(s.call('gap', { width: 2 }).ok);
});

test('coyote_challenge makes a 5-tile gap that validates and counts as a coyote gap', () => {
  const s = new Session(); base(s);
  okAll(run(s, [['coyote_challenge', {}], ['end_area', {}]]));
  const rep = Validate.validateLevel(s.level());
  assert.ok(rep.ok, JSON.stringify(rep.errors));
  assert.strictEqual(rep.stats.coyoteGaps, 1);
});

test('a 5-tile gap with a 2-row rise is beatable', () => {
  const s = new Session(); base(s);
  okAll(run(s, [['coyote_challenge', { gap_width: 5, rise: 2 }], ['end_area', {}]]));
  const rep = Validate.validateLevel(s.level());
  assert.ok(rep.ok, JSON.stringify(rep.errors));
});

test('validator rejects an unbeatable level and says why, with a fix hint', () => {
  const s = new Session(); base(s);
  okAll(run(s, [['ground', { length: 6 }]]));
  // sneak in a 7-wide pit with the low-level tools (components would refuse it)
  okAll(run(s, [['set_cursor', { col: 20 }], ['ground', { length: 10 }], ['end_area', {}]]));
  const rep = Validate.validateLevel(s.level());
  assert.ok(!rep.ok);
  const e = rep.errors[0];
  assert.match(e.message, /not beatable/);
  assert.match(e.message, /pit at columns 14-19 is 6 tiles wide|pit at columns \d+-\d+ is \d+ tiles wide/);
  assert.match(e.hint, /widest jump that works here is 5/);
  assert.match(e.hint, /Shrink the gap to 5 or less/);
  assert.doesNotMatch(e.hint, /Shrink the gap to 6 or less/);
  // the model fixes it and retries
  const t = new Session(); base(t);
  okAll(run(t, [['ground', { length: 6 }], ['gap', { width: 5 }], ['ground', { length: 10 }], ['end_area', {}]]));
  assert.ok(Validate.validateLevel(t.level()).ok);
});

test('validator catches bad placement: floating goal, buried and floating enemies', () => {
  const s = new Session(); base(s);
  okAll(run(s, [['ground', { length: 12 }], ['end_area', {}]]));
  const lvl = s.level();
  lvl.goal.row = 3;
  lvl.enemies.push({ kind: 'walker', col: 12, row: 2 }, { kind: 'hopper', col: 13, row: 10 });
  const rep = Validate.validateLevel(lvl);
  const m = rep.errors.map((x) => x.message).join('\n');
  assert.match(m, /nothing solid under the goal/);
  assert.match(m, /walker 0 at col 12 has no ground/);
  assert.match(m, /hopper 1 at col 13, row 10 is inside solid ground/);
});

test('validator rejects out-of-range segments and warns about tight or buried things', () => {
  const s = new Session(); base(s); okAll(run(s, [['ground', { length: 12 }], ['end_area', {}]]));
  const lvl = s.level();
  lvl.segments.push({ type: 'ground', from: 5, to: lvl.width + 5, top: 9 });
  assert.match(Validate.validateLevel(lvl).errors[0].message, /beyond the level width/);
  const l2 = s.level(); l2.coins.push({ type: 'coin', col: 3, row: 10 });
  const rep = Validate.validateLevel(l2);
  assert.ok(rep.ok); assert.ok(rep.warnings.some((w) => /inside solid ground/.test(w.message)));
});

test('play_url refuses invalid levels and round-trips valid ones', () => {
  const s = new Session(); base(s);
  assert.ok(!s.call('play_url', {}).ok);
  okAll(run(s, [['ground', { length: 8 }], ['end_area', {}]]));
  const r = s.call('play_url', { base_url: 'http://localhost:8000/' });
  assert.ok(r.ok && r.url.startsWith('http://localhost:8000/?level='));
  const back = LevelURL.decode(r.url.split('?level=')[1]);
  assert.deepStrictEqual(back, s.level());
  assert.deepStrictEqual(LevelURL.decode(JSON.stringify(back)), back);
  assert.throws(() => LevelURL.decode('%%%not json'), /not valid/);
  assert.ok(!s.call('play_url', { base_url: 'javascript:alert(1)' }).ok);
});

test('compile: spec becomes a playable level (tiles, enemies, coins, theme overrides)', () => {
  const sample = JSON.parse(fs.readFileSync(path.join(root, 'examples/sample-level.json'), 'utf8'));
  const L = Levels.compile(sample);
  assert.strictEqual(L.w, sample.width);
  assert.strictEqual(L.enemies.length, sample.enemies.length);
  assert.deepStrictEqual([...new Set(L.enemies.map((e) => e.kind))].sort(), ['flyer', 'hopper', 'walker']);
  assert.strictEqual(L.theme.grass, '#7fd6c2');
  assert.strictEqual(L.theme.dirt, Levels.THEMES.hollow.dirt);
});

test('sample level and every shipped call sequence validate', () => {
  const calls = JSON.parse(fs.readFileSync(path.join(root, 'examples/calls.json'), 'utf8'));
  const s = new Session(); okAll(calls.map((c) => s.call(c.name, c.arguments)));
  const rep = Validate.validateLevel(s.level());
  assert.ok(rep.ok, JSON.stringify(rep.errors));
  assert.deepStrictEqual(s.level(), JSON.parse(fs.readFileSync(path.join(root, 'examples/sample-level.json'), 'utf8')));
});

test('CLI: apply, validate and url', () => {
  const cli = path.join(root, 'tools/cli.js');
  const a = spawnSync('node', [cli, 'apply', path.join(root, 'examples/calls.json')]);
  assert.strictEqual(a.status, 0, String(a.stderr)); assert.ok(JSON.parse(a.stdout).ok);
  const v = spawnSync('node', [cli, 'validate', path.join(root, 'examples/sample-level.json')]);
  assert.strictEqual(v.status, 0);
  const u = spawnSync('node', [cli, 'url', path.join(root, 'examples/sample-level.json'), '--base', 'http://x/']);
  assert.match(String(u.stdout), /^http:\/\/x\/\?level=/);
  const t = JSON.parse(spawnSync('node', [cli, 'tools', 'anthropic']).stdout);
  assert.ok(t.find((x) => x.name === 'coyote_challenge'));
});

test('MCP server: initialize, list tools, call tools over stdio', async () => {
  const p = spawn('node', [path.join(root, 'tools/mcp-server.js')]);
  const replies = new Map(); let buf = '';
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (m.id != null) replies.get(m.id)?.(m); } });
  const rpc = (id, method, params) => new Promise((res) => { replies.set(id, res); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  try {
    const init = await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } });
    assert.ok(init.result.capabilities.tools);
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const list = await rpc(2, 'tools/list', {});
    assert.ok(list.result.tools.length >= 20 && list.result.tools[0].inputSchema.type === 'object');
    await rpc(3, 'tools/call', { name: 'new_level', arguments: { name: 'MCP' } });
    await rpc(4, 'tools/call', { name: 'start_area', arguments: {} });
    const bad = await rpc(5, 'tools/call', { name: 'gap', arguments: { width: 9 } });
    assert.strictEqual(bad.result.isError, true);
    await rpc(6, 'tools/call', { name: 'end_area', arguments: {} });
    const v = await rpc(7, 'tools/call', { name: 'validate_level', arguments: {} });
    assert.strictEqual(JSON.parse(v.result.content[0].text).valid, true);
  } finally { p.kill(); }
});
