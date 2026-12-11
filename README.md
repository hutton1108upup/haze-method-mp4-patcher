# Haze Method MP4 Patcher & Inspector

Zero-dependency JavaScript (ESM) ISO-BMFF MP4/MOV **FastStart container patcher** and **offline quality inspector** built for high-FPS TikTok Studio uploads (1080p60, 4K HDR, and 120fps).

**Live web app (100% browser-local, free & unlimited):** [https://hazemethod.net](https://hazemethod.net)

## Why This Exists

Many TikTok editors (CapCut, Alight Motion, After Effects, Topaz Video AI) export MP4 files with the `moov` index atom at the end of the file (`ftyp → mdat → moov`) and include optional `udta`/`meta` software tags. Legacy container scripts also break 64-bit `co64` chunk offset tables on large mobile exports, causing the `0:00` duration bug on TikTok.

This library performs lossless ISO-BMFF container alignment directly in memory (browser `ArrayBuffer` or Node.js) with zero video/audio re-encoding:

- **100% local processing:** No server uploads, no Discord login, no Chrome extension permissions.
- **Free & unlimited:** No weekly credit caps or file-size paywalls (handles MP4/MOV up to 500 MB in browser RAM on [hazemethod.net](https://hazemethod.net)).
- **32-bit `stco` & 64-bit `co64` safe:** Relocates `moov` ahead of `mdat` (FastStart) and recalculates both `stco` and `co64` chunk pointers accurately to prevent `0:00` playback errors on Alight Motion and large 4K files.
- **Offline Quality Inspector:** Reads real frame rate (`stts` + `mdhd`), true video bitrate (`stsz`), codec FourCC (`avc1`/`hvc1`/`av01`/`vp09`), and HDR `colr` transfer tags (HDR10 PQ / HLG) without calling external scraping APIs.

## Online Tools & Guides

If you do not want to run Node.js locally, use the hosted browser-local tools directly at **[hazemethod.net](https://hazemethod.net)**:

| Tool / Guide | URL |
| :--- | :--- |
| **One-Click Haze Method MP4 Optimizer** | https://hazemethod.net/ |
| **120FPS & 4K Pro Workbench** | https://hazemethod.net/optimize |
| **Offline TikTok Video Quality Checker** | https://hazemethod.net/tiktok-video-quality-checker |
| **TikTok Upload Fix (No Sound, 0:00 & Blurry)** | https://hazemethod.net/guides/tiktok-upload-troubleshooting |
| **Shadowban & MP4 Metadata Safety Guide** | https://hazemethod.net/guides/tiktok-shadowban-mp4-metadata-safety |
| **4K 120FPS & 10-Bit HDR Upload Guide** | https://hazemethod.net/guides/tiktok-4k-120fps-hdr-upload-guide |

## Quick Start (Node.js CLI)

Requires Node.js 18+ (zero external npm dependencies):

```bash
git clone https://github.com/hutton1108upup/haze-method-mp4-patcher.git
cd haze-method-mp4-patcher

# Run built-in unit tests
npm test

# Inspect an MP4 file locally
node bin/cli.mjs inspect ./my-edit.mp4

# Patch an MP4 for TikTok Studio Web (classic mode)
node bin/cli.mjs patch ./my-edit.mp4 ./my-edit-hazemethod.mp4

# Patch an Alight Motion / 64-bit mobile export
node bin/cli.mjs patch ./alight-motion.mp4 ./alight-motion-hazemethod.mp4 --mobile64
```

## JavaScript / Browser API

```js
import { inspectMP4, patchMP4, scoreTikTokReadiness } from './src/index.js';

const arrayBuffer = await file.arrayBuffer();

// 1. Inspect real FPS, bitrate, codec, HDR tags & FastStart status
const info = inspectMP4(arrayBuffer);
const readiness = scoreTikTokReadiness(info);
console.log(info.fps, info.bitrateMbps, info.hdr, readiness.score);

// 2. Patch container losslessly (zero frame re-encoding)
const { data, actions } = patchMP4(arrayBuffer, { mode: 'mobile64' });
const patchedBlob = new Blob([data], { type: 'video/mp4' });
```

## What Container Patching Modifies (And What It Does Not)

- **Modified:** Top-level atom order (`moov` before `mdat`), `stco`/`co64` chunk byte offsets, `ftyp` major brand (`mp42` in classic mode), and optional `udta`/`meta` boxes zeroed into `free` space.
- **Untouched:** Video frames (`H.264`/`HEVC`/`AV1`), audio samples (`AAC-LC`), resolution, frame rate, and HDR `colr` metadata remain bit-identical.

## License

MIT License — see [LICENSE](./LICENSE).
