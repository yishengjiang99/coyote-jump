// Headless browser check: loads the game, fails on any JS error, plays a bit, saves a screenshot.
// Usage: NODE_PATH=<dir with playwright> node test/e2e.cjs [screenshot.png]
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const f = path.join(root, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
(async () => {
  await new Promise((r) => server.listen(0, r));
  const url = 'http://localhost:' + server.address().port + '/';
  const shot = process.argv[2] || '/tmp/coyote-shot.png';
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1040, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.__game);
  await page.screenshot({ path: shot.replace('.png', '-title.png') });
  await page.keyboard.press('Enter');
  const mode = await page.evaluate(() => __game.G.mode);
  if (mode !== 'play') errors.push('expected play mode, got ' + mode);
  const audioReady = await page.evaluate(() => Sound.ready);
  if (!audioReady) errors.push('audio did not start on first input');

  // Play with real key events: run right, hop periodically.
  await page.keyboard.down('ArrowRight');
  let jumps = 0, minY = 1e9;
  const x0 = await page.evaluate(() => __game.G.player.x);
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Space');
    jumps++;
    await page.waitForTimeout(160);
    minY = Math.min(minY, await page.evaluate(() => __game.G.player.y));
    if (i === 14) await page.screenshot({ path: shot });
  }
  await page.keyboard.up('ArrowRight');
  const st = await page.evaluate(() => ({ x: __game.G.player.x, mode: __game.G.mode, lives: __game.G.lives, level: __game.G.levelIndex, coins: __game.G.totalCoins }));
  console.log('state', JSON.stringify(st), 'x0', Math.round(x0));
  if (st.x <= x0 + 50 && st.level === 0 && st.lives === 5) errors.push('player did not move');
  if (minY > 140) errors.push('player never left the ground');

  console.log(errors.length ? 'FAIL\n' + errors.join('\n') : 'e2e OK: no JS errors');
  await browser.close(); server.close();
  process.exit(errors.length ? 1 : 0);
})();
