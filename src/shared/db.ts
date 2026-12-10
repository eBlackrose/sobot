import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { DEFAULT_PROFILE_ID, scopedId } from './settings';
import { keyedJob } from './ats';
import { BOARD_SITES } from './boards';
import { appliedFromJob, appliedRow, ledgerOf, maySubmit } from './ledger';
import { withNames } from './sightings';
import type { AnswerMemory, Applied, Board, BoardAts, Contact, Interview, Job, JobStatus, LogEvent, Outreach, Seen, Sighting, Tier, WatchCompany } from './types';

interface Schema extends DBSchema {
  jobs: { key: string; value: Job; indexes: { status: JobStatus; company: string; dup: string; keys: string; profile: string } };
  contacts: { key: string; value: Contact; indexes: { domain: string } };
  outreach: { key: string; value: Outreach; indexes: { status: string; jobId: string; contactId: string } };
  answers: { key: string; value: AnswerMemory };
  watch: { key: string; value: WatchCompany };
  interviews: { key: string; value: Interview; indexes: { jobId: string } };
  log: { key: number; value: LogEvent; indexes: { at: number } };
  /** Company job boards and what the feed knows about each. Not per profile: nothing personal is in it. */
  boards: { key: string; value: Board; indexes: { due: [string, string, number]; tier: string; names: string; nudge: [string, number] } };
  /** Every press of Submit, per profile. Kept when the job row goes: see ledger.ts. */
  applied: { key: string; value: Applied; indexes: { keys: string; dup: string; firm: string; at: number } };
  /**
   * Every posting the feed read, one light row each. Not per profile (it holds only what companies published) and not in the backup:
   * like the public list, it is read again.
   */
  postings: { key: string; value: Seen; indexes: { at: [number, string]; closed: number } };
  /** Job cards seen on job sites in the person's own browser, per profile, so a card counts once. */
  sightings: { key: string; value: Sighting; indexes: { at: number } };
}

/** Stores whose rows belong to one profile. */
const STORES = ['jobs', 'contacts', 'outreach', 'answers', 'watch', 'interviews', 'applied', 'sightings'] as const;

let dbp: Promise<IDBPDatabase<Schema>> | undefined;

const CHANGES = 'sobot-db';
let say: BroadcastChannel | undefined;

/** Tell every open Sobot page which stores were written, so the dashboard reads those again and nothing else. */
function changed(stores: string | Iterable<string>) {
  try {
    (say ??= new BroadcastChannel(CHANGES)).postMessage(typeof stores === 'string' ? [stores] : [...stores]);
  } catch {
    // Only the hint is lost: the dashboard reads everything again every 30 seconds anyway.
  }
}

/** Calls `fn` with the stores written anywhere in the extension, this page included. Returns the function that stops it. */
export function onDbChange(fn: (stores: string[]) => void): () => void {
  const ch = new BroadcastChannel(CHANGES);
  ch.onmessage = (e) => fn(e.data as string[]);
  return () => ch.close();
}

const WRITES = new Set<PropertyKey>(['put', 'add', 'delete', 'clear']);

/** The database, with every write announced once it is saved. Reads pass straight through. */
function announcing(d: IDBPDatabase<Schema>): IDBPDatabase<Schema> {
  return new Proxy(d, {
    get(t, prop) {
      const v = Reflect.get(t, prop) as unknown;
      if (typeof v !== 'function') return v;
      const call = v as (...a: unknown[]) => unknown;
      if (prop === 'transaction')
        return (stores: string | string[], mode?: IDBTransactionMode, ...rest: unknown[]) => {
          const tx = call.call(t, stores, mode, ...rest) as { done: Promise<void> };
          if (mode === 'readwrite')
            void tx.done.then(
              () => changed(stores),
              () => undefined,
            );
          return tx;
        };
      if (WRITES.has(prop))
        return async (store: string, ...a: unknown[]) => {
          const r = await call.call(t, store, ...a);
          changed(store);
          return r;
        };
      return call.bind(t);
    },
  });
}

export function db() {
  dbp ??= open().then(announcing);
  return dbp;
}

function open() {
  return openDB<Schema>('sobot', 6, {
    // A newer version of Sobot wants to change the database: let go of it, or that page waits for ever.
    blocking() {
      void dbp?.then((d) => d.close());
      dbp = undefined;
    },
    upgrade(d, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        const jobs = d.createObjectStore('jobs', { keyPath: 'id' });
        jobs.createIndex('status', 'status');
        jobs.createIndex('company', 'company');
        d.createObjectStore('contacts', { keyPath: 'id' }).createIndex('domain', 'domain');
        const o = d.createObjectStore('outreach', { keyPath: 'id' });
        o.createIndex('status', 'status');
        o.createIndex('jobId', 'jobId');
        o.createIndex('contactId', 'contactId');
        d.createObjectStore('answers', { keyPath: 'key' });
        d.createObjectStore('watch', { keyPath: 'id' });
        d.createObjectStore('log', { keyPath: 'id', autoIncrement: true }).createIndex('at', 'at');
      }
      if (oldVersion < 2) {
        d.createObjectStore('interviews', { keyPath: 'id' }).createIndex('jobId', 'jobId');
        // Rows written before profiles existed belong to the first profile.
        if (oldVersion >= 1) {
          for (const s of ['jobs', 'contacts', 'outreach', 'answers', 'watch'] as const) {
            void (async () => {
              let c = await tx.objectStore(s).openCursor();
              while (c) {
                const v = c.value as { profileId?: string };
                if (!v.profileId) await c.update({ ...c.value, profileId: DEFAULT_PROFILE_ID } as never);
                c = await c.continue();
              }
            })();
          }
        }
      }
      if (oldVersion < 3) {
        const boards = d.createObjectStore('boards', { keyPath: 'id' });
        // A board without dueAt is not in this index, which is how a board that is not read stays out of the schedule.
        boards.createIndex('due', ['ats', 'tier', 'dueAt']);
        boards.createIndex('tier', 'tier');
        const jobs = tx.objectStore('jobs');
        jobs.createIndex('dup', 'dupKey');
        jobs.createIndex('keys', 'keys', { multiEntry: true });
        // Existing jobs get their opening key and the other keys of their link, so a second link to the same opening,
        // or the same posting under one of the new key shapes, finds them.
        if (oldVersion >= 1) {
          void (async () => {
            let c = await jobs.openCursor();
            while (c) {
              const keyed = keyedJob(c.value, scopedId, DEFAULT_PROFILE_ID);
              if (keyed) await c.update(keyed);
              c = await c.continue();
            }
          })();
        }
      }
      if (oldVersion < 4) {
        const applied = d.createObjectStore('applied', { keyPath: 'id' });
        applied.createIndex('keys', 'keys', { multiEntry: true });
        applied.createIndex('dup', 'dupKey');
        applied.createIndex('firm', 'firm');
        applied.createIndex('at', 'at');
        const jobs = tx.objectStore('jobs');
        jobs.createIndex('profile', 'profileId');
        // Applications made before the ledger existed are its first rows. The step above may not have reached a row yet, so its keys are worked out here too.
        if (oldVersion >= 1) {
          void (async () => {
            let c = await jobs.openCursor();
            while (c) {
              const row = appliedFromJob(keyedJob(c.value, scopedId, DEFAULT_PROFILE_ID) ?? c.value);
              if (row) await applied.put(row);
              c = await c.continue();
            }
          })();
        }
      }
      if (oldVersion < 5) {
        const postings = d.createObjectStore('postings', { keyPath: 'id' });
        // Newest first for the page; the id breaks ties, because a first read gives thousands of rows the same time.
        postings.createIndex('at', ['at', 'id']);
        // Only closed rows are in this one: it is what pruning walks.
        postings.createIndex('closed', 'closedAt');
      }
      if (oldVersion < 6) {
        const boards = tx.objectStore('boards');
        // A company a job site names is found by its name: every board is in this index under its company name and its board name.
        boards.createIndex('names', 'names', { multiEntry: true });
        // Only boards waiting to be read ahead of their turn are in this one.
        boards.createIndex('nudge', ['ats', 'nudge']);
        if (oldVersion >= 3) {
          // Queued at once, not row after row: the public list can be tens of thousands of boards.
          void boards.getAll().then((rows) => {
            for (const b of rows) void boards.put(withNames(b));
          });
        }
        d.createObjectStore('sightings', { keyPath: 'id' }).createIndex('at', 'at');
      }
    },
  });
}

export async function logEvent(level: LogEvent['level'], message: string, jobId?: string) {
  const d = await db();
  await d.add('log', { at: Date.now(), level, message, jobId });
  // Keep the log bounded.
  if (Math.random() < 0.02) {
    const keys = await d.getAllKeys('log');
    if (keys.length > 3000) await d.delete('log', IDBKeyRange.upperBound(keys[keys.length - 2000]));
  }
  if (level === 'error') console.error('[sobot]', message);
}

export async function getJob(id: string) {
  return (await db()).get('jobs', id);
}

/**
 * Update a job. A status change is stamped and added to the job's history, and a job that becomes applied gets its row in the applied ledger
 * in the same step, whoever marked it: the form, Jobright, or a button in the dashboard.
 * `change` may be a function of the row as it is at that moment, returning the change or nothing: use it when the change depends
 * on the job's status, so a job that started applying in the meantime is not moved by a decision taken on its old state.
 */
export async function patchJob(id: string, change: Partial<Job> | ((cur: Job) => Partial<Job> | undefined), note?: string) {
  const d = await db();
  const tx = d.transaction(['jobs', 'applied'], 'readwrite');
  const store = tx.objectStore('jobs');
  const cur = await store.get(id);
  if (!cur) return undefined;
  const patch = typeof change === 'function' ? change(cur) : change;
  if (!patch) return cur;
  const next: Job = { ...cur, ...patch };
  if (patch.status && patch.status !== cur.status) {
    next.statusAt = Date.now();
    next.history = [...(cur.history ?? []), { at: next.statusAt, status: patch.status, note: note ?? patch.error }].slice(-100);
  }
  await store.put(next);
  if ((next.appliedAt && !cur.appliedAt) || (next.status === 'applied' && cur.status !== 'applied')) {
    const ledger = tx.objectStore('applied');
    const at = next.appliedAt ?? Date.now();
    const old = await ledger.get(next.id);
    const via = next.appliedVia ?? 'manual';
    await ledger.put(old ? { ...old, confirmedAt: old.confirmedAt ?? at } : appliedRow(next, { at, via, by: via === 'manual' ? 'person' : 'bot', earlier: next.appliedEarlier, confirmed: true }));
  }
  await tx.done;
  return next;
}

/** The job a posting is already stored as, looked up under every key it may be known by. */
export async function findJob(keys: string[]): Promise<Job | undefined> {
  const d = await db();
  for (const k of keys) {
    const j = (await d.get('jobs', k)) ?? (await d.getFromIndex('jobs', 'keys', k));
    if (j) return j;
  }
  return undefined;
}

/** Jobs of the same opening (same profile, company and title), whatever their links. */
export async function jobsByDup(key: string): Promise<Job[]> {
  return (await db()).getAllFromIndex('jobs', 'dup', key);
}

export async function getBoard(id: string) {
  return (await db()).get('boards', id);
}

export async function putBoard(b: Board) {
  await (await db()).put('boards', withNames(b));
}

/**
 * Change one board in one step, so two writers (a round, a button, a job link) cannot undo each other.
 * `fn` gets the row as it is now (undefined when there is none) and returns the row to store, or undefined to leave it as it is.
 * It must not wait for anything. Returns the row as it is afterwards.
 */
export async function changeBoard(id: string, fn: (b: Board | undefined) => Board | undefined): Promise<Board | undefined> {
  const tx = (await db()).transaction('boards', 'readwrite');
  const cur = await tx.store.get(id);
  const changed = fn(cur);
  const next = changed && withNames(changed);
  if (next) await tx.store.put(next);
  await tx.done;
  return next ?? cur;
}

/** The boards known under a company key (see `boardNames`), at most `limit`. */
export async function boardsNamed(key: string, limit: number): Promise<Board[]> {
  return (await db()).getAllFromIndex('boards', 'names', key, limit);
}

/** Boards of one site whose early read has come up, longest waiting first. */
export async function nudgedBoards(ats: BoardAts, now: number, limit: number): Promise<Board[]> {
  if (limit <= 0) return [];
  return (await db()).getAllFromIndex('boards', 'nudge', IDBKeyRange.bound([ats, 0], [ats, now]), limit);
}

/** How many boards wait to be read ahead of their turn. */
export async function countNudges(): Promise<number> {
  return (await db()).countFromIndex('boards', 'nudge');
}

/** Which of these sightings are stored already. */
export async function knownSightings(ids: string[]): Promise<Set<string>> {
  const tx = (await db()).transaction('sightings');
  const keys = await Promise.all(ids.map((id) => tx.store.getKey(id)));
  return new Set(keys.filter((k): k is string => k !== undefined));
}

export async function putSightings(rows: Sighting[]): Promise<void> {
  if (!rows.length) return;
  const tx = (await db()).transaction('sightings', 'readwrite');
  for (const r of rows) void tx.store.put(r);
  await tx.done;
}

/** Forget sightings first seen before `before`, at most `max` at a time. Returns how many went. */
export async function pruneSightings(before: number, max: number): Promise<number> {
  const tx = (await db()).transaction('sightings', 'readwrite');
  let n = 0;
  let c = await tx.store.index('at').openCursor(IDBKeyRange.upperBound(before));
  while (c && n < max) {
    await c.delete();
    n++;
    c = await c.continue();
  }
  await tx.done;
  return n;
}

/** The boards with these ids, in the same order; ids without a row are left out. */
export async function boardsById(ids: string[]): Promise<Board[]> {
  const d = await db();
  return (await Promise.all(ids.map((id) => d.get('boards', id)))).filter((b): b is Board => !!b);
}

const everyTime = (ats: BoardAts, tier: Tier) => IDBKeyRange.bound([ats, tier, -Infinity], [ats, tier, Infinity]);

/** Boards of one tier that have a time to be read, soonest first, at most `limit`. */
export async function scheduledBoards(tier: Tier, limit: number): Promise<Board[]> {
  const d = await db();
  const lists = await Promise.all(BOARD_SITES.map((ats) => d.getAllFromIndex('boards', 'due', everyTime(ats, tier), limit)));
  return lists.flat().sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0)).slice(0, limit);
}

/** Boards whose name or board name contains the text, whatever the case, at most `limit`. Walks the store row by row and stops when it has enough. */
export async function searchBoards(q: string, limit: number): Promise<Board[]> {
  const needle = q.trim().toLowerCase();
  const out: Board[] = [];
  if (!needle) return out;
  let c = await (await db()).transaction('boards').store.openCursor();
  while (c && out.length < limit) {
    const b = c.value;
    if (b.name.toLowerCase().includes(needle) || b.token.toLowerCase().includes(needle)) out.push(b);
    c = await c.continue();
  }
  return out;
}

/**
 * The jobs of one profile that one board brought or is known to list: rows whose id or other keys name a posting on it.
 * `board` is the board's id (`${ats}:${token in lower case}`).
 */
export async function jobsOfBoard(profileId: string, board: string): Promise<Job[]> {
  const d = await db();
  const range = IDBKeyRange.bound(scopedId(profileId, `${board}:`), scopedId(profileId, `${board}:\uffff`));
  const rows = [...(await d.getAll('jobs', range)), ...(await d.getAllFromIndex('jobs', 'keys', range))];
  return [...new Map(rows.map((j) => [j.id, j])).values()];
}

/** Boards of one site and tier that are due, longest overdue first. */
export async function dueBoards(ats: BoardAts, tier: Tier, now: number, limit: number): Promise<Board[]> {
  if (limit <= 0) return [];
  return (await db()).getAllFromIndex('boards', 'due', IDBKeyRange.bound([ats, tier, 0], [ats, tier, now]), limit);
}

/**
 * How many boards each tier reads: the boards that have a time to be read. A board without one (a board from the public list
 * while that list is switched off, a reposter) is not read, so it is not counted. Boards that are off are counted as they are.
 */
export async function tierCounts(): Promise<Record<Tier, number>> {
  const d = await db();
  const out = { hot: 0, warm: 0, cold: 0, parked: 0, new: 0, off: 0 } as Record<Tier, number>;
  for (const t of ['hot', 'warm', 'cold', 'parked', 'new'] as Tier[]) {
    const counts = await Promise.all(BOARD_SITES.map((ats) => d.countFromIndex('boards', 'due', everyTime(ats, t))));
    out[t] = counts.reduce((a, n) => a + n, 0);
  }
  out.off = await d.countFromIndex('boards', 'tier', 'off');
  return out;
}

export async function jobsOf(profileId: string) {
  return (await db()).getAllFromIndex('jobs', 'profile', profileId);
}

/** A profile's rows in the applied ledger. Their `firm` key starts with the profile. */
const ledgerRange = (profileId: string) => IDBKeyRange.bound(`${profileId}|`, `${profileId}|\uffff`);

export async function appliedFor(profileId: string): Promise<Applied[]> {
  return (await (await db()).getAllFromIndex('applied', 'firm', ledgerRange(profileId))).filter((r) => r.profileId === profileId);
}

/** Times Submit was pressed for one profile since local midnight, confirmed or not: used for the daily cap. */
export async function appliedToday(profileId: string) {
  return ledgerOf(await appliedFor(profileId)).today(Date.now());
}

/**
 * Write a press of Submit down before it happens, in one step with the check that allows it, so two forms cannot both pass.
 * Returns why the press is refused, or nothing when it may go ahead. A person's press is never refused; when the opening already has
 * a row, that first row stays.
 */
export async function reserveSubmit(row: Applied, cap: number): Promise<string | undefined> {
  const tx = (await db()).transaction('applied', 'readwrite');
  const led = ledgerOf((await tx.store.index('firm').getAll(ledgerRange(row.profileId))).filter((r) => r.profileId === row.profileId));
  const sent = led.sent(row);
  const no = maySubmit({ by: row.by, sent, today: led.today(row.at), cap });
  if (!no && !sent) await tx.store.put(row);
  await tx.done;
  return no;
}

export async function sentToday(profileId: string) {
  const start = new Date().setHours(0, 0, 0, 0);
  const all = await (await db()).getAll('outreach');
  return all.filter((o) => o.profileId === profileId && (o.sentAt ?? 0) >= start).length;
}

/** Save an interview. A new one moves an applied job to "interview". */
export async function saveInterview(iv: Interview) {
  const d = await db();
  const isNew = !(await d.get('interviews', iv.id));
  await d.put('interviews', iv);
  if (!isNew) return;
  const job = await d.get('jobs', iv.jobId);
  if (job && ['new', 'queued', 'needs_review', 'applied', 'failed', 'skipped'].includes(job.status)) await patchJob(job.id, { status: 'interview' }, `${iv.stage} scheduled`);
}

/** Delete everything that belongs to a profile. */
export async function deleteProfileData(profileId: string) {
  const d = await db();
  for (const s of STORES) {
    const tx = d.transaction(s, 'readwrite');
    let c = await tx.store.openCursor();
    while (c) {
      if ((c.value as { profileId?: string }).profileId === profileId) await c.delete();
      c = await c.continue();
    }
    await tx.done;
  }
}

export async function exportAll() {
  const d = await db();
  const out: Record<string, unknown[]> = {};
  for (const s of STORES) out[s] = await d.getAll(s);
  // Boards Sobot learned or the person added, without what was seen on them. The public list is downloaded again instead.
  out.boards = (await d.getAll('boards')).filter((b) => b.origin !== 'directory').map(({ id, ats, token, name, origin, eu, domain, info }) => ({ id, ats, token, name, origin, eu, domain, info }));
  return out;
}

export async function importAll(data: Record<string, unknown[]>) {
  const d = await db();
  for (const s of STORES) {
    const rows = data[s];
    if (!Array.isArray(rows)) continue;
    const tx = d.transaction(s, 'readwrite');
    for (const r of rows) {
      const row = { profileId: DEFAULT_PROFILE_ID, ...(r as object) };
      // A backup from before jobs had them: without its opening key and its other keys a restored job would not be found again, and could be applied to twice.
      await tx.store.put((s === 'jobs' ? (keyedJob(row as Job, scopedId, DEFAULT_PROFILE_ID) ?? row) : row) as never);
    }
    await tx.done;
  }
  // A backup from before the ledger, or one whose ledger misses a row: every application in it is written down, or a restored job could be applied to again.
  const led = d.transaction(['jobs', 'applied'], 'readwrite');
  for (const j of await led.objectStore('jobs').getAll()) {
    const row = appliedFromJob(j);
    if (row && !(await led.objectStore('applied').getKey(row.id))) await led.objectStore('applied').put(row);
  }
  await led.done;
  // Boards come back unread: their first read is a baseline, so nothing old is taken for new.
  if (Array.isArray(data.boards)) {
    for (const r of data.boards as Partial<Board>[]) {
      if (!r.id || !r.ats || !r.token || (await d.get('boards', r.id))) continue;
      await d.put('boards', withNames({ name: r.token, origin: 'learned', ...r, tier: 'new', dueAt: Date.now(), ids: [], gone1: [], todo: [], fails: 0 } as Board));
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Every posting read (the `postings` store)
// ---------------------------------------------------------------------------------------------------------------------

/** The stored rows of one board. Their ids start with the board's id; an Ashby name can hold a colon, so the board is checked too. */
const ofBoard = (board: string) => IDBKeyRange.bound(`${board}:`, `${board}:\uffff`);

/**
 * Change one board's stored postings in one step. `plan` gets the rows as they are and returns the rows to write (see `seenPlan`);
 * it must not wait for anything. Returns how many rows were written.
 */
export async function syncPostings(board: string, plan: (have: Seen[]) => Seen[]): Promise<number> {
  const tx = (await db()).transaction('postings', 'readwrite');
  const rows = plan((await tx.store.getAll(ofBoard(board))).filter((r) => r.board === board));
  for (const r of rows) void tx.store.put(r);
  await tx.done;
  return rows.length;
}

/** A board that is forgotten takes its stored postings with it. */
export async function deletePostings(board: string): Promise<void> {
  const tx = (await db()).transaction('postings', 'readwrite');
  for (const r of await tx.store.getAll(ofBoard(board))) if (r.board === board) void tx.store.delete(r.id);
  await tx.done;
}

/** Remove postings that were taken down before `before`, at most `max` at a time. Returns how many went. */
export async function prunePostings(before: number, max: number): Promise<number> {
  const tx = (await db()).transaction('postings', 'readwrite');
  let n = 0;
  let c = await tx.store.index('closed').openCursor(IDBKeyRange.upperBound(before));
  while (c && n < max) {
    await c.delete();
    n++;
    c = await c.continue();
  }
  await tx.done;
  return n;
}

export async function countPostings(): Promise<number> {
  return (await db()).count('postings');
}

/** Stored postings in the order of their ids, `limit` at a time, starting after `after`: for a pass over the whole store in pieces. */
export async function postingsAfter(after: string | undefined, limit: number): Promise<Seen[]> {
  return (await db()).getAll('postings', after === undefined ? undefined : IDBKeyRange.lowerBound(after, true), limit);
}

export interface PostingsPage {
  rows: Seen[];
  /** Where the next page starts; missing at the end of the list. */
  next?: [number, string];
  /** Rows looked at to find these. */
  scanned: number;
}

/**
 * A page of stored postings, newest first. `from`: the `next` of the page before. `keep`: only rows for which it is true.
 * It never loads the store: it walks from the newest and stops after `limit` matches or `scan` rows, whichever comes first.
 */
export async function postingsPage(from: [number, string] | undefined, limit: number, keep?: (r: Seen) => boolean, scan = 20_000): Promise<PostingsPage> {
  const tx = (await db()).transaction('postings');
  const rows: Seen[] = [];
  let scanned = 0;
  let last: Seen | undefined;
  let c = await tx.store.index('at').openCursor(from ? IDBKeyRange.upperBound(from, true) : undefined, 'prev');
  while (c && rows.length < limit && scanned < scan) {
    last = c.value;
    scanned++;
    if (!keep || keep(last)) rows.push(last);
    c = await c.continue();
  }
  return { rows, scanned, ...(c && last ? { next: [last.at, last.id] as [number, string] } : {}) };
}
