import { FORM_SITES, formSiteOf } from './kinds';
import type { AtsKind, CompanyInfo, Job } from './types';

export interface AtsRef {
  ats: AtsKind;
  token?: string; // company board slug
  jobId?: string;
  /** The site's EU host (Lever). */
  eu?: boolean;
  /** True when the URL is (or contains) the application form itself. */
  isApplyPage: boolean;
}

/** A path part as text. A badly escaped one stays as it is, so a strange link never throws. */
const plain = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/** Recognise an ATS job URL. Pure and synchronous so it can run anywhere. */
export function parseAtsUrl(raw: string): AtsRef | undefined {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  const h = u.hostname;
  const p = u.pathname.split('/').filter(Boolean);
  const q = (name: string) => u.searchParams.get(name) || undefined;

  if (/(^|\.)greenhouse\.io$/.test(h)) {
    // Embedded pages name the board after "for=": "embed" itself is never a board.
    if (p[0] === 'embed') {
      const form = p[1] === 'job_app';
      return { ats: 'greenhouse', token: q('for'), jobId: (form ? q('token') : undefined) ?? q('gh_jid'), isApplyPage: form };
    }
    if (p[1] === 'jobs' && p[2]) return { ats: 'greenhouse', token: p[0], jobId: p[2], isApplyPage: true };
    if (p[0] && /^(job-)?boards/.test(h)) return { ats: 'greenhouse', token: p[0], jobId: q('gh_jid'), isApplyPage: false };
    return { ats: 'greenhouse', jobId: q('gh_jid'), isApplyPage: false };
  }
  const lever = h.match(/^jobs\.(eu\.)?lever\.co$/);
  if (lever) return { ats: 'lever', token: p[0], jobId: p[1], ...(lever[1] ? { eu: true } : {}), isApplyPage: p[2] === 'apply' };
  if (h === 'jobs.ashbyhq.com') {
    // "/acme/form/..." is a form that belongs to no posting and "/acme/embed" is the board's script: neither word is a posting id.
    const jobId = p[1] === 'form' || p[1] === 'embed' ? undefined : p[1];
    return { ats: 'ashby', token: p[0] && plain(p[0]), jobId, isApplyPage: p[2] === 'application' || !!p[1] };
  }
  if (h === 'apply.workable.com') {
    const j = p.indexOf('j');
    // The short link apply.workable.com/j/CODE names the posting but not the company: "j" is not a board.
    return { ats: 'workable', token: j === 0 ? undefined : p[0], jobId: j >= 0 ? p[j + 1] : undefined, isApplyPage: p.includes('apply') };
  }
  if (h.endsWith('.recruitee.com')) {
    // acme.recruitee.com/o/senior-engineer is a posting, and "/c/new" behind it is its form.
    const jobId = p[0] === 'o' ? p[1] : undefined;
    return { ats: 'recruitee', token: h.slice(0, -'.recruitee.com'.length), jobId, isApplyPage: !!jobId && p[2] === 'c' };
  }
  if (h === 'jobs.gem.com') return { ats: 'gem', token: p[0], jobId: p[1], isApplyPage: !!p[1] };
  if (h.endsWith('.teamtailor.com')) {
    // acme.teamtailor.com/jobs/1234567-senior-engineer is a posting, with a language in front on some sites ("/en/jobs/…").
    // The number names it; "/applications/new" behind it is its form.
    const at = p[0] === 'jobs' ? 0 : p[1] === 'jobs' ? 1 : -1;
    const jobId = at < 0 ? undefined : p[at + 1]?.match(/^\d+/)?.[0];
    return { ats: 'teamtailor', token: h.slice(0, -'.teamtailor.com'.length), jobId, isApplyPage: !!jobId && p[at + 2] === 'applications' };
  }
  if (h.endsWith('.jobs.personio.com')) {
    // acme.jobs.personio.com/job/1234567 is a posting; the form is further down the same page.
    const jobId = p[0] === 'job' ? p[1]?.match(/^\d+/)?.[0] : undefined;
    return { ats: 'personio', token: h.slice(0, -'.jobs.personio.com'.length), jobId, isApplyPage: false };
  }
  const workday = h.match(/^([a-z0-9_-]+)\.(wd\d+)\.myworkdayjobs\.com$/i);
  if (workday) {
    // acme.wd5.myworkdayjobs.com/en-US/careers/job/Austin/Engineer_R1: a language, the job site's name, and after "job" the place and the posting.
    // The board is the company, its data centre and its job site: one company can have several sites.
    const at = /^[a-z]{2}-[a-z]{2}$/i.test(p[0] ?? '') ? 1 : 0;
    const site = p[at];
    if (!site || site === 'wday') return { ats: 'workday', isApplyPage: false };
    const rest = p.slice(at + 1);
    const end = rest.indexOf('apply');
    const path = end < 0 ? rest : rest.slice(0, end);
    const jobId = path[0] === 'job' && path.length > 1 ? plain(path[path.length - 1]) : undefined;
    return { ats: 'workday', token: `${workday[1]}.${workday[2]}/${site}`.toLowerCase(), jobId, isApplyPage: end >= 0 };
  }
  if (/\.myworkdayjobs\.com$/.test(h)) return { ats: 'workday', isApplyPage: p.includes('apply') };
  if (/smartrecruiters\.com$/.test(h)) {
    // The id is the number in front: "743999999-senior-engineer" and "743999999" are one posting.
    // Only its job pages name a company first: "www.smartrecruiters.com/blog" and "api.smartrecruiters.com/v1" do not.
    if (h !== 'jobs.smartrecruiters.com' && h !== 'careers.smartrecruiters.com') return { ats: 'smartrecruiters', isApplyPage: false };
    return { ats: 'smartrecruiters', token: p[0], jobId: p[1]?.match(/^\d+/)?.[0] ?? p[1], isApplyPage: true };
  }
  if (/\.bamboohr\.com$/.test(h)) return { ats: 'bamboohr', token: h.split('.')[0], jobId: p[1], isApplyPage: true };
  if (h === 'ats.rippling.com') {
    // Some links start with a language part: ats.rippling.com/en-US/acme/jobs/ID.
    const i = p.length > 1 && p[1] !== 'jobs' && /^[a-z]{2}-[a-z]{2}$/i.test(p[0]) ? 1 : 0;
    // A language alone ("ats.rippling.com/en-US") names no company. A company's own name is written in small letters ("go-to").
    if (p.length === 1 && /^[a-z]{2}-[A-Z]{2}$/.test(p[0])) return { ats: 'rippling', isApplyPage: false };
    return { ats: 'rippling', token: p[i], jobId: p[i + 2], isApplyPage: true };
  }

  // A board shown inside the company's own careers page: the link names the posting, not the board.
  const gh = q('gh_jid');
  if (gh) return { ats: 'greenhouse', jobId: gh, isApplyPage: false };
  const ashby = q('ashby_jid');
  if (ashby) return { ats: 'ashby', jobId: ashby, isApplyPage: false };
  return undefined;
}

/** The job system whose application forms are at this address, or nothing. */
function formSite(url: string | undefined) {
  try {
    return formSiteOf(new URL(url ?? '').hostname);
  } catch {
    return undefined;
  }
}

/** True when the address is on a site where Sobot's form filler runs. The sites are listed in kinds.ts. */
export const fillable = (url: string | undefined): boolean => !!formSite(url);

/** True when the form at this address is one Sobot may submit without a person: a system whose form a test has gone through to the end. */
export function autoSite(url: string | undefined): boolean {
  const k = formSite(url);
  return !!k && FORM_SITES[k].auto;
}

/** The name of the job system a form is on ("SmartRecruiters"), or nothing for a site Sobot does not know. */
export function formSiteName(url: string | undefined): string | undefined {
  const k = formSite(url);
  return k && FORM_SITES[k].name;
}

/** Sites whose posting ids are unique across the whole site, so the id alone names a posting. */
const ID_SITES: AtsKind[] = ['greenhouse', 'lever', 'ashby', 'workable'];
const SITES = Object.keys(FORM_SITES) as AtsKind[];
/** What the short Workable link was saved under while "j" was still read as a board. */
const OLD_SHORT = 'workable:j:';

/** The key of a page that is not a known posting: its address without the question-mark part and the form's own step. */
function pageKey(url: string): string {
  try {
    const u = new URL(url);
    return `url:${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/(apply|application)\/?$/, '').replace(/\/$/, '')}`;
  } catch {
    return `url:${url}`;
  }
}

/**
 * The key older versions saved this link under, where it was another one, so rows saved then are still found.
 * Only a key that held the posting's id: for a "?gh_jid=77" link the old key was the page's address, the same
 * for every job on that page, and looking a posting up under it would find a different job.
 */
function oldKey(url: string, r: AtsRef): string | undefined {
  const id = r.jobId!;
  // Full links get it too: a row saved from the short link has to be found when the board lists the posting.
  if (r.ats === 'workable') return OLD_SHORT + id;
  // Before Sobot read Workday boards, a Workday link was saved under the address of its page.
  if (r.ats === 'workday') return pageKey(url);
  const path = new URL(url).pathname.split('/').filter(Boolean);
  if (r.ats === 'smartrecruiters') return r.token && `${r.ats}:${r.token.toLowerCase()}:${path[1]}`;
  if (r.token) return undefined;
  // A company's own page that has the id in its path too ("/jobs/77?gh_jid=77") was saved under a key that is still right.
  return path.some((s) => s === id || s.endsWith(`-${id}`) || s.startsWith(`${id}-`)) ? pageKey(url) : undefined;
}

/** Every key a posting may be stored under. The first is the one a new row gets; the rest are other names for the same posting. */
export function jobKeys(url: string): string[] {
  const r = parseAtsUrl(url);
  const bare = !!r && ID_SITES.includes(r.ats);
  if (!r?.jobId || (!r.token && !bare)) return [pageKey(url)];
  const keys = [r.token && `${r.ats}:${r.token.toLowerCase()}:${r.jobId}`, bare && `${r.ats}:?:${r.jobId}`, oldKey(url, r)];
  return [...new Set(keys.filter((k): k is string => !!k))];
}

/** Stable identity for a posting, used to prevent duplicate applications. */
export const jobKey = (url: string): string => jobKeys(url)[0];

/** True for a key that names site, board and posting: "greenhouse:acme:77". The same key scoped to a profile ("p1~greenhouse:acme:77") counts too. */
export const strongKey = (key: string): boolean => {
  const k = key.replace(/^[^:~]*~/, '');
  const [ats, token, id] = k.split(':');
  return SITES.includes(ats as AtsKind) && !!token && token !== '?' && !!id && !k.startsWith(OLD_SHORT);
};

/** URL of the application form for a known posting. */
export function applyUrlFor(ats: AtsKind, token: string, jobId: string): string {
  switch (ats) {
    case 'greenhouse':
      return `https://job-boards.greenhouse.io/${token}/jobs/${jobId}`;
    case 'lever':
      return `https://jobs.lever.co/${token}/${jobId}/apply`;
    case 'ashby':
      return `https://jobs.ashbyhq.com/${encodeURIComponent(token)}/${jobId}/application`;
    case 'workable':
      return `https://apply.workable.com/${token}/j/${jobId}/apply/`;
    case 'workday': {
      // The posting's page; the application needs an account with that company.
      const [host, site] = token.split('/');
      return `https://${host}.myworkdayjobs.com/${site}/job/${encodeURIComponent(jobId)}`;
    }
    case 'recruitee':
      return `https://${token}.recruitee.com/o/${jobId}/c/new`;
    case 'gem':
      return `https://jobs.gem.com/${token}/${jobId}`;
    case 'teamtailor':
      // The posting's own page: the site adds the words of the title to the address by itself.
      return `https://${token}.teamtailor.com/jobs/${jobId}`;
    case 'personio':
      // The posting's own page in English, which is the language its text is read in.
      return `https://${token}.jobs.personio.com/job/${jobId}?language=en`;
    case 'rippling':
      // The posting's own page; the form is behind its "Apply" button.
      return `https://ats.rippling.com/${token}/jobs/${jobId}`;
    case 'smartrecruiters':
      // The posting's own page; the form is behind its "I'm interested" button.
      return `https://jobs.smartrecruiters.com/${token}/${jobId}`;
    default:
      return '';
  }
}

/** The page with the form itself. Lever, Ashby and Workable show the posting first and keep the form one page further. */
export function formUrl(url: string): string {
  const r = parseAtsUrl(url);
  const end = { lever: 'apply', ashby: 'application', workable: 'apply' }[r?.ats as string];
  // Only on the site itself: a company's own page with "?ashby_jid=" has no such step.
  if (!r?.jobId || !end || !fillable(url)) return url;
  const u = new URL(url);
  const path = u.pathname.replace(/\/$/, '');
  if (!path.endsWith(`/${end}`)) u.pathname = `${path}/${end}`;
  return u.href;
}

// "Labs" is not one of them: a board calls the company "brightlabs" where a job site writes "Bright Labs", and both must give one key.
const LEGAL_END = /[\s,]+(inc|llc|ltd|limited|corp|corporation|co|company|gmbh|plc|pbc)\.?$/;

/** A company name reduced to what identifies it: "Acme, Inc." and "The Acme" both give "acme". */
export function companyKey(name: string): string {
  let s = name.toLowerCase().trim().replace(/&/g, ' and ').replace(/^the\s+/, '');
  for (let i = 0; i < 2; i++) s = s.replace(LEGAL_END, '');
  return s.replace(/[^a-z0-9]+/g, '');
}

/** A title reduced the same way: "Sr. Full-Stack Engineer" and "Senior Full Stack Engineer" are one. Level words stay. */
export const titleKey = (title: string) =>
  title
    .toLowerCase()
    .replace(/\bsr\b\.?/g, 'senior')
    .replace(/\bjr\b\.?/g, 'junior')
    .replace(/[^a-z0-9]+/g, '');

/** One opening for one profile, whatever link it came under. Stored on the job and indexed. */
export const dupKey = (profileId: string, company: string, title: string) => `${profileId}|${companyKey(company)}|${titleKey(title)}`;

/** Loose key for "same company, same title" duplicates across sources. */
export const looseKey = (company: string, title: string) =>
  `${company}|${title}`.toLowerCase().replace(/[^a-z0-9|]+/g, '');

/** Site and id of every posting a row's links name, as "greenhouse:77". */
const postingsOf = (j: Pick<Job, 'url' | 'applyUrl'>) =>
  [j.applyUrl, j.url].flatMap((link) => {
    const r = link ? parseAtsUrl(link) : undefined;
    return r?.jobId ? [`${r.ats}:${r.jobId.toLowerCase()}`] : [];
  });

/**
 * Can two rows of the same company and title be the same posting? Not when both have a posting id on the same site and the ids differ
 * (the US copy and the Canada copy are two postings). A row whose links name no posting, such as a job site's redirect link, can be either one.
 */
export function sameOpening(a: Pick<Job, 'url' | 'applyUrl'>, b: Pick<Job, 'url' | 'applyUrl'>): boolean {
  const mine = postingsOf(a);
  const theirs = postingsOf(b);
  if (mine.some((k) => theirs.includes(k))) return true;
  const site = (k: string) => k.slice(0, k.indexOf(':'));
  return !mine.some((k) => theirs.some((t) => site(t) === site(k)));
}

/** Site and posting id a key names, as "greenhouse:77", for "greenhouse:acme:77", "greenhouse:?:77" and the same keys scoped to a profile. Nothing for the key of a page. */
const postingOfKey = (key: string): string | undefined => {
  const k = key.replace(/^[^:~]*~/, '');
  const first = k.indexOf(':');
  const last = k.lastIndexOf(':');
  // A board name may hold a colon (Ashby), an id never does: the id is what follows the last one.
  if (first < 0 || last === first || last === k.length - 1 || !SITES.includes(k.slice(0, first) as AtsKind)) return undefined;
  return `${k.slice(0, first)}:${k.slice(last + 1).toLowerCase()}`;
};

/**
 * May a saved row of the same company and title take in the posting that comes under `keys`? Not when the two name different postings on one site:
 * by their links (sameOpening), or by the keys the row is known under. The keys count for a row whose links are a job site's redirect:
 * once the board's US posting was joined to it, the Canada copy has to become a row of its own.
 */
export function joinable(row: Pick<Job, 'id' | 'keys' | 'url' | 'applyUrl'>, incoming: Pick<Job, 'url' | 'applyUrl'>, keys: string[]): boolean {
  if (!sameOpening(row, incoming)) return false;
  const named = (list: string[]) => list.map(postingOfKey).filter((k): k is string => !!k);
  const mine = named([row.id, ...(row.keys ?? [])]);
  const theirs = named(keys);
  if (mine.some((k) => theirs.includes(k))) return true;
  const site = (k: string) => k.slice(0, k.indexOf(':'));
  return !mine.some((k) => theirs.some((t) => site(t) === site(k)));
}

/**
 * A stored job with its opening key and the other keys of its link, when it lacks them: a row saved before they existed, or one from an old backup.
 * Undefined when it has both. The keys are those of the link the row's id was made from, scoped to its profile, without the id itself.
 * `scope` is `scopedId` from settings.ts, handed in so that this file stays free of imports.
 */
export function keyedJob(j: Job, scope: (profileId: string, key: string) => string, firstProfile: string): Job | undefined {
  const profileId = j.profileId ?? firstProfile;
  // The profile is written too: the database upgrade from version 1 gives rows their profile in a step that runs beside this one,
  // and this row, written last, must not take it away again.
  const next: Job = { ...j, profileId };
  if (!j.dupKey && j.company && j.title) next.dupKey = dupKey(profileId, j.company, j.title);
  if (!Array.isArray(j.keys)) {
    const link = j.applyUrl || j.url;
    next.keys = link ? [...new Set(jobKeys(link).map((k) => scope(profileId, k)))].filter((k) => k !== j.id) : [];
  }
  return next.dupKey !== j.dupKey || next.keys !== j.keys || next.profileId !== j.profileId ? next : undefined;
}

const empty = (v: unknown) => v === undefined || v === null || v === '';

/**
 * An existing row joined with what another source says about the same posting. Pure: returns the new row.
 * `incomingKeys` are scoped to the profile, as the row's id is. Gaps are filled and the keys are added, whatever the row's status.
 * Only a row that is still new takes the employer's own link and date in place of a job site's: after that the row
 * is the record of what was applied to. Status, history, score and everything else stay as they are.
 */
export function mergeJob(existing: Job, incoming: Partial<Job>, incomingKeys: string[]): Job {
  const out: Job = { ...existing };
  const fill = <K extends keyof Job>(k: K) => {
    if (empty(out[k]) && !empty(incoming[k])) out[k] = incoming[k] as Job[K];
  };
  for (const k of ['description', 'companyDomain', 'applyUrl', 'location', 'salary', 'logo', 'remote'] as const) fill(k);
  // A date and what kind of date it is belong together.
  if (out.postedAt === undefined && incoming.postedAt !== undefined) Object.assign(out, { postedAt: incoming.postedAt, postedKind: incoming.postedKind });
  if (incoming.companyInfo) {
    const known = Object.fromEntries(Object.entries(existing.companyInfo ?? {}).filter(([, v]) => !empty(v)));
    out.companyInfo = { ...incoming.companyInfo, ...known } as CompanyInfo;
  }

  const ownBoard = incoming.source === 'watchlist' || incoming.source === 'board';
  if (existing.status === 'new' && ownBoard && fillable(incoming.applyUrl)) {
    out.applyUrl = incoming.applyUrl;
    if (incoming.url) out.url = incoming.url;
    if (incoming.ats) out.ats = incoming.ats;
    if (incoming.postedAt !== undefined) Object.assign(out, { postedAt: incoming.postedAt, postedKind: incoming.postedKind });
  }

  const keys = [...new Set([...(existing.keys ?? []), ...incomingKeys])].filter((k) => k !== existing.id);
  if (keys.length || existing.keys) out.keys = keys;
  if (!out.dupKey) out.dupKey = dupKey(existing.profileId, existing.company, existing.title);
  return out;
}
