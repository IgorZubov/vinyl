import { describe, it, expect } from 'vitest';
import { stripModuleSyntax, buildEngineBundle, ENGINE_MODULES } from '../src/export/bundle.js';
import { buildEmbedHtml, buildEmbedIframeSnippet, escapeHtml, escapeSrcdoc, indent, safeJsonForScript } from '../src/export/embed.js';
import { createDefaultConfig, normalizeConfig } from '../src/core/config.js';

const config = normalizeConfig(createDefaultConfig());

describe('stripModuleSyntax', () => {
  it('removes single-line imports', () => {
    const out = stripModuleSyntax("import { a } from './a.js';\nconst x = 1;\n");
    expect(out).not.toContain('import');
    expect(out).toContain('const x = 1;');
  });

  it('removes leading export keywords but keeps the declaration', () => {
    expect(stripModuleSyntax('export function foo() {}')).toBe('function foo() {}');
    expect(stripModuleSyntax('export const bar = 1;')).toBe('const bar = 1;');
    expect(stripModuleSyntax('export class Baz {}')).toBe('class Baz {}');
    expect(stripModuleSyntax('export async function qux() {}')).toBe('async function qux() {}');
  });

  it('removes export lists', () => {
    expect(stripModuleSyntax('const a = 1;\nexport { a };\n').trim()).toBe('const a = 1;');
  });

  it('leaves the word export inside identifiers and strings alone', () => {
    const source = 'const exported = "export function";\nfoo.export = 1;';
    expect(stripModuleSyntax(source)).toBe(source);
  });

  it('does not touch indented code that merely mentions import', () => {
    const source = '  const url = "import";';
    expect(stripModuleSyntax(source)).toBe(source);
  });
});

describe('buildEngineBundle', () => {
  const bundle = buildEngineBundle();

  it('includes every core module', () => {
    expect(ENGINE_MODULES.map((m) => m.name)).toEqual(['util', 'constants', 'color', 'text', 'physics', 'renderer']);
    for (const module of ENGINE_MODULES) expect(bundle).toContain(`/* --- ${module.name} --- */`);
  });

  it('contains no module syntax at all', () => {
    for (const line of bundle.split('\n')) {
      expect(line, `stray module syntax: ${line}`).not.toMatch(/^\s*import\s/);
      expect(line, `stray module syntax: ${line}`).not.toMatch(/^\s*export\s/);
    }
  });

  it('still defines the public entry points the player calls', () => {
    for (const name of ['function createVinylEngine', 'function computeLayout', 'class VinylPhysics', 'function composeFrame']) {
      expect(bundle).toContain(name);
    }
  });

  it('parses as a script', () => {
    expect(() => new Function(`${bundle}\nreturn typeof createVinylEngine;`)).not.toThrow();
    // eslint-disable-next-line no-new-func
    expect(new Function(`${bundle}\nreturn typeof createVinylEngine;`)()).toBe('function');
  });

  it('evaluates without touching the DOM at load time', () => {
    // eslint-disable-next-line no-new-func
    const exports = new Function(`${bundle}\nreturn { computeLayout, VinylPhysics, arcTextLayout };`)();
    const layout = exports.computeLayout(600, config);
    expect(layout.labelRadius).toBeGreaterThan(0);
    expect(new exports.VinylPhysics({ rpm: 45 }).targetOmega).toBeGreaterThan(0);
  });

  it('produces identical geometry to the module build', async () => {
    const moduleRenderer = await import('../src/core/renderer.js');
    // eslint-disable-next-line no-new-func
    const inlined = new Function(`${bundle}\nreturn computeLayout;`)();
    expect(inlined(1080, config)).toEqual(moduleRenderer.computeLayout(1080, config));
  });
});

describe('escapeHtml', () => {
  it('escapes the dangerous characters', () => {
    expect(escapeHtml('<script>"x"&\'y\'</script>'))
      .toBe('&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;');
  });
});

describe('indent', () => {
  it('indents non-empty lines only', () => {
    expect(indent('a\n\nb', '  ')).toBe('  a\n\n  b');
  });
});

describe('safeJsonForScript', () => {
  it('cannot close the surrounding script element', () => {
    const json = safeJsonForScript({ title: '</script><img onerror=alert(1)>' });
    expect(json).not.toContain('</script>');
    expect(json).not.toContain('<');
    expect(json).not.toContain('>');
  });

  it('escapes ampersands and the unicode line separators', () => {
    expect(safeJsonForScript({ a: '&' })).toContain('\\u0026');
    expect(safeJsonForScript({ a: '\u2028' })).toContain('\\u2028');
  });

  it('parses back to the identical value', () => {
    const value = { title: '</script> & <b>"x"</b>', nested: { list: [1, 2], sep: '\u2028' } };
    expect(JSON.parse(safeJsonForScript(value))).toEqual(value);
  });
});

describe('escapeSrcdoc', () => {
  it('escapes ampersands before quotes so entities survive one decode pass', () => {
    expect(escapeSrcdoc('&lt;b&gt; "x"')).toBe('&amp;lt;b&amp;gt; &quot;x&quot;');
  });

  it('round-trips: decoding the attribute yields the original document', () => {
    const html = '<p title="a">&lt;not a tag&gt; &amp; more</p>';
    const decoded = escapeSrcdoc(html)
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&');
    expect(decoded).toBe(html);
  });
});

describe('buildEmbedHtml', () => {
  const html = buildEmbedHtml(config, { size: 480, autoplay: true, controls: true });

  it('is a complete standalone document', () => {
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('</html>');
    expect(html).toContain('<canvas id="vinyl-canvas"');
  });

  it('makes no external requests — no CDN, no webfonts, no images', () => {
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toContain('<link rel="stylesheet"');
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toMatch(/@import/);
    expect(html).not.toMatch(/fetch\(|XMLHttpRequest/);
  });

  it('inlines the engine rather than importing it', () => {
    expect(html).toContain('createVinylEngine');
    expect(html).toContain('function composeFrame');
    expect(html).not.toMatch(/^\s*import\s/m);
  });

  it('embeds the config as parseable JSON at the requested size', () => {
    const match = /var CONFIG = (\{[\s\S]*?\});\n/.exec(html);
    expect(match).toBeTruthy();
    const parsed = JSON.parse(match[1]);
    expect(parsed.size).toBe(480);
    expect(parsed.text.title.text).toBe(config.text.title.text);
    expect(parsed.physics.rpm).toBeCloseTo(config.physics.rpm, 6);
  });

  it('honours autoplay and controls flags', () => {
    expect(buildEmbedHtml(config, { autoplay: false, controls: false })).toContain('var AUTOPLAY = false;');
    expect(buildEmbedHtml(config, { autoplay: false, controls: false })).toContain('var CONTROLS = false;');
    expect(html).toContain('var AUTOPLAY = true;');
  });

  it('keeps a 1:1 aspect ratio', () => {
    expect(html).toContain('aspect-ratio: 1 / 1');
  });

  it('escapes the title into the document chrome', () => {
    const hostile = buildEmbedHtml(normalizeConfig({ text: { title: { text: '</title><script>x' } } }));
    expect(hostile).not.toContain('</title><script>x');
    expect(hostile).toContain('&lt;/title&gt;&lt;script&gt;x');
  });

  it('clamps an absurd size', () => {
    expect(buildEmbedHtml(config, { size: 99999 })).toContain('max-width: 2048px');
    expect(buildEmbedHtml(config, { size: 1 })).toContain('max-width: 120px');
  });

  it('respects reduced-motion before autoplaying', () => {
    expect(html).toContain('prefers-reduced-motion');
  });
});

describe('buildEmbedIframeSnippet', () => {
  const snippet = buildEmbedIframeSnippet(config, { size: 400 });

  it('produces a single iframe with a srcdoc', () => {
    expect(snippet.startsWith('<iframe')).toBe(true);
    expect(snippet).toContain('srcdoc="');
    expect(snippet).toContain('width="400"');
  });

  it('escapes every double quote inside srcdoc so the attribute cannot break out', () => {
    const body = /srcdoc="([\s\S]*)"><\/iframe>$/.exec(snippet);
    expect(body).toBeTruthy();
    expect(body[1]).not.toContain('"');
  });

  it('is lazy and borderless', () => {
    expect(snippet).toContain('loading="lazy"');
    expect(snippet).toContain('border:0');
  });
});
