/* Pixel-art drawing, all in code: font, sprites, tiles, parallax backgrounds. */
(function () {
  'use strict';
  const T = 16, VW = 320, VH = 192;

  function mk(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

  // ---------- 3x5 bitmap font ----------
  const FONT = {
    A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111',
    F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010',
    K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010',
    P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
    U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010',
    Z: '111001010100111',
    0: '111101101101111', 1: '010110010010111', 2: '110001010100111', 3: '110001010001110', 4: '101101111001001',
    5: '111100110001110', 6: '011100111101111', 7: '111001010010010', 8: '111101111101111', 9: '111101111001110',
    '.': '000000000000010', ',': '000000000010100', '!': '010010010000010', '?': '110001010000010', ':': '000010000010000',
    '-': '000000111000000', '+': '000010111010000', '/': '001001010100100', '(': '010100100100010', ')': '010001001001010',
    "'": '010010000000000', '=': '000111000111000', '<': '001010100010001', '>': '100010001010100',
    '%': '101001010100101', '*': '000101010101000', '_': '000000000000111', ' ': '000000000000000',
  };
  function textWidth(s, scale = 1) { return (s.length * 4 - 1) * scale; }
  function text(ctx, s, x, y, color, scale = 1, shadow) {
    s = String(s).toUpperCase();
    const draw = (ox, oy, col) => {
      ctx.fillStyle = col;
      for (let i = 0; i < s.length; i++) {
        const g = FONT[s[i]] || FONT['?'];
        for (let k = 0; k < 15; k++) if (g[k] === '1') ctx.fillRect(x + ox + (i * 4 + (k % 3)) * scale, y + oy + Math.floor(k / 3) * scale, scale, scale);
      }
    };
    if (shadow) draw(scale, scale, shadow);
    draw(0, 0, color);
  }
  function textC(ctx, s, cx, y, color, scale, shadow) { text(ctx, s, Math.round(cx - textWidth(s, scale || 1) / 2), y, color, scale, shadow); }

  // ---------- sprites ----------
  const C = { o: '#2a1810', t: '#d98a43', d: '#a85f2a', c: '#f6e0b5', k: '#14090a', p: '#e89a8a', w: '#ffffff' };

  // Draw rects with a 1px outline: outline pass first (expanded), then fill pass.
  function blob(g, parts, fill, line) {
    g.fillStyle = line;
    for (const r of parts) g.fillRect(r[0] - 1, r[1] - 1, r[2] + 2, r[3] + 2);
    g.fillStyle = fill;
    for (const r of parts) g.fillRect(r[0], r[1], r[2], r[3]);
  }

  // Coyote player frames, 16x16, facing right, feet at the bottom row.
  function coyoteFrame(kind, f) {
    const cv = mk(16, 16), g = cv.getContext('2d');
    let back, front, bob = 0;
    if (kind === 'idle') { back = [4, 12]; front = [9, 12]; if (f === 1) bob = 0; }
    else if (kind === 'run') {
      const s = [[[3, 12, 3], [10, 12, 3]], [[5, 12, 3], [8, 12, 3]], [[7, 11, 3], [6, 12, 3]], [[5, 12, 3], [8, 12, 3]]][f % 4];
      back = s[0]; front = s[1]; bob = f % 2 === 0 ? 0 : 0;
    } else if (kind === 'jump') { back = [2, 11, 2]; front = [10, 11, 2]; }
    else { back = [4, 11, 2]; front = [9, 11, 2]; }  // fall
    const legH = kind === 'jump' || kind === 'fall' ? 2 : 3;
    const body = [[3, 7, 8, 5], [9, 3, 5, 5], [13, 5, 2, 3], [9, 1, 2, 3], [12, 1, 2, 3], [1, kind === 'jump' ? 4 : 5, 3, 6]];
    const legs = [[back[0], back[1], 2, legH], [front[0], front[1], 2, legH]];
    blob(g, body.concat(legs), C.t, C.o);
    g.fillStyle = C.d; g.fillRect(3, 7, 8, 1); g.fillRect(1, 7, 3, 3); g.fillRect(back[0], back[1], 2, legH);
    g.fillStyle = C.c; g.fillRect(5, 10, 5, 2); g.fillRect(12, 6, 3, 2); g.fillRect(1, kind === 'jump' ? 4 : 5, 2, 2);
    g.fillStyle = C.p; g.fillRect(10, 2, 1, 1); g.fillRect(13, 2, 1, 1);
    g.fillStyle = C.k; g.fillRect(12, 4, 1, 1); g.fillRect(14, 5, 1, 1);
    g.fillStyle = C.w; g.fillRect(11, 4, 1, 1);
    return cv;
  }

  function flip(cv) { const o = mk(cv.width, cv.height), g = o.getContext('2d'); g.translate(cv.width, 0); g.scale(-1, 1); g.drawImage(cv, 0, 0); return o; }

  function walkerFrame(f) {
    const cv = mk(14, 12), g = cv.getContext('2d');
    blob(g, [[1, 2, 12, 6], [3, 1, 8, 1], [2, 8, 10, 1]], '#d6454a', '#2b0f18');
    blob(g, [[2, 9 + (f ? 0 : 0), 3, 2], [9, 9, 3, 2]], '#4a2430', '#2b0f18');
    if (f) { g.clearRect(0, 9, 14, 3); blob(g, [[3, 9, 3, 2], [8, 9, 3, 2]], '#4a2430', '#2b0f18'); }
    g.fillStyle = '#a82f3b'; g.fillRect(2, 7, 10, 1);
    g.fillStyle = '#ff7f7a'; g.fillRect(4, 2, 3, 1);
    g.fillStyle = '#fff'; g.fillRect(3, 4, 3, 3); g.fillRect(8, 4, 3, 3);
    g.fillStyle = '#14090a'; g.fillRect(5, 5, 1, 2); g.fillRect(8, 5, 1, 2);
    g.fillRect(3, 3, 1, 1); g.fillRect(4, 3, 2, 1); g.fillRect(8, 3, 2, 1); g.fillRect(10, 3, 1, 1);
    return cv;
  }

  function hopperFrame() {
    const cv = mk(14, 12), g = cv.getContext('2d');
    blob(g, [[2, 3, 10, 8], [3, 2, 8, 1], [4, 1, 2, 2], [8, 1, 2, 2]], '#4fb8e8', '#0f2a40');
    g.fillStyle = '#2f86bd'; g.fillRect(2, 9, 10, 2);
    g.fillStyle = '#a8e4ff'; g.fillRect(4, 3, 3, 1);
    g.fillStyle = '#fff'; g.fillRect(4, 1, 2, 2); g.fillRect(8, 1, 2, 2);
    g.fillStyle = '#14090a'; g.fillRect(5, 2, 1, 1); g.fillRect(9, 2, 1, 1);
    g.fillRect(5, 7, 4, 1);
    return cv;
  }

  function flyerFrame(f) {
    const cv = mk(16, 10), g = cv.getContext('2d');
    const wing = f ? [[0, 1, 4, 3], [1, 0, 3, 1], [12, 1, 4, 3], [12, 0, 3, 1]] : [[0, 4, 4, 3], [1, 6, 3, 2], [12, 4, 4, 3], [12, 6, 3, 2]];
    blob(g, wing.concat([[4, 2, 8, 6], [5, 1, 2, 1], [9, 1, 2, 1]]), '#6a45a8', '#1a0f2e');
    g.fillStyle = '#4a2f80'; g.fillRect(4, 6, 8, 2);
    g.fillStyle = '#ff5a5a'; g.fillRect(5, 3, 2, 2); g.fillRect(9, 3, 2, 2);
    g.fillStyle = '#fff'; g.fillRect(6, 6, 1, 1); g.fillRect(9, 6, 1, 1);
    return cv;
  }

  // ---------- tiles ----------
  function hash(c, r, n) { let h = (c * 374761393 + r * 668265263 + n * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }

  function drawTile(g, th, type, c, r, x, y, above, below) {
    if (type === 1) {
      g.fillStyle = th.dirt; g.fillRect(x, y, T, T);
      for (let i = 0; i < 5; i++) {
        const px = Math.floor(hash(c, r, i) * 14) + 1, py = Math.floor(hash(c, r, i + 9) * 14) + 1;
        g.fillStyle = hash(c, r, i + 20) > 0.5 ? th.dirtDk : th.stone; g.fillRect(x + px, y + py, 2, 1);
      }
      if (!below) { g.fillStyle = th.dirtDk; g.fillRect(x, y + T - 2, T, 2); }
      if (!above) {
        g.fillStyle = th.grass; g.fillRect(x, y, T, 5);
        g.fillStyle = th.grassHi; g.fillRect(x, y, T, 1);
        g.fillStyle = th.grass;
        for (let i = 0; i < 4; i++) { const px = Math.floor(hash(c, r, i + 40) * 15); g.fillRect(x + px, y + 5, 1, 2 + Math.floor(hash(c, r, i + 50) * 2)); }
        g.fillStyle = th.dirtDk; g.fillRect(x, y + 4, T, 1);
        g.fillStyle = th.grass; for (let i = 0; i < T; i += 4) g.fillRect(x + i, y + 4, 2, 1);
      }
    } else if (type === 2) {
      g.fillStyle = '#2a1810'; g.fillRect(x, y, T, 7);
      g.fillStyle = '#c98a4e'; g.fillRect(x, y + 1, T, 5);
      g.fillStyle = '#e8b27a'; g.fillRect(x, y + 1, T, 1);
      g.fillStyle = '#8a5a30'; g.fillRect(x, y + 5, T, 1); g.fillRect(x + 7, y + 1, 1, 5);
      g.fillStyle = '#2a1810'; g.fillRect(x + 2, y + 3, 1, 1); g.fillRect(x + 13, y + 3, 1, 1);
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x + 2, y + 7, T - 4, 1);
    } else if (type === 3) {
      for (let i = 0; i < 2; i++) {
        const bx = x + i * 8;
        g.fillStyle = '#2a2f3a'; g.fillRect(bx, y + 15, 8, 1);
        g.fillStyle = '#c9d2e0';
        for (let k = 0; k < 7; k++) { const w = Math.max(1, 8 - k * 1.2 | 0); g.fillRect(bx + 4 - (w >> 1), y + 15 - k, w, 1); }
        g.fillStyle = '#ffffff'; g.fillRect(bx + 3, y + 10, 1, 4);
        g.fillStyle = '#7d8798'; g.fillRect(bx + 5, y + 12, 1, 3);
      }
    }
  }

  function tileLayer(L) {
    const cv = mk(L.w * T, VH), g = cv.getContext('2d');
    const at = (c, r) => (c < 0 || c >= L.w || r < 0 || r >= L.h) ? (r >= L.h ? 1 : 0) : L.tiles[r * L.w + c];
    for (let r = 0; r < L.h; r++) for (let c = 0; c < L.w; c++) {
      const t = L.tiles[r * L.w + c];
      if (t) drawTile(g, L.theme, t, c, r, c * T, r * T, at(c, r - 1) === 1, at(c, r + 1) === 1);
    }
    return cv;
  }

  // ---------- parallax ----------
  function skyLayer(th) {
    const cv = mk(VW, VH), g = cv.getContext('2d');
    const n = th.sky.length, bh = Math.ceil(VH / n);
    th.sky.forEach((col, i) => { g.fillStyle = col; g.fillRect(0, i * bh, VW, bh); });
    // dithered band edges
    for (let i = 1; i < n; i++) {
      g.fillStyle = th.sky[i];
      for (let x = 0; x < VW; x += 2) g.fillRect(x + (x / 2 % 2), i * bh - 2, 1, 1);
      g.fillStyle = th.sky[i - 1];
      for (let x = 0; x < VW; x += 2) g.fillRect(x + ((x / 2 + 1) % 2), i * bh + 1, 1, 1);
    }
    // sun / moon
    const sx = 250, sy = 44, R = 15;
    g.fillStyle = th.sun;
    for (let y = -R; y <= R; y++) { const w = Math.floor(Math.sqrt(R * R - y * y)); g.fillRect(sx - w, sy + y, w * 2 + 1, 1); }
    if (th.stars) {
      for (let i = 0; i < 40; i++) { g.fillStyle = hash(i, 1, 2) > 0.7 ? '#ffffff' : '#9ec4e8'; g.fillRect(Math.floor(hash(i, 3, 4) * VW), Math.floor(hash(i, 5, 6) * 100), 1, 1); }
    }
    return cv;
  }

  function ridgeLayer(color, hiColor, base, amp, k1, k2, seed, W = 512) {
    const cv = mk(W, VH), g = cv.getContext('2d');
    for (let x = 0; x < W; x++) {
      const a = Math.sin(2 * Math.PI * k1 * x / W + seed) * amp + Math.sin(2 * Math.PI * k2 * x / W + seed * 2.3) * amp * 0.45;
      const h = Math.round((base + a) / 3) * 3;
      g.fillStyle = color; g.fillRect(x, VH - h, 1, h);
      g.fillStyle = hiColor; g.fillRect(x, VH - h, 1, 1);
    }
    return cv;
  }

  function cloudSprite() {
    const cv = mk(40, 16), g = cv.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(8, 4, 10, 3); g.fillRect(4, 7, 28, 4); g.fillRect(14, 1, 12, 6); g.fillRect(22, 4, 12, 4);
    g.fillStyle = 'rgba(160,190,230,0.55)'; g.fillRect(4, 10, 28, 1); g.fillRect(8, 11, 20, 1);
    return cv;
  }

  function makeBackground(th) {
    const bg = { sky: skyLayer(th), far: ridgeLayer(th.far, 'rgba(255,255,255,0.18)', 78, 26, 2, 5, 0.7), mid: ridgeLayer(th.mid, 'rgba(255,255,255,0.14)', 46, 16, 3, 7, 2.1, 384), cloud: th.clouds ? cloudSprite() : null, th };
    return bg;
  }
  function drawBackground(g, bg, camX, time) {
    g.drawImage(bg.sky, 0, 0);
    if (bg.cloud) {
      g.globalAlpha = 0.9;
      for (let i = 0; i < 5; i++) {
        const span = 420, x = ((i * 130 - camX * 0.12 - time * (3 + i)) % span + span) % span - 50;
        g.drawImage(bg.cloud, Math.round(x), 12 + (i * 37) % 60);
      }
      g.globalAlpha = 1;
    }
    for (const [layer, f, W] of [[bg.far, 0.2, 512], [bg.mid, 0.45, 384]]) {
      const off = Math.floor(camX * f) % W;
      g.drawImage(layer, -off, 0); g.drawImage(layer, W - off, 0);
      if (W - off < VW) g.drawImage(layer, 2 * W - off, 0);
    }
  }

  // ---------- items ----------
  function drawCoin(g, x, y, t) {
    const sw = Math.abs(Math.cos(t * 5)), w = Math.max(1, Math.round(8 * sw)), bob = Math.round(Math.sin(t * 3) * 1);
    const px = Math.round(x - w / 2), py = Math.round(y - 4 + bob);
    g.fillStyle = '#7a4a10'; g.fillRect(px - 1, py, w + 2, 8); g.fillRect(px, py - 1, w, 10);
    g.fillStyle = '#ffd23a'; g.fillRect(px, py, w, 8);
    if (w > 3) { g.fillStyle = '#fff2a0'; g.fillRect(px + 1, py + 1, 1, 5); g.fillStyle = '#e0a020'; g.fillRect(px + w - 2, py + 2, 1, 5); }
  }

  function drawFlag(g, x, y, active, t, big) {
    const hgt = big ? 40 : 24;
    g.fillStyle = '#2a1810'; g.fillRect(x - 1, y - hgt - 1, 4, hgt + 1);
    g.fillStyle = '#d8dde6'; g.fillRect(x, y - hgt, 2, hgt);
    g.fillStyle = '#ffd23a'; g.fillRect(x - 1, y - hgt - 3, 4, 3);
    const wave = Math.round(Math.sin(t * 6) * 1);
    const col = big ? '#ffffff' : (active ? '#4ade80' : '#c94a4a');
    const fw = big ? 16 : 11, fh = big ? 12 : 8, fy = y - hgt + 2;
    g.fillStyle = '#2a1810'; g.fillRect(x + 2, fy - 1, fw + 1, fh + 2);
    g.fillStyle = col; g.fillRect(x + 2, fy, fw, fh);
    if (big) { g.fillStyle = '#14090a'; for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) if ((i + j) % 2 === 0) g.fillRect(x + 2 + i * 4, fy + j * 4, 4, 4); }
    else { g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(x + 2, fy + fh - 2 + wave, fw, 2); }
    g.fillStyle = '#2a1810'; g.fillRect(x - 3, y - 3, 8, 3);
  }

  function heart(g, x, y, col) {
    g.fillStyle = '#2a0f18';
    g.fillRect(x, y + 1, 7, 3); g.fillRect(x + 1, y, 2, 1); g.fillRect(x + 4, y, 2, 1); g.fillRect(x + 1, y + 4, 5, 1); g.fillRect(x + 2, y + 5, 3, 1); g.fillRect(x + 3, y + 6, 1, 1);
    g.fillStyle = col;
    g.fillRect(x + 1, y + 1, 5, 3); g.fillRect(x + 1, y + 1, 2, 1); g.fillRect(x + 4, y + 1, 2, 1); g.fillRect(x + 2, y + 4, 3, 1); g.fillRect(x + 3, y + 5, 1, 1);
    g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillRect(x + 2, y + 1, 1, 1);
  }

  const sprites = {};
  function build() {
    const k = {};
    ['idle', 'jump', 'fall'].forEach((n) => { k[n] = [coyoteFrame(n, 0)]; });
    k.run = [0, 1, 2, 3].map((f) => coyoteFrame('run', f));
    sprites.coyote = { r: k, l: {} };
    for (const n in k) sprites.coyote.l[n] = k[n].map(flip);
    sprites.walker = [0, 1].map(walkerFrame);
    sprites.walkerL = sprites.walker;
    sprites.hopper = hopperFrame();
    sprites.flyer = [flyerFrame(0), flyerFrame(1)];
  }
  build();

  window.Gfx = { T, VW, VH, mk, text, textC, textWidth, sprites, tileLayer, makeBackground, drawBackground, drawCoin, drawFlag, heart, hash };
})();
