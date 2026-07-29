/**
 * Turns the ES-module render core into a flat script that can be inlined into
 * the standalone embed export. The editor and the embed therefore run the exact
 * same drawing code — there is no second implementation to keep in sync.
 *
 * Requirement on src/core: every `import` sits on a single line and every
 * `export` is a leading declaration keyword.
 */

import utilSource from '../core/util.js?raw';
import constantsSource from '../core/constants.js?raw';
import colorSource from '../core/color.js?raw';
import textSource from '../core/text.js?raw';
import physicsSource from '../core/physics.js?raw';
import rendererSource from '../core/renderer.js?raw';

const IMPORT_LINE = /^[ \t]*import[ \t][^\n]*\n?/gm;
const EXPORT_DECL = /^export[ \t]+(?=(?:default[ \t]+)?(?:async[ \t]+)?(?:function|const|let|var|class))/gm;
const EXPORT_LIST = /^export[ \t]*\{[^}]*\}[ \t]*;?[ \t]*\n?/gm;

export function stripModuleSyntax(source) {
  return String(source)
    .replace(IMPORT_LINE, '')
    .replace(EXPORT_LIST, '')
    .replace(EXPORT_DECL, '');
}

export const ENGINE_MODULES = [
  { name: 'util', source: utilSource },
  { name: 'constants', source: constantsSource },
  { name: 'color', source: colorSource },
  { name: 'text', source: textSource },
  { name: 'physics', source: physicsSource },
  { name: 'renderer', source: rendererSource },
];

/** Concatenated, import-free source of the whole render core. */
export function buildEngineBundle() {
  return ENGINE_MODULES
    .map((module) => `/* --- ${module.name} --- */\n${stripModuleSyntax(module.source).trim()}`)
    .join('\n\n');
}
