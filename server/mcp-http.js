#!/usr/bin/env node
'use strict';
/* Streamable HTTP MCP server (no auth, no Grok). Per-session level builder + community share/fork/browse. */
const crypto = require('crypto');
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { isInitializeRequest, ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');
const { Session, TOOL_DEFS } = require('../src/levelgen.js');
require('../src/edit.js');
const { cleanPrompt, cleanAuthor, publicView, listView } = require('./store.js');

const KEEP_TOKEN = 'Keep edit_token secret and pass it to update_level whenever you want to publish a new version of this same id. The play_url always serves the latest version. If you lose the token, call fork_level to make a new editable copy.';

const SHARE_PARAMS = {
  type: 'object',
  properties: {
    prompt: { type: 'string', description: 'Short description to show with the shared level (max 200 characters).' },
    author_label: { type: 'string', description: 'Optional short credit (max 24 characters).' },
    level: { type: 'object', description: 'Optional full level JSON. Defaults to the finished level in this session.' },
  },
};
const LIST_PARAMS = {
  type: 'object',
  properties: {
    sort: { type: 'string', enum: ['new', 'popular'], description: 'new (default) or popular.' },
    cursor: { type: 'string', description: 'Pagination cursor from the previous list_levels call.' },
    limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Page size (default 20).' },
  },
};
const COMP_TYPE = { type: 'string', description: 'Component type: start_area, ground, gap, stairs, floating_platforms, enemy_gauntlet, coyote_challenge, spike_hop, checkpoint, coin_trail, end_area, add_segment, add_enemy, add_coins.' };
const EXTRA_TOOLS = [
  { name: 'save_level', description: 'Validate the current (or provided) level, store it as version 1, and return {id, play_url, edit_token}. Remember edit_token; you need it for update_level. The token is shown only once (only its hash is stored).', parameters: SHARE_PARAMS },
  { name: 'share_level', description: 'Same as save_level: validate, store, and return {id, play_url, edit_token}. Keep the token for later updates.', parameters: SHARE_PARAMS },
  { name: 'list_levels', description: 'Browse community levels designed by other people. Returns a page of summaries (name, prompt snippet, plays, mini-map, fork parent) and a next cursor.', parameters: LIST_PARAMS },
  { name: 'browse_levels', description: 'Same as list_levels: browse community levels (sort=new|popular, cursor, limit).', parameters: LIST_PARAMS },
  { name: 'fork_level', description: 'Copy a stored community level into a new id that you own. Returns {id, play_url, edit_token}. Keep the token to iteratively edit and update_level the fork.', parameters: { type: 'object', properties: { id: { type: 'string', description: 'The 8-character level id to fork.' }, author_label: { type: 'string' } }, required: ['id'] } },
  { name: 'open_level', description: 'Load a stored level into this session for editing (latest version, or a given version). After this, use describe_level and the insert/replace/remove tools, then update_level with your edit_token.', parameters: { type: 'object', properties: { id: { type: 'string', description: '8-character level id.' }, version: { type: 'integer', minimum: 1, description: 'Optional historical version. Default: latest.' } }, required: ['id'] } },
  { name: 'describe_level', description: 'Readable summary of the level in this session: component indexes with x ranges, enemy indexes, name, theme, width. Use the indexes with insert_component, replace_component, remove_component, move_enemy, remove_enemy.', parameters: { type: 'object', properties: {} } },
  { name: 'insert_component', description: 'Insert a component into the session level at index `at` (existing components at that index and after shift right). Defaults to inserting just before end_area. Returns the validator result and a short summary.', parameters: { type: 'object', properties: { at: { type: 'integer', minimum: 0, description: 'Component index to insert at. Default: before end_area.' }, type: COMP_TYPE, params: { type: 'object', description: 'Arguments for that component type (the same fields as the standalone tool).' } }, required: ['type'] } },
  { name: 'replace_component', description: 'Replace the session component at `index` with type (default: same type) and params. Returns the validator result and a short summary.', parameters: { type: 'object', properties: { index: { type: 'integer', minimum: 0 }, type: COMP_TYPE, params: { type: 'object', description: 'Arguments for the new component.' } }, required: ['index'] } },
  { name: 'remove_component', description: 'Remove the session component at `index` and close the gap. Returns the validator result and a short summary.', parameters: { type: 'object', properties: { index: { type: 'integer', minimum: 0 } }, required: ['index'] } },
  { name: 'update_level', description: 'Validate the session level and publish it as a new version of an existing id. Requires the edit_token from save_level or fork_level. The play_url (?l=id) then serves this latest version. A wrong token returns an error suggesting fork_level.', parameters: { type: 'object', properties: { id: { type: 'string' }, edit_token: { type: 'string' }, prompt: { type: 'string' } }, required: ['id', 'edit_token'] } },
  { name: 'list_versions', description: 'List published versions of a stored level (version number, created, size). The latest is what ?l=id plays.', parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
];

function mcpTools() {
  const tools = TOOL_DEFS.map((d) => {
    if (d.name === 'get_level') {
      return {
        name: 'get_level',
        description: 'Without id: return the level JSON in this session. With id: return a stored community level (optional version). This does not load it for editing; use open_level to edit.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Optional stored level id. If omitted, returns the session level.' },
            version: { type: 'integer', minimum: 1, description: 'Optional historical version of that stored level.' },
          },
        },
      };
    }
    if (d.name === 'play_url') {
      return {
        name: d.name,
        description: d.description + ' Prefer save_level / share_level for a short community link.',
        inputSchema: d.parameters,
      };
    }
    return { name: d.name, description: d.description, inputSchema: d.parameters };
  });
  for (const t of EXTRA_TOOLS) tools.push({ name: t.name, description: t.description, inputSchema: t.parameters });
  return tools;
}

function textResult(obj, isError) {
  return { content: [{ type: 'text', text: JSON.stringify(obj) }], isError: !!isError || obj.ok === false };
}

function createMcpServer(session, deps) {
  const server = new Server(
    { name: 'coyote-jump', version: '1.0.0' },
    { capabilities: { tools: {} }, instructions: 'Build or iteratively edit Coyote Jump levels. New level: component tools, validate_level, save_level — keep edit_token. Later (even in a new session): open_level(id), describe_level, insert_component / replace_component / remove_component / move_enemy / set_meta, then update_level(id, edit_token). The play_url always serves the latest version. Browse with list_levels and remix with fork_level if you do not have the token. This server does not generate levels with Grok. Sessions are stateful.' }
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: mcpTools() }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name;
    const args = req.params.arguments || {};
    try {
      return textResult(await dispatch(name, args, session, deps));
    } catch (e) {
      return textResult({ ok: false, error: 'Tool failed: ' + e.message }, true);
    }
  });
  return server;
}

function dispatch(name, args, session, deps) {
  const { store, limits, ip, publicBase } = deps;
  const mcpDeny = limits.takeMcp(ip);
  if (mcpDeny) return Object.assign({ ok: false }, mcpDeny);

  if (name === 'save_level' || name === 'share_level') {
    const level = args.level || session.level();
    if (!level) return { ok: false, error: 'No finished level to save.', hint: 'Build a level in this session (end_area + validate_level) or pass a "level" object.' };
    const meta = { prompt: args.prompt, author_label: args.author_label, difficulty: args.difficulty, build_log: args.level ? undefined : session.exportLog() };
    const ev = store.evaluate(level, meta);
    if (!ev.ok) return ev;
    const saveDeny = limits.takeSave(ip);
    if (saveDeny) return Object.assign({ ok: false }, saveDeny);
    const r = store.put(level, Object.assign(meta, { _evaluated: ev }));
    if (!r.ok) return r;
    return publicView(r.record, publicBase, { id: r.id, play_url: publicBase.replace(/\/$/, '') + '/?l=' + r.id, edit_token: r.token, message: 'Saved. ' + KEEP_TOKEN });
  }
  if (name === 'list_levels' || name === 'browse_levels') {
    const r = store.list({ sort: args.sort, cursor: args.cursor, limit: args.limit });
    return { ok: true, sort: r.sort, items: r.items.map((it) => listView(it, publicBase)), next_cursor: r.next_cursor };
  }
  if (name === 'fork_level') {
    const src = store.get(String(args.id || ''));
    if (!src || src.hidden) return { ok: false, code: 'not_found', error: 'That level was not found.' };
    const saveDeny = limits.takeSave(ip);
    if (saveDeny) return Object.assign({ ok: false }, saveDeny);
    const r = store.fork(args.id, { author_label: args.author_label });
    if (!r.ok) return r;
    return publicView(r.record, publicBase, { id: r.id, play_url: publicBase.replace(/\/$/, '') + '/?l=' + r.id, edit_token: r.token, message: 'Forked. This is your own copy. ' + KEEP_TOKEN });
  }
  if (name === 'open_level') {
    const rec = store.get(String(args.id || ''), args.version);
    if (!rec) return { ok: false, code: 'not_found', error: 'That level was not found (check the id and version).' };
    const opened = session.openFrom(rec.level, rec.build_log);
    if (!opened.ok) return opened;
    store.touchPlay(rec.id, limits.hash(ip));
    return session.report(`Opened "${rec.name}" (${rec.id} v${rec.version}) for editing. Use describe_level, edit, then update_level with your edit_token.`);
  }
  if (name === 'describe_level') return session.describe();
  if (name === 'insert_component') return session.insertComponent(args.at, args.type, args.params || {});
  if (name === 'replace_component') return session.replaceComponent(args.index, args.type, args.params || {});
  if (name === 'remove_component') return session.removeComponent(args.index);
  if (name === 'update_level') {
    const level = session.level();
    if (!level) return { ok: false, error: 'No finished level in this session to publish.', hint: 'open_level, edit, make sure end_area is present, then update_level.' };
    const meta = { prompt: args.prompt, build_log: session.exportLog() };
    const ev = store.evaluate(level, meta);
    if (!ev.ok) return ev;
    const saveDeny = limits.takeSave(ip);
    if (saveDeny) return Object.assign({ ok: false }, saveDeny);
    const r = store.update(String(args.id || ''), String(args.edit_token || ''), level, Object.assign(meta, { _evaluated: ev }));
    if (!r.ok) return r;
    return publicView(r.record, publicBase, { play_url: publicBase.replace(/\/$/, '') + '/?l=' + r.id, message: 'Published version ' + r.version + '. The play_url now serves this version. ' + KEEP_TOKEN });
  }
  if (name === 'list_versions') {
    const r = store.listVersions(String(args.id || ''));
    if (!r.ok) return r;
    return Object.assign({ play_url: publicBase.replace(/\/$/, '') + '/?l=' + r.id }, r);
  }
  if (name === 'get_level' && args && args.id) {
    const rec = store.get(String(args.id), args.version);
    if (!rec) return { ok: false, code: 'not_found', error: 'That level link was not found. It may have been typed incorrectly.' };
    if (!rec.historical) {
      store.touchPlay(rec.id, limits.hash(ip));
      rec.plays = store.get(rec.id).plays;
    }
    return publicView(rec, publicBase);
  }
  if (name === 'undo') return session.undoEdit();
  if (name === 'set_meta' || name === 'move_enemy' || name === 'remove_enemy') {
    const r = session.call(name, args);
    if (!r.ok) return r;
    return session.report(r.added || r.message);
  }
  if (name === 'play_url') {
    const patched = Object.assign({}, args);
    if (!patched.base_url) patched.base_url = publicBase + '/';
    return session.call(name, patched);
  }
  const r = session.call(name, args);
  return r;
}

function applyMcpCors(res, origin) {
  if (origin) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'Origin');
  }
  res.setHeader('access-control-expose-headers', 'mcp-session-id, mcp-protocol-version');
  const orig = res.writeHead;
  res.writeHead = function (code, arg2, arg3) {
    let headers = arg3, reason = arg2;
    if (arg2 && typeof arg2 === 'object' && !Array.isArray(arg2)) { headers = arg2; reason = undefined; }
    if (headers) {
      if (origin && !headers['access-control-allow-origin'] && !headers['Access-Control-Allow-Origin']) {
        headers['access-control-allow-origin'] = origin;
        headers['vary'] = 'Origin';
      }
      if (!headers['access-control-expose-headers'] && !headers['Access-Control-Expose-Headers']) {
        headers['access-control-expose-headers'] = 'mcp-session-id, mcp-protocol-version';
      }
    }
    if (reason !== undefined && headers) return orig.call(this, code, reason, headers);
    if (headers) return orig.call(this, code, headers);
    return orig.call(this, code, arg2, arg3);
  };
}

function createMcpHandler(opts) {
  const sessions = new Map();
  const ttl = opts.ttlMs || 30 * 60 * 1000;
  const maxSessions = opts.maxSessions || 40;
  const log = opts.log || ((...a) => console.log(new Date().toISOString(), ...a));

  function sweep() {
    const now = Date.now();
    for (const [id, s] of sessions) {
      if (now - s.touched > ttl) {
        try { s.transport.close(); } catch (e) { /* ignore */ }
        sessions.delete(id);
      }
    }
  }
  const timer = setInterval(sweep, 60 * 1000);
  if (timer.unref) timer.unref();

  async function handle(req, res, ctx) {
    applyMcpCors(res, ctx.origin);
    const sessionId = req.headers['mcp-session-id'];
    if (sessionId && sessions.has(sessionId)) {
      const s = sessions.get(sessionId);
      s.touched = Date.now();
      await s.transport.handleRequest(req, res, ctx.body);
      return;
    }
    if (sessionId && !sessions.has(sessionId)) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Session not found or expired. Reinitialize.' }, id: null }));
      return;
    }
    const isInit = req.method === 'POST' && ctx.body && isInitializeRequest(ctx.body);
    if (!isInit) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Missing or invalid MCP session. Send initialize first.' }, id: null }));
      return;
    }
    sweep();
    if (sessions.size >= maxSessions) {
      res.writeHead(503, { 'content-type': 'application/json', 'retry-after': '15' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'The level tools are busy. Please try again in a few seconds.' }, id: null }));
      return;
    }
    const builder = new Session();
    const deps = {
      store: opts.store,
      limits: opts.limits,
      ip: ctx.ip,
      publicBase: opts.publicBase,
    };
    const server = createMcpServer(builder, deps);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      onsessioninitialized: (id) => {
        sessions.set(id, entry);
        log('mcp session', id.slice(0, 8));
      },
    });
    const entry = { transport, server, builder, touched: Date.now() };
    transport.onclose = () => {
      if (transport.sessionId) sessions.delete(transport.sessionId);
    };
    await server.connect(transport);
    await transport.handleRequest(req, res, ctx.body);
  }

  function close() {
    clearInterval(timer);
    for (const s of sessions.values()) {
      try { s.transport.close(); } catch (e) { /* ignore */ }
    }
    sessions.clear();
  }

  return { handle, close, _sessions: sessions, tools: mcpTools };
}

module.exports = { createMcpHandler, mcpTools, createMcpServer };
