import { parseAtsUrl } from './ats';
import { FEED, dayOf, gapFor } from './feed';
import { BOARD_ALT, BOARD_SITES, siteName } from './kinds';
import { READERS, READER_IDS } from './readers';
import { SITES, SITE_IDS, siteFeedName } from './sites';
import type { Board, BoardAts, FeedPace, FeedStatus, HostState, Job, SourceStat, SourceTally, Tier } from './types';

/** What the Companies and Jobs pages say about job boards, the sites they are on, and the dates of a posting. */

const MIN = 60_000;
const DAY = 1440 * MIN;

/** The start of a job key that names a board: "greenhouse:acme:". */
const BOARD_OF_KEY = new RegExp(`^(${BOARD_ALT}):([^:?]+):`);

export const SITE = Object.fromEntries(BOARD_SITES.map((ats) => [ats, siteName(ats)])) as Record<BoardAts, string>;

/** A board as the page gets it: without its lists of posting ids. */
export type BoardRow = Omit<Board, 'ids' | 'gone1' | 'todo'>;

const num = (n: number) => n.toLocaleString('en-US');
const count = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const two = (n: number) => String(n).padStart(2, '0');
const monthDay = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
/** A time as "14:30" today, "02:15 tomorrow", or with the day in front: "Dec 11, 02:15". */
const clock = (t: number, now: number) => {
  const d = new Date(t);
  const hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (dayOf(t) === dayOf(now)) return hm;
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  return dayOf(t) === dayOf(next.getTime()) ? `${hm} tomorrow` : `${monthDay(t)}, ${hm}`;
};

/** A length of time in words: "less than a minute", "2 minutes", "3 hours", "5 days". */
export function span(ms: number): string {
  const m = Math.round(ms / MIN);
  if (m < 1) return 'less than a minute';
  if (m < 60) return count(m, 'minute');
  const h = Math.round(m / 60);
  return h < 24 ? count(h, 'hour') : count(Math.round(m / 1440), 'day');
}

/** How often a group of boards is read, in words. "About" for the first: some sites are not asked that often. */
const every = (ms: number) => (ms === DAY ? 'once a day' : `every ${span(ms)}`);
const EVERY = { hot: `about ${every(FEED.every.hot)}`, warm: every(FEED.every.warm), cold: every(FEED.every.cold), parked: every(FEED.every.parked) };

/** A reason as a sentence: first letter in upper case, a full stop at the end. */
export function sentence(text: string | undefined): string {
  const t = (text ?? '').trim();
  if (!t) return '';
  return t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.');
}

type Dated = Pick<Job, 'source' | 'postedAt' | 'postedKind'>;

/** Is the posting date the employer's own? A row from before dates had a kind: yes, unless Jobright brought it. */
export const ownDate = (j: Dated): boolean => !!j.postedAt && (j.postedKind ? j.postedKind !== 'feed' : j.source !== 'jobright');

/**
 * The time "newest first" sorts by: the employer's posting time when there is one, else the time Sobot found the job.
 * Nothing for a posting that was already open at the first read and has no date of its own: when it was found says nothing about its age.
 */
export function newestAt(j: Dated & Pick<Job, 'discoveredAt' | 'backlog'>): number | undefined {
  if (ownDate(j)) return j.postedAt;
  return j.backlog ? undefined : j.discoveredAt;
}

/** "Posted 3 hours ago" for an employer's date, "Published …" for Ashby's last-published date, "Listed … on Jobright" for a job site's date. Nothing without a date. */
export function postedLine(j: Dated, now: number): string {
  if (!j.postedAt) return '';
  if (j.postedKind === 'day') {
    // A day without a time of day: hours would be made up.
    const days = Math.floor(now / DAY) - Math.floor(j.postedAt / DAY);
    return days <= 0 ? 'Posted today' : days === 1 ? 'Posted yesterday' : `Posted ${num(days)} days ago`;
  }
  const ago = `${span(now - j.postedAt)} ago`;
  if (!ownDate(j)) return `Listed ${ago} on ${j.source === 'jobright' ? 'Jobright' : 'a job site'}`;
  return `${j.postedKind === 'last' ? 'Published' : 'Posted'} ${ago}`;
}

/**
 * How old a job is, in a few words, for a row in the Jobs list: "3 hours ago", "yesterday", or "found 2 hours ago" when there is no date
 * from the employer or the site. Nothing for a job without a date that was already open when Sobot first read its board: its age is not known.
 */
export function ageText(j: Dated & Pick<Job, 'discoveredAt' | 'backlog'>, now: number): string {
  if (j.postedAt) {
    if (j.postedKind !== 'day') return `${span(now - j.postedAt)} ago`;
    const days = Math.floor(now / DAY) - Math.floor(j.postedAt / DAY);
    return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${num(days)} days ago`;
  }
  return j.backlog ? '' : `found ${span(now - j.discoveredAt)} ago`;
}

/** How soon Sobot saw the posting, when the employer's date has a time of day and the job was not already open; else when it was found. */
export function foundLine(j: Dated & Pick<Job, 'discoveredAt' | 'backlog'>, now: number): string {
  if (j.backlog) return 'Already open when Sobot first read this board';
  const lag = j.postedAt ? j.discoveredAt - j.postedAt : -1;
  const timed = j.postedKind === 'first' || j.postedKind === 'created' || j.postedKind === 'last';
  if (timed && lag >= 0) return `Found ${span(lag)} after it was ${j.postedKind === 'last' ? 'published' : 'posted'}`;
  return `Found ${span(now - j.discoveredAt)} ago`;
}

/** "The company took this posting down on Dec 8", with the year when it is not this year. Nothing for a posting that is still open. */
export function closedLine(j: Pick<Job, 'closedAt'>, now = Date.now()): string {
  if (!j.closedAt) return '';
  const year = new Date(j.closedAt).getFullYear();
  return `The company took this posting down on ${monthDay(j.closedAt)}${year === new Date(now).getFullYear() ? '' : `, ${year}`}`;
}

export const hostPaused = (h: HostState | undefined, now: number): boolean => (h?.pausedUntil ?? 0) > now;

/** One site's state: "Greenhouse: fine. …" or "Greenhouse: paused until 14:30. …" with the reason. */
export function hostLine(ats: BoardAts, h: HostState | undefined, now: number): string {
  const name = SITE[ats];
  if (!h) return `${name}: not asked yet.`;
  if (hostPaused(h, now)) return `${name}: paused until ${clock(h.pausedUntil!, now)}. ${sentence(h.reason) || `${name} refused a request, so Sobot leaves it alone until then.`}`;
  const out = [`${name}: fine.`];
  // The counters belong to one day: yesterday's say nothing about today. Reads of a single posting are answers too.
  const today = h.day === dayOf(now);
  const answers = today ? h.ok + h.same + h.details : 0;
  const failed = today ? h.failed : 0;
  if (answers || failed) out.push(`${count(answers, 'answer')} today${h.same ? `, ${num(h.same)} with nothing changed` : ''}${failed ? `, ${count(failed, 'request')} failed` : ''}.`);
  else out.push('Not asked yet today.');
  const clean = Math.floor((now - h.cleanSince) / DAY);
  if (clean >= 1) out.push(`No refusal for ${count(clean, 'day')}.`);
  return out.join(' ');
}

/** How many postings are kept, and what Sobot is doing with them after the filters changed. Nothing while none is kept. */
export function keptLine(postings: number | undefined, sweep?: { done: number; total: number }): string {
  const num = (v: number) => v.toLocaleString('en-US');
  if (!postings) return '';
  const kept = `${num(postings)} ${postings === 1 ? 'posting is' : 'postings are'} kept under All postings.`;
  if (!sweep) return kept;
  return `${kept} Your filters changed: Sobot is looking through them (${num(Math.min(sweep.done, sweep.total))} of ${num(sweep.total)}), and reads the boards with a posting that fits now first.`;
}

/** The job sites whose cards Sobot reads, as people write them. */
const sourceName = (id: string) => (id === 'jobright' ? 'Jobright' : siteFeedName(id));

/**
 * What job sites told Sobot today: how many new job cards, how many company boards it learned from their links,
 * and how many boards it read ahead of their turn because a card named the company. Nothing to say: an empty line.
 */
export function namedLine(sources: Record<string, SourceStat> | undefined, waiting: number | undefined, now: number): string {
  const today = dayOf(now);
  const sum = { cards: 0, learned: 0, nudged: 0 };
  const from: string[] = [];
  for (const [site, s] of Object.entries(sources ?? {})) {
    if (s.day !== today || !s.today.cards) continue;
    from.push(sourceName(site));
    sum.cards += s.today.cards;
    sum.learned += s.today.learned;
    sum.nudged += s.today.nudged;
  }
  const n = (v: number, one: string, many: string) => `${v.toLocaleString('en-US')} ${v === 1 ? one : many}`;
  const wait = waiting ? `${n(waiting, 'board waits', 'boards wait')} for that read now.` : '';
  if (!sum.cards) return waiting ? `${n(waiting, 'board is', 'boards are')} about to be read ahead of ${waiting === 1 ? 'its' : 'their'} turn, because a job site named the company.` : '';
  const sites = from.length > 1 ? `${from.slice(0, -1).join(', ')} and ${from[from.length - 1]}` : from[0];
  const what = [sum.learned ? `${n(sum.learned, 'company board', 'company boards')} Sobot did not know` : '', sum.nudged ? `${n(sum.nudged, 'board', 'boards')} moved ahead to be read at once` : ''].filter(Boolean).join(', ');
  return [`Today ${sites} showed ${n(sum.cards, 'new job card', 'new job cards')}${what ? `: ${what}` : ''}.`, wait].filter(Boolean).join(' ');
}

/**
 * One job site's line on the "Job sites" card: off, never read, paused or failing (with the reason), or when it was last read and what it brought today.
 */
export function siteLine(name: string, on: boolean, st: { at?: number; nextAt?: number; pausedUntil?: number; error?: string }, stat: SourceStat | undefined, now: number): string {
  if (!on) return 'Off.';
  if (st.error) return st.error;
  if (!st.at) return 'Switched on. Not read yet.';
  const mins = Math.max(0, Math.round((now - st.at) / MIN));
  const read = mins < 1 ? 'Read just now' : mins < 60 ? `Read ${mins} min ago` : mins < 1440 ? `Read ${Math.round(mins / 60)} h ago` : `Read ${Math.round(mins / 1440)} d ago`;
  const t = stat && stat.day === dayOf(now) ? stat.today : undefined;
  if (!t?.cards) return `${read}. Nothing new today.`;
  const n = (v: number, one: string, many: string) => `${v.toLocaleString('en-US')} ${v === 1 ? one : many}`;
  const parts = [t.learned ? `${n(t.learned, 'company board', 'company boards')} learned` : '', t.nudged ? `${n(t.nudged, 'board', 'boards')} read early` : '', t.kept ? `${n(t.kept, 'job', 'jobs')} kept` : ''].filter(Boolean);
  return `${read}. Today: ${n(t.cards, 'new job card', 'new job cards')}${parts.length ? `, ${parts.join(', ')}` : ''}.`;
}

/** What a source showed, in a few words: "12 new job cards, 1 company board learned, 2 boards read early, 3 jobs kept". */
export function tallyText(t: SourceTally | undefined): string {
  if (!t?.cards) return 'Nothing new';
  const parts = [count(t.cards, 'new job card'), t.learned ? `${count(t.learned, 'company board')} learned` : '', t.nudged ? `${count(t.nudged, 'board')} read early` : '', t.kept ? `${count(t.kept, 'job')} kept` : ''];
  return parts.filter(Boolean).join(', ');
}

/** How late a source is, from the dated cards it showed: how old a job was, on average, when Sobot saw it there. Three cards at least. */
export function lateText(t: SourceTally | undefined): string {
  if (!t?.dated || t.dated < 3) return '–';
  return `${about(span((t.lateMs ?? 0) / t.dated))} after posting (${count(t.dated, 'dated card')})`;
}

/** "About 3 hours", but "Less than a minute". */
const about = (s: string) => (s.startsWith('less') ? s[0].toUpperCase() + s.slice(1) : `About ${s}`);
/** "every 20 minutes", "every hour", "every 6.5 hours". */
const everyText = (ms: number) => {
  const h = +(ms / (60 * MIN)).toFixed(1);
  return ms < 60 * MIN ? `every ${Math.round(ms / MIN)} minutes` : h === 1 ? 'every hour' : `every ${h} hours`;
};

/** One row of the Sources page. */
export interface SourceRow {
  id: string;
  name: string;
  /** How Sobot gets at it. */
  how: string;
  today: string;
  all: string;
  late: string;
}

/**
 * The Sources page: every way jobs reach Sobot, what each brought today and since it was switched on, and how late it is.
 * Company boards come first: they are asked directly and are the measure the others are held against.
 * A job site is listed when it is switched on or has ever shown anything.
 */
export function sourceRows(st: Pick<FeedStatus, 'lag' | 'run' | 'sources'> | undefined, on: { sites: string[]; readers: string[]; patrol: string[] }, now: number): SourceRow[] {
  const today = dayOf(now);
  const src = st?.sources ?? {};
  const run = st?.run && st.run.day === today ? st.run : undefined;
  const lagText = st?.lag ? span(st.lag.median * MIN) : '';
  const rows: SourceRow[] = [
    {
      id: 'boards',
      name: 'Company job boards',
      how: 'Asked directly, every few minutes',
      today: run?.fresh ? `${count(run.fresh, 'new posting')}, ${count(run.kept, 'job')} kept` : 'Nothing new',
      all: 'See "All postings"',
      late: lagText ? `${about(lagText)} after posting (${count(st!.lag!.n, 'job')})` : '–',
    },
  ];
  const add = (id: string, name: string, how: string, shown: boolean) => {
    const s = src[id];
    if (!shown && !s?.all.cards) return;
    rows.push({ id, name, how, today: tallyText(s && s.day === today ? s.today : undefined), all: tallyText(s?.all), late: lateText(s?.all) });
  };
  add('jobright', 'Jobright', 'Your list there, when you import it or autopilot checks it', false);
  for (const id of SITE_IDS) add(id, SITES[id].name, on.sites.includes(id) ? `Public feed, ${everyText(SITES[id].everyMs)}` : 'Public feed (switched off)', on.sites.includes(id));
  for (const id of READER_IDS) {
    const reads = on.readers.includes(id);
    add(id, READERS[id].name, !reads ? 'Pages you open (switched off)' : on.patrol.includes(id) ? 'Pages you open, and your saved searches by itself' : 'Pages you open', reads);
  }
  return rows;
}

/**
 * The line of a job site that is read in the person's own tabs: off, not allowed in Chrome any more, what stood in the way on the last page,
 * or when cards were last seen and what they brought today.
 */
export function readerLine(name: string, on: boolean, allowed: boolean, st: { at?: number; wall?: 'sign-in' | 'check'; wallAt?: number }, stat: SourceStat | undefined, now: number): string {
  if (!on) return 'Off.';
  if (!allowed) return `Chrome does not allow Sobot to read ${name} any more. Switch it off and on again to allow it.`;
  if (st.wall && (st.wallAt ?? 0) >= (st.at ?? 0)) {
    return st.wall === 'check'
      ? `The last ${name} page you opened showed a check for robots. Sobot read nothing there: such a check is yours to answer.`
      : `The last ${name} page you opened asked you to sign in, so nothing was read there.`;
  }
  if (!st.at) return `Switched on. Open a list of jobs on ${name}: Sobot reads the cards you see.`;
  // The same words as for a feed, about a page the person looked at.
  return siteLine(name, true, { at: st.at }, stat, now).replace(/^Read /, 'Last looked ');
}

/**
 * "Left out lately" with each posting once: a company that lists one role in many places (or many times) shows one line,
 * the newest, with how many more were like it. Newest first, as the ring is.
 */
export function skipGroups<T extends { company: string; title: string }>(skips: T[]): { skip: T; more: number }[] {
  const out = new Map<string, { skip: T; more: number }>();
  for (const k of skips) {
    const key = `${k.company.trim().toLowerCase()}|${k.title.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
    const g = out.get(key);
    if (g) g.more++;
    else out.set(key, { skip: k, more: 0 });
  }
  return [...out.values()];
}

/** How many boards are read, and how often. */
export function tierLine(tiers: Record<Tier, number>): string {
  // A group the background did not count is an empty one: without this the sum is not a number and the line says no board is read.
  const t: Record<Tier, number> = { hot: 0, warm: 0, cold: 0, parked: 0, new: 0, off: 0, ...(tiers as Partial<Record<Tier, number>>) };
  const read = t.hot + t.warm + t.cold + t.parked + t.new;
  const off = t.off ? ` ${count(t.off, 'board is', 'boards are')} switched off.` : '';
  if (!read) return `No company board is read yet. Add a company below, or switch on the public list.${off}`;
  const parts = [
    t.hot && `${num(t.hot)} ${EVERY.hot}`,
    t.warm && `${num(t.warm)} ${EVERY.warm}`,
    t.cold && `${num(t.cold)} ${EVERY.cold}`,
    t.parked && `${num(t.parked)} set aside (too many open jobs for a startup, or reposted jobs)`,
    t.new && `${num(t.new)} waiting for their first read`,
  ].filter(Boolean);
  return `Sobot reads ${count(read, 'company board')}: ${parts.join(', ')}.${off}`;
}

/** The measured delay between a company posting a job and Sobot seeing it. Minutes in, words out. */
export function lagLine(lag: { median: number; p90: number; n: number } | undefined): string {
  if (!lag) return 'How fast new jobs reach Sobot is not measured yet: that takes three new jobs with an exact posting time.';
  const typical = span(lag.median * MIN);
  const slow = span(lag.p90 * MIN);
  return `New jobs reach Sobot ${typical.startsWith('less') ? typical : `about ${typical}`} after the company posts them. Nine in ten arrive ${slow.startsWith('less') ? `in ${slow}` : `within ${slow}`} (measured on the last ${count(lag.n, 'job')}).`;
}

export const PACES: { value: FeedPace; label: string }[] = [
  { value: 'gentle', label: 'Gentle' },
  { value: 'normal', label: 'Normal' },
  { value: 'fast', label: 'Fast' },
];
const PACE_WHEN: Record<FeedPace, string> = {
  gentle: 'The safe choice to start with.',
  normal: 'Choose it after a week without a refusal from any site.',
  fast: 'Only when boards are read late and no site has refused for weeks.',
};
const seconds = (ms: number) => `${Number((ms / 1000).toFixed(1))} second${ms === 1000 ? '' : 's'}`;
const listed = (names: string[], last = 'and') => (names.length > 1 ? `${names.slice(0, -1).join(', ')} ${last} ${names[names.length - 1]}` : names[0]);
/** The job systems whose boards Sobot reads, as a phrase: "Greenhouse, Lever, Ashby or Workable". */
export const boardSites = (last: 'and' | 'or' = 'or') => listed(BOARD_SITES.map(siteName), last);
/** What a pace means, in one line: the wait between two requests to each site (sites with the same wait named together), and when to choose it. */
export function paceLine(pace: FeedPace): string {
  const p = pace in PACE_WHEN ? pace : 'gentle';
  const byGap = new Map<number, string[]>();
  for (const a of BOARD_SITES) byGap.set(gapFor(a, p), [...(byGap.get(gapFor(a, p)) ?? []), SITE[a]]);
  return `One request every ${[...byGap].map(([gap, names]) => `${seconds(gap)} to ${listed(names)}`).join(', ')}. ${PACE_WHEN[p]}`;
}

/** What is going on with one board: what went wrong and what Sobot does next, or how often it is read. */
export function boardLine(b: BoardRow, now: number): string {
  const site = SITE[b.ats];
  if (b.why === 'stopped') return 'You stopped it. Sobot does not read it.';
  if (b.why === 'gone') return `${site} says this board does not exist any more, so Sobot stopped reading it. If the company moved its jobs, add its new board below.`;
  if (b.why === 'reposts') return 'It reposts the jobs of other employers, so Sobot does not read it.';
  if (b.why === 'large') return `It lists ${b.open === undefined ? 'more jobs' : `${count(b.open, 'job')}, more`} than your startup size limit, so nothing is saved from it. Sobot looks again ${EVERY.parked}.`;
  if (b.tier === 'off') return 'Sobot does not read it.';
  const next = !b.dueAt ? 'later' : b.dueAt <= now ? 'in the next round' : `at ${clock(b.dueAt, now)}`;
  if (b.goneAt) return `${site} said this board was not found. Sobot asks once more ${next} and then stops reading it.`;
  if (b.fails > 0) return `${sentence(b.error) || 'The last read failed.'} ${b.fails > 1 ? `${num(b.fails)} reads in a row have failed. ` : ''}Sobot tries again ${next}.`;
  // No time for a next read means the board is left alone, which is what switching the public list off does to its boards.
  if (!b.dueAt) return `Sobot is not reading it now.${b.origin === 'directory' && !b.pinned ? ' Boards from the public list are read only while that list is switched on.' : ''}`;
  if (b.tier === 'new' || !b.okAt) return 'Waiting for its first read.';
  return `Read ${EVERY[b.tier]}. ${b.open === undefined ? '' : `${count(b.open, 'open job')}. `}Last read ${span(now - b.okAt)} ago.`;
}

/**
 * The board a job is on, as `${site}:${board name in lower case}`, from its links and else from its keys.
 * Lets the Companies page count a board's jobs by the board, not by a company name that may be spelled another way.
 */
export function boardOfJob(j: Pick<Job, 'id' | 'url' | 'applyUrl' | 'keys'>): string | undefined {
  for (const link of [j.applyUrl, j.url]) {
    const r = link ? parseAtsUrl(link) : undefined;
    if (r?.token && r.ats in SITE) return `${r.ats}:${r.token.toLowerCase()}`;
  }
  for (const k of [j.id, ...(j.keys ?? [])]) {
    // Keys of every profile but the first start with the profile's id and "~".
    const m = k.replace(/^[^:~]*~/, '').match(BOARD_OF_KEY);
    // "workable:j:CODE" is what a short Workable link was once saved under: its "j" is not a board.
    if (m && !(m[1] === 'workable' && m[2] === 'j')) return `${m[1]}:${m[2]}`;
  }
  return undefined;
}
