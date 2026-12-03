/* Custom levels: ?level=, ?level_url=, paste-JSON dialog, and "Generate with Grok". */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const dlg = $('lvlDialog'), msg = $('lvlMsg'), actions = $('lvlActions');
  const API = window.JUMPER_API || (location.hostname.endsWith('github.io') ? 'https://grepawk.com/jumper/api/generate' : 'api/generate');
  let abort = null;

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function show(html) { msg.innerHTML = html; }
  function clearActions() { actions.innerHTML = ''; }
  function addButton(label, fn, primary) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (primary) b.className = 'primary';
    b.addEventListener('click', fn); actions.appendChild(b); return b;
  }
  function open(focus) {
    Sound.init();
    if (!dlg.open) dlg.showModal();
    if (focus) $(focus).focus();
  }
  function close() { if (abort) { abort.abort(); abort = null; } if (dlg.open) dlg.close(); }
  dlg.addEventListener('close', () => { if (abort) { abort.abort(); abort = null; } });

  function issues(rep) {
    let h = '';
    if (rep.errors.length) h += '<div class="err">Problems:</div><ul>' + rep.errors.map((e) => `<li class="err">${esc(e.message)}${e.hint ? `<span class="hint">${esc(e.hint)}</span>` : ''}</li>`).join('') + '</ul>';
    if (rep.warnings.length) h += '<div class="warn">Notes:</div><ul>' + rep.warnings.map((w) => `<li class="warn">${esc(w.message)}</li>`).join('') + '</ul>';
    return h;
  }

  function shareLink(spec) {
    const url = LevelURL.url(spec, location.origin + location.pathname);
    const inp = document.createElement('input'); inp.readOnly = true; inp.value = url; inp.addEventListener('focus', () => inp.select());
    const lab = document.createElement('div'); lab.className = 'muted'; lab.textContent = 'Shareable link to this level:';
    actions.appendChild(lab); actions.appendChild(inp);
  }

  // Validate a spec and start it. opts.autoplay starts playing right away.
  function loadSpec(spec, opts) {
    opts = opts || {};
    clearActions();
    const rep = Validate.validateLevel(spec, { beatable: true });
    const soft = rep.errors.length > 0 && rep.level && rep.errors.every((e) => e.stuck_col !== undefined);
    if (!rep.ok && !soft) {
      show(issues(rep) || '<div class="err">Invalid level.</div>');
      return false;
    }
    const go = () => { window.Game.useCustom(spec, true); close(); };
    if (soft) {
      show('<div class="warn">This level passed the format checks, but the traversal search could not reach the goal, so it may be unbeatable.</div>' + issues(rep));
      addButton('Play anyway', go, true); addButton('Cancel', () => {});
      return false;
    }
    if (opts.autoplay) { window.Game.useCustom(spec, true); close(); return true; }
    window.Game.useCustom(spec, false);
    show(`<div class="ok">Loaded "${esc(spec.name)}" (${spec.width} tiles). It is beatable.</div>` + issues(rep));
    addButton('Play now', go, true); shareLink(spec);
    return true;
  }

  function loadText(text, opts) {
    try { return loadSpec(LevelURL.decode(text), opts); }
    catch (e) { clearActions(); show(`<div class="err">${esc(e.message)}</div>`); return false; }
  }

  async function generate() {
    const btn = $('genGo'); clearActions();
    abort = new AbortController();
    const timer = setTimeout(() => abort && abort.abort(), 120000);
    btn.disabled = true;
    show('<span class="spin">Grok is designing your level (usually 10-40 seconds)</span>');
    let ok = false;
    try {
      const res = await fetch(API, { method: 'POST', signal: abort.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: $('genPrompt').value, difficulty: $('genDiff').value }) });
      let data = null; try { data = await res.json(); } catch (e) { /* not json */ }
      if (res.ok && data && data.ok) {
        const rep = Validate.validateLevel(data.level, { beatable: true });
        if (rep.ok) { ok = true; show('<div class="ok">Level ready. Have fun!</div>'); window.Game.useCustom(data.level, true); close(); }
        else show('<div class="err">Grok returned a level that failed the local checks, so it was not loaded.</div>' + issues(rep));
      } else {
        const m = data && data.error ? data.error : (res.status === 404 ? 'Level generation is only available on grepawk.com/jumper.' : `The generator returned an error (HTTP ${res.status}).`);
        show('<div class="err">' + esc(m) + '</div>');
      }
    } catch (e) {
      show('<div class="err">' + esc(e.name === 'AbortError' ? 'Cancelled or timed out.' : 'Could not reach the level generator. Check your connection.') + '</div>');
    } finally { clearTimeout(timer); abort = null; btn.disabled = false; }
    if (!ok) { window.Game.useBuiltIn(false); addButton('Play the built-in levels instead', () => { window.Game.useBuiltIn(true); close(); }, true); }
  }

  $('genGo').addEventListener('click', generate);
  $('lvlLoad').addEventListener('click', () => loadText($('lvlJson').value, { autoplay: true }));
  $('btnGenTitle').addEventListener('click', () => { Sound.init(); show(''); clearActions(); open('genPrompt'); });
  $('btnLoadTitle').addEventListener('click', () => { Sound.init(); show(''); clearActions(); open('lvlJson'); });
  $('btnLevels').addEventListener('click', () => { show(''); clearActions(); open(); });
  // show the title-screen buttons only while the title is up
  const ta = $('titleActions');
  setInterval(() => { ta.hidden = window.Game.mode !== 'title' || dlg.open; }, 150);

  // ---- URL parameters ----
  const q = new URLSearchParams(location.search);
  async function fromUrl() {
    let text = q.get('level');
    try {
      if (!text && q.get('level_url')) {
        const u = new URL(q.get('level_url'), location.href);
        if (!/^https?:$/.test(u.protocol)) throw new Error('level_url must be http(s).');
        const r = await fetch(u, { cache: 'no-store' });
        if (!r.ok) throw new Error(`Could not fetch ${u.href} (HTTP ${r.status}).`);
        text = await r.text();
      }
    } catch (e) { open(); show(`<div class="err">${esc(e.message)}</div>`); return; }
    if (!text) return;
    $('lvlJson').value = text;
    if (!loadText(text)) open('lvlJson');
    else if (!dlg.open) { /* loaded; title screen shows the custom level, press Enter to play */ }
  }
  fromUrl();

  window.CustomLevels = { loadSpec, loadText, generate };
})();
