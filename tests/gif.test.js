import { describe, it, expect } from 'vitest';
import { medianCut, createPaletteMapper, bayerThreshold, quantizeFrame, collectSamples, lzwEncode, toSubBlocks, paletteBits, distributeDelays, encodeGif } from '../src/export/gif.js';

/* --------------------------------------------------------------- helpers */

/**
 * Reference GIF-LZW decoder, written independently of the encoder, so the
 * round-trip test actually proves the bitstream is spec-shaped.
 */
function lzwDecode(bytes, minCodeSize) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let dict = [];
  let codeSize = minCodeSize + 1;
  const reset = () => {
    dict = [];
    for (let i = 0; i < clearCode; i += 1) dict.push([i]);
    dict.push(null, null); // clear + eoi placeholders
    codeSize = minCodeSize + 1;
  };
  reset();

  const out = [];
  let bitPos = 0;
  const readCode = () => {
    let code = 0;
    for (let i = 0; i < codeSize; i += 1) {
      const byte = bytes[bitPos >> 3];
      if (byte === undefined) return eoiCode;
      code |= ((byte >> (bitPos & 7)) & 1) << i;
      bitPos += 1;
    }
    return code;
  };

  let previous = null;
  for (;;) {
    const code = readCode();
    if (code === clearCode) { reset(); previous = null; continue; }
    if (code === eoiCode) break;
    let entry;
    if (code < dict.length && dict[code]) entry = dict[code];
    else if (previous) entry = previous.concat([previous[0]]);
    else break;
    out.push(...entry);
    if (previous) {
      dict.push(previous.concat([entry[0]]));
      if (dict.length >= (1 << codeSize) && codeSize < 12) codeSize += 1;
    }
    previous = entry;
  }
  return out;
}

function unSubBlock(bytes, start) {
  const out = [];
  let p = start;
  while (bytes[p] !== 0) {
    const length = bytes[p];
    for (let i = 0; i < length; i += 1) out.push(bytes[p + 1 + i]);
    p += length + 1;
  }
  return { data: Uint8Array.from(out), end: p + 1 };
}

function rgbBuffer(triples) {
  return Uint8Array.from(triples.flat());
}

/* ------------------------------------------------------------ quantiser */

describe('medianCut', () => {
  it('returns exactly the requested number of colours for rich input', () => {
    const data = new Uint8Array(3000);
    for (let i = 0; i < 1000; i += 1) {
      data[i * 3] = (i * 7) & 255;
      data[i * 3 + 1] = (i * 13) & 255;
      data[i * 3 + 2] = (i * 29) & 255;
    }
    expect(medianCut(data, 16)).toHaveLength(16);
    expect(medianCut(data, 256)).toHaveLength(256);
  });

  it('collapses a single-colour image without inventing colours', () => {
    const data = rgbBuffer(Array.from({ length: 50 }, () => [10, 20, 30]));
    const palette = medianCut(data, 64);
    expect(palette.length).toBeLessThanOrEqual(64);
    for (const entry of palette) expect(entry).toEqual([10, 20, 30]);
  });

  it('separates two well-spaced clusters', () => {
    const data = rgbBuffer([
      ...Array.from({ length: 20 }, () => [250, 250, 250]),
      ...Array.from({ length: 20 }, () => [5, 5, 5]),
    ]);
    const palette = medianCut(data, 2);
    const sorted = palette.map((c) => c[0]).sort((a, b) => a - b);
    expect(sorted[0]).toBeLessThan(50);
    expect(sorted[1]).toBeGreaterThan(200);
  });

  it('clamps the colour count into GIF range', () => {
    const data = rgbBuffer(Array.from({ length: 400 }, (_, i) => [i & 255, 0, 0]));
    expect(medianCut(data, 9999).length).toBeLessThanOrEqual(256);
    expect(medianCut(data, 0).length).toBeGreaterThanOrEqual(2);
  });

  it('handles empty input', () => {
    expect(medianCut(new Uint8Array(0), 8)).toEqual([[0, 0, 0]]);
  });

  it('every palette entry is a valid byte triple', () => {
    const data = rgbBuffer(Array.from({ length: 500 }, (_, i) => [i & 255, (i * 3) & 255, (i * 7) & 255]));
    for (const entry of medianCut(data, 32)) {
      expect(entry).toHaveLength(3);
      for (const channel of entry) {
        expect(Number.isInteger(channel)).toBe(true);
        expect(channel).toBeGreaterThanOrEqual(0);
        expect(channel).toBeLessThanOrEqual(255);
      }
    }
  });
});

describe('createPaletteMapper', () => {
  const palette = [[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 0, 255]];
  const map = createPaletteMapper(palette);

  it('finds exact matches', () => {
    expect(map(0, 0, 0)).toBe(0);
    expect(map(255, 255, 255)).toBe(1);
    expect(map(255, 0, 0)).toBe(2);
  });

  it('snaps near colours to the closest entry', () => {
    expect(map(250, 250, 250)).toBe(1);
    expect(map(240, 8, 8)).toBe(2);
  });

  it('is stable across repeated lookups (cache correctness)', () => {
    for (let i = 0; i < 3; i += 1) expect(map(12, 200, 30)).toBe(map(12, 200, 30));
  });

  it('always returns an in-range index', () => {
    for (let i = 0; i < 200; i += 1) {
      const index = map((i * 11) & 255, (i * 37) & 255, (i * 53) & 255);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(palette.length);
    }
  });
});

describe('bayerThreshold', () => {
  it('is centred on zero', () => {
    let sum = 0;
    for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) sum += bayerThreshold(x, y);
    expect(sum).toBeCloseTo(0, 6);
  });

  it('tiles every 8 pixels', () => {
    expect(bayerThreshold(3, 5)).toBe(bayerThreshold(11, 13));
  });

  it('stays within ±0.5', () => {
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        expect(Math.abs(bayerThreshold(x, y))).toBeLessThanOrEqual(0.5);
      }
    }
  });
});

describe('quantizeFrame', () => {
  const palette = [[0, 0, 0], [255, 255, 255]];
  const map = createPaletteMapper(palette);

  it('emits one index per pixel', () => {
    const rgba = new Uint8ClampedArray(4 * 4 * 4);
    expect(quantizeFrame(rgba, 4, 4, map)).toHaveLength(16);
  });

  it('maps black and white correctly with no dithering', () => {
    const rgba = new Uint8ClampedArray(8);
    rgba.set([0, 0, 0, 255, 255, 255, 255, 255]);
    const indices = quantizeFrame(rgba, 2, 1, map, 0);
    expect(Array.from(indices)).toEqual([0, 1]);
  });

  it('breaks a flat mid-grey into a dither pattern', () => {
    const size = 8;
    const rgba = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < size * size; i += 1) rgba.set([128, 128, 128, 255], i * 4);
    const flat = new Set(quantizeFrame(rgba, size, size, map, 0));
    const dithered = new Set(quantizeFrame(rgba, size, size, map, 1));
    expect(flat.size).toBe(1);
    expect(dithered.size).toBe(2);
  });
});

describe('collectSamples', () => {
  it('subsamples every frame into flat RGB triples', () => {
    const frames = [new Uint8ClampedArray(4 * 10), new Uint8ClampedArray(4 * 10)];
    const samples = collectSamples(frames, 5);
    expect(samples.length % 3).toBe(0);
    expect(samples.length).toBe(2 * 2 * 3);
  });

  it('preserves colours it samples', () => {
    const frame = new Uint8ClampedArray(4 * 4);
    frame.set([7, 8, 9, 255], 0);
    const samples = collectSamples([frame], 4);
    expect(Array.from(samples.subarray(0, 3))).toEqual([7, 8, 9]);
  });
});

/* ------------------------------------------------------------------ LZW */

describe('lzwEncode', () => {
  const roundTrip = (indices, minCodeSize) =>
    lzwDecode(lzwEncode(Uint8Array.from(indices), minCodeSize), minCodeSize);

  it('round-trips a trivial run', () => {
    const input = [1, 1, 1, 1, 2, 2, 3];
    expect(roundTrip(input, 2)).toEqual(input);
  });

  it('round-trips a long uniform run (deep dictionary growth)', () => {
    const input = new Array(5000).fill(3);
    expect(roundTrip(input, 2)).toEqual(input);
  });

  it('round-trips a repeating pattern that triggers the KwKwK case', () => {
    const input = [1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2];
    expect(roundTrip(input, 2)).toEqual(input);
  });

  it('round-trips pseudo-random 8-bit data across code-size growth', () => {
    let seed = 12345;
    const input = Array.from({ length: 20000 }, () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >> 8) & 0xff;
    });
    expect(roundTrip(input, 8)).toEqual(input);
  });

  it('round-trips data long enough to exhaust the 4096-code dictionary', () => {
    let seed = 99;
    const input = Array.from({ length: 90000 }, () => {
      seed = (seed * 48271) % 2147483647;
      return seed & 0x0f;
    });
    expect(roundTrip(input, 4)).toEqual(input);
  });

  it('starts with a clear code', () => {
    const bytes = lzwEncode(Uint8Array.from([1, 2, 3]), 2);
    expect(bytes[0] & 0b111).toBe(4); // clear code = 1 << 2, in the low 3 bits
  });

  it('handles empty input', () => {
    expect(roundTrip([], 2)).toEqual([]);
  });

  it('honours a minimum code size of 2 even when asked for less', () => {
    expect(() => lzwEncode(Uint8Array.from([0, 1, 0]), 1)).not.toThrow();
    expect(roundTrip([0, 1, 0], 1).length).toBeGreaterThan(0);
  });
});

describe('toSubBlocks', () => {
  it('splits into <=255-byte blocks and terminates with zero', () => {
    const bytes = new Uint8Array(600).fill(7);
    const blocks = toSubBlocks(bytes);
    expect(blocks[0]).toBe(255);
    expect(blocks[256]).toBe(255);
    expect(blocks[512]).toBe(90);
    expect(blocks[blocks.length - 1]).toBe(0);
  });

  it('round-trips through the reader', () => {
    const bytes = Uint8Array.from({ length: 700 }, (_, i) => i & 255);
    const blocks = Uint8Array.from(toSubBlocks(bytes));
    expect(Array.from(unSubBlock(blocks, 0).data)).toEqual(Array.from(bytes));
  });

  it('emits just the terminator for empty input', () => {
    expect(toSubBlocks(new Uint8Array(0))).toEqual([0]);
  });
});

describe('paletteBits', () => {
  it('rounds up to the next power of two', () => {
    expect(paletteBits(2)).toBe(1);
    expect(paletteBits(3)).toBe(2);
    expect(paletteBits(200)).toBe(8);
    expect(paletteBits(256)).toBe(8);
  });
});

describe('distributeDelays', () => {
  it('sums to the true clip length rather than drifting', () => {
    const delays = distributeDelays(30, 30);
    expect(delays).toHaveLength(30);
    expect(delays.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('is exact for a rate that divides 100', () => {
    expect(distributeDelays(4, 20)).toEqual([5, 5, 5, 5]);
  });

  it('never emits a delay below the 2cs floor browsers enforce', () => {
    for (const delay of distributeDelays(60, 60)) expect(delay).toBeGreaterThanOrEqual(2);
  });
});

/* ------------------------------------------------------------- GIF file */

describe('encodeGif', () => {
  const palette = [[0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255]];
  const frame = (fill) => ({ indices: Uint8Array.from({ length: 16 }, () => fill), delay: 5 });
  const gif = encodeGif({ width: 4, height: 4, palette, frames: [frame(1), frame(2)], loop: 0 });

  it('starts with the GIF89a signature and ends with the trailer', () => {
    expect(String.fromCharCode(...gif.subarray(0, 6))).toBe('GIF89a');
    expect(gif[gif.length - 1]).toBe(0x3b);
  });

  it('writes the logical screen size little-endian', () => {
    expect(gif[6] + (gif[7] << 8)).toBe(4);
    expect(gif[8] + (gif[9] << 8)).toBe(4);
  });

  it('declares a global colour table sized to a power of two', () => {
    expect(gif[10] & 0x80).toBe(0x80); // GCT flag
    const bits = (gif[10] & 0x07) + 1;
    expect(1 << bits).toBe(4);
  });

  it('stores the palette right after the screen descriptor', () => {
    expect(Array.from(gif.subarray(13, 16))).toEqual([0, 0, 0]);
    expect(Array.from(gif.subarray(16, 19))).toEqual([255, 0, 0]);
  });

  it('includes the NETSCAPE2.0 loop extension set to infinite', () => {
    const text = String.fromCharCode(...gif);
    const at = text.indexOf('NETSCAPE2.0');
    expect(at).toBeGreaterThan(0);
    expect(gif[at + 11]).toBe(0x03);
    expect(gif[at + 12]).toBe(0x01);
    expect(gif[at + 13] + (gif[at + 14] << 8)).toBe(0); // 0 = loop forever
  });

  it('writes one graphic control + image descriptor per frame', () => {
    let gce = 0;
    let descriptors = 0;
    for (let i = 0; i < gif.length - 2; i += 1) {
      if (gif[i] === 0x21 && gif[i + 1] === 0xf9 && gif[i + 2] === 0x04) gce += 1;
    }
    for (let i = 0; i < gif.length; i += 1) if (gif[i] === 0x2c) descriptors += 1;
    expect(gce).toBe(2);
    expect(descriptors).toBeGreaterThanOrEqual(2);
  });

  it('round-trips the first frame’s pixels through the reference decoder', () => {
    // First image descriptor follows the first GCE (8 bytes) — locate it directly.
    const start = gif.indexOf(0x2c);
    const minCodeSize = gif[start + 10];
    const { data } = unSubBlock(gif, start + 11);
    expect(lzwDecode(data, minCodeSize)).toEqual(new Array(16).fill(1));
  });

  it('rejects an empty frame list', () => {
    expect(() => encodeGif({ width: 4, height: 4, palette, frames: [] })).toThrow(/no frames/);
  });

  it('pads a short palette up to the table size', () => {
    const small = encodeGif({ width: 1, height: 1, palette: [[1, 2, 3], [4, 5, 6], [7, 8, 9]], frames: [{ indices: Uint8Array.of(2), delay: 5 }] });
    const bits = (small[10] & 0x07) + 1;
    expect(1 << bits).toBe(4);
    expect(Array.from(small.subarray(13 + 9, 13 + 12))).toEqual([0, 0, 0]); // 4th slot padded
  });
});
