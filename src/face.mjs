// Turns a simple design (photo + time / AM-PM / date / weekday blocks) into T-Rex Pro face
// parameters and images. The structure copies what real, working T-Rex Pro faces use
// (see test/fixtures notes in README.md). Shared by the browser page and the Node tests.

import { writeTRexPro, compressFace, nudgeTail, SCREEN, PREVIEW } from './trexpro.mjs';

const range = (imageIndex, count) => ({ Language: 2, ImageRange: { ImageIndex: imageIndex, ImagesCount: count } });

function textImage(x, y, imageIndex, count, extra = {}) {
  return { X: x, Y: y, ImageRange: range(imageIndex, count), ...extra };
}

/**
 * Where every piece is drawn (top-left corners), for both the watch parameters and the page preview.
 * `spec` = { time?: {x,y,digitW,colonW}, ampm?: {x,y}, date?: {x,y,digitW,sepW}, weekday?: {x,y} }
 */
export function piecePositions(spec) {
  const p = {};
  if (spec.time) {
    const { x, y, digitW, colonW } = spec.time;
    p.hours = { x, y };
    p.colon = { x: x + 2 * digitW, y };
    p.minutes = { x: x + 2 * digitW + colonW, y };
  }
  if (spec.ampm) p.ampm = { x: spec.ampm.x, y: spec.ampm.y };
  if (spec.date) {
    const { x, y, digitW, sepW } = spec.date;
    p.day = { x, y };
    p.sep = sepW ? { x: x + 2 * digitW, y } : null;
    p.month = { x: x + 2 * digitW + (sepW || 0), y };
  }
  if (spec.weekday) p.weekday = { x: spec.weekday.x, y: spec.weekday.y };
  return p;
}

const checkImg = (img, what) => {
  if (!img || !(img.width > 0) || !(img.height > 0) || !img.pixels) throw new Error(`missing image: ${what}`);
  if (img.width > SCREEN || img.height > SCREEN) throw new Error(`${what} is larger than the screen`);
  return img;
};
const checkPos = (v, what) => {
  if (!Number.isInteger(v) || v < 0 || v >= SCREEN) throw new Error(`${what} position ${v} is outside the screen`);
  return v;
};
const sameSize = (imgs, what) => {
  imgs.forEach((im, i) => checkImg(im, `${what} ${i}`));
  if (imgs.some(im => im.width !== imgs[0].width || im.height !== imgs[0].height)) throw new Error(`${what} images must share one size`);
};

/**
 * design = {
 *   background: img 360x360, preview: img 220x220, faceId,
 *   time:    { x, y, digits: img[10], colon: img },                 // "08:27" (hours zero-padded)
 *   ampm:    { x, y, am: img, pm: img } | null,                    // shown by the watch in 12-hour mode
 *   date:    { x, y, digits: img[10], sep: img | null } | null,     // day then month: "29 11"
 *   weekday: { x, y, days: img[7] (Mon..Sun) } | null,
 * }
 * img = { pixels: RGBA (straight alpha), width, height }
 */
export function buildFaceParameters(design) {
  const images = [];
  const add = (img) => { images.push(img); return images.length; }; // ImageIndex is 1-based

  checkImg(design.background, 'background');
  if (design.background.width !== SCREEN || design.background.height !== SCREEN) throw new Error('background must be 360x360');
  checkImg(design.preview, 'preview');
  if (design.preview.width !== PREVIEW || design.preview.height !== PREVIEW) throw new Error('preview must be 220x220');

  const bgIndex = add(design.background);
  const parameters = { Background: { Preview: null, ImageIndex: bgIndex } };

  const spec = {};
  if (design.time) {
    const t = design.time;
    sameSize(t.digits, 'time digit');
    if (t.digits.length !== 10) throw new Error('time needs 10 digit images');
    checkImg(t.colon, 'colon');
    spec.time = { x: t.x, y: t.y, digitW: t.digits[0].width, colonW: t.colon.width };
  }
  if (design.ampm) {
    sameSize([design.ampm.am, design.ampm.pm], 'AM/PM');
    spec.ampm = { x: design.ampm.x, y: design.ampm.y };
  }
  if (design.date) {
    const d = design.date;
    sameSize(d.digits, 'date digit');
    if (d.digits.length !== 10) throw new Error('date needs 10 digit images');
    if (d.sep) checkImg(d.sep, 'date separator');
    spec.date = { x: d.x, y: d.y, digitW: d.digits[0].width, sepW: d.sep ? d.sep.width : 0 };
  }
  if (design.weekday) {
    sameSize(design.weekday.days, 'weekday');
    if (design.weekday.days.length !== 7) throw new Error('weekday needs 7 images (Mon..Sun)');
    spec.weekday = { x: design.weekday.x, y: design.weekday.y };
  }
  const pos = piecePositions(spec);
  const sizes = {
    hours: design.time && [2 * design.time.digits[0].width, design.time.digits[0].height],
    colon: design.time && [design.time.colon.width, design.time.colon.height],
    minutes: design.time && [2 * design.time.digits[0].width, design.time.digits[0].height],
    ampm: design.ampm && [design.ampm.am.width, design.ampm.am.height],
    day: design.date && [2 * design.date.digits[0].width, design.date.digits[0].height],
    sep: design.date?.sep && [design.date.sep.width, design.date.sep.height],
    month: design.date && [2 * design.date.digits[0].width, design.date.digits[0].height],
    weekday: design.weekday && [design.weekday.days[0].width, design.weekday.days[0].height],
  };
  for (const [name, v] of Object.entries(pos)) {
    if (!v) continue;
    checkPos(v.x, `${name} x`); checkPos(v.y, `${name} y`);
    const [w, h] = sizes[name];
    if (v.x + w > SCREEN || v.y + h > SCREEN) throw new Error(`${name} does not fit on the screen (make it smaller or move it)`);
  }

  if (design.time) {
    const t = design.time;
    const digitsIndex = add(t.digits[0]);
    t.digits.slice(1).forEach(add);
    const colonIndex = add(t.colon);
    const digital = {
      HoursMinutesSeconds: [
        {
          Type: 0, Independent: true,
          Text: { Image: textImage(pos.hours.x, pos.hours.y, digitsIndex, 10), Alignment: 'Left', Spacing: 0, ZeroPadding: 1, Unknown6: 0 },
          Separator: { Coordinates: { X: pos.colon.x, Y: pos.colon.y }, ImageIndex: colonIndex },
        },
        {
          Type: 1, Independent: true,
          Text: { Image: textImage(pos.minutes.x, pos.minutes.y, digitsIndex, 10), Alignment: 'Left', Spacing: 0, ZeroPadding: 0, Unknown6: 0 },
        },
      ],
    };
    if (design.ampm) {
      const amIndex = add(design.ampm.am);
      const pmIndex = add(design.ampm.pm);
      digital.AM = { Coordinates: { X: pos.ampm.x, Y: pos.ampm.y }, ImageRange: range(amIndex, 1) };
      digital.PM = { Coordinates: { X: pos.ampm.x, Y: pos.ampm.y }, ImageRange: range(pmIndex, 1) };
    }
    parameters.Time = { Digital: digital };
  } else if (design.ampm) {
    throw new Error('AM/PM needs the time block');
  }

  if (design.date || design.weekday) {
    const date = {};
    if (design.date) {
      const d = design.date;
      const digitsIndex = add(d.digits[0]);
      d.digits.slice(1).forEach(add);
      const dayExtra = {};
      if (d.sep) dayExtra.SuffixImage = range(add(d.sep), 1);
      date.YearMonthDay = [
        // Type 1 = month, Type 2 = day (same order as the reference face; the day carries the separator)
        { Type: 1, Independent: true, Text: { Image: textImage(pos.month.x, pos.month.y, digitsIndex, 10), Alignment: 'Left', Spacing: 0, ZeroPadding: 1, Unknown6: 0 } },
        { Type: 2, Independent: true, Text: { Image: textImage(pos.day.x, pos.day.y, digitsIndex, 10, dayExtra), Alignment: 'Left', Spacing: 0, ZeroPadding: 1, Unknown6: 0 } },
      ];
    }
    if (design.weekday) {
      const wIndex = add(design.weekday.days[0]);
      design.weekday.days.slice(1).forEach(add);
      date.Week = { Independent: true, Text: { Image: textImage(pos.weekday.x, pos.weekday.y, wIndex, 7), ZeroPadding: 0, Unknown6: 1 } };
    }
    parameters.System = { Date: date };
  }

  // The preview goes last (as in real faces): the raw, uncompressed tail of the file then always
  // falls inside its pixel data.
  parameters.Background.Preview = range(add(design.preview), 1);
  return { parameters, images, positions: pos };
}

/** Full pipeline: design -> compressed .bin bytes. */
export function buildFaceBin(design) {
  const { parameters, images } = buildFaceParameters(design);
  const written = writeTRexPro(parameters, images, design.faceId);
  // nudgeTail may change one preview pixel byte by 2; `uncompressed` is exactly what `bin` decodes to.
  const file = nudgeTail(written.file, written.imageStarts);
  if (file !== written.file) {
    // mirror the nudged byte into the RGBA copy of the image it belongs to (file pixels are BGRA)
    let p = 0; while (file[p] === written.file[p]) p++;
    let idx = written.imageStarts.length - 1; while (written.imageStarts[idx] > p) idx--;
    const k = p - written.imageStarts[idx] - 24, ch = k % 4, px = k - ch;
    const rgbaIndex = px + (ch === 0 ? 2 : ch === 2 ? 0 : ch);
    const pixels = Uint8Array.from(images[idx].pixels);
    pixels[rgbaIndex] = file[p];
    images[idx] = { ...images[idx], pixels };
  }
  return { bin: compressFace(file, written.imageStarts), uncompressed: file, parameters, images };
}
