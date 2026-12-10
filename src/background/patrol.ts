import { logEvent } from '../shared/db';
import { PATROL, inHours, patrolAfter, patrolBegin, patrolPick, patrolResume, visitDone, visitOutcome, type PatrolSite, type PatrolState, type Visit } from '../shared/patrol';
import { READERS, READER_IDS, isReader, type ReaderId } from '../shared/readers';
import { getSettings } from '../shared/settings';
import { AUTO_TAB } from './jobrightTab';
import { notify } from './notify';
import { getQueue } from './queue';
import { syncReaders } from './readers';

/**
 * Opens the person's saved searches on job sites by itself, one background tab at a time, so the reader of that site
 * (`content/sites`) can look at the list; then closes the tab. All it does to a site is open that one address, the way a bookmark
 * would. What a visit means and when the next is due is decided in `shared/patrol.ts`.
 * A sign-in page, a check for robots or an unknown page stops the site for a day: nothing here answers, clicks or retries.
 */

const key = (id: ReaderId) => `patrol:${id}`;
/** The visit that is under way, if any: kept where it survives a worker stop but not a browser restart, like the tab itself. */
const VISIT = 'patrolVisit';
const LOCK = 'sobot-patrol';

type Under = Visit & { firstCardsAt?: number };

export async function patrolState(id: ReaderId): Promise<PatrolState> {
  return ((await chrome.storage.local.get(key(id)))[key(id)] as PatrolState | undefined) ?? {};
}
const save = (id: ReaderId, st: PatrolState) => chrome.storage.local.set({ [key(id)]: st });
const visit = async () => (await chrome.storage.session.get(VISIT))[VISIT] as Under | undefined;

/** Why no page may be opened right now, whatever the site. Nothing when one may. */
async function held(): Promise<string | undefined> {
  if (navigator.onLine === false) return 'This computer is offline.';
  const q = await getQueue();
  // One thing at a time in the browser: a form being filled, or Jobright being read, goes first.
  // Between two applications the queue only waits, sometimes for many minutes: a page opened then is in nobody's way.
  if (q.jobId) return 'Sobot is filling an application form. It opens no other page until that is done.';
  if ((await chrome.storage.session.get(AUTO_TAB))[AUTO_TAB] !== undefined) return 'Sobot is reading Jobright in its own tab. It opens one page at a time.';
  return undefined;
}

/** The sites that are switched on in every way: the reader, the patrol, Chrome's permission, and at least one saved search. */
async function sites(): Promise<PatrolSite[]> {
  const s = await getSettings();
  const out: PatrolSite[] = [];
  for (const id of READER_IDS) {
    const urls = s.patrolUrls?.[id] ?? [];
    if (!(s.readers ?? []).includes(id) || !(s.patrolSites ?? []).includes(id) || !urls.length) continue;
    if (!(await chrome.permissions.contains({ origins: READERS[id].origins }))) continue;
    out.push({ id, st: await patrolState(id), urls });
  }
  return out;
}

/** Close the visit: the tab goes, and the site's state says what the page was. Runs under the lock. */
async function conclude(v: Under): Promise<void> {
  const tab = await chrome.tabs.get(v.tabId).catch(() => undefined);
  const outcome = visitOutcome(v, !!tab, tab?.url);
  if (tab) await chrome.tabs.remove(v.tabId).catch(() => {});
  await chrome.storage.session.remove(VISIT);
  const before = await patrolState(v.id);
  const { st, tell } = patrolAfter(v.id, before, outcome, Date.now());
  await save(v.id, st);
  if (tell) {
    await logEvent('warn', st.error ?? `${READERS[v.id].name} is stopped.`);
    notify(`Sobot stopped opening ${READERS[v.id].name}`, st.error ?? '');
  } else if (outcome === 'silent' && !before.fails) await logEvent('warn', st.error ?? '');
}

/** Look at the visit under way and close it when it is over. */
async function settle(): Promise<void> {
  await navigator.locks.request(LOCK, async () => {
    const v = await visit();
    if (v && visitDone(v, Date.now(), v.firstCardsAt)) await conclude(v);
  });
}

/** Open one saved search. Runs under the lock, with no visit under way. */
async function open(id: ReaderId, url: string, st: PatrolState, urls: number): Promise<void> {
  // The reader must be in place before the page loads, or the page says nothing.
  await syncReaders();
  const now = Date.now();
  await save(id, patrolBegin(id, st, urls, now));
  // Never in front: the person's own tab keeps the screen.
  const tab = await chrome.tabs.create({ url, active: false });
  if (tab.id === undefined) return;
  await chrome.storage.session.set({ [VISIT]: { id, tabId: tab.id, url, at: now, cards: 0, looked: false } satisfies Under });
  // The timer below closes it on time while the worker lives; the next minute's tick does when Chrome stopped the worker.
  setTimeout(() => void settle().catch(() => {}), PATROL.waitMs + 500);
}

/** The timer's part: close a visit that is over, or open the one page that is due. Never both in one tick, never two tabs. */
export async function patrolTick(): Promise<void> {
  await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    const now = Date.now();
    const v = await visit();
    if (v) {
      if (visitDone(v, now, v.firstCardsAt)) await conclude(v);
      return;
    }
    if (!(await getSettings()).feedOn || !inHours(now) || (await held())) return;
    const all = await sites();
    const pick = patrolPick(all, now);
    if (!pick) return;
    const site = all.find((x) => x.id === pick.id)!;
    await open(pick.id, pick.url, site.st, site.urls.length);
  });
}

/** What the reader in a tab said. Only the tab the patrol opened counts; every other tab is the person's own. */
export async function patrolSaw(tabId: number | undefined, site: string, saw: { cards?: number; wall?: 'sign-in' | 'check' }): Promise<void> {
  if (tabId === undefined) return;
  let linger = false;
  await navigator.locks.request(LOCK, async () => {
    const v = await visit();
    if (!v || v.tabId !== tabId || v.id !== site) return;
    const next: Under = { ...v, looked: true, cards: v.cards + (saw.cards ?? 0) };
    if (saw.wall) next.wall = saw.wall;
    if (next.cards > 0 && next.firstCardsAt === undefined) {
      next.firstCardsAt = Date.now();
      linger = true;
    }
    await chrome.storage.session.set({ [VISIT]: next });
    // A wall ends the visit at once: the page is closed, not looked at any longer.
    if (next.wall) await conclude(next);
  });
  if (linger) setTimeout(() => void settle().catch(() => {}), PATROL.lingerMs + 200);
}

/** A tab was closed: when it was the patrol's, the visit ends with what was seen until then. */
export async function patrolTabClosed(tabId: number): Promise<void> {
  const v = await visit();
  if (!v || v.tabId !== tabId) return;
  await navigator.locks.request(LOCK, async () => {
    const cur = await visit();
    if (cur && cur.tabId === tabId) await conclude(cur);
  });
}

/**
 * The person's button: open the site's next saved search now, whatever the hour and whether or not it is due.
 * Not while the site is stopped, a form is being filled or another page is open. Waits until the visit is over.
 */
export async function patrolNow(id: string): Promise<void> {
  if (!isReader(id)) throw new Error('Sobot does not know this job site.');
  const name = READERS[id].name;
  const why = await navigator.locks.request(LOCK, async () => {
    if (await visit()) return 'Sobot has another page open right now. Try again in a minute.';
    const stop = await held();
    if (stop) return stop;
    const site = (await sites()).find((x) => x.id === id);
    if (!site) return `Switch on ${name} and its "open by itself" switch, and save a search first.`;
    if ((site.st.pausedUntil ?? 0) > Date.now()) return `${name} is stopped. Press "Try again" first if the reason is gone.`;
    await open(id, site.urls[(site.st.turn ?? 0) % site.urls.length], site.st, site.urls.length);
    return undefined;
  });
  if (why) throw new Error(why);
  for (const end = Date.now() + PATROL.waitMs + 5000; Date.now() < end; ) {
    await new Promise((r) => setTimeout(r, 500));
    if (!(await visit())) return;
    await settle();
  }
}

/** The person's "Try again": the site's stop ends, and it is opened at its next turn. */
export async function patrolAgain(id: string): Promise<void> {
  if (!isReader(id)) throw new Error('Sobot does not know this job site.');
  await navigator.locks.request(LOCK, async () => save(id, patrolResume(await patrolState(id), Date.now())));
}
