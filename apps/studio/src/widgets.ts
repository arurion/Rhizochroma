import { h } from './dom';
import { icon, type IconName } from './icons';

export function iconButton(name: IconName, label: string, onClick: () => void, extraClass = ''): HTMLButtonElement {
  const b = h('button', { class: `icon-btn ${extraClass}`.trim(), type: 'button', 'aria-label': label, title: label }, icon(name));
  b.addEventListener('click', onClick);
  return b;
}

export function textButton(label: string, onClick: () => void, opts: { primary?: boolean; icon?: IconName; danger?: boolean } = {}): HTMLButtonElement {
  const cls = ['btn', opts.primary ? 'btn-primary' : '', opts.danger ? 'btn-danger' : ''].filter(Boolean).join(' ');
  const b = h('button', { class: cls, type: 'button' }, opts.icon ? icon(opts.icon) : null, h('span', null, label));
  b.addEventListener('click', onClick);
  return b;
}

export interface SliderHandle {
  el: HTMLElement;
  set(v: number): void;
}

/** 入力済み側 (左) をサックスブルーで塗り分けるスライダー。常時ハローは付けない (SPEC §5.1-4)。 */
export function slider(opts: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format: (v: number) => string;
  onInput: (v: number) => void;
}): SliderHandle {
  const out = h('output', { class: 'slider-value' });
  const input = h('input', { type: 'range', min: opts.min, max: opts.max, step: opts.step, 'aria-label': opts.label });
  const paint = (v: number): void => {
    const pct = opts.max > opts.min ? ((v - opts.min) / (opts.max - opts.min)) * 100 : 0;
    input.style.setProperty('--fill', `${Math.min(Math.max(pct, 0), 100)}%`);
    out.textContent = opts.format(v);
  };
  const set = (v: number): void => {
    input.value = String(v);
    paint(v);
  };
  input.addEventListener('input', () => {
    const v = Number(input.value);
    paint(v);
    opts.onInput(v);
  });
  set(opts.value);
  const el = h('div', { class: 'slider' }, h('div', { class: 'slider-head' }, h('span', { class: 'slider-label' }, opts.label), out), input);
  return { el, set };
}

export interface SwitchHandle {
  el: HTMLButtonElement;
  set(on: boolean): void;
}

/** 行全体がタップ領域のスイッチ (44px 以上)。 */
export function switchRow(label: string, onToggle: (on: boolean) => void): SwitchHandle {
  const el = h(
    'button',
    { class: 'row switch-row', type: 'button', role: 'switch', 'aria-checked': 'false' },
    h('span', { class: 'row-main' }, label),
    h('span', { class: 'switch-track', 'aria-hidden': 'true' }, h('span', { class: 'switch-thumb' })),
  );
  const set = (on: boolean): void => {
    el.setAttribute('aria-checked', on ? 'true' : 'false');
  };
  el.addEventListener('click', () => {
    const next = el.getAttribute('aria-checked') !== 'true';
    set(next);
    onToggle(next);
  });
  return { el, set };
}
