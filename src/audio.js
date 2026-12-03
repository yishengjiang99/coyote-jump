/* Synthesized WebAudio: sound effects and a light chiptune loop. No audio files. */
(function () {
  'use strict';
  let ctx = null, master = null, sfxBus = null, musBus = null, noiseBuf = null;
  let muted = false, musicOn = false, timer = null, step = 0, nextT = 0;
  try { muted = localStorage.getItem('coyote-muted') === '1'; } catch (e) {}

  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = muted ? 0 : 0.6;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp); comp.connect(ctx.destination);
    sfxBus = ctx.createGain(); sfxBus.gain.value = 0.9; sfxBus.connect(master);
    musBus = ctx.createGain(); musBus.gain.value = 0.5; musBus.connect(master);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    startMusic();
  }

  function tone(o) {
    if (!ctx) return;
    const t0 = ctx.currentTime + (o.delay || 0);
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = o.type || 'square';
    osc.frequency.setValueAtTime(o.f, t0);
    if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t0 + o.dur);
    const vol = o.vol == null ? 0.2 : o.vol;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    osc.connect(g); g.connect(o.bus || sfxBus);
    osc.start(t0); osc.stop(t0 + o.dur + 0.02);
  }

  function noise(o) {
    if (!ctx) return;
    const t0 = ctx.currentTime + (o.delay || 0);
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = o.filter || 'lowpass';
    f.frequency.setValueAtTime(o.f, t0);
    if (o.f2) f.frequency.exponentialRampToValueAtTime(o.f2, t0 + o.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(o.vol == null ? 0.2 : o.vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    src.connect(f); f.connect(g); g.connect(o.bus || sfxBus);
    src.start(t0, Math.random() * 0.5); src.stop(t0 + o.dur + 0.02);
  }

  const arp = (notes, step, o) => notes.forEach((f, i) => tone(Object.assign({ f, delay: i * step }, o)));

  const sfx = {
    jump() { tone({ f: 260, f2: 640, dur: 0.15, vol: 0.16 }); },
    coyoteJump() { tone({ f: 330, f2: 760, dur: 0.15, vol: 0.16 }); tone({ f: 1500, f2: 900, dur: 0.04, vol: 0.05, type: 'triangle' }); },
    land(impact) {
      const k = Math.min(1, impact / 380);
      noise({ f: 1200, f2: 180, dur: 0.09, vol: 0.06 + 0.18 * k });
      tone({ f: 130, f2: 55, dur: 0.09, vol: 0.12 * (0.4 + k), type: 'sine' });
    },
    coin() { tone({ f: 988, dur: 0.06, vol: 0.13 }); tone({ f: 1319, dur: 0.2, vol: 0.13, delay: 0.06 }); },
    stomp() { tone({ f: 320, f2: 70, dur: 0.14, vol: 0.2 }); noise({ f: 2500, f2: 300, dur: 0.07, vol: 0.12 }); },
    hurt() { tone({ f: 420, f2: 70, dur: 0.32, vol: 0.2, type: 'sawtooth' }); noise({ f: 1800, f2: 200, dur: 0.2, vol: 0.14 }); },
    die() { arp([392, 330, 262, 196, 147, 98], 0.09, { dur: 0.14, vol: 0.16, type: 'square' }); },
    checkpoint() { arp([523, 659, 784], 0.08, { dur: 0.14, vol: 0.14, type: 'triangle' }); },
    clear() { arp([523, 659, 784, 1047, 784, 1047, 1319], 0.1, { dur: 0.2, vol: 0.15 }); },
    win() { arp([523, 659, 784, 1047, 1319, 1047, 1319, 1568], 0.12, { dur: 0.24, vol: 0.15 }); },
    oneUp() { arp([659, 784, 1319, 1047, 1175, 1568], 0.07, { dur: 0.12, vol: 0.13 }); },
    start() { tone({ f: 440, f2: 880, dur: 0.12, vol: 0.14 }); },
    bump() { tone({ f: 160, f2: 100, dur: 0.05, vol: 0.1, type: 'square' }); },
  };

  // ---- Music: A minor, 4 bars, bass-forward. 8th-note steps at 128 bpm. ----
  const BPM = 128, STEP = 60 / BPM / 2;
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const CHORDS = [ // root midi (bass octave), chord tones for the lead
    { r: 45, t: [57, 60, 64] }, { r: 41, t: [57, 60, 65] }, { r: 48, t: [60, 64, 67] }, { r: 43, t: [59, 62, 67] },
  ];
  const BASS = [0, 0, 12, 0, 7, 0, 12, 7];
  const LEAD = [2, -1, 1, -1, 0, 1, -1, 2]; // index into chord tones, -1 = rest

  function scheduleStep(s, t) {
    const bar = Math.floor(s / 8) % 4, i = s % 8, ch = CHORDS[bar];
    const bf = mtof(ch.r + BASS[i]);
    const dur = STEP * 0.9;
    tone({ f: bf, dur, vol: 0.34, type: 'triangle', bus: musBus, delay: t - ctx.currentTime });
    if (i === 0 || i === 4) {
      tone({ f: 140, f2: 40, dur: 0.14, vol: 0.38, type: 'sine', bus: musBus, delay: t - ctx.currentTime });
    }
    if (i % 2 === 1) noise({ f: 7000, filter: 'highpass', dur: 0.03, vol: 0.05, bus: musBus, delay: t - ctx.currentTime });
    if (i === 2 || i === 6) noise({ f: 1800, filter: 'bandpass', dur: 0.08, vol: 0.07, bus: musBus, delay: t - ctx.currentTime });
    const li = LEAD[i];
    if (li >= 0 && (s % 16 < 12 || i % 4 === 0)) {
      tone({ f: mtof(ch.t[li] + (bar === 3 && i > 5 ? 12 : 0)), dur: STEP * 1.2, vol: 0.05, type: 'square', bus: musBus, delay: t - ctx.currentTime });
    }
  }

  function pump() {
    if (!ctx) return;
    while (nextT < ctx.currentTime + 0.2) { scheduleStep(step, nextT); step = (step + 1) % 32; nextT += STEP; }
  }
  function startMusic() {
    if (musicOn || !ctx) return;
    musicOn = true; nextT = ctx.currentTime + 0.1; step = 0;
    timer = setInterval(pump, 40); pump();
  }

  function setMuted(m) {
    muted = m;
    try { localStorage.setItem('coyote-muted', m ? '1' : '0'); } catch (e) {}
    if (master) master.gain.setTargetAtTime(m ? 0 : 0.6, ctx.currentTime, 0.02);
  }
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend(); else ctx.resume();
  });

  window.Sound = {
    init, sfx,
    get muted() { return muted; },
    toggleMute() { setMuted(!muted); return muted; },
    get ready() { return !!ctx; },
  };
})();
