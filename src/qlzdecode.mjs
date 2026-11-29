// Strict decoder used by the tests and by the page's download self-check.
import { COMPRESSION_START } from './trexpro.mjs';

const assert = {
  equal(a, b, msg) { if (a !== b) throw new Error(`${msg || 'check failed'} (${a} !== ${b})`); },
  ok(v, msg) { if (!v) throw new Error(msg || 'check failed'); },
};

// ---------------------------------------------------------------------------------------------
// Strict port of the QuickLZ 1.5.0 level-3 decompressor (qlz_decompress_core, non-streaming),
// including its "last 10 bytes are literals" tail mode and control-word skipping.
// ---------------------------------------------------------------------------------------------
const BITLUT = [4, 0, 1, 0, 2, 0, 1, 0, 3, 0, 1, 0, 2, 0, 1, 0];
export function strictQlzDecompress(buf, ours = true) {
  const u32 = (i) => (buf[i] | (buf[i + 1] << 8) | (buf[i + 2] << 16) | ((buf[i + 3] || 0) << 24)) >>> 0;
  const flags = buf[0];
  assert.equal(flags & 2, 2, 'long (9-byte) header expected');
  assert.equal((flags >> 2) & 3, 3, 'level 3 expected');
  assert.equal(flags & 0xF0, 0x40, 'flag bit 6 set, no streaming bits');
  const csize = u32(1), dsize = u32(5);
  assert.ok(csize <= buf.length, 'compressed size beyond buffer');
  if ((flags & 1) === 0) {
    assert.equal(csize, dsize + 9, 'stored block size');
    return buf.slice(9, 9 + dsize);
  }
  // worst case for an all-literal block: header + data + one control word per 31 bytes
  if (ours) assert.ok(csize <= 9 + dsize + 4 * (Math.ceil(dsize / 31) + 1), `compressed block of ${csize} bytes is too big`);
  const dst = new Uint8Array(dsize);
  const last = dsize - 1;
  let src = 9, d = 0, cword = 1;
  for (let guard = 0; guard < 10 * dsize + 100; guard++) {
    // QLZ_MEMORY_SAFE bounds, as in the reference decoder
    if (cword === 1) { assert.ok(src + 3 < csize, 'control word beyond block'); cword = u32(src); src += 4; }
    assert.ok(src + 3 < csize, 'token read beyond block');
    const fetch = u32(src);
    if ((cword & 1) === 1) {
      cword = cword >>> 1;
      let offset, len;
      if ((fetch & 3) === 0) { offset = (fetch & 0xff) >>> 2; len = 3; src += 1; }
      else if ((fetch & 2) === 0) { offset = (fetch & 0xffff) >>> 2; len = 3; src += 2; }
      else if ((fetch & 1) === 0) { offset = (fetch & 0xffff) >>> 6; len = ((fetch >>> 2) & 15) + 3; src += 2; }
      else if ((fetch & 127) !== 3) { offset = (fetch >>> 7) & 0x1ffff; len = ((fetch >>> 2) & 0x1f) + 2; src += 3; }
      else { offset = fetch >>> 15; len = ((fetch >>> 7) & 255) + 3; src += 4; }
      // the reference compressor never emits offsets below 3 (MINOFFSET 2), which keeps the x86
      // memcpy_up fast copy correct
      assert.ok(offset >= (ours ? 3 : 1), `offset ${offset} too small at ${d}`);
      assert.ok(d - offset >= 0, `match before block start at ${d}`);
      assert.ok(d + len <= dsize - 4, `match runs into the last 4 bytes at ${d}`); // reference: UNCOMPRESSED_END
      for (let j = 0; j < len; j++) dst[d + j] = dst[d - offset + j];
      d += len;
    } else if (d < last - 10) {
      const n = BITLUT[cword & 0xf];
      for (let j = 0; j < n; j++) dst[d + j] = buf[src + j];
      cword = cword >>> n; d += n; src += n;
    } else {
      while (d <= last) {
        if (cword === 1) { src += 4; cword = 0x80000000; }
        assert.ok(src < csize, 'literal beyond block');
        dst[d++] = buf[src++];
        cword = cword >>> 1;
      }
      assert.equal(src, csize, 'decoder did not end exactly at the compressed size');
      return dst;
    }
  }
  throw new Error('decoder did not terminate');
}

/** Decompress a whole face with the strict decoder; knows the block count from the header length. */
export function strictUncompressFace(file, ours = true) {
  const dv = new DataView(file.buffer, file.byteOffset);
  const total = dv.getUint32(32, true) + COMPRESSION_START;
  const out = new Uint8Array(total);
  out.set(file.subarray(0, COMPRESSION_START));
  let o = COMPRESSION_START, src = COMPRESSION_START;
  while (total - o >= 4096) {
    const csize = dv.getUint32(src + 1, true);
    const block = strictQlzDecompress(file.subarray(src, src + csize), ours);
    assert.equal(block.length, 4096);
    out.set(block, o); o += 4096; src += csize;
  }
  assert.equal(file.length - src, total - o, 'raw tail length mismatch');
  out.set(file.subarray(src), o);
  return out;
}

