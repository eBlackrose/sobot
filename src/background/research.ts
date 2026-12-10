import { patchJob } from '../shared/db';
import { siteGuess } from '../shared/logo';
import { notThePage, researchPages, siteText } from '../shared/research';
import type { Job } from '../shared/types';

/** A company's website is read again after this long. */
const AGAIN_MS = 30 * 24 * 60 * 60_000;

/** May Sobot read this website? Only after the person allowed it in Chrome's own prompt (the button on the Emails page). */
export const maySee = (domain: string): Promise<boolean> => chrome.permissions.contains({ origins: [`https://${domain}/*`] }).catch(() => false);

async function page(url: string): Promise<string | undefined> {
  try {
    const res = await fetch(url, { credentials: 'omit', redirect: 'follow', signal: AbortSignal.timeout(15_000) });
    if (res.status !== 200 || !/html/i.test(res.headers.get('content-type') ?? '')) return undefined;
    return (await res.text()).slice(0, 1_500_000);
  } catch {
    return undefined;
  }
}

/**
 * What the company says about itself on its own website, read once per job's company and kept with the job.
 * Nothing when the website is not known, when the person has not allowed reading websites, or when the site
 * shows a check for robots: that is left alone, never worked around.
 */
export async function companySite(job: Job): Promise<string | undefined> {
  if (job.research && job.research.at + AGAIN_MS > Date.now()) return job.research.text || undefined;
  const domain = (job.companyDomain || siteGuess(job.company, job.description) || '').toLowerCase().replace(/^www\./, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || !(await maySee(domain))) return undefined;
  const [home, about] = researchPages(domain);
  const first = await page(home);
  let text = first ? siteText(first) : '';
  // A front page that is one slogan: the about page says what the company does.
  if (first && !notThePage(first) && text.length < 400) {
    const more = await page(about);
    if (more) text = [text, siteText(more)].filter(Boolean).join('\n').slice(0, 1800);
  }
  await patchJob(job.id, { research: { at: Date.now(), text } });
  return text || undefined;
}
