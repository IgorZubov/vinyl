/**
 * A minimal, dependency-free ISO-BMFF (MP4) muxer for H.264 in AVCC form,
 * plus a WebCodecs encoder that feeds it.
 *
 * Only what a single-track progressive video file needs: ftyp / moov / mdat
 * with one chunk. `moov` is written before `mdat` (faststart) by building it
 * twice — the second pass knows the real chunk offset, and the box is
 * byte-identical in size either way.
 */

/* ------------------------------------------------------------------ *
 * Byte helpers
 * ------------------------------------------------------------------ */

export function u8(value) {
  return new Uint8Array([value & 0xff]);
}

export function u16(value) {
  return new Uint8Array([(value >> 8) & 0xff, value & 0xff]);
}

export function u24(value) {
  return new Uint8Array([(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]);
}

export function u32(value) {
  return new Uint8Array([
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

export function ascii(text) {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

export function zeros(count) {
  return new Uint8Array(count);
}

export function concat(parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function box(type, ...children) {
  const body = concat(children);
  return concat([u32(body.length + 8), ascii(type), body]);
}

export function fullBox(type, version, flags, ...children) {
  return box(type, u8(version), u24(flags), ...children);
}

const MATRIX = concat([
  u32(0x00010000), u32(0), u32(0),
  u32(0), u32(0x00010000), u32(0),
  u32(0), u32(0), u32(0x40000000),
]);

/* ------------------------------------------------------------------ *
 * Sample tables
 * ------------------------------------------------------------------ */

/** Run-length compress per-sample durations into stts entries. */
export function buildSttsEntries(durations) {
  const entries = [];
  for (const duration of durations) {
    const last = entries[entries.length - 1];
    if (last && last.delta === duration) last.count += 1;
    else entries.push({ count: 1, delta: duration });
  }
  return entries;
}

function stts(durations) {
  const entries = buildSttsEntries(durations);
  const parts = [u32(entries.length)];
  for (const entry of entries) parts.push(u32(entry.count), u32(entry.delta));
  return fullBox('stts', 0, 0, ...parts);
}

function stss(syncSamples) {
  const parts = [u32(syncSamples.length)];
  for (const index of syncSamples) parts.push(u32(index));
  return fullBox('stss', 0, 0, ...parts);
}

function stsc(sampleCount) {
  return fullBox('stsc', 0, 0, u32(1), u32(1), u32(sampleCount), u32(1));
}

function stsz(sizes) {
  const parts = [u32(0), u32(sizes.length)];
  for (const size of sizes) parts.push(u32(size));
  return fullBox('stsz', 0, 0, ...parts);
}

function stco(offset) {
  return fullBox('stco', 0, 0, u32(1), u32(offset));
}

function avcCBox(description) {
  return box('avcC', new Uint8Array(description));
}

function avc1(width, height, description) {
  const compressorName = new Uint8Array(32);
  const name = 'Vinyl Spin Studio';
  compressorName[0] = name.length;
  compressorName.set(ascii(name), 1);
  return box(
    'avc1',
    zeros(6),
    u16(1), // data reference index
    u16(0), u16(0), zeros(12), // pre_defined / reserved
    u16(width), u16(height),
    u32(0x00480000), u32(0x00480000), // 72 dpi
    u32(0),
    u16(1), // frame count
    compressorName,
    u16(0x0018), // depth
    u16(0xffff), // pre_defined
    avcCBox(description),
  );
}

/* ------------------------------------------------------------------ *
 * Muxer
 * ------------------------------------------------------------------ */

function buildMoov(spec, chunkOffset) {
  const {
    width, height, movieTimescale, mediaTimescale,
    movieDuration, mediaDuration, sizes, durations, syncSamples, description,
  } = spec;

  const mvhd = fullBox(
    'mvhd', 0, 0,
    u32(0), u32(0), u32(movieTimescale), u32(movieDuration),
    u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(2),
  );

  const tkhd = fullBox(
    'tkhd', 0, 3,
    u32(0), u32(0), u32(1), u32(0), u32(movieDuration),
    zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX,
    u32(width << 16), u32(height << 16),
  );

  const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(mediaTimescale), u32(mediaDuration), u16(0x55c4), u16(0));
  const hdlr = fullBox('hdlr', 0, 0, u32(0), ascii('vide'), zeros(12), ascii('VideoHandler\0'));
  const vmhd = fullBox('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0));
  const dinf = box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1)));

  const stbl = box(
    'stbl',
    fullBox('stsd', 0, 0, u32(1), avc1(width, height, description)),
    stts(durations),
    stss(syncSamples),
    stsc(sizes.length),
    stsz(sizes),
    stco(chunkOffset),
  );

  const minf = box('minf', vmhd, dinf, stbl);
  const mdia = box('mdia', mdhd, hdlr, minf);
  const trak = box('trak', tkhd, mdia);
  return box('moov', mvhd, trak);
}

/**
 * @param {object} options
 * @param {number} options.width
 * @param {number} options.height
 * @param {number} options.fps
 * @param {Uint8Array} options.description avcC payload from the encoder
 * @param {Array<{data: Uint8Array, keyFrame: boolean}>} options.samples
 * @returns {Uint8Array} a complete MP4 file
 */
export function muxMp4({ width, height, fps, description, samples }) {
  if (!samples || !samples.length) throw new Error('muxMp4: no samples');
  if (!description || !description.length) throw new Error('muxMp4: missing avcC description');

  const mediaTimescale = Math.round(fps * 1000);
  const durations = samples.map(() => 1000);
  const sizes = samples.map((sample) => sample.data.length);
  const syncSamples = [];
  samples.forEach((sample, index) => {
    if (sample.keyFrame) syncSamples.push(index + 1);
  });
  if (!syncSamples.length) syncSamples.push(1);

  const mediaDuration = durations.reduce((sum, d) => sum + d, 0);
  const movieTimescale = 1000;
  const movieDuration = Math.round((mediaDuration / mediaTimescale) * movieTimescale);

  const ftyp = box('ftyp', ascii('isom'), u32(512), ascii('isom'), ascii('iso2'), ascii('avc1'), ascii('mp41'));
  const spec = {
    width, height, movieTimescale, mediaTimescale,
    movieDuration, mediaDuration, sizes, durations, syncSamples,
    description: description instanceof Uint8Array ? description : new Uint8Array(description),
  };

  // Pass 1 only exists to learn moov's byte length so mdat's offset is known.
  const provisional = buildMoov(spec, 0);
  const mdatPayloadOffset = ftyp.length + provisional.length + 8;
  const moov = buildMoov(spec, mdatPayloadOffset);
  if (moov.length !== provisional.length) throw new Error('muxMp4: moov size drifted between passes');

  const payload = concat(samples.map((sample) => sample.data));
  const mdat = concat([u32(payload.length + 8), ascii('mdat'), payload]);
  return concat([ftyp, moov, mdat]);
}

/* ------------------------------------------------------------------ *
 * Encoding
 * ------------------------------------------------------------------ */

const CODEC_CANDIDATES = ['avc1.640028', 'avc1.4d0028', 'avc1.42e01e'];

export function hasWebCodecs() {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
}

export async function pickCodec(width, height, fps, bitrate) {
  if (!hasWebCodecs()) return null;
  for (const codec of CODEC_CANDIDATES) {
    try {
      const config = {
        codec, width, height, bitrate, framerate: fps,
        avc: { format: 'avc' },
      };
      // eslint-disable-next-line no-await-in-loop
      const support = await VideoEncoder.isConfigSupported(config);
      if (support && support.supported) return config;
    } catch {
      /* try the next profile */
    }
  }
  return null;
}

export function estimateBitrate(size, fps) {
  return Math.round(Math.min(24_000_000, Math.max(1_500_000, size * size * fps * 0.14)));
}

/**
 * Encode already-rendered frames to MP4 via WebCodecs.
 * `drawFrame(index)` must paint frame `index` onto `canvas` and resolve.
 */
export async function encodeMp4({ canvas, plan, size, drawFrame, onProgress, signal }) {
  const config = await pickCodec(size, size, plan.fps, estimateBitrate(size, plan.fps));
  if (!config) throw new Error('WebCodecs H.264 encoding is not available in this browser');

  const samples = [];
  let description = null;
  let encoderError = null;

  const encoder = new VideoEncoder({
    output(chunk, metadata) {
      if (metadata && metadata.decoderConfig && metadata.decoderConfig.description) {
        description = new Uint8Array(metadata.decoderConfig.description);
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, keyFrame: chunk.type === 'key' });
    },
    error(error) {
      encoderError = error;
    },
  });

  encoder.configure(config);

  const microsPerFrame = 1_000_000 / plan.fps;
  for (let i = 0; i < plan.frames; i += 1) {
    if (signal && signal.aborted) {
      encoder.close();
      throw new DOMException('Export cancelled', 'AbortError');
    }
    if (encoderError) throw encoderError;
    // eslint-disable-next-line no-await-in-loop
    await drawFrame(i);
    const frame = new VideoFrame(canvas, {
      timestamp: Math.round(i * microsPerFrame),
      duration: Math.round(microsPerFrame),
    });
    encoder.encode(frame, { keyFrame: i % Math.max(1, Math.round(plan.fps)) === 0 });
    frame.close();
    if (onProgress) onProgress((i + 1) / plan.frames);
    if (encoder.encodeQueueSize > 8) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  await encoder.flush();
  encoder.close();
  if (encoderError) throw encoderError;

  return new Blob([muxMp4({ width: size, height: size, fps: plan.fps, description, samples })], {
    type: 'video/mp4',
  });
}

/* ------------------------------------------------------------------ *
 * MediaRecorder fallback (WebM)
 * ------------------------------------------------------------------ */

export function pickRecorderMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  return candidates.find((mime) => MediaRecorder.isTypeSupported(mime)) || null;
}

/** Real-time capture of a live canvas. Used only when WebCodecs is missing. */
export async function recordCanvas({ canvas, plan, onProgress, signal }) {
  const mimeType = pickRecorderMime();
  if (!mimeType) throw new Error('This browser cannot record canvas video');

  const stream = canvas.captureStream(plan.fps);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: estimateBitrate(canvas.width, plan.fps) });
  const chunks = [];
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size) chunks.push(event.data);
  };

  const done = new Promise((resolve, reject) => {
    recorder.onstop = resolve;
    recorder.onerror = reject;
  });

  recorder.start(100);
  const started = performance.now();
  const totalMs = plan.duration * 1000;
  await new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      const elapsed = performance.now() - started;
      if (onProgress) onProgress(Math.min(1, elapsed / totalMs));
      if (signal && signal.aborted) {
        clearInterval(timer);
        reject(new DOMException('Export cancelled', 'AbortError'));
      } else if (elapsed >= totalMs) {
        clearInterval(timer);
        resolve();
      }
    }, 100);
  });

  recorder.stop();
  stream.getTracks().forEach((track) => track.stop());
  await done;
  return new Blob(chunks, { type: mimeType });
}
