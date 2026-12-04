import type { FieldPlan } from '../../shared/messages';
import type { Field } from './fields';

export interface Row {
  field: Field;
  plan: FieldPlan;
  ok: boolean;
}

interface Handlers {
  onFill(): void;
  onSubmit(): void;
  onMarkApplied(): void;
}

const CSS = `
:host { all: initial; }
.box { position: fixed; right: 16px; bottom: 16px; width: 340px; max-height: 70vh; display: flex; flex-direction: column;
  font: 13px/1.4 system-ui, sans-serif; color: #1a1d21; background: #fff; border: 1px solid #d5d9df; border-radius: 10px;
  box-shadow: 0 8px 28px rgba(0,0,0,.18); z-index: 2147483647; overflow: hidden; }
.head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; background: #14213d; color: #fff; cursor: pointer; }
.head b { flex: 1; font-size: 13px; }
.status { padding: 8px 12px; border-bottom: 1px solid #eceff3; }
.status.ok { background: #e7f6ec; color: #14532d; }
.status.warn { background: #fff4e0; color: #7a4100; }
.rows { overflow: auto; flex: 1; }
.row { padding: 7px 12px; border-bottom: 1px solid #f1f3f6; cursor: pointer; }
.row:hover { background: #f7f9fc; }
.q { font-weight: 600; display: flex; gap: 6px; }
.q span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.a { color: #4a5360; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tag { flex: none; font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 8px; background: #e8ecf2; color: #39424e; }
.tag.block { background: #fde2e1; color: #8a1c17; }
.tag.ai { background: #e6e9ff; color: #2a2f8f; }
.tag.fail { background: #fde2e1; color: #8a1c17; }
.btns { display: flex; gap: 6px; padding: 10px 12px; }
button { flex: 1; padding: 7px 8px; border-radius: 6px; border: 1px solid #c9ced6; background: #fff; font: inherit; cursor: pointer; }
button.primary { background: #14213d; color: #fff; border-color: #14213d; }
.min .status, .min .rows, .min .btns { display: none; }
.min { width: 150px; }
`;

/** Floating review panel, isolated from the page in a shadow root. */
export class Panel {
  private box: HTMLElement;
  private statusEl: HTMLElement;
  private rowsEl: HTMLElement;

  constructor(h: Handlers) {
    const host = document.createElement('div');
    host.dataset.sobot = '1';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    this.box = document.createElement('div');
    this.box.className = 'box';
    const head = el('div', 'head');
    head.append(el('b', '', 'Sobot'), el('span', '', '–'));
    head.onclick = () => this.box.classList.toggle('min');
    this.statusEl = el('div', 'status', 'Starting…');
    this.rowsEl = el('div', 'rows');
    const btns = el('div', 'btns');
    btns.append(btn('Fill', h.onFill, true), btn('Submit', h.onSubmit), btn('Mark applied', h.onMarkApplied));
    this.box.append(head, this.statusEl, this.rowsEl, btns);
    root.append(style, this.box);
    document.documentElement.append(host);
  }

  setStatus(text: string, tone: '' | 'ok' | 'warn' = '') {
    this.statusEl.textContent = text;
    this.statusEl.className = `status ${tone}`;
  }

  setRows(rows: Row[]) {
    // Problems first, then what the AI wrote, then the rest.
    const weight = (r: Row) => (r.plan.action === 'block' || (!r.ok && r.plan.action !== 'skip') ? 0 : r.plan.source === 'ai' ? 1 : r.plan.action === 'skip' ? 3 : 2);
    this.rowsEl.replaceChildren(
      ...[...rows]
        .sort((a, b) => weight(a) - weight(b))
        .map((r) => {
          const row = el('div', 'row');
          const q = el('div', 'q');
          const p = r.plan;
          const failed = !r.ok && p.action !== 'skip' && p.action !== 'block';
          const tag = p.action === 'block' ? 'needs you' : failed ? 'not filled' : p.action === 'skip' ? 'skipped' : p.source === 'ai' ? `AI ${Math.round(p.confidence * 100)}%` : p.source;
          q.append(el('span', '', `${r.field.label || '(no label)'}${p.required ? ' *' : ''}`), el('i', `tag ${p.action === 'block' ? 'block' : failed ? 'fail' : p.source === 'ai' ? 'ai' : ''}`, tag));
          const a = p.action === 'fill' || p.action === 'textFile' ? p.value : p.action === 'resume' ? 'Resume attached' : p.reason;
          const ans = el('div', 'a', a);
          ans.title = a;
          row.append(q, ans);
          row.onclick = () => {
            r.field.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
            r.field.el.focus?.();
          };
          return row;
        }),
    );
  }
}

function el(tag: string, cls = '', text = '') {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function btn(text: string, on: () => void, primary = false) {
  const b = el('button', primary ? 'primary' : '', text) as HTMLButtonElement;
  b.type = 'button';
  b.onclick = on;
  return b;
}
