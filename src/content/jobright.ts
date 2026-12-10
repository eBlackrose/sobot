import { send, type JobrightCard } from '../shared/messages';
import { looseKey } from '../shared/ats';
import { LIST_API, leftOutNote, listUrl, parseJobrightList, parseJobrightPage, type JobrightJob, type LeftOut } from '../shared/jobright';
import { DEFAULT_SETTINGS } from '../shared/settings';
import type { Settings } from '../shared/types';

/**
 * Reads the job list on Jobright (recommended, liked, applied) into Sobot.
 * For every job that passes your filters it opens the job's own Jobright page
 * in the background of this tab's session and reads the employer's apply link,
 * the description and the company facts, so Sobot can apply and find contacts.
 *
 * It never clicks "Apply with Autofill" or "Apply now": those only open the
 * employer's page. A button is clicked only when its text matches the
 * auto-apply pattern in Settings.
 */
const timer = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** In a background tab the page's own timers are slowed down, so the extension does the waiting. */
const sleep = (ms: number) => (document.hidden && connected() ? send({ type: 'wait', ms }).then(() => undefined, () => timer(ms)) : timer(ms));
const text = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
/** The pattern shipped before the real page was known; it wrongly matched "Apply with Autofill". */
const OLD_PATTERN = 'auto[\\s-]?apply|apply with autofill|quick apply';
const MAX_DETAILS = 60;
/** How far down the recommended list one run reads: 10 pages of 20 jobs. */
const MAX_PAGES = 10;
/** Set just before refreshing a page whose script stopped working, so the import carries on afterwards. */
const RESUME = 'sobot-import';
/** False once Sobot was updated while this page stayed open: nothing can be saved until a refresh. */
const connected = () => !!chrome.runtime?.id;

/** The Applied list is a table without stable class names. Its rows are found by what they show: a date and a status. */
const APPLIED_PANE = '#applied-jobs-list-scroll, [class*="applied-jobs-list-scroll"]';
const DATE = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}, \d{4}$/;
const ROW_TAG = /^(job closed|applied (with|by) .+|direct apply|external|\+\d+ more)$/i;
const OUTCOME: Record<string, JobrightCard['outcome']> = { Interviewing: 'interview', 'Offer Received': 'offer', Rejected: 'rejected' };
const onApplied = (path = location.pathname) => /\/jobs\/applied/.test(path);

interface Found {
  card: JobrightCard;
  el: HTMLElement;
  button?: HTMLElement;
}

let running = false;
let badge: HTMLElement | undefined;

function say(msg: string) {
  if (!badge) {
    badge = document.createElement('div');
    badge.style.cssText =
      'position:fixed;left:16px;bottom:16px;z-index:2147483647;background:#14213d;color:#fff;font:13px system-ui;padding:9px 13px;border-radius:8px;box-shadow:0 6px 20px rgba(0,0,0,.25);cursor:pointer;max-width:340px';
    badge.title = 'Click to start or stop a Sobot run';
    badge.onclick = () => {
      if (!connected()) {
        sessionStorage.setItem(RESUME, '1');
        return location.reload();
      }
      if (running) running = false;
      else void run();
    };
    document.documentElement.append(badge);
  }
  badge.textContent = `Sobot: ${msg}`;
}

const idFromHref = (href: string | null | undefined) => href?.match(/\/jobs\/info\/([a-z0-9]+)/i)?.[1];

/** Job cards on the page. Jobright marks each with a stable flag class and the job id. */
export function collect(s: Pick<Settings, 'jobrightApplyPattern' | 'jobrightCardSelector'>, path = location.pathname): Found[] {
  const pattern = !s.jobrightApplyPattern || s.jobrightApplyPattern === OLD_PATTERN ? DEFAULT_SETTINGS.jobrightApplyPattern : s.jobrightApplyPattern;
  const applyRe = new RegExp(pattern, 'i');
  const appliedPage = onApplied(path);
  const cards = [...document.querySelectorAll<HTMLElement>(s.jobrightCardSelector || '.job-card-flag-classname, [class*="index_job-card__"]')];
  const out: Found[] = [];
  const seen = new Set<string>();
  for (const c of cards) {
    const link = c.querySelector<HTMLAnchorElement>('a[href*="/jobs/info/"]');
    const id = idFromHref(link?.getAttribute('href')) ?? (/^[a-z0-9]{16,}$/i.test(c.id) ? c.id : undefined);
    const title = text(c.querySelector('[class*="job-title"], h2, h3'));
    const company = text(c.querySelector('[class*="company-name"]'));
    if (!id || !title || !company || seen.has(id)) continue;
    seen.add(id);
    const meta = [...c.querySelectorAll('[class*="job-metadata-item"]')].map(text);
    const location = text(c.querySelector('[class*="location-display"]')) || undefined;
    const score = Number(text(c.querySelector('[class*="percent-value"]')));
    const buttons = [...c.querySelectorAll<HTMLElement>('button, [role="button"]')];
    const button = buttons.find((b) => text(b).length < 40 && applyRe.test(text(b)));
    const alreadyApplied = appliedPage || buttons.some((b) => /^(applied|application sent|submitted)$/i.test(text(b)));
    out.push({
      card: {
        key: id,
        title,
        company,
        location: [location, meta.some((m) => /^remote$/i.test(m)) && 'Remote'].filter(Boolean).join(' · ') || undefined,
        url: `https://jobright.ai/jobs/info/${id}`,
        canAutoApply: !!button && !alreadyApplied,
        alreadyApplied,
        score: Number.isFinite(score) && score > 0 ? score : undefined,
      },
      el: c,
      button,
    });
  }
  return out;
}

/** Rows of the Applied table: company, title, tags, place, the date applied, then a status menu. */
export function collectApplied(): Found[] {
  const root = document.querySelector<HTMLElement>(APPLIED_PANE) ?? document.body;
  const words: { t: string; el: HTMLElement }[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const t = (walk.currentNode.nodeValue ?? '').replace(/\s+/g, ' ').trim();
    const el = walk.currentNode.parentElement;
    if (t && el && !/^(SCRIPT|STYLE)$/.test(el.tagName)) words.push({ t, el });
  }
  const dates = words.filter((x) => DATE.test(x.t));
  const out: Found[] = [];
  for (const d of dates) {
    // The row is the largest box around this date that holds no other date and not the table header.
    let row = d.el;
    while (row !== root && row.parentElement && row.parentElement !== root.parentElement) {
      const up = row.parentElement;
      if (dates.some((o) => o !== d && up.contains(o.el)) || /Applied on/.test(up.textContent ?? '')) break;
      row = up;
    }
    const mine = words.filter((x) => row.contains(x.el));
    const at = mine.indexOf(d);
    const before = mine.slice(0, at).map((x) => x.t);
    // A company without a logo shows its first letter instead.
    if (before.length > 2 && before[0].length === 1 && before[1].toUpperCase().startsWith(before[0].toUpperCase())) before.shift();
    const [company, title, ...rest] = before;
    const status = mine.slice(at + 1).map((x) => x.t).find((t) => /^(Applied|Interviewing|Offer Received|Rejected|Archived?)$/.test(t));
    if (!company || !title || !status || ROW_TAG.test(title)) continue;
    const place = rest.filter((t) => !ROW_TAG.test(t)).join(' ').replace(/[\s·]*\$.*$/, '').replace(/^[\s·]+|[\s·]+$/g, '').replace(/\s*·[\s·]*/g, ' · ');
    const id =
      idFromHref((row.closest('a[href*="/jobs/info/"]') ?? row.querySelector('a[href*="/jobs/info/"]'))?.getAttribute('href')) ??
      [row, ...row.querySelectorAll<HTMLElement>('[id], [data-id], [data-job-id], [data-row-key]')].flatMap((e) => [e.id, ...Object.values(e.dataset)]).find((v) => /^[a-f0-9]{24}$/.test(v ?? ''));
    out.push({
      card: {
        key: id ?? `${looseKey(company, title)}|${d.t}|${place}`,
        title,
        company,
        location: place || undefined,
        url: id ? `https://jobright.ai/jobs/info/${id}` : 'https://jobright.ai/jobs/applied',
        canAutoApply: false,
        alreadyApplied: true,
        appliedOn: new Date(`${d.t} 12:00`).getTime(),
        outcome: OUTCOME[status],
      },
      el: row,
    });
  }
  return out;
}

/** How many jobs the Applied table says it has ("Jobs (652)"). */
const appliedTotal = () => Number(text(document.body).match(/\bJobs \((\d+)\)/)?.[1] ?? 0);

/** Jobright shows the list in a scrolling pane that only renders the rows in view. */
function scrollList(last?: HTMLElement) {
  if (onApplied()) {
    // The box that really scrolls: the one around the last row.
    let box = last?.isConnected ? last.parentElement : document.querySelector<HTMLElement>(APPLIED_PANE);
    while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    (box ?? document.scrollingElement)?.scrollBy({ top: (box?.clientHeight ?? innerHeight) * 0.9 });
    return;
  }
  const pane = document.querySelector<HTMLElement>('[class*="jobs-list-scrollable"]');
  // A smooth scroll never moves in a tab that is not in front.
  const behavior = document.hidden ? 'auto' : 'smooth';
  if (pane) pane.scrollBy({ top: pane.clientHeight * 0.9, behavior });
  else window.scrollBy({ top: innerHeight * 0.9, behavior });
}

/** Read a job's own Jobright page: the employer's apply link, the description and the company facts. */
async function detail(id: string): Promise<JobrightJob | undefined> {
  try {
    const res = await fetch(`/jobs/info/${id}`, { credentials: 'include' });
    return res.ok ? parseJobrightPage(await res.text()) : undefined;
  } catch {
    return undefined;
  }
}

/** One page of the recommended list, asked from Jobright the way its own page asks. Nothing when that did not work. */
async function listPage(position: number): Promise<JobrightJob[] | undefined> {
  try {
    const own = performance
      .getEntriesByType('resource')
      .map((e) => e.name)
      .reverse()
      .find((n) => n.includes(LIST_API));
    const res = await fetch(listUrl(own, location.origin, position), { credentials: 'include' });
    return res.ok ? parseJobrightList(await res.json()) : undefined;
  } catch {
    return undefined;
  }
}

interface Count extends LeftOut {
  saved: number;
  read: number;
}

/** Ask the background which of these to save, and count the ones it leaves out. */
async function choose(cards: JobrightCard[], count: Count) {
  const plan = await send<{ need: string[]; click: string[]; left: LeftOut }>({ type: 'jobright.cards', cards });
  count.role += plan.left.role;
  count.place += plan.left.place;
  count.abroad += plan.left.abroad;
  return plan;
}

/**
 * Read the recommended list page by page without scrolling, which also works
 * in a background tab. Returns false when Jobright did not answer in the shape
 * Sobot knows, so the caller reads the cards on the page instead.
 */
async function readList(count: Count): Promise<boolean> {
  let details = 0;
  for (let page = 0; page < MAX_PAGES && running && details < MAX_DETAILS; page++) {
    const jobs = await listPage(page * 20);
    if (!jobs) return page > 0;
    if (!jobs.length) break;
    count.read += jobs.length;
    const plan = await choose(jobs.map((j) => ({ key: j.id, title: j.title, company: j.company, location: [j.location, j.remote && 'Remote'].filter(Boolean).join(' · ') || undefined, url: j.url, canAutoApply: false, alreadyApplied: false, score: j.score })), count);
    for (const j of jobs) {
      if (!running || details >= MAX_DETAILS) break;
      if (!plan.need.includes(j.id)) continue;
      details++;
      // The job's own page is the fuller source; the list entry is the fallback.
      const full = await detail(j.id);
      await send({ type: 'jobright.detail', job: { ...j, ...full, companyInfo: { ...j.companyInfo, ...full?.companyInfo }, score: full?.score ?? j.score } });
      count.saved++;
      say(`saved ${j.company} (${count.saved})… click to stop`);
      await sleep(700 + Math.random() * 900);
    }
    if (jobs.length < 20) break;
    await sleep(900 + Math.random() * 900);
  }
  return true;
}

async function run(quiet = false) {
  if (running) return;
  running = true;
  say('looking for jobs…');
  const stored = (await chrome.storage.local.get('settings')).settings as Partial<Settings> | undefined;
  const s: Settings = { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
  let saved = 0;
  let clicked = 0;
  let details = 0;
  const done = new Set<string>();
  let note = '';
  let idle = 0;
  const applied = onApplied();
  const listed: Count = { saved: 0, read: 0, role: 0, place: 0, abroad: 0 };
  const read = () => (applied && collectApplied()) || collect(s);
  try {
    // The list appears a few seconds after the page itself.
    for (let i = 0; i < 15 && running && !read().length; i++) await sleep(1000);
    // Recommended: ask Jobright for the list itself. The cards on the page are read only when
    // that fails, or when one of them has an auto-apply button to press.
    const viaList = !applied && /\/jobs\/recommend/.test(location.pathname) && (await readList(listed));
    saved = listed.saved;
    const skipPage = viaList && (quiet || !collect(s).some((f) => f.button));
    for (let round = 0; !skipPage && round < (applied ? 400 : 60) && running && idle < (applied ? 5 : 3); round++) {
      const found = read();
      if (!found.length && round === 0) {
        note = 'No job cards recognised on this page. Sign in, open your Jobright jobs list (Recommended, Liked or Applied), then click here.';
        break;
      }
      const fresh = found.filter((f) => !done.has(f.card.key));
      fresh.forEach((f) => done.add(f.card.key));
      idle = fresh.length ? 0 : idle + 1;
      if (fresh.length) {
        say(`reading jobs (${saved} saved)… click to stop`);
        const plan = await choose(fresh.map((f) => f.card), listed);
        for (const f of fresh) {
          if (!running) break;
          if (plan.need.includes(f.card.key) && (f.card.alreadyApplied || details < MAX_DETAILS)) {
            // Jobs already applied to are only kept as history, so the card is enough.
            if (!f.card.alreadyApplied) details++;
            const job = f.card.alreadyApplied ? undefined : await detail(f.card.key);
            await send({ type: 'jobright.detail', job: { ...(job ?? { id: f.card.key, title: f.card.title, company: f.card.company, location: f.card.location, url: f.card.url }), score: job?.score ?? f.card.score, applied: f.card.alreadyApplied, appliedOn: f.card.appliedOn, outcome: f.card.outcome } });
            saved++;
            say(`saved ${f.card.company} (${saved})… click to stop`);
            if (!f.card.alreadyApplied) await sleep(700 + Math.random() * 900);
          }
          if (plan.click.includes(f.card.key) && f.button?.isConnected && clicked < s.jobrightPerRun) {
            f.button.scrollIntoView({ block: 'center', behavior: 'smooth' });
            await sleep(900 + Math.random() * 900);
            // Ask again just before pressing: Sobot may have applied to this job itself since the plan was made.
            if (!(await send<boolean>({ type: 'jobright.mayClick', card: f.card }).catch(() => false))) continue;
            f.button.click();
            clicked++;
            await send({ type: 'jobright.clicked', key: f.card.key });
            await sleep(4000 + Math.random() * 4000);
          }
        }
      }
      if (details >= MAX_DETAILS) {
        note = `Saved ${saved} job(s); stopped at the per-run limit. Run again for more.`;
        break;
      }
      scrollList(found.at(-1)?.el);
      await sleep(1800);
    }
  } catch (e) {
    note = connected() ? (e as Error).message : 'Sobot was updated. Click here to refresh the page and carry on.';
  }
  running = false;
  const total = applied ? appliedTotal() : 0;
  const seen = Math.max(done.size, listed.read);
  const summary = applied ? `read ${done.size}${total ? ` of ${total}` : ''} past applications, ${saved} new` : `${saved} job(s) saved out of ${seen} read${leftOutNote(listed)}${clicked ? `, ${clicked} auto-apply click(s)` : ''}`;
  if (applied) say(note || `done, ${summary}. Sobot will not apply to these again. Next: open Recommended and import there.`);
  else say(note || `done, ${summary}. ${saved < seen ? 'The others were already saved. ' : ''}Next: open the dashboard, Jobs. With autopilot on, the ones that pass your rules are queued for you.`);
  await send({ type: 'jobright.done', clicked, note: note || summary }).catch(() => {});
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (sender.id !== chrome.runtime.id || m?.type !== 'jobright.start') return;
    reply(true);
    void run(m.quiet === true);
  });
  if (sessionStorage.getItem(RESUME)) {
    sessionStorage.removeItem(RESUME);
    void run();
  } else if (/^\/jobs\b/.test(location.pathname)) say('click to save these jobs to Sobot');
}
