import { boardId, tokenOk } from './boards';
import type { Board, BoardAts } from './types';

/**
 * The public lists of company job boards (one CSV per site) and what Sobot takes from them: a board name and a company name.
 * Nothing in a list is used as an address. Every request and apply address is built from the board name, after it passed `tokenOk`.
 */

const DAY = 24 * 60 * 60_000;
const HOST = 'storage.stapply.ai';

export const DIRECTORY = {
  /** Workable is left out: its list is not checked by anyone, and asking Workable for boards that do not exist gets Sobot throttled. */
  sites: ['greenhouse', 'ashby', 'lever', 'smartrecruiters', 'recruitee', 'gem', 'rippling', 'teamtailor', 'personio'] as const,
  csv: (ats: BoardAts) => `https://${HOST}/jobs/v1/${ats}/companies.csv`,
  /** The lists change slowly: once a week is enough. */
  everyMs: 7 * DAY,
  /** After a download that failed or did not finish. */
  retryMs: DAY,
};

/** One board named in a list. */
export interface DirectoryRow {
  ats: BoardAts;
  token: string;
  name: string;
  eu?: boolean;
}

/**
 * What is kept about the downloads, in chrome.storage.local under `feed:dir`. Written only after every list answered.
 * `rows`: boards named in all lists together. `counts`: the same per site, so a list that has not changed keeps its number.
 */
export interface DirectoryState {
  at: number;
  etags: Record<string, string>;
  rows: number;
  counts: Record<string, number>;
}

/** CSV text to rows: quoted fields, commas and line breaks inside quotes, "" for a quote, CRLF or LF. Empty lines are not rows. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const endRow = () => {
    row.push(field);
    field = '';
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };
  // Files saved by some programs start with a byte order mark, which would otherwise become part of the first field.
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else field += c;
  }
  // A last line without a line break at its end.
  if (field !== '' || row.length) endRow();
  return rows;
}

// The rule for a board name is the one a job link has to pass: one copy, in boards.ts.
export { tokenOk };

// Lever's EU boards are listed with their whole address in the place of the name.
const LEVER_LINK = /^https:\/\/jobs\.(eu\.)?lever\.co\/([^/?#]+)\/?$/;

/**
 * Boards named in one of the public lists (header: name,slug,url). Rows with a board name of the wrong shape are dropped;
 * a Lever row whose slug is a full https://jobs.eu.lever.co/<name> address becomes token <name> with eu true; no two rows with the same board id.
 * The board name keeps its spelling (Lever names are case-sensitive); escapes such as %20 are decoded, because the name is encoded again when an address is built.
 */
export function boardsFromCsv(ats: BoardAts, text: string): DirectoryRow[] {
  const [head = [], ...rows] = parseCsv(text);
  const cols = head.map((h) => h.trim().toLowerCase());
  const nameAt = cols.indexOf('name');
  const slugAt = cols.indexOf('slug');
  // Without the header there is no telling which column holds the board name, and a wrong guess would become thousands of requests for boards that do not exist.
  if (slugAt < 0) return [];
  const seen = new Set<string>();
  const out: DirectoryRow[] = [];
  for (const r of rows) {
    const link = ats === 'lever' ? LEVER_LINK.exec(r[slugAt] ?? '') : null;
    let token: string;
    try {
      token = decodeURIComponent(link ? link[2] : (r[slugAt] ?? ''));
    } catch {
      continue; // a percent sign that is not an escape
    }
    const id = boardId(ats, token);
    if (!tokenOk(ats, token) || seen.has(id)) continue;
    seen.add(id);
    const name = (r[nameAt] ?? '').replace(/\s+/g, ' ').trim().slice(0, 120).trim() || token;
    out.push(link?.[1] ? { ats, token, name, eu: true } : { ats, token, name });
  }
  return out;
}

/** Boards that repost other employers' jobs in bulk: never read, never saved. */
export const REPOSTERS: Partial<Record<BoardAts, string[]>> = {
  lever: ['jobgether'],
  ashby: ['clera', 'bjakcareer', 'doit', 'actcareers'],
};

export const isReposter = (ats: BoardAts, token: string) => !!REPOSTERS[ats]?.includes(token.toLowerCase());

/**
 * The row a board from a list starts as: never read and due now. A reposter is kept, so it is known, but without a time to read it.
 * `on` false: the list switch is off at this moment, so the board gets no time either; the switch gives it one when it is turned on.
 */
export function directoryBoard(r: DirectoryRow, now: number, on = true): Board {
  const b: Board = { id: boardId(r.ats, r.token), ats: r.ats, token: r.token, name: r.name, origin: 'directory', tier: 'new', ids: [], gone1: [], todo: [], fails: 0 };
  if (r.eu) b.eu = true;
  if (isReposter(r.ats, r.token)) return { ...b, tier: 'parked', why: 'reposts' };
  return on ? { ...b, dueAt: now } : b;
}

/** A board Sobot already has, with the list's company name when it is still called by its board name. Undefined when nothing changes. */
export const betterName = (b: Board | undefined, name: string): Board | undefined => (b && b.name === b.token && name && name !== b.name ? { ...b, name } : undefined);

/**
 * What the list switch does to one board; undefined when the board stays as it is. Only boards that came from a list are touched.
 * On: a board without a time to be read gets one, unless it is switched off or parked for reposting. Off: the time is taken away, unless a profile follows the board.
 */
export function switchBoard(b: Board, on: boolean, now: number): Board | undefined {
  if (b.origin !== 'directory') return undefined;
  if (on) return b.dueAt === undefined && b.tier !== 'off' && !(b.tier === 'parked' && b.why === 'reposts') ? { ...b, dueAt: now } : undefined;
  if (b.pinned || b.dueAt === undefined) return undefined;
  const next = { ...b };
  delete next.dueAt;
  return next;
}

/** Is it time to download the lists? A week after the last full download, and not within a day of the last try, so a failing download is not repeated every minute. */
export const directoryDue = (at: number | undefined, triedAt: number | undefined, now: number) =>
  now - (at ?? 0) >= DIRECTORY.everyMs && now - (triedAt ?? 0) >= DIRECTORY.retryMs;

/** What the person is told when a list could not be downloaded. status: the site's answer; none when it did not answer; 200 when it answered with something that is not the list. */
export const directoryError = (status?: number) =>
  `Could not download the list of company boards (${HOST} ${status === undefined ? 'did not answer' : status === 200 ? 'sent something that is not the list' : `answered ${status}`}). Sobot tries again tomorrow; your followed companies are not affected.`;
