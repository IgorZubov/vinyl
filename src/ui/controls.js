import { getPath, setPath } from '../core/util.js';

/**
 * Schema-driven control panel. The DOM is built once and then only synced, so
 * typing in a field never rips the element out from under the caret.
 */

function el(tag, className, attrs = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue;
    if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  return node;
}

function labelRow(field) {
  const wrap = el('div', 'field__label');
  wrap.append(el('span', null, { text: field.label }));
  const value = el('span', 'field__value');
  wrap.append(value);
  return { wrap, value };
}

function fillSelect(select, options) {
  for (const option of options) {
    const [value, text] = Array.isArray(option) ? option : [option, String(option)];
    select.append(el('option', null, { value: String(value), text }));
  }
}

function buildPaintControl(path, commit) {
  const wrap = el('div', 'paint');

  const modeRow = el('div', 'paint__row');
  const mode = el('select');
  fillSelect(mode, [['solid', 'Solid'], ['gradient', 'Gradient']]);
  modeRow.append(mode);

  const solid = el('input', null, { type: 'color' });
  modeRow.append(solid);
  wrap.append(modeRow);

  const gradientRow = el('div', 'paint__row');
  const from = el('input', null, { type: 'color' });
  const to = el('input', null, { type: 'color' });
  const angle = el('input', 'paint__angle', { type: 'range', min: '-180', max: '180', step: '1' });
  gradientRow.append(from, to, angle);
  wrap.append(gradientRow);

  mode.addEventListener('change', () => commit(`${path}.mode`, mode.value));
  solid.addEventListener('input', () => commit(`${path}.color`, solid.value));
  from.addEventListener('input', () => commit(`${path}.from`, from.value));
  to.addEventListener('input', () => commit(`${path}.to`, to.value));
  angle.addEventListener('input', () => commit(`${path}.angle`, Number(angle.value)));

  return {
    node: wrap,
    sync(current) {
      const paint = getPath(current, path) || {};
      const isGradient = paint.mode === 'gradient';
      if (document.activeElement !== mode) mode.value = isGradient ? 'gradient' : 'solid';
      solid.classList.toggle('hidden', isGradient);
      gradientRow.classList.toggle('hidden', !isGradient);
      if (document.activeElement !== solid) solid.value = paint.color || '#ffffff';
      if (document.activeElement !== from) from.value = paint.from || '#ffffff';
      if (document.activeElement !== to) to.value = paint.to || '#000000';
      if (document.activeElement !== angle) angle.value = String(paint.angle ?? 0);
    },
  };
}

/** Two-or-three-way mode switch, rendered as a segmented button group. */
function buildSegmented(field, commit) {
  const wrap = el('div', 'field');
  const head = el('div', 'field__label');
  head.append(el('span', null, { text: field.label }));
  wrap.append(head);

  const group = el('div', 'segmented', { role: 'radiogroup', 'aria-label': field.label });
  const buttons = field.options.map(([value, label, hint]) => {
    const button = el('button', 'segmented__option', { type: 'button', role: 'radio', title: hint || '' });
    button.textContent = label;
    button.dataset.value = String(value);
    button.addEventListener('click', () => commit(field.path, value));
    group.append(button);
    return button;
  });

  const hint = el('p', 'field__hint');
  wrap.append(group, hint);

  return {
    node: wrap,
    sync(current) {
      const value = String(getPath(current, field.path));
      for (const button of buttons) {
        const active = button.dataset.value === value;
        button.setAttribute('aria-checked', String(active));
      }
      const match = field.options.find(([v]) => String(v) === value);
      hint.textContent = (match && match[2]) || '';
    },
  };
}

function buildField(field, commit) {
  const path = field.path;

  if (field.type === 'segmented') return buildSegmented(field, commit);

  if (field.type === 'checkbox') {
    const wrap = el('label', 'field field--check');
    const input = el('input', null, { type: 'checkbox' });
    const text = el('span', 'field__label', { text: field.label });
    wrap.append(input, text);
    input.addEventListener('change', () => commit(path, input.checked));
    return { node: wrap, sync: (c) => { input.checked = Boolean(getPath(c, path)); } };
  }

  const wrap = el('div', 'field');
  const { wrap: head, value: readout } = labelRow(field);
  wrap.append(head);

  if (field.type === 'paint') {
    const paint = buildPaintControl(path, commit);
    wrap.append(paint.node);
    return { node: wrap, sync: paint.sync };
  }

  let input;
  if (field.type === 'textarea') {
    input = el('textarea', null, { rows: String(field.rows || 3), placeholder: field.placeholder });
    input.addEventListener('input', () => commit(path, input.value));
  } else if (field.type === 'select') {
    input = el('select');
    fillSelect(input, field.options);
    input.addEventListener('change', () => commit(path, field.numeric ? Number(input.value) : input.value));
  } else if (field.type === 'range' || field.type === 'number') {
    input = el('input', null, {
      type: field.type,
      min: String(field.min),
      max: String(field.max),
      step: String(field.step ?? 'any'),
    });
    input.addEventListener('input', () => commit(path, Number(input.value)));
  } else if (field.type === 'color') {
    input = el('input', null, { type: 'color' });
    input.addEventListener('input', () => commit(path, input.value));
  } else {
    input = el('input', null, { type: 'text', placeholder: field.placeholder });
    input.addEventListener('input', () => commit(path, input.value));
  }

  wrap.append(input);

  return {
    node: wrap,
    sync(current) {
      const raw = getPath(current, path);
      const next = raw === undefined || raw === null ? '' : String(raw);
      if (document.activeElement !== input && input.value !== next) input.value = next;
      if (field.type === 'range' || field.type === 'number') {
        const numeric = Number(raw);
        readout.textContent = field.format ? field.format(numeric) : numeric.toFixed(2);
      } else {
        readout.textContent = '';
      }
    },
  };
}

/**
 * @param {object} options
 * @param {HTMLElement} options.root
 * @param {Array} options.sections schema from ui/schema.js
 * @param {() => object} options.getConfig resolved lazily so a config that gets
 *   replaced wholesale (preset, import) never leaves stale writes behind
 * @param {(path: string, value: unknown) => void} options.onChange
 */
export function createPanel({ root, sections, getConfig, onChange }) {
  const entries = [];
  root.textContent = '';

  const commit = (path, value) => {
    setPath(getConfig(), path, value);
    onChange(path, value);
  };

  for (const section of sections) {
    const wrapper = el('div', 'panel__section');
    wrapper.dataset.open = section.open === false || section.open === undefined ? String(Boolean(section.open)) : 'true';

    const toggle = el('button', 'panel__toggle', { type: 'button', text: section.title });
    const body = el('div', 'panel__body');
    toggle.setAttribute('aria-expanded', wrapper.dataset.open);
    toggle.addEventListener('click', () => {
      const open = wrapper.dataset.open !== 'true';
      wrapper.dataset.open = String(open);
      toggle.setAttribute('aria-expanded', String(open));
    });

    for (const field of section.fields) {
      const built = buildField(field, commit);
      built.when = field.when;
      body.append(built.node);
      entries.push(built);
    }

    wrapper.append(toggle, body);
    root.append(wrapper);
  }

  function sync(current) {
    for (const entry of entries) {
      if (entry.when) entry.node.classList.toggle('hidden', !entry.when(current));
      entry.sync(current);
    }
  }

  return { sync };
}
