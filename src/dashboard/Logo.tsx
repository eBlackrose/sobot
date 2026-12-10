import { useMemo, useState } from 'react';
import { siteGuess } from '../shared/logo';
import type { Job } from '../shared/types';

/** The company's logo: the one the job source gave, else the icon of its website (the one saved, else the one its posting names), else its first letter. */
export function Logo({ j, big }: { j: Pick<Job, 'company' | 'companyDomain' | 'logo'> & Partial<Pick<Job, 'description'>>; big?: boolean }) {
  const domain = useMemo(() => j.companyDomain || siteGuess(j.company, j.description), [j.companyDomain, j.company, j.description]);
  const sources = [j.logo, domain && `https://icons.duckduckgo.com/ip3/${encodeURIComponent(domain)}.ico`].filter((x): x is string => !!x);
  const [failed, setFailed] = useState(0);
  const src = sources[failed];
  const cls = big ? 'logo big' : 'logo';
  return src ? (
    <img className={cls} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(failed + 1)} />
  ) : (
    <span className={`${cls} letter`} aria-hidden="true">
      {j.company.trim().charAt(0).toUpperCase()}
    </span>
  );
}
