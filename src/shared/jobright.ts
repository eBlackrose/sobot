import type { CompanyInfo } from './types';

/** One job as read from a Jobright job page (jobright.ai/jobs/info/<id>). */
export interface JobrightJob {
  id: string;
  title: string;
  company: string;
  location?: string;
  remote?: boolean;
  /** The Jobright page for the job. */
  url: string;
  /** The employer's own application link; only present when signed in to Jobright. */
  applyUrl?: string;
  description?: string;
  companyDomain?: string;
  logo?: string;
  /** Jobright's own match score, 0-100. */
  score?: number;
  scoreReason?: string;
  /** Funding stage, size, funding and founding year: what decides whether it is a startup. */
  companyInfo?: CompanyInfo;
  postedAt?: number;
  /** True when Jobright lists the job as already applied to. */
  applied?: boolean;
  appliedOn?: number;
  outcome?: 'interview' | 'offer' | 'rejected';
}

const list = (title: string, items: unknown) => (Array.isArray(items) && items.length ? `${title}:\n${items.map((x) => `- ${String(x)}`).join('\n')}` : '');
const host = (u: unknown) => {
  try {
    return new URL(String(u)).hostname.replace(/^www\./, '').toLowerCase() || undefined;
  } catch {
    return undefined;
  }
};

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const web = (v: unknown) => (typeof v === 'string' && /^https?:\/\//.test(v) ? v : undefined);

/** One job as Jobright hands it out, on a job page and in its lists: the job, its company and the match score. */
export function jobFromData(src: any): JobrightJob | undefined {
  const j = src?.jobResult;
  const c = src?.companyResult ?? {};
  if (!j?.jobId || !j.jobTitle || !c.companyName) return undefined;
  const apply = [j.applyLink, j.originalUrl].find(web);
  const description = [
    j.jobSummary,
    list('Responsibilities', j.coreResponsibilities),
    list('Must have', j.qualifications?.mustHave),
    list('Nice to have', j.qualifications?.preferredHave),
    list('Benefits', j.benefitsSummaries),
    j.jobLocationDescription && `Location notes: ${j.jobLocationDescription}`,
    c.companyDesc && `About ${c.companyName}: ${c.companyDesc}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  const founded = Number(c.companyFoundYear);
  const info: CompanyInfo = {
    stage: c.fundraisingCurrentStage ? String(c.fundraisingCurrentStage) : undefined,
    size: c.companySize ? String(c.companySize).replace(/\s*(employees|people)$/i, '') : undefined,
    founded: Number.isInteger(founded) && founded > 1800 ? founded : undefined,
    funding: c.fundraisingTotalFunding ? String(c.fundraisingTotalFunding) : undefined,
    sponsorsVisa: j.isH1bSponsor ? true : undefined,
    agency: c.isAgency === true ? true : undefined,
    about: str(c.gptShortDescription),
    industry: Array.isArray(c.companyGptCategories) && c.companyGptCategories.length ? c.companyGptCategories.slice(0, 4).join(', ') : str(c.companyCategories),
    hq: str(c.companyLocation),
    investors: Array.isArray(c.fundraisingKeyInvestors) ? c.fundraisingKeyInvestors.filter((x: unknown) => typeof x === 'string').slice(0, 5).join(', ') || undefined : str(c.fundraisingKeyInvestors),
    linkedin: web(c.companyLinkedinURL),
    crunchbase: web(c.companyCrunchbaseURL),
  };
  const score = Number(src.displayScore ?? j.displayScore);
  // Jobright publish times are UTC without a zone marker.
  const posted = typeof j.publishTime === 'string' ? Date.parse(`${j.publishTime.replace(' ', 'T')}Z`) : NaN;
  return {
    id: String(j.jobId),
    title: String(j.jobTitle),
    company: String(c.companyName),
    location: j.jobLocation || undefined,
    // The work model is the exact one; the flag is also set for some hybrid jobs.
    remote: str(j.workModel) ? /^(fully )?remote/i.test(j.workModel.trim()) : !!j.isRemote,
    url: `https://jobright.ai/jobs/info/${j.jobId}`,
    applyUrl: apply,
    description: description || undefined,
    companyDomain: host(c.companyURL),
    logo: web(j.jdLogo),
    score: Number.isFinite(score) ? Math.round(score) : undefined,
    scoreReason: src.rankDesc ? `Jobright: ${src.rankDesc}` : undefined,
    companyInfo: Object.values(info).some((v) => v !== undefined) ? info : undefined,
    postedAt: Number.isFinite(posted) ? posted : undefined,
  };
}

/** Read the job data Jobright embeds in a job page. Returns nothing if the page has a different shape. */
export function parseJobrightPage(html: string): JobrightJob | undefined {
  const at = html.indexOf('id="__NEXT_DATA__"');
  if (at < 0) return undefined;
  const start = html.indexOf('>', at) + 1;
  try {
    return jobFromData(JSON.parse(html.slice(start, html.indexOf('</script>', start)))?.props?.pageProps?.dataSource);
  } catch {
    return undefined;
  }
}

/** Jobs a run read and did not save, by reason. */
export interface LeftOut {
  /** Another kind of role than the person is going for. */
  role: number;
  /** Hybrid or on site. */
  place: number;
  /** Remote, but for people in another country, and not a strong enough match to try anyway. */
  abroad: number;
}

/** ", left out: 2 not remote, 1 only for another country" for the line that sums up a run; empty when nothing was left out. */
export function leftOutNote(l: LeftOut): string {
  const parts = [l.place && `${l.place} not remote`, l.abroad && `${l.abroad} only for another country`, l.role && `${l.role} another kind of role`].filter(Boolean);
  return parts.length ? `, left out: ${parts.join(', ')}` : '';
}

/** The address Jobright's own page asks for its recommended list, 20 jobs at a time from `position`. */
export const LIST_API = '/swan/recommend/list/jobs';

/** The next page of the list, asked the way the page itself asked (same sort), without making Jobright rebuild the list. */
export function listUrl(own: string | undefined, origin: string, position: number): string {
  const u = new URL(own ?? LIST_API, origin);
  for (const k of ['deeplink', 'reqJobIds', 'orionFeedbackRequestId', 'syncRerank']) u.searchParams.delete(k);
  if (!u.searchParams.has('sortCondition')) u.searchParams.set('sortCondition', '0');
  u.searchParams.set('refresh', 'false');
  u.searchParams.set('position', String(position));
  u.searchParams.set('count', '20');
  return u.toString();
}

/** Jobs in one answer of that address. Nothing (not an empty list) when the answer has a shape Sobot does not know. */
export function parseJobrightList(data: any): JobrightJob[] | undefined {
  const rows = data?.result?.jobList ?? data?.jobList;
  if (!Array.isArray(rows)) return undefined;
  const jobs = rows.map(jobFromData).filter((j): j is JobrightJob => !!j);
  return rows.length && !jobs.length ? undefined : jobs;
}
