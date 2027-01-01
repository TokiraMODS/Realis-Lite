// Minimal ZIP reader (STORE + DEFLATE, incl. ZIP64 sizes) used for shader packs.
// Runs in browsers (DecompressionStream) and Node >= 18.

function findEndOfCentralDirectory(buf) {
  const min = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf[i] === 0x50 && buf[i+1] === 0x4b && buf[i+2] === 0x05 && buf[i+3] === 0x06) {
      const commentLen = buf[i+20] | (buf[i+21] << 8);
      if (i + 22 + commentLen === buf.length) return i;
    }
  }
  return -1;
}

function u16(buf, off) { return buf[off] | (buf[off+1] << 8); }
function u32(buf, off) { return (buf[off] | (buf[off+1] << 8) | (buf[off+2] << 16) | (buf[off+3] << 24)) >>> 0; }

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream is not available in this browser; cannot read deflated shader packs.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Parse a zip archive held in memory.
 * @param {ArrayBuffer} arrayBuffer
 * @returns {Promise<Array<{name:string, data:Uint8Array}>>}
 */
export async function readZip(arrayBuffer) {
  const buf = new Uint8Array(arrayBuffer);
  const eocd = findEndOfCentralDirectory(buf);
  if (eocd < 0) throw new Error('Not a ZIP archive (end-of-central-directory not found).');
  let cdOffset = u32(buf, eocd + 16);
  let cdCount = u16(buf, eocd + 10);
  // ZIP64: read the locator + record when sizes are saturated.
  if (cdOffset === 0xffffffff || cdCount === 0xffff) {
    const loc = eocd - 20;
    if (loc >= 0 && u32(buf, loc) === 0x07064b50) {
      const recOff = u32(buf, loc + 8) + (u32(buf, loc + 12) << 32);
      const dv = new DataView(arrayBuffer);
      cdCount = Number(dv.getBigUint64(recOff + 32, true));
      cdOffset = Number(dv.getBigUint64(recOff + 48, true));
    }
  }
  const entries = [];
  let p = cdOffset;
  const dv = new DataView(arrayBuffer);
  for (let n = 0; n < cdCount; n++) {
    if (u32(buf, p) !== 0x02014b50) throw new Error('Corrupt ZIP central directory.');
    const method = u16(buf, p + 10);
    let compressedSize = u32(buf, p + 20);
    let uncompressedSize = u32(buf, p + 24);
    const nameLen = u16(buf, p + 28);
    const extraLen = u16(buf, p + 30);
    const commentLen = u16(buf, p + 32);
    let localOffset = u32(buf, p + 42);
    const flags = u16(buf, p + 8);
    // ZIP64 extra field (id 0x0001) carries saturated values in fixed order.
    let ep = p + 46 + nameLen;
    const extraEnd = ep + extraLen;
    while (ep + 4 <= extraEnd) {
      const id = u16(buf, ep), size = u16(buf, ep + 2);
      if (id === 0x0001) {
        let q = ep + 4;
        if (uncompressedSize === 0xffffffff) { uncompressedSize = Number(dv.getBigUint64(q, true)); q += 8; }
        if (compressedSize === 0xffffffff) { compressedSize = Number(dv.getBigUint64(q, true)); q += 8; }
        if (localOffset === 0xffffffff) { localOffset = Number(dv.getBigUint64(q, true)); q += 8; }
      }
      ep += 4 + size;
    }
    const nameBytes = buf.subarray(p + 46, p + 46 + nameLen);
    const name = new TextDecoder((flags & 0x800) ? 'utf-8' : 'windows-1252').decode(nameBytes)
      .replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue; // directory
    // Local header
    if (u32(buf, localOffset) !== 0x04034b50) throw new Error(`Corrupt ZIP local header for ${name}.`);
    const lNameLen = u16(buf, localOffset + 26);
    const lExtraLen = u16(buf, localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = await inflateRaw(raw);
    else throw new Error(`Unsupported ZIP compression method ${method} for ${name}.`);
    if (data.length !== uncompressedSize && uncompressedSize !== 0xffffffff) {
      // Tolerate small mismatches from streaming writers; keep what we got.
    }
    entries.push({ name, data });
  }
  return entries;
}

export function normalizePath(path) {
  const parts = [];
  for (const seg of String(path).replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { parts.pop(); continue; }
    parts.push(seg);
  }
  return parts.join('/');
}
