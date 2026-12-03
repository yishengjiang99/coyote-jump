#!/usr/bin/env node
// Coyote Jump level tools CLI. No network, no API keys.
//   node tools/cli.js tools [openai|anthropic|mcp]
//   node tools/cli.js schema
//   node tools/cli.js apply calls.json [--out level.json] [--base URL]   run a tool-call sequence
//   node tools/cli.js validate level.json [--no-beatable]
//   node tools/cli.js url level.json [--base URL]
const fs = require('fs');
const { Session, toolsJson, TOOL_DEFS } = require('../src/levelgen.js');
const Validate = require('../src/validate.js');
const LevelURL = require('../src/levelurl.js');
const Schema = require('../src/schema.js');

const [cmd, file, ...rest] = process.argv.slice(2);
const flag = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const out = (o) => console.log(JSON.stringify(o, null, 2));

if (cmd === 'tools') {
  const t = toolsJson();
  if (file === 'anthropic') out(t.anthropic);
  else if (file === 'mcp') out(TOOL_DEFS.map((d) => ({ name: d.name, description: d.description, inputSchema: d.parameters })));
  else out(t.openai);
} else if (cmd === 'schema') out(Schema.LEVEL);
else if (cmd === 'apply') {
  const calls = read(file), s = new Session(); let failed = 0;
  const results = calls.map((c) => { const r = s.call(c.name, c.arguments || {}); if (!r.ok) failed++; return { name: c.name, ok: r.ok, error: r.error, hint: r.hint }; });
  const level = s.level();
  if (!level) { out({ ok: false, results, error: 'no finished level (missing end_area?)' }); process.exit(1); }
  const rep = Validate.validateLevel(level);
  const o = flag('--out'); if (o) fs.writeFileSync(o, JSON.stringify(level, null, 2) + '\n');
  out({ ok: rep.ok && !failed, failed_calls: failed, errors: rep.errors, warnings: rep.warnings, stats: rep.stats, url: rep.ok ? LevelURL.url(level, flag('--base')) : undefined, results: failed ? results : undefined });
  process.exit(rep.ok && !failed ? 0 : 1);
} else if (cmd === 'validate') {
  const rep = Validate.validateLevel(read(file), { beatable: !process.argv.includes('--no-beatable') });
  out({ ok: rep.ok, errors: rep.errors, warnings: rep.warnings, stats: rep.stats });
  process.exit(rep.ok ? 0 : 1);
} else if (cmd === 'url') console.log(LevelURL.url(read(file), flag('--base')));
else { console.error(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 8).join('\n')); process.exit(2); }
