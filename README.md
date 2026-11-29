# T-Rex Pro Face Maker

A single HTML page (`docs/index.html`, works offline from `file://`; online at
https://muthuraj57.github.io/trexpro-face-maker/) that makes a photo watch
face for the **Amazfit T-Rex Pro**: your photo plus time `08:27`, AM/PM, date `29 11` and weekday. You drag
each block where you want it, choose its size, white or black colour, and an outline.

## Use
1. Open https://muthuraj57.github.io/trexpro-face-maker/ (or `docs/index.html` locally) in Chrome or Safari, on a phone or a computer.
2. Choose a photo. Drag the photo to move it, and use the wheel or Zoom slider to zoom. Darken helps text stand out.
3. Drag the text blocks into place. They snap to the centre line. Arrow keys nudge the selected block.
4. Click **Download .bin**, copy the file to the phone, then AmazFaces → local file → sync.
   AM/PM shows only when the watch is in 12-hour mode.

Keep the same *Watch face ID* (under Advanced) to replace the previous version on the watch.

## Build / test
```
npm install
npm test          # unit tests + round-trip against real faces in test/fixtures/*.bin (not committed)
npm run build     # -> docs/index.html (GitHub Pages serves main:/docs)
node dist-test/check-file.mjs face.bin outdir   # decode a .bin, print layout, render it to PNG
```

## Format notes (verified against two real T-Rex Pro faces from amazfitwatchfaces.com)
- The UIHH v2 "GT2" layout uses an 88-byte header. Byte 16 is `0x53` (T-Rex Pro). Bytes 18..21 hold the watch face id
  (1000..65530, as the SashaCX75 GTR2 editor generates it). Bytes 32..35 hold the length minus 40. Bytes 12..15 and 22..25 are unknown and are copied
  from a working face.
- Parameters are encoded with [watchface-js](https://github.com/Nadeflore/watchface-js) (GPL-3.0). Its own
  writer is not used, because it writes a GTR 2 header, 8/24-bit images and the wrong image count for this model.
- Images use 1-based ids and are 32-bit `BM 0xFFFF` with straight alpha in **B,G,R,A** byte order (watchface-js reads them as RGBA, which is wrong). 1..4 bytes of 0xFF pad the first image to a 4-byte file offset. We put the preview last (as hgt47 does), so the raw tail always lies in its pixels.
- Downloaded faces are compressed from byte 40 on: QuickLZ 1.5 level-3 blocks of 4096 bytes, with the tail
  left raw. `src/trexpro.mjs` ports the reference QuickLZ 1.5.0 level-3 compressor *without* its "store if incompressible" check: this reproduces both real files byte for byte (Huami's packer never writes 0x4E stored blocks). The tests decode both real files and our output
  with a strict port of the reference decoder.
- Our writer reproduces both real faces byte for byte, apart from the unknown header fields and padding.

## Test fixtures
The real-face tests need T-Rex Pro faces from amazfitwatchfaces.com in `test/fixtures/` (for example the
"bluegray" and "hgt 47" faces, saved as `bluegray.bin` and `hgt47.bin`). They are not included because they
belong to their authors. Without them the real-face tests are skipped.

## Licence
GPL-3.0 (see `LICENSE`), because the page bundles [watchface-js](https://github.com/Nadeflore/watchface-js),
which is GPL-3.0.
HEIC photos (e.g. from Samsung or iPhone cameras) are decoded with [heic-to](https://github.com/hoppergee/heic-to)
(libheif compiled to WebAssembly, LGPL-3.0), embedded in the page and started only when a HEIC photo is chosen.
Fonts in `fonts/` are from [Google Fonts](https://github.com/google/fonts), SIL Open Font License 1.1 (see
`fonts/NOTICE.txt` and `fonts/OFL.txt`). They are embedded so every phone gets the same choices; fonts with a
Reserved Font Name are included unmodified, the rest are subset to Basic Latin.
