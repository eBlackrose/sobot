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
  /** Jobright's own match score, 0-100. */
  score?: number;
  scoreReason?: string;
  /** Funding stage, size and funding: useful when you only want startups. */
  companyFacts?: string;
  postedAt?: number;
  /** True when Jobright lists the job as already applied to. */
  applied?: boolean;
}

const list = (title: string, items: unknown) => (Array.isArray(items) && items.length ? `${title}:\n${items.map((x) => `- ${String(x)}`).join('\n')}` : '');
const host = (u: unknown) => {
  try {
    return new URL(String(u)).hostname.replace(/^www\./, '').toLowerCase() || undefined;
  } catch {
    return undefined;
  }
};

/** Read the job data Jobright embeds in a job page. Returns nothing if the page has a different shape. */
export function parseJobrightPage(html: string): JobrightJob | undefined {
  const at = html.indexOf('id="__NEXT_DATA__"');
  if (at < 0) return undefined;
  const start = html.indexOf('>', at) + 1;
  let data: any;
  try {
    data = JSON.parse(html.slice(start, html.indexOf('</script>', start)));
  } catch {
    return undefined;
  }
  const src = data?.props?.pageProps?.dataSource;
  const j = src?.jobResult;
  const c = src?.companyResult ?? {};
  if (!j?.jobId || !j.jobTitle || !c.companyName) return undefined;
  const apply = [j.applyLink, j.originalUrl].find((u) => typeof u === 'string' && /^https?:\/\//.test(u));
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
  const facts = [c.fundraisingCurrentStage, c.companySize, c.fundraisingTotalFunding && `${c.fundraisingTotalFunding} raised`, c.companyFoundYear && `founded ${c.companyFoundYear}`, j.isH1bSponsor && 'H-1B sponsor'].filter(Boolean).join(' · ');
  const score = Number(src.displayScore ?? j.displayScore);
  // Jobright publish times are UTC without a zone marker.
  const posted = typeof j.publishTime === 'string' ? Date.parse(`${j.publishTime.replace(' ', 'T')}Z`) : NaN;
  return {
    id: String(j.jobId),
    title: String(j.jobTitle),
    company: String(c.companyName),
    location: j.jobLocation || undefined,
    remote: !!j.isRemote || /remote/i.test(j.workModel ?? ''),
    url: `https://jobright.ai/jobs/info/${j.jobId}`,
    applyUrl: apply,
    description: description || undefined,
    companyDomain: host(c.companyURL),
    score: Number.isFinite(score) ? Math.round(score) : undefined,
    scoreReason: src.rankDesc ? `Jobright: ${src.rankDesc}` : undefined,
    companyFacts: facts || undefined,
    postedAt: Number.isFinite(posted) ? posted : undefined,
  };
}
