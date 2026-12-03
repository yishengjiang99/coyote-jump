// Test helpers: scripted player runs on tiny worlds.
const Core = require('../src/core.js');
const { T } = Core;

// Left floor (top row hl), a gap, right floor (top row hr). 14 rows.
function gapWorld(gapCols, hl, hr) {
  const total = 12 + gapCols + 12, rows = [];
  for (let r = 0; r < 14; r++) {
    let s = '';
    for (let c = 0; c < total; c++) {
      const left = c < 12, right = c >= 12 + gapCols;
      s += (left && r >= hl) || (right && r >= hr) ? '#' : '.';
    }
    rows.push(s);
  }
  return Core.worldFromRows(rows);
}

// Run right at full speed and press jump `delay` ticks after the player first leaves the
// ledge (delay >= 1). Jump is held. Returns true if the player lands on the far side.
function crossGap(gapCols, hl, hr, delay) {
  const world = gapWorld(gapCols, hl, hr);
  const p = new Core.Player(20, hl * T - Core.P.H);
  const far = (12 + gapCols) * T;
  let airTicks = 0, jumped = false;
  for (let i = 0; i < 600; i++) {
    const press = !jumped && !p.onGround && airTicks === delay;
    const ev = p.update({ left: false, right: true, jumpHeld: true, jumpPressed: press }, world);
    if (ev.jumped) jumped = true;
    if (!p.onGround && !jumped) airTicks++;
    if (p.y > 14 * T) return false;
    if (jumped && p.onGround && p.x + p.w > far) return true;
    if (jumped && p.onGround && p.x < far - 4 * T && p.x > 12 * T) return false;
  }
  return false;
}
module.exports = { gapWorld, crossGap };
