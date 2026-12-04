/* Game: input, state, update loop (fixed 60 Hz), rendering. */
(function () {
  'use strict';
  const { T, DT, TILE, P } = Core;
  const { VW, VH, text, textC } = Gfx;
  const sfx = Sound.sfx;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  // ---------- scaling: integer when it fits, crisp pixels ----------
  const isTouch = ('ontouchstart' in window) || matchMedia('(pointer: coarse)').matches;
  if (isTouch) document.body.classList.add('touch');
  function fit() {
    const portrait = window.innerHeight > window.innerWidth;
    document.body.classList.toggle('portrait', portrait);
    const onTitle = document.body.classList.contains('title');
    const reserved = onTitle ? 24 : (isTouch ? (portrait ? 150 : 8) : 56);
    const aw = window.innerWidth - 16;
    let ah = window.innerHeight - reserved;
    if (onTitle) {
      const cap = portrait
        ? window.innerHeight * 0.32
        : (window.innerHeight >= 700 ? window.innerHeight - 360 : Math.max(120, window.innerHeight * 0.42));
      ah = Math.min(ah, cap);
    }
    let s = Math.min(Math.max(aw, 1) / VW, Math.max(ah, 1) / VH);
    if (s >= 2) s = Math.floor(s);
    if (s < 0.5) s = 0.5;
    canvas.style.width = Math.floor(VW * s) + 'px';
    canvas.style.height = Math.floor(VH * s) + 'px';
  }
  function syncShell() {
    const onTitle = G.mode === 'title';
    if (document.body.classList.contains('title') !== onTitle) {
      document.body.classList.toggle('title', onTitle);
      fit();
    }
    const pb = document.getElementById('btnPause');
    if (pb) {
      const show = G.mode === 'play' || paused;
      pb.hidden = !show || onTitle;
      pb.textContent = paused ? 'RESUME' : 'PAUSE';
      pb.setAttribute('aria-pressed', paused ? 'true' : 'false');
    }
  }
  window.addEventListener('resize', fit); fit();

  // ---------- input ----------
  const held = new Set();
  const touch = { left: false, right: false, jump: false };
  const latch = { jumpPressed: false, jumpHeld: false, start: false };
  const LEFT = ['ArrowLeft', 'KeyA'], RIGHT = ['ArrowRight', 'KeyD'], JUMP = ['Space', 'ArrowUp', 'KeyW', 'KeyZ'];
  const any = (keys) => keys.some((k) => held.has(k));
  let overlayOn = true, paused = false;

  function pressJump() { latch.jumpPressed = true; latch.jumpHeld = true; }
  const dialogOpen = () => !!document.querySelector('dialog[open]');
  window.addEventListener('keydown', (e) => {
    if (dialogOpen()) return;
    const tag = e.target && e.target.tagName;
    if (tag && /^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
    if (e.target && e.target.closest && e.target.closest('#levelBrowser, #titleGen, #loadedLevel, #shareOverlay')) {
      if (!/^(Space|Enter)$/.test(e.code)) return;
      if (e.code === 'Enter' && e.target.closest('#titleGen')) return;
    }
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    Sound.init();
    if (e.repeat) return;
    held.add(e.code);
    if (JUMP.includes(e.code)) { pressJump(); latch.start = true; }
    if (e.code === 'Enter') latch.start = true;
    if (e.code === 'KeyM') Sound.toggleMute();
    if (e.code === 'KeyC') overlayOn = !overlayOn;
    if (e.code === 'KeyP' || e.code === 'Escape') setPaused(!paused);
  });
  window.addEventListener('keyup', (e) => held.delete(e.code));
  function setPaused(v) {
    paused = !!v;
    const b = document.getElementById('btnPause');
    if (b) {
      b.textContent = paused ? 'RESUME' : 'PAUSE';
      b.setAttribute('aria-pressed', paused ? 'true' : 'false');
    }
  }
  function resumePlay() { if (paused) setPaused(false); }

  window.addEventListener('blur', () => {
    held.clear();
    touch.left = touch.right = touch.jump = false;
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && G.mode === 'play') setPaused(true);
  });

  document.querySelectorAll('[data-act]').forEach((b) => {
    const act = b.dataset.act;
    const down = (e) => {
      e.preventDefault(); Sound.init(); b.classList.add('on');
      if (act === 'pause') { setPaused(!paused); b.classList.remove('on'); return; }
      if (paused && (act === 'jump' || act === 'left' || act === 'right')) resumePlay();
      if (act === 'jump') { touch.jump = true; pressJump(); latch.start = true; }
      else if (act === 'mute') { Sound.toggleMute(); b.textContent = Sound.muted ? 'SOUND: OFF' : 'SOUND: ON'; b.classList.remove('on'); }
      else if (act === 'overlay') { overlayOn = !overlayOn; b.classList.remove('on'); }
      else touch[act] = true;
    };
    const up = (e) => { e.preventDefault(); b.classList.remove('on'); if (act in touch) touch[act] = false; };
    b.addEventListener('pointerdown', down);
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((n) => b.addEventListener(n, up));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  });
  function onSurfacePointer(e) {
    Sound.init();
    if (paused) { resumePlay(); return; }
    latch.start = true;
  }
  canvas.addEventListener('pointerdown', onSurfacePointer);
  canvas.addEventListener('touchstart', onSurfacePointer, { passive: true });
  const stage = document.getElementById('stage');
  if (stage) {
    const onStage = (e) => {
      if (e.target === canvas) return;
      if (paused) { Sound.init(); resumePlay(); }
    };
    stage.addEventListener('pointerdown', onStage);
    stage.addEventListener('touchstart', onStage, { passive: true });
  }
  document.getElementById('btnPause').addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation(); Sound.init(); setPaused(!paused);
  });
  const muteBtn = document.querySelector('[data-act="mute"]');
  if (muteBtn && Sound.muted) muteBtn.textContent = 'SOUND: OFF';

  function readInput() {
    const inp = {
      left: any(LEFT) || touch.left, right: any(RIGHT) || touch.right,
      jumpHeld: any(JUMP) || touch.jump || latch.jumpHeld, jumpPressed: latch.jumpPressed,
    };
    latch.jumpPressed = false; latch.jumpHeld = false;
    return inp;
  }

  // ---------- state ----------
  const G = {
    src: Levels, mode: 'title', levelIndex: 0, level: null, world: null, bg: null, tiles: null,
    player: null, enemies: [], coins: [], checks: [], goal: null, particles: [],
    lives: 5, totalCoins: 0, levelCoins: 0, deaths: 0, bonusAt: 25,
    cp: null, t: 0, tick: 0, timer: 0, modeT: 0, banner: 0, flash: 0, shake: 0, hit: 0,
    cam: { x: 0, px: 0 }, sq: { sx: 1, sy: 1 }, runPhase: 0, snap: { coins: 0, lives: 5, deaths: 0, bonusAt: 25 },
    stats: { coyoteJumps: 0, bufferedJumps: 0 },
  };
  const TIPS = ['TRY JUMPING JUST AFTER THE EDGE', 'STOMP THE BATS FROM ABOVE', 'HOPPERS LEAP TOWARD YOU', 'THE 5-TILE GAPS NEED THAT LAST FEW MS'];

  function spawnEnemies() {
    G.enemies = G.level.enemies.map((d) =>
      d.kind === 'walker' ? new Core.Walker(d.cx, d.bottom) : d.kind === 'hopper' ? new Core.Hopper(d.cx, d.bottom) : new Core.Flyer(d.cx, d.cy, d.range, d.amp));
  }

  function loadLevel(i, mode) {
    G.levelIndex = i;
    G.level = G.src.create(i);
    G.world = Core.makeWorld(G.level.w, G.level.h, G.level.tiles);
    G.bg = Gfx.makeBackground(G.level.theme);
    G.tiles = Gfx.tileLayer(G.level);
    G.coins = G.level.coins.map((c) => ({ x: c.x, y: c.y, got: false }));
    G.checks = G.level.checks.map((c) => ({ x: c.x, y: c.y, on: false }));
    G.goal = G.level.goal;
    G.cp = null; G.particles = []; G.levelCoins = 0; G.timer = 0;
    G.player = new Core.Player(G.level.spawn.x, G.level.spawn.y);
    G.sq = { sx: 1, sy: 1 };
    spawnEnemies();
    G.cam.x = G.cam.px = 0;
    snapCamera();
    G.mode = mode || 'play'; G.modeT = 0; G.banner = 150;
  }

  function startRun() {
    G.lives = 5; G.totalCoins = 0; G.deaths = 0; G.bonusAt = 25;
    loadLevel(0); snapshot();
  }
  function snapshot() { G.snap = { coins: G.totalCoins, lives: G.lives, deaths: G.deaths, bonusAt: G.bonusAt }; }

  // ---------- particles ----------
  function puff(x, y, n, spread, up, col) {
    for (let i = 0; i < n; i++) {
      G.particles.push({ x: x + (Math.random() - 0.5) * spread, y, vx: (Math.random() - 0.5) * 50, vy: -Math.random() * up, life: 16 + Math.random() * 14, max: 30, s: 1 + (Math.random() < 0.4 ? 1 : 0), col: col || '#e8dcc0', g: 0 });
    }
  }
  function burst(x, y, n, cols, speed, grav) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = (0.3 + Math.random()) * speed;
      G.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 20, life: 24 + Math.random() * 20, max: 44, s: 2, col: cols[(Math.random() * cols.length) | 0], g: grav == null ? 300 : grav });
    }
  }

  // ---------- camera ----------
  function camTarget() {
    const p = G.player;
    return Math.max(0, Math.min(G.level.w * T - VW, p.x + p.w / 2 - VW / 2 + p.facing * 22));
  }
  function snapCamera() { G.cam.x = G.cam.px = camTarget(); }
  function updateCamera() { G.cam.px = G.cam.x; G.cam.x += (camTarget() - G.cam.x) * 0.12; }

  // ---------- gameplay ----------
  function killPlayer() {
    if (G.mode !== 'play') return;
    const p = G.player;
    G.lives--; G.deaths++; G.mode = 'dead'; G.modeT = 0; G.shake = 8;
    sfx.die(); burst(p.x + p.w / 2, p.y + p.h / 2, 16, ['#d98a43', '#f6e0b5', '#ffffff'], 110);
    p.vy = -240; p.vx = 0; p.dead = true;
  }
  function respawn() {
    const c = G.cp || G.level.spawn;
    const p = G.player;
    const px = G.cp ? c.x - P.W / 2 : c.x, py = G.cp ? c.y - P.H : c.y;
    p.reset(px, py); p.invuln = 60; G.sq = { sx: 1, sy: 1 };
    spawnEnemies(); snapCamera(); G.mode = 'play'; G.modeT = 0;
  }
  function hurtPlayer(e) {
    const p = G.player;
    if (G.lives <= 1) { killPlayer(); return; }
    G.lives--; G.hit = 10; G.shake = 6;
    p.hurt((p.x + p.w / 2) < (e.x + e.w / 2) ? -1 : 1);
    sfx.hurt(); burst(p.x + p.w / 2, p.y + 4, 6, ['#ff5a5a', '#ffffff'], 80);
  }
  function addCoin() {
    G.totalCoins++; G.levelCoins++;
    if (G.totalCoins >= G.bonusAt) { G.bonusAt += 25; G.lives++; setTimeout(sfx.oneUp, 120); }
  }

  function stepPlay() {
    const p = G.player, inp = readInput();
    G.timer += DT;
    const ev = p.update(inp, G.world);
    if (ev.jumped) {
      if (ev.coyoteJump) { sfx.coyoteJump(); G.stats.coyoteJumps++; } else sfx.jump();
      if (ev.bufferedJump) G.stats.bufferedJumps++;
      G.sq.sx = 0.72; G.sq.sy = 1.35;
      puff(p.x + p.w / 2, p.y + p.h, 4, 8, 14);
    }
    if (ev.landed && ev.impact > 90) {
      const k = Math.min(1, ev.impact / 380);
      sfx.land(ev.impact); G.sq.sx = 1 + 0.5 * k; G.sq.sy = 1 - 0.42 * k;
      puff(p.x + p.w / 2, p.y + p.h, 3 + Math.round(5 * k), 12, 18 + 20 * k);
    }
    if (ev.bumped) sfx.bump();
    if (p.onGround && Math.abs(p.vx) > 70) {
      G.runPhase += Math.abs(p.vx) * DT / 7;
      if (G.tick % 7 === 0) puff(p.x + p.w / 2 - p.facing * 4, p.y + p.h, 1, 3, 10);
    } else if (p.onGround) G.runPhase = 0;
    if (p.onGround && p.vx * (inp.right ? 1 : inp.left ? -1 : 0) < -60 && G.tick % 3 === 0) puff(p.x + p.w / 2, p.y + p.h, 1, 4, 12);

    // squash/stretch relaxes toward 1 (or a velocity stretch while airborne)
    const ty = p.onGround ? 1 : 1 + Math.min(Math.abs(p.vy) / 1600, 0.16);
    G.sq.sy += (ty - G.sq.sy) * 0.22; G.sq.sx += (1 / ty - G.sq.sx) * 0.22;

    for (const e of G.enemies) {
      if (e.alive) e.update(G.world, p);
      else e.deadT++;
    }
    G.enemies = G.enemies.filter((e) => e.alive || e.deadT < 24);

    // enemy contact
    for (const e of G.enemies) {
      if (!e.alive) continue;
      const eb = { x: e.x + 1, y: e.y + 1, w: e.w - 2, h: e.h - 1 };
      if (!Core.overlap(p, eb)) continue;
      if (p.vy > 0 && p.y + p.h - e.y <= 9) {
        e.kill(); p.bounce(inp.jumpHeld); G.sq.sx = 1.3; G.sq.sy = 0.7;
        sfx.stomp(); G.shake = 3; burst(e.x + e.w / 2, e.y + e.h / 2, 8, ['#ffffff', '#ffd23a', '#ffa040'], 90);
      } else if (p.invuln === 0) hurtPlayer(e);
    }
    if (G.mode !== 'play') return;

    // spikes
    const c0 = Math.floor(p.x / T), c1 = Math.floor((p.x + p.w) / T), r0 = Math.floor(p.y / T), r1 = Math.floor((p.y + p.h) / T);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      if (G.world.tileAt(c, r) === TILE.SPIKE && Core.overlap(p, { x: c * T + 2, y: r * T + 8, w: 12, h: 8 })) { killPlayer(); return; }
    }
    if (p.y > G.level.h * T + 20) { killPlayer(); return; }

    // coins
    for (const c of G.coins) {
      if (!c.got && Math.abs(c.x - (p.x + p.w / 2)) < 9 && Math.abs(c.y - (p.y + p.h / 2)) < 11) {
        c.got = true; addCoin(); sfx.coin(); burst(c.x, c.y, 5, ['#ffd23a', '#fff2a0'], 60, 0);
      }
    }
    // checkpoints
    for (const k of G.checks) {
      if (!k.on && Math.abs(k.x - (p.x + p.w / 2)) < 12 && p.y + p.h > k.y - 26 && p.y < k.y) {
        k.on = true; G.cp = { x: k.x, y: k.y }; sfx.checkpoint(); burst(k.x + 4, k.y - 20, 10, ['#4ade80', '#ffffff'], 70);
        snapshot();
      }
    }
    // goal
    if (G.goal && Math.abs(G.goal.x + 1 - (p.x + p.w / 2)) < 9 && p.y < G.goal.y && p.y + p.h > G.goal.y - 42) {
      G.mode = 'clear'; G.modeT = 0; sfx.clear();
      burst(G.goal.x + 8, G.goal.y - 36, 30, ['#ffd23a', '#ff5a5a', '#4ade80', '#6ec6f2', '#ffffff'], 130, 120);
    }
    updateCamera();
  }

  function snapPrev() { const p = G.player; p.prevX = p.x; p.prevY = p.y; for (const e of G.enemies) e.save(); }

  function step() {
    G.tick++; G.t += DT;
    if (G.flash > 0) G.flash--;
    if (G.hit > 0) G.hit--;
    if (G.shake > 0) G.shake -= 0.5;
    const start = latch.start; latch.start = false;
    if (paused || dialogOpen()) return;

    if (G.mode === 'title') {
      G.cam.px = G.cam.x; G.cam.x = (G.cam.x + 0.4) % (G.level.w * T - VW);
      for (const e of G.enemies) if (e.alive) e.update(G.world, G.player);
      readInput();
      if (start) { sfx.start(); startRun(); }
    } else if (G.mode === 'play') {
      if (G.banner > 0) G.banner--;
      stepPlay();
    } else if (G.mode === 'dead') {
      readInput(); G.modeT++;
      const p = G.player; p.prevY = p.y; p.vy += 900 * DT; p.y += p.vy * DT;
      for (const e of G.enemies) e.save();
      if (G.modeT > 70) { if (G.lives > 0) respawn(); else { G.mode = 'over'; G.modeT = 0; } }
    } else if (G.mode === 'clear') {
      readInput(); G.modeT++; snapPrev(); updateCamera();
      if (G.modeT > 50 && start) {
        sfx.start();
        if (G.levelIndex + 1 < G.src.count) { snapshot(); loadLevel(G.levelIndex + 1); snapshot(); }
        else { G.mode = 'win'; G.modeT = 0; sfx.win(); }
      }
    } else if (G.mode === 'over') {
      readInput(); G.modeT++;
      if (G.modeT > 40 && start) {
        sfx.start(); G.lives = 5; G.totalCoins = G.snap.coins; G.deaths = G.snap.deaths; G.bonusAt = G.snap.bonusAt;
        loadLevel(G.levelIndex);
      }
    } else if (G.mode === 'win') {
      readInput(); G.modeT++;
      if (G.modeT % 20 === 0) burst(40 + Math.random() * 240, 40 + Math.random() * 50, 14, ['#ffd23a', '#ff5a5a', '#4ade80', '#6ec6f2'], 90, 80);
      if (G.modeT > 60 && start) { sfx.start(); loadLevel(0, 'title'); G.player.reset(-100, -100); }
    }
    // particles
    for (const q of G.particles) { q.life--; q.vy += q.g * DT; q.x += q.vx * DT; q.y += q.vy * DT; if (!q.g) q.vx *= 0.94; }
    G.particles = G.particles.filter((q) => q.life > 0);
  }

  // ---------- rendering ----------
  const lerp = (a, b, t) => a + (b - a) * t;

  function drawEnemy(e, a, camX) {
    const x = Math.round(lerp(e.prevX, e.x, a) - camX), y = Math.round(lerp(e.prevY, e.y, a));
    const S = Gfx.sprites;
    if (!e.alive) {
      const k = e.deadT / 24;
      ctx.globalAlpha = 1 - k;
      const spr = e.kind === 'walker' ? S.walker[0] : e.kind === 'hopper' ? S.hopper : S.flyer[0];
      ctx.drawImage(spr, x + (e.w - spr.width) / 2, y + e.h - 3, spr.width, 3);
      ctx.globalAlpha = 1; return;
    }
    if (e.kind === 'walker') {
      const spr = S.walker[Math.floor(e.anim * 6) % 2];
      ctx.save(); ctx.translate(x + e.w / 2, y + e.h); if (e.dir > 0) ctx.scale(-1, 1);
      ctx.drawImage(spr, -7, -12); ctx.restore();
    } else if (e.kind === 'hopper') {
      const air = !e.onGround, sy = air ? 1.2 : 1 - 0.3 * e.squash, sx = air ? 0.85 : 1 + 0.25 * e.squash;
      ctx.save(); ctx.translate(x + e.w / 2, y + e.h); ctx.scale(sx, sy); ctx.drawImage(S.hopper, -7, -12); ctx.restore();
    } else {
      const spr = S.flyer[Math.floor(e.anim * 9) % 2];
      ctx.drawImage(spr, x + e.w / 2 - 8, y + e.h / 2 - 5);
    }
  }

  function drawPlayer(a, camX) {
    const p = G.player;
    if (p.invuln > 0 && Math.floor(p.invuln / 4) % 2 === 0 && !p.dead) return;
    const x = lerp(p.prevX, p.x, a) - camX, y = lerp(p.prevY, p.y, a);
    const S = Gfx.sprites.coyote, set = p.facing > 0 ? S.r : S.l;
    let spr;
    if (p.dead) spr = set.fall[0];
    else if (!p.onGround) spr = p.vy < 0 ? set.jump[0] : set.fall[0];
    else if (Math.abs(p.vx) > 12) spr = set.run[Math.floor(G.runPhase) % 4];
    else spr = set.idle[0];
    ctx.save();
    ctx.translate(Math.round(x + p.w / 2), Math.round(y + p.h));
    ctx.scale(G.sq.sx, G.sq.sy);
    if (G.hit > 0 && G.hit % 4 < 2) ctx.globalAlpha = 0.7;
    ctx.drawImage(spr, -8, -16);
    ctx.restore();
  }

  function drawOverlay(a, camX) {
    const p = G.player;
    if (G.mode !== 'play' && G.mode !== 'dead') return;
    // ghost marks the ledge where you last stood while the coyote window is open
    if (!p.onGround && p.coyote > 0) {
      ctx.strokeStyle = 'rgba(80,240,255,0.9)'; ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(p.leftX - camX) + 0.5, Math.round(p.leftY) + 0.5, P.W - 1, P.H - 1);
    }
    const seg = (x, y, n, val, on, off) => {
      for (let i = 0; i < n; i++) { ctx.fillStyle = i < val ? on : off; ctx.fillRect(x + i * 5, y, 4, 4); }
    };
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(3, 19, 60, 17);
    text(ctx, 'COYOTE', 5, 21, '#bfeaff', 1);
    seg(30, 21, 6, Math.min(6, p.coyote), p.onGround ? '#4ade80' : '#50f0ff', '#2a3a48');
    text(ctx, 'BUFFER', 5, 29, '#ffe9a8', 1);
    seg(30, 29, 6, Math.min(6, p.buffer), '#ffd23a', '#3a3424');
  }

  function drawHUD() {
    ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.fillRect(0, 0, VW, 15);
    Gfx.heart(ctx, 4, 4, '#ff4d6a');
    text(ctx, 'X' + G.lives, 14, 5, '#ffffff', 1);
    Gfx.drawCoin(ctx, 42, 7, 0.0);
    text(ctx, 'X' + G.totalCoins, 48, 5, '#ffe27a', 1);
    textC(ctx, (G.levelIndex + 1) + '-' + G.level.name, VW / 2 + 20, 5, '#ffffff', 1);
    const secs = Math.floor(G.timer);
    text(ctx, Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0'), VW - 28, 5, '#cfe0f0', 1);
  }

  function panel(x, y, w, h) {
    ctx.fillStyle = 'rgba(10,8,24,0.78)'; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#ffd23a'; ctx.fillRect(x, y, w, 1); ctx.fillRect(x, y + h - 1, w, 1); ctx.fillRect(x, y, 1, h); ctx.fillRect(x + w - 1, y, 1, h);
  }
  const blink = () => Math.floor(G.t * 2.2) % 2 === 0;

  function drawScene(a) {
    const camX = Math.round(lerp(G.cam.px, G.cam.x, a));
    const sh = G.shake > 0 ? Math.round((Math.random() - 0.5) * 2 * Math.min(2, G.shake)) : 0;
    ctx.save(); ctx.translate(sh, sh);
    Gfx.drawBackground(ctx, G.bg, camX, G.t);
    ctx.drawImage(G.tiles, camX, 0, VW, VH, 0, 0, VW, VH);
    for (const k of G.checks) Gfx.drawFlag(ctx, Math.round(k.x - camX), k.y, k.on, G.t, false);
    if (G.goal) Gfx.drawFlag(ctx, Math.round(G.goal.x - camX), G.goal.y, true, G.t, true);
    for (const c of G.coins) if (!c.got && c.x - camX > -10 && c.x - camX < VW + 10) Gfx.drawCoin(ctx, Math.round(c.x - camX), c.y, G.t + c.x * 0.02);
    for (const e of G.enemies) drawEnemy(e, a, camX);
    if (G.mode !== 'title') drawPlayer(a, camX);
    for (const q of G.particles) {
      ctx.globalAlpha = Math.min(1, q.life / 12); ctx.fillStyle = q.col;
      ctx.fillRect(Math.round(q.x - camX), Math.round(q.y), q.s, q.s);
    }
    ctx.globalAlpha = 1;
    if (overlayOn) drawOverlay(a, camX);
    ctx.restore();
    if (G.hit > 6) { ctx.fillStyle = 'rgba(255,60,60,0.25)'; ctx.fillRect(0, 0, VW, VH); }
  }

  function render(a) {
    drawScene(a);
    const m = G.mode;
    if (m === 'title') {
      ctx.fillStyle = 'rgba(10,8,24,0.28)'; ctx.fillRect(0, 0, VW, VH);
      const bob = Math.round(Math.sin(G.t * 3) * 2);
      textC(ctx, 'COYOTE  JUMP', VW / 2, 16 + bob, '#ffd23a', 4, '#7a3a10');
      ctx.save(); ctx.translate(292, 28 + bob); ctx.scale(2, 2); ctx.drawImage(Gfx.sprites.coyote.l.idle[0], -8, -16); ctx.restore();
      return;
    }
    drawHUD();
    if (m === 'play' && G.banner > 0) {
      const al = Math.min(1, G.banner / 30);
      ctx.globalAlpha = al; panel(60, 30, 200, 30);
      textC(ctx, 'LEVEL ' + (G.levelIndex + 1) + ': ' + G.level.name, VW / 2, 36, '#ffd23a', 2);
      textC(ctx, G.src.custom ? (G.src.forked_from ? 'FORKED LEVEL' : 'CUSTOM LEVEL') : TIPS[G.levelIndex], VW / 2, 52, '#ffffff', 1);
      ctx.globalAlpha = 1;
    }
    if (m === 'clear') {
      panel(70, 44, 180, 90);
      textC(ctx, 'LEVEL CLEAR!', VW / 2, 52, '#ffd23a', 3, '#7a3a10');
      textC(ctx, 'COINS ' + G.levelCoins + '/' + G.level.coins.length, VW / 2, 80, '#ffffff', 1);
      textC(ctx, 'TIME ' + G.timer.toFixed(1) + 'S', VW / 2, 90, '#cfe0f0', 1);
      textC(ctx, 'LIVES X' + G.lives, VW / 2, 100, '#ff9aa8', 1);
      if (G.modeT > 50 && blink()) textC(ctx, isTouch ? 'TAP FOR NEXT LEVEL' : 'ENTER: NEXT LEVEL', VW / 2, 116, '#4ade80', 1);
    } else if (m === 'over') {
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(0, 0, VW, VH);
      panel(70, 56, 180, 70);
      textC(ctx, 'GAME OVER', VW / 2, 66, '#ff5a5a', 3, '#400');
      textC(ctx, 'OUT OF LIVES', VW / 2, 92, '#ffffff', 1);
      if (G.modeT > 40 && blink()) textC(ctx, isTouch ? 'TAP TO RETRY LEVEL' : 'ENTER: RETRY LEVEL', VW / 2, 106, '#4ade80', 1);
    } else if (m === 'win') {
      ctx.fillStyle = 'rgba(10,8,24,0.55)'; ctx.fillRect(0, 0, VW, VH);
      panel(46, 34, 228, 112);
      textC(ctx, 'YOU WIN!', VW / 2, 42, '#ffd23a', 5, '#7a3a10');
      textC(ctx, (G.src.custom ? 'CUSTOM LEVEL CLEARED' : 'ALL ' + G.src.count + ' LEVELS CLEARED'), VW / 2, 76, '#ffffff', 1);
      textC(ctx, 'COINS ' + G.totalCoins + '   LIVES LOST ' + G.deaths, VW / 2, 88, '#ffe27a', 1);
      textC(ctx, 'COYOTE JUMPS ' + G.stats.coyoteJumps + '   BUFFERED ' + G.stats.bufferedJumps, VW / 2, 98, '#bfeaff', 1);
      textC(ctx, 'THANKS FOR PLAYING', VW / 2, 112, '#cfe0f0', 1);
      if (G.modeT > 60 && blink()) textC(ctx, isTouch ? 'TAP FOR TITLE' : 'ENTER: TITLE', VW / 2, 128, '#4ade80', 1);
    }
    if (paused) {
      ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, 0, VW, VH);
      textC(ctx, 'PAUSED', VW / 2, 80, '#ffffff', 4, '#000');
      textC(ctx, 'PRESS P OR TAP', VW / 2, 108, '#cfe0f0', 1);
    }
  }

  // ---------- loop: fixed timestep + interpolated render ----------
  loadLevel(0, 'title'); G.player.reset(-100, -100);
  syncShell();
  let last = performance.now(), acc = 0;
  function frame(now) {
    syncShell();
    acc += Math.min(0.25, (now - last) / 1000); last = now;
    while (acc >= DT) { step(); acc -= DT; }
    render(paused ? 1 : acc / DT);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function setSource(src, autoplay) {
    G.src = src; G.stats = { coyoteJumps: 0, bufferedJumps: 0 };
    loadLevel(0, 'title'); G.player.reset(-100, -100);
    if (autoplay) { sfx.start(); startRun(); }
  }
  function safeName(s) { return String(s == null ? 'CUSTOM' : s).replace(/[^A-Za-z0-9 !?.'-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20).toUpperCase() || 'CUSTOM'; }
  function safeText(s, n) { return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n || 200); }
  window.Game = {
    useBuiltIn(autoplay) { setSource(Levels, autoplay); },
    useCustom(spec, autoplay, meta) {
      meta = meta || {};
      setSource({
        count: 1, custom: true,
        name: safeName(meta.name || spec.name),
        prompt: safeText(meta.prompt, 200),
        id: meta.id || '',
        forked_from: meta.forked_from || '',
        parent_name: safeName(meta.parent_name || '').replace(/^CUSTOM$/, '') || safeText(meta.parent_name, 20),
        create: () => Levels.compile(spec),
      }, autoplay);
    },
    get mode() { return G.mode; },
    fit,
    get custom() { return !!G.src.custom; },
    get meta() { return G.src.custom ? { id: G.src.id || '', name: G.src.name, prompt: G.src.prompt || '', forked_from: G.src.forked_from || '', parent_name: G.src.parent_name || '' } : null; },
  };
  window.__game = { G, step, loadLevel, Core, readInput, get paused() { return paused; }, setPaused, resumePlay };
})();
