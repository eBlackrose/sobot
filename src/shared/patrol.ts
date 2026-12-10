/**
 * The patrol: Sobot opens a search the person saved on a job site, in a background tab, lets the reader of that site look at it
 * (see `readers.ts`), and closes the tab. Everything decided about that is here; `src/background/patrol.ts` opens and closes the tab.
 *
 * It is the riskiest way Sobot reads a site, so the rules are strict: one tab at a time, only in the daytime, a fixed pace and
 * a daily limit per site, and anything but the expected list of jobs (a sign-in page, a check for robots, an unknown page)
 * stops that site for a day. Only time or the person's own button ends such a stop. Nothing is ever answered or clicked.
 */
import { clock, dayOf } from './feed';
import { READERS, readerFor, type ReaderId } from './readers';

const MIN = 60_000, HOUR = 60 * MIN;

export const PATROL = {
  /** Pages are opened from this hour up to, not including, that hour, by the computer's clock. */
  fromHour: 7,
  toHour: 23,
  /** How long a site is left alone after it showed anything but its list. */
  pauseMs: 24 * HOUR,
  /** A page gets this long to show its list. */
  waitMs: 45_000,
  /** After the first cards, the rest of the list gets this long before the tab is closed. */
  lingerMs: 6_000,
  /** Saved searches per site. */
  urlsMax: 5,
  /** A page that did not load this many times in a row stops the site too. */
  failsMax: 3,
} as const;

/** What the patrol remembers per site. */
export interface PatrolState {
  /** When a page was last opened, and when one last showed its list. */
  at?: number;
  okAt?: number;
  /** Not before this. */
  nextAt?: number;
  pausedUntil?: number;
  /** What the person should know: why it is stopped, or that the last page did not load. */
  error?: string;
  /** Pages in a row that did not load. */
  fails?: number;
  /** Pages opened on `day`. */
  day?: string;
  today?: number;
  /** Which saved search is next. */
  turn?: number;
}

/** A saved search as the person pasted it: the address to open, or what is wrong with it in plain words. */
export function patrolAddress(id: ReaderId, text: string): { url?: string; error?: string } {
  const r = READERS[id];
  const raw = text.trim();
  if (!raw) return { error: 'Paste the address of a search first.' };
  let u: URL;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { error: `"${raw.slice(0, 60)}" is not a web address. Open your search on ${r.name} and copy the address from the top of the browser.` };
  }
  u.hash = '';
  if (u.href.length > 600) return { error: 'That address is too long to be a search. Copy it again from the top of the browser.' };
  if (readerFor(u.href) !== id) {
    const where = r.matches.map((m) => m.replace(/^https:\/\//, '').replace(/\*$/, '')).join(' or ');
    return { error: `That is not a page Sobot reads on ${r.name}: the address must start with ${where}.` };
  }
  if (r.wall?.test(u.pathname)) return { error: `That is the sign-in page of ${r.name}, not a search.` };
  return { url: u.href };
}

/** A box of pasted addresses, one per line: the good ones (each once, at most `urlsMax`) and what is wrong with the others. */
export function patrolList(id: ReaderId, text: string): { urls: string[]; errors: string[] } {
  const urls: string[] = [];
  const errors: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const a = patrolAddress(id, line);
    if (a.error) errors.push(a.error);
    else if (a.url && !urls.includes(a.url)) urls.push(a.url);
  }
  if (urls.length > PATROL.urlsMax) errors.push(`Sobot opens at most ${PATROL.urlsMax} searches per site, so only the first ${PATROL.urlsMax} are kept.`);
  return { urls: urls.slice(0, PATROL.urlsMax), errors };
}

/** Is it daytime by the computer's clock? */
export const inHours = (now: number): boolean => {
  const h = new Date(now).getHours();
  return h >= PATROL.fromHour && h < PATROL.toHour;
};

const openedToday = (st: PatrolState, now: number) => (st.day === dayOf(now) ? (st.today ?? 0) : 0);

/** May a page of this site be opened now, as far as the site's own state goes? */
export function patrolDue(id: ReaderId, st: PatrolState, now: number): boolean {
  if ((st.pausedUntil ?? 0) > now) return false;
  if ((st.nextAt ?? 0) > now) return false;
  return openedToday(st, now) < READERS[id].patrol.perDay;
}

export interface PatrolSite {
  id: ReaderId;
  st: PatrolState;
  urls: string[];
}

/** The one page to open now, if any: the site that has waited longest, and its next saved search. */
export function patrolPick(sites: PatrolSite[], now: number): { id: ReaderId; url: string } | undefined {
  const due = sites.filter((s) => s.urls.length && patrolDue(s.id, s.st, now)).sort((a, b) => (a.st.nextAt ?? 0) - (b.st.nextAt ?? 0));
  const s = due[0];
  return s && { id: s.id, url: s.urls[(s.st.turn ?? 0) % s.urls.length] };
}

/** The state written before the page is opened: a worker that Chrome stops in the middle must not open it again at once. */
export function patrolBegin(id: ReaderId, st: PatrolState, urls: number, now: number): PatrolState {
  return { ...st, at: now, nextAt: now + READERS[id].patrol.everyMs, turn: ((st.turn ?? 0) + 1) % Math.max(1, urls), day: dayOf(now), today: openedToday(st, now) + 1 };
}

/**
 * What a visit came to:
 * `ok` the list was there; `check` a check for robots; `sign-in` a sign-in page, or the site sent the tab somewhere else;
 * `unknown` a page of the site without a list of jobs; `silent` nothing was heard from the page (it did not load);
 * `closed` somebody closed the tab first.
 */
export type PatrolOutcome = 'ok' | 'check' | 'sign-in' | 'unknown' | 'silent' | 'closed';

export interface Visit {
  id: ReaderId;
  tabId: number;
  url: string;
  at: number;
  /** Job cards the reader saw on the page. */
  cards: number;
  /** The reader said anything at all. */
  looked: boolean;
  wall?: 'sign-in' | 'check';
}

/** `tabUrl`: where the tab is now; undefined when the tab is gone. */
export function visitOutcome(v: Pick<Visit, 'id' | 'cards' | 'looked' | 'wall'>, open: boolean, tabUrl: string | undefined): PatrolOutcome {
  if (v.wall) return v.wall;
  if (v.cards > 0) return 'ok';
  if (!open) return 'closed';
  // A search that ends on another site, or on a part of the site the reader is not for, was sent away: that is what a sign-in wall does.
  if (tabUrl && /^https?:/.test(tabUrl) && readerFor(tabUrl) !== v.id) return 'sign-in';
  return v.looked ? 'unknown' : 'silent';
}

/** Is the visit over? When the reader saw a wall, when the list had its time to fill, or when the page's time is up. */
export function visitDone(v: Visit, now: number, firstCardsAt?: number): boolean {
  if (v.wall) return true;
  if (v.cards > 0 && firstCardsAt !== undefined && now - firstCardsAt >= PATROL.lingerMs) return true;
  return now - v.at >= PATROL.waitMs;
}

/** The site's state after a visit, and whether the person is to be told (a stop is said once, when it begins). */
export function patrolAfter(id: ReaderId, st: PatrolState, outcome: PatrolOutcome, now: number): { st: PatrolState; tell: boolean } {
  const name = READERS[id].name;
  if (outcome === 'closed') return { st, tell: false };
  if (outcome === 'ok') {
    const next: PatrolState = { ...st, okAt: now, fails: 0 };
    delete next.error;
    delete next.pausedUntil;
    return { st: next, tell: false };
  }
  const until = now + PATROL.pauseMs;
  const stop = (why: string): { st: PatrolState; tell: boolean } => ({
    st: { ...st, fails: 0, pausedUntil: until, error: `${why} Sobot will not open ${name} by itself until ${clock(until, now)}; you can still look at it yourself. "Try again" lifts this sooner.` },
    tell: true,
  });
  if (outcome === 'check') return stop(`${name} showed a check for robots when Sobot opened your search. Sobot never answers such a check.`);
  if (outcome === 'sign-in') return stop(`${name} asked to sign in when Sobot opened your search. Sign in to ${name} in this browser first.`);
  if (outcome === 'unknown') return stop(`${name} showed a page without a list of jobs Sobot can read. Check the address you saved.`);
  const fails = (st.fails ?? 0) + 1;
  if (fails >= PATROL.failsMax) return stop(`${name} did not load ${PATROL.failsMax} times in a row.`);
  return { st: { ...st, fails, error: `The last page of ${name} did not load. Sobot tries again at its next turn.` }, tell: false };
}

/** The person's "Try again": the stop ends and the site is due. Nothing else is forgotten: the day's count stays. */
export function patrolResume(st: PatrolState, now: number): PatrolState {
  const next: PatrolState = { ...st, fails: 0, nextAt: now };
  delete next.pausedUntil;
  delete next.error;
  return next;
}

/** The line beside the patrol's switch. */
export function patrolLine(id: ReaderId, on: boolean, urls: number, st: PatrolState, now: number): string {
  const r = READERS[id];
  const every = Math.round(r.patrol.everyMs / MIN);
  const pace = `one page every ${every >= 60 ? `${every / 60} h` : `${every} min`} between ${PATROL.fromHour}:00 and ${PATROL.toHour}:00, at most ${r.patrol.perDay} a day`;
  if (!urls) return `Save the address of a search on ${r.name} first. Then Sobot can open it by itself: ${pace}.`;
  if (!on) return `Off. When on, Sobot opens your ${urls === 1 ? 'search' : `${urls} searches in turn`} in a background tab: ${pace}.`;
  if ((st.pausedUntil ?? 0) > now) return st.error ?? `Stopped until ${clock(st.pausedUntil!, now)}.`;
  if (openedToday(st, now) >= r.patrol.perDay) return `Done for today: ${r.patrol.perDay} pages opened. It goes on tomorrow.`;
  const last = st.okAt ? `Last list read at ${clock(st.okAt, now).replace(' tomorrow', '')}${dayOf(st.okAt) === dayOf(now) ? '' : ` on ${dayOf(st.okAt)}`}.` : 'No page opened yet.';
  const sleep = inHours(now) ? '' : ` Sobot opens no pages between ${PATROL.toHour}:00 and ${PATROL.fromHour}:00.`;
  return `${st.error ? `${st.error} ` : ''}On, ${pace}. ${last}${sleep}`;
}
