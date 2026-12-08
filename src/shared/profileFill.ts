import type { Education, Profile, Project, WorkRole } from './types';

const US_STATES = new Set('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' '));

/** "ADA" and "ada" become "Ada"; mixed case such as "McDonald" is left alone. */
const nameCase = (s: string) => (s === s.toUpperCase() || s === s.toLowerCase() ? s.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase()) : s);
const link = (s: string) => (s && !/^https?:\/\//i.test(s) ? `https://${s}` : s);

/**
 * Contact details that can be read from the top of a resume without any AI, so
 * the profile starts filling the moment a file is uploaded.
 */
export function quickFacts(resumeText: string): Partial<Profile> {
  const head = resumeText.trim().split('\n').slice(0, 8).join('\n');
  const out: Partial<Profile> = {};
  const name = head.split('\n')[0].trim();
  if (/^\p{L}[\p{L}.'’-]*( \p{L}[\p{L}.'’-]*){1,3}$/u.test(name) && !/resume|curriculum|vitae|engineer|developer|manager/i.test(name)) {
    const parts = name.split(' ');
    out.firstName = parts[0];
    out.lastName = parts[parts.length - 1];
  }
  const email = head.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/)?.[0];
  if (email) out.email = email;
  const phone = head.match(/\+?\(?\d[\d ().-]{8,17}\d/)?.[0];
  const digits = phone?.replace(/\D/g, '').length ?? 0;
  if (phone && digits >= 10 && digits <= 15 && !/\b(19|20)\d\d\s*[-–]?\s*(19|20)\d\d\b/.test(phone)) out.phone = phone.trim();
  const linkedin = head.match(/(www\.)?linkedin\.com\/in\/[\w%-]+/i)?.[0];
  if (linkedin) out.linkedin = linkedin;
  const github = head.match(/github\.com\/[\w-]+/i)?.[0];
  if (github) out.github = github;
  const site = head.split(/[\s|•·,]+/).find((w) => /^(https?:\/\/)?([\w-]+\.)+(io|com|dev|me|net|org|co|app|ai|tech)(\/\S*)?$/i.test(w) && !/linkedin\.com|github\.com/i.test(w));
  if (site) out.portfolio = site;
  const place = head.match(/(?:^|[|•·\n])\s*(\p{Lu}[\p{L}.' -]+),\s*([A-Z]{2})\b/u);
  if (place && US_STATES.has(place[2])) {
    out.city = place[1].trim();
    out.state = place[2];
  }
  return out;
}

const isEmpty = (v: unknown) => (Array.isArray(v) ? !v.length : !v);

/**
 * What a parsed resume adds to a profile: only sections that are still empty,
 * never replacing anything the person typed.
 */
export function resumePatch(cur: Profile, got: Partial<Profile>, resumeText: string): Partial<Profile> {
  const g: Partial<Profile> = { ...got };
  for (const k of ['firstName', 'lastName'] as const) if (g[k]) g[k] = nameCase(g[k].trim());
  for (const k of ['linkedin', 'github', 'portfolio'] as const) if (g[k]) g[k] = link(g[k].trim());
  if (!g.country && US_STATES.has((g.state ?? '').trim().toUpperCase())) g.country = 'United States';
  // Only when the resume says it outright. Anything less certain stays a question for the person.
  if (/(?<!\bnon[- ]?|\bnot an? )\b(U\.?\s?S\.?A?\.?|United States|American) citizen\b/i.test(resumeText) && !cur.authorizedToWork && !cur.requiresSponsorship) {
    g.authorizedToWork = 'yes';
    g.requiresSponsorship = 'no';
    g.workAuthorization = 'U.S. citizen';
  }
  g.work = (g.work ?? []).map((w): WorkRole => ({ ...w, id: crypto.randomUUID().slice(0, 8), extra: '' }));
  g.projects = (g.projects ?? []) as Project[];
  g.education = (g.education ?? []) as Education[];

  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(g)) {
    if (!isEmpty(v) && isEmpty(cur[k as keyof Profile])) patch[k] = v;
  }
  const name = [g.firstName, g.lastName].filter(Boolean).join(' ');
  if (name && /^Profile \d+$/.test(cur.label)) patch.label = name;
  return patch as Partial<Profile>;
}
