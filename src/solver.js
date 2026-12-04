/* Traversal search: proves a level's terrain can be walked from spawn to goal using the real
   player physics (enemies ignored, spikes and pits lethal). Also gap-crossing helpers. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.Solver = factory(root.Core);
})(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';
  const { T, P } = Core;

  // Left floor (top row hl), a gap of `gapCols`, right floor (top row hr). 14 rows.
  function gapWorld(gapCols, hl, hr) {
    const total = 12 + gapCols + 12, rows = [];
    for (let r = 0; r < 14; r++) {
      let s = '';
      for (let c = 0; c < total; c++) {
        const left = c < 12, right = c >= 12 + gapCols;
        s += (left && r >= hl) || (right && r >= hr) ? '#' : '.';
      }
      rows.push(s);
    }
    return Core.worldFromRows(rows);
  }

  // Run right at full speed; press jump `delay` ticks after leaving the ledge (delay >= 1).
  function crossGap(gapCols, hl, hr, delay) {
    const world = gapWorld(gapCols, hl, hr);
    const p = new Core.Player(20, hl * T - P.H);
    const far = (12 + gapCols) * T;
    let airTicks = 0, jumped = false;
    for (let i = 0; i < 600; i++) {
      const press = !jumped && !p.onGround && airTicks === delay;
      const ev = p.update({ left: false, right: true, jumpHeld: true, jumpPressed: press }, world);
      if (ev.jumped) jumped = true;
      if (!p.onGround && !jumped) airTicks++;
      if (p.y > 14 * T) return false;
      if (jumped && p.onGround && p.x + p.w > far) return true;
      if (jumped && p.onGround && p.x < far - 4 * T && p.x > 12 * T) return false;
    }
    return false;
  }

  // Widest gap (in tiles) that some late press can cross for a given floor height change.
  function maxGapWidth(hl, hr) {
    let best = 0;
    for (let w = 1; w <= 9; w++) if ([1, 2, 3, 4, 5, 6].some((d) => crossGap(w, hl, hr, d))) best = w;
    return best;
  }

  function lethalFn(world, L, goalHint) {
    return (p) => {
      if (p.y > L.h * T + 20) return true;
      for (let r = Math.floor(p.y / T); r <= Math.floor((p.y + p.h) / T); r++)
        for (let c = Math.floor(p.x / T); c <= Math.floor((p.x + p.w) / T); c++)
          if (world.tileAt(c, r) === Core.TILE.SPIKE && Core.overlap(p, { x: c * T + 2, y: r * T + 8, w: 12, h: 8 })) return true;
      return false;
    };
  }

  // L: compiled level (Levels.compile / Levels.create). Returns {ok, reachedX, states[], expanded}.
  function traverse(L, opts) {
    const cap = (opts && opts.maxExpand) || 120000;
    const world = Core.makeWorld(L.w, L.h, L.tiles);
    const lethal = lethalFn(world, L);
    const clone = (p) => Object.assign(new Core.Player(0, 0), p);
    const start = new Core.Player(L.spawn.x, L.spawn.y);
    for (let i = 0; i < 4; i++) start.update({}, world);
    const seen = new Set(), queue = [start], states = [];
    const key = (p) => Math.round(p.x / 3) + ',' + Math.round(p.y / 3);
    seen.add(key(start));
    let expanded = 0, reachedX = start.x, ok = false, best = start;
    for (let qi = 0; qi < queue.length && expanded < cap; qi++) {
      const s = queue[qi]; expanded++;
      states.push(s);
      if (s.x > reachedX) { reachedX = s.x; best = s; }
      if (L.goal && s.x >= L.goal.x - 24 && s.onGround && Math.abs(s.y + s.h - L.goal.y) < 2 * T) { ok = true; break; }
      for (const dir of [1, -1]) for (const walk of [0, 4, 10, 24]) for (const hold of [0, 3, 8, 16, 40]) for (const late of hold ? [0, 3, 6] : [0]) {
        const p = clone(s); let alive = true;
        const inp = (jp, jh) => ({ left: dir < 0, right: dir > 0, jumpPressed: jp, jumpHeld: jh });
        for (let i = 0; i < walk && alive; i++) { p.update(inp(false, false), world); if (lethal(p)) alive = false; }
        if (!alive) continue;
        if (hold) {
          for (let i = 0; i < late; i++) p.update(inp(false, false), world);
          for (let i = 0; i < hold; i++) { p.update(inp(i === 0, true), world); if (lethal(p)) { alive = false; break; } }
        }
        for (let i = 0; i < 90 && alive; i++) {
          if (p.onGround && (i > 0 || !hold)) break;
          p.update(inp(false, false), world);
          if (lethal(p)) alive = false;
        }
        if (!alive || !p.onGround) continue;
        const k = key(p);
        if (!seen.has(k)) { seen.add(k); queue.push(p); }
      }
      // Run off the next ledge and jump in the coyote window (delays 1-6), matching crossGap.
      // The quantized walk/hold search above misses the tight delay-6 window needed for a
      // 5-tile gap with a 2-row rise, which is supposed to be beatable.
      for (const dir of [1, -1]) {
        const inp = (jp, jh) => ({ left: dir < 0, right: dir > 0, jumpPressed: jp, jumpHeld: jh });
        const approach = clone(s);
        let alive = true;
        for (let i = 0; i < 90 && alive && approach.onGround; i++) {
          approach.update(inp(false, false), world);
          if (lethal(approach)) alive = false;
        }
        if (!alive || approach.onGround) continue;
        for (let delay = 1; delay <= 6; delay++) {
          const p = clone(approach);
          let okk = true;
          for (let i = 0; i < delay - 1 && okk; i++) {
            p.update(inp(false, true), world);
            if (lethal(p) || p.onGround) okk = false;
          }
          if (!okk) continue;
          p.update(inp(true, true), world);
          if (lethal(p)) continue;
          for (let i = 0; i < 90; i++) {
            if (p.onGround && i > 0) break;
            p.update(inp(false, true), world);
            if (lethal(p)) { okk = false; break; }
          }
          if (!okk || !p.onGround) continue;
          const k = key(p);
          if (!seen.has(k)) { seen.add(k); queue.push(p); }
        }
      }
    }
    return { ok, reachedX, best, states, expanded, capped: !ok && expanded >= cap };
  }

  // Human-readable reason the search got stuck, with a concrete hint.
  function explainStuck(L, res) {
    const at = res.best;
    const c = Math.floor((at.x + at.w / 2) / T);
    const top = (col) => { for (let r = 0; r < L.h; r++) { const v = L.tiles[r * L.w + col]; if (v === 1 || v === 2) return r; } return -1; };
    const here = top(Math.max(0, Math.min(L.w - 1, c)));
    let hint = null, reason;
    // look ahead for the first obstacle after the furthest reachable column
    let ahead = c + 1;
    if (ahead >= L.w) return { reason: 'the goal is not reachable', hint: 'Make sure the goal sits on ground at the end of the last ground segment.' };
    const solidTop = (col) => { for (let r = 0; r < L.h; r++) if (L.tiles[r * L.w + col] === 1) return r; return -1; };
    let e = ahead;
    if (solidTop(ahead) === -1) {
      while (e < L.w && solidTop(e) === -1) e++;
            const hr = e < L.w ? solidTop(e) : -1;
      let gs = ahead; while (gs > 0 && solidTop(gs - 1) === -1) gs--;
      const hl = gs > 0 ? solidTop(gs - 1) : -1;
      const gw = e - gs;
      const plats = []; for (let cc = ahead; cc < e; cc++) { const v = top(cc); if (v >= 0 && L.tiles[v * L.w + cc] === 2) plats.push(cc); }
      if (hl >= 0 && hr >= 0 && !plats.length) {
        const mx = maxGapWidth(hl, hr);
        reason = `the pit at columns ${gs}-${e - 1} is ${gw} tiles wide` + (hr !== hl ? ` and the far side is ${Math.abs(hr - hl)} row(s) ${hr < hl ? 'higher' : 'lower'}` : '');
        // Never recommend the failing width itself (an off-by-one when mx === gw).
        const suggest = Math.min(mx, gw - 1);
        hint = mx <= 0 || suggest < 1
          ? 'This height change cannot be jumped. Lower the landing or bridge the pit with floating_platforms.'
          : `The widest jump that works here is ${mx} tile(s). Shrink the gap to ${suggest} or less, or bridge it with floating_platforms.`;
      } else if (plats.length) {
        reason = `the platforms around columns ${ahead}-${e - 1} are too far apart or too high to chain-jump`;
        hint = 'Keep one-way platforms within 3 rows of each other (2 is comfortable) and 1-3 tiles apart horizontally, and make the last one within 3 tiles of the next ground.';
      } else {
        reason = `there is no ground after column ${ahead - 1}`;
        hint = 'Add ground after the gap (ground or end_area component).';
      }
    } else {
      const nt = solidTop(ahead), ht = solidTop(c) >= 0 ? solidTop(c) : here;
      if (nt >= 0 && ht - nt > 3) { reason = `the wall at column ${ahead} rises ${ht - nt} rows above the floor`; hint = 'Max step-up is 3 rows; use stairs with step_height 1-2.'; }
      else {
        let sp = false; for (let cc = ahead; cc < Math.min(L.w, ahead + 6); cc++) for (let r = 0; r < L.h; r++) if (L.tiles[r * L.w + cc] === 3) sp = true;
        reason = sp ? `the spikes near column ${ahead} cannot be cleared` : `the player cannot get past column ${c}`;
        hint = sp ? 'Keep spike runs to 3 tiles or fewer and leave 3+ tiles of flat ground before them.' : 'Lower the step, shorten the gap or add a platform near this column.';
      }
    }
    return { reason, hint };
  }

  return { gapWorld, crossGap, maxGapWidth, traverse, explainStuck };
});
