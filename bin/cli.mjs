#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { inspectMP4, scoreTikTokReadiness, patchMP4 } from '../src/index.js';

const [, , cmd, inputPath, outputPath, ...rest] = process.argv;

if (!cmd || !inputPath) {
  console.log('Usage:');
  console.log('  node bin/cli.mjs inspect <input.mp4>');
  console.log('  node bin/cli.mjs patch <input.mp4> <output.mp4> [--mobile64]');
  process.exit(1);
}

const raw = readFileSync(inputPath);
const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);

if (cmd === 'inspect') {
  const info = inspectMP4(buf);
  const readiness = scoreTikTokReadiness(info);
  console.log(JSON.stringify({
    valid: info.valid,
    majorBrand: info.majorBrand,
    moovBeforeMdat: info.moovBeforeMdat,
    hasCo64: info.hasCo64,
    hasUdta: info.hasUdta,
    resolution: `${info.width}x${info.height}`,
    codec: info.codec,
    fps: Number(info.fps.toFixed(2)),
    bitrateMbps: Number(info.bitrateMbps.toFixed(2)),
    hdr: info.hdr,
    readinessScore: readiness.score,
    checks: readiness.checks
  }, null, 2));
} else if (cmd === 'patch') {
  if (!outputPath) {
    console.error('Missing <output.mp4> path.');
    process.exit(1);
  }
  const mode = rest.includes('--mobile64') ? 'mobile64' : 'classic';
  const res = patchMP4(buf, { mode });
  writeFileSync(outputPath, res.data);
  console.log('Patched successfully:', outputPath);
  for (const a of res.actions) console.log(' -', a);
} else {
  console.error('Unknown command:', cmd);
  process.exit(1);
}
