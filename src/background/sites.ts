import { logEvent } from '../shared/db';
import { isBacklog, keepAtBaseline, retryAfterMs } from '../shared/feed';
import { getSettings, listProfiles } from '../shared/settings';
import { SITES, SITE_FEED, SITE_IDS, isNews, isSite, siteAfter, siteDue, siteOutcome, withSeen, type SiteId, type SiteItem, type SiteState } from '../shared/sites';
import { misfit } from '../shared/target';
import type { Settings, SourceStat } from '../shared/types';
import { upsertJob } from './discovery';
import { notify } from './notify';
import { countSource, sightOne, type Sighted } from './sightings';

/**
 * The public feeds of job sites (see `shared/sites.ts` for the table). Each feed that is switched on is read on its own interval,
 * one request at a time, without cookies. What it shows goes two ways: the company's own board is read early when Sobot knows one,
 * and otherwise a fitting job is kept for the person to apply to on the site, with the site named as the source.
 * A feed that refuses or shows a check for robots is left alone for a day; Sobot never tries to get around it.
 */

const key = (id: SiteId) => `site:${id}`;
const LOCK = 'sobot-sites';
/** One tick does not work longer than this, so it ends before the next. */
const WINDOW = 40_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

async function load(id: SiteId): Promise<SiteState> {
  return ((await chrome.storage.local.get(key(id)))[key(id)] as SiteState | undefined) ?? { ids: [] };
}
const save = (id: SiteId, st: SiteState) => chrome.storage.local.set({ [key(id)]: st });

export type People = { profileId: string; settings: Settings }[];

/**
 * The fresh cards of one read: boards learned or read early, and fitting jobs of companies without a board kept for each profile.
 * `id`: the site they come from, a feed or a site read in the person's own tab. Returns what came of each card, in the same order.
 */
export async function takeItems(id: string, fresh: SiteItem[], first: boolean, people: People, reading: boolean): Promise<Sighted[]> {
  const done: SourceStat['today'] = { cards: 0, learned: 0, nudged: 0, kept: 0 };
  const out: Sighted[] = [];
  const now = Date.now();
  for (const i of fresh) {
    const job = { title: i.title, location: i.location, remote: i.remote, description: i.description };
    const wants = people.filter((p) => !misfit(job, p.settings));
    // Old cards teach a board from their link, but are no reason to read one early.
    const seen = await sightOne({ key: i.key, company: i.company, title: i.title, url: i.url, links: i.links, location: i.location, postedAt: i.postedAt, fits: wants.length > 0 && isNews(i, first, now) }, reading);
    out.push(seen);
    done.cards++;
    // How old the job was when this source showed it: what the Sources page calls the source's lateness.
    const age = i.postedAt === undefined ? -1 : now - i.postedAt;
    if (!first && age >= 0 && age <= SITE_FEED.lateMaxMs) {
      done.dated = (done.dated ?? 0) + 1;
      done.lateMs = (done.lateMs ?? 0) + age;
    }
    if (seen.did === 'learned') done.learned++;
    if (seen.did === 'nudged') done.nudged += Math.max(1, seen.boards.length);
    // The company's own board is where its jobs come from, when Sobot reads one.
    if (seen.known) continue;
    let made = false;
    for (const p of wants) {
      // A first read brings weeks of old cards: only the recent ones are kept, as on a board's first read.
      if (first && !keepAtBaseline(i, false, p.settings.feedMaxAgeDays, now)) continue;
      const { created } = await upsertJob(
        {
          profileId: p.profileId,
          source: 'site',
          via: id,
          ats: 'other',
          title: i.title,
          company: i.company,
          location: i.location,
          remote: i.remote,
          url: i.url,
          applyUrl: i.url,
          description: i.description,
          salary: i.salary,
          logo: i.logo,
          postedAt: i.postedAt,
          // The date a job site shows is not the employer's own.
          ...(i.postedAt ? { postedKind: 'feed' as const } : {}),
          ...(isBacklog(i, first, now) ? { backlog: true } : {}),
        },
        [`${id}:${i.key}`],
      );
      made ||= created;
    }
    if (made) done.kept = (done.kept ?? 0) + 1;
  }
  if (done.cards) await countSource(id, done);
  return out;
}

/** One read of one feed: its requests, what they brought, and the feed's state afterwards. */
async function readSite(id: SiteId, people: People, reading: boolean): Promise<SiteState> {
  const feed = SITES[id];
  let st = await load(id);
  const first = st.at === undefined;
  const begun = Date.now();
  // Written before anything is asked: a worker that Chrome stops in the middle must not find the feed due at once when it starts again.
  await save(id, { ...st, nextAt: begun + feed.everyMs });
  const known = new Set(st.ids);
  const fresh: SiteItem[] = [];
  let after: SiteState | undefined;
  for (let step = 0; step < feed.steps && !after; step++) {
    if (step) await sleep(SITE_FEED.gapMs);
    const url = feed.url(st, Date.now());
    let got: Parameters<typeof siteOutcome>[0] = { status: 0 };
    let retry: string | null = null;
    let tag: string | undefined;
    let why: string | undefined;
    // "Not changed" is only asked of a feed that is one request: a later page has no tag of its own.
    const etag = feed.steps === 1 ? st.etag : undefined;
    try {
      const res = await fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'follow', headers: { Accept: feed.kind === 'xml' ? 'application/rss+xml, application/xml, text/xml' : 'application/json', ...(etag ? { 'If-None-Match': etag } : {}) }, signal: AbortSignal.timeout(SITE_FEED.timeoutMs) });
      const text = res.status === 200 ? await res.text() : undefined;
      if (text === undefined) void res.body?.cancel().catch(() => {});
      got = { status: res.status, type: res.headers.get('content-type'), challenge: res.headers.get('cf-mitigated')?.toLowerCase() === 'challenge', text, moved: !!res.url && hostOf(res.url) !== hostOf(url) };
      retry = res.headers.get('retry-after');
      tag = res.headers.get('etag') ?? undefined;
    } catch (e) {
      why = (e as Error)?.name === 'TimeoutError' ? 'it took too long to answer' : 'no connection';
    }
    let { outcome, body } = siteOutcome(got, feed.kind);
    const now = Date.now();
    if (outcome === 'ok') {
      try {
        const r = feed.take(body, st, now, (k) => known.has(k));
        for (const i of r.items) {
          if (known.has(i.key)) continue;
          known.add(i.key);
          fresh.push(i);
        }
        st = { ...st, ...r.patch };
        if (feed.steps === 1 && tag) st.etag = tag;
        if (r.more && step + 1 < feed.steps) continue;
      } catch (e) {
        // The site answered, but not with its feed as Sobot knows it.
        outcome = 'failed';
        why = (e as Error).message;
      }
    }
    if (outcome === 'failed' && !why && got.status === 200) why = 'the answer is not the feed';
    after = siteAfter(st, feed, outcome, now, { status: got.status || undefined, retryAfterMs: retryAfterMs(retry, now), why });
    if (outcome === 'throttled' || outcome === 'blocked') {
      await logEvent('warn', after.error ?? `${feed.name} is paused.`);
      if (outcome === 'blocked') notify(`${feed.name} is paused`, after.error ?? '');
    } else if (outcome !== 'ok' && outcome !== 'same' && (st.fails ?? 0) === 0) {
      // Said once, when it starts failing; the Companies page shows it for as long as it lasts.
      await logEvent('warn', after.error ?? `The feed of ${feed.name} could not be read.`);
    }
  }
  // The cards first, then the state: a worker stopped in between sees the same cards again, and nothing is saved or moved twice for them.
  await takeItems(id, fresh, first, people, reading);
  // A read that ran out of pages ends as a good one.
  const end = withSeen({ ...(after ?? siteAfter(st, feed, 'ok', Date.now())), cursor: undefined }, fresh.map((i) => i.key));
  delete end.cursor;
  await save(id, end);
  return end;
}

/**
 * The timer's part for job sites: every feed that is switched on and due is read, one after the other.
 * `only`: read this one now, due or not (the "Read now" button), but never while its pause runs.
 */
export async function sitesTick(only?: SiteId): Promise<void> {
  const s = await getSettings();
  // The feeds follow the same main switch as the company boards.
  if (!s.feedOn && !only) return;
  if (navigator.onLine === false) return;
  const run = async () => {
    const until = Date.now() + WINDOW;
    const profiles = await listProfiles();
    const people = await Promise.all(profiles.map(async (p) => ({ profileId: p.id, settings: await getSettings(p.id) })));
    for (const id of only ? [only] : SITE_IDS.filter((x) => (s.sites ?? []).includes(x))) {
      if (Date.now() >= until) break;
      const st = await load(id);
      if (only ? (st.pausedUntil ?? 0) > Date.now() : !siteDue(st, Date.now())) continue;
      await readSite(id, people, s.feedOn).catch((e) => console.error('[sobot] site feed', id, e));
    }
  };
  // The button waits its turn; the timer skips a tick that would overlap.
  await (only ? navigator.locks.request(LOCK, run) : navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => (lock ? run() : undefined)));
}

export interface SiteRow {
  id: SiteId;
  on: boolean;
  state: Pick<SiteState, 'at' | 'nextAt' | 'pausedUntil' | 'error'>;
}

/** Every feed with its switch and what its last read came to, for the page. */
export async function sitesStatus(): Promise<SiteRow[]> {
  const on = (await getSettings()).sites ?? [];
  const got = await chrome.storage.local.get(SITE_IDS.map(key));
  return SITE_IDS.map((id) => {
    const st = (got[key(id)] as SiteState | undefined) ?? { ids: [] };
    return { id, on: on.includes(id), state: { at: st.at, nextAt: st.nextAt, pausedUntil: st.pausedUntil, error: st.error } };
  });
}

/** Read one feed now. Says what the page should show when it could not be read. */
export async function readSiteNow(id: string): Promise<SiteRow[]> {
  if (!isSite(id)) throw new Error('Sobot does not know this job site.');
  await sitesTick(id);
  return sitesStatus();
}
