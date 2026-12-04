const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { LevelStore, cleanPrompt, isBlocked } = require('../server/store.js');
const Minimap = require('../src/minimap.js');

const sample = () => JSON.parse(fs.readFileSync(path.join(__dirname, '../examples/sample-level.json'), 'utf8'));

function open() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cj-db-'));
  return { store: new LevelStore(path.join(dir, 'levels.sqlite')), dir };
}

test('minimap summary covers width, pits, enemies, spawn and goal', () => {
  const sum = Minimap.summarize(sample());
  assert.strictEqual(sum.w, 123);
  assert.ok(sum.ground.length === 123 && sum.ground.some((h) => h >= 0) && sum.enemies.length > 0);
  assert.ok(sum.spawn && sum.goal);
});

test('store save/load/fork/plays/slur/migrate', () => {
  const { store, dir } = open();
  try {
    const r = store.put(sample(), { prompt: '  icy\n\nnight  ', author_label: 'Ada' });
    assert.ok(r.ok && r.token && r.record.prompt === 'icy night');
    assert.strictEqual(store.get(r.id).name, 'Moonlit Ledges');
    assert.ok(store.checkToken(r.id, r.token));
    assert.ok(!store.checkToken(r.id, 'nope'));
    const p1 = store.touchPlay(r.id, 'aaa');
    const p1b = store.touchPlay(r.id, 'aaa');
    const p2 = store.touchPlay(r.id, 'bbb');
    assert.ok(p1.incremented && !p1b.incremented && p2.incremented && p2.plays === 2);
    const f = store.fork(r.id, { author_label: 'Bea' });
    assert.ok(f.ok && f.id !== r.id && f.record.forked_from === r.id && f.record.parent_name === 'Moonlit Ledges');
    assert.strictEqual(store.put({ version: 1, name: 'Bad' }).code, 'invalid_level');
    assert.strictEqual(store.put(sample(), { prompt: 'nigger' }).code, 'blocked');
    assert.ok(!isBlocked('night bats'));
    // migrate file-stored levels
    const files = path.join(dir, 'legacy');
    fs.mkdirSync(files);
    const id = 'abcd1234';
    fs.writeFileSync(path.join(files, id + '.json'), JSON.stringify({ id, prompt: 'legacy prompt', level: Object.assign({}, sample(), { name: 'Legacy Run' }) }));
    const mig = store.migrateFiles(files);
    assert.ok(mig.migrated >= 1);
    const list = store.list({ sort: 'new' });
    assert.ok(list.items.some((i) => i.name === 'Legacy Run' && i.prompt_snippet === 'legacy prompt'));
  } finally { store.close(); }
});

test('cleanPrompt caps length and strips controls', () => {
  assert.strictEqual(cleanPrompt('a\u0000b\r\nc', 10), 'a b c');
  assert.strictEqual(cleanPrompt('x'.repeat(300), 200).length, 200);
});

test('update publishes a new version; wrong token is rejected', () => {
  const { store } = open();
  try {
    const { Session } = require('../src/levelgen.js');
    require('../src/edit.js');
    const s = new Session();
    s.call('new_level', { name: 'V1', theme: 'sky' });
    s.call('start_area', {}); s.call('ground', { length: 10 }); s.call('gap', { width: 3 }); s.call('ground', { length: 8 }); s.call('end_area', {});
    const r = store.put(s.level(), { prompt: 'first', build_log: s.exportLog() });
    assert.ok(r.ok && r.token);
    s.insertComponent(2, 'coyote_challenge', { gap_width: 4 });
    s.call('set_meta', { name: 'V2' });
    const u = store.update(r.id, r.token, s.level(), { prompt: 'edited', build_log: s.exportLog() });
    assert.ok(u.ok && u.version === 2);
    assert.ok(store.get(r.id).level.width > store.get(r.id, 1).level.width);
    assert.strictEqual(store.get(r.id, 1).prompt, 'first');
    assert.strictEqual(store.get(r.id, 1).name, 'V1');
    assert.strictEqual(store.get(r.id).prompt, 'edited');
    assert.strictEqual(store.get(r.id).name, 'V2');
    assert.strictEqual(store.listVersions(r.id).items[0].prompt, 'first');
    const bad = store.update(r.id, 'not-the-token', s.level(), {});
    assert.strictEqual(bad.code, 'unauthorized');
    assert.match(bad.error, /fork_level/);
    assert.deepStrictEqual(store.listVersions(r.id).items.map((i) => i.version), [1, 2]);
  } finally { store.close(); }
});

test('an invalid level error names the first validator error', () => {
  const { store } = open();
  const lvl = sample(); lvl.goal.col = 500;
  const r = store.evaluate(lvl, {});
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /not saved: goal\.col must be <= 399/);
  assert.ok(r.hint && r.errors.length);
});
