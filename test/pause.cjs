// Headless touch-emulation check for pause/resume.
// Usage: NODE_PATH=... node test/pause.cjs [baseUrl]
const { chromium } = require('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:8765/';

async function setHidden(page, hidden) {
  await page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.Game && window.Game.mode === 'title', null, { timeout: 15000 });
  await page.locator('#btnCampaign').tap();
  await page.waitForFunction(() => window.Game && window.Game.mode === 'play', null, { timeout: 8000 });
  await page.waitForTimeout(300);

  const start = await page.evaluate(() => ({ mode: Game.mode, paused: __game.paused }));
  if (start.paused) throw new Error('started paused: ' + JSON.stringify(start));

  // visibility hidden pauses; visible stays paused until a tap
  await setHidden(page, true);
  const hid = await page.evaluate(() => __game.paused);
  if (!hid) throw new Error('expected pause on visibility hidden');
  await setHidden(page, false);
  const vis = await page.evaluate(() => __game.paused);
  if (!vis) throw new Error('should stay paused after becoming visible');

  const box = await page.locator('#game').boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(100);
  const afterTap = await page.evaluate(() => __game.paused);
  if (afterTap) throw new Error('tap on canvas should resume');

  // blur without visibility change must not pause
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const afterBlur = await page.evaluate(() => ({ paused: __game.paused, hidden: document.hidden }));
  if (afterBlur.paused) throw new Error('blur alone should not pause: ' + JSON.stringify(afterBlur));

  // JUMP button resumes
  await setHidden(page, true);
  await setHidden(page, false);
  if (!(await page.evaluate(() => __game.paused))) throw new Error('not paused before jump resume');
  const pauseBtn = await page.evaluate(() => {
    const b = document.getElementById('btnPause');
    const s = getComputedStyle(b);
    return { hidden: b.hidden, text: b.textContent, display: s.display };
  });
  if (pauseBtn.display === 'none' || pauseBtn.text !== 'RESUME') {
    throw new Error('RESUME button not visible while paused: ' + JSON.stringify(pauseBtn));
  }
  await page.locator('#touch [data-act="jump"]').tap();
  await page.waitForTimeout(100);
  if (await page.evaluate(() => __game.paused)) throw new Error('JUMP should resume');

  // PAUSE button toggles
  await page.locator('#btnPause').tap();
  await page.waitForTimeout(80);
  if (!(await page.evaluate(() => __game.paused))) throw new Error('PAUSE button should pause');
  await page.locator('#btnPause').tap();
  await page.waitForTimeout(80);
  if (await page.evaluate(() => __game.paused)) throw new Error('RESUME button should resume');

  if (errs.length) throw new Error('page errors: ' + errs.join('; '));
  console.log('PAUSE_OK');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
