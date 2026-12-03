const test = require('node:test');
const assert = require('node:assert');
const Core = require('../src/core.js');
const Levels = require('../src/levels.js');
const { crossGap, gapWorld } = require('../src/solver.js');
const { T, P, DT } = Core;

const flat = () => Core.worldFromRows([
  '..............................',
  '..............................',
  '..............................',
  '..............................',
  '..............................',
  '..............................',
  '#########.....################', // gap at cols 9..13
  '#########.....################',
  '#########.....################',
]);
const IDLE = { left: false, right: false, jumpHeld: false, jumpPressed: false };
const standing = (w, x = 20) => {
  const p = new Core.Player(x, 6 * T - P.H);
  for (let i = 0; i < 5; i++) p.update(IDLE, w);
  assert.ok(p.onGround);
  return p;
};

test('coyote window is 100 ms (6 ticks) after walking off a ledge', () => {
  assert.strictEqual(Math.round(P.COYOTE_TICKS * DT * 1000), 100);
  const results = [];
  for (let delay = 1; delay <= 9; delay++) {
    const w = flat(), p = standing(w, 60);
    let air = 0, jumped = false;
    for (let i = 0; i < 200 && !jumped; i++) {
      const press = !p.onGround && air === delay;
      const ev = p.update({ ...IDLE, right: true, jumpPressed: press, jumpHeld: press }, w);
      jumped = ev.jumped;
      if (!p.onGround) air++;
    }
    results.push(jumped);
  }
  assert.deepStrictEqual(results, [true, true, true, true, true, true, false, false, false]);
});

test('jump input before leaving the ground still jumps normally', () => {
  const w = flat(), p = standing(w);
  const ev = p.update({ ...IDLE, jumpPressed: true, jumpHeld: true }, w);
  assert.ok(ev.jumped && !ev.coyoteJump);
  assert.ok(p.vy < 0);
});

test('coyote jump cannot be used twice: no double jump', () => {
  const w = flat(), p = standing(w, 60);
  let jumps = 0, air = 0;
  for (let i = 0; i < 120; i++) {
    const press = !p.onGround && air >= 2 && air % 2 === 0;       // mash jump while airborne
    const ev = p.update({ ...IDLE, right: true, jumpPressed: press, jumpHeld: true }, w);
    if (ev.jumped) jumps++;
    if (!p.onGround) air++;
    if (p.onGround && air > 0) break;
    if (p.y > 9 * T) break;
  }
  assert.strictEqual(jumps, 1);
});

test('a jump from the ground clears coyote immediately', () => {
  const w = flat(), p = standing(w);
  p.update({ ...IDLE, jumpPressed: true, jumpHeld: true }, w);
  assert.strictEqual(p.coyote, 0);
  const ev = p.update({ ...IDLE, jumpPressed: true, jumpHeld: true }, w);
  assert.ok(!ev.jumped);
});

test('stomp bounce clears coyote so it cannot grant a second jump', () => {
  const w = flat(), p = standing(w);
  p.bounce(true);
  assert.strictEqual(p.coyote, 0);
  const ev = p.update({ ...IDLE, jumpPressed: true }, w);
  assert.ok(!ev.jumped);
});

test('jump buffer: press up to 100 ms before landing and you jump on landing', () => {
  const run = (pressTicksBeforeLanding) => {
    const w = flat();
    const probe = new Core.Player(20, 1 * T);
    let landTick = -1;
    for (let i = 0; i < 200; i++) { if (probe.update(IDLE, w).landed) { landTick = i; break; } }
    const p = new Core.Player(20, 1 * T);
    let jumped = false;
    for (let i = 0; i <= landTick + 20; i++) {
      const press = i === landTick - pressTicksBeforeLanding;
      const ev = p.update({ ...IDLE, jumpPressed: press, jumpHeld: false }, w);
      if (ev.jumped) { jumped = true; assert.ok(ev.bufferedJump); break; }
    }
    return jumped;
  };
  assert.ok(run(0));
  assert.ok(run(3));
  assert.ok(run(5));
  assert.ok(!run(6));
  assert.ok(!run(10));
});

test('variable jump height: hold is high, tap is a short hop', () => {
  const apex = (hold) => {
    const w = flat(), p = standing(w);
    const y0 = p.y; let top = y0;
    p.update({ ...IDLE, jumpPressed: true, jumpHeld: true }, w);
    for (let i = 0; i < 90; i++) { p.update({ ...IDLE, jumpHeld: hold }, w); top = Math.min(top, p.y); if (p.onGround) break; }
    return y0 - top;
  };
  const hi = apex(true), lo = apex(false);
  assert.ok(hi >= 48 && hi <= 64, 'high ' + hi);
  assert.ok(lo >= 8 && lo <= 24, 'low ' + lo);
  assert.ok(hi > lo * 2.5);
});

test('collision: running on flat ground never snags and y stays put', () => {
  const w = Core.worldFromRows([
    '....................................',
    '....................................',
    '....................................',
    '....................................',
    '....................................',
    '....................................',
    '####################################',
    '####################################',
  ]);
  const p = new Core.Player(20, 6 * T - P.H);
  let maxX = 0;
  for (let i = 0; i < 400; i++) {
    p.update({ ...IDLE, right: true }, w);
    assert.strictEqual(p.y, 6 * T - P.H);
    assert.ok(p.x >= maxX); maxX = p.x;
    if (i > 15 && p.x < 33 * T) assert.ok(p.vx > 0);
  }
  assert.strictEqual(p.x, 36 * T - P.W); // stopped flush against the invisible wall
});

test('collision: walls stop you flush, ceilings stop a jump', () => {
  const w = Core.worldFromRows([
    '..........',
    '######....',
    '..........',
    '..........',
    '......#...',
    '......#...',
    '##########',
  ]);
  const p = new Core.Player(2 * T, 6 * T - P.H);
  for (let i = 0; i < 120; i++) p.update({ ...IDLE, right: true }, w);
  assert.strictEqual(p.x, 6 * T - P.W);
  const q = new Core.Player(T, 6 * T - P.H);
  q.update({ ...IDLE, jumpPressed: true, jumpHeld: true }, w);
  for (let i = 0; i < 40; i++) q.update({ ...IDLE, jumpHeld: true }, w);
  assert.ok(q.y >= 2 * T, 'head stopped by ceiling tile, y=' + q.y);
});

test('one-way platforms: pass up through, land on top', () => {
  const w = Core.worldFromRows([
    '..........',
    '..........',
    '..........',
    '..........',
    '..====....',
    '..........',
    '..........',
    '##########',
  ]);
  const p = new Core.Player(2 * T + 3, 7 * T - P.H);
  p.update({ ...IDLE, jumpPressed: true, jumpHeld: true }, w);
  for (let i = 0; i < 90; i++) { p.update({ ...IDLE, jumpHeld: true }, w); if (p.onGround) break; }
  assert.ok(p.onGround);
  assert.strictEqual(p.y, 4 * T - P.H, 'landed on top of the one-way plank');
});

test('walker turns at ledges and walls', () => {
  const w = Core.worldFromRows([
    '................',
    '................',
    '................',
    '................',
    '.....########...',
    '.....########...',
  ]);
  const e = new Core.Walker(8 * T, 4 * T);
  const xs = [];
  for (let i = 0; i < 1200; i++) { e.update(w); xs.push(e.x); assert.ok(e.y === 4 * T - 10); }
  assert.ok(Math.min(...xs) >= 5 * T - 1 && Math.max(...xs) + e.w <= 13 * T + 1);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 40, 'it actually patrols');
});

test('flyer follows a sine path and hopper hops', () => {
  const f = new Core.Flyer(100, 80, 40, 12);
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (let i = 0; i < 2000; i++) { f.update(); minX = Math.min(minX, f.x); maxX = Math.max(maxX, f.x); minY = Math.min(minY, f.y); maxY = Math.max(maxY, f.y); }
  assert.ok(maxX - minX > 70 && maxY - minY > 20);
  const w = Core.worldFromRows(['....................', '....................', '....................', '....................', '####################']);
  const h = new Core.Hopper(100, 4 * T);
  let airborne = 0;
  for (let i = 0; i < 400; i++) { h.update(w, null); if (!h.onGround) airborne++; }
  assert.ok(airborne > 30);
});

test('coyote time is what makes the 5-tile gaps comfortable', () => {
  // 5 tiles is crossable for jump presses up to 100 ms after leaving the ledge...
  for (let d = 1; d <= 6; d++) assert.ok(crossGap(5, 9, 9, d), 'delay ' + d);
  assert.ok(!crossGap(5, 9, 9, 7));
  // ...and with coyote time switched off (strict engine) the same late presses fail.
  const saved = P.COYOTE_TICKS; P.COYOTE_TICKS = 0;
  try { for (let d = 1; d <= 6; d++) assert.ok(!crossGap(5, 9, 9, d), 'strict delay ' + d); }
  finally { P.COYOTE_TICKS = saved; }
});

test('every gap in every level is crossable with a late (coyote) jump', () => {
  for (let i = 0; i < Levels.count; i++) {
    const L = Levels.create(i);
    for (const g of Levels.findGaps(L)) {
      if (g.cols > 8) continue; // wide gaps are bridged by one-way platforms
      const okDelays = [1, 2, 3, 4, 5, 6].filter((d) => crossGap(g.cols, g.hl, g.hr, d));
      assert.ok(okDelays.length >= 3, `${L.name} gap at col ${g.col} (${g.cols} wide) has ${okDelays}`);
      assert.ok(okDelays.includes(6) || okDelays.includes(5), `${L.name} gap at ${g.col} needs a jump window near 100 ms`);
    }
  }
});
