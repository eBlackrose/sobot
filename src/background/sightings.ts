import { boardsNamed, changeBoard, getBoard, knownSightings, putSightings } from '../shared/db';
import { scopedId, getSettings } from '../shared/settings';
import { NUDGE, addSource, namedBoards, nudgeRow, sightAsk, sightKey, type Sight } from '../shared/sightings';
import type { Sighting, SourceStat } from '../shared/types';
import { learnBoard } from './feed';

/**
 * What job sites show goes in here, whatever the site: Jobright's cards today, other sites later.
 * A card whose link names a company's own board teaches Sobot that board; a card that only names the company moves a board known
 * under that name ahead of its turn. Nothing is asked of any site here: the feed does the reading, at its own pace.
 */

/** Counters per source, for the Job boards card (read in feed.ts). */
const SOURCES = 'feed:sources';

/** Move one board ahead of its turn, if `nudgeRow` allows. Says whether it moved. `postedAt`: when the job that named it was posted. */
export async function nudgeBoard(id: string, postedAt?: number): Promise<boolean> {
  const now = Date.now();
  let moved = false;
  await changeBoard(id, (b) => {
    const next = b && nudgeRow(b, now, postedAt);
    moved = !!next;
    return next;
  });
  return moved;
}

/** What one card led to. `known`: Sobot has a board for its company (learned now, or known before), so the company's own board is where its jobs come from. */
export interface Sighted {
  did: Sighting['did'];
  boards: string[];
  known: boolean;
}

/**
 * One card: learn the board its link names, or move the boards known under its company's name ahead.
 * `reading`: company boards are being read at all; with reading switched off nothing is moved (it would only wait), but a board in a link is still learned.
 */
export async function sightOne(s: Sight, reading: boolean): Promise<Sighted> {
  const ask = sightAsk(s);
  const out: Sighted = { did: 'none', boards: [], known: false };
  if (ask.board) {
    out.known = true;
    out.boards.push(ask.board.id);
    if (await getBoard(ask.board.id)) {
      if (reading && (await nudgeBoard(ask.board.id, s.postedAt))) out.did = 'nudged';
    } else if (await learnBoard(ask.board.url, { name: s.company })) out.did = 'learned';
    else out.known = false;
    return out;
  }
  if (!ask.name) return out;
  const found = namedBoards(await boardsNamed(ask.name, NUDGE.maxBoards + 1));
  // A board that is not read (switched off, or from the public list while that is off) brings no jobs: the company counts as not known.
  out.known = found.some((b) => b.tier !== 'off' && b.dueAt !== undefined);
  if (s.fits === false || !reading) return out;
  for (const b of found) {
    if (!(await nudgeBoard(b.id, s.postedAt))) continue;
    out.did = 'nudged';
    out.boards.push(b.id);
  }
  return out;
}

/** Add one call's numbers to a source's counters. */
export async function countSource(site: string, add: SourceStat['today']): Promise<void> {
  // One writer at a time, so two sites reporting in the same moment do not lose each other's numbers.
  await navigator.locks.request(SOURCES, async () => {
    const all = ((await chrome.storage.local.get(SOURCES))[SOURCES] as Record<string, SourceStat> | undefined) ?? {};
    await chrome.storage.local.set({ [SOURCES]: { ...all, [site]: addSource(all[site], add, Date.now()) } });
  });
}

/**
 * Cards one site showed. `profileId`: whose browser they were seen in; those are remembered, so a card shown again tomorrow counts once.
 * Without it the caller hands over only what is new. Returns what came of them.
 */
export async function noteSightings(site: string, items: Sight[], profileId?: string): Promise<SourceStat['today']> {
  const done = { cards: 0, learned: 0, nudged: 0 };
  let fresh = items.filter((s) => s.company?.trim() && s.title?.trim());
  if (profileId) {
    const idOf = (s: Sight) => scopedId(profileId, `${site}:${sightKey(s)}`);
    const known = await knownSightings(fresh.map(idOf));
    const seen = new Set<string>();
    fresh = fresh.filter((s) => {
      const id = idOf(s);
      if (known.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }
  // What does not fit in one call stays unknown and comes again with the site's next read.
  fresh = fresh.slice(0, NUDGE.perCall);
  if (!fresh.length) return done;
  // With reading switched off no board is moved ahead: it would only wait. A board in a link is still learned, as from any job link.
  const reading = (await getSettings()).feedOn;
  const now = Date.now();
  const rows: Sighting[] = [];
  for (const s of fresh) {
    const { did, boards } = await sightOne(s, reading);
    done.cards++;
    if (did === 'learned') done.learned++;
    if (did === 'nudged') done.nudged += Math.max(1, boards.length);
    if (profileId) {
      const row: Sighting = { id: scopedId(profileId, `${site}:${sightKey(s)}`), profileId, site, key: sightKey(s), company: s.company.trim(), title: s.title.trim(), at: now, did };
      if (s.url) row.url = s.url;
      if (s.location) row.location = s.location;
      if (boards.length) row.boards = boards;
      rows.push(row);
    }
  }
  await putSightings(rows);
  await countSource(site, done);
  return done;
}
