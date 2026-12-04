const test = require('node:test');
const assert = require('node:assert');
const { Session } = require('../src/levelgen.js');
require('../src/edit.js');

function built() {
  const s = new Session();
  s.call('new_level', { name: 'Edit Me', theme: 'meadow' });
  s.call('start_area', {});
  s.call('ground', { length: 10, coins: 3 });
  s.call('gap', { width: 3 });
  s.call('enemy_gauntlet', { kinds: ['walker'], count: 1, length: 10 });
  s.call('end_area', {});
  return s;
}

test('describe_level lists component indexes and x ranges', () => {
  const s = built();
  const d = s.describe();
  assert.ok(d.ok && d.ended && d.components.length >= 5);
  assert.strictEqual(d.components[0].type, 'start_area');
  assert.ok(d.components[0].from === 0 && d.components[0].to > 0);
  assert.ok(d.summary.includes('[0] start_area'));
  assert.ok(d.enemies.length === 1 && d.enemies[0].kind === 'walker');
});

test('insert, replace, remove, undo, and set_meta return validator + summary', () => {
  const s = built();
  const w0 = s.level().width;
  const ins = s.insertComponent(2, 'coyote_challenge', { gap_width: 5 });
  assert.ok(ins.ok && ins.validation.valid, JSON.stringify(ins.validation));
  assert.ok(ins.summary.includes('coyote_challenge'));
  assert.ok(s.level().width > w0);
  const rep = s.replaceComponent(1, 'ground', { length: 14, coins: 4 });
  assert.ok(rep.ok && rep.validation.valid, JSON.stringify(rep.validation));
  assert.ok(rep.summary.includes('ground'));
  const rem = s.removeComponent(2); // the coyote_challenge
  assert.ok(rem.ok, rem.error);
  const undone = s.undoEdit();
  assert.ok(undone.ok);
  const meta = s.call('set_meta', { name: 'Renamed', theme: 'canyon' });
  assert.ok(meta.ok);
  const report = s.report('after meta');
  assert.ok(report.ok && report.name === 'Renamed');
});

test('move_enemy and remove_enemy', () => {
  const s = built();
  const r = s.call('move_enemy', { index: 0, col: 12, row: 8 });
  assert.ok(r.ok);
  assert.strictEqual(s.level().enemies[0].col, 12);
  const d = s.call('remove_enemy', { index: 0 });
  assert.ok(d.ok);
  assert.strictEqual(s.level().enemies.length, 0);
});

test('openFrom a finished spec (no log) can insert a gap and still validate', () => {
  const src = built();
  const spec = src.level();
  const s = new Session();
  const opened = s.openFrom(spec, null);
  assert.ok(opened.ok && opened.mode === 'spec');
  const d = s.describe();
  assert.ok(d.components.some((c) => c.type === 'start_area'));
  const gapIndex = d.components.findIndex((c) => c.type === 'ground' && c.index > 0);
  const r = s.insertComponent(gapIndex, 'gap', { width: 3 });
  assert.ok(r.ok, r.error);
  assert.ok(r.validation && r.validation.valid, JSON.stringify(r.validation));
});

test('openFrom with a log replays and allows replace', () => {
  const src = built();
  const s = new Session();
  assert.ok(s.openFrom(src.level(), src.exportLog()).ok);
  assert.strictEqual(s.describe().components[0].type, 'start_area');
  const r = s.replaceComponent(1, 'ground', { length: 12, coins: 4 });
  assert.ok(r.ok && r.validation.valid);
});
