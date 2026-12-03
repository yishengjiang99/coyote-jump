/* Level data. Built with small helpers so gaps and heights are easy to tune. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.Levels = factory(root.Core);
})(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';
  const T = Core.T, H = 12;

  const THEMES = {
    meadow: { sky: ['#6ec6f2', '#8fd3f5', '#b0e0f8', '#d3effb'], sun: '#fff4b0', far: '#8fb8da', mid: '#6cb36f', grass: '#58b94f', grassHi: '#8ae06a', dirt: '#8a5a3b', dirtDk: '#6b4129', stone: '#a07a55', clouds: true },
    sky: { sky: ['#3d2f86', '#7a3f98', '#d4608b', '#f7a77c'], sun: '#ffd89a', far: '#5b3c8e', mid: '#3e2a70', grass: '#6fbf6a', grassHi: '#a2e08a', dirt: '#6a4a68', dirtDk: '#4f3550', stone: '#9a7a98', clouds: true },
    hollow: { sky: ['#0f1c3a', '#173052', '#1f4666', '#2a5f78'], sun: '#cfe9ff', far: '#1b3d5a', mid: '#122c45', grass: '#4fa8a0', grassHi: '#86d9c8', dirt: '#3f4a5e', dirtDk: '#2c3547', stone: '#6a7890', clouds: false, stars: true },
    canyon: { sky: ['#ff9e5e', '#ff8c5a', '#e8665f', '#b94a6a'], sun: '#ffe9a8', far: '#b4475c', mid: '#8a3550', grass: '#e0a64e', grassHi: '#ffd37a', dirt: '#a8503c', dirtDk: '#7d3a30', stone: '#c47a5a', clouds: true },
  };


  function helpers(name, theme, W) {
    const tiles = new Uint8Array(W * H);
    const L = {
      name, theme, w: W, h: H, tiles,
      coins: [], enemies: [], checks: [], goal: null, spawn: { x: 2 * T + 3, y: 8 * T + 2 }, gaps: [],
    };
    const set = (c, r, v) => { if (c >= 0 && c < W && r >= 0 && r < H) tiles[r * W + c] = v; };
    const b = {
      ground(a, e, row = 9) { for (let c = a; c < e; c++) for (let r = row; r < H; r++) set(c, r, 1); },
      block(a, e, r0, r1) { for (let c = a; c < e; c++) for (let r = r0; r <= r1; r++) set(c, r, 1); },
      plat(a, e, row) { for (let c = a; c < e; c++) set(c, row, 2); },
      spikes(a, e, row) { for (let c = a; c < e; c++) set(c, row, 3); },
      coin(c, r) { L.coins.push({ x: c * T + 8, y: r * T + 8 }); },
      coins(c, r, n, dc = 1) { for (let i = 0; i < n; i++) b.coin(c + i * dc, r); },
      arc(c0, c1, rBase, h) {
        const n = c1 - c0 + 1;
        for (let i = 0; i < n; i++) b.coin(c0 + i, rBase - Math.round(h * Math.sin(Math.PI * i / Math.max(1, n - 1))));
      },
      walker(c, r) { L.enemies.push({ kind: 'walker', cx: c * T + 8, bottom: (r + 1) * T }); },
      hopper(c, r) { L.enemies.push({ kind: 'hopper', cx: c * T + 8, bottom: (r + 1) * T }); },
      flyer(c, r, range = 40, amp = 12) { L.enemies.push({ kind: 'flyer', cx: c * T + 8, cy: r * T + 8, range, amp }); },
      check(c, r) { L.checks.push({ x: c * T + 8, y: (r + 1) * T }); },
      goal(c, r) { L.goal = { x: c * T + 8, y: (r + 1) * T }; },
      spawn(c, r) { L.spawn = { x: c * T + 3, y: (r + 1) * T - Core.P.H }; },
    };
    return { L, b };
  }

  function build(def) {
    const { L, b } = helpers(def.name, def.theme, def.w);
    def.make(b);
    return L;
  }

  // Compile a level JSON spec (see schema/level.schema.json) into a playable level object.
  // The spec must already have passed schema validation.
  function resolveTheme(t) {
    if (t == null) return THEMES.meadow;
    if (typeof t === 'string') return THEMES[t];
    return Object.assign({}, THEMES[t.base || 'meadow'], t, { base: undefined });
  }
  function compile(spec) {
    const { L, b } = helpers(spec.name, resolveTheme(spec.theme), spec.width);
    for (const sg of spec.segments || []) {
      if (sg.type === 'ground') b.ground(sg.from, sg.to, sg.top);
      else if (sg.type === 'block') b.block(sg.from, sg.to, sg.top, sg.bottom);
      else if (sg.type === 'platform') b.plat(sg.from, sg.to, sg.row);
      else if (sg.type === 'spikes') b.spikes(sg.from, sg.to, sg.row);
    }
    const sp = spec.spawn || { col: 2, row: 8 };
    b.spawn(sp.col, sp.row);
    for (const c of spec.coins || []) {
      if (c.type === 'coin') b.coin(c.col, c.row);
      else if (c.type === 'line') b.coins(c.col, c.row, c.count, c.dx == null ? 1 : c.dx);
      else if (c.type === 'arc') b.arc(c.from, c.to, c.row, c.height);
    }
    for (const e of spec.enemies || []) {
      if (e.kind === 'walker') b.walker(e.col, e.row);
      else if (e.kind === 'hopper') b.hopper(e.col, e.row);
      else if (e.kind === 'bat') b.flyer(e.col, e.row, e.range == null ? 40 : e.range, e.amp == null ? 12 : e.amp);
    }
    for (const k of spec.checkpoints || []) b.check(k.col, k.row);
    if (spec.goal) b.goal(spec.goal.col, spec.goal.row);
    L.custom = true;
    return L;
  }

  const defs = [
    {
      name: 'MEADOW', w: 96,
      theme: THEMES.meadow,
      make(b) {
        b.ground(0, 16); b.coins(5, 7, 4);
        b.arc(16, 18, 8, 2);
        b.ground(19, 32); b.walker(25, 8); b.coins(24, 6, 3);
        b.arc(32, 35, 8, 3);
        b.ground(36, 50); b.plat(40, 44, 6); b.coins(40, 5, 4); b.check(38, 8); b.walker(46, 8);
        b.arc(50, 54, 8, 3);
        b.ground(55, 96); b.walker(60, 8); b.walker(66, 8); b.check(57, 8); b.coins(61, 7, 4);
        b.block(76, 78, 8, 8); b.block(78, 80, 7, 8); b.block(80, 82, 8, 8);
        b.coins(76, 7, 2); b.coins(78, 6, 2);
        b.walker(86, 8); b.goal(91, 8);
      },
    },
    {
      name: 'SKY BATS', w: 112,
      theme: THEMES.sky,
      make(b) {
        b.ground(0, 12); b.coins(5, 7, 3);
        b.arc(12, 15, 8, 3);
        b.ground(16, 23); b.flyer(19, 5, 36, 10);
        b.arc(23, 26, 8, 3);
        b.ground(27, 35, 8); b.check(30, 7);
        b.plat(37, 40, 6); b.coins(37, 5, 3);
        b.plat(42, 45, 4); b.coins(42, 3, 3); b.flyer(41, 2, 30, 8);
        b.ground(47, 55, 5); b.flyer(51, 2, 36, 8);
        b.ground(57, 63, 7); b.check(59, 6); b.coins(58, 5, 3);
        b.ground(65, 71, 9); b.flyer(63, 5, 40, 12);
        b.arc(71, 74, 8, 3);
        b.ground(75, 112); b.walker(80, 8); b.flyer(84, 6, 40, 10); b.coins(80, 6, 4);
        b.spikes(88, 90, 8); b.coins(87, 5, 4);
        b.walker(96, 8); b.flyer(99, 5, 44, 12); b.check(93, 8);
        b.goal(106, 8);
      },
    },
    {
      name: 'HOPPER HOLLOW', w: 112,
      theme: THEMES.hollow,
      make(b) {
        b.ground(0, 31); b.hopper(11, 8); b.spikes(19, 21, 8); b.coins(18, 5, 4);
        b.hopper(25, 8); b.hopper(28, 8); b.check(23, 8);
        b.arc(31, 34, 8, 3);
        b.ground(35, 45); b.plat(37, 41, 6); b.coins(37, 5, 4); b.hopper(38, 8);
        b.arc(45, 49, 8, 3);
        b.ground(50, 62); b.check(52, 8); b.spikes(54, 56, 8); b.coins(53, 5, 4); b.hopper(60, 8);
        b.ground(64, 66, 8); b.coins(64, 6, 2);
        b.ground(68, 70, 7); b.coins(68, 5, 2);
        b.ground(72, 74, 8); b.coins(72, 6, 2);
        b.ground(76, 112); b.check(77, 8); b.walker(81, 8); b.hopper(87, 8); b.hopper(91, 8);
        b.spikes(95, 97, 8); b.coins(94, 5, 4); b.walker(101, 8); b.coins(100, 6, 3);
        b.goal(107, 8);
      },
    },
    {
      name: 'COYOTE CANYON', w: 144,
      theme: THEMES.canyon,
      make(b) {
        b.ground(0, 10); b.coins(4, 7, 3);
        b.arc(10, 14, 8, 3);
        b.ground(15, 22); b.walker(18, 8);
        b.arc(22, 26, 8, 3);
        b.ground(27, 35); b.hopper(31, 8);
        b.arc(35, 37, 7, 2);
        b.ground(38, 44, 7); b.flyer(41, 4, 30, 8); b.check(40, 6);
        b.arc(44, 48, 5, 3);
        b.ground(49, 57, 7); b.walker(53, 6);
        b.arc(57, 59, 7, 2);
        b.ground(60, 68, 9); b.spikes(63, 65, 8); b.coins(62, 5, 4); b.hopper(66, 8);
        b.arc(68, 72, 8, 3);
        b.ground(73, 81); b.walker(77, 8); b.check(74, 8);
        b.plat(83, 86, 7); b.coins(83, 6, 3);
        b.plat(88, 91, 5); b.coins(88, 4, 3);
        b.plat(93, 96, 7); b.coins(93, 6, 3);
        b.flyer(86, 3, 36, 8); b.flyer(92, 3, 36, 8);
        b.ground(98, 119); b.check(100, 8); b.walker(104, 8); b.hopper(108, 8); b.flyer(112, 6, 36, 10);
        b.spikes(114, 116, 8); b.coins(113, 5, 4);
        b.arc(119, 122, 8, 3);
        b.ground(124, 144); b.walker(129, 8); b.hopper(133, 8); b.coins(128, 6, 5);
        b.goal(139, 8);
      },
    },
  ];

  // Finds every gap between floors: width in tiles and the floor-top rows on each side.
  function findGaps(L) {
    const top = [];
    for (let c = 0; c < L.w; c++) {
      let t = -1;
      for (let r = 0; r < H; r++) { const v = L.tiles[r * L.w + c]; if (v === 1) { t = r; break; } }
      top.push(t);
    }
    const gaps = [];
    let c = 0;
    while (c < L.w) {
      if (top[c] === -1) {
        let e = c; while (e < L.w && top[e] === -1) e++;
        if (c > 0 && e < L.w) gaps.push({ col: c, cols: e - c, hl: top[c - 1], hr: top[e] });
        c = e;
      } else c++;
    }
    return gaps;
  }

  return { count: defs.length, create: (i) => build(defs[i]), compile, findGaps, THEMES, resolveTheme, H };
});
