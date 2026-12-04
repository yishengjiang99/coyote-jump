/* Custom levels: ?l=, ?level=, paste-JSON, Grok generate, community browser, share/fork. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const HOSTED = 'https://grepawk.com/jumper';
  const API_ROOT = window.JUMPER_API_ROOT || (/\.github\.io$/.test(location.hostname) ? HOSTED + '/api' : 'api');
  const SHARE_BASE = HOSTED;
  const TOKEN_KEY = 'coyote-jump-tokens';
  const dlg = $('lvlDialog'), msg = $('lvlMsg'), actions = $('lvlActions');
  let abort = null, browseCursor = null, browseSort = 'new', current = null, playSpec = null;

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const safe = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n || 200);

  function show(html) { msg.innerHTML = html; }
  function clearActions() { actions.innerHTML = ''; }
  function setText(el, t) { if (el) el.textContent = t == null ? '' : String(t); }
  function genNotice(html) { $('genMsg').innerHTML = html || ''; }

  function tokens() { try { return JSON.parse(localStorage.getItem(TOKEN_KEY) || '{}'); } catch (e) { return {}; } }
  function saveToken(id, token) {
    if (!id || !token) return;
    const t = tokens(); t[id] = token;
    try { localStorage.setItem(TOKEN_KEY, JSON.stringify(t)); } catch (e) { /* private mode */ }
  }
  function isOwner(id) { return !!(id && tokens()[id]); }

  function shareUrl(id) { return SHARE_BASE + '/?l=' + encodeURIComponent(id); }

  function setCurrent(info, spec) {
    current = info ? {
      id: info.id || '',
      name: safe(info.name || (spec && spec.name) || 'Custom level', 20),
      prompt: safe(info.prompt, 200),
      forked_from: info.forked_from || '',
      parent_name: safe(info.parent_name, 20),
      author_label: safe(info.author_label, 24),
      plays: info.plays | 0,
    } : null;
    playSpec = spec || (info && info.level) || playSpec;
    renderLoaded();
    if (current && current.id) {
      try { history.replaceState(null, '', '?l=' + encodeURIComponent(current.id)); } catch (e) { /* ignore */ }
    }
  }

  function renderLoaded() {
    const box = $('loadedLevel');
    if (!current) { box.hidden = true; $('btnShareBar').hidden = true; return; }
    box.hidden = false;
    setText($('loadedName'), current.name + (current.plays ? ' · ' + current.plays + ' play' + (current.plays === 1 ? '' : 's') : ''));
    setText($('loadedPrompt'), current.prompt ? '“' + current.prompt + '”' : '');
    const fork = $('loadedFork');
    if (current.forked_from) {
      fork.hidden = false;
      setText(fork, 'Forked from ' + (current.parent_name || current.forked_from));
    } else { fork.hidden = true; setText(fork, ''); }
    $('btnForkTitle').hidden = isOwner(current.id);
    $('btnShareBar').hidden = !current.id;
    const ub = $('lvlUpdate'); if (ub) ub.hidden = !isOwner(current.id);
  }

  async function copyShare() {
    if (!current || !current.id) return false;
    const url = shareUrl(current.id);
    const title = current.name || 'Coyote Jump level';
    try {
      if (navigator.share) {
        await navigator.share({ title, text: current.prompt || title, url });
        setText($('shareMsg'), 'Shared.');
        return true;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return false;
    }
    try {
      await navigator.clipboard.writeText(url);
      setText($('shareMsg'), 'Link copied: ' + url);
      return true;
    } catch (e) {
      setText($('shareMsg'), url);
      return false;
    }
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

  function loadSpec(spec, opts) {
    opts = opts || {};
    clearActions();
    const rep = Validate.validateLevel(spec, { beatable: true });
    const soft = rep.errors.length > 0 && rep.level && rep.errors.every((e) => e.stuck_col !== undefined);
    if (!rep.ok && !soft) {
      show(issues(rep) || '<div class="err">Invalid level.</div>');
      return false;
    }
    const meta = opts.meta || {};
    const go = () => { window.Game.useCustom(spec, true, meta); close(); };
    if (soft) {
      show('<div class="warn">This level passed the format checks, but the traversal search could not reach the goal, so it may be unbeatable.</div>' + issues(rep));
      const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Play anyway'; b.className = 'primary';
      b.addEventListener('click', go); actions.appendChild(b);
      return false;
    }
    setCurrent(Object.assign({ name: spec.name }, meta), spec);
    if (opts.autoplay) { window.Game.useCustom(spec, true, meta); close(); return true; }
    window.Game.useCustom(spec, false, meta);
    show(`<div class="ok">Loaded "${esc(safe(spec.name, 20))}" (${spec.width} tiles). It is beatable.</div>` + issues(rep));
    const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Play now'; b.className = 'primary';
    b.addEventListener('click', go); actions.appendChild(b);
    return true;
  }

  function loadText(text, opts) {
    try { return loadSpec(LevelURL.decode(text), opts); }
    catch (e) { clearActions(); show(`<div class="err">${esc(e.message)}</div>`); return false; }
  }

  async function saveSpec(spec, meta) {
    meta = meta || {};
    const res = await fetch(API_ROOT + '/levels', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ level: spec, prompt: meta.prompt || '', difficulty: meta.difficulty, author_label: meta.author_label || '' }),
    });
    let data = null; try { data = await res.json(); } catch (e) { /* ignore */ }
    if (res.ok && data && data.ok && data.id) {
      saveToken(data.id, data.edit_token);
      setCurrent(data, spec);
      return data;
    }
    return null;
  }

  async function updateSpec(spec, id) {
    const token = tokens()[id];
    if (!token) return { ok: false, error: 'No edit token is stored in this browser for that level. Fork it to get your own copy.' };
    const res = await fetch(API_ROOT + '/levels/' + encodeURIComponent(id), {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ edit_token: token, level: spec, prompt: current && current.prompt }),
    });
    let data = null; try { data = await res.json(); } catch (e) { /* ignore */ }
    if (res.ok && data && data.ok) {
      setCurrent(data, spec);
      return data;
    }
    return data || { ok: false, error: 'Could not update the level.' };
  }

  async function generate(ev) {
    if (ev) ev.preventDefault();
    const btn = $('genGo');
    abort = new AbortController();
    const timer = setTimeout(() => abort && abort.abort(), 120000);
    btn.disabled = true;
    genNotice('<span class="spin">Grok is designing your level (usually 10-40 seconds)</span>');
    let ok = false;
    try {
      const res = await fetch(API_ROOT + '/generate', {
        method: 'POST', signal: abort.signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: $('genPrompt').value, difficulty: $('genDiff').value }),
      });
      let data = null; try { data = await res.json(); } catch (e) { /* not json */ }
      if (res.ok && data && data.ok) {
        const rep = Validate.validateLevel(data.level, { beatable: true });
        if (rep.ok) {
          ok = true;
          if (data.id) saveToken(data.id, data.edit_token);
          const meta = { id: data.id, prompt: data.prompt || $('genPrompt').value, name: data.level.name };
          setCurrent(meta, data.level);
          genNotice('<div class="ok">Level ready. Have fun!</div>');
          window.Game.useCustom(data.level, true, meta);
          refreshRemain(); refreshBrowser(true);
        } else genNotice('<div class="err">Grok returned a level that failed the local checks, so it was not loaded.</div>');
      } else {
        const m = data && data.error ? data.error : (res.status === 404 ? 'Level generation is only available on grepawk.com/jumper.' : `The generator returned an error (HTTP ${res.status}).`);
        genNotice('<div class="err">' + esc(m) + '</div>');
      }
    } catch (e) {
      genNotice('<div class="err">' + esc(e.name === 'AbortError' ? 'Cancelled or timed out.' : 'Could not reach the level generator. Check your connection.') + '</div>');
    } finally { clearTimeout(timer); abort = null; btn.disabled = false; refreshRemain(); }
    if (!ok) window.Game.useBuiltIn(false);
  }

  async function loadRemote(id, opts) {
    opts = opts || {};
    try {
      const res = await fetch(API_ROOT + '/levels/' + encodeURIComponent(id), { cache: 'no-store' });
      let data = null; try { data = await res.json(); } catch (e) { /* ignore */ }
      if (!res.ok || !data || !data.ok || !data.level) {
        const m = (data && data.error) || 'That level link was not found. Playing the built-in levels instead.';
        genNotice('<div class="err">' + esc(m) + '</div>');
        window.Game.useBuiltIn(false);
        return false;
      }
      const meta = { id: data.id, name: data.name, prompt: data.prompt, forked_from: data.forked_from, parent_name: data.parent_name, author_label: data.author_label, plays: data.plays };
      return loadSpec(data.level, { autoplay: !!opts.autoplay, meta });
    } catch (e) {
      genNotice('<div class="err">Could not load that shared level. Playing the built-in levels instead.</div>');
      window.Game.useBuiltIn(false);
      return false;
    }
  }

  async function forkCurrent() {
    if (!current || !current.id) return;
    try {
      const res = await fetch(API_ROOT + '/levels/' + encodeURIComponent(current.id) + '/fork', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setText($('shareMsg'), (data && data.error) || 'Could not fork this level.');
        return;
      }
      saveToken(data.id, data.edit_token);
      setCurrent(data, data.level);
      window.Game.useCustom(data.level, false, { id: data.id, name: data.name, prompt: data.prompt, forked_from: data.forked_from, parent_name: data.parent_name });
      setText($('shareMsg'), 'Forked. This is your copy. Share link: ' + data.url);
      refreshBrowser(true);
    } catch (e) { setText($('shareMsg'), 'Could not fork this level.'); }
  }

  async function reportCurrent() {
    if (!current || !current.id) return;
    if (!confirm('Report this level as inappropriate?')) return;
    try {
      const res = await fetch(API_ROOT + '/levels/' + encodeURIComponent(current.id) + '/report', { method: 'POST' });
      const data = await res.json();
      setText($('shareMsg'), (data && data.message) || 'Thanks.');
      refreshBrowser(true);
    } catch (e) { setText($('shareMsg'), 'Could not send the report.'); }
  }

  function drawCard(item) {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'card'; btn.setAttribute('role', 'listitem');
    const cv = document.createElement('canvas'); cv.width = 148; cv.height = 36; cv.setAttribute('aria-hidden', 'true');
    if (window.Minimap && item.summary) Minimap.draw(cv, item.summary);
    const name = document.createElement('span'); name.className = 'cname'; name.textContent = safe(item.name, 20) || 'Untitled';
    const meta = document.createElement('span'); meta.className = 'cmeta';
    const bits = [(item.plays | 0) + ' play' + (item.plays === 1 ? '' : 's')];
    if (item.forked_from) bits.push('fork of ' + safe(item.parent_name || item.forked_from, 20));
    if (item.prompt_snippet) bits.push(safe(item.prompt_snippet, 80));
    meta.textContent = bits.join(' · ');
    btn.appendChild(cv); btn.appendChild(name); btn.appendChild(meta);
    btn.addEventListener('click', () => loadRemote(item.id, { autoplay: true }));
    return btn;
  }

  async function refreshBrowser(reset) {
    const cards = $('levelCards'), empty = $('browserEmpty'), more = $('btnMoreLevels');
    if (reset) { browseCursor = null; cards.innerHTML = ''; }
    try {
      const u = API_ROOT + '/levels?sort=' + encodeURIComponent(browseSort) + (browseCursor ? '&cursor=' + encodeURIComponent(browseCursor) : '') + '&limit=20';
      const res = await fetch(u, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error('bad list');
      if (reset && (!data.items || !data.items.length)) {
        empty.hidden = false;
        setText(empty, 'No community levels yet. Describe one below to be the first.');
      } else empty.hidden = true;
      for (const item of data.items || []) cards.appendChild(drawCard(item));
      browseCursor = data.next_cursor || null;
      more.hidden = !browseCursor;
    } catch (e) {
      if (reset && !cards.children.length) {
        empty.hidden = false;
        setText(empty, 'Could not load community levels right now.');
      }
    }
  }

  async function refreshRemain() {
    const el = $('genRemain');
    try {
      const r = await fetch(API_ROOT + '/health', { cache: 'no-store' });
      const j = await r.json();
      const ip = j.remaining && j.remaining.ip, today = j.remaining && j.remaining.today;
      const lim = j.limits && j.limits.per_ip_per_hour;
      if (typeof ip === 'number' && typeof lim === 'number') {
        el.textContent = ip === 0
          ? `No generations left this hour (${lim} per hour). Browse community levels or play the campaign.`
          : `${ip} of ${lim} generations left this hour` + (typeof today === 'number' ? ` · ${today} left today` : '') + '.';
        return;
      }
    } catch (e) { /* offline or Pages without API briefly */ }
    el.textContent = 'Grok will build a beatable level from your description (usually 10–40 seconds).';
  }

  $('titleGen').addEventListener('submit', generate);
  function refreshUpdateBtn() {
    const b = $('lvlUpdate');
    if (b) b.hidden = !(current && current.id && isOwner(current.id));
  }
  $('lvlLoad').addEventListener('click', async () => {
    const text = $('lvlJson').value;
    if (!loadText(text, { autoplay: false })) { open('lvlJson'); return; }
    refreshUpdateBtn();
    try {
      const spec = LevelURL.decode(text);
      if (current && current.id && isOwner(current.id)) {
        setText($('shareMsg'), 'This level is yours. Click “Update shared level” to publish a new version, or the changes stay local.');
        return;
      }
      const saved = await saveSpec(spec, {});
      if (saved) { setText($('shareMsg'), 'Saved. Share link: ' + (saved.play_url || saved.url)); refreshUpdateBtn(); }
    } catch (e) { /* validation already passed locally; save is best-effort */ }
  });
  $('lvlUpdate').addEventListener('click', async () => {
    if (!(current && current.id && isOwner(current.id))) return;
    try {
      const spec = LevelURL.decode($('lvlJson').value);
      const rec = await updateSpec(spec, current.id);
      if (rec && rec.ok) setText($('shareMsg'), 'Published version ' + (rec.version || '') + '. Share link: ' + (rec.play_url || rec.url));
      else setText($('shareMsg'), (rec && rec.error) || 'Could not update.');
    } catch (e) { setText($('shareMsg'), e.message || 'Invalid JSON.'); }
  });
  $('btnLoadTitle').addEventListener('click', () => { Sound.init(); show(''); clearActions(); open('lvlJson'); });
  $('btnLevels').addEventListener('click', () => { show(''); clearActions(); open(); });
  $('btnCampaign').addEventListener('click', () => { Sound.init(); current = null; playSpec = null; renderLoaded(); window.Game.useBuiltIn(true); });
  $('btnPlayLoaded').addEventListener('click', () => {
    if (playSpec) window.Game.useCustom(playSpec, true, current || {});
  });
  $('btnShareTitle').addEventListener('click', copyShare);
  $('btnShareBar').addEventListener('click', copyShare);
  $('btnShareClear').addEventListener('click', copyShare);
  $('btnForkTitle').addEventListener('click', forkCurrent);
  $('btnForkClear').addEventListener('click', forkCurrent);
  $('btnReport').addEventListener('click', reportCurrent);
  $('btnMoreLevels').addEventListener('click', () => refreshBrowser(false));
  document.querySelectorAll('.sorts [data-sort]').forEach((b) => {
    b.addEventListener('click', () => {
      browseSort = b.getAttribute('data-sort');
      document.querySelectorAll('.sorts [data-sort]').forEach((x) => x.classList.toggle('on', x === b));
      refreshBrowser(true);
    });
  });

  const titlePanel = $('titlePanel'), shareOverlay = $('shareOverlay');
  setInterval(() => {
    const mode = window.Game && window.Game.mode;
    titlePanel.hidden = mode !== 'title' || dlg.open;
    const showShare = !!(current && current.id) && (mode === 'clear' || mode === 'win') && !dlg.open;
    shareOverlay.hidden = !showShare;
    if (window.Game) $('btnShareBar').hidden = !(current && current.id);
  }, 150);

  // ---- URL parameters ----
  const q = new URLSearchParams(location.search);
  async function fromUrl() {
    const lid = q.get('l');
    if (lid) {
      if (!/^[a-z0-9]{8}$/.test(lid)) {
        genNotice('<div class="err">That level link looks invalid. Playing the built-in levels instead.</div>');
        window.Game.useBuiltIn(false);
        return;
      }
      await loadRemote(lid, { autoplay: false });
      return;
    }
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
    loadText(text);
  }

  refreshRemain();
  refreshBrowser(true);
  fromUrl();

  window.CustomLevels = { loadSpec, loadText, generate, loadRemote, current: () => current };
})();
