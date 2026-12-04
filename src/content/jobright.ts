import { send, type JobrightCard } from '../shared/messages';
import { parseJobrightPage } from '../shared/jobright';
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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
/** The pattern shipped before the real page was known; it wrongly matched "Apply with Autofill". */
const OLD_PATTERN = 'auto[\\s-]?apply|apply with autofill|quick apply';
const MAX_DETAILS = 60;

interface Found {
  card: JobrightCard;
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
    badge.onclick = () => (running ? (running = false) : void run());
    document.documentElement.append(badge);
  }
  badge.textContent = `Sobot: ${msg}`;
}

const idFromHref = (href: string | null | undefined) => href?.match(/\/jobs\/info\/([a-z0-9]+)/i)?.[1];

/** Job cards on the page. Jobright marks each with a stable flag class and the job id. */
export function collect(s: Pick<Settings, 'jobrightApplyPattern' | 'jobrightCardSelector'>, path = location.pathname): Found[] {
  const pattern = !s.jobrightApplyPattern || s.jobrightApplyPattern === OLD_PATTERN ? DEFAULT_SETTINGS.jobrightApplyPattern : s.jobrightApplyPattern;
  const applyRe = new RegExp(pattern, 'i');
  const appliedPage = /\/jobs\/applied/.test(path);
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
      button,
    });
  }
  return out;
}

/** Jobright shows the list in a scrolling pane that only renders the rows in view. */
function scrollList() {
  const pane = document.querySelector<HTMLElement>('[class*="jobs-list-scrollable"]');
  if (pane) pane.scrollBy({ top: pane.clientHeight * 0.9, behavior: 'smooth' });
  else window.scrollBy({ top: innerHeight * 0.9, behavior: 'smooth' });
}

async function run() {
  if (running) return;
  running = true;
  const stored = (await chrome.storage.local.get('settings')).settings as Partial<Settings> | undefined;
  const s: Settings = { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
  let saved = 0;
  let clicked = 0;
  let details = 0;
  const done = new Set<string>();
  let note = '';
  let idle = 0;
  try {
    for (let round = 0; round < 60 && running && idle < 3; round++) {
      const found = collect(s);
      if (!found.length && round === 0) {
        note = 'No job cards recognised on this page. Open your Jobright jobs list (Recommended, Liked or Applied).';
        break;
      }
      const fresh = found.filter((f) => !done.has(f.card.key));
      fresh.forEach((f) => done.add(f.card.key));
      idle = fresh.length ? 0 : idle + 1;
      if (fresh.length) {
        say(`reading jobs (${saved} saved)… click to stop`);
        const plan = await send<{ need: string[]; click: string[] }>({ type: 'jobright.cards', cards: fresh.map((f) => f.card) });
        for (const f of fresh) {
          if (!running) break;
          if (plan.need.includes(f.card.key) && details < MAX_DETAILS) {
            details++;
            let job = undefined as ReturnType<typeof parseJobrightPage>;
            try {
              const res = await fetch(`/jobs/info/${f.card.key}`, { credentials: 'include' });
              if (res.ok) job = parseJobrightPage(await res.text());
            } catch {
              /* saved from the card alone below */
            }
            await send({ type: 'jobright.detail', job: { ...(job ?? { id: f.card.key, title: f.card.title, company: f.card.company, location: f.card.location, url: f.card.url }), score: job?.score ?? f.card.score, applied: f.card.alreadyApplied } });
            saved++;
            say(`saved ${f.card.company} (${saved})… click to stop`);
            await sleep(700 + Math.random() * 900);
          }
          if (plan.click.includes(f.card.key) && f.button?.isConnected && clicked < s.jobrightPerRun) {
            f.button.scrollIntoView({ block: 'center', behavior: 'smooth' });
            await sleep(900 + Math.random() * 900);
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
      scrollList();
      await sleep(1800);
    }
  } catch (e) {
    note = (e as Error).message;
  }
  running = false;
  const summary = `${saved} job(s) saved${clicked ? `, ${clicked} auto-apply click(s)` : ''}`;
  say(note || `done, ${summary}. Click to run again`);
  await send({ type: 'jobright.done', clicked, note: note || summary }).catch(() => {});
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((m) => {
    if (m?.type === 'jobright.start') void run();
  });
  if (/^\/jobs\b/.test(location.pathname)) say('click to save these jobs to Sobot');
}
