import { db } from '../shared/db';
import { DIRECTORY, betterName, boardsFromCsv, directoryBoard, directoryDue, directoryError, switchBoard, type DirectoryRow, type DirectoryState } from '../shared/directory';
import { getSettings } from '../shared/settings';
import { withNames } from '../shared/sightings';
import type { BoardAts } from '../shared/types';

/**
 * The public lists of company boards: download them, add the boards Sobot does not know yet, and switch their reading on and off.
 * What a row becomes and what the switch does to a board is decided in shared/directory.ts.
 */
const KEY = 'feed:dir';
/** When the last download was started. Kept apart from `feed:dir`, which only ever describes a download that worked. */
const TRIED = 'feed:dirTried';

/** Is the list switch on at this moment? Asked each time it matters: the person may turn it off while a list is on its way. */
const listOn = async () => (await getSettings()).feedDirectory;

/** One list as boards, with its ETag. Undefined when the site says the list has not changed. */
async function download(ats: BoardAts, etag?: string): Promise<{ rows: DirectoryRow[]; etag?: string } | undefined> {
  let res: Response;
  let text = '';
  try {
    res = await fetch(DIRECTORY.csv(ats), { credentials: 'omit', cache: 'no-store', headers: etag ? { 'If-None-Match': etag } : undefined, signal: AbortSignal.timeout(60_000) });
    if (res.status === 200) text = await res.text();
  } catch {
    throw new Error(directoryError());
  }
  if (res.status === 304) return undefined;
  if (res.status !== 200) throw new Error(directoryError(res.status));
  const rows = boardsFromCsv(ats, text);
  // A page that is not the list (an error page, a changed file) must not pass for "no boards", and its ETag must not be kept.
  if (!rows.length) throw new Error(directoryError(200));
  return { rows, etag: res.headers.get('etag') ?? undefined };
}

/** Put one list into the boards store, in one transaction. Returns how many boards are new. */
async function addBoards(rows: DirectoryRow[], now: number): Promise<number> {
  const d = await db();
  // The last thing before the boards are written. Was the switch turned off during the download, the new boards get no time to be read
  // (setDirectory gives them one when it is turned on again); otherwise the whole list would be read with the switch off.
  const on = await listOn();
  const tx = d.transaction('boards', 'readwrite');
  const known = new Set(await tx.store.getAllKeys());
  let added = 0;
  // Nothing is awaited inside the loop: every read and write is queued at once, so the transaction cannot close half way through thousands of rows.
  const work: Promise<unknown>[] = [];
  for (const r of rows) {
    const b = directoryBoard(r, now, on);
    if (known.has(b.id)) {
      work.push(
        tx.store.get(b.id).then((old) => {
          const named = betterName(old, r.name);
          return named && tx.store.put(withNames(named));
        }),
      );
    } else {
      added++;
      work.push(tx.store.put(withNames(b)));
    }
  }
  await Promise.all([...work, tx.done]);
  return added;
}

/**
 * Download the public lists and add the boards Sobot does not know yet (origin 'directory', tier 'new', due now, empty lists).
 * A known board only gets a better name when its name is still its token. Reposters go in as tier 'parked', why 'reposts', without dueAt.
 * Not more often than DIRECTORY.everyMs unless force, and after a failed try not before the next day. Returns counts.
 * While the list switch (settings.feedDirectory) is off, only force downloads, and the boards it adds get no dueAt: nothing new is read until the switch is on.
 * State under chrome.storage.local 'feed:dir' as { at, etags, rows, counts }.
 */
export async function refreshDirectory(force?: boolean): Promise<{ added: number; rows: number }> {
  const now = Date.now();
  const got = await chrome.storage.local.get([KEY, TRIED]);
  const old = got[KEY] as DirectoryState | undefined;
  if (!force && !(directoryDue(old?.at, got[TRIED] as number | undefined, now) && (await listOn()))) return { added: 0, rows: old?.rows ?? 0 };
  // Written before the first request: if Chrome stops the worker half way, the next round does not start over at once.
  await chrome.storage.local.set({ [TRIED]: now });

  const next: DirectoryState = { at: now, etags: {}, rows: 0, counts: {} };
  let added = 0;
  let failure: unknown;
  for (const ats of DIRECTORY.sites) {
    try {
      const list = await download(ats, old?.etags?.[ats]);
      if (list) added += await addBoards(list.rows, now);
      const etag = list ? list.etag : old?.etags?.[ats];
      if (etag) next.etags[ats] = etag;
      next.counts[ats] = list ? list.rows.length : (old?.counts?.[ats] ?? 0);
    } catch (e) {
      // The other lists are still read: one missing file must not keep the rest away.
      failure ??= e;
    }
  }
  // The state is saved only when every list answered. Until then the old ETags stay, so a list whose boards are in is simply read again on the next try.
  if (failure) throw failure;
  next.rows = Object.values(next.counts).reduce((a, n) => a + n, 0);
  await chrome.storage.local.set({ [KEY]: next });
  return { added, rows: next.rows };
}

/**
 * The switch. on: make every directory board that is not off, not parked for reposting and has no dueAt due again, and download the lists (if due).
 * off: take dueAt away from every directory board that no profile follows, so none is read.
 * Call it after settings.feedDirectory is saved: the download asks the setting, not this argument.
 */
export async function setDirectory(on: boolean): Promise<void> {
  const now = Date.now();
  const tx = (await db()).transaction('boards', 'readwrite');
  // Queued at once, as in addBoards: a cursor that waits for every row holds the store for several seconds with the whole list in it.
  const work = (await tx.store.getAllKeys()).map((id) =>
    tx.store.get(id).then((b) => {
      const next = b && switchBoard(b, on, now);
      return next && tx.store.put(next);
    }),
  );
  await Promise.all([...work, tx.done]);
  // After the boards already known, so those are read again even when the download fails.
  if (on) await refreshDirectory();
}
