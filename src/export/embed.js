import { buildEngineBundle } from './bundle.js';
import { clamp } from '../core/util.js';

/**
 * Build a single self-contained HTML document that plays the record.
 * No network requests, no CDN, no build step — paste it anywhere.
 */
export function buildEmbedHtml(config, options = {}) {
  const settings = {
    size: clamp(Math.round(options.size ?? config.export?.embed?.size ?? 600), 120, 2048),
    autoplay: options.autoplay ?? config.export?.embed?.autoplay ?? true,
    controls: options.controls ?? config.export?.embed?.controls ?? true,
    title: options.title || config.text?.title?.text || 'Vinyl',
  };

  const payload = safeJsonForScript({ ...config, size: settings.size });
  const engine = buildEngineBundle();
  const safeTitle = escapeHtml(settings.title);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safeTitle} — spinning vinyl</title>
<style>
  :root { color-scheme: dark; }
  html, body { margin: 0; padding: 0; background: transparent; }
  .vinyl-embed {
    position: relative;
    width: 100%;
    max-width: ${settings.size}px;
    margin: 0 auto;
    aspect-ratio: 1 / 1;
  }
  .vinyl-embed canvas {
    display: block;
    width: 100%;
    height: 100%;
    border-radius: 8px;
  }
  .vinyl-embed[data-controls="true"] canvas { cursor: pointer; }
  .vinyl-embed__hint {
    position: absolute;
    left: 50%;
    bottom: 10px;
    transform: translateX(-50%);
    font: 500 11px/1 ui-sans-serif, system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif;
    letter-spacing: .14em;
    text-transform: uppercase;
    color: rgba(255,255,255,.62);
    background: rgba(0,0,0,.38);
    padding: 6px 10px;
    border-radius: 999px;
    pointer-events: none;
    opacity: 0;
    transition: opacity .25s ease;
  }
  .vinyl-embed[data-controls="true"]:hover .vinyl-embed__hint { opacity: 1; }
  @media (prefers-reduced-motion: reduce) {
    .vinyl-embed__hint { transition: none; }
  }
</style>
</head>
<body>
<div class="vinyl-embed" data-controls="${settings.controls}">
  <canvas id="vinyl-canvas" width="${settings.size}" height="${settings.size}" role="img" aria-label="${safeTitle} spinning vinyl record"></canvas>
  <div class="vinyl-embed__hint">Click to start / stop</div>
</div>
<script>
(function () {
  "use strict";
  var CONFIG = ${payload};
  var AUTOPLAY = ${settings.autoplay ? 'true' : 'false'};
  var CONTROLS = ${settings.controls ? 'true' : 'false'};

${indent(engine, '  ')}

  var canvas = document.getElementById('vinyl-canvas');
  var engine = createVinylEngine(canvas, CONFIG, { fps: 60 });
  var wantsMotion = !window.matchMedia || !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var running = false;

  function setRunning(next) {
    running = next;
    engine.physics.setPower(next);
    if (next) engine.start();
  }

  if (CONTROLS) {
    canvas.addEventListener('click', function () { setRunning(!running); });
    canvas.addEventListener('keydown', function (event) {
      if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); setRunning(!running); }
    });
    canvas.tabIndex = 0;
  }

  if (AUTOPLAY && wantsMotion) setRunning(true);
  else engine.render();

  // Stop burning frames when the record scrolls out of view.
  if (typeof IntersectionObserver !== 'undefined') {
    new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i += 1) {
        if (entries[i].isIntersecting) { if (running) engine.start(); }
        else engine.stop();
      }
    }, { threshold: 0.05 }).observe(canvas);
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) engine.stop();
    else if (running) engine.start();
  });
}());
</script>
</body>
</html>
`;
}

/**
 * Escape a document for use as an `srcdoc` attribute value.
 *
 * The attribute is parsed with character references decoded, so `&` has to be
 * escaped *first* — otherwise an `&lt;` already inside the document would decode
 * back into a raw `<` in the iframe and change its markup.
 */
export function escapeSrcdoc(html) {
  return String(html).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

/** Same player, wrapped in an iframe srcdoc — safe to paste into a CMS. */
export function buildEmbedIframeSnippet(config, options = {}) {
  const html = buildEmbedHtml(config, options);
  const size = clamp(Math.round(options.size ?? config.export?.embed?.size ?? 600), 120, 2048);
  const title = escapeHtml(options.title || config.text?.title?.text || 'Vinyl');
  return `<iframe title="${title}" width="${size}" height="${size}" style="border:0;max-width:100%;aspect-ratio:1/1" loading="lazy" srcdoc="${escapeSrcdoc(html)}"></iframe>`;
}

/**
 * JSON that is safe to paste inside an inline `<script>` element.
 *
 * The HTML parser ends a script at the literal `</script>`, wherever it
 * appears — including inside a JS string. Escaping `<`, `>` and `&` as \u
 * sequences keeps the value byte-identical after JSON.parse while making it
 * impossible for user text (a title, a track name) to close the element or
 * inject markup. U+2028/U+2029 are escaped because older parsers treat them as
 * line terminators inside string literals.
 */
export function safeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function indent(source, prefix) {
  return String(source)
    .split('\n')
    .map((line) => (line.length ? prefix + line : line))
    .join('\n');
}
