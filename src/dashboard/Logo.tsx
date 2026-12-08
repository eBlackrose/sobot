import { useState } from 'react';
import type { Job } from '../shared/types';

/** The company's logo: the one the job source gave, else the icon of its website, else its first letter. */
export function Logo({ j, big }: { j: Pick<Job, 'company' | 'companyDomain' | 'logo'>; big?: boolean }) {
  const sources = [j.logo, j.companyDomain && `https://icons.duckduckgo.com/ip3/${encodeURIComponent(j.companyDomain)}.ico`].filter((x): x is string => !!x);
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
