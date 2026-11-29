// Node tests. Run: npm test
// Fixtures (real T-Rex Pro faces from amazfitwatchfaces.com, not committed): test/fixtures/*.bin
import fs from 'fs';
import path from 'path';
import assert from 'assert/strict';
import { fileURLToPath } from 'url';
import { uncompressFile } from 'watchface-js-src/watchFaceBinTools/compressedFilesUtils.js';
import { parseTRexPro, writeTRexPro, uncompress, compressFace, qlzCompressBlock, COMPRESSION_START } from '../src/trexpro.mjs';
import { buildFaceBin, buildFaceParameters } from '../src/face.mjs';
import { strictQlzDecompress, strictUncompressFace } from '../src/qlzdecode.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.join(here, '..', 'test', 'fixtures');
let failures = 0, passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`ok   ${name}`); }
  catch (e) { failures++; console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 4).join('\n     ')}`); }
}
const ab = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
const silence = (fn) => { const l = console.log; console.log = () => {}; try { return fn(); } finally { console.log = l; } };

// ---------------------------------------------------------------------------------------------
const fixtures = fs.existsSync(fixturesDir) ? fs.readdirSync(fixturesDir).filter(f => f.endsWith('.bin')) : [];
if (!fixtures.length) console.log('note: no fixtures in test/fixtures, real-face tests skipped');

for (const f of fixtures) {
  const raw = new Uint8Array(fs.readFileSync(path.join(fixturesDir, f)));
  const orig = silence(() => uncompress(ab(raw)));

  test(`${f}: strict QuickLZ decoder reads the real file`, () => {
    const mine = strictUncompressFace(raw, false);
    assert.deepEqual(mine, orig);
  });

  test(`${f}: writer reproduces the real file, padding included (except 2 unknown header fields)`, () => {
    const { parameters, images } = silence(() => parseTRexPro(ab(raw)));
    const id = new DataView(orig.buffer).getUint32(18, true);
    const { file, imageStarts } = writeTRexPro(parameters, images, id);
    assert.equal(file.length, orig.length);
    const ignore = new Set([12, 13, 14, 15, 22, 23, 24, 25]); // unknown fields copied from bluegray
    const diffs = [];
    for (let i = 0; i < file.length; i++) if (file[i] !== orig[i] && !ignore.has(i)) diffs.push(i);
    assert.deepEqual(diffs.slice(0, 10), [], `differs at ${diffs.length} bytes`);
  });

  test(`${f}: compressor reproduces the real compressed file byte for byte`, () => {
    const out = compressFace(orig.slice());
    let first = -1;
    for (let i = 0; i < Math.max(out.length, raw.length); i++) if (out[i] !== raw[i]) { first = i; break; }
    assert.equal(first, -1, `first difference at byte ${first} (ours ${out.length}, real ${raw.length})`);
  });

  test(`${f}: compressor output decodes back (strict + watchface-js)`, () => {
    const out = compressFace(orig.slice());
    const a = strictUncompressFace(out);
    assert.deepEqual(a, orig);
    const b = Uint8Array.from(silence(() => uncompressFile(ab(out), COMPRESSION_START)));
    assert.deepEqual(b, orig);

  });
}

test('QuickLZ: random, repetitive, zero and incompressible blocks round-trip', () => {
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const blocks = [];
  blocks.push(new Uint8Array(4096));                                   // all zero
  blocks.push(Uint8Array.from({ length: 4096 }, () => Math.floor(rnd() * 256))); // noise -> stored
  blocks.push(Uint8Array.from({ length: 4096 }, (_, i) => [10, 20, 30, 255][i % 4])); // pixel run
  blocks.push(Uint8Array.from({ length: 4096 }, (_, i) => (i % 97 < 50 ? i % 7 : Math.floor(rnd() * 4)))); // mixed
  for (let t = 0; t < 200; t++) {
    const b = new Uint8Array(4096);
    let i = 0;
    while (i < 4096) {
      const kind = rnd();
      const n = 1 + Math.floor(rnd() * (kind < 0.3 ? 300 : 40));
      for (let k = 0; k < n && i < 4096; k++, i++) {
        b[i] = kind < 0.3 ? b[Math.max(0, i - 1 - Math.floor(rnd() * 3))] : kind < 0.6 && i > 4100 ? 0 : kind < 0.8 && i >= 64 ? b[i - 64] : Math.floor(rnd() * 256);
      }
    }
    blocks.push(b);
  }
  for (const [n, b] of blocks.entries()) {
    const c = qlzCompressBlock(b);
    assert.deepEqual(strictQlzDecompress(c), b, `block ${n}`);
    const lib = Uint8Array.from(silence(() => uncompressFile(ab(Uint8Array.from([...new Uint8Array(40), ...c])), 40))).slice(40);
    assert.deepEqual(lib, b, `block ${n} (watchface-js)`);
    const g = qlzCompressBlock(b, { giveUp: true });
    assert.deepEqual(strictQlzDecompress(g), b, `block ${n} (give-up variant)`);
  }
  assert.equal(qlzCompressBlock(blocks[1])[0], 0x4F, 'noise stays a 0x4F block, as in Huami files');
  assert.equal(qlzCompressBlock(blocks[1], { giveUp: true })[0], 0x4E, 'stock reference rule would store it');
  assert.equal(qlzCompressBlock(blocks[1], { giveUp: true }).length, 4105);
  assert.equal(qlzCompressBlock(blocks[0])[0], 0x4F);
});

// ---------------------------------------------------------------------------------------------
function solid(w, h, rgba) {
  const p = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) p.set(rgba, i * 4);
  return { pixels: p, width: w, height: h };
}
function noisy(w, h, seed) {
  const p = new Uint8Array(w * h * 4);
  for (let i = 0; i < p.length; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; p[i] = (i % 4 === 3) ? 255 : seed >> 23; }
  return { pixels: p, width: w, height: h };
}
function design(overrides = {}) {
  const digit = (n) => solid(40, 60, [255, 255, 255, 20 + n]);
  return {
    background: noisy(360, 360, 7), preview: noisy(220, 220, 9), faceId: 42424,
    time: { x: 70, y: 40, digits: Array.from({ length: 10 }, (_, n) => digit(n)), colon: solid(14, 60, [255, 255, 255, 200]) },
    ampm: { x: 150, y: 120, am: solid(50, 24, [1, 2, 3, 255]), pm: solid(50, 24, [4, 5, 6, 255]) },
    date: { x: 90, y: 280, digits: Array.from({ length: 10 }, (_, n) => solid(18, 26, [0, 0, 0, 100 + n])), sep: solid(8, 26, [0, 0, 0, 0]) },
    weekday: { x: 200, y: 280, days: Array.from({ length: 7 }, (_, n) => solid(60, 26, [n, n, n, 255])) },
    ...overrides,
  };
}

test('face: parameters and images read back exactly (compressed and uncompressed)', () => {
  const dz = design();
  const { bin, uncompressed, parameters, images } = buildFaceBin(dz);
  for (const file of [bin, uncompressed]) {
    const back = silence(() => parseTRexPro(ab(file)));
    assert.deepEqual(back.parameters, parameters);
    assert.equal(back.images.length, images.length);
    back.images.forEach((im, i) => {
      assert.equal(im.width, images[i].width); assert.equal(im.height, images[i].height);
      assert.deepEqual(Uint8Array.from(im.pixels), Uint8Array.from(images[i].pixels), `image ${i}`);
    });
  }
  const dv = new DataView(uncompressed.buffer);
  assert.equal(uncompressed[16], 0x53, 'device byte T-Rex Pro');
  assert.equal(dv.getUint32(18, true), 42424, 'face id');
  assert.equal(dv.getUint32(32, true), uncompressed.length - 40, 'length field');
  assert.deepEqual(strictUncompressFace(bin), uncompressed);
});

test('face: layout matches the reference structure', () => {
  const { parameters: p, images } = buildFaceParameters(design());
  assert.equal(p.Background.ImageIndex, 1);
  assert.equal(p.Background.Preview.ImageRange.ImageIndex, images.length, 'preview is the last image');
  assert.equal(images[images.length - 1].width, 220);
  const [h, m] = p.Time.Digital.HoursMinutesSeconds;
  assert.equal(h.Type, 0); assert.equal(m.Type, 1);
  assert.equal(h.Text.Image.X, 70); assert.equal(h.Separator.Coordinates.X, 70 + 80); assert.equal(m.Text.Image.X, 70 + 80 + 14);
  assert.equal(h.Text.ZeroPadding, 1);
  const di = h.Text.Image.ImageRange.ImageRange.ImageIndex;
  assert.equal(images[di - 1].pixels[3], 20, 'digit 0 is first in range');
  assert.equal(images[di - 1 + 9].pixels[3], 29, 'digit 9 is last in range');
  assert.equal(images[h.Separator.ImageIndex - 1].width, 14, 'colon image');
  const am = p.Time.Digital.AM.ImageRange.ImageRange.ImageIndex, pm = p.Time.Digital.PM.ImageRange.ImageRange.ImageIndex;
  assert.equal(images[am - 1].pixels[0], 1); assert.equal(images[pm - 1].pixels[0], 4);
  const [month, day] = p.System.Date.YearMonthDay;
  assert.equal(day.Type, 2); assert.equal(month.Type, 1, 'month listed first, like the reference face');
  assert.equal(month.Text.Image.X, 90 + 36 + 8);
  assert.ok(day.Text.Image.SuffixImage);
  const w = p.System.Date.Week.Text.Image.ImageRange.ImageRange;
  assert.equal(w.ImagesCount, 7);
  assert.equal(images[w.ImageIndex - 1].pixels[0], 0, 'Monday first');
  assert.equal(images[w.ImageIndex - 1 + 6].pixels[0], 6, 'Sunday last');
});

test('face: optional blocks can be left out', () => {
  const { parameters } = buildFaceParameters(design({ ampm: null, date: null, weekday: null }));
  assert.equal(parameters.System, undefined);
  assert.equal(parameters.Time.Digital.AM, undefined);
  const { parameters: p2 } = buildFaceParameters(design({ date: { ...design().date, sep: null } }));
  assert.equal(p2.System.Date.YearMonthDay[1].Text.Image.SuffixImage, undefined);
  assert.equal(p2.System.Date.YearMonthDay[0].Text.Image.X, 90 + 36);
  const out = buildFaceBin(design({ time: null, ampm: null }));
  assert.equal(silence(() => parseTRexPro(ab(out.bin))).parameters.Time, undefined);
});

test('face: bad input is rejected', () => {
  assert.throws(() => buildFaceParameters(design({ background: noisy(300, 300, 1) })));
  assert.throws(() => buildFaceParameters(design({ time: { ...design().time, x: -1 } })));
  // minutes would run past the right edge (x 200 + 4*40 + 14 = 374)
  assert.throws(() => buildFaceParameters(design({ time: { ...design().time, x: 200 } })), /does not fit/);
  assert.throws(() => buildFaceParameters(design({ weekday: { ...design().weekday, y: 340 } })), /does not fit/);
  assert.throws(() => writeTRexPro({}, [], 999), /face id/);
  assert.throws(() => writeTRexPro({}, [], 65531), /face id/);
  assert.throws(() => buildFaceParameters(design({ weekday: { x: 1, y: 1, days: [solid(5, 5, [0, 0, 0, 0])] } })));
  const t = design().time;
  assert.throws(() => buildFaceParameters(design({ time: { ...t, digits: [...t.digits.slice(0, 9), solid(41, 60, [0, 0, 0, 0])] } })));
});

test('compressFace: tail starting with a block flag byte is nudged and still decodes', () => {
  // The preview is the last image, so the raw tail lies in its pixels; make them all 0x4E.
  const dz = design({ preview: solid(220, 220, [0x4E, 0x4E, 0x4E, 0x4E]) });
  const { parameters, images } = buildFaceParameters(dz);
  const { file, imageStarts } = writeTRexPro(parameters, images, 5000);
  const tail = 40 + Math.floor((file.length - 40) / 4096) * 4096;
  assert.ok(tail < file.length && file[tail] === 0x4E, 'test setup: tail must start with 0x4E');
  assert.ok(tail >= imageStarts[imageStarts.length - 1] + 24, 'tail lies in the preview pixels');
  const out = compressFace(file, imageStarts);
  const back = strictUncompressFace(out);
  const diffs = []; for (let i = 0; i < file.length; i++) if (back[i] !== file[i]) diffs.push(i);
  assert.deepEqual(diffs, [tail]);
  assert.ok(![0x4E, 0x4F].includes(back[tail]));
  silence(() => parseTRexPro(ab(out)));
  // buildFaceBin: `uncompressed` and `images` describe exactly what the compressed file holds
  const built = buildFaceBin(dz);
  assert.deepEqual(strictUncompressFace(built.bin), built.uncompressed);
  const back2 = silence(() => parseTRexPro(ab(built.bin)));
  back2.images.forEach((im, i) => assert.deepEqual(Uint8Array.from(im.pixels), Uint8Array.from(built.images[i].pixels), `image ${i}`));
});

test('photo-like data: only 0x4F blocks (like Huami files) and exact decode', () => {
  // smooth gradient + mild noise, like a real photo
  let seed = 99; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const p = new Uint8Array(360 * 360 * 4);
  for (let i = 0; i < 360 * 360; i++) { const x = i % 360, y = (i / 360) | 0; p.set([(x * 0.7 + rnd() * 30) | 0, (y * 0.6 + rnd() * 30) | 0, ((x + y) * 0.3 + rnd() * 30) | 0, 255], i * 4); }
  const { bin, uncompressed } = buildFaceBin(design({ background: { pixels: p, width: 360, height: 360 } }));
  let o = 40, stored = 0, n = 0;
  while (uncompressed.length - 40 - n * 4096 >= 4096) { const len = new DataView(bin.buffer).getUint32(o + 1, true); if (bin[o] === 0x4E) stored++; o += len; n++; }
  assert.equal(stored, 0);
  assert.deepEqual(strictUncompressFace(bin), uncompressed);
  console.log(`     ${n} blocks, ${stored} stored, file ${bin.length} bytes`);
});

test('pixels are stored as B,G,R,A (py_amazfit_tools order) and read back as RGBA', () => {
  const red = solid(360, 360, [255, 0, 0, 255]);
  const { uncompressed, images } = buildFaceBin(design({ background: red }));
  const off = 88; // find the first image: 'BM' 0xFFFF after the image table
  let i = off; while (!(uncompressed[i] === 0x42 && uncompressed[i + 1] === 0x4D && uncompressed[i + 2] === 0xFF && uncompressed[i + 3] === 0xFF)) i++;
  assert.deepEqual([...uncompressed.subarray(i + 24, i + 28)], [0, 0, 255, 255], 'first pixel bytes are B,G,R,A');
  const back = silence(() => parseTRexPro(ab(uncompressed)));
  assert.deepEqual([...back.images[0].pixels.subarray(0, 4)], [255, 0, 0, 255]);
  assert.equal(images[0].pixels[0], 255);
});

test('fixture colours: bluegray text reads as blue-grey once B,G,R,A is honoured', () => {
  const f = fixtures.find(x => x.startsWith('bluegray'));
  if (!f) return;
  const raw = new Uint8Array(fs.readFileSync(path.join(fixturesDir, f)));
  const { images } = silence(() => parseTRexPro(ab(raw)));
  // average colour of opaque pixels over the digit images (ids 4..13)
  let r = 0, b = 0, n = 0;
  for (const im of images.slice(3, 13)) for (let k = 0; k < im.pixels.length; k += 4) if (im.pixels[k + 3] > 200) { r += im.pixels[k]; b += im.pixels[k + 2]; n++; }
  assert.ok(n > 0 && b > r, `expected blue > red, got r=${r / n} b=${b / n}`);
});

console.log(`\n${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
