import { describe, it, expect } from 'vitest';
import { u8, u16, u24, u32, ascii, concat, box, fullBox, buildSttsEntries, muxMp4, estimateBitrate } from '../src/export/mp4.js';

/* --------------------------------------------------------------- helpers */

function readU32(bytes, offset) {
  return ((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3];
}

function typeAt(bytes, offset) {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

/** List the boxes in [start, end). */
function listBoxes(bytes, start = 0, end = bytes.length) {
  const boxes = [];
  let p = start;
  while (p + 8 <= end) {
    const size = readU32(bytes, p);
    if (size < 8) break;
    boxes.push({ type: typeAt(bytes, p + 4), size, start: p, payload: p + 8 });
    p += size;
  }
  return boxes;
}

/** Resolve a slash path like 'moov/trak/mdia/minf/stbl/stsz'. */
function findBox(bytes, path) {
  let start = 0;
  let end = bytes.length;
  let found = null;
  for (const name of path.split('/')) {
    found = listBoxes(bytes, start, end).find((b) => b.type === name);
    if (!found) return null;
    start = found.payload;
    end = found.start + found.size;
  }
  return found;
}

function makeSamples(count, size = 100) {
  return Array.from({ length: count }, (_, i) => ({
    data: new Uint8Array(size).fill(i & 0xff),
    keyFrame: i % 10 === 0,
  }));
}

const AVCC = new Uint8Array([1, 100, 0, 40, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x28, 1, 0, 4, 0x68, 0xee, 0x3c, 0x80]);

/* ----------------------------------------------------------------- tests */

describe('byte writers', () => {
  it('writes big-endian integers', () => {
    expect(Array.from(u8(0x12))).toEqual([0x12]);
    expect(Array.from(u16(0x1234))).toEqual([0x12, 0x34]);
    expect(Array.from(u24(0x123456))).toEqual([0x12, 0x34, 0x56]);
    expect(Array.from(u32(0x12345678))).toEqual([0x12, 0x34, 0x56, 0x78]);
  });

  it('handles values above 2^31 without sign issues', () => {
    expect(Array.from(u32(0xfedcba98))).toEqual([0xfe, 0xdc, 0xba, 0x98]);
  });

  it('encodes ascii', () => {
    expect(Array.from(ascii('moov'))).toEqual([0x6d, 0x6f, 0x6f, 0x76]);
  });

  it('concatenates in order', () => {
    expect(Array.from(concat([u8(1), u8(2), u8(3)]))).toEqual([1, 2, 3]);
    expect(concat([]).length).toBe(0);
  });
});

describe('box / fullBox', () => {
  it('prefixes size and type', () => {
    const result = box('free', u32(0xdeadbeef));
    expect(result.length).toBe(12);
    expect(readU32(result, 0)).toBe(12);
    expect(typeAt(result, 4)).toBe('free');
  });

  it('writes an empty box as 8 bytes', () => {
    expect(box('skip').length).toBe(8);
  });

  it('adds a version/flags header for full boxes', () => {
    const result = fullBox('mvhd', 1, 0x000007);
    expect(result.length).toBe(12);
    expect(result[8]).toBe(1);
    expect(Array.from(result.subarray(9, 12))).toEqual([0, 0, 7]);
  });
});

describe('buildSttsEntries', () => {
  it('collapses a constant frame rate into one entry', () => {
    expect(buildSttsEntries([1000, 1000, 1000])).toEqual([{ count: 3, delta: 1000 }]);
  });

  it('splits on a change of duration', () => {
    expect(buildSttsEntries([1000, 1000, 500, 1000])).toEqual([
      { count: 2, delta: 1000 },
      { count: 1, delta: 500 },
      { count: 1, delta: 1000 },
    ]);
  });

  it('handles an empty list', () => {
    expect(buildSttsEntries([])).toEqual([]);
  });
});

describe('muxMp4', () => {
  const samples = makeSamples(30, 128);
  const file = muxMp4({ width: 480, height: 480, fps: 30, description: AVCC, samples });

  it('starts with ftyp and contains moov before mdat (faststart)', () => {
    const top = listBoxes(file).map((b) => b.type);
    expect(top[0]).toBe('ftyp');
    expect(top).toContain('moov');
    expect(top).toContain('mdat');
    expect(top.indexOf('moov')).toBeLessThan(top.indexOf('mdat'));
  });

  it('declares an isom brand', () => {
    expect(typeAt(file, 8)).toBe('isom');
  });

  it('covers the whole buffer with well-formed boxes', () => {
    const top = listBoxes(file);
    const total = top.reduce((sum, b) => sum + b.size, 0);
    expect(total).toBe(file.length);
  });

  it('carries every sample byte in mdat', () => {
    const mdat = listBoxes(file).find((b) => b.type === 'mdat');
    const payloadBytes = samples.reduce((sum, s) => sum + s.data.length, 0);
    expect(mdat.size).toBe(payloadBytes + 8);
  });

  it('nests the standard track structure', () => {
    for (const path of [
      'moov/mvhd', 'moov/trak/tkhd', 'moov/trak/mdia/mdhd', 'moov/trak/mdia/hdlr',
      'moov/trak/mdia/minf/vmhd', 'moov/trak/mdia/minf/dinf/dref',
      'moov/trak/mdia/minf/stbl/stsd', 'moov/trak/mdia/minf/stbl/stts',
      'moov/trak/mdia/minf/stbl/stss', 'moov/trak/mdia/minf/stbl/stsc',
      'moov/trak/mdia/minf/stbl/stsz', 'moov/trak/mdia/minf/stbl/stco',
    ]) {
      expect(findBox(file, path), `missing ${path}`).not.toBeNull();
    }
  });

  it('embeds the avcC description inside an avc1 sample entry', () => {
    const stsd = findBox(file, 'moov/trak/mdia/minf/stbl/stsd');
    const avc1 = listBoxes(file, stsd.payload + 8, stsd.start + stsd.size).find((b) => b.type === 'avc1');
    expect(avc1).toBeTruthy();
    // width / height live 24 bytes into the sample entry payload
    expect((file[avc1.payload + 24] << 8) + file[avc1.payload + 25]).toBe(480);
    expect((file[avc1.payload + 26] << 8) + file[avc1.payload + 27]).toBe(480);
    const avcC = listBoxes(file, avc1.payload + 78, avc1.start + avc1.size).find((b) => b.type === 'avcC');
    expect(avcC).toBeTruthy();
    expect(Array.from(file.subarray(avcC.payload, avcC.payload + AVCC.length))).toEqual(Array.from(AVCC));
  });

  it('records one stsz entry per sample with the right size', () => {
    const stsz = findBox(file, 'moov/trak/mdia/minf/stbl/stsz');
    expect(readU32(file, stsz.payload + 4)).toBe(0); // per-sample sizes, not uniform
    expect(readU32(file, stsz.payload + 8)).toBe(samples.length);
    expect(readU32(file, stsz.payload + 12)).toBe(128);
  });

  it('points stco at the real mdat payload offset', () => {
    const stco = findBox(file, 'moov/trak/mdia/minf/stbl/stco');
    expect(readU32(file, stco.payload + 4)).toBe(1); // one chunk
    const chunkOffset = readU32(file, stco.payload + 8);
    const mdat = listBoxes(file).find((b) => b.type === 'mdat');
    expect(chunkOffset).toBe(mdat.payload);
    // …and that offset really is the first sample's first byte.
    expect(file[chunkOffset]).toBe(samples[0].data[0]);
  });

  it('lists the key frames in stss', () => {
    const stss = findBox(file, 'moov/trak/mdia/minf/stbl/stss');
    const count = readU32(file, stss.payload + 4);
    expect(count).toBe(3); // frames 0, 10, 20 → 1-based 1, 11, 21
    expect(readU32(file, stss.payload + 8)).toBe(1);
    expect(readU32(file, stss.payload + 12)).toBe(11);
  });

  it('uses a timescale that makes each frame an exact integer duration', () => {
    const mdhd = findBox(file, 'moov/trak/mdia/mdhd');
    const timescale = readU32(file, mdhd.payload + 12);
    const stts = findBox(file, 'moov/trak/mdia/minf/stbl/stts');
    const delta = readU32(file, stts.payload + 12);
    expect(timescale / delta).toBeCloseTo(30, 9);
  });

  it('always marks at least one sync sample', () => {
    const noKeys = makeSamples(4).map((s) => ({ ...s, keyFrame: false }));
    const out = muxMp4({ width: 64, height: 64, fps: 10, description: AVCC, samples: noKeys });
    const stss = findBox(out, 'moov/trak/mdia/minf/stbl/stss');
    expect(readU32(out, stss.payload + 4)).toBe(1);
  });

  it('rejects empty or undescribed input', () => {
    expect(() => muxMp4({ width: 8, height: 8, fps: 30, description: AVCC, samples: [] })).toThrow(/no samples/);
    expect(() => muxMp4({ width: 8, height: 8, fps: 30, description: null, samples: makeSamples(1) })).toThrow(/description/);
  });

  it('scales to a long clip without the two moov passes drifting', () => {
    const long = muxMp4({ width: 1080, height: 1080, fps: 60, description: AVCC, samples: makeSamples(600, 4096) });
    const stco = findBox(long, 'moov/trak/mdia/minf/stbl/stco');
    const mdat = listBoxes(long).find((b) => b.type === 'mdat');
    expect(readU32(long, stco.payload + 8)).toBe(mdat.payload);
  });
});

describe('estimateBitrate', () => {
  it('grows with resolution and frame rate', () => {
    expect(estimateBitrate(1080, 60)).toBeGreaterThan(estimateBitrate(480, 30));
  });

  it('stays inside sane bounds', () => {
    expect(estimateBitrate(64, 5)).toBeGreaterThanOrEqual(1_500_000);
    expect(estimateBitrate(4096, 120)).toBeLessThanOrEqual(24_000_000);
  });
});
