import { siteGuess } from './logo';
import { corpus } from './resume';
import { companyInfo, infoLine, startupVerdict } from './startup';
import { isTech, mentions, techIn, uniqueTerms } from './tech';
import type { Job, Profile, Settings } from './types';

/** What the sidebar on an application form says about the job. Built in the background, where the posting's text is. */
export interface JobCard {
  company: string;
  title: string;
  /** Pictures to try in order: the company's logo, then the icon of its website. */
  logos: string[];
  /** Fit, 0 to 100; missing while the job has no score yet. */
  score?: number;
  reason?: string;
  /** Short facts: where, company stage and size, pay. */
  facts: string[];
  startup: boolean;
  /** The main technologies the posting asks for, and whether the profile shows each. */
  stack: { name: string; have: boolean }[];
  /** Requirements the profile shows no sign of. */
  gaps: string[];
}

const STACK_MAX = 12;
const money = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

/** The technologies a posting asks for, most important first: what it must have, then what it names elsewhere. */
export function stackOf(j: Pick<Job, 'title' | 'description' | 'analysis'>): string[] {
  const a = j.analysis;
  const named = a ? [...a.mustHave, ...a.keywords, ...a.niceToHave] : [];
  // Single technologies as the reading wrote them, then any a must-have phrase or the posting's own text names.
  const terms = [...named.filter(isTech), ...named.filter((t) => !isTech(t)).flatMap(techIn), ...techIn(`${j.title}\n${j.description ?? ''}`)];
  return uniqueTerms(terms).slice(0, STACK_MAX);
}

export function jobCard(j: Job, p: Profile, s: Pick<Settings, 'startupMaxSize' | 'startupMaxAge'>): JobCard {
  const info = companyInfo(j);
  const a = j.analysis;
  const pay = a && (a.salaryMin > 0 || a.salaryMax > 0) ? `${[a.salaryMin, a.salaryMax].filter((n) => n > 0).map(money).join('–')} ${a.salaryCurrency || ''}`.trim() : '';
  const domain = j.companyDomain || siteGuess(j.company, j.description);
  const mine = corpus(p);
  return {
    company: j.company,
    title: j.title,
    logos: [j.logo, domain && `https://icons.duckduckgo.com/ip3/${encodeURIComponent(domain)}.ico`].filter((x): x is string => !!x),
    score: typeof j.score === 'number' ? Math.round(j.score) : undefined,
    reason: j.scoreReason || undefined,
    facts: [j.remote ? `Remote${j.location && !/remote/i.test(j.location) ? ` · ${j.location}` : ''}` : j.location, a?.level, infoLine(info), pay].filter((x): x is string => !!x),
    startup: startupVerdict(info, s).kind === 'yes',
    stack: stackOf(j).map((name) => ({ name, have: mentions(mine, name) })),
    gaps: (a?.gaps ?? []).slice(0, 4),
  };
}
