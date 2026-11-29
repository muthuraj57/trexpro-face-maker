// Amazfit T-Rex Pro watch face (.bin) writer.
//
// File layout (UIHH v2, "GT2" family, verified byte-for-byte against two real T-Rex Pro faces):
//   [0..87]   header. Byte 16 = 0x53 (T-Rex Pro). 18..21 = watch face id (LE, >= 1000, as the
//             SashaCX75 GTR2 editor writes it). 32..35 = file length - 40 (uncompressed form).
//             76..79 = biggest parameter blob, 80..83 = parameter-info length.
//   parameter info, parameters (watchface-js encoding), image offset table,
//   padding so the first image starts on a 4-byte file offset, images.
//   Images: 'BM', 0xFFFF, u32 width, u32 height, u32 32, u32 24, u32 1, then straight-alpha pixels in
//   B,G,R,A byte order (as py_amazfit_tools writes them; watchface-js wrongly reads them as R,G,B,A).
//   Image ids in parameters are 1-based (ImageIndex 1 = first image).
// Distributed files are compressed from byte 40 on: QuickLZ level 3 chunks of 4096 bytes
// (9-byte header: 0x4F, u32 compressed size, u32 4096), the tail shorter than 4096 left raw.

import { writeParameters, convertNamesToIds } from 'watchface-js-src/watchFaceBinTools/parametersParser.js';
import { parseWatchFaceBin, getAvailableModels } from 'watchface-js-src/watchFaceBinTools/watchFaceBinParser.js';
import { uncompressFile } from 'watchface-js-src/watchFaceBinTools/compressedFilesUtils.js';

export const MODEL = getAvailableModels().find(m => m.id === 'amazfittrexpro');
const FT = MODEL.fileType;
export const COMPRESSION_START = 40;
export const SCREEN = 360;
export const PREVIEW = 220;

// Header of a real, working T-Rex Pro face (uncompressed form).
const TREXPRO_HEADER_HEX =
  '554948480200ffffffffff01a7270000530065e70000a9c7c700fffffffffffff0c61300' +
  'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff' +
  '019e0100002100000030000000';
export const TREXPRO_HEADER = Uint8Array.from(TREXPRO_HEADER_HEX.match(/../g).map(h => parseInt(h, 16)));
if (TREXPRO_HEADER.length !== 88 || TREXPRO_HEADER[16] !== 0x53) throw new Error('bad T-Rex Pro header template');

/** Swap bytes 0 and 2 of every pixel (RGBA <-> BGRA). Returns a new array. */
export function swapRB(pixels) {
  const out = new Uint8Array(pixels.length);
  for (let i = 0; i < pixels.length; i += 4) {
    out[i] = pixels[i + 2]; out[i + 1] = pixels[i + 1]; out[i + 2] = pixels[i]; out[i + 3] = pixels[i + 3];
  }
  return out;
}

/** Parse a T-Rex Pro face (compressed or not). Returns { parameters, images } with images in RGBA. */
export function parseTRexPro(arrayBuffer) {
  const { parameters, images } = parseWatchFaceBin(arrayBuffer, FT);
  // watchface-js reads 32-bit pixels as R,G,B,A but the file stores B,G,R,A.
  return { parameters, images: images.map(im => ({ ...im, pixels: im.bitsPerPixel === 32 ? swapRB(im.pixels) : im.pixels })) };
}

/** Return the uncompressed bytes of a face file. */
export function uncompress(arrayBuffer) {
  const v = new Uint8Array(arrayBuffer);
  return [0x4F, 0x4E].includes(v[COMPRESSION_START])
    ? Uint8Array.from(uncompressFile(arrayBuffer, COMPRESSION_START))
    : v;
}

/** 32-bit image in the format real T-Rex Pro faces use. `pixels` is straight (non-premultiplied) RGBA; written as BGRA. */
export function writeImage32(pixels, width, height) {
  if (!(width > 0 && height > 0)) throw new Error(`image must not be empty (${width}x${height})`);
  if (pixels.length < width * height * 4) throw new Error('pixel buffer too small');
  const out = new Uint8Array(24 + width * height * 4);
  const dv = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4D;
  dv.setUint16(2, 0xFFFF, true);
  dv.setUint32(4, width, true);
  dv.setUint32(8, height, true);
  dv.setUint32(12, 32, true);
  dv.setUint32(16, 24, true);
  dv.setUint32(20, 1, true);
  out.set(swapRB(pixels.subarray(0, width * height * 4)), 24);
  return out;
}

/**
 * Build the uncompressed face file.
 * @param {object} parameters watchface-js style parameters (names as keys)
 * @param {{pixels: Uint8Array|Uint8ClampedArray, width: number, height: number}[]} images image i has ImageIndex i+1
 * @param {number} faceId written to bytes 18..21 (1000 .. 65530)
 */
export function writeTRexPro(parameters, images, faceId) {
  // Same range the SashaCX75 editor generates (both reference faces are in it; bytes 20..21 stay 0).
  if (!Number.isInteger(faceId) || faceId < 1000 || faceId > 65530) throw new Error(`face id must be 1000..65530 (got ${faceId})`);
  const ids = convertNamesToIds(parameters, FT);
  const info = { '1': { '1': 0, '2': images.length + (FT.imageCountOffset || 0) } };
  const params = [];
  let maxLen = 0;
  for (const [key, value] of Object.entries(ids)) {
    const bin = writeParameters(value, FT.valueBitSize);
    info[key] = { '1': params.length, '2': bin.length };
    for (const b of bin) params.push(b);
    maxLen = Math.max(maxLen, bin.length);
  }
  info['1']['1'] = params.length;
  const binInfo = writeParameters(info, FT.valueBitSize);
  const bins = images.map(im => writeImage32(im.pixels, im.width, im.height));

  const H = TREXPRO_HEADER.length;
  const imgTable = new Uint8Array(4 * bins.length);
  const tv = new DataView(imgTable.buffer);
  const imgBlockStart = H + binInfo.length + params.length + imgTable.length;
  // 1..4 bytes of 0xFF so the first image starts on a 4-byte file offset (as py_amazfit_tools
  // and both reference faces do); the gap counts in the first image offset, which is never 0.
  const pad = 4 - (imgBlockStart % 4);
  let size = pad;
  bins.forEach((b, i) => { tv.setUint32(i * 4, size, true); size += b.length; });

  const out = new Uint8Array(imgBlockStart + size);
  const dv = new DataView(out.buffer);
  out.set(TREXPRO_HEADER, 0);
  dv.setUint32(18, faceId, true);
  dv.setUint32(32, out.length - COMPRESSION_START, true);
  dv.setUint32(FT.parameterBufferSizePosition, maxLen, true);
  dv.setUint32(FT.parametersInfoSizePosition, binInfo.length, true);
  let o = H;
  out.set(binInfo, o); o += binInfo.length;
  out.set(params, o); o += params.length;
  out.set(imgTable, o); o += imgTable.length;
  out.fill(0xFF, o, o + pad); o += pad;
  const imageStarts = [];
  for (const b of bins) { imageStarts.push(o); out.set(b, o); o += b.length; }
  return { file: out, imageStarts };
}

// ---------------------------------------------------------------------------------------------
// QuickLZ 1.5.0 level 3 compressor, a line-by-line port of the reference qlz_compress_core
// (non-streaming, fresh state per 4096-byte block) WITHOUT the "give up and store" check:
// both reference faces are byte-identical to that (Huami's packer never writes stored 0x4E
// blocks, even for blocks bigger than 4096 bytes). test.mjs proves the byte identity.
// ---------------------------------------------------------------------------------------------
const CHUNK = 4096;
const UNCONDITIONAL_MATCHLEN = 6;
const UNCOMPRESSED_END = 4;
const MINOFFSET = 2;
const QLZ_HASH_VALUES = 4096;
const QLZ_POINTERS = 16;

/**
 * @param {Uint8Array} src one block (normally 4096 bytes, at least 216)
 * @param {{giveUp?: boolean}} [opts] giveUp: apply the stock reference "store if incompressible" rule
 */
export function qlzCompressBlock(src, { giveUp = false } = {}) {
  const size = src.length;
  if (size < 216) throw new Error('block too small for the 9-byte header form');
  const dst = new Uint8Array(9 + 4 + size + 4 * (Math.ceil(size / 31) + 2));
  const base = 9;
  let cwordPtr = base;
  let d = base + 4;
  let cword = 0x80000000;
  const writeCword = (value) => {
    dst[cwordPtr] = value & 0xFF; dst[cwordPtr + 1] = (value >>> 8) & 0xFF;
    dst[cwordPtr + 2] = (value >>> 16) & 0xFF; dst[cwordPtr + 3] = (value >>> 24) & 0xFF;
  };
  const read3 = (p) => src[p] | (src[p + 1] << 8) | (src[p + 2] << 16);
  const hashFunc = (i) => ((i >>> 12) ^ i) & (QLZ_HASH_VALUES - 1);
  const offsets = new Int32Array(QLZ_HASH_VALUES * QLZ_POINTERS); // positions (state->hash[h].offset[k])
  const counter = new Uint8Array(QLZ_HASH_VALUES);                 // unsigned char hash_counter (wraps)

  const lastByte = size - 1;
  const lastMatchStart = lastByte - UNCONDITIONAL_MATCHLEN - UNCOMPRESSED_END;
  let s = 0;
  let stored = false;
  while (s <= lastMatchStart) {
    if ((cword & 1) === 1) {
      if (giveUp && s > (size >> 1) && (d - base) > s - (s >> 5)) { stored = true; break; }
      writeCword(((cword >>> 1) | 0x80000000) >>> 0);
      cwordPtr = d; d += 4; cword = 0x80000000;
    }
    const remaining = Math.min(255, lastByte - UNCOMPRESSED_END - s + 1);
    const fetch = read3(s);
    let hash = hashFunc(fetch);
    let c = counter[hash];
    let offset2 = offsets[hash * QLZ_POINTERS];
    let matchlen;
    if (offset2 < s - MINOFFSET && c > 0 && read3(offset2) === fetch) {
      matchlen = 3;
      if (src[offset2 + matchlen] === src[s + matchlen]) {
        matchlen = 4;
        while (src[offset2 + matchlen] === src[s + matchlen] && matchlen < remaining) matchlen++;
      }
    } else {
      matchlen = 0;
    }
    for (let k = 1; k < QLZ_POINTERS && c > k; k++) {
      const o = offsets[hash * QLZ_POINTERS + k];
      if (read3(o) === fetch && o < s - MINOFFSET) {
        let m = 3;
        while (src[o + m] === src[s + m] && m < remaining) m++;
        if (m > matchlen || (m === matchlen && o > offset2)) { offset2 = o; matchlen = m; }
      }
    }
    const o = offset2;
    offsets[hash * QLZ_POINTERS + (c & (QLZ_POINTERS - 1))] = s;
    c = (c + 1) & 0xFF;
    counter[hash] = c;

    if (matchlen > 2 && s - o < 131071) {
      const offset = s - o;
      for (let u = 1; u < matchlen; u++) {
        hash = hashFunc(read3(s + u));
        const cc = counter[hash];
        counter[hash] = (cc + 1) & 0xFF;
        offsets[hash * QLZ_POINTERS + (cc & (QLZ_POINTERS - 1))] = s + u;
      }
      cword = ((cword >>> 1) | 0x80000000) >>> 0;
      s += matchlen;
      if (matchlen === 3 && offset <= 63) {
        dst[d++] = (offset << 2) & 0xFF;
      } else if (matchlen === 3 && offset <= 16383) {
        const f = (offset << 2) | 1;
        dst[d++] = f & 0xFF; dst[d++] = (f >>> 8) & 0xFF;
      } else if (matchlen <= 18 && offset <= 1023) {
        const f = ((matchlen - 3) << 2) | (offset << 6) | 2;
        dst[d++] = f & 0xFF; dst[d++] = (f >>> 8) & 0xFF;
      } else if (matchlen <= 33) {
        const f = ((matchlen - 2) << 2) | (offset << 7) | 3;
        dst[d++] = f & 0xFF; dst[d++] = (f >>> 8) & 0xFF; dst[d++] = (f >>> 16) & 0xFF;
      } else {
        const f = (((matchlen - 3) << 7) | (offset << 15) | 3) >>> 0;
        dst[d++] = f & 0xFF; dst[d++] = (f >>> 8) & 0xFF; dst[d++] = (f >>> 16) & 0xFF; dst[d++] = (f >>> 24) & 0xFF;
      }
    } else {
      dst[d++] = src[s++];
      cword = cword >>> 1;
    }
  }
  if (stored) {
    const out = new Uint8Array(9 + size);
    writeBlockHeader(out, 0x4E, 9 + size, size);
    out.set(src, 9);
    return out;
  }
  while (s <= lastByte) {
    if ((cword & 1) === 1) {
      writeCword(((cword >>> 1) | 0x80000000) >>> 0);
      cwordPtr = d; d += 4; cword = 0x80000000;
    }
    dst[d++] = src[s++];
    cword = cword >>> 1;
  }
  while ((cword & 1) !== 1) cword = cword >>> 1;
  writeCword(((cword >>> 1) | 0x80000000) >>> 0);
  writeBlockHeader(dst, 0x4F, d, size);
  return dst.slice(0, d);
}

function writeBlockHeader(buf, flags, compressedSize, size) {
  const dv = new DataView(buf.buffer, buf.byteOffset);
  buf[0] = flags;
  dv.setUint32(1, compressedSize, true);
  dv.setUint32(5, size, true);
}

/**
 * If the raw tail (after the last full 4096-byte block) would begin with a block flag byte
 * (0x4E/0x4F), return a copy with that pixel byte nudged by 2 so no decoder takes it for a block.
 * `imageStarts` = absolute offsets of the images (the byte must be pixel data). Otherwise returns `file`.
 */
export function nudgeTail(file, imageStarts) {
  const tailStart = COMPRESSION_START + Math.floor((file.length - COMPRESSION_START) / CHUNK) * CHUNK;
  if (tailStart >= file.length || (file[tailStart] !== 0x4E && file[tailStart] !== 0x4F)) return file;
  const inPixels = imageStarts && imageStarts.length && tailStart >= imageStarts[0] &&
    !imageStarts.some(st => tailStart >= st && tailStart < st + 24);
  if (!inPixels) throw new Error('cannot adjust tail byte safely');
  const out = file.slice();
  out[tailStart] = out[tailStart] === 0x4E ? 0x4C : 0x51;
  return out;
}

/** Compress an uncompressed face file the way distributed T-Rex Pro faces are stored (nudges the tail first). */
export function compressFace(file, imageStarts) {
  file = nudgeTail(file, imageStarts);
  const parts = [file.subarray(0, COMPRESSION_START)];
  let off = COMPRESSION_START;
  while (file.length - off >= CHUNK) {
    parts.push(qlzCompressBlock(file.subarray(off, off + CHUNK)));
    off += CHUNK;
  }
  parts.push(file.subarray(off)); // tail shorter than one block stays raw
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
