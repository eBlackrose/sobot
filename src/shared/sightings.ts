/**
 * Sightings: a job site showed "company X has this job". Job sites are slower than the company's own board, so the card itself is not the news;
 * the news is that X posted something. A link that names X's board teaches Sobot the board; otherwise a board known under X's name is read
 * ahead of its turn (a nudge). Everything here is a decision on plain data; `src/background/sightings.ts` does the reading and writing.
 */
import { companyKey, looseKey } from './ats';
import { boardFromUrl, boardId } from './boards';
import { isReposter } from './directory';
import { FEED, dayOf } from './feed';
import type { Board, BoardAts, SourceStat } from './types';

const MIN = 60_000;

export const NUDGE = {
  /** One board is moved ahead at most this often, however many cards name its company. */
  everyMs: 30 * MIN,
  /** A board read this recently has what the card shows: the early read waits until this long after its last good read. */
  freshMs: 10 * MIN,
  /** A name that fits more boards than this is too common to say which company is meant. */
  maxBoards: 3,
  /** A company key shorter than this ("x", "hp") fits too much. */
  minKey: 3,
  /** Sightings from one call that are looked at; the rest wait for the next time the site is read. */
  perCall: 200,
  /** Stored sightings are forgotten after this many days. */
  keepDays: 30,
};

/** One card as a source hands it over. */
export interface Sight {
  /** The site's own id for the card. */
  key?: string;
  company: string;
  title: string;
  /** The card's page on the job site. */
  url?: string;
  /** Where the card says to apply, when it says. */
  applyUrl?: string;
  /** Other links the card carries: the first that names a company's board counts. */
  links?: string[];
  location?: string;
  /** When the site says the job was posted. A board read after that has it already. */
  postedAt?: number;
  /** The title and place could suit the person. False: its company's board is learned from a link, but no board is read early for it. */
  fits?: boolean;
}

/** What identifies a card on its site: the site's id, else company and title. */
export const sightKey = (s: Pick<Sight, 'key' | 'company' | 'title'>): string => s.key?.trim() || looseKey(s.company, s.title);

/** The part of a board's own name that names the company: Workday's "acme.wd1/careers" gives "acme". */
const tokenName = (ats: BoardAts, token: string) => (ats === 'workday' ? token.split('.')[0] : token);

/** The keys a board is found under: its company name and its board name, each reduced by `companyKey`. */
export function boardNames(b: Pick<Board, 'ats' | 'token' | 'name'>): string[] {
  const keys = [companyKey(b.name), companyKey(tokenName(b.ats, b.token))].filter((k) => k.length >= NUDGE.minKey);
  return [...new Set(keys)];
}

/** The board as it is stored: with its name keys. The same row when they are already right, so nothing is written for nothing. */
export function withNames(b: Board): Board {
  const names = boardNames(b);
  return b.names && b.names.length === names.length && names.every((n, i) => b.names![i] === n) ? b : { ...b, names };
}

/** What a card points at: the board its link names (never a reposter's), and the key its company is looked up under. */
export function sightAsk(s: Sight): { board?: { id: string; url: string }; name?: string } {
  const out: { board?: { id: string; url: string }; name?: string } = {};
  for (const url of [s.applyUrl, s.url, ...(s.links ?? [])]) {
    const ref = url ? boardFromUrl(url) : undefined;
    if (!url || !ref || isReposter(ref.ats, ref.token)) continue;
    out.board = { id: boardId(ref.ats, ref.token), url };
    break;
  }
  const name = companyKey(s.company ?? '');
  if (name.length >= NUDGE.minKey) out.name = name;
  return out;
}

/** The boards a company name stands for: the ones found, or none when the name fits too many to tell. */
export const namedBoards = <T>(found: T[]): T[] => (found.length > NUDGE.maxBoards ? [] : found);

/**
 * A board moved ahead of its turn, or undefined when it stays where it is: a board that is not read at all (switched off, a reposter,
 * from the public list while that is off), a hot board (its turn comes every few minutes anyway), one already waiting, and one moved ahead
 * a short while ago. The early read never comes sooner after the last good read than the site allows for one board.
 * `postedAt`: when the job site says the job was posted; a board read since then has it, so nothing moves.
 */
export function nudgeRow(b: Board, now: number, postedAt?: number): Board | undefined {
  if (b.tier === 'off' || b.dueAt === undefined || b.tier === 'hot') return undefined;
  if (postedAt !== undefined && b.okAt !== undefined && b.okAt > postedAt) return undefined;
  if (b.nudge !== undefined) return undefined;
  if (b.nudgedAt !== undefined && now - b.nudgedAt < NUDGE.everyMs) return undefined;
  const at = Math.max(now, (b.okAt ?? 0) + Math.max(FEED.minEvery[b.ats], NUDGE.freshMs));
  return { ...b, nudge: at, nudgedAt: now };
}

/**
 * The early read has come up: the board is due now and waits no longer. When it was read since it was moved ahead, or is not read at all
 * any more, only the waiting ends. Undefined for a board that is not waiting.
 */
export function takeNudge(b: Board, now: number): Board | undefined {
  if (b.nudge === undefined) return undefined;
  const next: Board = { ...b };
  delete next.nudge;
  const read = b.okAt !== undefined && b.nudgedAt !== undefined && b.okAt >= b.nudgedAt;
  if (b.tier !== 'off' && b.dueAt !== undefined && !read && b.dueAt > now) next.dueAt = now;
  return next;
}

type Tally = SourceStat['today'];

/** A source's counters with one call's numbers added. A new day starts today's counters again. */
export function addSource(old: SourceStat | undefined, add: Tally, now: number): SourceStat {
  const day = dayOf(now);
  const today = old && old.day === day ? old.today : { cards: 0, learned: 0, nudged: 0 };
  const all = old?.all ?? { cards: 0, learned: 0, nudged: 0 };
  const sum = (a: Tally): Tally => {
    const dated = (a.dated ?? 0) + (add.dated ?? 0);
    return { cards: a.cards + add.cards, learned: a.learned + add.learned, nudged: a.nudged + add.nudged, kept: (a.kept ?? 0) + (add.kept ?? 0), ...(dated ? { dated, lateMs: (a.lateMs ?? 0) + (add.lateMs ?? 0) } : {}) };
  };
  return { at: add.cards ? now : (old?.at ?? now), day, today: sum(today), all: sum(all) };
}
