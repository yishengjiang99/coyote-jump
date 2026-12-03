#!/usr/bin/env node
// Minimal MCP server over stdio (newline-delimited JSON-RPC 2.0) exposing the level tools.
// Add to an MCP client as: { "command": "node", "args": ["/path/to/coyote-jump/tools/mcp-server.js"] }
const readline = require('readline');
const { Session, TOOL_DEFS } = require('../src/levelgen.js');

const session = new Session();
const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg; try { msg = JSON.parse(line); } catch (e) { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  const { id, method, params } = msg;
  const reply = (result) => id !== undefined && send({ jsonrpc: '2.0', id, result });
  const error = (code, message) => id !== undefined && send({ jsonrpc: '2.0', id, error: { code, message } });
  if (method === 'initialize') reply({ protocolVersion: (params && params.protocolVersion) || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'coyote-jump-level-tools', version: '1.0.0' } });
  else if (method === 'ping') reply({});
  else if (method === 'tools/list') reply({ tools: TOOL_DEFS.map((d) => ({ name: d.name, description: d.description, inputSchema: d.parameters })) });
  else if (method === 'tools/call') {
    const r = session.call(params.name, params.arguments || {});
    reply({ content: [{ type: 'text', text: JSON.stringify(r) }], isError: r.ok === false });
  } else if (method && method.startsWith('notifications/')) { /* no reply */ }
  else error(-32601, 'Method not found: ' + method);
});
