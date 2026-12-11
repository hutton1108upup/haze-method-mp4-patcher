import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectMP4, patchMP4, scoreTikTokReadiness } from '../src/index.js';

function makeSyntheticMP4({ useCo64 = false } = {}) {
  const enc = s => Array.from(s).map(c => c.charCodeAt(0));
  const box = (type, payload) => {
    const arr = new Uint8Array(8 + payload.length);
    new DataView(arr.buffer).setUint32(0, arr.length);
    arr.set(enc(type), 4);
    arr.set(payload, 8);
    return arr;
  };
  const concat = arrs => {
    const out = new Uint8Array(arrs.reduce((s, a) => s + a.length, 0));
    let off = 0;
    for (const a of arrs) { out.set(a, off); off += a.length; }
    return out;
  };

  const ftyp = box('ftyp', new Uint8Array([...enc('isom'), 0, 0, 2, 0, ...enc('isom'), ...enc('mp41')]));
  const mdat = box('mdat', new Uint8Array(64000));
  const mvhd = box('mvhd', (() => { const a = new Uint8Array(100); const d = new DataView(a.buffer); d.setUint32(12, 120000); d.setUint32(16, 600000); return a; })());
  const tkhd = box('tkhd', (() => { const a = new Uint8Array(84); const d = new DataView(a.buffer); d.setUint32(76, 1080 << 16); d.setUint32(80, 1920 << 16); return a; })());
  const mdhd = box('mdhd', (() => { const a = new Uint8Array(24); const d = new DataView(a.buffer); d.setUint32(12, 120000); d.setUint32(16, 600000); return a; })());
  const hdlr = box('hdlr', (() => { const a = new Uint8Array(25); a.set(enc('vide'), 8); return a; })());
  const avc1 = box('avc1', (() => { const a = new Uint8Array(78); const d = new DataView(a.buffer); d.setUint16(24, 1080); d.setUint16(26, 1920); return a; })());
  const stsd = box('stsd', concat([new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]), avc1]));
  const stts = box('stts', (() => { const a = new Uint8Array(16); const d = new DataView(a.buffer); d.setUint32(4, 1); d.setUint32(8, 600); d.setUint32(12, 1000); return a; })());
  const stsz = box('stsz', (() => { const a = new Uint8Array(12); const d = new DataView(a.buffer); d.setUint32(4, 20000); d.setUint32(8, 600); return a; })());

  let chunkBox;
  if (useCo64) {
    chunkBox = box('co64', (() => {
      const a = new Uint8Array(16);
      const d = new DataView(a.buffer);
      d.setUint32(4, 1);
      d.setUint32(12, ftyp.length + 8);
      return a;
    })());
  } else {
    chunkBox = box('stco', (() => {
      const a = new Uint8Array(12);
      const d = new DataView(a.buffer);
      d.setUint32(4, 1);
      d.setUint32(8, ftyp.length + 8);
      return a;
    })());
  }

  const udta = box('udta', new Uint8Array(enc('AlightMotion_Export')));
  const moov = box('moov', concat([mvhd, box('trak', concat([tkhd, box('mdia', concat([mdhd, hdlr, box('minf', box('stbl', concat([stsd, stts, stsz, chunkBox])))]))])), udta]));
  return concat([ftyp, mdat, moov]);
}

test('inspects trailing moov, 120fps stts, bitrate, and udta', () => {
  const sample = makeSyntheticMP4();
  const info = inspectMP4(sample);
  assert.equal(info.valid, true);
  assert.equal(info.moovBeforeMdat, false);
  assert.equal(info.hasUdta, true);
  assert.equal(info.width, 1080);
  assert.equal(info.height, 1920);
  assert.equal(Math.round(info.fps), 120);
  assert.ok(info.bitrateMbps > 15 && info.bitrateMbps < 25);
});

test('patches stco FastStart, normalizes mp42, and clears udta', () => {
  const sample = makeSyntheticMP4({ useCo64: false });
  const { data } = patchMP4(sample, { mode: 'classic' });
  const after = inspectMP4(data);
  assert.equal(after.moovBeforeMdat, true);
  assert.equal(after.majorBrand, 'mp42');
  assert.equal(after.hasUdta, false);
  assert.equal(scoreTikTokReadiness(after).score, 100);
});

test('patches 64-bit co64 chunk offsets safely in mobile64 mode', () => {
  const sample = makeSyntheticMP4({ useCo64: true });
  const { data } = patchMP4(sample, { mode: 'mobile64' });
  const after = inspectMP4(data);
  assert.equal(after.moovBeforeMdat, true);
  assert.equal(after.hasCo64, true);
  assert.equal(after.hasUdta, false);
});
