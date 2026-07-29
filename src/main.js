import { createVinylEngine } from './core/renderer.js';
import { createDefaultConfig, normalizeConfig, randomizeMeta, applyPreset, applyFraming, PRESETS, serializeConfig, parseConfig } from './core/config.js';
import { EXPORT_SIZES, RPM_PRESETS } from './core/constants.js';
import { createPanel } from './ui/controls.js';
import { buildSections } from './ui/schema.js';
import { planLoop, renderLoop, frameAngle, downloadBlob, slugify } from './export/frames.js';
import { encodeMp4, recordCanvas, hasWebCodecs, pickRecorderMime } from './export/mp4.js';
import { createLoopedGif } from './export/gif.js';
import { buildEmbedHtml, buildEmbedIframeSnippet } from './export/embed.js';

const STORAGE_KEY = 'vinyl-spin-studio:config:v1';
const PREVIEW_SIZE = 1080;

const $ = (id) => document.getElementById(id);

/* ------------------------------------------------------------------ *
 * State
 * ------------------------------------------------------------------ */

function loadConfig() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = parseConfig(stored);
      if (parsed) return parsed;
    }
  } catch {
    /* private mode / storage disabled — fall through to defaults */
  }
  return normalizeConfig(createDefaultConfig());
}

let config = loadConfig();
let activePreset = null;
let exportController = null;

const canvas = $('canvas');
const engine = createVinylEngine(canvas, config, { fps: 60, onFrame: updateReadout });

/* ------------------------------------------------------------------ *
 * Toast + progress
 * ------------------------------------------------------------------ */

let toastTimer = 0;
function toast(message, tone = 'info', ms = 3200) {
  const node = $('toast');
  node.textContent = message;
  node.dataset.tone = tone;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, ms);
}

function setProgress(visible, ratio = 0, label = '') {
  $('progress').hidden = !visible;
  $('progress-fill').style.width = `${Math.round(ratio * 100)}%`;
  $('progress-label').textContent = label;
}

function setBusy(busy) {
  for (const id of ['btn-mp4', 'btn-gif', 'btn-embed-download', 'btn-png']) $(id).disabled = busy;
}

/* ------------------------------------------------------------------ *
 * Panel
 * ------------------------------------------------------------------ */

let saveTimer = 0;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, serializeConfig(config));
    } catch {
      /* ignore quota / disabled storage */
    }
  }, 250);
}

let rebuildTimer = 0;
let panel = null;

function buildPanel() {
  panel = createPanel({
    root: $('panel'),
    sections: buildSections(),
    getConfig: () => config,
    onChange: (path) => {
      activePreset = null;
      // Switching framing is a mode change, not a tweak: it adopts that mode's
      // disc and label geometry rather than clamping the old values into range.
      if (path === 'vinyl.framing') config = applyFraming(config, config.vinyl.framing);
      syncPresetChips();
      scheduleApply();
    },
  });
  panel.sync(config);
}

function scheduleApply() {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => {
    config = normalizeConfig(config);
    engine.setConfig(config);
    panel.sync(config);
    syncExportInputs();
    persist();
  }, 60);
}

/* ------------------------------------------------------------------ *
 * Presets
 * ------------------------------------------------------------------ */

function syncPresetChips() {
  for (const chip of $('presets').querySelectorAll('.preset-chip')) {
    chip.setAttribute('aria-pressed', String(chip.dataset.preset === activePreset));
  }
}

function buildPresets() {
  const host = $('presets');
  host.textContent = '';
  for (const preset of PRESETS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'preset-chip';
    chip.textContent = preset.label;
    chip.dataset.preset = preset.id;
    chip.setAttribute('aria-pressed', 'false');
    chip.addEventListener('click', () => {
      config = applyPreset(config, preset.id);
      activePreset = preset.id;
      panel.sync(config);
      engine.setConfig(config);
      syncPresetChips();
      persist();
    });
    host.append(chip);
  }
}

/* ------------------------------------------------------------------ *
 * Transport
 * ------------------------------------------------------------------ */

function updateReadout(physics, stats) {
  const rpm = (physics.omega * 60) / (Math.PI * 2);
  $('readout').querySelector('[data-readout="rpm"]').textContent = `${rpm.toFixed(1)} RPM`;
  const samples = stats ? stats.samples : 1;
  $('readout').querySelector('[data-readout="blur"]').textContent =
    samples <= 1 ? 'crisp (1 sample)' : `${samples} samples`;
}

function setSpinning(on) {
  engine.physics.setPower(on);
  const btn = $('btn-play');
  btn.textContent = on ? 'Stop' : 'Spin';
  btn.setAttribute('aria-pressed', String(on));
  if (on) engine.start();
}

function buildRpmSelect() {
  const select = $('rpm-select');
  for (const preset of RPM_PRESETS) {
    const option = document.createElement('option');
    option.value = String(preset.rpm);
    option.textContent = preset.label;
    select.append(option);
  }
  select.value = String(config.physics.rpm);
  select.addEventListener('change', () => {
    config.physics.rpm = Number(select.value);
    config = normalizeConfig(config);
    engine.setConfig(config);
    panel.sync(config);
    syncExportInputs();
    persist();
  });
}

/* ------------------------------------------------------------------ *
 * Export controls
 * ------------------------------------------------------------------ */

function fillOptions(select, values, format = String) {
  select.textContent = '';
  for (const value of values) {
    const option = document.createElement('option');
    option.value = String(value);
    option.textContent = format(value);
    select.append(option);
  }
}

function syncExportInputs() {
  $('mp4-size').value = String(config.export.mp4.size);
  $('mp4-fps').value = String(config.export.mp4.fps);
  $('mp4-duration').value = String(config.export.mp4.duration);
  $('gif-size').value = String(config.export.gif.size);
  $('gif-fps').value = String(config.export.gif.fps);
  $('gif-revolutions').value = String(config.export.gif.revolutions);
  $('embed-size').value = String(config.export.embed.size);
  $('embed-autoplay').checked = Boolean(config.export.embed.autoplay);
  $('embed-controls').checked = Boolean(config.export.embed.controls);

  const mp4Plan = planLoop({ rpm: config.physics.rpm, fps: config.export.mp4.fps, duration: config.export.mp4.duration });
  $('mp4-meta').textContent =
    `${mp4Plan.frames} frames · ${mp4Plan.duration.toFixed(2)}s · ${mp4Plan.revolutions} turn${mp4Plan.revolutions > 1 ? 's' : ''} (seamless loop)`;

  const gifPlan = planLoop({ rpm: config.physics.rpm, fps: config.export.gif.fps, revolutions: config.export.gif.revolutions });
  $('gif-meta').textContent = `${gifPlan.frames} frames · ${gifPlan.duration.toFixed(2)}s · loops forever`;
}

function bindExportInputs() {
  fillOptions($('mp4-size'), EXPORT_SIZES, (v) => `${v}px`);
  fillOptions($('gif-size'), [240, 360, 480, 640], (v) => `${v}px`);
  fillOptions($('mp4-fps'), [24, 25, 30, 50, 60], (v) => `${v} fps`);
  fillOptions($('gif-fps'), [10, 12, 20, 25, 50], (v) => `${v} fps`);

  const bind = (id, path, coerce = Number) => {
    $(id).addEventListener('change', () => {
      const node = $(id);
      const value = node.type === 'checkbox' ? node.checked : coerce(node.value);
      const [group, key] = path.split('.');
      config.export[group][key] = value;
      config = normalizeConfig(config);
      syncExportInputs();
      persist();
    });
  };

  bind('mp4-size', 'mp4.size');
  bind('mp4-fps', 'mp4.fps');
  bind('mp4-duration', 'mp4.duration');
  bind('gif-size', 'gif.size');
  bind('gif-fps', 'gif.fps');
  bind('gif-revolutions', 'gif.revolutions');
  bind('embed-size', 'embed.size');
  bind('embed-autoplay', 'embed.autoplay');
  bind('embed-controls', 'embed.controls');
}

function baseName() {
  return slugify(`${config.text.author.text}-${config.text.title.text}`, 'vinyl');
}

/**
 * Exports render off-screen at their own resolution so the preview keeps
 * running untouched and the output never depends on the on-screen zoom.
 */
function createExportEngine(size) {
  const offscreen = document.createElement('canvas');
  offscreen.width = size;
  offscreen.height = size;
  return createVinylEngine(offscreen, config, { fps: 60, size });
}

async function runExport(label, task) {
  if (exportController) {
    toast('An export is already running.', 'error');
    return;
  }
  exportController = new AbortController();
  setBusy(true);
  setProgress(true, 0, `${label} 0%`);
  try {
    await task(exportController.signal, (ratio) => setProgress(true, ratio, `${label} ${Math.round(ratio * 100)}%`));
    toast(`${label} finished.`, 'ok');
  } catch (error) {
    if (error && error.name === 'AbortError') toast('Export cancelled.');
    else {
      console.error(error);
      toast(error && error.message ? error.message : 'Export failed.', 'error', 6000);
    }
  } finally {
    exportController = null;
    setBusy(false);
    setProgress(false);
  }
}

async function exportMp4() {
  const size = config.export.mp4.size;
  const plan = planLoop({ rpm: config.physics.rpm, fps: config.export.mp4.fps, duration: config.export.mp4.duration });

  await runExport('MP4', async (signal, progress) => {
    const exporter = createExportEngine(size);
    try {
      let blob;
      if (hasWebCodecs()) {
        blob = await encodeMp4({
          canvas: exporter.canvas,
          plan,
          size,
          drawFrame: async (index) => { exporter.drawAt(frameAngle(plan, index), plan.omega, plan.fps); },
          onProgress: progress,
          signal,
        });
      } else if (pickRecorderMime()) {
        toast('WebCodecs unavailable — falling back to MediaRecorder.', 'info', 5000);
        const live = exporter;
        live.physics.lock();
        live.start();
        blob = await recordCanvas({ canvas: live.canvas, plan, onProgress: progress, signal });
        live.stop();
      } else {
        throw new Error('This browser supports neither WebCodecs nor MediaRecorder video capture.');
      }
      const extension = blob.type.includes('mp4') ? 'mp4' : 'webm';
      downloadBlob(blob, `${baseName()}-${size}p.${extension}`);
    } finally {
      exporter.destroy();
    }
  });
}

async function exportGif() {
  const size = config.export.gif.size;
  const plan = planLoop({ rpm: config.physics.rpm, fps: config.export.gif.fps, revolutions: config.export.gif.revolutions });

  await runExport('GIF', async (signal, progress) => {
    const exporter = createExportEngine(Math.max(size, 720));
    try {
      const blob = await createLoopedGif({
        sourceCanvas: exporter.canvas,
        plan,
        size,
        drawFrame: async (index) => { exporter.drawAt(frameAngle(plan, index), plan.omega, plan.fps); },
        onProgress: progress,
        signal,
      });
      downloadBlob(blob, `${baseName()}-${size}.gif`);
    } finally {
      exporter.destroy();
    }
  });
}

function embedOptions() {
  return {
    size: config.export.embed.size,
    autoplay: config.export.embed.autoplay,
    controls: config.export.embed.controls,
    title: config.text.title.text,
  };
}

async function copyText(text, what) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} copied to clipboard (${(text.length / 1024).toFixed(0)} KB).`, 'ok');
  } catch {
    toast('Clipboard blocked — use Download instead.', 'error');
  }
}

function exportPng() {
  const size = config.export.mp4.size;
  const exporter = createExportEngine(size);
  try {
    exporter.drawAt(0, 0); // omega 0 → single sample → fully crisp
    exporter.canvas.toBlob((blob) => {
      if (blob) downloadBlob(blob, `${baseName()}-still-${size}.png`);
    }, 'image/png');
    toast('Still frame exported.', 'ok');
  } finally {
    exporter.destroy();
  }
}

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */

buildPresets();
buildPanel();
buildRpmSelect();
bindExportInputs();
syncExportInputs();
updateReadout(engine.physics, engine.stats);

$('btn-play').addEventListener('click', () => setSpinning(!engine.physics.powered));

$('btn-cue').addEventListener('click', () => {
  setSpinning(false);
  engine.physics.reset();
  engine.stop();
  engine.render();
  updateReadout(engine.physics, engine.stats);
});

$('btn-randomize').addEventListener('click', () => {
  config = randomizeMeta(config);
  panel.sync(config);
  engine.setConfig(config);
  persist();
  toast('Studio and technical info re-rolled.');
});

$('btn-export-json').addEventListener('click', () => {
  downloadBlob(new Blob([serializeConfig(config)], { type: 'application/json' }), `${baseName()}.json`);
});

$('btn-import').addEventListener('click', () => $('file-import').click());

$('file-import').addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const parsed = parseConfig(await file.text());
  event.target.value = '';
  if (!parsed) {
    toast('That file is not a valid Vinyl Spin Studio config.', 'error');
    return;
  }
  config = parsed;
  activePreset = null;
  panel.sync(config);
  engine.setConfig(config);
  syncPresetChips();
  syncExportInputs();
  persist();
  toast('Config loaded.', 'ok');
});

$('btn-mp4').addEventListener('click', exportMp4);
$('btn-gif').addEventListener('click', exportGif);
$('btn-png').addEventListener('click', exportPng);

$('btn-embed-copy').addEventListener('click', () => copyText(buildEmbedHtml(config, embedOptions()), 'Embed HTML'));
$('btn-embed-iframe').addEventListener('click', () => copyText(buildEmbedIframeSnippet(config, embedOptions()), 'iframe snippet'));
$('btn-embed-download').addEventListener('click', () => {
  const html = buildEmbedHtml(config, embedOptions());
  downloadBlob(new Blob([html], { type: 'text/html' }), `${baseName()}-embed.html`);
  toast('Embed HTML downloaded.', 'ok');
});

$('btn-cancel').addEventListener('click', () => {
  if (exportController) exportController.abort();
});

document.addEventListener('keydown', (event) => {
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (event.code === 'Space') {
    event.preventDefault();
    setSpinning(!engine.physics.powered);
  }
});

// Preview always renders at full export resolution and is scaled down by CSS,
// so what you see is exactly what the exporters produce.
engine.setSize(PREVIEW_SIZE);
