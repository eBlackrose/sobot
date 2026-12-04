import type { FieldKind } from '../../shared/classify';

export interface Field {
  id: string;
  kind: FieldKind;
  label: string;
  required: boolean;
  options: string[]; // select / radio / checkbox group / combobox (filled lazily for combobox)
  /** Primary element; for radio/checkbox groups, the first input. */
  el: HTMLElement;
  /** All inputs of a radio/checkbox group, parallel to `options`. */
  group?: HTMLInputElement[];
  /** Button pair acting as a Yes/No choice, parallel to `options`. */
  buttons?: HTMLElement[];
  multi?: boolean;
  current: string;
}

const clean = (s: string | null | undefined) =>
  (s ?? '')
    .replace(/\s+/g, ' ')
    .split('✱')[0] // Lever puts helper text after its required marker
    .replace(/\s*\*\s*$/, '')
    .replace(/\(required\)\s*$/i, '')
    .trim();

const SKIP_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'password', 'search']);

function isHidden(el: HTMLElement) {
  if (el instanceof HTMLInputElement && el.type === 'file') return false; // file inputs are usually visually hidden
  const s = getComputedStyle(el);
  if (s.display === 'none' || s.visibility === 'hidden') return true;
  const r = el.getBoundingClientRect();
  return r.width === 0 && r.height === 0;
}

function byIds(_root: Document, ids: string | null) {
  if (!ids) return '';
  return ids
    .split(/\s+/)
    .map((id) => clean(document.getElementById(id)?.textContent))
    .filter(Boolean)
    .join(' ');
}

/** Text of a label element without the text of controls nested inside it. */
function labelText(l: Element) {
  const c = l.cloneNode(true) as Element;
  c.querySelectorAll('input, select, textarea, button, [role="listbox"], [role="option"], svg').forEach((n) => n.remove());
  return clean(c.textContent);
}

/** Label for a single control. */
export function labelFor(el: HTMLElement): string {
  const viaAria = byIds(document, el.getAttribute('aria-labelledby'));
  if (viaAria) return viaAria;
  if (el.id) {
    const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (l && labelText(l)) return labelText(l);
  }
  const wrap = el.closest('label');
  if (wrap && labelText(wrap)) return labelText(wrap);
  const aria = clean(el.getAttribute('aria-label'));
  if (aria) return aria;
  // Walk up a few levels looking for a label-like sibling that precedes the control.
  let node: HTMLElement | null = el;
  for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
    const parent: HTMLElement | null = node.parentElement;
    if (!parent) break;
    const cand = parent.querySelector<HTMLElement>(':scope > label, :scope > legend, :scope > [class*="label" i], :scope > [class*="question" i]');
    if (cand && !cand.contains(el) && labelText(cand)) return labelText(cand);
  }
  return clean((el as HTMLInputElement).placeholder) || clean(el.getAttribute('name')) || '';
}

/** Question text for a radio/checkbox group: the legend or the nearest heading-like ancestor label. */
function groupLabel(inputs: HTMLInputElement[]): string {
  const first = inputs[0];
  const fs = first.closest('fieldset');
  const legend = fs?.querySelector('legend');
  if (legend && clean(legend.textContent)) return clean(legend.textContent);
  const rg = first.closest('[role="radiogroup"], [role="group"]') as HTMLElement | null;
  if (rg) {
    const t = byIds(document, rg.getAttribute('aria-labelledby')) || clean(rg.getAttribute('aria-label'));
    if (t) return t;
  }
  // Smallest ancestor containing every input of the group, then its first label-like child that holds none of them.
  let anc: HTMLElement | null = first.parentElement;
  while (anc && !inputs.every((i) => anc!.contains(i))) anc = anc.parentElement;
  for (let depth = 0; anc && depth < 3; depth++, anc = anc.parentElement) {
    const cand = [...anc.querySelectorAll<HTMLElement>('label, legend, [class*="label" i], [class*="question" i], p, h3, h4')].find(
      (c) => !inputs.some((i) => c.contains(i) || (i.id && c.getAttribute('for') === i.id)) && clean(c.textContent),
    );
    if (cand) return clean(cand.textContent);
  }
  return clean(first.name);
}

function isRequired(el: HTMLElement, label: string, raw?: Element | null) {
  if ((el as HTMLInputElement).required || el.getAttribute('aria-required') === 'true') return true;
  const scope = raw ?? el.closest('label, fieldset, [class*="field" i], [class*="question" i]');
  const t = scope?.textContent ?? '';
  return /[*✱]/.test(t.slice(0, label.length + 12)) || /\(required\)/i.test(t);
}

function isCombobox(el: HTMLElement) {
  return (
    el instanceof HTMLInputElement &&
    (el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') === 'list' || el.getAttribute('aria-haspopup') === 'listbox')
  );
}

let seq = 0;

export function scanFields(root: ParentNode = document): Field[] {
  const out: Field[] = [];
  const groups = new Map<string, HTMLInputElement[]>();
  const controls = [...root.querySelectorAll<HTMLElement>('input, select, textarea')];

  for (const el of controls) {
    if (el.closest('[data-sobot]')) continue; // our own UI
    if (el instanceof HTMLInputElement) {
      if (SKIP_TYPES.has(el.type)) continue;
      if (el.type === 'radio' || el.type === 'checkbox') {
        if (isHidden(el) && !el.labels?.length) continue;
        const k = `${el.type}:${el.name || el.closest('fieldset, [role="radiogroup"], [role="group"]')?.id || labelFor(el)}`;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k)!.push(el);
        continue;
      }
    }
    if (isHidden(el) || (el as HTMLInputElement).disabled || (el as HTMLInputElement).readOnly) continue;
    // react-select renders a hidden "required" twin input; skip inputs with no accessible name inside a combobox wrapper
    if (el instanceof HTMLInputElement && el.getAttribute('aria-hidden') === 'true') continue;

    let label = labelFor(el);
    // Upload buttons are often just labelled "Attach"; the input's id/name says what it is for.
    if (el instanceof HTMLInputElement && el.type === 'file' && !/resume|cv|cover/i.test(label)) {
      const hint = `${el.id} ${el.name}`.replace(/[_\-[\]]+/g, ' ').trim();
      if (/resume|cv|cover/i.test(hint)) label = `${hint} ${label}`.trim();
    }
    let kind: FieldKind = 'text';
    let options: string[] = [];
    if (el instanceof HTMLSelectElement) {
      kind = 'select';
      options = [...el.options].map((o) => o.text.trim()).filter(Boolean);
    } else if (el instanceof HTMLTextAreaElement) kind = 'textarea';
    else if (el instanceof HTMLInputElement && el.type === 'file') kind = 'file';
    else if (isCombobox(el)) kind = 'combobox';

    el.dataset.sobotId ??= `f${seq++}`;
    out.push({
      id: el.dataset.sobotId,
      kind,
      label,
      required: isRequired(el, label),
      options,
      el,
      current:
        kind === 'file'
          ? ((el as HTMLInputElement).files?.[0]?.name ?? '')
          : kind === 'combobox'
            ? // react-select keeps the input empty and shows the choice in a sibling element
              clean(el.closest('[class*="control" i]')?.querySelector('[class*="single-value" i], [class*="singleValue"], [class*="multi-value" i]')?.textContent) || (el as HTMLInputElement).value
            : ((el as HTMLInputElement).value ?? ''),
    });
  }

  for (const inputs of groups.values()) {
    const first = inputs[0];
    const single = inputs.length === 1 && first.type === 'checkbox';
    const label = single ? labelFor(first) : groupLabel(inputs);
    first.dataset.sobotId ??= `f${seq++}`;
    out.push({
      id: first.dataset.sobotId,
      kind: first.type === 'radio' ? 'radio' : 'checkbox',
      label,
      required: inputs.some((i) => isRequired(i, label, i.closest('fieldset'))),
      options: single ? ['Yes', 'No'] : inputs.map((i) => labelFor(i)),
      el: first,
      group: inputs,
      multi: first.type === 'checkbox' && !single,
      current: inputs
        .filter((i) => i.checked)
        .map((i) => labelFor(i))
        .join('; '),
    });
  }

  // Yes/No rendered as a pair of buttons instead of radios (Ashby does this).
  for (const yes of root.querySelectorAll<HTMLButtonElement>('button')) {
    if (clean(yes.textContent).toLowerCase() !== 'yes' || yes.closest('[data-sobot]')) continue;
    const box = yes.parentElement;
    const buttons = box ? [...box.querySelectorAll<HTMLButtonElement>(':scope > button')] : [];
    if (buttons.length !== 2 || !buttons.some((b) => clean(b.textContent).toLowerCase() === 'no')) continue;
    let label = '';
    let scope: HTMLElement | null = box;
    for (let depth = 0; scope && depth < 3 && !label; depth++, scope = scope.parentElement) {
      const cand = [...scope.parentElement?.querySelectorAll<HTMLElement>('label, legend, [class*="label" i], [class*="title" i]') ?? []].find((c) => !c.contains(yes) && clean(c.textContent));
      if (cand) label = clean(cand.textContent);
    }
    const isOn = (b: HTMLElement) => b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-checked') === 'true' || /(^|[\s_-])(active|selected)/i.test(b.className);
    yes.dataset.sobotId ??= `f${seq++}`;
    out.push({
      id: yes.dataset.sobotId,
      kind: 'radio',
      label,
      required: isRequired(yes, label, scope),
      options: buttons.map((b) => clean(b.textContent)),
      el: yes,
      buttons,
      current: clean(buttons.find(isOn)?.textContent),
    });
  }

  // Document order keeps the review panel aligned with the form.
  return out.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}
