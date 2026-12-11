/**
 * Lossless ISO-BMFF MP4/MOV FastStart container patcher.
 * - Moves moov before mdat (FastStart)
 * - Recalculates both 32-bit stco and 64-bit co64 chunk offset tables
 * - Normalizes ftyp major brand to mp42 (classic mode)
 * - Zeros optional udta/meta encoder tags into free boxes in place
 * - Zero video/audio frame re-encoding
 *
 * Online tool: https://hazemethod.net/
 */

import { inspectMP4, listBoxes, readStr, readU64, writeU64 } from './mp4-inspector.js';

function shiftChunkOffsets(view, start, end, delta) {
  const boxes = listBoxes(view, start, end);
  const containers = { moov: 1, trak: 1, mdia: 1, minf: 1, stbl: 1 };
  for (const b of boxes) {
    if (containers[b.type]) {
      shiftChunkOffsets(view, b.dataStart, b.end, delta);
    } else if (b.type === 'stco' && b.dataStart + 8 <= b.end) {
      const count = view.getUint32(b.dataStart + 4);
      for (let i = 0, p = b.dataStart + 8; i < count && p + 4 <= b.end; i++, p += 4) {
        view.setUint32(p, view.getUint32(p) + delta);
      }
    } else if (b.type === 'co64' && b.dataStart + 8 <= b.end) {
      const count = view.getUint32(b.dataStart + 4);
      for (let i = 0, p = b.dataStart + 8; i < count && p + 8 <= b.end; i++, p += 8) {
        writeU64(view, p, readU64(view, p) + delta);
      }
    }
  }
}

function stripUdtaInPlace(u8, view, start, end) {
  let stripped = 0;
  for (const b of listBoxes(view, start, end)) {
    if (b.type === 'udta' || b.type === 'meta') {
      u8[b.start + 4] = 102; // f
      u8[b.start + 5] = 114; // r
      u8[b.start + 6] = 101; // e
      u8[b.start + 7] = 101; // e
      u8.fill(0, b.dataStart, b.end);
      stripped++;
    } else if (b.type === 'moov' || b.type === 'trak') {
      stripped += stripUdtaInPlace(u8, view, b.dataStart, b.end);
    }
  }
  return stripped;
}

/**
 * Patch an MP4/MOV ArrayBuffer or Uint8Array without re-encoding media frames.
 * @param {ArrayBuffer | Uint8Array} input
 * @param {{ mode?: 'classic' | 'mobile64', stripMetadata?: boolean, normalizeBrand?: boolean }} [options]
 */
export function patchMP4(input, options = {}) {
  const mode = options.mode || 'classic';
  const stripMetadata = options.stripMetadata !== false;
  const normalizeBrand = options.normalizeBrand !== undefined ? options.normalizeBrand : mode === 'classic';

  const buf = input instanceof ArrayBuffer ? input : input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
  const info = inspectMP4(buf);
  if (!info.valid || !info.hasMoov) {
    throw new Error('No valid ISO-BMFF moov atom found. Provide a standard .mp4 or .mov file.');
  }

  const actions = [];
  const srcU8 = new Uint8Array(buf);
  const top = info.topBoxes;
  const moovBox = top.find(b => b.type === 'moov');
  const mdatBox = top.find(b => b.type === 'mdat');

  let outU8;
  if (moovBox && mdatBox && moovBox.start > mdatBox.start) {
    outU8 = new Uint8Array(buf.byteLength);
    let writePos = 0;
    const ftypBox = top.find(b => b.type === 'ftyp');
    if (ftypBox) {
      outU8.set(srcU8.subarray(ftypBox.start, ftypBox.end), writePos);
      writePos += ftypBox.size;
    }
    const newMoovStart = writePos;
    outU8.set(srcU8.subarray(moovBox.start, moovBox.end), writePos);
    writePos += moovBox.size;

    for (const b of top) {
      if (b === ftypBox || b === moovBox) continue;
      outU8.set(srcU8.subarray(b.start, b.end), writePos);
      writePos += b.size;
    }

    const outView = new DataView(outU8.buffer);
    shiftChunkOffsets(outView, newMoovStart, newMoovStart + moovBox.size, moovBox.size);
    actions.push(
      `Relocated moov before mdat (FastStart) and shifted ${info.hasCo64 ? '64-bit co64' : '32-bit stco'} offsets by +${moovBox.size} bytes.`
    );
  } else {
    outU8 = new Uint8Array(srcU8);
    actions.push('Container already uses FastStart layout (moov precedes mdat).');
  }

  const outView = new DataView(outU8.buffer);
  const outTop = listBoxes(outView, 0, outU8.byteLength);
  const ftyp = outTop.find(b => b.type === 'ftyp');
  if (ftyp && ftyp.size >= 16) {
    const brand = readStr(outView, ftyp.dataStart, 4);
    if (normalizeBrand && brand !== 'mp42') {
      outU8[ftyp.dataStart] = 109; // m
      outU8[ftyp.dataStart + 1] = 112; // p
      outU8[ftyp.dataStart + 2] = 52; // 4
      outU8[ftyp.dataStart + 3] = 50; // 2
      actions.push(`Normalized ftyp major brand from "${brand.trim()}" to "mp42".`);
    } else {
      actions.push(`Preserved ftyp major brand "${brand.trim()}".`);
    }
  }

  if (stripMetadata) {
    const stripped = stripUdtaInPlace(outU8, outView, 0, outU8.byteLength);
    actions.push(
      stripped > 0
        ? `Cleared ${stripped} optional udta/meta box(es) into free space.`
        : 'No optional udta/meta encoder tags found.'
    );
  }

  return { data: outU8, info, actions };
}
