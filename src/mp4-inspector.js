/**
 * Zero-dependency ISO-BMFF MP4/MOV binary inspector.
 * Reads top-level atoms, real average FPS (stts/mdhd), true video bitrate (stsz),
 * codec FourCC (avc1/hvc1/av01/vp09), HDR colr tags (PQ/HLG), and stco/co64 tables.
 * Works identically in browsers (ArrayBuffer) and Node.js.
 *
 * Online tool: https://hazemethod.net/tiktok-video-quality-checker
 */

export function readStr(view, off, len) {
  let s = '';
  for (let i = 0; i < len && off + i < view.byteLength; i++) {
    s += String.fromCharCode(view.getUint8(off + i));
  }
  return s;
}

export function readU64(view, off) {
  return view.getUint32(off) * 4294967296 + view.getUint32(off + 4);
}

export function writeU64(view, off, val) {
  const hi = Math.floor(val / 4294967296);
  const lo = val >>> 0;
  view.setUint32(off, hi);
  view.setUint32(off + 4, lo);
}

export function listBoxes(view, start, end) {
  const boxes = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = view.getUint32(pos);
    const type = readStr(view, pos + 4, 4);
    let headerSize = 8;
    if (size === 1) {
      if (pos + 16 > end) break;
      size = readU64(view, pos + 8);
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end) break;
    boxes.push({
      type,
      start: pos,
      size,
      headerSize,
      dataStart: pos + headerSize,
      end: pos + size
    });
    pos += size;
  }
  return boxes;
}

export function inspectMP4(input) {
  const buf = input instanceof ArrayBuffer ? input : input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
  const view = new DataView(buf);
  const top = listBoxes(view, 0, buf.byteLength);
  const info = {
    valid: false,
    byteLength: buf.byteLength,
    majorBrand: 'unknown',
    moovBeforeMdat: false,
    hasMoov: false,
    hasMdat: false,
    hasUdta: false,
    hasCo64: false,
    width: 0,
    height: 0,
    codec: 'Unknown',
    fps: 0,
    duration: 0,
    bitrateMbps: 0,
    hdr: 'SDR (Rec.709)',
    topBoxes: top
  };

  let moovIdx = -1;
  let mdatIdx = -1;
  top.forEach((b, i) => {
    if (b.type === 'ftyp') {
      info.valid = true;
      info.majorBrand = readStr(view, b.dataStart, 4).trim() || 'isom';
    }
    if (b.type === 'moov') {
      info.hasMoov = true;
      moovIdx = i;
    }
    if (b.type === 'mdat') {
      info.hasMdat = true;
      mdatIdx = i;
    }
  });

  if (!info.hasMoov) return info;
  info.valid = true;
  info.moovBeforeMdat = mdatIdx === -1 || moovIdx < mdatIdx;

  const moov = top[moovIdx];
  for (const child of listBoxes(view, moov.dataStart, moov.end)) {
    if (child.type === 'udta' || child.type === 'meta') info.hasUdta = true;
    if (child.type === 'mvhd') {
      const ver = view.getUint8(child.dataStart);
      if (ver === 1 && child.size >= 36) {
        const ts = view.getUint32(child.dataStart + 20);
        const dur = readU64(view, child.dataStart + 24);
        if (ts > 0) info.duration = dur / ts;
      } else if (child.size >= 28) {
        const ts = view.getUint32(child.dataStart + 12);
        const dur = view.getUint32(child.dataStart + 16);
        if (ts > 0) info.duration = dur / ts;
      }
    }
    if (child.type === 'trak') {
      let isVideo = false;
      let mdhdTs = 0;
      let mdhdDur = 0;
      let stblBox = null;
      let tkW = 0;
      let tkH = 0;
      for (const tb of listBoxes(view, child.dataStart, child.end)) {
        if (tb.type === 'udta' || tb.type === 'meta') info.hasUdta = true;
        if (tb.type === 'tkhd') {
          const ver = view.getUint8(tb.dataStart);
          const off = ver === 1 ? tb.dataStart + 88 : tb.dataStart + 76;
          if (off + 8 <= tb.end) {
            tkW = view.getUint32(off) >>> 16;
            tkH = view.getUint32(off + 4) >>> 16;
          }
        }
        if (tb.type === 'mdia') {
          for (const mb of listBoxes(view, tb.dataStart, tb.end)) {
            if (mb.type === 'hdlr' && mb.dataStart + 12 <= mb.end && readStr(view, mb.dataStart + 8, 4) === 'vide') {
              isVideo = true;
            }
            if (mb.type === 'mdhd') {
              const ver = view.getUint8(mb.dataStart);
              if (ver === 1 && mb.size >= 36) {
                mdhdTs = view.getUint32(mb.dataStart + 20);
                mdhdDur = readU64(view, mb.dataStart + 24);
              } else if (mb.size >= 28) {
                mdhdTs = view.getUint32(mb.dataStart + 12);
                mdhdDur = view.getUint32(mb.dataStart + 16);
              }
            }
            if (mb.type === 'minf') {
              for (const nb of listBoxes(view, mb.dataStart, mb.end)) {
                if (nb.type === 'stbl') stblBox = nb;
              }
            }
          }
        }
      }
      if (isVideo && stblBox) {
        if (tkW > 0 && tkH > 0) {
          info.width = tkW;
          info.height = tkH;
        }
        let videoBytes = 0;
        let totalSamples = 0;
        let totalDelta = 0;
        for (const sb of listBoxes(view, stblBox.dataStart, stblBox.end)) {
          if (sb.type === 'co64') info.hasCo64 = true;
          if (sb.type === 'stsd' && sb.dataStart + 16 <= sb.end) {
            const fourCC = readStr(view, sb.dataStart + 12, 4);
            const map = {
              avc1: 'H.264 (avc1)',
              avc3: 'H.264 (avc3)',
              hvc1: 'HEVC (hvc1)',
              hev1: 'HEVC (hev1)',
              av01: 'AV1 (av01)',
              vp09: 'VP9 (vp09)'
            };
            info.codec = map[fourCC] || fourCC;
            if (sb.dataStart + 44 <= sb.end) {
              const w = view.getUint16(sb.dataStart + 40);
              const h = view.getUint16(sb.dataStart + 42);
              if (w > 0 && h > 0) {
                info.width = w;
                info.height = h;
              }
            }
            const entryEnd = Math.min(sb.end, sb.dataStart + 8 + view.getUint32(sb.dataStart + 8));
            if (sb.dataStart + 94 < entryEnd) {
              for (const sub of listBoxes(view, sb.dataStart + 94, entryEnd)) {
                if (sub.type === 'colr' && sub.dataStart + 10 <= sub.end) {
                  const ct = readStr(view, sub.dataStart, 4);
                  if (ct === 'nclx' || ct === 'nclc') {
                    const transfer = view.getUint16(sub.dataStart + 6);
                    if (transfer === 16) info.hdr = 'HDR10 (PQ / BT.2020)';
                    else if (transfer === 18) info.hdr = 'HLG HDR (BT.2020)';
                  }
                }
              }
            }
          }
          if (sb.type === 'stts' && sb.dataStart + 8 <= sb.end) {
            const count = view.getUint32(sb.dataStart + 4);
            for (let i = 0, p = sb.dataStart + 8; i < count && p + 8 <= sb.end; i++, p += 8) {
              const sc = view.getUint32(p);
              const sd = view.getUint32(p + 4);
              totalSamples += sc;
              totalDelta += sc * sd;
            }
          }
          if (sb.type === 'stsz' && sb.dataStart + 12 <= sb.end) {
            const sampleSize = view.getUint32(sb.dataStart + 4);
            const sampleCount = view.getUint32(sb.dataStart + 8);
            if (sampleSize > 0) {
              videoBytes = sampleSize * sampleCount;
            } else {
              for (let i = 0, p = sb.dataStart + 12; i < sampleCount && p + 4 <= sb.end; i++, p += 4) {
                videoBytes += view.getUint32(p);
              }
            }
          }
        }
        const vidDur = mdhdTs > 0 && mdhdDur > 0 ? mdhdDur / mdhdTs : info.duration;
        if (vidDur > 0) info.duration = vidDur;
        if (mdhdTs > 0 && totalDelta > 0 && totalSamples > 0) {
          info.fps = (totalSamples * mdhdTs) / totalDelta;
        }
        if (videoBytes > 0 && info.duration > 0) {
          info.bitrateMbps = (videoBytes * 8) / (info.duration * 1000000);
        }
      }
    }
  }
  return info;
}

export function scoreTikTokReadiness(info) {
  let score = 100;
  const checks = [];
  if (info.moovBeforeMdat) {
    checks.push({ id: 'faststart', ok: true, message: 'FastStart layout (moov precedes mdat)' });
  } else {
    score -= 18;
    checks.push({ id: 'faststart', ok: false, message: 'Trailing moov atom detected; relocate before mdat' });
  }
  if (!info.hasUdta) {
    checks.push({ id: 'metadata', ok: true, message: 'No editor udta/meta tags present' });
  } else {
    score -= 12;
    checks.push({ id: 'metadata', ok: false, message: 'Editor udta/meta tags detected' });
  }
  if (info.fps >= 59) {
    checks.push({ id: 'fps', ok: true, message: `High frame rate (${info.fps.toFixed(1)} fps)` });
  } else {
    score -= 10;
    checks.push({ id: 'fps', ok: false, message: `Frame rate is ${info.fps ? info.fps.toFixed(1) : 'unknown'} fps (60-120 fps recommended)` });
  }
  if (info.bitrateMbps > 0 && info.bitrateMbps <= 35) {
    checks.push({ id: 'bitrate', ok: true, message: `Bitrate within target range (${info.bitrateMbps.toFixed(2)} Mbps)` });
  } else if (info.bitrateMbps > 35) {
    score -= 15;
    checks.push({ id: 'bitrate', ok: false, message: `High bitrate (${info.bitrateMbps.toFixed(2)} Mbps) may trigger heavy re-encoding` });
  }
  return { score: Math.max(0, score), checks };
}
