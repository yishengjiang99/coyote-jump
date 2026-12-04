/* Compact mini-map summary (Node + browser) and canvas painter. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Minimap = factory();
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const THEME = {
    meadow: { sky: '#8ec8e8', ground: '#5a8a3a', dirt: '#6b4226', plat: '#c4a574', spike: '#c43c3c', spawn: '#d98a43', goal: '#f0d24a', enemy: '#2a1810' },
    sky:    { sky: '#5aa0d0', ground: '#d0d8e0', dirt: '#8a9aaa', plat: '#e8eef4', spike: '#c43c3c', spawn: '#d98a43', goal: '#f0d24a', enemy: '#2a1810' },
    hollow: { sky: '#1a1630', ground: '#3a3558', dirt: '#241e38', plat: '#6a6090', spike: '#c43c3c', spawn: '#d98a43', goal: '#f0d24a', enemy: '#e8d080' },
    canyon: { sky: '#e0b070', ground: '#b85a2a', dirt: '#8a3a18', plat: '#d09050', spike: '#c43c3c', spawn: '#d98a43', goal: '#f0d24a', enemy: '#2a1810' },
  };

  function themeName(theme) {
    if (typeof theme === 'string') return theme;
    if (theme && typeof theme === 'object' && theme.base) return String(theme.base);
    return 'meadow';
  }

  function summarize(spec) {
    if (!spec || typeof spec !== 'object') return { w: 0, ground: [], spikes: [], platforms: [], enemies: [], spawn: null, goal: null, theme: 'meadow' };
    const w = Math.max(0, Math.min(400, spec.width | 0));
    const ground = new Array(w).fill(-1);
    const spikes = [], platforms = [];
    for (const s of spec.segments || []) {
      const from = Math.max(0, s.from | 0), to = Math.min(w, s.to | 0);
      if (s.type === 'ground' || s.type === 'block') {
        const top = Math.max(0, Math.min(11, s.top | 0));
        for (let c = from; c < to; c++) if (ground[c] === -1 || top < ground[c]) ground[c] = top;
      } else if (s.type === 'spikes') spikes.push({ from: from, to: to, row: s.row | 0 });
      else if (s.type === 'platform') platforms.push({ from: from, to: to, row: s.row | 0 });
    }
    return {
      w,
      ground,
      spikes,
      platforms,
      enemies: (spec.enemies || []).map((e) => ({ k: e.kind, c: e.col | 0, r: e.row | 0 })),
      spawn: spec.spawn ? { c: spec.spawn.col | 0, r: spec.spawn.row | 0 } : null,
      goal: spec.goal ? { c: spec.goal.col | 0, r: spec.goal.row | 0 } : null,
      theme: themeName(spec.theme),
    };
  }

  function draw(canvas, sum, opts) {
    if (!canvas || !canvas.getContext) return;
    opts = opts || {};
    const pal = THEME[sum && sum.theme] || THEME.meadow;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = pal.sky;
    ctx.fillRect(0, 0, W, H);
    const w = (sum && sum.w) || 0;
    if (!w) return;
    const tw = W / w, th = H / 12;
    const colX = (c) => Math.floor(c * tw);
    const rowY = (r) => Math.floor(r * th);
    const fillTile = (c, r, cw, ch, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(colX(c), rowY(r), Math.max(1, colX(c + cw) - colX(c)), Math.max(1, rowY(r + ch) - rowY(r)));
    };
    for (let c = 0; c < w; c++) {
      const top = sum.ground[c];
      if (top < 0) continue;
      fillTile(c, top, 1, Math.max(1, 12 - top), pal.dirt);
      fillTile(c, top, 1, 1, pal.ground);
    }
    for (const p of sum.platforms || []) fillTile(p.from, p.row, Math.max(1, p.to - p.from), 1, pal.plat);
    for (const s of sum.spikes || []) fillTile(s.from, s.row, Math.max(1, s.to - s.from), 1, pal.spike);
    for (const e of sum.enemies || []) fillTile(e.c, e.r, 1, 1, pal.enemy);
    if (sum.spawn) fillTile(sum.spawn.c, sum.spawn.r, 1, 1, pal.spawn);
    if (sum.goal) fillTile(sum.goal.c, sum.goal.r, 1, 1, pal.goal);
    if (opts.border !== false) {
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
    }
  }

  return { summarize, draw, themeName, THEME };
});
