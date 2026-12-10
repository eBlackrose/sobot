import { parseAtsUrl } from '../../shared/ats';
import { send, type FieldIn, type FieldPlan, type PageContext, type ResumeFile } from '../../shared/messages';
import type { FilledAnswer } from '../../shared/types';
import { scanFields, type Field } from './fields';
import { Panel, type Row } from './panel';
import { fileFromBase64, readComboboxOptions, setChecked, setCombobox, setFile, setLeverLocation, setSelect, setValue } from './setters';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FLAG = 'sobot-submitted';
const CONFIRM_RE =
  /thank(s| you) for (applying|your (application|interest))|application (has been |was |is )?(successfully )?(submitted|received|sent)|we('ve| have) received your application|successfully applied|your application is in/i;

declare global {
  interface Window {
    __sobotLoaded?: boolean;
  }
}

let ctx: PageContext;
let panel: Panel;
let rows: Row[] = [];
let filled = new Map<string, string>(); // field id -> value we put in
let reported = false;

function looksLikeApplication(fields: Field[]) {
  if (fields.length < 3) return false;
  const labels = fields.map((f) => f.label.toLowerCase()).join(' | ');
  return fields.some((f) => f.kind === 'file') || (/e-?mail/.test(labels) && /name/.test(labels));
}

async function waitForForm(ms: number): Promise<Field[]> {
  const end = Date.now() + ms;
  for (;;) {
    const f = scanFields();
    if (looksLikeApplication(f)) {
      await sleep(600); // let a client-rendered form finish mounting
      return scanFields();
    }
    if (Date.now() > end) return [];
    await sleep(1000);
  }
}

function visibleFrame(re: RegExp) {
  return [...document.querySelectorAll('iframe')].some((f) => {
    if (!re.test(f.src)) return false;
    const r = f.getBoundingClientRect();
    const s = getComputedStyle(f);
    return r.width > 120 && r.height > 120 && s.visibility !== 'hidden' && s.display !== 'none' && r.top < innerHeight * 3 && r.top > -5000;
  });
}
/** A captcha that is actively asking for a human. Invisible/score-based ones never show this. */
const captchaChallenge = () => visibleFrame(/recaptcha\/(api2|enterprise)\/bframe|hcaptcha\.com\/.*(challenge|frame=challenge)|arkoselabs|funcaptcha/);

function confirmed() {
  if (/\/(thanks|thank-you|confirmation|success|submitted)\b/i.test(location.pathname)) return true;
  return CONFIRM_RE.test(document.body?.innerText.slice(0, 20000) ?? '');
}

function validationErrors(): string[] {
  const out = new Set<string>();
  for (const el of document.querySelectorAll<HTMLElement>('[aria-invalid="true"]')) {
    if (el.closest('[data-sobot]')) continue;
    const f = scanFields().find((x) => x.el === el || x.group?.includes(el as HTMLInputElement));
    out.add(f?.label || el.getAttribute('name') || 'a field');
  }
  return [...out];
}

async function fillOne(f: Field, p: FieldPlan, resume: () => Promise<ResumeFile | null>): Promise<boolean> {
  if (p.action === 'resume') {
    const r = await resume();
    return !!r && setFile(f.el as HTMLInputElement, fileFromBase64(r.data, r.name, r.type));
  }
  if (p.action === 'textFile') return setFile(f.el as HTMLInputElement, new File([p.value], p.fileName, { type: 'text/plain' }));
  if (p.action !== 'fill') return false;
  const v = p.value;
  switch (f.kind) {
    case 'text':
      if (f.el.classList.contains('location-input')) return setLeverLocation(f.el as HTMLInputElement, v);
      return setValue(f.el as HTMLInputElement, v);
    case 'textarea':
      return setValue(f.el as HTMLInputElement, v);
    case 'select':
      return setSelect(f.el as HTMLSelectElement, v);
    case 'combobox':
      return setCombobox(f.el as HTMLInputElement, v, f.options.length === 0);
    case 'radio': {
      const i = f.options.indexOf(v);
      if (i < 0) return false;
      if (f.buttons) {
        f.buttons[i].click();
        return true;
      }
      return setChecked(f.group![i]);
    }
    case 'checkbox': {
      if (!f.multi) return setChecked(f.group![0], /^yes$/i.test(v));
      const want = v.split('; ');
      let ok = true;
      f.group!.forEach((inp, i) => {
        if (want.includes(f.options[i])) ok = setChecked(inp) && ok;
      });
      return ok;
    }
    default:
      return false;
  }
}

function currentValue(f: Field): string {
  const fresh = scanFields().find((x) => x.id === f.id);
  return fresh?.current ?? '';
}

/** The job's card can change while the form is filled: the posting is read and scored then. */
const refreshCard = () =>
  send<PageContext>({ type: 'page.context', url: location.href })
    .then((c) => panel.setCard(c.card))
    .catch(() => {});

/**
 * Scan, plan and fill. Every question on the page is read and answered first and shown in the sidebar;
 * only then is the form filled, one question at a time. Runs again for questions revealed by earlier answers.
 */
async function runOnce() {
  panel.setStatus('Reading the form…');
  let resumeCache: ResumeFile | null | undefined;
  const resume = async () => (resumeCache === undefined ? (resumeCache = await send<ResumeFile | null>({ type: 'page.resume' })) : resumeCache);
  const seen = new Set<string>();
  rows = [];

  for (let pass = 0; pass < 3; pass++) {
    const fields = scanFields().filter((f) => !seen.has(f.id));
    if (!fields.length) break;
    for (const f of fields) {
      seen.add(f.id);
      if (f.kind === 'combobox' && !f.current && !f.options.length) f.options = await readComboboxOptions(f.el).catch(() => []);
    }
    panel.setStatus(pass ? 'Answering follow-up questions…' : 'Working out answers…');
    const input: FieldIn[] = fields.map(({ id, label, kind, options, required, multi, current }) => ({ id, label, kind, options, required, multi, current }));
    const plans = await send<FieldPlan[]>({ type: 'page.plan', url: location.href, fields: input });

    const fresh: Row[] = [];
    for (const f of fields) {
      const p = plans.find((x) => x.id === f.id);
      if (p) fresh.push({ field: f, plan: p, ok: p.action === 'skip', done: p.action === 'skip' || p.action === 'block' });
    }
    rows.push(...fresh);
    panel.setRows(rows);
    if (!pass) void refreshCard();

    panel.setStatus('Filling…');
    for (const row of fresh) {
      const { field: f, plan: p } = row;
      if (p.action === 'fill' || p.action === 'resume' || p.action === 'textFile') {
        try {
          row.ok = await fillOne(f, p, resume);
        } catch {
          row.ok = false;
        }
        if (row.ok && p.action === 'fill') filled.set(f.id, p.value);
        await sleep(80 + Math.random() * 120);
      }
      row.done = true;
      panel.setRows(rows);
    }
    await sleep(700);
  }
  publishSummary();
  return decide();
}

/**
 * One fill at a time. A second request while one is under way (the queue and the Fill button, or two presses)
 * joins the first: two runs side by side would list and fill every question twice.
 */
let running: Promise<void> | undefined;
const run = (): Promise<void> => (running ??= runOnce().finally(() => (running = undefined)));

/** Status-only summary on the root element, read by the end-to-end test. */
function publishSummary() {
  const now = new Map(scanFields().map((f) => [f.id, f.current]));
  document.documentElement.dataset.sobotRows = JSON.stringify(
    rows.map((r) => ({
      label: r.field.label,
      kind: r.field.kind,
      required: r.plan.required,
      status: r.plan.action === 'block' ? 'blocked' : r.plan.action === 'skip' ? 'skipped' : r.ok ? 'filled' : 'FAILED',
      detail: r.plan.action === 'block' || r.plan.action === 'skip' ? r.plan.reason : '',
      actual: r.plan.action === 'skip' ? '' : (now.get(r.field.id) ?? ''),
    })),
  );
  document.documentElement.dataset.sobotDone = '1';
}

function blockers(): string[] {
  const out: string[] = [];
  for (const r of rows) {
    const name = r.field.label || 'unlabelled field';
    if (r.plan.action === 'block') out.push(`${name}: ${r.plan.reason}`);
    else if (!r.ok && r.plan.required) out.push(`${name}: could not be filled`);
    else if (r.plan.required && r.plan.action === 'fill' && r.plan.confidence < ctx.minConfidence) out.push(`${name}: low confidence answer`);
  }
  return out;
}

const answers = (): FilledAnswer[] =>
  rows.map((r) => ({
    label: r.field.label,
    value: r.plan.action === 'fill' ? r.plan.value : r.plan.action === 'resume' ? '(resume attached)' : r.plan.action === 'textFile' ? r.plan.value : '',
    source: r.plan.source,
    confidence: r.plan.confidence,
  }));

async function decide() {
  const b = blockers();
  if (captchaChallenge()) b.push('A captcha needs you');
  const auto = ctx.queued && ctx.mode === 'auto';
  if (!b.length && auto) return submit('bot');
  if (b.length) {
    panel.setStatus(`${b.length} thing(s) need you before submitting`, 'warn');
    if (auto) await report('needs_review', b.slice(0, 4).join(' · '));
  } else {
    panel.setStatus('Filled. Review and press Submit.', 'ok');
  }
}

function submitButton(): HTMLElement | undefined {
  const cands = [...document.querySelectorAll<HTMLElement>('button, input[type="submit"], [role="button"]')].filter((b) => !b.closest('[data-sobot]') && b.getBoundingClientRect().width > 0);
  const text = (b: HTMLElement) => (b.textContent || (b as HTMLInputElement).value || '').trim().toLowerCase();
  return (
    cands.find((b) => /^submit( your)? application$/.test(text(b))) ??
    cands.find((b) => /^(submit|send application|apply|apply now|apply for this job)$/.test(text(b))) ??
    cands.find((b) => (b as HTMLButtonElement).type === 'submit' && !!b.closest('form'))
  );
}

/** What was in the form when it was sent, and whether the person changed what the bot had put there. */
const learned = () =>
  rows
    // A single tick box (consent) is decided by rule each time; there is nothing to remember.
    .filter((r) => r.field.kind !== 'file' && !(r.field.kind === 'checkbox' && !r.field.multi))
    .map((r) => {
      const now = lastSnapshot.get(r.field.id) ?? '';
      return { label: r.field.label, value: now, edited: !!now && now !== (filled.get(r.field.id) ?? '') };
    });

async function report(outcome: 'applied' | 'needs_review' | 'failed', reason?: string) {
  if (reported && outcome !== 'applied') return;
  reported = true;
  await send({ type: 'page.report', url: location.href, outcome, reason, answers: answers(), learned: outcome === 'applied' ? learned() : undefined }).catch(() => {});
}

interface Pending {
  at: number;
  answers?: FilledAnswer[];
  learned?: ReturnType<typeof learned>;
}

/** A submit that was waiting for its confirmation when the page changed. */
function pendingSubmit(): Pending | undefined {
  try {
    const v = JSON.parse(sessionStorage.getItem(FLAG) ?? 'null');
    return typeof v === 'number' ? { at: v } : v && typeof v.at === 'number' ? v : undefined;
  } catch {
    return undefined;
  }
}

let lastSnapshot = new Map<string, string>();
const snapshot = () => {
  lastSnapshot = new Map(scanFields().map((f) => [f.id, f.current]));
};

/** After any submit (ours or the human's): wait for proof, never click again. */
async function watchOutcome(byBot: boolean) {
  // Some sites (Lever) answer a submit with a new page. The answers go along, so the page that confirms can still report them.
  const pending: Pending = { at: Date.now(), answers: answers(), learned: learned() };
  sessionStorage.setItem(FLAG, JSON.stringify(pending));
  panel.setStatus('Submitted, waiting for confirmation…');
  const end = Date.now() + 45_000;
  while (Date.now() < end) {
    await sleep(1000);
    if (confirmed()) {
      sessionStorage.removeItem(FLAG);
      panel.setStatus('Application confirmed', 'ok');
      return report('applied');
    }
    if (captchaChallenge()) {
      panel.setStatus('Captcha: please solve it, the bot will pick up after', 'warn');
      if (byBot) await report('needs_review', 'A captcha appeared on submit. Solve it in the open tab.');
      reported = false; // still watch for the confirmation after the human solves it
      continue;
    }
    const errs = validationErrors();
    if (errs.length && Date.now() > end - 40_000) {
      sessionStorage.removeItem(FLAG);
      panel.setStatus(`The form rejected: ${errs.slice(0, 3).join(', ')}`, 'warn');
      if (byBot) await report('needs_review', `Form validation failed: ${errs.slice(0, 4).join(', ')}`);
      reported = false;
      return;
    }
  }
  panel.setStatus('No confirmation seen. Check this tab before retrying.', 'warn');
  if (byBot) await report('needs_review', 'Submit was clicked but no confirmation appeared. Check manually; do not re-apply blindly.');
  reported = false;
}

/** Tell the background that Submit is about to be pressed, so the press is on record even if no confirmation follows. */
const submitting = (by: 'bot' | 'person') => send<string | null>({ type: 'page.submitting', url: location.href, by });

/**
 * Press the form's submit button. `by`: Sobot by itself ('bot'), or the person through the panel's button ('person').
 * Sobot presses only after the background wrote the press down and allowed it; no answer means no press.
 */
async function submit(by: 'bot' | 'person') {
  const btn = submitButton();
  if (!btn) {
    panel.setStatus('Could not find the submit button', 'warn');
    return report('needs_review', 'Submit button not found');
  }
  const no = await submitting(by).catch(() => (by === 'bot' ? 'Sobot could not record this application, so it did not press Submit. Press the button on the page yourself, or try again.' : null));
  if (no) {
    panel.setStatus(no, 'warn');
    return report('needs_review', no);
  }
  snapshot();
  botSubmitting = true;
  btn.scrollIntoView({ block: 'center' });
  await sleep(500);
  btn.click();
  await watchOutcome(true);
}

let botSubmitting = false;

function watchHumanSubmit() {
  const onSubmit = () => {
    if (botSubmitting) return;
    void submitting('person').catch(() => {});
    snapshot();
    void watchOutcome(false);
  };
  document.addEventListener('submit', onSubmit, true);
  document.addEventListener(
    'click',
    (e) => {
      const b = (e.target as HTMLElement).closest?.('button, input[type="submit"], [role="button"]') as HTMLElement | null;
      if (b && b === submitButton() && !sessionStorage.getItem(FLAG)) onSubmit();
    },
    true,
  );
}

async function init() {
  if (window.__sobotLoaded) return;
  window.__sobotLoaded = true;
  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    if (m?.type === 'sobot.ping') reply(true);
  });

  // A redirect to a "thanks" page loses our state; the flag survives it.
  const pending = pendingSubmit();
  if (pending && Date.now() - pending.at < 120_000) {
    await sleep(1500);
    if (confirmed()) {
      sessionStorage.removeItem(FLAG);
      await send({ type: 'page.report', url: document.referrer || location.href, outcome: 'applied', answers: pending.answers, learned: pending.learned }).catch(() => {});
      return;
    }
  }

  const ref = parseAtsUrl(location.href);
  const fields = await waitForForm(ref ? 25_000 : 4_000);
  if (!fields.length) {
    // The queue is waiting for this page: say that there is nothing to fill.
    if (ref && window === window.top && (await send<PageContext>({ type: 'page.context', url: location.href })).queued) {
      await send({ type: 'page.report', url: location.href, outcome: 'needs_review', reason: 'No application form was found on this page. The job may be closed, or the form may need a click first.' });
    }
    return;
  }

  const h1 = document.querySelector('h1')?.textContent?.trim();
  ctx = await send<PageContext>({ type: 'page.context', url: location.href, title: h1 });
  panel = new Panel({
    onFill: () => void run().catch((e) => panel.setStatus(String(e.message ?? e), 'warn')),
    onSubmit: () => void submit('person'),
    onMarkApplied: () => {
      snapshot();
      void report('applied').then(() => panel.setStatus('Marked as applied', 'ok'));
    },
  });
  panel.setCard(ctx.card);
  panel.setFound(fields);
  watchHumanSubmit();
  chrome.runtime.onMessage.addListener((m) => {
    if (m?.type === 'sobot.fill') void run().catch((e) => panel.setStatus(String(e.message ?? e), 'warn'));
  });

  if (ctx.alreadyApplied) return panel.setStatus('You already applied to this job, or Submit was already pressed for it. Not filling again.', 'warn');
  if (!ctx.ready) return panel.setStatus('Setup is not finished. Open the Sobot dashboard: Home lists what is missing.', 'warn');
  if (ctx.queued) await run().catch((e) => report('failed', String(e.message ?? e)));
  else panel.setStatus('Ready. Press Fill to complete this form.');
}

void init();
