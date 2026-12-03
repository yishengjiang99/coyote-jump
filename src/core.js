/* Core game logic: physics, collision, enemies. No DOM, runs in browser and node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const T = 16;          // tile size in px
  const DT = 1 / 60;     // fixed timestep
  const EPS = 1e-4;
  const TILE = { EMPTY: 0, SOLID: 1, ONEWAY: 2, SPIKE: 3 };

  // Player tuning. Timers are counted in whole ticks so they are deterministic.
  const P = {
    W: 10, H: 14,
    COYOTE_TICKS: 6,   // 6 ticks * 16.7 ms = 100 ms
    BUFFER_TICKS: 6,   // 100 ms
    MAX_RUN: 110,
    ACCEL: 1100, TURN: 2200, FRICTION: 1500,
    AIR_ACCEL: 800, AIR_FRICTION: 250,
    JUMP_V: 330,
    GRAV_UP: 1000, GRAV_DOWN: 1400,
    HANG_V: 50, HANG_MULT: 0.55,
    JUMP_CUT: 150,     // releasing jump early caps upward speed to this
    MAX_FALL: 420,
  };

  function approach(v, target, step) {
    if (v < target) return Math.min(v + step, target);
    return Math.max(v - step, target);
  }

  function makeWorld(w, h, tiles) {
    return {
      w, h, tiles,
      tileAt(c, r) {
        if (c < 0 || c >= w) return TILE.SOLID;   // invisible side walls
        if (r < 0) return TILE.EMPTY;             // open sky
        if (r >= h) return TILE.EMPTY;            // pit
        return tiles[r * w + c];
      },
    };
  }

  // Build a world from ASCII rows: '#' solid, '=' one-way, '^' spike, anything else empty.
  function worldFromRows(rows) {
    const h = rows.length, w = rows[0].length, tiles = new Uint8Array(w * h);
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const ch = rows[r][c];
      tiles[r * w + c] = ch === '#' ? 1 : ch === '=' ? 2 : ch === '^' ? 3 : 0;
    }
    return makeWorld(w, h, tiles);
  }

  // Axis-separated AABB movement. Returns 1/-1 when blocked in that direction, else 0.
  function moveX(b, dx, world) {
    if (!dx) return 0;
    b.x += dx;
    const r0 = Math.floor(b.y / T), r1 = Math.floor((b.y + b.h - EPS) / T);
    if (dx > 0) {
      const c = Math.floor((b.x + b.w - EPS) / T);
      for (let r = r0; r <= r1; r++) if (world.tileAt(c, r) === TILE.SOLID) { b.x = c * T - b.w; return 1; }
    } else {
      const c = Math.floor(b.x / T);
      for (let r = r0; r <= r1; r++) if (world.tileAt(c, r) === TILE.SOLID) { b.x = (c + 1) * T; return -1; }
    }
    return 0;
  }

  function moveY(b, dy, world) {
    if (!dy) return 0;
    const prevBottom = b.y + b.h;
    b.y += dy;
    const c0 = Math.floor(b.x / T), c1 = Math.floor((b.x + b.w - EPS) / T);
    if (dy > 0) {
      const r = Math.floor((b.y + b.h - EPS) / T);
      for (let c = c0; c <= c1; c++) {
        const t = world.tileAt(c, r);
        if (t === TILE.SOLID || (t === TILE.ONEWAY && prevBottom <= r * T + EPS)) { b.y = r * T - b.h; return 1; }
      }
    } else {
      const r = Math.floor(b.y / T);
      for (let c = c0; c <= c1; c++) if (world.tileAt(c, r) === TILE.SOLID) { b.y = (r + 1) * T; return -1; }
    }
    return 0;
  }

  function supported(world, px, py) { // is there floor under point (px, py)?
    const t = world.tileAt(Math.floor(px / T), Math.floor(py / T));
    return t === TILE.SOLID || t === TILE.ONEWAY;
  }

  class Player {
    constructor(x, y) { this.w = P.W; this.h = P.H; this.reset(x, y); }
    reset(x, y) {
      this.x = x; this.y = y; this.prevX = x; this.prevY = y;
      this.vx = 0; this.vy = 0;
      this.onGround = false; this.jumping = false;
      this.coyote = 0; this.buffer = 0; this.stun = 0; this.invuln = 0;
      this.facing = 1; this.dead = false;
      this.leftX = x; this.leftY = y;   // where we last stood (for the debug overlay)
    }
    // inp: {left, right, jumpHeld, jumpPressed}. Returns an events object.
    update(inp, world) {
      const ev = { jumped: false, coyoteJump: false, bufferedJump: false, landed: false, impact: 0, bumped: false };
      this.prevX = this.x; this.prevY = this.y;

      // Timers. Grounded refills coyote; airborne counts it down. Jump press refills the buffer.
      if (this.onGround) { this.coyote = P.COYOTE_TICKS + 1; this.leftX = this.x; this.leftY = this.y; }
      else if (this.coyote > 0) this.coyote--;
      if (inp.jumpPressed) this.buffer = P.BUFFER_TICKS + 1;
      else if (this.buffer > 0) this.buffer--;
      if (this.stun > 0) this.stun--;
      if (this.invuln > 0) this.invuln--;

      // Jump: a buffered press meets a coyote window. Jumping consumes both, so no double jump.
      if (this.buffer > 0 && this.coyote > 0) {
        ev.jumped = true;
        ev.coyoteJump = !this.onGround;
        ev.bufferedJump = !inp.jumpPressed;
        this.vy = -P.JUMP_V;
        this.coyote = 0; this.buffer = 0;
        this.onGround = false; this.jumping = true;
      }

      // Horizontal
      const ax = this.stun > 0 ? 0 : (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
      if (ax !== 0) {
        const turning = this.vx * ax < 0;
        const a = this.onGround ? (turning ? P.TURN : P.ACCEL) : P.AIR_ACCEL;
        this.vx = approach(this.vx, ax * P.MAX_RUN, a * DT);
        this.facing = ax;
      } else {
        this.vx = approach(this.vx, 0, (this.onGround ? P.FRICTION : P.AIR_FRICTION) * DT);
      }

      // Vertical: variable jump height (release early = short hop), light apex hang.
      if (this.vy < 0 && !inp.jumpHeld && this.jumping && this.vy < -P.JUMP_CUT) this.vy = -P.JUMP_CUT;
      let g = this.vy < 0 ? P.GRAV_UP : P.GRAV_DOWN;
      if (!this.onGround && inp.jumpHeld && Math.abs(this.vy) < P.HANG_V) g *= P.HANG_MULT;
      this.vy = Math.min(this.vy + g * DT, P.MAX_FALL);

      const wasGround = this.onGround, preVy = this.vy;
      if (moveX(this, this.vx * DT, world)) this.vx = 0;
      const ry = moveY(this, this.vy * DT, world);
      this.onGround = ry === 1;
      if (ry === 1) { this.vy = 0; this.jumping = false; }
      else if (ry === -1) { this.vy = 0; ev.bumped = true; }
      if (this.vy >= 0) this.jumping = false;
      if (!wasGround && this.onGround) { ev.landed = true; ev.impact = preVy; }
      return ev;
    }
    // Bounce off an enemy. Clears coyote so a stomp can never grant a second jump.
    bounce(held) { this.vy = held ? -290 : -200; this.onGround = false; this.coyote = 0; this.jumping = false; }
    hurt(dir) {
      this.vx = dir * 130; this.vy = -190; this.onGround = false; this.coyote = 0; this.jumping = false;
      this.stun = 14; this.invuln = 90;
    }
  }

  // ---------- Enemies ----------
  const GRAV = 1100;

  class Enemy {
    constructor(kind, x, y, w, h) {
      this.kind = kind; this.x = x; this.y = y; this.w = w; this.h = h;
      this.prevX = x; this.prevY = y; this.vx = 0; this.vy = 0;
      this.alive = true; this.deadT = 0; this.dir = -1; this.onGround = false; this.anim = 0;
    }
    kill() { this.alive = false; this.deadT = 0; }
    save() { this.prevX = this.x; this.prevY = this.y; }
  }

  class Walker extends Enemy {
    constructor(cx, bottom) { super('walker', cx - 6, bottom - 10, 12, 10); this.speed = 28; }
    update(world) {
      this.save(); this.anim += DT;
      this.vy = Math.min(this.vy + GRAV * DT, 400);
      if (this.onGround) {
        // turn at ledges before stepping off
        const lead = this.dir > 0 ? this.x + this.w : this.x;
        if (!supported(world, lead + this.dir * 2, this.y + this.h + 2)) this.dir = -this.dir;
      }
      if (moveX(this, this.dir * this.speed * DT, world)) this.dir = -this.dir;
      const ry = moveY(this, this.vy * DT, world);
      this.onGround = ry === 1; if (ry) this.vy = 0;
    }
  }

  class Hopper extends Enemy {
    constructor(cx, bottom) { super('hopper', cx - 6, bottom - 10, 12, 10); this.timer = 0.6 + (cx % 7) * 0.07; this.squash = 0; }
    update(world, player) {
      this.save(); this.anim += DT;
      this.vy = Math.min(this.vy + GRAV * DT, 400);
      if (this.onGround) {
        this.vx = 0;
        this.timer -= DT;
        if (this.timer <= 0) {
          if (player && Math.abs(player.x - this.x) < 110) this.dir = player.x > this.x ? 1 : -1;
          // don't hop into a pit: look for floor where we'd land
          const landX = this.x + this.w / 2 + this.dir * 26;
          let ok = false;
          for (let r = Math.floor((this.y + this.h) / T); r < Math.floor((this.y + this.h) / T) + 4; r++)
            if (supported(world, landX, r * T + 1)) { ok = true; break; }
          if (!ok) this.dir = -this.dir;
          this.vy = -250; this.vx = this.dir * 48; this.timer = 1.0 + Math.random() * 0.4; this.onGround = false;
        }
      }
      if (moveX(this, this.vx * DT, world)) { this.vx = 0; this.dir = -this.dir; }
      const ry = moveY(this, this.vy * DT, world);
      const was = this.onGround;
      this.onGround = ry === 1; if (ry) this.vy = 0;
      this.squash = this.onGround ? Math.max(0, this.squash - 0.1) : 0;
      if (!was && this.onGround) this.squash = 1;
    }
  }

  class Flyer extends Enemy {
    constructor(cx, cy, range, amp) {
      super('flyer', cx - 7, cy - 4, 14, 8);
      this.cx = cx; this.cy = cy; this.range = range || 40; this.amp = amp || 12; this.phase = (cx % 13) * 0.5;
    }
    update() {
      this.save(); this.anim += DT; this.phase += DT;
      const px = Math.sin(this.phase * 0.8) * this.range;
      this.x = this.cx + px - this.w / 2;
      this.y = this.cy + Math.sin(this.phase * 2.4) * this.amp - this.h / 2;
      this.dir = Math.cos(this.phase * 0.8) >= 0 ? 1 : -1;
    }
  }

  function overlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  return { T, DT, TILE, P, GRAV, makeWorld, worldFromRows, moveX, moveY, supported, Player, Walker, Hopper, Flyer, overlap };
});
