/* Level validation: schema check, semantic checks, then the traversal search.
   Returns {ok, errors[], warnings[], stats}. Each issue is {message, path?, hint?}. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'), require('./levels.js'), require('./schema.js'), require('./solver.js'));
  else root.Validate = factory(root.Core, root.Levels, root.Schema, root.Solver);
})(typeof self !== 'undefined' ? self : this, function (Core, Levels, Schema, Solver) {
  'use strict';
  const { T } = Core;
  const solidAt = (L, c, r) => c >= 0 && c < L.w && r >= 0 && r < L.h && L.tiles[r * L.w + c] === 1;
  const standAt = (L, c, r) => { // is there floor under tile (c, r)?
    if (c < 0 || c >= L.w || r + 1 >= L.h) return false;
    const v = L.tiles[(r + 1) * L.w + c]; return v === 1 || v === 2;
  };

  function validateLevel(spec, opts) {
    const o = Object.assign({ beatable: true }, opts);
    const errors = [], warnings = [];
    const out = (extra) => Object.assign({ ok: errors.length === 0, errors, warnings, stats: null }, extra);

    if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) {
      errors.push({ message: 'Level must be a JSON object.', hint: 'See schema/level.schema.json.' });
      return out();
    }
    for (const e of Schema.validate(Schema.LEVEL, spec)) errors.push({ path: e.path, message: `${e.path || 'level'} ${e.message}` });
    if (errors.length) return out();

    const W = spec.width;
    const range = (path, from, to) => {
      if (to <= from) errors.push({ path, message: `${path}: "to" (${to}) must be greater than "from" (${from})` });
      if (to > W) errors.push({ path, message: `${path}: "to" (${to}) is beyond the level width (${W})`, hint: 'Raise "width" or shorten the segment.' });
    };
    spec.segments.forEach((s, i) => {
      range(`segments[${i}]`, s.from, s.to);
      if (s.type === 'block' && s.bottom < s.top) errors.push({ path: `segments[${i}]`, message: `segments[${i}]: "bottom" (${s.bottom}) is above "top" (${s.top})` });
    });
    const inLevel = (path, c) => { if (c >= W) errors.push({ path, message: `${path}: col ${c} is beyond the level width (${W})` }); };
    (spec.coins || []).forEach((c, i) => { if (c.type === 'arc') { inLevel(`coins[${i}]`, c.to); if (c.to < c.from) errors.push({ message: `coins[${i}]: arc "to" is before "from"` }); } else inLevel(`coins[${i}]`, c.type === 'line' ? c.col + (c.count - 1) * (c.dx || 1) : c.col); });
    (spec.enemies || []).forEach((e, i) => inLevel(`enemies[${i}]`, e.col));
    (spec.checkpoints || []).forEach((e, i) => inLevel(`checkpoints[${i}]`, e.col));
    inLevel('goal', spec.goal.col); inLevel('spawn', spec.spawn.col);
    if (errors.length) return out();

    const L = Levels.compile(spec);

    // spawn / goal / checkpoints must stand on something
    if (solidAt(L, spec.spawn.col, spec.spawn.row)) errors.push({ path: 'spawn', message: 'spawn is inside solid ground', hint: `Set spawn.row to the ground top row minus 1.` });
    else if (!standAt(L, spec.spawn.col, spec.spawn.row)) errors.push({ path: 'spawn', message: `nothing solid under the spawn point (col ${spec.spawn.col}, row ${spec.spawn.row})`, hint: 'The player would fall. Put ground there; spawn.row = ground top - 1.' });
    if (solidAt(L, spec.goal.col, spec.goal.row)) errors.push({ path: 'goal', message: 'goal is inside solid ground', hint: 'goal.row = ground top - 1.' });
    else if (!standAt(L, spec.goal.col, spec.goal.row)) errors.push({ path: 'goal', message: `nothing solid under the goal (col ${spec.goal.col}, row ${spec.goal.row})`, hint: 'goal.row = ground top - 1, and the ground must reach that column (use end_area).' });
    (spec.checkpoints || []).forEach((k, i) => { if (!standAt(L, k.col, k.row) || solidAt(L, k.col, k.row)) errors.push({ path: `checkpoints[${i}]`, message: `checkpoint ${i} at col ${k.col} is not standing on ground`, hint: 'row = ground top - 1.' }); });
    (spec.enemies || []).forEach((e, i) => {
      if (solidAt(L, e.col, e.row)) errors.push({ path: `enemies[${i}]`, message: `${e.kind} ${i} at col ${e.col}, row ${e.row} is inside solid ground` });
      else if (e.kind !== 'bat' && !standAt(L, e.col, e.row)) errors.push({ path: `enemies[${i}]`, message: `${e.kind} ${i} at col ${e.col} has no ground under it`, hint: 'walker/hopper row = ground top - 1.' });
      if (Math.abs(e.col - spec.spawn.col) < 3 && e.kind !== 'bat') warnings.push({ message: `${e.kind} ${i} is within 3 tiles of the spawn point` });
    });
    let buried = 0;
    for (const c of L.coins) if (solidAt(L, Math.floor(c.x / T), Math.floor(c.y / T))) buried++;
    if (buried) warnings.push({ message: `${buried} coin(s) are inside solid ground and cannot be collected` });
    if (L.coins.length === 0) warnings.push({ message: 'level has no coins' });
    if (spec.width > 60 && !(spec.checkpoints || []).length) warnings.push({ message: 'long level with no checkpoints', hint: 'Add a checkpoint component every ~40 tiles.' });
    if (errors.length) return out({ level: L });

    // gap fairness (warnings): tight late-jump window
    const gaps = Levels.findGaps(L).filter((g) => g.cols <= 8);
    let coyoteGaps = 0;
    for (const g of gaps) {
      const okD = [1, 2, 3, 4, 5, 6].filter((d) => Solver.crossGap(g.cols, g.hl, g.hr, d));
      if (g.cols >= 5) coyoteGaps++;
      if (okD.length === 0) continue; // the traversal search reports unbeatable gaps below
      if (okD.length < 3) warnings.push({ message: `the ${g.cols}-wide gap at col ${g.col} is very tight (only ${okD.length}/6 jump timings work)`, hint: 'Shorten it by 1 or raise the landing less.' });
    }

    const stats = { width: W, coins: L.coins.length, enemies: L.enemies.length, checkpoints: L.checks.length, gaps: gaps.length, coyoteGaps };
    if (!o.beatable) return out({ level: L, stats });

    const res = Solver.traverse(L);
    stats.searchStates = res.expanded;
    if (!res.ok) {
      const why = res.capped ? { reason: 'the search budget ran out (level may be too large or open)', hint: 'Shorten the level or add more solid ground.' } : Solver.explainStuck(L, res);
      errors.push({ path: 'goal', message: `Level is not beatable: the player can get as far as column ${Math.floor(res.reachedX / T)} but ${why.reason}.`, hint: why.hint, stuck_col: Math.floor(res.reachedX / T) });
      return out({ level: L, stats });
    }
    const cps = (spec.checkpoints || []);
    cps.forEach((k, i) => {
      const x = k.col * T + 8, y = (k.row + 1) * T;
      if (!res.states.some((s) => Math.abs(s.x + s.w / 2 - x) < 30 && Math.abs(s.y + s.h - y) < 3)) warnings.push({ message: `checkpoint ${i} at col ${k.col} may be unreachable` });
    });
    return out({ level: L, stats });
  }

  // Compact text for logs / LLM feedback
  function format(report) {
    const lines = [];
    for (const e of report.errors) lines.push('ERROR: ' + e.message + (e.hint ? ' Hint: ' + e.hint : ''));
    for (const w of report.warnings) lines.push('WARN: ' + w.message + (w.hint ? ' Hint: ' + w.hint : ''));
    return lines.join('\n');
  }

  return { validateLevel, format };
});
