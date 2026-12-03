/* Encode/decode a level spec for the ?level= URL parameter (base64url of minified JSON). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LevelURL = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DEFAULT_BASE = 'https://yishengjiang99.github.io/coyote-jump/';
  function encode(spec) {
    const json = JSON.stringify(spec);
    if (typeof Buffer !== 'undefined') return Buffer.from(json, 'utf8').toString('base64url');
    const bytes = new TextEncoder().encode(json); let s = '';
    bytes.forEach((b) => { s += String.fromCharCode(b); });
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  // Accepts base64url, base64, or raw JSON text. Throws Error with a friendly message.
  function decode(str) {
    str = String(str || '').trim();
    if (!str) throw new Error('No level data found.');
    if (str[0] === '{') return parse(str);
    let json;
    try {
      if (typeof Buffer !== 'undefined') json = Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      else {
        const b = atob(str.replace(/-/g, '+').replace(/_/g, '/')); const u = new Uint8Array(b.length);
        for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
        json = new TextDecoder().decode(u);
      }
    } catch (e) { throw new Error('The level parameter is not valid base64 or JSON.'); }
    return parse(json);
  }
  function parse(text) {
    try { return JSON.parse(text); } catch (e) { throw new Error('Level is not valid JSON: ' + e.message); }
  }
  const url = (spec, base) => (base || DEFAULT_BASE) + '?level=' + encode(spec);
  return { encode, decode, url, DEFAULT_BASE };
});
