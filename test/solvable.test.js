// Geometry check: a breadth-first search over macro moves (walk, jump with varied hold times)
// using the real player physics proves each level's terrain can be traversed from spawn to goal.
// Enemies are ignored (they can be stomped or avoided); spikes and pits are lethal.
const test = require('node:test');
const assert = require('node:assert');
const Core = require('../src/core.js');
const Levels = require('../src/levels.js');
const { T, P } = Core;

const Solver = require('../src/solver.js');
const solvable = (L) => Solver.traverse(L).ok;

for (let i = 0; i < Levels.count; i++) {
  test(`level ${i + 1} (${Levels.create(i).name}) can be traversed from spawn to goal`, () => {
    assert.ok(solvable(Levels.create(i)));
  });
}

test('every level has a goal, a spawn on solid ground, and coins', () => {
  for (let i = 0; i < Levels.count; i++) {
    const L = Levels.create(i);
    assert.ok(L.goal && L.coins.length >= 20);
    const types = new Set(L.enemies.map((e) => e.kind));
    assert.ok(types.size >= 1);
    const c = Math.floor((L.spawn.x + 5) / T), r = Math.floor((L.spawn.y + P.H + 1) / T);
    assert.strictEqual(L.tiles[r * L.w + c], 1);
  }
  const all = new Set(); for (let i = 0; i < Levels.count; i++) Levels.create(i).enemies.forEach((e) => all.add(e.kind));
  assert.deepStrictEqual([...all].sort(), ['flyer', 'hopper', 'walker']);
});

test('control: a 6-tile gap is not traversable (the search can fail)', () => {
  const L = Levels.create(0);
  for (let c = 16; c < 22; c++) for (let r = 9; r < L.h; r++) L.tiles[r * L.w + c] = 0;
  assert.ok(!solvable(L));
});
