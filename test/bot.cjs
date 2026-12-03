// Bot playthrough in a real browser. The bot drives the game with synthetic key events and steps
// it synchronously. It jumps one tick AFTER leaving a ledge, so it only crosses gaps via coyote time.
// Levels 1-2 must be cleared by the bot; levels 3-4 get a load/render smoke test.
// Usage: CHROME_PATH=... NODE_PATH=<dir with playwright> node test/bot.cjs [shot-prefix]
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const root = path.join(__dirname, '..');
const prefix = process.argv[2] || '/tmp/bot';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const f = path.join(root, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

function botTicks(lvl, n) {
  const { G, Core, step } = __game;
  const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code }));
  const T = Core.T, out = { done: false };
  for (let i = 0; i < n; i++) {
    if (G.mode === 'clear') { out.done = true; break; }
    if (G.mode === 'over' || G.levelIndex !== lvl) { out.done = true; out.over = true; break; }
    if (G.mode === 'play') {
      const p = G.player, w = G.world;
      key('keydown', 'ArrowRight');
      const sup = (x, y) => { const t = w.tileAt(Math.floor(x / T), Math.floor(y / T)); return t === 1 || t === 2; };
      const feet = p.y + p.h + 1;
      const dropNear = () => { for (let k = 0; k < 4; k++) if (sup(p.x + p.w + 6, feet + k * T)) return true; return false; };
      let want = false;
      if (p.onGround) {
        if (p.vx > 20 && w.tileAt(Math.floor((p.x + p.w + 4) / T), Math.floor((p.y + p.h - 4) / T)) === 1) want = true;
        for (const e of G.enemies) if (e.alive && e.x > p.x && e.x - p.x < 44 && Math.abs(e.y - p.y) < 40) want = true;
        for (let dx = 4; dx < 30; dx += 4) if (w.tileAt(Math.floor((p.x + p.w + dx) / T), Math.floor((p.y + p.h - 2) / T)) === 3) want = true;
      } else if (p.coyote > 0 && p.vy >= 0) want = !dropNear();   // walked off a ledge: jump late on purpose
      else want = p.vy < 0 && !!window.__jd;                       // keep holding while rising
      if (want && !window.__jd) { key('keydown', 'Space'); window.__jd = true; }
      else if (!want && window.__jd) { key('keyup', 'Space'); window.__jd = false; }
    } else { key('keyup', 'Space'); window.__jd = false; }
    step();
  }
  out.x = Math.round(G.player.x); out.lives = G.lives; out.mode = G.mode; out.coyoteJumps = G.stats.coyoteJumps;
  return out;
}

(async () => {
  await new Promise((r) => server.listen(0, r));
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 1040, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://localhost:' + server.address().port + '/');
  await page.waitForFunction(() => window.__game);
  await page.keyboard.press('Enter');
  const evalBot = (lvl, n) => page.evaluate(`(${botTicks.toString()})(${lvl}, ${n})`);
  let failed = false;
  for (let lvl = 0; lvl < 2; lvl++) {
    let res;
    for (let chunk = 0; chunk < 80; chunk++) {
      res = await evalBot(lvl, 60);
      if (chunk % 4 === 2) await page.screenshot({ path: `${prefix}-l${lvl + 1}-${chunk}.png` });
      if (res.done) break;
    }
    console.log('level', lvl + 1, res.mode === 'clear' ? 'CLEARED' : 'NOT CLEARED', JSON.stringify(res));
    if (res.mode !== 'clear') { failed = true; break; }
    await page.evaluate(() => { for (let i = 0; i < 60; i++) __game.step(); });
    await page.keyboard.press('Enter');
    await page.evaluate(() => { for (let i = 0; i < 3; i++) __game.step(); });
  }
  for (const lvl of [2, 3]) {
    const r = await page.evaluate(({ lvl }) => {
      __game.loadLevel(lvl); const G = __game.G;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight' }));
      for (let i = 0; i < 400; i++) __game.step();
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowRight' }));
      return { mode: G.mode, x: Math.round(G.player.x), enemies: G.enemies.length };
    }, { lvl });
    await page.screenshot({ path: `${prefix}-l${lvl + 1}-smoke.png` });
    console.log('level', lvl + 1, 'smoke', JSON.stringify(r));
  }
  console.log(errors.length ? 'JS ERRORS: ' + errors.join(' | ') : 'no JS errors');
  await browser.close(); server.close();
  process.exit(failed || errors.length ? 1 : 0);
})();
