import { knownSightings, putSightings } from '../shared/db';
import { CARDS_MAX, READERS, READER_IDS, cardItem, cleanCards, isReader, readerFor, tooOld, type ReaderId, type ReaderState } from '../shared/readers';
import { getActiveProfileId, getSettings, scopedId } from '../shared/settings';
import type { PatrolState } from '../shared/patrol';
import type { Sighting } from '../shared/types';
import { takeItems } from './sites';

/**
 * Job sites read in the person's own tabs (see `shared/readers.ts` for the table). The page script only looks and hands over
 * the cards it sees; here they are checked, counted once per profile, and treated like any other site's cards: the company's own
 * board is read early when Sobot knows one, and otherwise a fitting job is kept for the person to apply to on the site.
 * Nothing in this file asks a job site for anything or opens a page.
 */

const key = (id: ReaderId) => `reader:${id}`;
const script = (id: ReaderId) => `reader-${id}`;
const LOCK = 'sobot-readers';

async function load(id: ReaderId): Promise<ReaderState> {
  return ((await chrome.storage.local.get(key(id)))[key(id)] as ReaderState | undefined) ?? {};
}
const save = (id: ReaderId, st: ReaderState) => chrome.storage.local.set({ [key(id)]: st });

/** Is this message from a page the named reader may read, with that reader switched on? */
async function mine(site: string, tabUrl: string | undefined): Promise<{ id: ReaderId; profileId: string } | undefined> {
  if (!isReader(site) || readerFor(tabUrl) !== site) return undefined;
  const profileId = await getActiveProfileId();
  if (!((await getSettings(profileId)).readers ?? []).includes(site)) return undefined;
  return { id: site, profileId };
}

/**
 * Cards a reader saw. Says how many were new (`took`) and how many the page showed (`seen`);
 * `heard` is false when the message was not from a page this reader may read.
 */
export async function takeCards(site: string, raw: unknown, tabUrl: string | undefined): Promise<{ took: number; seen: number; heard: boolean }> {
  const who = await mine(site, tabUrl);
  if (!who) return { took: 0, seen: 0, heard: false };
  const { id, profileId } = who;
  const cards = cleanCards(raw, id).slice(0, CARDS_MAX);
  // A page without cards: the reader looked and found no list (yet).
  if (!cards.length) return { took: 0, seen: 0, heard: true };
  // One page at a time: two tabs showing the same list must not both find a card new.
  return navigator.locks.request(LOCK, async () => {
    const now = Date.now();
    const s = await getSettings(profileId);
    const idOf = (k: string) => scopedId(profileId, `${id}:${k}`);
    const known = await knownSightings(cards.map((c) => idOf(c.key)));
    const fresh = cards.filter((c) => !known.has(idOf(c.key)));
    // A card posted long ago is remembered, so it is not looked at again, but it is no news about its company and no job to keep.
    const news = fresh.filter((c) => !tooOld(c, s.feedMaxAgeDays));
    const did = await takeItems(id, news.map((c) => cardItem(c, now)), false, [{ profileId, settings: s }], s.feedOn);
    const rows: Sighting[] = fresh.map((c) => {
      const d = did[news.indexOf(c)];
      const row: Sighting = { id: idOf(c.key), profileId, site: id, key: c.key, company: c.company, title: c.title, url: c.url, at: now, did: d?.did ?? 'none' };
      if (c.location) row.location = c.location;
      if (d?.boards.length) row.boards = d.boards;
      return row;
    });
    // After the cards: a worker stopped in between sees them again, and neither a job nor a board's turn is doubled by that.
    await putSightings(rows);
    await save(id, { at: now });
    return { took: fresh.length, seen: cards.length, heard: true };
  });
}

/** A reader met a sign-in wall or a check for robots. It is only written down: the person is looking at that page themselves. */
export async function takeWall(site: string, wall: unknown, tabUrl: string | undefined): Promise<boolean> {
  const who = await mine(site, tabUrl);
  if (!who || (wall !== 'sign-in' && wall !== 'check')) return false;
  await save(who.id, { ...(await load(who.id)), wall, wallAt: Date.now() });
  return true;
}

/**
 * Start or stop each reader to fit its switch and what Chrome allows. A reader runs only where the person switched it on
 * and Chrome granted the site; taking either away stops it on the next page that loads.
 */
export async function syncReaders(): Promise<void> {
  const on = (await getSettings()).readers ?? [];
  await navigator.locks.request(`${LOCK}:sync`, async () => {
    const have = new Set((await chrome.scripting.getRegisteredContentScripts()).map((r) => r.id));
    for (const id of READER_IDS) {
      const r = READERS[id];
      const want = on.includes(id) && (await chrome.permissions.contains({ origins: r.origins }));
      if (want && !have.has(script(id))) await chrome.scripting.registerContentScripts([{ id: script(id), js: ['content-sites.js'], matches: r.matches, runAt: 'document_idle', persistAcrossSessions: true }]);
      if (!want && have.has(script(id))) await chrome.scripting.unregisterContentScripts({ ids: [script(id)] });
    }
  });
}

export interface ReaderRow {
  id: ReaderId;
  /** The person's switch. */
  on: boolean;
  /** Chrome allows the site. */
  allowed: boolean;
  state: ReaderState;
  /** Opening the person's saved searches by itself: its switch, the searches, and how it went. */
  patrol: { on: boolean; urls: string[]; state: PatrolState };
}

/** Every reader with its switch, Chrome's permission and what it last saw, for the page. */
export async function readersStatus(): Promise<ReaderRow[]> {
  const s = await getSettings();
  const on = s.readers ?? [];
  const keys = READER_IDS.flatMap((id) => [key(id), `patrol:${id}`]);
  const got = await chrome.storage.local.get(keys);
  return Promise.all(
    READER_IDS.map(async (id) => ({
      id,
      on: on.includes(id),
      allowed: await chrome.permissions.contains({ origins: READERS[id].origins }),
      state: (got[key(id)] as ReaderState | undefined) ?? {},
      patrol: { on: (s.patrolSites ?? []).includes(id), urls: s.patrolUrls?.[id] ?? [], state: (got[`patrol:${id}`] as PatrolState | undefined) ?? {} },
    })),
  );
}
