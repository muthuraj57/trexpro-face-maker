// Usage (after npm test): node dist-test/check-file.mjs face.bin [out-dir]
// Decodes a face file (strict QuickLZ decoder for our own files), prints its layout and writes its
// images as PNGs plus an approximate rendering (Left alignment, Spacing 0 only).
import fs from 'fs';
import path from 'path';
import { PNG } from 'pngjs';
import { parseTRexPro, uncompress } from '../src/trexpro.mjs';
import { strictUncompressFace } from '../src/qlzdecode.mjs';
const [file, outDir] = process.argv.slice(2);
const raw = new Uint8Array(fs.readFileSync(file));
const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
const u = uncompress(ab);
if ([0x4E, 0x4F].includes(raw[40])) {
  try { const s = strictUncompressFace(raw, true); console.log(`strict decode: ${s.length === u.length && s.every((b, i) => b === u[i]) ? 'OK' : 'MISMATCH'}`); }
  catch (e) { console.log(`strict decode (our-file rules) failed: ${e.message}`); }
}
const dv = new DataView(u.buffer);
console.log(`file ${raw.length} bytes, uncompressed ${u.length}, device 0x${u[16].toString(16)}, face id ${dv.getUint32(18, true)}, length field ok: ${dv.getUint32(32, true) === u.length - 40}`);
const { parameters, images } = parseTRexPro(ab);
console.log(JSON.stringify(parameters, null, 1).replace(/\n\s*/g, ' ').slice(0, 3000));
if (outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const save = (im, name) => { const p = new PNG({ width: im.width, height: im.height }); p.data = Buffer.from(im.pixels); fs.writeFileSync(path.join(outDir, name), PNG.sync.write(p)); };
  images.forEach((im, i) => save(im, `${i + 1}.png`));
  // render 10:08 PM, Sunday 29 Nov like the watch would (Left aligned, top-left coordinates)
  const W = 360, canvas = { pixels: new Uint8Array(W * W * 4), width: W, height: W };
  const blit = (idx, x, y) => { const im = images[idx - 1]; for (let j = 0; j < im.height; j++) for (let i = 0; i < im.width; i++) {
    const X = x + i, Y = y + j; if (X < 0 || Y < 0 || X >= W || Y >= W) continue; const s = (j * im.width + i) * 4, d = (Y * W + X) * 4; const a = im.pixels[s + 3] / 255;
    for (let c = 0; c < 3; c++) canvas.pixels[d + c] = Math.round(im.pixels[s + c] * a + canvas.pixels[d + c] * (1 - a)); canvas.pixels[d + 3] = 255; } };
  const num = (t, v) => { const r = t.Image.ImageRange.ImageRange.ImageIndex; const s = String(v).padStart(2, '0'); let x = t.Image.X; for (const ch of s) { blit(r + +ch, x, t.Image.Y); x += images[r - 1].width; } return x; };
  blit(parameters.Background.ImageIndex, 0, 0);
  const T = parameters.Time?.Digital;
  if (T) { const [h, m] = T.HoursMinutesSeconds; num(h.Text, 10); if (h.Separator) blit(h.Separator.ImageIndex, h.Separator.Coordinates.X, h.Separator.Coordinates.Y); num(m.Text, 8);
    if (T.PM) blit(T.PM.ImageRange.ImageRange.ImageIndex, T.PM.Coordinates.X, T.PM.Coordinates.Y); }
  const D = parameters.System?.Date;
  if (D?.YearMonthDay) for (const e of [].concat(D.YearMonthDay)) { const end = num(e.Text, e.Type === 2 ? 29 : 11); if (e.Text.Image.SuffixImage) blit(e.Text.Image.SuffixImage.ImageRange.ImageIndex, end, e.Text.Image.Y); }
  if (D?.Week) blit(D.Week.Text.Image.ImageRange.ImageRange.ImageIndex + 6, D.Week.Text.Image.X, D.Week.Text.Image.Y);
  save(canvas, 'render-1008pm-sun-29-11.png');
  console.log(`images + render written to ${outDir}`);
}
