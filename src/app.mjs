// Browser UI for the T-Rex Pro face maker.
import { buildFaceBin, piecePositions } from './face.mjs';
import { parseTRexPro, SCREEN, PREVIEW } from './trexpro.mjs';
import { strictUncompressFace } from './qlzdecode.mjs';

const $ = (id) => document.getElementById(id);
const VIEW_SCALE = 2; // view canvas is 720 px for a 360 px screen
const R = SCREEN / 2;

// Fonts embedded by build.mjs (always available, same look on every device), then common system fonts
// (listed only if this device has them).
const EMBEDDED_FONTS = typeof __EMBEDDED_FONTS__ !== 'undefined' ? __EMBEDDED_FONTS__ : [];
const EMBEDDED_FAMILIES = [...new Set(EMBEDDED_FONTS.map(f => f.family))];
const SYSTEM_FONTS = [
  'Avenir Next', 'Helvetica Neue', 'Futura', 'Gill Sans', 'Optima', 'DIN Alternate', 'DIN Condensed',
  'Arial Rounded MT Bold', 'Georgia', 'Didot', 'Baskerville', 'Rockwell', 'American Typewriter',
  'Menlo', 'Chalkboard SE', 'Noteworthy', 'Snell Roundhand', 'system-ui', 'Roboto', 'sans-serif', 'serif',
];
const WEEKDAYS = {
  Sun: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  SUN: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
  Sunday: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  SUNDAY: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'],
  'தமிழ்': ['திங்கள்', 'செவ்வாய்', 'புதன்', 'வியாழன்', 'வெள்ளி', 'சனி', 'ஞாயிறு'],
};
const ELEMENTS = [
  { key: 'time', title: 'Time (08:27)', size: [24, 120, 64] },
  { key: 'ampm', title: 'AM / PM', size: [12, 80, 28] },
  { key: 'date', title: 'Date (29 11)', size: [12, 90, 32] },
  { key: 'weekday', title: 'Weekday', size: [12, 90, 32] },
];
const GENERIC_FONTS = new Set(['system-ui', 'sans-serif', 'serif', 'monospace', 'cursive']);
const WEIGHTS = ['400', '600', '700', '800'];
const MAX_BLOCK_W = SCREEN - 8; // a block never gets wider than this: its font shrinks instead
// Each browser picks its own random ID once and remembers it, so a rebuilt face replaces the previous
// one on the watch, but faces made on another phone/computer don't replace yours.
const randomFaceId = () => 1000 + Math.floor(Math.random() * (65530 - 1000 + 1));
const MAX_FACE_ID = 65530;      // the SashaCX75 editor's range; real faces stay below 65536

const defaults = () => ({
  font: 'Montserrat', weight: '700',
  time: { on: true, x: 70, y: 70, size: 64, color: '#ffffff', outline: true, outlineColor: '#000000' },
  ampm: { on: true, x: 150, y: 128, size: 28, color: '#ffffff', outline: true, outlineColor: '#000000', lower: false },
  date: { on: true, x: 90, y: 280, size: 32, color: '#ffffff', outline: true, outlineColor: '#000000', sep: ' ' },
  weekday: { on: true, x: 200, y: 280, size: 32, color: '#ffffff', outline: true, outlineColor: '#000000', style: 'Sun' },
  preview12h: true,
  fill: 'blur',
  fillColor: '#203040',
  faceId: randomFaceId(),
  compress: true,
});

/** '#rrggbb' (lower case) from a hex string or the old 'white'/'black' values; null if invalid. */
function toHex(v) {
  if (v === 'white') return '#ffffff';
  if (v === 'black') return '#000000';
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
}
const isLight = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 140;
};

/** Take saved settings only where they are valid; anything odd falls back to the default. */
function sanitize(saved) {
  const d = defaults();
  if (!saved || typeof saved !== 'object') return d;
  if (typeof saved.font === 'string' && saved.font.length < 80) d.font = saved.font;
  if (WEIGHTS.includes(String(saved.weight))) d.weight = String(saved.weight);
  for (const e of ELEMENTS) {
    const src = saved[e.key], dst = d[e.key];
    if (!src || typeof src !== 'object') continue;
    if (typeof src.on === 'boolean' && e.key !== 'time') dst.on = src.on;
    for (const c of ['x', 'y']) if (Number.isFinite(src[c])) dst[c] = Math.round(src[c]);
    if (Number.isFinite(src.size)) dst.size = Math.min(e.size[1], Math.max(e.size[0], Math.round(src.size)));
    // older versions saved 'white' / 'black'
    const c = toHex(src.color);
    if (c) { dst.color = c; dst.outlineColor = isLight(c) ? '#000000' : '#ffffff'; }
    const oc = toHex(src.outlineColor);
    if (oc) dst.outlineColor = oc;
    if (typeof src.outline === 'boolean') dst.outline = src.outline;
  }
  if (typeof saved.ampm?.lower === 'boolean') d.ampm.lower = saved.ampm.lower;
  if ([' ', '/', '-', '.', ''].includes(saved.date?.sep)) d.date.sep = saved.date.sep;
  if (typeof saved.weekday?.style === 'string' && Object.prototype.hasOwnProperty.call(WEEKDAYS, saved.weekday.style)) d.weekday.style = saved.weekday.style;
  if (typeof saved.preview12h === 'boolean') d.preview12h = saved.preview12h;
  if (['blur', 'black', 'color'].includes(saved.fill)) d.fill = saved.fill;
  if (toHex(saved.fillColor)) d.fillColor = toHex(saved.fillColor);
  if (Number.isInteger(saved.faceId) && saved.faceId >= 1000 && saved.faceId <= MAX_FACE_ID) d.faceId = saved.faceId;
  if (typeof saved.compress === 'boolean') d.compress = saved.compress;
  return d;
}

// ---------- persisted settings (layout only, never the photo) ----------
const STORE_KEY = 'trexpro-face-maker-v1';
let S = defaults();
let firstRun = true;
try {
  const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
  if (saved && typeof saved === 'object') { firstRun = false; S = sanitize(saved); }
} catch { /* storage unavailable */ }
const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch { /* ignore */ } };

// ---------- photo state ----------
let photo = null;        // HTMLCanvasElement (rotated as chosen)
let photoSource = null;  // original image
let rotation = 0;
const crop = { zoom: 1, cx: 0, cy: 0, dim: 0 };

// ---------- glyph rendering ----------
const glyphCache = new Map();

function fontSpec(size) {
  return `${S.weight} ${size}px ${fontCss(S.font)}`;
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
  return c;
}

/**
 * Renders strings into images that all share one size (so digits never shift). Each string's ink
 * box is centred in the cell, so overhanging glyphs (script fonts, Tamil vowel signs) are never cut.
 * The cell is at least the widest advance (keeps normal letter spacing) and the widest ink.
 * extraStrings only widen the height (so ':' gets the digits' height).
 */
function renderSet(strings, el, size, { extraStrings = [] } = {}) {
  const key = JSON.stringify([strings, size, el.color, el.outline, el.outlineColor, S.font, S.weight, extraStrings]);
  if (glyphCache.has(key)) return glyphCache.get(key);
  const m = makeCanvas(4, 4).getContext('2d');
  m.font = fontSpec(size);
  const strokeW = el.outline ? Math.max(2, Math.round(size * 0.07)) : 0;
  const pad = Math.ceil(strokeW / 2) + 1;
  let ascent = 0, descent = 0, width = 0;
  const metrics = new Map();
  for (const s of [...strings, ...extraStrings]) {
    const t = m.measureText(s);
    ascent = Math.max(ascent, t.actualBoundingBoxAscent);
    descent = Math.max(descent, t.actualBoundingBoxDescent);
    if (strings.includes(s)) {
      const left = t.actualBoundingBoxLeft, right = t.actualBoundingBoxRight; // ink: x - left .. x + right
      metrics.set(s, { left, right });
      width = Math.max(width, t.width, left + right);
    }
  }
  const W = Math.ceil(width + 2 * pad), H = Math.ceil(ascent + descent + 2 * pad);
  const fill = el.color;
  const stroke = el.outlineColor;
  const out = strings.map(s => {
    const c = makeCanvas(W, H);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.font = fontSpec(size);
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    const { left, right } = metrics.get(s);
    const x = (W - (left + right)) / 2 + left, y = pad + ascent;
    if (strokeW) {
      g.lineJoin = 'round'; g.lineWidth = strokeW; g.strokeStyle = stroke;
      g.strokeText(s, x, y);
    }
    g.fillStyle = fill;
    g.fillText(s, x, y);
    return c;
  });
  glyphCache.set(key, out);
  if (glyphCache.size > 300) glyphCache.delete(glyphCache.keys().next().value);
  return out;
}

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
const EN_SPACE = '\u2002';

/** Renders one block at its chosen size, shrinking the font until the block fits the screen width. */
function fitted(el, render, widthOf) {
  let size = el.size;
  let r = render(size);
  for (let i = 0; i < 6 && widthOf(r) > MAX_BLOCK_W && size > 8; i++) {
    size = Math.max(8, Math.floor(size * MAX_BLOCK_W / widthOf(r)) - (i ? 1 : 0));
    r = render(size);
  }
  r.size = size;
  return r;
}

/** Everything needed to draw/build the text blocks. g.sizes = the font size actually used. */
function glyphs() {
  const g = { sizes: {} };
  if (S.time.on) {
    // digits and colon share one height and baseline (each set measures the other's glyphs too)
    const r = fitted(S.time, size => ({
      digits: renderSet(DIGITS, S.time, size, { extraStrings: [':'] }),
      colon: renderSet([':'], S.time, size, { extraStrings: DIGITS })[0],
    }), r => 4 * r.digits[0].width + r.colon.width);
    g.timeDigits = r.digits; g.colon = r.colon; g.sizes.time = r.size;
  }
  if (S.time.on && S.ampm.on) {
    const labels = S.ampm.lower ? ['am', 'pm'] : ['AM', 'PM'];
    const r = fitted(S.ampm, size => ({ set: renderSet(labels, S.ampm, size) }), r => r.set[0].width);
    [g.am, g.pm] = r.set; g.sizes.ampm = r.size;
  }
  if (S.date.on) {
    const sepChar = S.date.sep === ' ' ? EN_SPACE : S.date.sep;
    const r = fitted(S.date, size => ({
      digits: renderSet(DIGITS, S.date, size, { extraStrings: sepChar ? [sepChar] : [] }),
      sep: sepChar ? renderSet([sepChar], S.date, size, { extraStrings: DIGITS })[0] : null,
    }), r => 4 * r.digits[0].width + (r.sep ? r.sep.width : 0));
    g.dateDigits = r.digits; g.sep = r.sep; g.sizes.date = r.size;
  }
  if (S.weekday.on) {
    const r = fitted(S.weekday, size => ({ set: renderSet(WEEKDAYS[S.weekday.style] || WEEKDAYS.Sun, S.weekday, size) }), r => r.set[0].width);
    g.days = r.set; g.sizes.weekday = r.size;
  }
  return g;
}

function blockSize(key, g) {
  switch (key) {
    case 'time': return { w: 4 * g.timeDigits[0].width + g.colon.width, h: g.timeDigits[0].height };
    case 'ampm': return { w: g.am.width, h: g.am.height };
    case 'date': return { w: 4 * g.dateDigits[0].width + (g.sep ? g.sep.width : 0), h: g.dateDigits[0].height };
    case 'weekday': return { w: g.days[0].width, h: g.days[0].height };
  }
  return null;
}

function activeKeys() {
  return ELEMENTS.map(e => e.key).filter(k => S[k].on && !(k === 'ampm' && !S.time.on));
}

function clampBlocks(g) {
  for (const k of activeKeys()) {
    const { w, h } = blockSize(k, g);
    S[k].x = Math.round(Math.min(Math.max(0, S[k].x), Math.max(0, SCREEN - w)));
    S[k].y = Math.round(Math.min(Math.max(0, S[k].y), Math.max(0, SCREEN - h)));
  }
}

/** Tidy default layout: time centred high, AM/PM under it, date + weekday on one centred row. */
function arrange() {
  const g = glyphs();
  const gap = 10;
  // highest y at which a centred block of width w still has its top corners inside the circle
  const topFor = (w) => Math.ceil(R - Math.sqrt(Math.max(0, R * R - (w / 2) ** 2))) + 4;
  // width of the circle at height y
  const chordAt = (yy) => 2 * Math.sqrt(Math.max(0, R * R - (yy - R) ** 2));
  let y = 62;
  if (S.time.on) {
    const b = blockSize('time', g);
    y = Math.max(y, topFor(b.w));
    S.time.x = Math.round(R - b.w / 2); S.time.y = y; y += b.h + 4;
    if (S.ampm.on) { const a = blockSize('ampm', g); S.ampm.x = Math.round(R - a.w / 2); S.ampm.y = y; y += a.h + 4; }
  }
  const top = y + 2; // date/weekday never start above the time and AM/PM blocks
  const row = ['date', 'weekday'].filter(k => S[k].on);
  if (row.length) {
    const sizes = row.map(k => blockSize(k, g));
    const total = sizes.reduce((n, b) => n + b.w, 0) + gap * (row.length - 1);
    const h = Math.max(...sizes.map(b => b.h));
    const rowY = Math.round(Math.max(top, SCREEN - 70 - h));
    if (total <= chordAt(rowY + h) - 8) {
      // one centred row near the bottom, if it fits the circle's width there
      let x = Math.round(R - total / 2);
      row.forEach((k, i) => { S[k].x = x; S[k].y = rowY + Math.round((h - sizes[i].h) / 2); x += sizes[i].w + gap; });
    } else {
      // too wide for one row: stack them, centred, ending 40 px above the bottom
      let yy = Math.max(top, SCREEN - 40 - sizes.reduce((n, b) => n + b.h, 0) - 4 * (row.length - 1));
      row.forEach((k, i) => { S[k].x = Math.round(R - sizes[i].w / 2); S[k].y = Math.round(yy); yy += sizes[i].h + 4; });
    }
  }
}

function spec(g) {
  const sp = {};
  if (S.time.on) sp.time = { x: S.time.x, y: S.time.y, digitW: g.timeDigits[0].width, colonW: g.colon.width };
  if (S.time.on && S.ampm.on) sp.ampm = { x: S.ampm.x, y: S.ampm.y };
  if (S.date.on) sp.date = { x: S.date.x, y: S.date.y, digitW: g.dateDigits[0].width, sepW: g.sep ? g.sep.width : 0 };
  if (S.weekday.on) sp.weekday = { x: S.weekday.x, y: S.weekday.y };
  return sp;
}

// ---------- drawing ----------
function photoScale() {
  if (!photo) return 1;
  return Math.max(SCREEN / photo.width, SCREEN / photo.height) * crop.zoom;
}

const MIN_ZOOM = 0.2, MAX_ZOOM = 6;

/** Zoom (relative to "fill the screen") at which the whole photo fits inside the round screen. */
function wholePhotoZoom() {
  if (!photo) return 1;
  const cover = Math.max(SCREEN / photo.width, SCREEN / photo.height);
  return Math.max(MIN_ZOOM, (SCREEN / Math.hypot(photo.width, photo.height)) / cover);
}

/**
 * Zoomed in, the photo must cover the screen; zoomed out (photo smaller than the screen along an
 * axis), the photo can move anywhere as long as it stays fully on screen along that axis.
 */
function clampCrop() {
  if (!photo) return;
  const half = R / photoScale();
  const clampAxis = (c, len) => Math.min(Math.max(c, Math.min(half, len - half)), Math.max(half, len - half));
  crop.cx = clampAxis(crop.cx, photo.width);
  crop.cy = clampAxis(crop.cy, photo.height);
}

// Blurred, slightly darkened copy of the photo that fills the space around a zoomed-out photo.
let blurred = null;
function makeBlurred() {
  blurred = null;
  if (!photo) return;
  const tiny = makeCanvas(24, 24);
  const t = tiny.getContext('2d');
  const cover = Math.max(24 / photo.width, 24 / photo.height);
  t.imageSmoothingEnabled = true; t.imageSmoothingQuality = 'high';
  t.drawImage(photo, 12 - photo.width * cover / 2, 12 - photo.height * cover / 2, photo.width * cover, photo.height * cover);
  const mid = makeCanvas(96, 96); // two-step upscale = smooth blur in every browser (no ctx.filter needed)
  const m = mid.getContext('2d');
  m.imageSmoothingEnabled = true; m.imageSmoothingQuality = 'high';
  m.drawImage(tiny, 0, 0, 96, 96);
  m.fillStyle = 'rgba(0,0,0,0.3)'; m.fillRect(0, 0, 96, 96);
  blurred = mid;
}

function drawBackground(ctx, size, { noDim = false } = {}) {
  const k = size / SCREEN;
  ctx.fillStyle = S.fill === 'color' ? S.fillColor : '#000';
  ctx.fillRect(0, 0, size, size);
  if (!photo) return;
  const s = photoScale() * k;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (S.fill === 'blur' && blurred && crop.zoom < 1) ctx.drawImage(blurred, 0, 0, size, size);
  ctx.drawImage(photo, size / 2 - crop.cx * s, size / 2 - crop.cy * s, photo.width * s, photo.height * s);
  if (crop.dim > 0 && !noDim) {
    ctx.fillStyle = `rgba(0,0,0,${crop.dim})`;
    ctx.fillRect(0, 0, size, size);
  }
}

/** Draw the text blocks the way the watch will: same images, same positions. */
function drawText(ctx, g, when, k = 1) {
  const pos = piecePositions(spec(g));
  const two = (n) => String(n).padStart(2, '0');
  const put = (img, p) => ctx.drawImage(img, p.x * k, p.y * k, img.width * k, img.height * k);
  const putNumber = (digits, value, p) => {
    const s = two(value);
    put(digits[+s[0]], p);
    put(digits[+s[1]], { x: p.x + digits[0].width, y: p.y });
  };
  if (pos.hours) {
    // The watch's own 12/24-hour setting decides this, not the face.
    const h12 = S.preview12h ? ((when.getHours() + 11) % 12) + 1 : when.getHours();
    putNumber(g.timeDigits, h12, pos.hours);
    put(g.colon, pos.colon);
    putNumber(g.timeDigits, when.getMinutes(), pos.minutes);
  }
  if (pos.ampm && S.preview12h) put(when.getHours() < 12 ? g.am : g.pm, pos.ampm);
  if (pos.day) {
    putNumber(g.dateDigits, when.getDate(), pos.day);
    if (pos.sep) put(g.sep, pos.sep);
    putNumber(g.dateDigits, when.getMonth() + 1, pos.month);
  }
  if (pos.weekday) put(g.days[(when.getDay() + 6) % 7], pos.weekday);
}

let selected = 'time';
let guide = null;
const view = $('view');
const vctx = view.getContext('2d');

function outsideCircle(x, y, w, h) {
  return [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].some(([px, py]) => Math.hypot(px - R, py - R) > R + 0.5);
}

function render() {
  const g = glyphs();
  clampBlocks(g);
  const size = view.width;
  vctx.save();
  vctx.clearRect(0, 0, size, size);
  drawBackground(vctx, size);
  drawText(vctx, g, new Date(), VIEW_SCALE);
  const warn = [];
  for (const k of activeKeys()) {
    const { w, h } = blockSize(k, g);
    const out = outsideCircle(S[k].x, S[k].y, w, h);
    if (out) warn.push(`${ELEMENTS.find(e => e.key === k).title} may be cut off by the round screen.`);
    if (k === selected || out) {
      vctx.setLineDash([8, 6]);
      vctx.lineWidth = 2;
      vctx.strokeStyle = out ? '#ff5a4f' : '#4c8dff';
      vctx.strokeRect(S[k].x * VIEW_SCALE, S[k].y * VIEW_SCALE, w * VIEW_SCALE, h * VIEW_SCALE);
    }
  }
  // overlapping blocks (the later one would hide the earlier one on the watch)
  const keys = activeKeys();
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const A = blockSize(keys[i], g), B = blockSize(keys[j], g);
    const a = S[keys[i]], b = S[keys[j]];
    if (a.x < b.x + B.w && b.x < a.x + A.w && a.y < b.y + B.h && b.y < a.y + A.h) {
      const t = (k) => ELEMENTS.find(e => e.key === k).title;
      warn.push(`${t(keys[i])} overlaps ${t(keys[j])}.`);
    }
  }
  if (guide != null) {
    vctx.setLineDash([]);
    vctx.strokeStyle = 'rgba(76,141,255,.8)';
    vctx.lineWidth = 2;
    vctx.beginPath(); vctx.moveTo(guide * VIEW_SCALE, 0); vctx.lineTo(guide * VIEW_SCALE, size); vctx.stroke();
  }
  vctx.restore();
  const wEl = $('warnings');
  wEl.textContent = warn.join('\n');
  if (warn.some(w => w.includes('overlaps'))) {
    const fix = document.createElement('button');
    fix.type = 'button'; fix.textContent = 'Arrange neatly';
    fix.style.cssText = 'margin-left:8px;padding:2px 10px;font-size:12px';
    fix.onclick = () => { arrange(); changed(); };
    wEl.appendChild(fix);
  }
  $('dropHint').style.display = photo ? 'none' : 'flex';
  document.querySelectorAll('section[data-key]').forEach(sec => {
    sec.classList.toggle('selected', sec.dataset.key === selected);
    const k = sec.dataset.key, note = sec.querySelector('.fitnote');
    const used = g.sizes[k];
    note.textContent = used && used < S[k].size ? `Shrunk to ${used} so it fits the screen.` : '';
  });
}

// ---------- element controls ----------
function seg(options, value, onPick) {
  const wrap = document.createElement('span');
  wrap.className = 'seg';
  for (const [val, label] of options) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label;
    b.classList.toggle('on', val === value);
    b.onclick = () => { onPick(val); wrap.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); };
    wrap.appendChild(b);
  }
  return wrap;
}

/**
 * Colour input + white/black quick swatches + "Pick" (tap the photo to take a colour from it).
 * get() returns the current '#rrggbb'; set(hex) applies a new one.
 */
function colorControl(label, get, set) {
  const wrap = document.createElement('span');
  wrap.className = 'row';
  wrap.style.margin = '0';
  const lab = document.createElement('label');
  if (label) lab.append(document.createTextNode(label + ' '));
  const inp = document.createElement('input');
  inp.type = 'color'; inp.value = get();
  inp.oninput = () => set(inp.value);
  lab.appendChild(inp);
  wrap.appendChild(lab);
  const apply = (hex) => { inp.value = hex; set(hex); };
  for (const [hex, name] of [['#ffffff', 'White'], ['#000000', 'Black']]) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'swatch'; b.title = name; b.setAttribute('aria-label', name);
    b.style.background = hex;
    b.onclick = () => apply(hex);
    wrap.appendChild(b);
  }
  const pick = document.createElement('button');
  pick.type = 'button'; pick.textContent = 'Pick from photo';
  pick.onclick = () => startPick(apply);
  wrap.appendChild(pick);
  return wrap;
}

// ---------- colour picking from the photo ----------
let picking = null;
function startPick(apply) {
  if (!photo) { setStatus('Choose a photo first.', 'err'); return; }
  picking = apply;
  $('pickBanner').hidden = false;
  view.style.cursor = 'crosshair';
}
function endPick() {
  picking = null;
  $('pickBanner').hidden = true;
  view.style.cursor = 'grab';
}
/** Average colour of a 5x5 spot of the photo (without the Darken overlay) at screen point p. */
function sampleColor(p) {
  const c = makeCanvas(SCREEN, SCREEN);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  drawBackground(ctx, SCREEN, { noDim: true });
  const x = Math.min(SCREEN - 5, Math.max(0, Math.round(p.x) - 2)), y = Math.min(SCREEN - 5, Math.max(0, Math.round(p.y) - 2));
  const d = ctx.getImageData(x, y, 5, 5).data;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  const n = d.length / 4;
  return '#' + [r, g, b].map(v => Math.round(v / n).toString(16).padStart(2, '0')).join('');
}

// ---------- tabs (phones show one group of controls at a time) ----------
const TABS = [['photo', 'Photo'], ['style', 'Font'], ['time', 'Time'], ['ampm', 'AM/PM'], ['date', 'Date'], ['weekday', 'Day'], ['save', 'Save']];
let currentTab = 'photo';
function buildTabs() {
  const nav = $('tabs');
  nav.innerHTML = '';
  for (const [key, label] of TABS) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.dataset.tab = key;
    b.onclick = () => setTab(key);
    nav.appendChild(b);
  }
}
function setTab(key) {
  currentTab = key;
  document.querySelectorAll('section[data-tab]').forEach(s => s.classList.toggle('active-tab', s.dataset.tab === key));
  document.querySelectorAll('#tabs button').forEach(b => {
    b.classList.toggle('on', b.dataset.tab === key);
    if (b.dataset.tab === key && b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  if (ELEMENTS.some(e => e.key === key)) { selected = key; render(); }
  const ps = $('panelScroll'); if (ps) ps.scrollTop = 0;
}

function buildSections() {
  const host = $('elementSections');
  host.innerHTML = '';
  for (const e of ELEMENTS) {
    const el = S[e.key];
    const sec = document.createElement('section');
    sec.dataset.key = e.key;
    sec.dataset.tab = e.key;
    sec.addEventListener('pointerdown', () => { selected = e.key; render(); });

    const h = document.createElement('h2');
    const on = document.createElement('input');
    on.type = 'checkbox'; on.checked = el.on;
    if (e.key === 'time') { on.disabled = true; on.checked = el.on = true; on.title = 'The time is always shown'; }
    on.onchange = () => { el.on = on.checked; changed(); };
    h.append(on, document.createTextNode(e.title));
    sec.appendChild(h);

    const r1 = document.createElement('div'); r1.className = 'row';
    const lab = document.createElement('label'); lab.textContent = 'Size ';
    const rng = document.createElement('input');
    rng.type = 'range'; rng.min = e.size[0]; rng.max = e.size[1]; rng.step = 1; rng.value = el.size;
    const val = document.createElement('span'); val.className = 'val'; val.textContent = el.size;
    rng.oninput = () => {
      // keep the block's centre where it is while resizing
      const active = activeKeys().includes(e.key);
      const b0 = active ? blockSize(e.key, glyphs()) : null;
      el.size = +rng.value; val.textContent = el.size;
      if (b0) { const b1 = blockSize(e.key, glyphs()); el.x = Math.round(el.x + (b0.w - b1.w) / 2); el.y = Math.round(el.y + (b0.h - b1.h) / 2); }
      changed();
    };
    lab.appendChild(rng);
    r1.append(lab, val);
    sec.appendChild(r1);
    const rc = document.createElement('div'); rc.className = 'row';
    rc.append(colorControl('Colour', () => el.color, v => {
      el.color = v;
      changed();
    }));
    sec.appendChild(rc);
    const ro = document.createElement('div'); ro.className = 'row';
    const ol = document.createElement('label');
    const olc = document.createElement('input'); olc.type = 'checkbox'; olc.checked = el.outline;
    olc.onchange = () => { el.outline = olc.checked; changed(); };
    ol.append(olc, document.createTextNode('Outline'));
    ro.append(ol, colorControl('', () => el.outlineColor, v => { el.outlineColor = v; el.outline = olc.checked = true; changed(); }));
    sec.appendChild(ro);

    const r2 = document.createElement('div'); r2.className = 'row';
    const center = document.createElement('button'); center.type = 'button'; center.textContent = 'Centre left–right';
    center.onclick = () => { if (!activeKeys().includes(e.key)) return; const b = blockSize(e.key, glyphs()); el.x = Math.round(R - b.w / 2); selected = e.key; changed(); };
    r2.appendChild(center);
    if (e.key === 'ampm') {
      r2.appendChild(seg([[false, 'AM'], [true, 'am']], el.lower, v => { el.lower = v; changed(); }));
    }
    if (e.key === 'date') {
      const l = document.createElement('label'); l.textContent = 'Between day and month ';
      const s = document.createElement('select');
      for (const [v, t] of [[' ', 'space'], ['/', '/'], ['-', '-'], ['.', '.'], ['', 'nothing']]) {
        const o = document.createElement('option'); o.value = v; o.textContent = t; o.selected = el.sep === v; s.appendChild(o);
      }
      s.onchange = () => { el.sep = s.value; changed(); };
      l.appendChild(s); r2.appendChild(l);
    }
    if (e.key === 'weekday') {
      const l = document.createElement('label'); l.textContent = 'Style ';
      const s = document.createElement('select');
      for (const v of Object.keys(WEEKDAYS)) {
        const o = document.createElement('option'); o.value = v; o.textContent = WEEKDAYS[v][6]; o.selected = el.style === v; s.appendChild(o);
      }
      s.onchange = () => { el.style = s.value; changed(); };
      l.appendChild(s); r2.appendChild(l);
    }
    sec.appendChild(r2);
    const fit = document.createElement('div'); fit.className = 'small fitnote';
    sec.appendChild(fit);
    if (e.key === 'ampm') {
      const n = document.createElement('div'); n.className = 'small';
      n.textContent = 'Shown only while the watch uses 12-hour time.';
      sec.appendChild(n);
    }
    host.appendChild(sec);
  }
}

function changed() {
  save();
  render();
  $('build').disabled = !photo;
}

// ---------- photo loading ----------
function setRotatedPhoto() {
  if (!photoSource) return;
  const w = photoSource.naturalWidth || photoSource.width, h = photoSource.naturalHeight || photoSource.height;
  // keep memory sane on very large phone photos
  const maxSide = 2400;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const sw = Math.round(w * k), sh = Math.round(h * k);
  const swap = rotation % 180 !== 0;
  const c = makeCanvas(swap ? sh : sw, swap ? sw : sh);
  const g = c.getContext('2d');
  g.translate(c.width / 2, c.height / 2);
  g.rotate(rotation * Math.PI / 180);
  g.drawImage(photoSource, -sw / 2, -sh / 2, sw, sh);
  photo = c;
  makeBlurred();
}

function fitPhoto() {
  if (!photo) return;
  crop.zoom = 1; crop.cx = photo.width / 2; crop.cy = photo.height / 2;
  $('zoom').value = 1; $('zoomVal').textContent = '1.00×';
}

/** Message under the preview (visible on phones too, unlike the Save tab's status line). */
function notice(text, cls = '') { const n = $('notice'); n.textContent = text; n.className = cls; }

// HEIC support: the decoder is embedded as text (id heicLib) and started on first use.
let heicReady = null;
function loadHeicDecoder() {
  if (window.HeicTo) return Promise.resolve(window.HeicTo);
  if (!heicReady) {
    heicReady = new Promise((resolve, reject) => {
      const src = document.getElementById('heicLib');
      if (!src) { reject(new Error('HEIC support is not included in this page')); return; }
      const s = document.createElement('script');
      s.src = URL.createObjectURL(new Blob([src.textContent], { type: 'text/javascript' }));
      s.onload = () => (window.HeicTo ? resolve(window.HeicTo) : reject(new Error('HEIC decoder did not start')));
      s.onerror = () => reject(new Error('HEIC decoder did not load'));
      document.head.appendChild(s);
    });
    heicReady.catch(() => { heicReady = null; });
  }
  return heicReady;
}
const isHeicName = (f) => /^image\/hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test(f.name);

/** Decode any supported image file into something drawImage can use. */
function decodeWithBrowser(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('browser cannot decode')); };
    img.src = url;
  });
}
async function decodeHeic(file) {
  notice('Converting HEIC photo… (first time takes a few seconds)');
  const HeicTo = await loadHeicDecoder();
  return HeicTo({ blob: file, type: 'bitmap' });
}

let loadSeq = 0;
async function loadFile(file) {
  const looksLikeImage = file && (file.type.startsWith('image/') || (!file.type && /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(file.name)));
  if (!looksLikeImage) { notice('That is not an image file.', 'err'); return; }
  const seq = ++loadSeq; // a newer pick wins if two decodes overlap
  let img;
  try {
    if (isHeicName(file)) {
      // Safari can show HEIC itself; everyone else needs the decoder.
      try { img = await decodeWithBrowser(file); } catch { img = await decodeHeic(file); }
    } else {
      try { img = await decodeWithBrowser(file); } catch (e) {
        // Some phones hand over HEIC photos as JPEG/unknown type: try the HEIC decoder before giving up.
        img = await decodeHeic(file);
      }
    }
  } catch (err) {
    if (seq === loadSeq) notice('Could not open that photo. Try a JPEG or PNG (or share the photo as JPEG from the gallery).', 'err');
    console.error(err);
    return;
  }
  if (seq !== loadSeq) return;
  photoSource = img; rotation = 0;
  setRotatedPhoto(); fitPhoto();
  const base = file.name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 40);
  if (base && $('fileName').value === 'our-photo-face') $('fileName').value = `${base}-face`;
  notice('');
  setStatus('');
  changed();
}

$('photoInput').onchange = (ev) => loadFile(ev.target.files[0]);
const wrap = document.querySelector('.canvas-wrap');
wrap.addEventListener('dragover', (ev) => { ev.preventDefault(); });
wrap.addEventListener('drop', (ev) => { ev.preventDefault(); loadFile(ev.dataTransfer.files[0]); });
$('zoom').oninput = () => {
  crop.zoom = +$('zoom').value; $('zoomVal').textContent = `${crop.zoom.toFixed(2)}×`;
  clampCrop(); render();
};
$('dim').oninput = () => { crop.dim = +$('dim').value; $('dimVal').textContent = `${Math.round(crop.dim * 100)}%`; render(); };
$('rotate').onclick = () => { if (!photoSource) return; rotation = (rotation + 90) % 360; setRotatedPhoto(); fitPhoto(); render(); };
$('resetPhoto').onclick = () => { fitPhoto(); render(); };
$('wholePhoto').onclick = () => {
  if (!photo) return;
  crop.zoom = wholePhotoZoom(); crop.cx = photo.width / 2; crop.cy = photo.height / 2;
  $('zoom').value = crop.zoom; $('zoomVal').textContent = `${crop.zoom.toFixed(2)}×`;
  render();
};
$('fill').value = S.fill;
const fillColor = colorControl('', () => S.fillColor, v => { S.fillColor = v; S.fill = 'color'; $('fill').value = 'color'; showFillColor(); changed(); });
$('fillColorBox').appendChild(fillColor);
const showFillColor = () => { $('fillColorBox').style.display = S.fill === 'color' ? '' : 'none'; };
showFillColor();
$('fill').onchange = () => { S.fill = $('fill').value; showFillColor(); changed(); };
$('pickCancel').onclick = endPick;

// ---------- dragging ----------
function toScreen(ev) {
  const r = view.getBoundingClientRect();
  return { x: (ev.clientX - r.left) / r.width * SCREEN, y: (ev.clientY - r.top) / r.height * SCREEN };
}
function hit(p) {
  const g = glyphs();
  for (const k of activeKeys().reverse()) {
    const { w, h } = blockSize(k, g);
    if (p.x >= S[k].x - 4 && p.x <= S[k].x + w + 4 && p.y >= S[k].y - 4 && p.y <= S[k].y + h + 4) return k;
  }
  return null;
}
let drag = null;
view.addEventListener('pointerdown', (ev) => {
  const p = toScreen(ev);
  if (picking) { const apply = picking; endPick(); apply(sampleColor(p)); return; }
  const k = hit(p);
  if (k) {
    if (k !== currentTab) setTab(k);
    selected = k; drag = { kind: 'el', k, start: p, x0: S[k].x, y0: S[k].y };
  }
  else if (photo) drag = { kind: 'photo', start: p, cx0: crop.cx, cy0: crop.cy };
  else return;
  try { view.setPointerCapture(ev.pointerId); } catch { /* synthetic or already released pointer */ }
  view.style.cursor = 'grabbing';
  render();
});
view.addEventListener('pointermove', (ev) => {
  if (!drag) return;
  const p = toScreen(ev);
  const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
  if (drag.kind === 'el') {
    const el = S[drag.k];
    const { w } = blockSize(drag.k, glyphs());
    let nx = Math.round(drag.x0 + dx);
    guide = null;
    if (Math.abs(nx + w / 2 - R) < 5) { nx = Math.round(R - w / 2); guide = R; }
    el.x = nx; el.y = Math.round(drag.y0 + dy);
  } else {
    const s = photoScale();
    crop.cx = drag.cx0 - dx / s; crop.cy = drag.cy0 - dy / s;
    clampCrop();
  }
  render();
});
const endDrag = () => { if (drag) { drag = null; guide = null; view.style.cursor = 'grab'; changed(); } };
view.addEventListener('pointerup', endDrag);
view.addEventListener('pointercancel', endDrag);
view.addEventListener('wheel', (ev) => {
  if (!photo) return;
  ev.preventDefault();
  crop.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, crop.zoom * Math.exp(-ev.deltaY * 0.0015)));
  $('zoom').value = crop.zoom; $('zoomVal').textContent = `${crop.zoom.toFixed(2)}×`;
  clampCrop(); render();
}, { passive: false });
document.addEventListener('keydown', (ev) => {
  if (!selected || !S[selected].on) return;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
  const step = ev.shiftKey ? 10 : 1;
  const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
  if (!d) return;
  ev.preventDefault();
  S[selected].x += d[0]; S[selected].y += d[1];
  changed();
});

// ---------- fonts ----------
/** True if the device really has this font (text measures differently from the fallback fonts). */
function fontInstalled(name) {
  if (GENERIC_FONTS.has(name)) return true;
  const c = makeCanvas(4, 4).getContext('2d');
  const sample = 'mmmmmmmmmmlli 0123456789 WMy';
  return ['monospace', 'serif', 'sans-serif'].some(fb => {
    c.font = `72px ${fb}`; const w0 = c.measureText(sample).width;
    c.font = `72px "${name}", ${fb}`; return Math.abs(c.measureText(sample).width - w0) > 0.5;
  });
}
const FONTS = [...EMBEDDED_FAMILIES, ...SYSTEM_FONTS.filter(f => !EMBEDDED_FAMILIES.includes(f) && fontInstalled(f))];
const fontCss = (name) => (GENERIC_FONTS.has(name) ? name : `"${name.replace(/["\\]/g, '')}", sans-serif`);

// Register the embedded fonts; until they have loaded, text would render in a fallback font.
const fontsReady = Promise.all(EMBEDDED_FONTS.map(f => {
  try {
    const face = new FontFace(f.family, `url(data:font/woff2;base64,${f.data})`, { weight: f.weight });
    document.fonts.add(face);
    return face.load().catch(() => null);
  } catch { return null; }
})).then(() => { glyphCache.clear(); render(); });

const FONT_SAMPLE = '08:27 PM Sun';

/** Apply a change that alters text sizes (font, weight) while keeping every block's centre in place. */
function keepCentres(change) {
  const g0 = glyphs();
  const before = Object.fromEntries(activeKeys().map(k => [k, blockSize(k, g0)]));
  change();
  const g1 = glyphs();
  for (const k of activeKeys()) {
    const b0 = before[k], b1 = blockSize(k, g1);
    if (!b0) continue;
    S[k].x = Math.round(S[k].x + (b0.w - b1.w) / 2);
    S[k].y = Math.round(S[k].y + (b0.h - b1.h) / 2);
  }
}
function buildFontPicker() {
  const host = $('fontPicker');
  host.innerHTML = '';
  for (const name of FONTS) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'font-row'; b.dataset.font = name;
    b.classList.toggle('on', name === S.font);
    const sample = document.createElement('span');
    sample.className = 'font-sample'; sample.textContent = FONT_SAMPLE;
    sample.style.fontFamily = fontCss(name); sample.style.fontWeight = S.weight;
    const label = document.createElement('span');
    label.className = 'font-name'; label.textContent = name;
    b.append(sample, label);
    b.onclick = () => { keepCentres(() => { S.font = name; }); updateFontPicker(); changed(); };
    host.appendChild(b);
  }
}
function updateFontPicker() {
  document.querySelectorAll('#fontPicker .font-row').forEach(b => {
    b.classList.toggle('on', b.dataset.font === S.font);
    b.querySelector('.font-sample').style.fontWeight = S.weight;
  });
}

// ---------- style controls ----------
if (!FONTS.includes(S.font)) S.font = FONTS[0]; // e.g. a Mac font saved, page opened on a phone
buildFontPicker();
$('weight').value = S.weight;
$('weight').onchange = () => { keepCentres(() => { S.weight = $('weight').value; }); updateFontPicker(); changed(); };
$('faceId').value = S.faceId;
$('newId').onclick = () => { S.faceId = randomFaceId(); $('faceId').value = S.faceId; save(); setStatus(`New face ID ${S.faceId}: the next download installs as an extra face.`); };
$('faceId').onchange = () => {
  const v = Math.round(+$('faceId').value);
  if (v >= 1000 && v <= MAX_FACE_ID) S.faceId = v; else $('faceId').value = S.faceId;
  save();
};
$('preview12h').value = S.preview12h ? '12' : '24';
$('preview12h').onchange = () => { S.preview12h = $('preview12h').value === '12'; changed(); };
$('compress').checked = S.compress;
$('compress').onchange = () => { S.compress = $('compress').checked; save(); };

// ---------- build ----------
function setStatus(text, cls = '') { const s = $('status'); s.textContent = text; s.className = cls; }

function pixelsOf(canvas) {
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
  return { pixels: new Uint8Array(d.data.buffer.slice(0)), width: canvas.width, height: canvas.height };
}

function sameJson(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

$('build').onclick = async () => {
  if (!photo) return;
  try {
    setStatus('Making the face…');
    await new Promise(r => setTimeout(r, 20));
    await fontsReady; // never build with a fallback font
    const g = glyphs();
    clampBlocks(g);
    const bg = makeCanvas(SCREEN, SCREEN);
    const bctx = bg.getContext('2d');
    bctx.beginPath(); bctx.arc(R, R, R, 0, Math.PI * 2); bctx.clip(); // corners transparent, like real faces
    drawBackground(bctx, SCREEN);
    // preview (shown in the watch's face list): photo + text at 10:08, round
    const full = makeCanvas(SCREEN, SCREEN);
    const fctx = full.getContext('2d');
    drawBackground(fctx, SCREEN);
    const sample = new Date(); sample.setHours(10, 8);
    drawText(fctx, g, sample);
    const pv = makeCanvas(PREVIEW, PREVIEW);
    const pctx = pv.getContext('2d');
    pctx.beginPath(); pctx.arc(PREVIEW / 2, PREVIEW / 2, PREVIEW / 2, 0, Math.PI * 2); pctx.clip();
    pctx.imageSmoothingQuality = 'high';
    pctx.drawImage(full, 0, 0, PREVIEW, PREVIEW);

    const design = { background: pixelsOf(bg), preview: pixelsOf(pv), faceId: S.faceId };
    if (S.time.on) {
      design.time = { x: S.time.x, y: S.time.y, digits: g.timeDigits.map(pixelsOf), colon: pixelsOf(g.colon) };
      if (S.ampm.on) design.ampm = { x: S.ampm.x, y: S.ampm.y, am: pixelsOf(g.am), pm: pixelsOf(g.pm) };
    }
    if (S.date.on) design.date = { x: S.date.x, y: S.date.y, digits: g.dateDigits.map(pixelsOf), sep: g.sep ? pixelsOf(g.sep) : null };
    if (S.weekday.on) design.weekday = { x: S.weekday.x, y: S.weekday.y, days: g.days.map(pixelsOf) };

    const { bin, uncompressed, parameters, images } = buildFaceBin(design);
    const out = S.compress ? bin : uncompressed;

    // Self-check 1: the strict QuickLZ decoder must give back exactly the uncompressed file.
    if (S.compress) {
      const plain = strictUncompressFace(out, true);
      if (plain.length !== uncompressed.length || plain.some((b, i) => b !== uncompressed[i])) throw new Error('self-check failed: compressed file does not decode back exactly');
    }
    // Self-check 2: parse it back; layout and every image pixel must match what was meant.
    const back = parseTRexPro(out.slice().buffer);
    if (!sameJson(back.parameters, parameters)) throw new Error('self-check failed: layout read back differently');
    if (back.images.length !== images.length) throw new Error('self-check failed: image count');
    back.images.forEach((im, i) => {
      if (im.width !== images[i].width || im.height !== images[i].height) throw new Error(`self-check failed: image ${i} size`);
      const a = im.pixels, b = images[i].pixels;
      for (let k = 0; k < b.length; k++) if (a[k] !== b[k]) throw new Error(`self-check failed: image ${i} pixels`);
    });

    const name = ($('fileName').value.trim().replace(/[^\p{L}\p{N}_-]+/gu, '-') || 'photo-face') + '.bin';
    const blob = new Blob([out], { type: 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    setStatus(`Saved ${name} (${Math.round(out.length / 1024)} KB, ${images.length} images, face ID ${S.faceId}).\nRead back and checked OK.`, 'ok');
  } catch (err) {
    console.error(err);
    setStatus(`Could not make the face: ${err.message}`, 'err');
  }
};

$('arrange').onclick = () => { arrange(); changed(); };
$('resetAll').onclick = () => {
  const keep = { faceId: S.faceId, compress: S.compress, preview12h: S.preview12h, fill: S.fill, fillColor: S.fillColor };
  S = { ...defaults(), ...keep };
  buildSections();
  updateFontPicker(); $('weight').value = S.weight; $('preview12h').value = S.preview12h ? '12' : '24';
  setTab(currentTab);
  arrange(); changed();
};

buildTabs();
buildSections();
setTab('photo');
if (firstRun) arrange();
render();
setInterval(() => { if (!drag) render(); }, 15000);
