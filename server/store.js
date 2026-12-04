#!/usr/bin/env node
'use strict';
/* SQLite store for shared / forked community levels. No secrets. Uses node:sqlite. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const Validate = require('../src/validate.js');
const Minimap = require('../src/minimap.js');

const ID_RE = /^[a-z0-9]{8}$/;
const ALPH = 'abcdefghijklmnopqrstuvwxyz0123456789';
const HIDE_AFTER = 3;
const PLAY_WINDOW_MS = 24 * 3600 * 1000;

// Small list of obvious slurs / hate terms. Matched as whole words, case-insensitive.
const BLOCKED = new RegExp('\\b(' + [
  'nigger', 'nigga', 'faggot', 'fag', 'tranny', 'kike', 'spic', 'chink', 'retard', 'retarded',
  'wetback', 'gook', 'coon', 'rape', 'rapist', 'pedophile', 'pedo', 'child porn', 'csam',
].map((w) => w.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')).join('|') + ')\\b', 'i');

function cleanPrompt(p, max) {
  return String(p == null ? '' : p).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
function cleanName(s) {
  return String(s == null ? '' : s).replace(/[^A-Za-z0-9 !?.'-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
}
function cleanAuthor(s) {
  return cleanPrompt(String(s == null ? '' : s).replace(/[<>&]/g, ''), 24);
}
function isBlocked(...parts) {
  return parts.some((p) => p && BLOCKED.test(String(p)));
}
function blockedError() {
  return { ok: false, code: 'blocked', error: 'Please choose a different name or description.' };
}

function newId() {
  return [...crypto.randomBytes(8)].map((b) => ALPH[b % 36]).join('');
}
function newToken() { return crypto.randomBytes(18).toString('base64url'); }
function hashToken(t) { return crypto.createHash('sha256').update('cj-tok:' + t).digest('hex'); }

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS levels (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL DEFAULT '',
  author_label TEXT NOT NULL DEFAULT '',
  difficulty TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  forked_from TEXT,
  plays INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  reports INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  width INTEGER,
  enemies INTEGER,
  coins INTEGER,
  checkpoints INTEGER,
  theme TEXT,
  summary TEXT,
  level_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  level_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  created TEXT NOT NULL,
  level_json TEXT NOT NULL,
  name TEXT,
  prompt TEXT NOT NULL DEFAULT '',
  UNIQUE(level_id, version)
);
CREATE TABLE IF NOT EXISTS edit_tokens (
  level_id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS play_dedupe (
  level_id TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  played_at TEXT NOT NULL,
  PRIMARY KEY (level_id, ip_hash)
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  level_id TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  created TEXT NOT NULL,
  UNIQUE(level_id, ip_hash)
);
CREATE INDEX IF NOT EXISTS idx_levels_created ON levels(hidden, created DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_levels_plays ON levels(hidden, plays DESC, created DESC, id DESC);
`;

function themeOf(spec) {
  if (typeof spec.theme === 'string') return spec.theme;
  if (spec.theme && spec.theme.base) return String(spec.theme.base);
  return 'meadow';
}

class LevelStore {
  constructor(dbPath, opts) {
    this.dbPath = dbPath;
    this.maxBytes = (opts && opts.maxBytes) || 64 * 1024;
    this.maxRows = (opts && opts.maxRows) || 10000;
    this.hideAfter = (opts && opts.hideAfter) || HIDE_AFTER;
    this.playWindowMs = (opts && opts.playWindowMs) || PLAY_WINDOW_MS;
    if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(SCHEMA);
    for (const sql of [
      'ALTER TABLE levels ADD COLUMN build_log TEXT',
      'ALTER TABLE versions ADD COLUMN build_log TEXT',
      'ALTER TABLE versions ADD COLUMN name TEXT',
      'ALTER TABLE versions ADD COLUMN prompt TEXT',
    ]) {
      try { this.db.exec(sql); } catch (e) { /* already exists */ }
    }
    try {
      this.db.exec(`UPDATE versions SET name = json_extract(level_json, '$.name') WHERE name IS NULL OR name = ''`);
      this.db.exec(`
        UPDATE versions SET prompt = (
          SELECT l.prompt FROM levels l WHERE l.id = versions.level_id AND l.version = versions.version
        ) WHERE (prompt IS NULL OR prompt = '') AND EXISTS (
          SELECT 1 FROM levels l WHERE l.id = versions.level_id AND l.version = versions.version
        )`);
    } catch (e) { /* ignore backfill errors */ }
  }

  validId(id) { return typeof id === 'string' && ID_RE.test(id); }

  close() { try { this.db.close(); } catch (e) { /* already closed */ } }

  _allocId() {
    for (let i = 0; i < 24; i++) {
      const id = newId();
      const row = this.db.prepare('SELECT 1 AS x FROM levels WHERE id = ?').get(id);
      if (!row) return id;
    }
    throw new Error('Could not allocate a level id');
  }

  _count() { return this.db.prepare('SELECT COUNT(*) AS n FROM levels').get().n; }

  _toRecord(row, withLevel) {
    if (!row) return null;
    const rec = {
      id: row.id,
      name: row.name,
      prompt: row.prompt || '',
      author_label: row.author_label || '',
      difficulty: row.difficulty || '',
      created: row.created,
      updated: row.updated,
      forked_from: row.forked_from || null,
      parent_name: row.parent_name || null,
      plays: row.plays | 0,
      version: row.version | 0,
      reports: row.reports | 0,
      hidden: !!(row.hidden | 0),
      width: row.width | 0,
      enemies: row.enemies | 0,
      coins: row.coins | 0,
      checkpoints: row.checkpoints | 0,
      theme: row.theme || 'meadow',
      summary: null,
    };
    if (row.summary) { try { rec.summary = JSON.parse(row.summary); } catch (e) { rec.summary = null; } }
    if (row.build_log) { try { rec.build_log = JSON.parse(row.build_log); } catch (e) { rec.build_log = null; } }
    else rec.build_log = null;
    if (withLevel && row.level_json) rec.level = JSON.parse(row.level_json);
    return rec;
  }

  get(id, version) {
    if (!this.validId(id)) return null;
    const row = this.db.prepare(`
      SELECT l.*, p.name AS parent_name
      FROM levels l LEFT JOIN levels p ON p.id = l.forked_from
      WHERE l.id = ?`).get(id);
    const rec = this._toRecord(row, true);
    if (!rec) return null;
    if (version == null || version === '' || Number(version) === rec.version) return rec;
    const v = Number(version);
    if (!Number.isInteger(v) || v < 1) return null;
    const ver = this.db.prepare('SELECT version, created, level_json, build_log, name, prompt FROM versions WHERE level_id = ? AND version = ?').get(id, v);
    if (!ver) return null;
    rec.version = ver.version;
    rec.updated = ver.created;
    rec.level = JSON.parse(ver.level_json);
    rec.width = rec.level.width | 0;
    rec.enemies = (rec.level.enemies || []).length;
    rec.coins = (rec.level.coins || []).length;
    rec.name = (ver.name != null && ver.name !== '') ? ver.name : (rec.level.name || rec.name);
    rec.prompt = ver.prompt != null ? ver.prompt : '';
    rec.theme = rec.level.theme && (rec.level.theme.base || rec.level.theme);
    if (ver.build_log) { try { rec.build_log = JSON.parse(ver.build_log); } catch (e) { rec.build_log = null; } }
    rec.historical = true;
    return rec;
  }

  // Validate without writing. Returns {ok, spec, prompt, author, difficulty, summary} or {ok:false,...}.
  evaluate(level, meta) {
    meta = meta || {};
    if (!level || typeof level !== 'object' || Array.isArray(level)) {
      return { ok: false, code: 'bad_request', error: 'Send a JSON object with a "level" field.' };
    }
    const levelBytes = Buffer.byteLength(JSON.stringify(level));
    if (levelBytes > this.maxBytes) {
      return { ok: false, code: 'too_large', error: `Level is too large (${levelBytes} bytes; max ${this.maxBytes}).` };
    }
    const spec = JSON.parse(JSON.stringify(level));
    if (spec.name) spec.name = cleanName(spec.name) || spec.name;
    const prompt = cleanPrompt(meta.prompt, 200);
    const author = cleanAuthor(meta.author_label);
    const difficulty = typeof meta.difficulty === 'string' ? cleanPrompt(meta.difficulty, 16) : '';
    if (isBlocked(spec.name, prompt, author)) return blockedError();
    const rep = Validate.validateLevel(spec, { beatable: meta.beatable !== false });
    if (!rep.ok) {
      const first = rep.errors[0] ? ': ' + rep.errors[0].message : '.';
      return { ok: false, code: 'invalid_level', error: 'This level did not pass validation, so it was not saved' + first, hint: 'Fix every entry in errors (validate_level shows them), then try again.', errors: rep.errors, warnings: rep.warnings };
    }
    return { ok: true, spec, prompt, author, difficulty, summary: Minimap.summarize(spec) };
  }

  // Validate and insert a new row. Returns {ok, id, record, token} or {ok:false,...}.
  put(level, meta) {
    meta = meta || {};
    const ev = meta._evaluated && meta._evaluated.ok ? meta._evaluated : this.evaluate(level, meta);
    if (!ev.ok) return ev;
    if (this._count() >= this.maxRows) {
      return { ok: false, code: 'full', error: 'The shared-level library is full right now. Please try again later.' };
    }
    const { spec, prompt, author, difficulty, summary } = ev;
    const id = this._allocId();
    const now = new Date().toISOString();
    const token = newToken();
    const fork = meta.forked_from && this.validId(meta.forked_from) ? meta.forked_from : null;
    this.db.exec('BEGIN');
    try {
      this.db.prepare(`
        INSERT INTO levels (id, name, prompt, author_label, difficulty, created, updated, forked_from,
          plays, version, reports, hidden, width, enemies, coins, checkpoints, theme, summary, level_json)
        VALUES (?,?,?,?,?,?,?,?,0,1,0,0,?,?,?,?,?,?,?)`).run(
        id, spec.name, prompt, author, difficulty, now, now, fork,
        spec.width | 0, (spec.enemies || []).length, (spec.coins || []).length, (spec.checkpoints || []).length,
        themeOf(spec), JSON.stringify(summary), JSON.stringify(spec)
      );
      const logJson = meta.build_log ? JSON.stringify(meta.build_log) : null;
      this.db.prepare('INSERT INTO versions (level_id, version, created, level_json, build_log, name, prompt) VALUES (?,?,?,?,?,?,?)')
        .run(id, 1, now, JSON.stringify(spec), logJson, spec.name, prompt);
      this.db.prepare('UPDATE levels SET build_log = ? WHERE id = ?').run(logJson, id);
      this.db.prepare('INSERT INTO edit_tokens (level_id, token_hash, created) VALUES (?,?,?)')
        .run(id, hashToken(token), now);
      this.db.exec('COMMIT');
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
      return { ok: false, code: 'internal', error: 'Could not save the level.' };
    }
    return { ok: true, id, token, record: this.get(id) };
  }

  fork(id, meta) {
    const src = this.get(id);
    if (!src || !src.level) return { ok: false, code: 'not_found', error: 'That level was not found.' };
    if (src.hidden) return { ok: false, code: 'not_found', error: 'That level is no longer available.' };
    return this.put(src.level, {
      prompt: src.prompt,
      difficulty: src.difficulty,
      author_label: meta && meta.author_label,
      forked_from: src.id,
      build_log: src.build_log,
    });
  }


  // Publish a new version of an existing id. Token must match. Does not rotate the token.
  update(id, token, level, meta) {
    meta = meta || {};
    if (!this.validId(id)) return { ok: false, code: 'not_found', error: 'That level was not found.' };
    const rec = this.get(id);
    if (!rec) return { ok: false, code: 'not_found', error: 'That level was not found.' };
    if (!this.checkToken(id, token)) {
      return { ok: false, code: 'unauthorized', error: 'That edit token does not match this level. If you do not have the token, call fork_level to make your own editable copy, then update that.' };
    }
    const ev = meta._evaluated && meta._evaluated.ok ? meta._evaluated : this.evaluate(level, meta);
    if (!ev.ok) return ev;
    const { spec, prompt, author, difficulty, summary } = ev;
    const now = new Date().toISOString();
    const next = rec.version + 1;
    const logJson = meta.build_log ? JSON.stringify(meta.build_log) : null;
    this.db.exec('BEGIN');
    try {
      this.db.prepare(`
        UPDATE levels SET name=?, prompt=?, author_label=?, difficulty=?, updated=?, version=?,
          width=?, enemies=?, coins=?, checkpoints=?, theme=?, summary=?, level_json=?, build_log=?
        WHERE id=?`).run(
        spec.name, prompt !== '' ? prompt : rec.prompt, author !== '' ? author : rec.author_label,
        difficulty !== '' ? difficulty : rec.difficulty, now, next,
        spec.width | 0, (spec.enemies || []).length, (spec.coins || []).length, (spec.checkpoints || []).length,
        themeOf(spec), JSON.stringify(summary), JSON.stringify(spec), logJson, id
      );
      this.db.prepare('INSERT INTO versions (level_id, version, created, level_json, build_log, name, prompt) VALUES (?,?,?,?,?,?,?)')
        .run(id, next, now, JSON.stringify(spec), logJson, spec.name, prompt !== '' ? prompt : rec.prompt);
      this.db.exec('COMMIT');
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
      return { ok: false, code: 'internal', error: 'Could not update the level.' };
    }
    return { ok: true, id, version: next, record: this.get(id) };
  }

  listVersions(id) {
    if (!this.validId(id)) return { ok: false, code: 'not_found', error: 'That level was not found.' };
    if (!this.get(id)) return { ok: false, code: 'not_found', error: 'That level was not found.' };
    const rows = this.db.prepare('SELECT version, created, level_json, name, prompt FROM versions WHERE level_id = ? ORDER BY version ASC').all(id);
    const items = rows.map((row) => {
      let width = 0, enemies = 0, coins = 0, name = row.name || '';
      try {
        const lv = JSON.parse(row.level_json);
        width = lv.width | 0; enemies = (lv.enemies || []).length; coins = (lv.coins || []).length; if (!name) name = lv.name || '';
      } catch (e) { /* ignore */ }
      return { version: row.version, created: row.created, name, prompt: row.prompt || '', width, enemies, coins };
    });
    return { ok: true, id, items };
  }

  list(opts) {
    opts = opts || {};
    const sort = opts.sort === 'popular' ? 'popular' : 'new';
    const limit = Math.max(1, Math.min(50, (opts.limit | 0) || 20));
    const cursor = this._parseCursor(opts.cursor, sort);
    let rows;
    if (sort === 'popular') {
      if (cursor) {
        rows = this.db.prepare(`
          SELECT l.id, l.name, l.prompt, l.author_label, l.difficulty, l.created, l.updated,
                 l.forked_from, l.plays, l.version, l.width, l.enemies, l.coins, l.checkpoints,
                 l.theme, l.summary, p.name AS parent_name
          FROM levels l LEFT JOIN levels p ON p.id = l.forked_from
          WHERE l.hidden = 0 AND (l.plays, l.created, l.id) < (?, ?, ?)
          ORDER BY l.plays DESC, l.created DESC, l.id DESC
          LIMIT ?`).all(cursor.plays, cursor.created, cursor.id, limit + 1);
      } else {
        rows = this.db.prepare(`
          SELECT l.id, l.name, l.prompt, l.author_label, l.difficulty, l.created, l.updated,
                 l.forked_from, l.plays, l.version, l.width, l.enemies, l.coins, l.checkpoints,
                 l.theme, l.summary, p.name AS parent_name
          FROM levels l LEFT JOIN levels p ON p.id = l.forked_from
          WHERE l.hidden = 0
          ORDER BY l.plays DESC, l.created DESC, l.id DESC
          LIMIT ?`).all(limit + 1);
      }
    } else if (cursor) {
      rows = this.db.prepare(`
        SELECT l.id, l.name, l.prompt, l.author_label, l.difficulty, l.created, l.updated,
               l.forked_from, l.plays, l.version, l.width, l.enemies, l.coins, l.checkpoints,
               l.theme, l.summary, p.name AS parent_name
        FROM levels l LEFT JOIN levels p ON p.id = l.forked_from
        WHERE l.hidden = 0 AND (l.created, l.id) < (?, ?)
        ORDER BY l.created DESC, l.id DESC
        LIMIT ?`).all(cursor.created, cursor.id, limit + 1);
    } else {
      rows = this.db.prepare(`
        SELECT l.id, l.name, l.prompt, l.author_label, l.difficulty, l.created, l.updated,
               l.forked_from, l.plays, l.version, l.width, l.enemies, l.coins, l.checkpoints,
               l.theme, l.summary, p.name AS parent_name
        FROM levels l LEFT JOIN levels p ON p.id = l.forked_from
        WHERE l.hidden = 0
        ORDER BY l.created DESC, l.id DESC
        LIMIT ?`).all(limit + 1);
    }
    const more = rows.length > limit;
    if (more) rows = rows.slice(0, limit);
    const items = rows.map((row) => {
      const rec = this._toRecord(row, false);
      rec.prompt_snippet = (rec.prompt || '').slice(0, 100);
      return rec;
    });
    let next_cursor = null;
    if (more && items.length) {
      const last = items[items.length - 1];
      next_cursor = sort === 'popular'
        ? `p|${last.plays}|${last.created}|${last.id}`
        : `n|${last.created}|${last.id}`;
    }
    return { ok: true, sort, items, next_cursor };
  }

  _parseCursor(raw, sort) {
    if (!raw || typeof raw !== 'string') return null;
    const p = raw.split('|');
    if (sort === 'popular' && p[0] === 'p' && p.length === 4 && this.validId(p[3])) {
      return { plays: Number(p[1]) || 0, created: p[2], id: p[3] };
    }
    if (sort !== 'popular' && p[0] === 'n' && p.length === 3 && this.validId(p[2])) {
      return { created: p[1], id: p[2] };
    }
    return null;
  }

  touchPlay(id, ipHash) {
    const rec = this.get(id);
    if (!rec) return { ok: false, plays: 0, incremented: false };
    if (!ipHash) return { ok: true, plays: rec.plays, incremented: false };
    const now = new Date().toISOString();
    const cutoff = new Date(Date.now() - this.playWindowMs).toISOString();
    const prev = this.db.prepare('SELECT played_at FROM play_dedupe WHERE level_id = ? AND ip_hash = ?').get(id, ipHash);
    if (prev && prev.played_at >= cutoff) return { ok: true, plays: rec.plays, incremented: false };
    this.db.exec('BEGIN');
    try {
      this.db.prepare(`
        INSERT INTO play_dedupe (level_id, ip_hash, played_at) VALUES (?,?,?)
        ON CONFLICT(level_id, ip_hash) DO UPDATE SET played_at = excluded.played_at`).run(id, ipHash, now);
      this.db.prepare('UPDATE levels SET plays = plays + 1 WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
      return { ok: true, plays: rec.plays, incremented: false };
    }
    // occasional cleanup
    if (Math.random() < 0.05) {
      try { this.db.prepare('DELETE FROM play_dedupe WHERE played_at < ?').run(cutoff); } catch (e) { /* ignore */ }
    }
    return { ok: true, plays: rec.plays + 1, incremented: true };
  }

  report(id, ipHash) {
    if (!this.validId(id)) return { ok: false, code: 'not_found', error: 'That level was not found.' };
    const rec = this.get(id);
    if (!rec) return { ok: false, code: 'not_found', error: 'That level was not found.' };
    if (!ipHash) return { ok: false, code: 'bad_request', error: 'Could not record the report.' };
    const now = new Date().toISOString();
    try {
      this.db.prepare('INSERT INTO reports (level_id, ip_hash, created) VALUES (?,?,?)').run(id, ipHash, now);
    } catch (e) {
      return { ok: true, already: true, reports: rec.reports, hidden: rec.hidden };
    }
    const n = this.db.prepare('SELECT COUNT(*) AS n FROM reports WHERE level_id = ?').get(id).n;
    const hidden = n >= this.hideAfter ? 1 : 0;
    this.db.prepare('UPDATE levels SET reports = ?, hidden = CASE WHEN ? = 1 THEN 1 ELSE hidden END WHERE id = ?').run(n, hidden, id);
    return { ok: true, already: false, reports: n, hidden: !!hidden };
  }

  checkToken(id, token) {
    if (!this.validId(id) || !token) return false;
    const row = this.db.prepare('SELECT token_hash FROM edit_tokens WHERE level_id = ?').get(id);
    if (!row) return false;
    const a = Buffer.from(row.token_hash, 'hex'), b = Buffer.from(hashToken(String(token)), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  migrateFiles(dir) {
    if (!dir || !fs.existsSync(dir)) return { migrated: 0 };
    let migrated = 0;
    const dest = path.join(dir, 'migrated');
    for (const f of fs.readdirSync(dir)) {
      if (!/^[a-z0-9]{8}\.json$/.test(f)) continue;
      const id = f.slice(0, 8);
      if (this.get(id)) continue;
      let rec;
      try { rec = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { continue; }
      const level = rec.level || rec;
      const r = this.put(level, { prompt: rec.prompt, difficulty: rec.difficulty, author_label: rec.author_label });
      if (r.ok) {
        migrated++;
        try {
          fs.mkdirSync(dest, { recursive: true });
          fs.renameSync(path.join(dir, f), path.join(dest, f));
        } catch (e) { /* leave the file */ }
      }
    }
    return { migrated };
  }

  seed(files) {
    let n = 0;
    for (const f of files || []) {
      let level;
      try { level = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { continue; }
      const r = this.put(level, { prompt: level._prompt || '', author_label: 'Coyote Jump' });
      if (r.ok) n++;
    }
    return n;
  }
}

function publicView(rec, publicBase, extra) {
  const base = (publicBase || 'https://grepawk.com/jumper').replace(/\/$/, '');
  const out = {
    ok: true,
    id: rec.id,
    name: rec.name,
    prompt: rec.prompt || '',
    author_label: rec.author_label || '',
    difficulty: rec.difficulty || '',
    created: rec.created,
    updated: rec.updated,
    forked_from: rec.forked_from || null,
    parent_name: rec.parent_name || null,
    plays: rec.plays,
    version: rec.version,
    width: rec.width,
    enemies: rec.enemies,
    coins: rec.coins,
    summary: rec.summary,
    url: `${base}/?l=${rec.id}`,
    play_url: `${base}/?l=${rec.id}`,
    version: rec.version,
  };
  if (rec.level) out.level = rec.level;
  if (typeof rec.prompt_snippet === 'string') out.prompt_snippet = rec.prompt_snippet;
  return Object.assign(out, extra || {});
}

function listView(rec, publicBase) {
  const v = publicView(rec, publicBase);
  delete v.level;
  v.prompt_snippet = (rec.prompt_snippet != null ? rec.prompt_snippet : (rec.prompt || '')).slice(0, 100);
  delete v.prompt;
  return v;
}

module.exports = {
  LevelStore, cleanPrompt, cleanName, cleanAuthor, isBlocked, publicView, listView, ID_RE, HIDE_AFTER,
};
