/* Level component generators + LLM tool definitions + a Session that applies tool calls.
   Node only (used by the CLI, MCP server and backend). Components build a level JSON spec
   (see schema/level.schema.json) left to right using a cursor. */
'use strict';
const Core = require('./core.js');
const Levels = require('./levels.js');
const Schema = require('./schema.js');
const Solver = require('./solver.js');
const Validate = require('./validate.js');
const LevelURL = require('./levelurl.js');

class ToolError extends Error { constructor(message, hint) { super(message); this.hint = hint; } }
const fail = (m, h) => { throw new ToolError(m, h); };

let LIMITS_CACHE = null;
function limits() {
  if (!LIMITS_CACHE) LIMITS_CACHE = {
    max_gap_flat: Solver.maxGapWidth(9, 9), max_gap_rise_1: Solver.maxGapWidth(9, 8), max_gap_rise_2: Solver.maxGapWidth(9, 7), max_gap_rise_3: Solver.maxGapWidth(9, 6),
    max_gap_drop_2: Solver.maxGapWidth(7, 9),
  };
  return LIMITS_CACHE;
}

const GUIDELINES = () => {
  const L = limits();
  return [
    'The level is 12 rows tall (row 0 = top, row 11 = bottom), 16 px tiles. Ground top is usually row 9; allowed ground tops are rows 2-10.',
    `Jump limits: flat gap up to ${L.max_gap_flat} tiles, up to ${L.max_gap_rise_1} when the far side is 1 row higher, ${L.max_gap_rise_2} for 2 rows higher, ${L.max_gap_rise_3} for 3 rows higher. Max step-up is 3 rows (prefer 1-2). Jump height is about 3.3 tiles.`,
    'Build left to right: start_area, then components (ground, gap, stairs, floating_platforms, enemy_gauntlet, coyote_challenge, spike_hop, checkpoint, coin_trail), finish with end_area, then validate_level. Fix any errors it reports and retry.',
    'Gaps of 5 tiles are only comfortable thanks to coyote time (a 100 ms late-jump window): use them as the "coyote challenge" but not back to back more than 2-3 times. Always follow a gap with ground.',
    'Pace it: introduce one hazard at a time, put a checkpoint every ~30-40 tiles, scatter 20-50 coins, and keep a 3+ tile flat runway before gaps and spikes. 60-140 tiles wide is a good size.',
  ];
};

// Shown when a building tool is called after end_area (a recurring agent mistake in eval/results).
const finishedHint = (name) => `To add it before the goal, call insert_component {type:"${name}", params:{...}} if you have that tool; otherwise call undo to reopen the end, add it, then end_area again.`;

const COMPONENT_NAMES = ['start_area', 'ground', 'gap', 'stairs', 'floating_platforms', 'enemy_gauntlet', 'coyote_challenge', 'spike_hop', 'checkpoint', 'coin_trail', 'end_area'];

class Builder {
  constructor(name, theme) {
    this.spec = { version: 1, name: name || 'UNTITLED', width: 0, theme: theme || 'meadow', spawn: { col: 2, row: 8 }, segments: [], coins: [], checkpoints: [], goal: null, enemies: [] };
    this.x = 0; this.top = 9; this.last = null; this.ended = false; this.started = false;
  }
  clone() { const b = new Builder(); Object.assign(b, JSON.parse(JSON.stringify({ spec: this.spec, x: this.x, top: this.top, last: this.last, ended: this.ended, started: this.started }))); return b; }
  state() { return { cursor_col: this.x, ground_top: this.top, standing_on_ground: !!this.last, started: this.started, ended: this.ended }; }
  ensureOpen() { if (this.ended) { const e = new ToolError('The level is already finished (end_area was called).'); e.finished = true; throw e; } }
  ensureStarted() { if (!this.started) fail('No start area yet.', 'Call start_area first.'); }
  topOk(top) { if (!Number.isInteger(top) || top < 2 || top > 10) fail(`Ground top row ${top} is out of range (2-10).`, 'Row 9 is the usual floor.'); }
  ground(len, top) {
    this.topOk(top);
    this.spec.segments.push({ type: 'ground', from: this.x, to: this.x + len, top });
    this.last = { from: this.x, to: this.x + len, top };
    this.x += len; this.top = top;
  }
  coin(col, row) { if (row >= 0 && row <= 11 && col >= 0) this.spec.coins.push({ type: 'coin', col, row }); }
  arc(from, to, row, height) { this.spec.coins.push({ type: 'arc', from, to, row: Math.max(1, row), height: Math.max(0, Math.min(height, row - 1)) }); }
  enemy(kind, col, row, extra) { this.spec.enemies.push(Object.assign({ kind, col, row }, extra || {})); }
}

// ---------- components: (builder, args) => summary ----------
const C = {
  start_area(b, a) {
    if (b.started) fail('The level already has a start area.', 'start_area must be the first component. Use ground to continue.');
    const len = a.length == null ? 8 : a.length, top = a.top == null ? 9 : a.top;
    b.topOk(top);
    b.ground(len, top);
    b.spec.spawn = { col: Math.min(2, len - 1), row: top - 1 };
    b.started = true;
    return { added: `start ground cols 0-${len - 1}, spawn at col ${b.spec.spawn.col}` };
  },
  ground(b, a) {
    b.ensureOpen(); b.ensureStarted();
    const top = a.top == null ? b.top : a.top, from = b.x;
    b.ground(a.length, top);
    const n = a.coins || 0;
    if (n) b.spec.coins.push({ type: 'line', col: from + Math.max(0, Math.floor((a.length - n) / 2)), row: top - 2, count: Math.min(n, a.length) });
    return { added: `ground cols ${from}-${b.x - 1} top row ${top}` };
  },
  gap(b, a) {
    b.ensureOpen(); b.ensureStarted();
    const lim = limits();
    if (a.width > lim.max_gap_flat) fail(`A ${a.width}-tile gap cannot be jumped (max ${lim.max_gap_flat}).`, 'Use floating_platforms to cross wider pits.');
    const nt = a.next_top == null ? b.top : a.next_top;
    b.topOk(nt);
    const rise = b.top - nt;
    if (rise > 0 && a.width > Solver.maxGapWidth(b.top, nt)) fail(`A ${a.width}-tile gap with the far side ${rise} row(s) higher is too wide (max ${Solver.maxGapWidth(b.top, nt)}).`, 'Shrink the gap or reduce the rise.');
    if (rise > 3) fail(`Landing ${rise} rows higher is too high (max 3).`, 'Use stairs.');
    if (a.coins !== false) b.arc(b.x, b.x + a.width - 1, b.top - 1, a.width >= 4 ? 3 : a.width >= 2 ? 2 : 1);
    const from = b.x; b.x += a.width; b.top = nt; b.last = null;
    return { added: `gap cols ${from}-${b.x - 1}; next ground top row ${nt}` };
  },
  stairs(b, a) {
    b.ensureOpen(); b.ensureStarted();
    const n = a.steps == null ? 3 : a.steps, h = a.step_height == null ? 1 : a.step_height, w = a.step_width == null ? 2 : a.step_width, up = (a.direction || 'up') === 'up';
    const from = b.x;
    for (let i = 0; i < n; i++) {
      const top = b.top + (up ? -h : h);
      if (top < 2 || top > 10) fail(`The stairs would leave the allowed ground range (rows 2-10) at step ${i + 1}.`, 'Use fewer steps or a smaller step_height, or go the other direction.');
      b.ground(w, top);
      if (a.coins !== false) b.coin(b.x - w + Math.floor(w / 2), top - 2);
    }
    return { added: `${n} steps ${up ? 'up' : 'down'} cols ${from}-${b.x - 1}, now at top row ${b.top}` };
  },
  floating_platforms(b, a) {
    b.ensureOpen(); b.ensureStarted();
    const n = a.count == null ? 3 : a.count, w = a.width == null ? 3 : a.width, g = a.gap == null ? 2 : a.gap, dr = a.row_delta == null ? 0 : a.row_delta;
    const base = a.base_row == null ? b.top - 2 : a.base_row;
    const nt = a.next_top == null ? b.top : a.next_top; b.topOk(nt);
    if (b.top - base > 3) fail(`The first platform is ${b.top - base} rows above the ground (max 3).`, 'Lower base_row.');
    const from = b.x;
    for (let i = 0; i < n; i++) {
      const row = base + i * dr;
      if (row < 1 || row > 10) fail(`Platform ${i + 1} would be at row ${row} (allowed 1-10).`, 'Reduce count or row_delta.');
      const col = from + g + i * (w + g);
      b.spec.segments.push({ type: 'platform', from: col, to: col + w, row });
      if (a.coins !== false) b.coin(col + Math.floor(w / 2), row - 2);
    }
    b.x = from + g * (n + 1) + w * n; b.top = nt; b.last = null;
    return { added: `${n} one-way platforms over a pit, cols ${from}-${b.x - 1}; next ground top row ${nt}` };
  },
  enemy_gauntlet(b, a) {
    b.ensureOpen(); b.ensureStarted();
    const kinds = a.kinds && a.kinds.length ? a.kinds : ['walker'], n = a.count == null ? kinds.length : a.count, len = a.length == null ? 14 : a.length;
    if (len < 8) fail('A gauntlet needs length >= 8.');
    const from = b.x, top = b.top;
    b.ground(len, top);
    for (let i = 0; i < n; i++) {
      const col = from + 3 + (n === 1 ? Math.floor((len - 6) / 2) : Math.round(i * (len - 7) / (n - 1)));
      const kind = kinds[i % kinds.length];
      if (kind === 'bat') b.enemy('bat', col, Math.max(1, top - 4), { range: 36, amp: 10 });
      else b.enemy(kind, col, top - 1);
    }
    if (a.coins) b.spec.coins.push({ type: 'line', col: from + 2, row: top - 2, count: Math.min(a.coins, len - 4) });
    return { added: `ground cols ${from}-${b.x - 1} with ${n} enemies (${kinds.join(', ')})` };
  },
  coyote_challenge(b, a) {
    b.ensureOpen(); b.ensureStarted();
    const gw = a.gap_width == null ? 5 : a.gap_width, run = a.runway == null ? 5 : a.runway, land = a.landing == null ? 6 : a.landing, rise = a.rise == null ? 0 : a.rise;
    const top = b.top, nt = top - rise; b.topOk(nt);
    const mx = Solver.maxGapWidth(top, nt);
    if (gw > mx) fail(`A ${gw}-tile gap with rise ${rise} is not jumpable (max ${mx}).`, `Use gap_width <= ${mx} or a smaller rise.`);
    const from = b.x;
    b.ground(run, top);
    if (a.checkpoint !== false && run >= 4) b.spec.checkpoints.push({ col: from + 1, row: top - 1 });
    b.arc(b.x, b.x + gw - 1, top - 1, gw >= 4 ? 3 : 2);
    b.x += gw;
    b.ground(land, nt);
    return { added: `runway cols ${from}-${from + run - 1}, ${gw}-tile gap, landing ${rise ? 'rises ' + rise : 'flat'} (late jumps up to 100 ms work)` };
  },
  spike_hop(b, a) {
    b.ensureOpen(); b.ensureStarted();
    const len = a.length == null ? 12 : a.length, sw = a.spike_width == null ? 2 : a.spike_width;
    if (len < sw + 6) fail(`length ${len} is too short for ${sw} spike tiles (need >= ${sw + 6}).`);
    const from = b.x, top = b.top, sc = from + Math.floor((len - sw) / 2);
    b.ground(len, top);
    b.spec.segments.push({ type: 'spikes', from: sc, to: sc + sw, row: top - 1 });
    b.arc(sc - 1, sc + sw, top - 1, 3);
    return { added: `ground cols ${from}-${b.x - 1} with spikes at cols ${sc}-${sc + sw - 1}` };
  },
  checkpoint(b, a) {
    b.ensureOpen(); b.ensureStarted();
    if (!b.last) fail('No ground at the cursor to put a checkpoint on.', 'Call checkpoint right after a ground-type component (ground, stairs, enemy_gauntlet, spike_hop, coyote_challenge).');
    const back = a.back == null ? 1 : a.back, col = b.x - 1 - back;
    if (col < b.last.from) fail(`back=${back} is outside the last ground piece (${b.last.to - b.last.from} wide).`, `Use back between 0 and ${Math.max(0, b.x - 1 - b.last.from)}.`);
    b.spec.checkpoints.push({ col, row: b.last.top - 1 });
    return { added: `checkpoint at col ${col}` };
  },
  coin_trail(b, a) {
    b.ensureOpen(); b.ensureStarted();
    if (!b.last) fail('No ground at the cursor for a coin trail.', 'Call it right after a ground-type component.');
    const n = a.count == null ? 5 : a.count, len = b.last.to - b.last.from, count = Math.min(n, len);
    const start = b.last.from + Math.floor((len - count) / 2), top = b.last.top;
    if ((a.shape || 'line') === 'arc') b.arc(start, start + count - 1, top - 1, a.height == null ? 3 : a.height);
    else b.spec.coins.push({ type: 'line', col: start, row: Math.max(0, top - (a.height == null ? 2 : a.height)), count });
    return { added: `${count} coins over cols ${start}-${start + count - 1}` };
  },
  end_area(b, a) {
    b.ensureOpen(); b.ensureStarted();
    let len = a.length == null ? 8 : a.length;
    len = Math.max(len, 24 - b.x, 5);
    const from = b.x, top = b.top;
    b.ground(len, top);
    b.spec.goal = { col: from + len - 3, row: top - 1 };
    b.spec.width = b.x; b.ended = true;
    return { added: `end ground cols ${from}-${b.x - 1}, goal at col ${b.spec.goal.col}; level width is ${b.x}` };
  },
};

// ---------- low-level tools ----------
const LOW = {
  add_segment(b, a) {
    b.ensureOpen();
    const errs = Schema.validate(Schema.LEVEL.properties.segments.items, a, 'segment');
    if (errs.length) fail(errs.map((e) => `${e.path} ${e.message}`).join('; '));
    b.spec.segments.push(Object.assign({}, a)); return { added: `segment ${a.type}` };
  },
  add_enemy(b, a) {
    b.ensureOpen();
    const e = Object.assign({}, a); b.spec.enemies.push(e); return { added: `${a.kind} at col ${a.col}, row ${a.row}` };
  },
  add_coins(b, a) {
    b.ensureOpen();
    const errs = Schema.validate(Schema.LEVEL.properties.coins.items, a, 'coins');
    if (errs.length) fail(errs.map((e) => `${e.path} ${e.message}`).join('; '));
    b.spec.coins.push(Object.assign({}, a)); return { added: `coins ${a.type}` };
  },
  set_cursor(b, a) {
    b.ensureOpen(); b.ensureStarted();
    b.x = a.col; if (a.top != null) { b.topOk(a.top); b.top = a.top; } b.last = null; return { added: 'cursor moved' };
  },
  set_theme(b, a) {
    const theme = themeOf(a);
    const errs = Schema.validate(Schema.LEVEL.properties.theme, theme, 'theme');
    if (errs.length) fail(errs.map((e) => `${e.path} ${e.message}`).join('; '));
    b.spec.theme = theme; return { added: 'theme set' };
  },
};

// ---------- tool definitions (the public API; tools.json is generated from this) ----------
const int = (min, max, description, extra) => Object.assign({ type: 'integer', minimum: min, maximum: max, description }, extra);
const obj = (properties, required) => ({ type: 'object', properties, required: required || [], additionalProperties: false });
const THEME_ENUM = { type: 'string', enum: Schema.THEME_NAMES, description: 'Preset theme: meadow (day), sky (dusk), hollow (night cave), canyon (desert sunset).' };
const PALETTE = Object.assign({}, Schema.LEVEL.properties.theme.oneOf[1], { description: 'Optional palette overrides (hex colors) on top of the preset theme.' });
const themeOf = (a) => (a.palette ? Object.assign({ base: a.theme || 'meadow' }, a.palette) : (a.theme || 'meadow'));

const TOOL_DEFS = [
  { name: 'new_level', description: 'Start a new level (resets any level in progress). Returns design guidelines and the jump limits. Call this first.',
    parameters: obj({ name: { type: 'string', minLength: 1, maxLength: 20, description: 'Level name (letters, digits, spaces, . ! ? \' -).' }, theme: THEME_ENUM, palette: PALETTE }, ['name']) },
  { name: 'start_area', description: 'First component. Flat ground from column 0 with the player spawn near its left end. Moves the cursor to the end.',
    parameters: obj({ length: int(5, 30, 'Tiles of ground. Default 8.'), top: int(2, 10, 'Ground top row. Default 9.') }) },
  { name: 'ground', description: 'A flat run of ground at the cursor, optionally changing the floor height to `top` (keep height changes to 1-2 rows; use stairs for bigger ones).',
    parameters: obj({ length: int(1, 60, 'Tiles of ground.'), top: int(2, 10, 'Ground top row; defaults to the current floor.'), coins: int(0, 12, 'Add a line of this many coins above it.') }, ['length']) },
  { name: 'gap', description: 'A pit of `width` tiles at the cursor, with an arc of coins over it. Must be followed by ground-type components. Max jumpable width is reported by new_level (5 flat; less when the far side is higher).',
    parameters: obj({ width: int(1, 5, 'Pit width in tiles.'), next_top: int(2, 10, 'Ground top row of the far side. Default: same as now.'), coins: { type: 'boolean', description: 'Coin arc over the gap. Default true.' } }, ['width']) },
  { name: 'stairs', description: 'Ground steps up or down. Each step is its own ground piece.',
    parameters: obj({ steps: int(1, 6, 'Number of steps. Default 3.'), direction: { type: 'string', enum: ['up', 'down'], description: 'Default up.' }, step_height: int(1, 3, 'Rows per step. Default 1.'), step_width: int(1, 6, 'Tiles per step. Default 2.'), coins: { type: 'boolean', description: 'Coin over each step. Default true.' } }) },
  { name: 'floating_platforms', description: 'A pit crossed by a row of one-way platforms (jump up through them, land on top). Starts and ends with `gap` tiles of pit; follow it with ground.',
    parameters: obj({ count: int(1, 6, 'Number of platforms. Default 3.'), width: int(2, 5, 'Platform width. Default 3.'), gap: int(1, 3, 'Horizontal pit between platforms (and before the first and after the last). Default 2.'), row_delta: int(-2, 2, 'Row change per platform (negative climbs). Default 0.'), base_row: int(1, 10, 'Row of the first platform. Default: 2 rows above the floor.'), next_top: int(2, 10, 'Ground top row after the pit. Default: current floor.'), coins: { type: 'boolean', description: 'Coin above each platform. Default true.' } }) },
  { name: 'enemy_gauntlet', description: 'A stretch of ground populated with moving enemies, spread evenly. walker patrols and turns at ledges and walls; hopper leaps toward the player; bat flies a sine path above. Stomp from above to defeat; side contact costs a life.',
    parameters: obj({ length: int(8, 40, 'Tiles of ground. Default 14.'), kinds: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string', enum: ['walker', 'hopper', 'bat'] }, description: 'Enemy kinds, cycled in order.' }, count: int(1, 8, 'Number of enemies. Default: kinds.length.'), coins: int(0, 12, 'Line of coins above the ground.') }, ['kinds']) },
  { name: 'coyote_challenge', description: 'The signature component: a runway (with an optional checkpoint), a wide gap (default 5 tiles, which is comfortable only because of the 100 ms coyote-time late-jump window) and a landing ledge. Great mid-level set piece.',
    parameters: obj({ gap_width: int(3, 5, 'Default 5. Must not exceed the jump limit for the rise (rise 3 allows only 3).'), runway: int(3, 12, 'Runway tiles before the gap. Default 5.'), landing: int(4, 12, 'Landing ground tiles. Default 6.'), rise: int(-2, 3, 'How many rows higher the landing is (negative = lower). Default 0.'), checkpoint: { type: 'boolean', description: 'Checkpoint on the runway. Default true.' } }) },
  { name: 'spike_hop', description: 'Ground with a short row of spikes in the middle that you jump over, with a coin arc above. Spikes cost a life.',
    parameters: obj({ length: int(8, 24, 'Tiles of ground. Default 12.'), spike_width: int(1, 3, 'Spike tiles. Default 2.') }) },
  { name: 'checkpoint', description: 'Place a checkpoint flag on the last ground piece (call right after a ground-type component).',
    parameters: obj({ back: int(0, 20, 'Tiles back from the end of the last ground piece. Default 1.') }) },
  { name: 'coin_trail', description: 'Add coins over the last ground piece as a line or a jump arc.',
    parameters: obj({ count: int(3, 12, 'Number of coins. Default 5.'), shape: { type: 'string', enum: ['line', 'arc'] }, height: int(1, 5, 'Rows above the ground (line) or arc peak height. Default 2/3.') }) },
  { name: 'end_area', description: 'Final component: ground plus the goal flag. Finishes the level (sets its width). Then call validate_level.',
    parameters: obj({ length: int(5, 20, 'Tiles of ground. Default 8.') }) },
  { name: 'add_segment', description: 'Low-level: add a raw terrain segment (ground, block, platform or spikes) at absolute columns. Does not move the cursor.',
    parameters: obj({ type: { type: 'string', enum: ['ground', 'block', 'platform', 'spikes'] }, from: int(0, 399, 'Start column.'), to: int(1, 400, 'End column, exclusive.'), top: int(0, 11, 'ground/block: top row.'), bottom: int(0, 11, 'block only: bottom row (inclusive).'), row: int(0, 11, 'platform/spikes: row.') }, ['type', 'from', 'to']) },
  { name: 'add_enemy', description: 'Low-level: add one enemy at absolute tile coordinates (row = tile row it stands in; bats are centered on the tile).',
    parameters: Schema.LEVEL.properties.enemies.items },
  { name: 'add_coins', description: 'Low-level: add coins at absolute coordinates. type coin: col,row. line: col,row,count,dx. arc: from,to,row,height.',
    parameters: obj({ type: { type: 'string', enum: ['coin', 'line', 'arc'] }, col: int(0, 399, 'coin/line: column.'), row: int(0, 11, 'Row.'), count: int(1, 30, 'line: number of coins.'), dx: int(1, 4, 'line: columns between coins.'), from: int(0, 399, 'arc: first column.'), to: int(0, 399, 'arc: last column (inclusive).'), height: int(0, 5, 'arc: peak height in rows.') }, ['type', 'row']) },
  { name: 'set_cursor', description: 'Low-level: move the build cursor to a column (and optionally floor row) after using add_segment.',
    parameters: obj({ col: int(0, 399, 'Column.'), top: int(2, 10, 'Floor top row.') }, ['col']) },
  { name: 'set_theme', description: 'Change the level theme: preset name (meadow, sky, hollow, canyon) or a palette object with hex colors.', parameters: obj({ theme: THEME_ENUM, palette: PALETTE }, ['theme']) },
  { name: 'undo', description: 'Undo the last successful building call.', parameters: obj({}) },
  { name: 'get_level', description: 'Return the level JSON built so far and the cursor state.', parameters: obj({}) },
  { name: 'validate_level', description: 'Validate a level: schema, placement checks, and a search that proves the player can reach the goal. Returns errors (with hints) you can fix and retry, plus warnings. Validates the level in progress unless `level` is given.',
    parameters: obj({ level: { type: 'object', description: 'Optional full level JSON to validate instead of the current one.' }, check_beatable: { type: 'boolean', description: 'Run the traversal search. Default true.' } }) },
  { name: 'play_url', description: 'Validate the current level and return a link that plays it in the browser (?level= base64url).',
    parameters: obj({ base_url: { type: 'string', description: 'Game page URL. Default: the GitHub Pages site.' } }) },
  { name: 'set_meta', description: 'Change the level name and/or theme of the level in this session.',
    parameters: obj({ name: { type: 'string', minLength: 1, maxLength: 20, description: 'New level name.' }, theme: THEME_ENUM, palette: PALETTE }) },
  { name: 'move_enemy', description: 'Move an enemy in the current level by its index (see describe_level).',
    parameters: obj({ index: int(0, 99, 'Enemy index.'), col: int(0, 399, 'New column.'), row: int(0, 11, 'New row.') }, ['index', 'col']) },
  { name: 'remove_enemy', description: 'Remove an enemy in the current level by its index (see describe_level).',
    parameters: obj({ index: int(0, 99, 'Enemy index.') }, ['index']) },
];

const MUTATING = new Set(['new_level', ...COMPONENT_NAMES, 'add_segment', 'add_enemy', 'add_coins', 'set_cursor', 'set_theme']);

class Session {
  constructor() { this.reset(); }
  reset() { this.b = null; this.log = []; }
  _replay(log) { this.b = null; this.log = []; for (const c of log) { const r = this.call(c.name, c.arguments); if (!r.ok) throw new Error('replay failed: ' + r.error); } }

  call(name, args) {
    args = args || {};
    const def = TOOL_DEFS.find((t) => t.name === name);
    if (!def) return { ok: false, error: `Unknown tool "${name}".`, hint: `Available: ${TOOL_DEFS.map((t) => t.name).join(', ')}` };
    if (typeof args !== 'object' || Array.isArray(args)) return { ok: false, error: 'Arguments must be a JSON object.' };
    const errs = Schema.validate(def.parameters, args, '');
    if (errs.length) return { ok: false, error: `Invalid arguments for ${name}: ` + errs.map((e) => `${e.path || 'arguments'} ${e.message}`).join('; ') };
    try {
      const r = this._run(name, args);
      return Object.assign({ ok: true }, r);
    } catch (e) {
      if (e instanceof ToolError) return { ok: false, error: e.message, hint: e.finished ? finishedHint(name) : e.hint };
      return { ok: false, error: 'Internal error: ' + e.message };
    }
  }

  _builder() { if (!this.b) { this.b = new Builder('UNTITLED', 'meadow'); this.log.push({ name: 'new_level', arguments: { name: 'UNTITLED' } }); } return this.b; }

  _run(name, args) {
    if (name === 'new_level') {
      this.b = new Builder(args.name, themeOf(args)); this.log = [{ name, arguments: args }];
      return { message: `New level "${args.name}". Call start_area next.`, guidelines: GUIDELINES(), limits: limits(), state: this.b.state() };
    }
    if (name === 'undo') {
      if (this.log.length <= 1) throw new ToolError('Nothing to undo.');
      const keep = this.log.slice(0, -1); this._replay(keep);
      return { message: 'Undid the last call.', state: this.b.state() };
    }
    if (name === 'get_level') {
      const b = this._builder(), spec = this._spec(b);
      return { level: spec, state: b.state(), note: b.ended ? undefined : 'Level is not finished: call end_area.' };
    }
    if (name === 'validate_level') {
      let spec;
      if (args.level) spec = args.level;
      else { const b = this._builder(); if (!b.ended) throw new ToolError('The level has no goal yet.', 'Finish it with end_area, then validate.'); spec = this._spec(b); }
      const rep = Validate.validateLevel(spec, { beatable: args.check_beatable !== false });
      return { valid: rep.ok, errors: rep.errors, warnings: rep.warnings, stats: rep.stats };
    }
    if (name === 'play_url') {
      const b = this._builder();
      if (!b.ended) throw new ToolError('The level has no goal yet.', 'Finish it with end_area.');
      const spec = this._spec(b), rep = Validate.validateLevel(spec, {});
      if (!rep.ok) return { ok: undefined, valid: false, errors: rep.errors, warnings: rep.warnings, error: 'Level is not valid; fix the errors first.' , __fail: true };
      if (args.base_url && !/^https?:\/\//.test(args.base_url)) throw new ToolError('base_url must start with http:// or https://');
      return { valid: true, url: LevelURL.url(spec, args.base_url), warnings: rep.warnings };
    }
    if (name === 'set_meta') {
      const b = this._builder().clone();
      if (args.name) {
        const n = String(args.name).replace(/[^A-Za-z0-9 !?.'-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
        if (!n) throw new ToolError('Name is empty after cleaning.');
        b.spec.name = n;
      }
      if (args.theme || args.palette) b.spec.theme = themeOf(args);
      this.b = b; this.log.push({ name, arguments: args });
      return { added: 'Updated name/theme.', state: b.state(), name: b.spec.name, theme: b.spec.theme };
    }
    if (name === 'move_enemy') {
      const b = this._builder().clone();
      const e = b.spec.enemies[args.index];
      if (!e) throw new ToolError('No enemy at that index.', 'Call describe_level to see enemy indexes.');
      e.col = args.col; if (args.row != null) e.row = args.row;
      this.b = b; this.log.push({ name, arguments: args });
      return { added: `Moved ${e.kind} to col ${e.col}, row ${e.row}.`, state: b.state() };
    }
    if (name === 'remove_enemy') {
      const b = this._builder().clone();
      if (!b.spec.enemies[args.index]) throw new ToolError('No enemy at that index.', 'Call describe_level to see enemy indexes.');
      const e = b.spec.enemies.splice(args.index, 1)[0];
      this.b = b; this.log.push({ name, arguments: args });
      return { added: `Removed ${e.kind} (was at col ${e.col}).`, state: b.state() };
    }
    // building calls: run on a clone, commit on success (a failed call changes nothing)
    const cur = this._builder(), b = cur.clone();
    let r;
    if (COMPONENT_NAMES.includes(name)) r = C[name](b, args);
    else r = LOW[name](b, args);
    this.b = b; this.log.push({ name, arguments: args });
    return Object.assign({}, r, { state: b.state() });
  }
  _spec(b) {
    const spec = JSON.parse(JSON.stringify(b.spec));
    if (!b.ended) spec.width = Math.max(24, b.x);
    if (!spec.goal) spec.goal = { col: Math.max(0, spec.width - 3), row: 8 };
    return spec;
  }
  // The finished level, or null.
  level() { return this.b && this.b.ended ? this._spec(this.b) : null; }
}

// Calls like play_url that fail validation report ok:false
const _call = Session.prototype.call;
Session.prototype.call = function (name, args) {
  const r = _call.call(this, name, args);
  if (r.__fail) { delete r.__fail; r.ok = false; }
  return r;
};

function toolsJson() {
  const clean = (s) => JSON.parse(JSON.stringify(s));
  return {
    _comment: 'Generated by tools/build-tools.js from src/levelgen.js. Do not edit by hand.',
    openai: TOOL_DEFS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: clean(t.parameters) } })),
    anthropic: TOOL_DEFS.map((t) => ({ name: t.name, description: t.description, input_schema: clean(t.parameters) })),
  };
}

module.exports = { Session, Builder, TOOL_DEFS, COMPONENT_NAMES, toolsJson, GUIDELINES, limits, ToolError, C, LOW, themeOf };
