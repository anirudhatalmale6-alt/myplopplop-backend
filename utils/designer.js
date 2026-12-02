/* 2 Dec 2026: the designer-boutique profile, cleaned before it reaches the database.
   Everything here is shown on a public page, so text is trimmed and capped, links must be
   http(s), and pictures must be http(s) links or small data:image pictures (the same way
   logos are stored). Anything else is dropped, not saved. */
'use strict';
const LANGS = ['kr', 'fr', 'en'];
const MAX_IMG = 400 * 1024;          // a resized phone photo is ~100-250 KB as a data URL
function str(v, max) { return typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max) : ''; }
function url(v) { const s = str(v, 600); return /^https:\/\/[^\s<>"']+$/i.test(s) ? s : ''; }
function img(v) {
  if (typeof v !== 'string') return '';
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) return v.length <= MAX_IMG ? v : '';
  return url(v);
}
function langs(v, max) { const o = {}; LANGS.forEach(function (l) { o[l] = str(v && v[l], max); }); return o; }
function phone(v) { const d = String(v == null ? '' : v).replace(/\D/g, ''); return d.length >= 8 && d.length <= 15 ? d : ''; }
function clean(d, prev) {
  if (!d || typeof d !== 'object') return prev;
  const p = prev || {};
  return {
    enabled: d.enabled === undefined ? !!p.enabled : d.enabled === true,
    name: str(d.name, 80),
    tagline: langs(d.tagline, 140),
    portrait: img(d.portrait),
    bio: langs(d.bio, 4000),
    achievements: (Array.isArray(d.achievements) ? d.achievements : []).map(function (a) { return str(a, 200); }).filter(Boolean).slice(0, 12),
    videos: (Array.isArray(d.videos) ? d.videos : []).map(function (x) { return { url: url(x && x.url), title: str(x && x.title, 100) }; })
      .filter(function (x) { return x.url; }).slice(0, 12),
    gallery: (Array.isArray(d.gallery) ? d.gallery : []).map(img).filter(Boolean).slice(0, 10),
    whatsapp: phone(d.whatsapp),
    accent: /^#[0-9a-fA-F]{6}$/.test(String(d.accent || '')) ? d.accent : ''
  };
}
const BADGES = ['', 'new', 'limited', 'unique'];
function badge(v) { return BADGES.indexOf(v) >= 0 ? v : ''; }
module.exports = { clean, badge, str, url, img };
