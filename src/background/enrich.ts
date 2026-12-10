import { companyKey } from '../shared/ats';
import { boardsNamed, changeBoard, db } from '../shared/db';
import { nextDue } from '../shared/feed';
import { isLogoPage, logoPage, pageLogo } from '../shared/logo';
import { YC, ycPatch, ycRows, ycStartup, type YcRows } from '../shared/yc';
import type { Job } from '../shared/types';

/**
 * Company logos and startup facts for the jobs Sobot keeps.
 * - The public list of Y Combinator companies, downloaded once a week: size, batch, website and logo by company name.
 * - The company's own job board page (Greenhouse, Lever, Ashby), read once per company for the logo it shows there.
 * It runs after new jobs came in, a few pages a minute. A page that does not answer is left alone for a month.
 */
const ROWS = 'yc:rows';
const STATE = 'yc:state';
/** Set when a job was created; taken away when every job was looked at. */
export const FRESH = 'enrich:fresh';
const PAGES = 'logo:pages';
/** Page host -> not before this time. */
const STOPS = 'logo:stops';
const PAGES_A_ROUND = 5;
const AGAIN_MS = 30 * 24 * 60 * 60_000;

interface YcState {
  at?: number;
  triedAt?: number;
  etag?: string;
  count?: number;
}
type Pages = Record<string, { at: number; logo?: string }>;

const local = () => chrome.storage.local;

/** New jobs are waiting for their logo and facts. */
export const noteFreshJobs = () => local().set({ [FRESH]: true });

/** Download the list when it is due. True when a new copy was saved. */
async function refreshYc(now: number): Promise<boolean> {
  const st = ((await local().get(STATE))[STATE] as YcState | undefined) ?? {};
  // After a failed try, not before the next day.
  if (Math.max((st.at ?? 0) + YC.everyMs, (st.triedAt ?? 0) + 24 * 60 * 60_000) > now) return false;
  await local().set({ [STATE]: { ...st, triedAt: now } });
  const res = await fetch(YC.url, { credentials: 'omit', cache: 'no-store', headers: st.etag ? { 'If-None-Match': st.etag } : undefined, signal: AbortSignal.timeout(120_000) });
  if (res.status === 304) {
    await local().set({ [STATE]: { ...st, at: now, triedAt: now } });
    return false;
  }
  if (res.status !== 200) return false;
  const rows = ycRows(await res.json());
  const count = Object.keys(rows).length;
  // A page that is not the list must not wipe the copy Sobot has.
  if (count < 100) return false;
  await local().set({ [ROWS]: rows, [STATE]: { at: now, triedAt: now, etag: res.headers.get('etag') ?? undefined, count } });
  await markStartups(rows, now);
  return true;
}

/**
 * Tell the feed which boards belong to listed startups, so they are read as often as a board with a fitting job.
 * A board is found by the company's name, as a job site's card finds it; a name that fits several boards marks none.
 */
async function markStartups(rows: YcRows, now: number): Promise<void> {
  for (const row of Object.values(rows)) {
    if (!ycStartup(row)) continue;
    const key = companyKey(row.name);
    if (key.length < 4) continue;
    const found = await boardsNamed(key, 3);
    if (found.length !== 1 || found[0].startup) continue;
    await changeBoard(found[0].id, (b) => {
      if (!b || b.startup) return undefined;
      const next = { ...b, startup: true as const };
      // A board that waited a day between reads comes round within the quarter of an hour.
      if (b.tier === 'cold') return { ...next, tier: 'warm' as const, dueAt: Math.min(b.dueAt ?? Infinity, nextDue({ ats: b.ats, tier: 'warm', fails: b.fails }, now) ?? now) };
      return next;
    });
  }
}

/**
 * The logo a company shows on its own job board page. Nothing when the page does not answer or shows none.
 * `refused`: the site said no or showed a check for robots. Its pages are then left alone for a day; nothing is tried again or worked around.
 */
async function readLogo(url: string): Promise<{ logo?: string; refused?: boolean }> {
  try {
    const res = await fetch(url, { credentials: 'omit', redirect: 'follow', signal: AbortSignal.timeout(20_000) });
    if (res.status === 403 || res.status === 429 || res.headers.get('cf-mitigated')) return { refused: true };
    if (res.status !== 200 || !/html/i.test(res.headers.get('content-type') ?? '')) return {};
    return { logo: pageLogo((await res.text()).slice(0, 2_000_000)) };
  } catch {
    return {};
  }
}

/** Keep what was read, together with what another reader saved in the meantime. */
async function savePages(pages: Pages, stops: Record<string, number>): Promise<void> {
  const now = await local().get([PAGES, STOPS]);
  await local().set({ [PAGES]: { ...(now[PAGES] as Pages | undefined), ...pages }, [STOPS]: { ...(now[STOPS] as Record<string, number> | undefined), ...stops } });
}

/**
 * Logos for companies the person is looking at (the All postings page names their board pages).
 * The same rules as the round: a page is read once, a few at a time, and a site that refuses is left alone for a day.
 * Returns how many pages were read.
 */
export async function wantLogos(urls: string[]): Promise<number> {
  return navigator.locks.request('sobot-logos', async () => {
    const now = Date.now();
    const got = await local().get([PAGES, STOPS]);
    const pages = (got[PAGES] as Pages | undefined) ?? {};
    const stops = (got[STOPS] as Record<string, number> | undefined) ?? {};
    const mine: Pages = {};
    let read = 0;
    for (const page of [...new Set(urls)].slice(0, 100)) {
      if (read >= 12) break;
      if (typeof page !== 'string' || !isLogoPage(page)) continue;
      const known = pages[page];
      if (known?.logo || (known && known.at + AGAIN_MS > now)) continue;
      const host = new URL(page).hostname;
      if ((stops[host] ?? 0) > now) continue;
      read++;
      const { logo, refused } = await readLogo(page);
      if (refused) {
        stops[host] = now + 24 * 60 * 60_000;
        continue;
      }
      mine[page] = { at: now, ...(logo ? { logo } : {}) };
      await new Promise((r) => setTimeout(r, 500));
    }
    if (read) await savePages(mine, stops);
    return read;
  });
}

/** One round: the list when it is due, then every job that lacks a logo or facts. Called once a minute; does nothing when nothing is new. */
export async function enrichTick(): Promise<void> {
  const now = Date.now();
  const listed = await refreshYc(now).catch(() => false);
  const got = await local().get([FRESH, ROWS, PAGES, STOPS]);
  if (!listed && !got[FRESH]) return;
  const rows = (got[ROWS] as YcRows | undefined) ?? {};
  const pages = (got[PAGES] as Pages | undefined) ?? {};
  const stops = (got[STOPS] as Record<string, number> | undefined) ?? {};
  // Taken away before the jobs are read: a job that arrives during the round sets it again.
  await local().remove(FRESH);

  const d = await db();
  const jobs = await d.getAll('jobs');
  const change = new Map<string, Partial<Job>>();
  const want = new Map<string, string[]>();
  for (const j of jobs) {
    const patch: Partial<Job> = { ...ycPatch(j, rows) };
    if (!j.logo && !patch.logo) {
      const page = logoPage(j);
      const known = page ? pages[page] : undefined;
      if (known?.logo) patch.logo = known.logo;
      else if (page && !(known && known.at + AGAIN_MS > now)) want.set(page, [...(want.get(page) ?? []), j.id]);
    }
    if (Object.keys(patch).length) change.set(j.id, patch);
  }

  let read = 0;
  let waiting = 0;
  for (const [page, ids] of want) {
    const host = new URL(page).hostname;
    if ((stops[host] ?? 0) > now) continue;
    if (read >= PAGES_A_ROUND) {
      waiting++;
      continue;
    }
    read++;
    const { logo, refused } = await readLogo(page);
    if (refused) {
      stops[host] = now + 24 * 60 * 60_000;
      continue;
    }
    pages[page] = { at: now, ...(logo ? { logo } : {}) };
    if (logo) for (const id of ids) change.set(id, { ...change.get(id), logo });
    await new Promise((r) => setTimeout(r, 800));
  }
  if (read) await savePages(pages, stops);
  // More companies than one round reads: go on next minute.
  if (waiting) await noteFreshJobs();

  for (const [id, patch] of change) {
    const tx = d.transaction('jobs', 'readwrite');
    const cur = await tx.store.get(id);
    // Only gaps are filled, and only if they are still gaps.
    if (cur) {
      const next: Job = { ...cur };
      if (!cur.logo && patch.logo) next.logo = patch.logo;
      if (!cur.companyDomain && patch.companyDomain) next.companyDomain = patch.companyDomain;
      if (patch.companyInfo) next.companyInfo = { ...patch.companyInfo, ...Object.fromEntries(Object.entries(cur.companyInfo ?? {}).filter(([, v]) => v !== undefined && v !== '')) };
      await tx.store.put(next);
    }
    await tx.done;
  }
}
