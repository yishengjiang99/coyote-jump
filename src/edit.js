/* Session helpers for iterative editing: describe, insert/replace/remove components, open a saved spec. Node only. */
'use strict';
const Validate = require('./validate.js');
const { Session, Builder, COMPONENT_NAMES, C, LOW, themeOf, ToolError } = require('./levelgen.js');

const EDITABLE = new Set([...COMPONENT_NAMES, 'add_segment', 'add_enemy', 'add_coins', 'set_meta', 'move_enemy', 'remove_enemy']);

function clone(x) { return JSON.parse(JSON.stringify(x)); }

function shiftSpec(spec, fromX, dx) {
  if (!dx) return spec;
  const bump = (v) => (v >= fromX ? v + dx : v);
  for (const s of spec.segments || []) { s.from = bump(s.from); s.to = bump(s.to); }
  for (const c of spec.coins || []) {
    if (c.type === 'arc') { c.from = bump(c.from); c.to = bump(c.to); }
    else c.col = bump(c.col);
  }
  for (const e of spec.enemies || []) e.col = bump(e.col);
  for (const k of spec.checkpoints || []) k.col = bump(k.col);
  if (spec.spawn) spec.spawn.col = bump(spec.spawn.col);
  if (spec.goal) spec.goal.col = bump(spec.goal.col);
  if (spec.width) spec.width += dx;
  return spec;
}

function lastGroundBefore(spec, x) {
  let last = null;
  for (const s of spec.segments || []) {
    if ((s.type === 'ground' || s.type === 'block') && s.from < x) {
      if (!last || s.from > last.from) last = { from: s.from, to: s.to, top: s.top };
    }
  }
  return last;
}

function topJustBefore(spec, x) {
  const g = lastGroundBefore(spec, x);
  return g ? g.top : 9;
}

function componentsFromSpec(spec) {
  const segs = (spec.segments || []).map((s, i) => Object.assign({ _i: i }, s));
  const grounds = segs.filter((s) => s.type === 'ground' || s.type === 'block').sort((a, b) => a.from - b.from);
  const others = segs.filter((s) => s.type !== 'ground' && s.type !== 'block').sort((a, b) => a.from - b.from);
  const comps = [];
  let idx = 0, x = 0;
  const first = grounds[0], last = grounds[grounds.length - 1];
  for (const g of grounds) {
    if (g.from > x) {
      comps.push({ index: idx++, type: 'gap', from: x, to: g.from, arguments: { width: g.from - x }, kind: 'gap' });
    }
    const isStart = first && g === first;
    const isEnd = last && g === last && spec.goal;
    const type = isStart ? 'start_area' : (isEnd ? 'end_area' : 'ground');
    comps.push({
      index: idx++, type, from: g.from, to: g.to,
      arguments: { length: g.to - g.from, top: g.top },
      kind: g.type, _seg: g._i,
      note: isStart && spec.spawn ? `spawn at col ${spec.spawn.col}` : (isEnd && spec.goal ? `goal at col ${spec.goal.col}` : undefined),
    });
    x = g.to;
  }
  for (const o of others) {
    comps.push({
      index: idx++, type: 'add_segment', from: o.from, to: o.to,
      arguments: { type: o.type, from: o.from, to: o.to, top: o.top, row: o.row, bottom: o.bottom },
      kind: o.type, _seg: o._i,
    });
  }
  return comps;
}

function componentsFromLog(log) {
  const s = new Session();
  const comps = [];
  let idx = 0;
  for (const c of log) {
    const beforeX = s.b ? s.b.x : 0;
    const r = s.call(c.name, c.arguments);
    if (!r.ok) throw new Error(r.error);
    if (!EDITABLE.has(c.name)) continue;
    let from = beforeX, to = s.b.x;
    if (from === to && s.b.last) { from = s.b.last.from; to = s.b.last.to; }
    comps.push({ index: idx++, type: c.name, from, to, arguments: c.arguments, note: r.added || r.message });
  }
  return comps;
}

function formatDescribe(d) {
  const lines = [];
  lines.push(`"${d.name}" theme=${typeof d.theme === 'string' ? d.theme : (d.theme && d.theme.base) || 'custom'} width=${d.width} ${d.ended ? '(finished)' : '(in progress)'}`);
  for (const c of d.components) {
    const range = (c.from != null && c.to != null) ? ` cols ${c.from}-${c.to - 1}` : '';
    lines.push(`  [${c.index}] ${c.type}${range}${c.note ? ' — ' + c.note : ''}`);
  }
  if (!d.components.length) lines.push('  (no components yet)');
  if (d.enemies.length) {
    lines.push('Enemies:');
    for (const e of d.enemies) lines.push(`  [${e.index}] ${e.kind} at col ${e.col}, row ${e.row}`);
  } else lines.push('Enemies: none');
  return lines.join('\n');
}

function defaultInsertAt(comps) {
  if (!comps.length) return 0;
  const last = comps[comps.length - 1];
  if (last.type === 'end_area') return comps.length - 1;
  return comps.length;
}

function logIndexForComponent(log, at, compsLen) {
  let n = 0;
  let lastEnd = -1;
  for (let i = 0; i < log.length; i++) {
    if (!EDITABLE.has(log[i].name)) continue;
    if (log[i].name === 'end_area') lastEnd = i;
    if (n === at) return i;
    n++;
  }
  if (at === n) return lastEnd >= 0 ? lastEnd : log.length;
  return -1;
}

function attach(session) {
  if (session._editReady) return session;
  session._editReady = true;
  session.snapshots = session.snapshots || [];
  session.adopted = !!session.adopted;
  return session;
}

Session.prototype._checkpoint = function () {
  attach(this);
  this.snapshots.push({
    log: clone(this.log),
    b: this.b ? this.b.clone() : null,
    adopted: this.adopted,
  });
  if (this.snapshots.length > 40) this.snapshots.shift();
};

Session.prototype._restore = function () {
  const s = this.snapshots.pop();
  if (!s) return false;
  this.log = s.log;
  this.b = s.b;
  this.adopted = s.adopted;
  return true;
};

Session.prototype.exportLog = function () { return clone(this.log || []); };

Session.prototype._adopt = function (spec) {
  const b = new Builder(spec.name, spec.theme);
  b.spec = clone(spec);
  b.x = spec.width || 0;
  b.started = true;
  b.ended = !!(spec.goal && spec.width);
  const last = lastGroundBefore(spec, (spec.width || 0) + 1);
  if (last) { b.last = last; b.top = last.top; }
  this.b = b;
  this.log = [{ name: 'new_level', arguments: { name: spec.name } }];
  this.adopted = true;
};

Session.prototype.openFrom = function (spec, log) {
  attach(this);
  this.reset();
  this.snapshots = [];
  this.adopted = false;
  if (log && log.length) {
    try {
      this._replay(clone(log));
      this.adopted = false;
      return { ok: true, mode: 'log' };
    } catch (e) {
      this.reset();
    }
  }
  if (!spec) return { ok: false, error: 'No level data to open.' };
  this._adopt(spec);
  return { ok: true, mode: 'spec' };
};

Session.prototype.describe = function () {
  attach(this);
  if (!this.b) return { ok: false, error: 'No level in this session.', hint: 'Call new_level or open_level first.' };
  const components = this.adopted ? componentsFromSpec(this.b.spec) : componentsFromLog(this.log);
  const enemies = (this.b.spec.enemies || []).map((e, i) => ({ index: i, kind: e.kind, col: e.col, row: e.row }));
  const width = this.b.ended ? this.b.spec.width : this.b.x;
  const d = {
    ok: true,
    name: this.b.spec.name,
    theme: this.b.spec.theme,
    width,
    ended: this.b.ended,
    components,
    enemies,
  };
  d.summary = formatDescribe(d);
  return d;
};

Session.prototype.report = function (message) {
  const d = this.describe();
  if (!d.ok) return d;
  let validation;
  if (this.b && this.b.ended) {
    const rep = Validate.validateLevel(this._spec(this.b), { beatable: true });
    validation = { valid: rep.ok, errors: rep.errors, warnings: rep.warnings, stats: rep.stats };
  } else {
    validation = { valid: false, errors: [{ message: 'Level is not finished. Call end_area (or insert_component type end_area) before update_level.' }], warnings: [] };
  }
  return {
    ok: true,
    message: message || 'Current level.',
    summary: d.summary,
    name: d.name,
    width: d.width,
    ended: d.ended,
    components: d.components,
    enemies: d.enemies,
    validation,
  };
};

Session.prototype.undoEdit = function () {
  attach(this);
  if (this.snapshots && this.snapshots.length) {
    this._restore();
    return this.report('Undid the last edit.');
  }
  const r = this.call('undo');
  if (!r.ok) return r;
  return this.report(r.message || 'Undid the last call.');
};

function knownType(type) {
  return COMPONENT_NAMES.includes(type) || type === 'add_segment' || type === 'add_enemy' || type === 'add_coins';
}

Session.prototype.insertComponent = function (at, type, params) {
  attach(this);
  if (!knownType(type)) return { ok: false, error: `Unknown component type "${type}".`, hint: `Use one of: ${COMPONENT_NAMES.join(', ')}, add_segment, add_enemy, add_coins.` };
  if (this.adopted) return this._insertAdopted(at, type, params || {});
  let comps;
  try { comps = componentsFromLog(this.log); } catch (e) { return { ok: false, error: e.message }; }
  if (at == null) at = defaultInsertAt(comps);
  if (!Number.isInteger(at) || at < 0 || at > comps.length) return { ok: false, error: `at=${at} is out of range (0..${comps.length}).` };
  const logIndex = logIndexForComponent(this.log, at, comps.length);
  if (logIndex < 0) return { ok: false, error: `at=${at} is out of range.` };
  this._checkpoint();
  const next = this.log.slice();
  next.splice(logIndex, 0, { name: type, arguments: params || {} });
  try { this._replay(next); this.adopted = false; }
  catch (e) {
    this._restore();
    return { ok: false, error: 'Insert failed: ' + e.message, hint: 'Check parameters, and keep end_area as the last component.' };
  }
  return this.report(`Inserted ${type} at index ${at}.`);
};

Session.prototype.replaceComponent = function (index, type, params) {
  attach(this);
  if (this.adopted) return this._replaceAdopted(index, type, params || {});
  let comps;
  try { comps = componentsFromLog(this.log); } catch (e) { return { ok: false, error: e.message }; }
  if (!Number.isInteger(index) || index < 0 || index >= comps.length) return { ok: false, error: `index=${index} is out of range (0..${comps.length - 1}).` };
  const typ = type || comps[index].type;
  if (!knownType(typ)) return { ok: false, error: `Unknown component type "${typ}".` };
  const logIndex = logIndexForComponent(this.log, index, comps.length);
  this._checkpoint();
  const next = this.log.slice();
  next[logIndex] = { name: typ, arguments: params || {} };
  try { this._replay(next); this.adopted = false; }
  catch (e) {
    this._restore();
    return { ok: false, error: 'Replace failed: ' + e.message };
  }
  return this.report(`Replaced component ${index} with ${typ}.`);
};

Session.prototype.removeComponent = function (index) {
  attach(this);
  if (this.adopted) return this._removeAdopted(index);
  let comps;
  try { comps = componentsFromLog(this.log); } catch (e) { return { ok: false, error: e.message }; }
  if (!Number.isInteger(index) || index < 0 || index >= comps.length) return { ok: false, error: `index=${index} is out of range (0..${comps.length - 1}).` };
  const typ = comps[index].type;
  const logIndex = logIndexForComponent(this.log, index, comps.length);
  this._checkpoint();
  const next = this.log.slice();
  next.splice(logIndex, 1);
  try { this._replay(next); this.adopted = false; }
  catch (e) {
    this._restore();
    return { ok: false, error: 'Remove failed: ' + e.message, hint: typ === 'start_area' || typ === 'end_area' ? 'Do not remove start_area or end_area; replace them instead.' : undefined };
  }
  return this.report(`Removed ${typ} at index ${index}.`);
};

Session.prototype._insertAdopted = function (at, type, params) {
  const comps = componentsFromSpec(this.b.spec);
  if (at == null) at = defaultInsertAt(comps);
  if (!Number.isInteger(at) || at < 0 || at > comps.length) return { ok: false, error: `at=${at} is out of range (0..${comps.length}).` };
  const spec = clone(this.b.spec);
  const atX = at >= comps.length ? (spec.width || 0) : comps[at].from;
  const scratch = new Builder(spec.name, spec.theme);
  scratch.x = atX;
  scratch.top = topJustBefore(spec, atX);
  scratch.started = true;
  scratch.ended = false;
  scratch.last = lastGroundBefore(spec, atX);
  try {
    if (COMPONENT_NAMES.includes(type)) C[type](scratch, params || {});
    else LOW[type](scratch, params || {});
  } catch (e) {
    return { ok: false, error: e.message, hint: e.hint };
  }
  const dx = scratch.x - atX;
  this._checkpoint();
  if (type !== 'end_area') shiftSpec(spec, atX, dx);
  else {
    // end_area extends the end: only shift nothing if we're at the end; if inserting mid, treat like other comps
    if (atX < (spec.width || 0)) shiftSpec(spec, atX, dx);
    else spec.width = scratch.spec.width;
  }
  spec.segments = (spec.segments || []).concat(scratch.spec.segments || []);
  spec.coins = (spec.coins || []).concat(scratch.spec.coins || []);
  spec.enemies = (spec.enemies || []).concat(scratch.spec.enemies || []);
  spec.checkpoints = (spec.checkpoints || []).concat(scratch.spec.checkpoints || []);
  if (type === 'start_area' && scratch.spec.spawn) spec.spawn = scratch.spec.spawn;
  if (type === 'end_area' && scratch.spec.goal) { spec.goal = scratch.spec.goal; spec.width = Math.max(spec.width || 0, scratch.spec.width || 0); }
  this._adopt(spec);
  return this.report(`Inserted ${type} at index ${at}.`);
};

Session.prototype._removeAdopted = function (index) {
  const comps = componentsFromSpec(this.b.spec);
  if (!Number.isInteger(index) || index < 0 || index >= comps.length) return { ok: false, error: `index=${index} is out of range.` };
  const c = comps[index];
  const spec = clone(this.b.spec);
  this._checkpoint();
  if (c._seg != null) {
    const victim = this.b.spec.segments[c._seg];
    spec.segments = (spec.segments || []).filter((s, i) => i !== c._seg);
    if (c.kind === 'ground' || c.kind === 'block' || c.type === 'start_area' || c.type === 'end_area' || c.type === 'ground') {
      const width = c.to - c.from;
      shiftSpec(spec, c.to, -width);
      if (c.type === 'end_area' && spec.goal && spec.goal.col >= c.from) spec.goal = { col: Math.max(0, (spec.width || 1) - 3), row: spec.goal.row };
    }
  } else if (c.type === 'gap') {
    shiftSpec(spec, c.to, -(c.to - c.from));
  }
  this._adopt(spec);
  return this.report(`Removed ${c.type} at index ${index}.`);
};

Session.prototype._replaceAdopted = function (index, type, params) {
  const comps = componentsFromSpec(this.b.spec);
  if (!Number.isInteger(index) || index < 0 || index >= comps.length) return { ok: false, error: `index=${index} is out of range.` };
  const typ = type || comps[index].type;
  const removed = this._removeAdopted(index);
  if (!removed.ok) return removed;
  const inserted = this._insertAdopted(index, typ, params);
  if (!inserted.ok) {
    this._restore();
    return inserted;
  }
  // collapse the two checkpoints into one undo step
  if (this.snapshots.length >= 2) this.snapshots.splice(this.snapshots.length - 2, 1);
  return this.report(`Replaced component ${index} with ${typ}.`);
};

module.exports = { attach, componentsFromSpec, componentsFromLog, formatDescribe, shiftSpec };
