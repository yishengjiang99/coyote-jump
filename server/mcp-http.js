#!/usr/bin/env node
'use strict';
/* Streamable HTTP MCP server (no auth, no Grok). Per-session level builder + community share/fork/browse. */
const crypto = require('crypto');
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { isInitializeRequest, ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');
const { Session, TOOL_DEFS } = require('../src/levelgen.js');
const { cleanPrompt, cleanAuthor, publicView, listView } = require('./store.js');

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
const EXTRA_TOOLS = [
  { name: 'save_level', description: 'Validate the current (or provided) level, store it, and return a shareable play link https://grepawk.com/jumper/?l=<id> plus a one-time edit token.', parameters: SHARE_PARAMS },
  { name: 'share_level', description: 'Same as save_level: validate, store, and return the play link and edit token.', parameters: SHARE_PARAMS },
  { name: 'list_levels', description: 'Browse community levels designed by other people. Returns a page of summaries (name, prompt snippet, plays, mini-map, fork parent) and a next cursor.', parameters: LIST_PARAMS },
  { name: 'browse_levels', description: 'Same as list_levels: browse community levels (sort=new|popular, cursor, limit).', parameters: LIST_PARAMS },
  { name: 'fork_level', description: 'Copy a stored community level into a new id that you can edit and share. Returns the new play link, edit token, and the parent id.', parameters: { type: 'object', properties: { id: { type: 'string', description: 'The 8-character level id to fork.' }, author_label: { type: 'string' } }, required: ['id'] } },
];

function mcpTools() {
  const tools = TOOL_DEFS.map((d) => {
    if (d.name === 'get_level') {
      return {
        name: 'get_level',
        description: 'Without id: return the level JSON being built in this session. With id: load a stored community level by its 8-character id (does not change the session builder).',
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string', description: 'Optional stored level id. If omitted, returns the session level.' } },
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
    { capabilities: { tools: {} }, instructions: 'Build Coyote Jump levels with the component tools, then call validate_level, then save_level to get a short play link. Use list_levels / browse_levels to find community levels and fork_level to remix one. This server does not generate levels with Grok; it only builds, validates, stores, lists and forks. Sessions are stateful.' }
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
    const meta = { prompt: args.prompt, author_label: args.author_label, difficulty: args.difficulty };
    const ev = store.evaluate(level, meta);
    if (!ev.ok) return ev;
    const saveDeny = limits.takeSave(ip);
    if (saveDeny) return Object.assign({ ok: false }, saveDeny);
    const r = store.put(level, Object.assign(meta, { _evaluated: ev }));
    if (!r.ok) return r;
    return publicView(r.record, publicBase, { edit_token: r.token, message: 'Saved. Share the url, and keep edit_token private if you want to prove ownership later.' });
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
    return publicView(r.record, publicBase, { edit_token: r.token, message: 'Forked. This is your own copy; the parent is in forked_from.' });
  }
  if (name === 'get_level' && args && args.id) {
    const rec = store.get(String(args.id));
    if (!rec) return { ok: false, code: 'not_found', error: 'That level link was not found. It may have been typed incorrectly.' };
    store.touchPlay(rec.id, limits.hash(ip));
    rec.plays = store.get(rec.id).plays;
    return publicView(rec, publicBase);
  }
  if (name === 'play_url') {
    const patched = Object.assign({}, args);
    if (!patched.base_url) patched.base_url = publicBase + '/';
    return session.call(name, patched);
  }
  return session.call(name, args);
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
