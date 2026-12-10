import type { AtsKind, BoardAts, FeedPace } from './types';

/**
 * The one list of job systems Sobot knows. Everything that differs per system and is not code is here: its name, where its forms are,
 * whether Sobot may submit there by itself, and how its public job board is asked. The other files derive their lists from these two tables,
 * and `test/unit/kinds.test.ts` keeps the manifest and the test stand-ins in step with them.
 *
 * A new system: add it to `AtsKind` (and to `BoardAts` when the feed reads its board) in types.ts; the compiler then asks for its rows here.
 */

const MIN = 60_000;

export type FormKind = Exclude<AtsKind, 'other'>;

export interface FormSite {
  /** As people write it. */
  name: string;
  /** Hosts of the system's application forms: the form filler runs there. A name, or "*.name" for every host under it. */
  forms: string[];
  /**
   * Sobot may press Submit there without a person. Only for a form a test has filled from the first box to the last (`npm run e2e`, `flow`);
   * on every other system the form is filled as far as it goes and the person submits.
   */
  auto: boolean;
}

export const FORM_SITES: Record<FormKind, FormSite> = {
  greenhouse: { name: 'Greenhouse', forms: ['job-boards.greenhouse.io', 'job-boards.eu.greenhouse.io', 'boards.greenhouse.io'], auto: true },
  lever: { name: 'Lever', forms: ['jobs.lever.co', 'jobs.eu.lever.co'], auto: true },
  ashby: { name: 'Ashby', forms: ['jobs.ashbyhq.com'], auto: true },
  workable: { name: 'Workable', forms: ['apply.workable.com'], auto: true },
  // Recognised and filled, but no test has gone through a whole form on these three yet.
  rippling: { name: 'Rippling', forms: ['ats.rippling.com'], auto: false },
  smartrecruiters: { name: 'SmartRecruiters', forms: ['jobs.smartrecruiters.com'], auto: false },
  bamboohr: { name: 'BambooHR', forms: ['*.bamboohr.com'], auto: false },
  // Read as boards only: the form is on the company's own page there, and Sobot has no filler for it.
  recruitee: { name: 'Recruitee', forms: [], auto: false },
  gem: { name: 'Gem', forms: [], auto: false },
  teamtailor: { name: 'Teamtailor', forms: [], auto: false },
  personio: { name: 'Personio', forms: [], auto: false },
  // An account per company and a form of many pages: Sobot does not fill it.
  workday: { name: 'Workday', forms: [], auto: false },
};

export interface BoardSite {
  /** Hosts the feed sends requests to. Each must be in the manifest's host_permissions. */
  api: string[];
  /** The domain of the system's own pages. A form on it waits while the system is paused. */
  domain: string;
  /** Time between two requests at each pace. Polite starting numbers, not limits the sites publish. */
  gapMs: Record<FeedPace, number>;
  /** Never less than this between two requests, whatever the pace (what the site's robots file asks for). */
  minGapMs?: number;
  /** One board is never read more often than this. */
  minEvery: number;
  /** The first pause after the site refuses. */
  pauseMs: number;
  /** The list comes with each posting's text. Without it a posting that could fit is read by itself. */
  text: boolean;
  /** The list comes in pages of this many postings, newest first. Missing: the whole list comes at once. */
  page?: number;
  /** The board's name is the first part of the host it is asked at (acme.recruitee.com), so it may only have what a host name has. */
  inHost?: true;
  /** Only the first page is ever read: the newest postings. Such a board is never read whole, and nothing on it is closed by not being listed. */
  firstPage?: true;
  /**
   * A refusal the system words itself (401 or 403 with a JSON answer) is about that one board, such as a company that closed its job site.
   * It is then no reason to leave the whole system alone. A check for robots is never one of these.
   */
  ownDenial?: true;
  /** The board answers in XML, not JSON: the text itself is what the parser gets. */
  xml?: true;
}

export const BOARDS: Record<BoardAts, BoardSite> = {
  greenhouse: { api: ['boards-api.greenhouse.io'], domain: 'greenhouse.io', gapMs: { gentle: 3000, normal: 2000, fast: 1200 }, minEvery: 0, pauseMs: 15 * MIN, text: false },
  // Lever's robots file asks for a second between requests.
  lever: { api: ['api.lever.co', 'api.eu.lever.co'], domain: 'lever.co', gapMs: { gentle: 3000, normal: 2000, fast: 1200 }, minGapMs: 1100, minEvery: 0, pauseMs: 15 * MIN, text: true },
  // Ashby's answers can be two minutes old.
  ashby: { api: ['api.ashbyhq.com'], domain: 'ashbyhq.com', gapMs: { gentle: 5000, normal: 3000, fast: 2000 }, minEvery: 2 * MIN, pauseMs: 15 * MIN, text: true },
  // Workable has no cheap "not changed" answer and throttles hard.
  workable: { api: ['apply.workable.com'], domain: 'workable.com', gapMs: { gentle: 20_000, normal: 10_000, fast: 10_000 }, minEvery: 30 * MIN, pauseMs: 60 * MIN, text: true },
  // A company that does not exist answers like one without jobs. Its forms are filled but not submitted by Sobot (see FORM_SITES).
  smartrecruiters: { api: ['api.smartrecruiters.com'], domain: 'smartrecruiters.com', gapMs: { gentle: 3000, normal: 2000, fast: 1200 }, minEvery: 0, pauseMs: 15 * MIN, text: false, page: 100 },
  // Neither gives a cheap "not changed" answer, so one board is not read more often than every ten minutes.
  recruitee: { api: ['*.recruitee.com'], domain: 'recruitee.com', gapMs: { gentle: 3000, normal: 2000, fast: 1200 }, minEvery: 10 * MIN, pauseMs: 15 * MIN, text: true, inHost: true },
  gem: { api: ['api.gem.com'], domain: 'gem.com', gapMs: { gentle: 3000, normal: 2000, fast: 1200 }, minEvery: 10 * MIN, pauseMs: 15 * MIN, text: true },
  // The list has neither text nor dates: both come with the single posting. A board that does not exist answers "not found" in JSON.
  // Its forms are filled but not submitted by Sobot (see FORM_SITES).
  rippling: { api: ['api.rippling.com'], domain: 'rippling.com', gapMs: { gentle: 3000, normal: 2000, fast: 1200 }, minEvery: 10 * MIN, pauseMs: 15 * MIN, text: false },
  // Both answer in XML, each company on its own host. Teamtailor gives 100 postings a request, newest first, and does not say how many there are.
  teamtailor: { api: ['*.teamtailor.com'], domain: 'teamtailor.com', gapMs: { gentle: 3000, normal: 2000, fast: 1200 }, minEvery: 10 * MIN, pauseMs: 15 * MIN, text: true, page: 100, inHost: true, xml: true },
  // Personio keeps an answer for up to an hour, so asking a board more often brings nothing new.
  personio: { api: ['*.jobs.personio.com'], domain: 'personio.com', gapMs: { gentle: 3000, normal: 2000, fast: 1200 }, minEvery: 30 * MIN, pauseMs: 15 * MIN, text: true, inHost: true, xml: true },
  // Each company on its own host, 20 postings a request, newest first, dates as "Posted 3 Days Ago". Mostly large companies:
  // read for companies someone follows or a job link named, not from the public list.
  workday: { api: ['*.myworkdayjobs.com'], domain: 'myworkdayjobs.com', gapMs: { gentle: 4000, normal: 3000, fast: 2000 }, minEvery: 10 * MIN, pauseMs: 30 * MIN, text: false, page: 20, firstPage: true, ownDenial: true },
};

/** The systems whose boards the feed reads, in the order they are shown. */
export const BOARD_SITES = Object.keys(BOARDS) as BoardAts[];

export const isBoardSite = (ats: string | undefined): ats is BoardAts => !!ats && Object.hasOwn(BOARDS, ats);

/** The system's name as people write it; the word itself for one that is not known. */
export const siteName = (ats: string): string => (Object.hasOwn(FORM_SITES, ats) ? FORM_SITES[ats as FormKind].name : ats);

const onHost = (host: string, pattern: string) => (pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : host === pattern);

/** The system whose application forms are on this host. */
export function formSiteOf(host: string): FormKind | undefined {
  const h = host.toLowerCase();
  return (Object.keys(FORM_SITES) as FormKind[]).find((k) => FORM_SITES[k].forms.some((p) => onHost(h, p)));
}

/** The system whose pages are on this host: its own domain or any host under it. */
export function boardSiteOf(host: string): BoardAts | undefined {
  const h = host.toLowerCase();
  return BOARD_SITES.find((k) => h === BOARDS[k].domain || h.endsWith(`.${BOARDS[k].domain}`));
}

/** "greenhouse|lever|…" for a pattern that has to name every board system. */
export const BOARD_ALT = BOARD_SITES.join('|');
