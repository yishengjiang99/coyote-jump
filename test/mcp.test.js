const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { createServer, config } = require('../server/jumper-api.js');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cj-mcp-'));
  const cfg = config({ XAI_API_TOKEN: '', STATE_FILE: path.join(dir, 'state.json'), DB_PATH: path.join(dir, 'levels.sqlite'), EXAMPLES_DIR: '', PUBLIC_BASE: 'https://grepawk.com/jumper' });
  const api = createServer(cfg);
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${api.address().port}`;
  return { api, base, close: () => api.close() };
}

async function connect(base) {
  const transport = new StreamableHTTPClientTransport(new URL(base + '/jumper/mcp'));
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(transport);
  return { client, transport };
}

async function tool(client, name, args) {
  const r = await client.callTool({ name, arguments: args || {} });
  const text = r.content && r.content[0] && r.content[0].text;
  return { raw: r, json: text ? JSON.parse(text) : null };
}

test('MCP lists build + share tools, not generate; can build, save, list, fork, get', async () => {
  const t = await boot();
  const { client } = await connect(t.base);
  try {
    const listed = await client.listTools();
    const names = listed.tools.map((x) => x.name);
    assert.ok(names.includes('new_level') && names.includes('validate_level') && names.includes('save_level') && names.includes('share_level'));
    assert.ok(names.includes('list_levels') && names.includes('browse_levels') && names.includes('fork_level') && names.includes('get_level'));
    assert.ok(!names.includes('generate') && !names.some((n) => /grok|generate_level/.test(n)));

    const calls = [
      ['new_level', { name: 'Mcp Test', theme: 'sky' }],
      ['start_area', {}],
      ['ground', { length: 10, coins: 3 }],
      ['gap', { width: 3 }],
      ['ground', { length: 8 }],
      ['end_area', {}],
      ['validate_level', {}],
    ];
    for (const [n, a] of calls) {
      const r = await tool(client, n, a);
      assert.ok(r.json && r.json.ok !== false, n + ' ' + JSON.stringify(r.json));
    }
    const saved = await tool(client, 'save_level', { prompt: 'a short sky hop', author_label: 'Claude' });
    assert.ok(saved.json.ok && saved.json.id && saved.json.url === 'https://grepawk.com/jumper/?l=' + saved.json.id && saved.json.edit_token, JSON.stringify(saved.json));

    const listedLevels = await tool(client, 'browse_levels', { sort: 'new' });
    assert.ok(listedLevels.json.items.some((i) => i.id === saved.json.id));

    const forked = await tool(client, 'fork_level', { id: saved.json.id, author_label: 'Remix' });
    assert.ok(forked.json.ok && forked.json.forked_from === saved.json.id && forked.json.id !== saved.json.id, JSON.stringify(forked.json));

    const got = await tool(client, 'get_level', { id: forked.json.id });
    assert.ok(got.json.ok && got.json.level && got.json.parent_name === 'Mcp Test');
  } finally {
    try { await client.close(); } catch (e) { /* ignore */ }
    t.close();
  }
});

test('MCP session is isolated per client', async () => {
  const t = await boot();
  const a = await connect(t.base);
  const b = await connect(t.base);
  try {
    await tool(a.client, 'new_level', { name: 'Alpha', theme: 'meadow' });
    await tool(b.client, 'new_level', { name: 'Beta', theme: 'canyon' });
    const ga = await tool(a.client, 'get_level', {});
    const gb = await tool(b.client, 'get_level', {});
    assert.strictEqual(ga.json.level.name, 'Alpha');
    assert.strictEqual(gb.json.level.name, 'Beta');
  } finally {
    try { await a.client.close(); } catch (e) { /* ignore */ }
    try { await b.client.close(); } catch (e) { /* ignore */ }
    t.close();
  }
});

test('two MCP sessions: save in A, open/edit/update in B, latest and versions', async () => {
  const t = await boot();
  const a = await connect(t.base);
  const b = await connect(t.base);
  try {
    for (const [n, args] of [
      ['new_level', { name: 'Iter Edit', theme: 'meadow' }],
      ['start_area', {}],
      ['ground', { length: 10, coins: 3 }],
      ['gap', { width: 3 }],
      ['ground', { length: 8 }],
      ['end_area', {}],
      ['validate_level', {}],
    ]) {
      const r = await tool(a.client, n, args);
      assert.ok(r.json && r.json.ok !== false, n + JSON.stringify(r.json));
    }
    const saved = await tool(a.client, 'save_level', { prompt: 'iterative design' });
    assert.ok(saved.json.ok && saved.json.id && saved.json.play_url && saved.json.edit_token, JSON.stringify(saved.json));
    assert.match(saved.json.message || '', /Keep edit_token/i);
    const id = saved.json.id, token = saved.json.edit_token, w1 = saved.json.width || saved.json.level.width;

    const opened = await tool(b.client, 'open_level', { id });
    assert.ok(opened.json.ok && opened.json.summary, JSON.stringify(opened.json));
    const desc = await tool(b.client, 'describe_level', {});
    assert.ok(desc.json.components.some((c) => c.type === 'gap'));
    const ins = await tool(b.client, 'insert_component', { at: 2, type: 'coyote_challenge', params: { gap_width: 5 } });
    assert.ok(ins.json.ok && ins.json.validation && ins.json.validation.valid, JSON.stringify(ins.json.validation));
    const upd = await tool(b.client, 'update_level', { id, edit_token: token, prompt: 'second version' });
    assert.ok(upd.json.ok && upd.json.version === 2, JSON.stringify(upd.json));
    const wrong = await tool(b.client, 'update_level', { id, edit_token: 'wrong' });
    assert.ok(wrong.json.ok === false && /fork_level/.test(wrong.json.error));

    const latest = await tool(b.client, 'get_level', { id });
    const v1 = await tool(b.client, 'get_level', { id, version: 1 });
    assert.ok(latest.json.level.width > v1.json.level.width);
    assert.strictEqual(v1.json.prompt, 'iterative design');
    assert.strictEqual(latest.json.prompt, 'second version');
    const vers = await tool(b.client, 'list_versions', { id });
    assert.deepStrictEqual(vers.json.items.map((i) => i.version), [1, 2]);
  } finally {
    try { await a.client.close(); } catch (e) { /* ignore */ }
    try { await b.client.close(); } catch (e) { /* ignore */ }
    t.close();
  }
});

test('get_level with a name instead of an id says to omit id', async () => {
  const t = await boot();
  const { client } = await connect(t.base);
  try {
    const r = await tool(client, 'get_level', { id: 'night_bats' });
    assert.strictEqual(r.json.code, 'bad_id');
    assert.match(r.json.hint, /Omit id/);
  } finally {
    try { await client.close(); } catch (e) { /* ignore */ }
    t.close();
  }
});
