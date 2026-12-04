import type { AtsKind } from './types';

export interface AtsRef {
  ats: AtsKind;
  token?: string; // company board slug
  jobId?: string;
  /** True when the URL is (or contains) the application form itself. */
  isApplyPage: boolean;
}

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

  if (/(^|\.)greenhouse\.io$/.test(h)) {
    if (p[0] === 'embed' && p[1] === 'job_app') {
      return { ats: 'greenhouse', token: u.searchParams.get('for') ?? undefined, jobId: u.searchParams.get('token') ?? undefined, isApplyPage: true };
    }
    if (p[1] === 'jobs' && p[2]) return { ats: 'greenhouse', token: p[0], jobId: p[2], isApplyPage: true };
    if (p[0] && /^(job-)?boards/.test(h)) return { ats: 'greenhouse', token: p[0], isApplyPage: false };
    return { ats: 'greenhouse', isApplyPage: false };
  }
  if (/^jobs\.(eu\.)?lever\.co$/.test(h)) {
    return { ats: 'lever', token: p[0], jobId: p[1], isApplyPage: p[2] === 'apply' };
  }
  if (h === 'jobs.ashbyhq.com') {
    return { ats: 'ashby', token: p[0] && decodeURIComponent(p[0]), jobId: p[1], isApplyPage: p[2] === 'application' || !!p[1] };
  }
  if (h === 'apply.workable.com') {
    const j = p.indexOf('j');
    return { ats: 'workable', token: p[0], jobId: j >= 0 ? p[j + 1] : undefined, isApplyPage: p.includes('apply') };
  }
  if (/\.myworkdayjobs\.com$/.test(h)) return { ats: 'workday', token: h.split('.')[0], isApplyPage: p.includes('apply') };
  if (/smartrecruiters\.com$/.test(h)) return { ats: 'smartrecruiters', token: p[0], jobId: p[1], isApplyPage: true };
  if (/\.bamboohr\.com$/.test(h)) return { ats: 'bamboohr', token: h.split('.')[0], jobId: p[1], isApplyPage: true };
  if (h === 'ats.rippling.com') return { ats: 'rippling', token: p[0], jobId: p[2], isApplyPage: true };

  // Greenhouse boards embedded in a company's own careers page.
  const gh = u.searchParams.get('gh_jid');
  if (gh) return { ats: 'greenhouse', jobId: gh, isApplyPage: false };
  return undefined;
}

/** Stable identity for a posting, used to prevent duplicate applications. */
export function jobKey(url: string): string {
  const r = parseAtsUrl(url);
  if (r?.jobId && r.token) return `${r.ats}:${r.token.toLowerCase()}:${r.jobId}`;
  try {
    const u = new URL(url);
    return `url:${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/(apply|application)\/?$/, '').replace(/\/$/, '')}`;
  } catch {
    return `url:${url}`;
  }
}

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
    default:
      return '';
  }
}

/** Loose key for "same company, same title" duplicates across sources. */
export const looseKey = (company: string, title: string) =>
  `${company}|${title}`.toLowerCase().replace(/[^a-z0-9|]+/g, '');
