#!/usr/bin/env node
// Regenerates tools.json (OpenAI + Anthropic tool definitions) and schema/level.schema.json.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const { toolsJson } = require('../src/levelgen.js');
const Schema = require('../src/schema.js');
const files = {
  'tools.json': JSON.stringify(toolsJson(), null, 2) + '\n',
  'schema/level.schema.json': JSON.stringify(Schema.LEVEL, null, 2) + '\n',
};
if (process.argv.includes('--check')) {
  let bad = false;
  for (const f in files) if (!fs.existsSync(path.join(root, f)) || fs.readFileSync(path.join(root, f), 'utf8') !== files[f]) { console.error(f + ' is out of date: run node tools/build-tools.js'); bad = true; }
  process.exit(bad ? 1 : 0);
}
for (const f in files) { fs.writeFileSync(path.join(root, f), files[f]); console.log('wrote', f); }
