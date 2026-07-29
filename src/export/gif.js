/**
 * GIF89a encoder written from scratch: median-cut quantisation, optional
 * ordered dithering, GIF-flavoured LZW and the NETSCAPE2.0 loop extension.
 */

import { clamp } from '../core/util.js';

/* ------------------------------------------------------------------ *
 * Quantisation
 * ------------------------------------------------------------------ */

function channelRanges(data, indices) {
  let rMin = 255; let rMax = 0;
  let gMin = 255; let gMax = 0;
  let bMin = 255; let bMax = 0;
  for (const i of indices) {
    const r = data[i * 3];
    const g = data[i * 3 + 1];
    const b = data[i * 3 + 2];
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
    if (b < bMin) bMin = b;
    if (b > bMax) bMax = b;
  }
  // Weighted to approximate perceived importance of each channel.
  const ranges = [(rMax - rMin) * 1.0, (gMax - gMin) * 1.2, (bMax - bMin) * 0.8];
  let channel = 0;
  if (ranges[1] > ranges[channel]) channel = 1;
  if (ranges[2] > ranges[channel]) channel = 2;
  return { channel, volume: Math.max(ranges[0], ranges[1], ranges[2]) };
}

/**
 * Median-cut colour quantisation.
 * @param {Uint8Array|number[]} data flat RGB triples
 * @param {number} maxColors 2..256
 * @returns {number[][]} palette of [r, g, b]
 */
export function medianCut(data, maxColors = 256) {
  const count = Math.floor(data.length / 3);
  if (count === 0) return [[0, 0, 0]];
  const target = clamp(Math.floor(maxColors), 2, 256);

  let boxes = [{ indices: Array.from({ length: count }, (_, i) => i) }];
  boxes[0] = { ...boxes[0], ...channelRanges(data, boxes[0].indices) };

  while (boxes.length < target) {
    let bestIndex = -1;
    let bestVolume = 0;
    for (let i = 0; i < boxes.length; i += 1) {
      if (boxes[i].indices.length > 1 && boxes[i].volume > bestVolume) {
        bestVolume = boxes[i].volume;
        bestIndex = i;
      }
    }
    if (bestIndex < 0) break;

    const box = boxes[bestIndex];
    const ch = box.channel;
    const sorted = box.indices.slice().sort((a, b) => data[a * 3 + ch] - data[b * 3 + ch]);
    const mid = Math.floor(sorted.length / 2);
    const left = sorted.slice(0, mid);
    const right = sorted.slice(mid);
    if (!left.length || !right.length) {
      boxes[bestIndex] = { ...box, volume: 0 };
      continue;
    }
    const a = { indices: left };
    const b = { indices: right };
    boxes.splice(bestIndex, 1,
      { ...a, ...channelRanges(data, a.indices) },
      { ...b, ...channelRanges(data, b.indices) });
  }

  return boxes.map((box) => {
    let r = 0; let g = 0; let b = 0;
    for (const i of box.indices) {
      r += data[i * 3];
      g += data[i * 3 + 1];
      b += data[i * 3 + 2];
    }
    const n = box.indices.length || 1;
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  });
}

/** Nearest-palette-entry lookup memoised on a 5:5:5 colour key. */
export function createPaletteMapper(palette) {
  const cache = new Int16Array(32768).fill(-1);
  const size = palette.length;
  return function map(r, g, b) {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const cached = cache[key];
    if (cached >= 0) return cached;
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < size; i += 1) {
      const entry = palette[i];
      const dr = r - entry[0];
      const dg = g - entry[1];
      const db = b - entry[2];
      const distance = dr * dr * 3 + dg * dg * 6 + db * db;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
        if (distance === 0) break;
      }
    }
    cache[key] = best;
    return best;
  };
}

const BAYER8 = [
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
];

/** Ordered-dither offset in [-0.5, 0.5], with a mean of exactly zero. */
export function bayerThreshold(x, y) {
  return (BAYER8[(y & 7) * 8 + (x & 7)] + 0.5) / 64 - 0.5;
}

/** Map an RGBA buffer onto `palette`, returning one index per pixel. */
export function quantizeFrame(rgba, width, height, mapper, dither = 0) {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      let r = rgba[p];
      let g = rgba[p + 1];
      let b = rgba[p + 2];
      if (dither > 0) {
        const t = bayerThreshold(x, y) * dither * 32;
        r = clamp(r + t, 0, 255);
        g = clamp(g + t, 0, 255);
        b = clamp(b + t, 0, 255);
      }
      out[y * width + x] = mapper(r | 0, g | 0, b | 0);
    }
  }
  return out;
}

/** Sample every `stride`-th pixel of each frame into a flat RGB buffer. */
export function collectSamples(frames, stride = 7) {
  const step = Math.max(1, Math.floor(stride));
  const perFrame = Math.ceil(frames[0].length / 4 / step);
  const data = new Uint8Array(perFrame * frames.length * 3);
  let cursor = 0;
  for (const rgba of frames) {
    for (let p = 0; p < rgba.length; p += 4 * step) {
      data[cursor] = rgba[p];
      data[cursor + 1] = rgba[p + 1];
      data[cursor + 2] = rgba[p + 2];
      cursor += 3;
    }
  }
  return data.subarray(0, cursor);
}

/* ------------------------------------------------------------------ *
 * LZW
 * ------------------------------------------------------------------ */

/**
 * GIF variable-width LZW. The code width grows just before a code that would
 * not fit is assigned, matching the decoder's mirror rule (no "early change").
 */
export function lzwEncode(indices, minCodeSize) {
  const min = Math.max(2, minCodeSize);
  const clearCode = 1 << min;
  const eoiCode = clearCode + 1;
  const output = [];
  let codeSize = min + 1;
  let nextCode = eoiCode + 1;
  let table = new Map();
  let bitBuffer = 0;
  let bitCount = 0;

  const emit = (code) => {
    bitBuffer |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      output.push(bitBuffer & 0xff);
      bitBuffer >>>= 8;
      bitCount -= 8;
    }
  };

  emit(clearCode);
  if (!indices.length) {
    emit(eoiCode);
    if (bitCount > 0) output.push(bitBuffer & 0xff);
    return Uint8Array.from(output);
  }

  let prefix = indices[0] & (clearCode - 1);
  for (let i = 1; i < indices.length; i += 1) {
    const k = indices[i] & (clearCode - 1);
    const key = (prefix << 8) | k;
    const existing = table.get(key);
    if (existing !== undefined) {
      prefix = existing;
      continue;
    }
    emit(prefix);
    if (nextCode === 4096) {
      emit(clearCode);
      table = new Map();
      nextCode = eoiCode + 1;
      codeSize = min + 1;
    } else {
      if (nextCode >= (1 << codeSize) && codeSize < 12) codeSize += 1;
      table.set(key, nextCode);
      nextCode += 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoiCode);
  if (bitCount > 0) output.push(bitBuffer & 0xff);
  return Uint8Array.from(output);
}

export function toSubBlocks(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += 255) {
    const chunk = bytes.subarray(i, Math.min(i + 255, bytes.length));
    out.push(chunk.length, ...chunk);
  }
  out.push(0);
  return out;
}

/* ------------------------------------------------------------------ *
 * File assembly
 * ------------------------------------------------------------------ */

export function paletteBits(colorCount) {
  let bits = 1;
  while (1 << bits < colorCount) bits += 1;
  return clamp(bits, 1, 8);
}

/**
 * Per-frame delays in centiseconds that sum to the true clip length, spreading
 * the rounding error instead of letting it accumulate.
 */
export function distributeDelays(frames, fps) {
  const delays = [];
  for (let i = 0; i < frames; i += 1) {
    const start = Math.round((i * 100) / fps);
    const end = Math.round(((i + 1) * 100) / fps);
    delays.push(Math.max(2, end - start));
  }
  return delays;
}

/**
 * @param {object} options
 * @param {number} options.width
 * @param {number} options.height
 * @param {number[][]} options.palette
 * @param {Array<{indices: Uint8Array, delay: number}>} options.frames
 * @param {number} [options.loop] 0 = forever
 * @returns {Uint8Array}
 */
export function encodeGif({ width, height, palette, frames, loop = 0 }) {
  if (!frames.length) throw new Error('encodeGif: no frames');
  const bits = paletteBits(palette.length);
  const tableSize = 1 << bits;
  const bytes = [];

  bytes.push(...[0x47, 0x49, 0x46, 0x38, 0x39, 0x61]); // GIF89a
  bytes.push(width & 0xff, (width >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff);
  bytes.push(0x80 | ((bits - 1) << 4) | (bits - 1), 0, 0);

  for (let i = 0; i < tableSize; i += 1) {
    const entry = palette[i] || [0, 0, 0];
    bytes.push(entry[0] & 0xff, entry[1] & 0xff, entry[2] & 0xff);
  }

  // NETSCAPE2.0 application extension → looping
  bytes.push(0x21, 0xff, 0x0b);
  bytes.push(...Array.from('NETSCAPE2.0', (c) => c.charCodeAt(0)));
  bytes.push(0x03, 0x01, loop & 0xff, (loop >> 8) & 0xff, 0x00);

  const minCodeSize = Math.max(2, bits);
  for (const frame of frames) {
    const delay = Math.max(2, Math.round(frame.delay));
    bytes.push(0x21, 0xf9, 0x04, 0x04, delay & 0xff, (delay >> 8) & 0xff, 0x00, 0x00);
    bytes.push(0x2c, 0, 0, 0, 0);
    bytes.push(width & 0xff, (width >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff);
    bytes.push(0x00);
    bytes.push(minCodeSize);
    bytes.push(...toSubBlocks(lzwEncode(frame.indices, minCodeSize)));
  }

  bytes.push(0x3b);
  return Uint8Array.from(bytes);
}

/**
 * Full pipeline: draw every frame, build one shared palette, encode.
 * `drawFrame(index)` paints frame `index` on the source canvas.
 */
export async function createLoopedGif({
  sourceCanvas, plan, size, drawFrame, colors = 200, dither = 0.35, onProgress, signal,
}) {
  const scratch = document.createElement('canvas');
  scratch.width = size;
  scratch.height = size;
  const ctx = scratch.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const buffers = [];
  for (let i = 0; i < plan.frames; i += 1) {
    if (signal && signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
    // eslint-disable-next-line no-await-in-loop
    await drawFrame(i);
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(sourceCanvas, 0, 0, size, size);
    buffers.push(ctx.getImageData(0, 0, size, size).data);
    if (onProgress) onProgress(((i + 1) / plan.frames) * 0.6);
    // eslint-disable-next-line no-await-in-loop
    if (i % 3 === 2) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const palette = medianCut(collectSamples(buffers, 7), clamp(colors, 8, 256));
  const mapper = createPaletteMapper(palette);
  const delays = distributeDelays(plan.frames, plan.fps);

  const frames = [];
  for (let i = 0; i < buffers.length; i += 1) {
    if (signal && signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
    frames.push({ indices: quantizeFrame(buffers[i], size, size, mapper, dither), delay: delays[i] });
    if (onProgress) onProgress(0.6 + ((i + 1) / buffers.length) * 0.4);
    // eslint-disable-next-line no-await-in-loop
    if (i % 3 === 2) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return new Blob([encodeGif({ width: size, height: size, palette, frames, loop: 0 })], { type: 'image/gif' });
}
