/* Level JSON Schema (draft-07 style) plus a tiny validator for the subset it uses.
   schema/level.schema.json is generated from this file: `node tools/build-tools.js`. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Schema = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const col = (desc) => ({ type: 'integer', minimum: 0, maximum: 399, description: desc || 'Tile column (0 = left edge).' });
  const row = (desc) => ({ type: 'integer', minimum: 0, maximum: 11, description: desc || 'Tile row (0 = top, 11 = bottom of the 12-row level).' });
  const color = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'Hex color like #6ec6f2.' };

  const THEME_NAMES = ['meadow', 'sky', 'hollow', 'canyon'];

  const LEVEL = {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'Coyote Jump level',
    description: 'A level is 12 tiles tall (rows 0-11, 16 px per tile) and `width` tiles wide. Ground rows are filled down to row 11. All `to` values are exclusive.',
    type: 'object',
    additionalProperties: false,
    required: ['version', 'name', 'width', 'spawn', 'segments', 'goal'],
    properties: {
      version: { type: 'integer', enum: [1], description: 'Schema version. Always 1.' },
      name: { type: 'string', minLength: 1, maxLength: 20, pattern: '^[A-Za-z0-9 !?.\'-]+$', description: 'Level name shown in the HUD (letters, digits, space, . ! ? \' -). Shown in capitals.' },
      width: { type: 'integer', minimum: 24, maximum: 400, description: 'Level width in tiles.' },
      theme: {
        description: 'A preset name, or a palette object. Object fields override the `base` preset (default meadow).',
        oneOf: [
          { type: 'string', enum: THEME_NAMES },
          {
            type: 'object', additionalProperties: false,
            properties: {
              base: { type: 'string', enum: THEME_NAMES },
              sky: { type: 'array', minItems: 2, maxItems: 6, items: color, description: 'Sky bands, top to bottom.' },
              sun: color, far: color, mid: color, grass: color, grassHi: color, dirt: color, dirtDk: color, stone: color,
              clouds: { type: 'boolean' }, stars: { type: 'boolean' },
            },
          },
        ],
      },
      spawn: {
        type: 'object', additionalProperties: false, required: ['col', 'row'],
        description: 'Where the player starts. `row` is the tile row the player stands IN, so solid ground must be at row + 1.',
        properties: { col: col(), row: row() },
      },
      segments: {
        type: 'array', maxItems: 400,
        description: 'Terrain, applied in order (later segments overwrite earlier ones).',
        items: {
          oneOf: [
            {
              type: 'object', additionalProperties: false, required: ['type', 'from', 'to', 'top'],
              description: 'Solid ground from `top` row down to the bottom of the level, across columns [from, to).',
              properties: { type: { const: 'ground' }, from: col(), to: col('End column, exclusive.'), top: { type: 'integer', minimum: 1, maximum: 11, description: 'Top row of the ground. 9 is the usual floor; 2-10 is a good range.' } },
            },
            {
              type: 'object', additionalProperties: false, required: ['type', 'from', 'to', 'top', 'bottom'],
              description: 'A solid rectangle (rows top..bottom inclusive) that does not extend to the floor, for walls and ceilings.',
              properties: { type: { const: 'block' }, from: col(), to: col(), top: row(), bottom: row() },
            },
            {
              type: 'object', additionalProperties: false, required: ['type', 'from', 'to', 'row'],
              description: 'One-way platform: solid only from above, you can jump up through it.',
              properties: { type: { const: 'platform' }, from: col(), to: col(), row: row() },
            },
            {
              type: 'object', additionalProperties: false, required: ['type', 'from', 'to', 'row'],
              description: 'Spikes in one row. Touching them costs a life and sends you to the last checkpoint. Put them on top of ground (row = ground top - 1).',
              properties: { type: { const: 'spikes' }, from: col(), to: col(), row: row() },
            },
          ],
        },
      },
      coins: {
        type: 'array', maxItems: 600,
        items: {
          oneOf: [
            { type: 'object', additionalProperties: false, required: ['type', 'col', 'row'], properties: { type: { const: 'coin' }, col: col(), row: row() } },
            {
              type: 'object', additionalProperties: false, required: ['type', 'col', 'row', 'count'],
              description: 'A horizontal line of coins.',
              properties: { type: { const: 'line' }, col: col(), row: row(), count: { type: 'integer', minimum: 1, maximum: 30 }, dx: { type: 'integer', minimum: 1, maximum: 4, description: 'Columns between coins (default 1).' } },
            },
            {
              type: 'object', additionalProperties: false, required: ['type', 'from', 'to', 'row', 'height'],
              description: 'A jump-shaped arc of coins over columns [from, to] inclusive, peaking `height` rows above `row`.',
              properties: { type: { const: 'arc' }, from: col(), to: col(), row: row('Row at both ends of the arc.'), height: { type: 'integer', minimum: 0, maximum: 5 } },
            },
          ],
        },
      },
      checkpoints: {
        type: 'array', maxItems: 20,
        description: 'Flags that set the respawn point. `row` is the row the flag stands in (ground at row + 1).',
        items: { type: 'object', additionalProperties: false, required: ['col', 'row'], properties: { col: col(), row: row() } },
      },
      goal: {
        type: 'object', additionalProperties: false, required: ['col', 'row'],
        description: 'The goal flag. `row` is the row it stands in (ground at row + 1).',
        properties: { col: col(), row: row() },
      },
      enemies: {
        type: 'array', maxItems: 100,
        description: 'walker/hopper stand with their feet at the bottom of `row` and need ground under them. bat is centred on the tile and needs no ground.',
        items: {
          type: 'object', additionalProperties: false, required: ['kind', 'col', 'row'],
          properties: {
            kind: { type: 'string', enum: ['walker', 'hopper', 'bat'], description: 'walker patrols and turns at ledges and walls; hopper leaps toward the player; bat flies a sine path.' },
            col: col(), row: row(),
            range: { type: 'integer', minimum: 8, maximum: 120, description: 'bat only: horizontal sweep in pixels (default 40).' },
            amp: { type: 'integer', minimum: 0, maximum: 40, description: 'bat only: vertical bob in pixels (default 12).' },
          },
        },
      },
    },
  };

  // ---------- mini validator: type, enum, const, min/max, length, pattern, required, additionalProperties, items, oneOf ----------
  function typeOf(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    if (Number.isInteger(v)) return 'integer';
    return typeof v;
  }
  function typeOk(want, v) {
    const t = typeOf(v);
    return want === t || (want === 'number' && t === 'integer');
  }

  function check(schema, v, path, errs) {
    if (schema.oneOf) {
      const t = typeOf(v);
      let branches = schema.oneOf;
      if (t === 'object' && v.type !== undefined && branches.every((b) => b.properties && b.properties.type && b.properties.type.const)) {
        const hit = branches.find((b) => b.properties.type.const === v.type);
        if (!hit) { errs.push({ path, message: `type must be one of ${branches.map((b) => JSON.stringify(b.properties.type.const)).join(', ')} (got ${JSON.stringify(v.type)})` }); return; }
        branches = [hit];
      } else if (t === 'object' && branches.every((b) => b.properties && b.properties.type && b.properties.type.const)) {
        errs.push({ path, message: `missing "type" (one of ${branches.map((b) => JSON.stringify(b.properties.type.const)).join(', ')})` }); return;
      } else {
        const m = branches.filter((b) => !b.type || typeOk(b.type, v));
        if (!m.length) { errs.push({ path, message: `has the wrong type (${t})` }); return; }
        branches = [m[0]];
      }
      check(branches[0], v, path, errs); return;
    }
    if (schema.const !== undefined) { if (v !== schema.const) errs.push({ path, message: `must be ${JSON.stringify(schema.const)}` }); return; }
    if (schema.type && !typeOk(schema.type, v)) { errs.push({ path, message: `must be ${schema.type} (got ${typeOf(v)})` }); return; }
    if (schema.enum && !schema.enum.includes(v)) errs.push({ path, message: `must be one of ${schema.enum.map((x) => JSON.stringify(x)).join(', ')}` });
    if (typeof v === 'number') {
      if (schema.minimum != null && v < schema.minimum) errs.push({ path, message: `must be >= ${schema.minimum} (got ${v})` });
      if (schema.maximum != null && v > schema.maximum) errs.push({ path, message: `must be <= ${schema.maximum} (got ${v})` });
    }
    if (typeof v === 'string') {
      if (schema.minLength != null && v.length < schema.minLength) errs.push({ path, message: `must not be empty` });
      if (schema.maxLength != null && v.length > schema.maxLength) errs.push({ path, message: `must be at most ${schema.maxLength} characters (got ${v.length})` });
      if (schema.pattern && !new RegExp(schema.pattern).test(v)) errs.push({ path, message: `has unsupported characters or format` + (schema.pattern.startsWith('^#') ? ' (use #rrggbb)' : '') });
    }
    if (Array.isArray(v)) {
      if (schema.minItems != null && v.length < schema.minItems) errs.push({ path, message: `needs at least ${schema.minItems} items` });
      if (schema.maxItems != null && v.length > schema.maxItems) errs.push({ path, message: `has too many items (max ${schema.maxItems})` });
      if (schema.items) v.forEach((x, i) => check(schema.items, x, `${path}[${i}]`, errs));
    }
    if (typeOf(v) === 'object') {
      for (const k of schema.required || []) if (v[k] === undefined) errs.push({ path: path ? `${path}.${k}` : k, message: 'is required' });
      const props = schema.properties || {};
      for (const k of Object.keys(v)) {
        if (props[k]) check(props[k], v[k], path ? `${path}.${k}` : k, errs);
        else if (schema.additionalProperties === false) errs.push({ path: path ? `${path}.${k}` : k, message: `is not allowed here (allowed: ${Object.keys(props).join(', ')})` });
      }
    }
  }

  function validate(schema, value, rootPath) {
    const errs = [];
    check(schema, value, rootPath || '', errs);
    return errs;
  }

  return { LEVEL, THEME_NAMES, validate, check };
});
