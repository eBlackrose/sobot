import type { JobCard } from '../../shared/card';
import type { FieldPlan } from '../../shared/messages';
import type { Field } from './fields';

export interface Row {
  field: Field;
  plan: FieldPlan;
  ok: boolean;
  /** False while the answer is worked out but not yet put into the form. */
  done: boolean;
}

interface Handlers {
  onFill(): void;
  onSubmit(): void;
  onMarkApplied(): void;
}

export type RowState = 'needs' | 'failed' | 'ready' | 'filled' | 'skipped';

/** Where one question stands, for the list and its counts. */
export function rowState(r: Pick<Row, 'ok' | 'done'> & { plan: Pick<FieldPlan, 'action'> }): RowState {
  if (r.plan.action === 'block') return 'needs';
  if (r.plan.action === 'skip') return 'skipped';
  if (!r.done) return 'ready';
  return r.ok ? 'filled' : 'failed';
}

/** One line under the status: how far the form is. */
export function progressLine(states: RowState[]): string {
  const n = (s: RowState) => states.filter((x) => x === s).length;
  const asked = states.length - n('skipped');
  if (!asked) return '';
  const parts = [`${n('filled')} of ${asked} filled`];
  if (n('ready')) parts.push(`${n('ready')} to go`);
  const stuck = n('needs') + n('failed');
  if (stuck) parts.push(`${stuck} need${stuck === 1 ? 's' : ''} you`);
  return parts.join(' · ');
}

export const WIDTH = 372;

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.box { position: fixed; top: 0; right: 0; width: ${WIDTH}px; height: 100vh; display: flex; flex-direction: column;
  font: 13px/1.45 "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif; color: #edebf7; background: #11101a;
  border-left: 1px solid #2b293d; box-shadow: -6px 0 24px rgba(0,0,0,.28); z-index: 2147483647; }
.box.float { top: 12px; right: 12px; height: auto; max-height: min(86vh, 640px); width: 340px; border: 1px solid #2b293d; border-radius: 12px; overflow: hidden; }
.head { display: flex; align-items: center; gap: 8px; padding: 11px 14px; background: #1a1927; border-bottom: 1px solid #2b293d; flex: none; }
.head b { flex: 1; font-size: 15px; font-weight: 700; background: linear-gradient(135deg, #c4b5fd, #8b5cf6); -webkit-background-clip: text; background-clip: text; color: transparent; }
.head button { flex: none; width: 28px; height: 28px; padding: 0; border-radius: 8px; border: 1px solid #403d59; background: transparent; color: #cbc8de; font-size: 15px; line-height: 1; cursor: pointer; }
.head button:hover { background: #232133; }
.scroll { flex: 1; overflow-y: auto; min-height: 0; }
.job { padding: 14px; border-bottom: 1px solid #2b293d; }
.top { display: flex; gap: 11px; align-items: center; }
.logo { flex: none; width: 42px; height: 42px; border-radius: 10px; background: #fff; object-fit: contain; }
.logo.letter { display: grid; place-items: center; background: #2a2250; color: #c4b5fd; font-weight: 700; font-size: 18px; }
.who { flex: 1; min-width: 0; }
.who b { display: block; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.who span { display: block; color: #cbc8de; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ring { flex: none; width: 52px; height: 52px; border-radius: 50%; display: grid; place-items: center; background: conic-gradient(var(--c, #403d59) calc(var(--p, 0) * 1%), #2b293d 0); }
.ring i { width: 42px; height: 42px; border-radius: 50%; background: #11101a; display: grid; place-items: center; font-style: normal; font-weight: 700; font-size: 14px; }
.ring.none i { color: #9a97b4; font-weight: 500; }
.cap { margin: 2px 0 0; text-align: right; color: #9a97b4; font-size: 11px; }
.facts { margin-top: 10px; color: #9a97b4; font-size: 12.5px; }
.pill { display: inline-block; margin-right: 6px; padding: 1px 8px; border-radius: 9px; background: #2a2250; color: #c4b5fd; font-size: 11px; font-weight: 700; }
h6 { margin: 13px 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: .07em; color: #9a97b4; font-weight: 700; }
h6 small { text-transform: none; letter-spacing: 0; font-weight: 400; font-size: 11px; }
.chips { display: flex; flex-wrap: wrap; gap: 5px; }
.chip { padding: 2px 9px; border-radius: 10px; font-size: 12px; border: 1px solid #403d59; color: #9a97b4; }
.chip.have { border-color: transparent; background: #11301f; color: #6ee7a0; }
.why { margin: 10px 0 0; color: #cbc8de; font-size: 12.5px; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
.gaps { margin: 8px 0 0; color: #fbbf5a; font-size: 12.5px; }
.empty { color: #9a97b4; }
.status { padding: 10px 14px; background: #1a1927; border-bottom: 1px solid #2b293d; font-weight: 600; }
.status.ok { background: #11301f; color: #6ee7a0; }
.status.warn { background: #38290c; color: #fbbf5a; }
.status small { display: block; margin-top: 2px; font-weight: 400; color: #9a97b4; }
.bar { height: 3px; background: #2b293d; }
.bar i { display: block; height: 100%; width: 0; background: linear-gradient(90deg, #a78bfa, #7c3aed); transition: width .25s; }
.row { padding: 8px 14px; border-bottom: 1px solid #201f2e; cursor: pointer; }
.row:hover { background: #1a1927; }
.q { font-weight: 600; display: flex; gap: 6px; align-items: baseline; }
.q span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.a { color: #9a97b4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tag { flex: none; font-style: normal; font-size: 10.5px; font-weight: 700; padding: 1px 7px; border-radius: 8px; background: #2a2840; color: #cbc8de; }
.tag.needs, .tag.failed { background: #3b1614; color: #ff8f85; }
.tag.filled { background: #11301f; color: #6ee7a0; }
.tag.ready { background: #2a2250; color: #c4b5fd; }
.btns { flex: none; display: flex; gap: 7px; padding: 12px 14px; border-top: 1px solid #2b293d; background: #1a1927; }
.btns button { flex: 1; padding: 8px 8px; border-radius: 9px; border: 1px solid #403d59; background: transparent; color: #c4b5fd; font: inherit; font-weight: 600; cursor: pointer; }
.btns button:hover { background: #232133; }
.btns button.primary { border: 0; color: #fff; background: linear-gradient(135deg, #a78bfa 0%, #7c3aed 55%, #6d28d9 100%); }
.tab { display: none; position: fixed; top: 96px; right: 0; padding: 10px 9px; border-radius: 10px 0 0 10px; border: 1px solid #403d59; border-right: 0; background: #1a1927; color: #c4b5fd;
  font: 700 12px/1.2 "Segoe UI", system-ui, sans-serif; cursor: pointer; z-index: 2147483647; box-shadow: -3px 2px 12px rgba(0,0,0,.3); text-align: center; }
.tab small { display: block; margin-top: 3px; color: #edebf7; font-size: 12px; }
.min .box { display: none; }
.min .tab { display: block; }
`;

const tone = (score: number) => (score >= 75 ? '#6ee7a0' : score >= 50 ? '#fbbf5a' : '#ff8f85');

/**
 * Sobot's side of an application form: the job with its fit and main
 * technologies, then every question of the form with its answer and where it
 * stands. A full-height bar on the right of the page; inside an embedded form
 * it is a small box, as there is no room for a bar. Isolated from the page in
 * a shadow root.
 */
export class Panel {
  private wrap: HTMLElement;
  private statusEl: HTMLElement;
  private noteEl: HTMLElement;
  private barEl: HTMLElement;
  private rowsEl: HTMLElement;
  private jobEl: HTMLElement;
  private tabScore: HTMLElement;
  private readonly side = window === window.top;
  private pushed = false;
  private margin = '';

  constructor(h: Handlers) {
    const host = document.createElement('div');
    host.dataset.sobot = '1';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    this.wrap = el('div');
    const box = el('div', this.side ? 'box' : 'box float');

    const head = el('div', 'head');
    const hide = btn('›', () => this.show(false));
    hide.title = 'Hide Sobot';
    hide.setAttribute('aria-label', 'Hide Sobot');
    head.append(el('b', '', 'Sobot'), hide);

    this.jobEl = el('div', 'job');
    const status = el('div', 'status');
    this.statusEl = el('span', '', 'Starting…');
    this.noteEl = el('small');
    status.append(this.statusEl, this.noteEl);
    const bar = el('div', 'bar');
    this.barEl = el('i');
    bar.append(this.barEl);
    this.rowsEl = el('div', 'rows');
    const scroll = el('div', 'scroll');
    scroll.append(this.jobEl, status, bar, this.rowsEl);

    const btns = el('div', 'btns');
    btns.append(btn('Fill form', h.onFill, true), btn('Submit', h.onSubmit), btn('Mark applied', h.onMarkApplied));
    box.append(head, scroll, btns);

    const tab = el('button', 'tab', 'Sobot') as HTMLButtonElement;
    tab.type = 'button';
    tab.title = 'Show Sobot';
    this.tabScore = el('small');
    tab.append(this.tabScore);
    tab.onclick = () => this.show(true);

    this.wrap.append(box, tab);
    root.append(style, this.wrap);
    document.documentElement.append(host);
    this.setCard(undefined);
    this.show(true);
    addEventListener('resize', () => this.push(!this.wrap.classList.contains('min')));
  }

  /** Open or fold the bar. Open, a wide page moves over so the bar covers none of the form. */
  private show(open: boolean) {
    this.wrap.classList.toggle('min', !open);
    this.push(open);
  }

  private push(open: boolean) {
    const want = open && this.side && innerWidth >= 1100;
    if (want === this.pushed) return;
    const s = document.documentElement.style;
    if (want) {
      this.margin = s.marginRight;
      s.marginRight = `${WIDTH}px`;
    } else s.marginRight = this.margin;
    this.pushed = want;
  }

  setStatus(text: string, tone: '' | 'ok' | 'warn' = '') {
    this.statusEl.textContent = text;
    (this.statusEl.parentElement as HTMLElement).className = `status ${tone}`;
  }

  /** The job this form is for: logo, fit, facts and the main technologies. */
  setCard(c: JobCard | undefined) {
    if (!c) {
      this.jobEl.replaceChildren(el('div', 'empty', 'Sobot does not know this job yet. Press "Fill form" and it is read and added.'));
      this.tabScore.textContent = '';
      return;
    }
    const top = el('div', 'top');
    const who = el('div', 'who');
    who.append(el('b', '', c.company), el('span', '', c.title));
    who.title = `${c.company}: ${c.title}`;
    const ring = el('div', c.score === undefined ? 'ring none' : 'ring');
    if (c.score !== undefined) {
      ring.style.setProperty('--p', String(c.score));
      ring.style.setProperty('--c', tone(c.score));
    }
    ring.append(el('i', '', c.score === undefined ? '–' : `${c.score}%`));
    ring.title = c.score === undefined ? 'No fit score yet. It is worked out when the form is filled or the job is scored on the Jobs page.' : 'How well the job fits your profile';
    const fit = el('div');
    fit.append(ring, el('div', 'cap', c.score === undefined ? 'no score' : 'match'));
    top.append(logo(c), who, fit);
    const parts: HTMLElement[] = [top];

    if (c.startup || c.facts.length) {
      const facts = el('div', 'facts');
      if (c.startup) facts.append(el('span', 'pill', 'Startup'));
      facts.append(c.facts.join(' · '));
      parts.push(facts);
    }
    if (c.stack.length) {
      const h = el('h6', '', 'Main tech stack ');
      h.append(el('small', '', `${c.stack.filter((x) => x.have).length} of ${c.stack.length} in your profile`));
      const chips = el('div', 'chips');
      for (const t of c.stack) {
        const chip = el('span', t.have ? 'chip have' : 'chip', t.have ? `✓ ${t.name}` : t.name);
        chip.title = t.have ? 'Your profile shows this' : 'Not found in your profile';
        chips.append(chip);
      }
      parts.push(h, chips);
    }
    if (c.reason) {
      const why = el('p', 'why', c.reason);
      why.title = c.reason;
      parts.push(why);
    }
    if (c.gaps.length) parts.push(el('p', 'gaps', `No sign in your profile of: ${c.gaps.join('; ')}`));
    this.jobEl.replaceChildren(...parts);
    this.tabScore.textContent = c.score === undefined ? '' : `${c.score}%`;
  }

  /** The questions found on the page, before any answer is worked out. */
  setFound(fields: Field[]) {
    this.noteEl.textContent = fields.length ? `${fields.length} questions found on this form` : '';
    this.barEl.style.width = '0';
    this.rowsEl.replaceChildren(
      ...fields.map((f) => {
        const row = el('div', 'row');
        const q = el('div', 'q');
        q.append(el('span', '', `${f.label || '(no label)'}${f.required ? ' *' : ''}`), el('i', 'tag', f.current ? 'has an answer' : 'found'));
        row.append(q);
        if (f.current) row.append(el('div', 'a', f.current));
        row.onclick = () => jump(f);
        return row;
      }),
    );
  }

  setRows(rows: Row[]) {
    const states = rows.map(rowState);
    this.noteEl.textContent = progressLine(states);
    const asked = states.filter((s) => s !== 'skipped').length;
    this.barEl.style.width = asked ? `${Math.round((states.filter((s) => s === 'filled').length / asked) * 100)}%` : '0';
    // Problems first, then what is still to go, then what the AI wrote, then the rest.
    const weight = (r: Row) => ({ needs: 0, failed: 0, ready: 1, filled: r.plan.source === 'ai' ? 2 : 3, skipped: 4 })[rowState(r)];
    this.rowsEl.replaceChildren(
      ...[...rows]
        .sort((a, b) => weight(a) - weight(b))
        .map((r) => {
          const row = el('div', 'row');
          const q = el('div', 'q');
          const p = r.plan;
          const st = rowState(r);
          const from = p.source === 'ai' ? `AI ${Math.round(p.confidence * 100)}%` : p.source;
          const tag = st === 'needs' ? 'needs you' : st === 'failed' ? 'not filled' : st === 'skipped' ? 'skipped' : st === 'ready' ? 'ready' : `✓ ${from}`;
          q.append(el('span', '', `${r.field.label || '(no label)'}${p.required ? ' *' : ''}`), el('i', `tag ${st}`, tag));
          const a = p.action === 'fill' || p.action === 'textFile' ? p.value : p.action === 'resume' ? 'Resume attached' : p.reason;
          const ans = el('div', 'a', a);
          ans.title = a;
          row.append(q, ans);
          row.onclick = () => jump(r.field);
          return row;
        }),
    );
  }
}

function jump(f: Field) {
  f.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  f.el.focus?.();
}

/** The company's picture; when none loads (the page may forbid pictures from elsewhere), its first letter. */
function logo(c: JobCard): HTMLElement {
  const letter = () => el('span', 'logo letter', c.company.trim().charAt(0).toUpperCase());
  if (!c.logos.length) return letter();
  const img = document.createElement('img');
  img.className = 'logo';
  img.alt = '';
  img.referrerPolicy = 'no-referrer';
  let i = 0;
  img.onerror = () => {
    i++;
    if (i < c.logos.length) img.src = c.logos[i];
    else img.replaceWith(letter());
  };
  img.src = c.logos[0];
  return img;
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
