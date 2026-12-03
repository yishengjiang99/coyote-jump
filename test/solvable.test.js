// Geometry check: a breadth-first search over macro moves (walk, jump with varied hold times)
// using the real player physics proves each level's terrain can be traversed from spawn to goal.
// Enemies are ignored (they can be stomped or avoided); spikes and pits are lethal.
const test = require('node:test');
const assert = require('node:assert');
const Core = require('../src/core.js');
const Levels = require('../src/levels.js');
const { T, P } = Core;

function solvable(L) {
  const world = Core.makeWorld(L.w, L.h, L.tiles);
  const lethal = (p) => {
    if (p.y > L.h * T + 20) return true;
    for (let r = Math.floor(p.y / T); r <= Math.floor((p.y + p.h) / T); r++)
      for (let c = Math.floor(p.x / T); c <= Math.floor((p.x + p.w) / T); c++)
        if (world.tileAt(c, r) === Core.TILE.SPIKE && Core.overlap(p, { x: c * T + 2, y: r * T + 8, w: 12, h: 8 })) return true;
    return false;
  };
  const clone = (p) => Object.assign(new Core.Player(0, 0), p);
  const start = new Core.Player(L.spawn.x, L.spawn.y);
  for (let i = 0; i < 4; i++) start.update({}, world);
  const seen = new Set(), queue = [start];
  const key = (p) => Math.round(p.x / 3) + ',' + Math.round(p.y / 3);
  seen.add(key(start));
  let expanded = 0;
  while (queue.length && expanded < 40000) {
    const s = queue.shift(); expanded++;
    if (s.x >= L.goal.x - 24 && s.onGround) return true;
    for (const dir of [1, -1]) for (const walk of [0, 4, 10, 24]) for (const hold of [0, 3, 8, 16, 40]) for (const late of hold ? [0, 3, 6] : [0]) {
      const p = clone(s); let ok = true, jumped = false, t = 0;
      const inp = (jp, jh) => ({ left: dir < 0, right: dir > 0, jumpPressed: jp, jumpHeld: jh });
      for (let i = 0; i < walk && ok; i++) { p.update(inp(false, false), world); if (lethal(p)) ok = false; }
      if (!ok) continue;
      if (hold) {
        // optional late press: walk on `late` more ticks first (coyote territory when at a ledge)
        for (let i = 0; i < late; i++) { p.update(inp(false, false), world); }
        for (let i = 0; i < hold; i++) { const ev = p.update(inp(i === 0, true), world); if (lethal(p)) { ok = false; break; } }
      }
      for (let i = 0; i < 90 && ok; i++) {
        if (p.onGround && (i > 0 || !hold)) break;
        p.update(inp(false, false), world);
        if (lethal(p)) ok = false;
      }
      if (!ok || !p.onGround) continue;
      const k = key(p);
      if (!seen.has(k)) { seen.add(k); queue.push(p); }
    }
  }
  return false;
}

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
