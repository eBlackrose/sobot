import { db, logEvent, patchJob } from '../shared/db';
import { csv, getSettings, hasContactKey, scopedId } from '../shared/settings';
import type { Contact, Job, Settings } from '../shared/types';

const APOLLO = 'https://api.apollo.io/api/v1';
const HUNTER = 'https://api.hunter.io/v2';

async function apollo(s: Settings, method: 'GET' | 'POST', path: string, params: [string, string][]) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${APOLLO}${path}?${qs}`, {
    method,
    headers: { 'x-api-key': s.apolloKey, 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Apollo ${path} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function hunter(s: Settings, path: string, params: Record<string, string>) {
  const qs = new URLSearchParams({ ...params, api_key: s.hunterKey }).toString();
  const res = await fetch(`${HUNTER}${path}?${qs}`);
  if (!res.ok) throw new Error(`Hunter ${path} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

const cleanDomain = (d: string | undefined) =>
  (d ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '');

const ATS_HOSTS = /greenhouse|lever\.co|ashbyhq|workable|linkedin|jobright|google|twitter|x\.com|facebook|github|notion|youtube|instagram|glassdoor|crunchbase|bit\.ly|medium\.com|apple\.com/;

/** Work out the company's web domain: stored value, then links in the posting, then Hunter / Apollo by name. */
export async function resolveDomain(job: Job, s: Settings): Promise<string | undefined> {
  if (job.companyDomain) return cleanDomain(job.companyDomain);
  const slug = job.company.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const linked = [...(job.description ?? '').matchAll(/(?:https?:\/\/|www\.|@)([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)]
    .map((m) => cleanDomain(m[1]))
    .filter((d) => !ATS_HOSTS.test(d));
  const guess = linked.find((d) => slug.length > 2 && d.replace(/[^a-z0-9]/g, '').includes(slug.slice(0, Math.min(slug.length, 8))));
  if (guess) return guess;
  if (s.hunterKey) {
    try {
      const j = await hunter(s, '/domain-search', { company: job.company, limit: '1' });
      if (j.data?.domain) return cleanDomain(j.data.domain);
    } catch {
      /* fall through */
    }
  }
  if (s.apolloKey) {
    try {
      const j = await apollo(s, 'POST', '/mixed_companies/search', [['q_organization_name', job.company], ['per_page', '1']]);
      const org = j.organizations?.[0] ?? j.accounts?.[0];
      const d = cleanDomain(org?.primary_domain ?? org?.website_url ?? org?.domain);
      if (d) return d;
    } catch {
      /* fall through */
    }
  }
  return undefined;
}

/** Position of the title in the user's priority list; lower is better. */
export function titleRank(title: string | undefined, wanted: string[]): number {
  const t = (title ?? '').toLowerCase();
  if (!t) return 999;
  const i = wanted.findIndex((w) => {
    const k = w.toLowerCase();
    return k.length <= 3 ? new RegExp(`\\b${k}\\b`).test(t) : t.includes(k);
  });
  if (i >= 0) return i;
  if (/\b(chief|founder|head|vp|vice president)\b/.test(t)) return 100;
  if (/\b(recruit|talent|people)\b/.test(t)) return 150;
  if (/\b(manager|director|lead)\b/.test(t)) return 200;
  return 500;
}

type Found = Omit<Contact, 'id' | 'profileId' | 'jobIds' | 'createdAt' | 'rank'>;

async function viaApollo(domain: string, company: string, s: Settings, wanted: string[], n: number): Promise<Found[]> {
  const search = await apollo(s, 'POST', '/mixed_people/api_search', [
    ['q_organization_domains_list[]', domain],
    ...wanted.map((t) => ['person_titles[]', t] as [string, string]),
    ['include_similar_titles', 'true'],
    ['per_page', '25'],
  ]);
  const people: any[] = (search.people ?? []).filter((p: any) => p.has_email !== false);
  people.sort((a, b) => titleRank(a.title, wanted) - titleRank(b.title, wanted));
  const out: Found[] = [];
  for (const p of people.slice(0, n)) {
    // 1 credit per reveal, so only the top-ranked people are enriched.
    try {
      const m = await apollo(s, 'POST', '/people/match', [['id', p.id], ['reveal_personal_emails', 'false']]);
      const person = m.person;
      if (!person?.email || /email_not_unlocked/.test(person.email)) continue;
      out.push({
        company: person.organization?.name ?? company,
        domain,
        name: person.name ?? `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim(),
        firstName: person.first_name,
        title: person.title ?? p.title,
        email: person.email,
        emailStatus: person.email_status === 'verified' ? 'verified' : 'unknown',
        linkedin: person.linkedin_url,
        source: 'apollo',
      });
    } catch (e) {
      await logEvent('warn', `Apollo reveal failed: ${(e as Error).message}`);
    }
  }
  return out;
}

const RR = 'https://api.rocketreach.co/api/v2';

async function rocketreach(s: Settings, path: string, init: { body?: unknown; params?: [string, string][] } = {}): Promise<any> {
  const url = `${RR}${path}${init.params ? `?${new URLSearchParams(init.params)}` : ''}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: init.body ? 'POST' : 'GET',
      credentials: 'omit',
      headers: { 'Api-Key': s.rocketreachKey, 'Content-Type': 'application/json' },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    if (res.status === 429 && attempt < 2) {
      const wait = Math.min(Number(res.headers.get('Retry-After')) || 3, 20);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    if (!res.ok) throw new Error(`RocketReach ${path} ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }
}

/** Work email from a RocketReach profile. Personal addresses are deliberately not used for cold outreach. */
export function rocketreachEmail(p: any): { email: string; status: Contact['emailStatus'] } | undefined {
  const list: any[] = (p.emails ?? []).filter((e: any) => e.email && e.type === 'professional' && e.smtp_valid !== 'invalid');
  const preferred = p.recommended_professional_email || p.current_work_email;
  const hit = list.find((e) => e.email === preferred) ?? list.find((e) => e.smtp_valid === 'valid') ?? list[0];
  const email: string | undefined = hit?.email ?? preferred ?? undefined;
  if (!email) return undefined;
  const v = hit?.smtp_valid;
  return { email, status: v === 'valid' ? 'verified' : v === 'accept-all' ? 'risky' : 'unknown' };
}

/**
 * RocketReach: search is free, each lookup of a person uses one export.
 * Works from a domain or, when the domain is unknown, from the company name.
 */
async function viaRocketReach(domain: string | undefined, company: string, s: Settings, wanted: string[], n: number): Promise<Found[]> {
  const query = { ...(domain ? { company_domain: [domain] } : { employer: [`"${company}"`] }), current_title: wanted };
  const res = await rocketreach(s, '/person/search', { body: { query, start: 1, page_size: 25, order_by: 'relevance' } });
  // The search preview says whether a work email exists, so exports are not spent on people without one.
  const hasWorkEmail = (p: any) => !p.teaser || (p.teaser.professional_emails ?? p.teaser.emails ?? []).length > 0;
  const profiles: any[] = (Array.isArray(res) ? res : (res.profiles ?? [])).filter((p: any) => p.id && hasWorkEmail(p));
  profiles.sort((a, b) => titleRank(a.current_title, wanted) - titleRank(b.current_title, wanted));
  const out: Found[] = [];
  // Look up a few extra in case some have no work email, but never more than n + 2 exports.
  for (const p of profiles.slice(0, n + 2)) {
    if (out.length >= n) break;
    try {
      let person = await rocketreach(s, '/person/lookup', { params: [['id', String(p.id)]] });
      for (let i = 0; i < 8 && person.status !== 'complete' && person.status !== 'failed'; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const polled = await rocketreach(s, '/person/checkStatus', { params: [['ids', String(p.id)]] });
        person = (Array.isArray(polled) ? polled[0] : polled) ?? person;
      }
      const linkedin: string | undefined = person.linkedin_url ?? p.linkedin_url;
      let e = rocketreachEmail(person);
      let source: Found['source'] = 'rocketreach';
      // Right person, no usable address: ask ContactOut for the same LinkedIn profile.
      if (!e && s.contactoutKey && linkedin) {
        e = await contactoutByLinkedin(s, linkedin).catch(() => undefined);
        source = 'contactout';
      }
      if (!e) continue;
      const d = cleanDomain(person.current_employer_domain ?? p.current_employer_domain) || domain || e.email.split('@')[1];
      out.push({
        company: person.current_employer ?? p.current_employer ?? company,
        domain: d,
        name: person.name ?? p.name,
        firstName: person.first_name ?? String(person.name ?? p.name ?? '').split(' ')[0],
        title: person.current_title ?? p.current_title,
        email: e.email,
        emailStatus: e.status,
        linkedin,
        source,
      });
    } catch (err) {
      await logEvent('warn', `RocketReach lookup failed: ${(err as Error).message}`);
      if (/ 40[23]:/.test((err as Error).message)) break; // out of credits or not permitted: stop spending calls
    }
  }
  return out;
}

const CO = 'https://api.contactout.com/v1';

async function contactout(s: Settings, path: string, init: { body?: unknown; params?: Record<string, string> } = {}): Promise<any> {
  const url = `${CO}${path}${init.params ? `?${new URLSearchParams(init.params)}` : ''}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: init.body ? 'POST' : 'GET',
      credentials: 'omit',
      headers: { token: s.contactoutKey, authorization: 'basic', 'Content-Type': 'application/json', Accept: 'application/json' },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    if (res.status === 429 && attempt < 2) {
      await new Promise((r) => setTimeout(r, Math.min(Number(res.headers.get('retry-after')) || 3, 20) * 1000));
      continue;
    }
    if (res.status === 404) return {};
    if (!res.ok) throw new Error(`ContactOut ${path} ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = await res.json();
    // A key without API access answers 200 with made-up demo people. Never store those.
    if (/sample response/i.test(json?.message ?? '')) throw new Error('ContactOut key has no API access yet (it returns sample data only). Ask ContactOut to enable the API on your account.');
    return json;
  }
}

/** Work email from a ContactOut profile or contact_info object (both spell the fields slightly differently). */
export function contactoutEmail(o: any): { email: string; status: Contact['emailStatus'] } | undefined {
  if (!o || Array.isArray(o)) return undefined;
  const list: string[] = [o.work_email, o.work_emails].flat().filter((x): x is string => typeof x === 'string' && x.includes('@'));
  if (!list.length) return undefined;
  const statuses: Record<string, string> = o.work_email_status ?? {};
  const email = list.find((e) => /^verified$/i.test(statuses[e] ?? '')) ?? list[0];
  return { email, status: /^verified$/i.test(statuses[email] ?? '') ? 'verified' : 'unknown' };
}

/** One email credit when an address is found, nothing otherwise. */
async function contactoutByLinkedin(s: Settings, linkedinUrl: string) {
  const profile = linkedinUrl.startsWith('http') ? linkedinUrl : `https://${linkedinUrl}`;
  const j = await contactout(s, '/people/linkedin', { params: { profile, include_phone: 'false', email_type: 'work' } });
  return contactoutEmail(j.profile);
}

/**
 * ContactOut search charges one search credit per profile returned, so a small
 * page is fetched without contact details, ranked, and only the best are revealed.
 */
async function viaContactOut(domain: string, company: string, s: Settings, wanted: string[], n: number, skip: Set<string>): Promise<Found[]> {
  const res = await contactout(s, '/people/search', {
    body: { domain: [domain], job_title: wanted, include_related_job_titles: true, data_types: ['work_email'], page: 1, page_size: Math.min(25, n * 3), reveal_info: false },
  });
  const people = Object.entries<any>(Array.isArray(res.profiles) ? {} : (res.profiles ?? {}))
    .map(([url, p]) => ({ url, p }))
    .filter(({ url, p }) => p.contact_availability?.work_email !== false && !skip.has(liSlug(url)))
    .sort((a, b) => titleRank(a.p.title, wanted) - titleRank(b.p.title, wanted));
  const out: Found[] = [];
  for (const { url, p } of people.slice(0, n)) {
    try {
      const e = await contactoutByLinkedin(s, url);
      if (!e) continue;
      out.push({
        company: p.company?.name ?? company,
        domain,
        name: p.full_name,
        firstName: String(p.full_name ?? '').split(' ')[0],
        title: p.title,
        email: e.email,
        emailStatus: e.status,
        linkedin: url,
        source: 'contactout',
      });
    } catch (err) {
      await logEvent('warn', `ContactOut reveal failed: ${(err as Error).message}`);
      if (/ 40[13]:/.test((err as Error).message)) break;
    }
  }
  return out;
}

/** LinkedIn profile slug, for recognising the same person across providers. */
export const liSlug = (url: string | undefined) => (url ?? '').toLowerCase().replace(/\/+$/, '').split('/in/')[1]?.split(/[/?#]/)[0] ?? '';

async function viaHunter(domain: string, company: string, s: Settings, wanted: string[], n: number): Promise<Found[]> {
  const j = await hunter(s, '/domain-search', { domain, type: 'personal', limit: '10' });
  const emails: any[] = j.data?.emails ?? [];
  return emails
    .filter((e) => e.value && (e.first_name || e.last_name))
    .sort((a, b) => titleRank(a.position, wanted) - titleRank(b.position, wanted))
    .filter((e) => titleRank(e.position, wanted) < 500)
    .slice(0, n)
    .map((e) => ({
      company: j.data?.organization ?? company,
      domain,
      name: `${e.first_name ?? ''} ${e.last_name ?? ''}`.trim(),
      firstName: e.first_name,
      title: e.position,
      email: e.value,
      emailStatus: hunterStatus(e.verification?.status),
      linkedin: e.linkedin,
      source: 'hunter' as const,
    }));
}

function hunterStatus(st: string | undefined): Contact['emailStatus'] {
  if (st === 'valid') return 'verified';
  if (st === 'invalid' || st === 'disposable') return 'invalid';
  if (st === 'accept_all' || st === 'webmail') return 'risky';
  return 'unknown';
}

async function verify(email: string, s: Settings): Promise<Contact['emailStatus']> {
  try {
    const j = await hunter(s, '/email-verifier', { email });
    return hunterStatus(j.data?.status);
  } catch {
    return 'unknown';
  }
}

/** Find decision-makers for the job's company and store them. Returns the contacts linked to this job. */
export async function findContacts(jobId: string): Promise<Contact[]> {
  const d = await db();
  const job = await d.get('jobs', jobId);
  if (!job) throw new Error('Job not found');
  const pid = job.profileId;
  const s = await getSettings(pid);
  if (!hasContactKey(s)) throw new Error('Add a RocketReach, ContactOut, Apollo or Hunter API key in Settings.');
  const wanted = csv(s.contactTitles);
  const n = Math.max(1, s.contactsPerCompany);
  let domain = await resolveDomain(job, s);
  let found: Found[] = [];
  const errors: string[] = [];

  // RocketReach can search by company name, so it also covers jobs whose website is unknown.
  const tryRocketReach = async () => {
    try {
      found = await viaRocketReach(domain, job.company, s, wanted, n);
      domain ||= found[0]?.domain;
    } catch (e) {
      errors.push((e as Error).message);
    }
  };
  if (!domain && s.rocketreachKey) await tryRocketReach();
  if (!domain) throw new Error(errors[0] ?? `Could not work out the website for ${job.company}. Set the company domain on the job and retry.`);
  if (!job.companyDomain) await patchJob(jobId, { companyDomain: domain });

  // Reuse contacts already found for this company (another role at the same startup).
  const sameCompany = found.length ? [] : await d.getAllFromIndex('contacts', 'domain', domain);
  let known = sameCompany.filter((c) => c.profileId === pid);
  if (!known.length && sameCompany.length) {
    // Another profile already paid to find these people: copy them instead of spending credits again.
    known = sameCompany.map((c) => ({ ...c, id: scopedId(pid, `${domain}:${c.email}`), profileId: pid, jobIds: [], doNotContact: c.doNotContact, createdAt: Date.now() }));
    known = [...new Map(known.map((c) => [c.id, c])).values()];
  }
  if (known.length) {
    for (const c of known) {
      if (!c.jobIds.includes(jobId)) {
        c.jobIds = [...c.jobIds, jobId];
        await d.put('contacts', c);
      }
    }
    await patchJob(jobId, { contactsFetchedAt: Date.now() });
    return known;
  }

  if (!found.length && s.rocketreachKey && !errors.length) await tryRocketReach();
  if (found.length < n && s.contactoutKey) {
    try {
      const have = new Set(found.map((f) => liSlug(f.linkedin)).filter(Boolean));
      const more = await viaContactOut(domain, job.company, s, wanted, n - found.length, have);
      const seen = new Set(found.map((f) => f.email));
      found.push(...more.filter((m) => !seen.has(m.email)));
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  if (found.length < n && s.apolloKey) {
    try {
      const more = await viaApollo(domain, job.company, s, wanted, n);
      const seen = new Set(found.map((f) => f.email));
      found.push(...more.filter((m) => !seen.has(m.email)).slice(0, n - found.length));
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  if (found.length < n && s.hunterKey) {
    try {
      const more = await viaHunter(domain, job.company, s, wanted, n);
      const seen = new Set(found.map((f) => f.email));
      found.push(...more.filter((m) => !seen.has(m.email)).slice(0, n - found.length));
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  if (!found.length && errors.length) throw new Error(errors.join(' | '));

  const out: Contact[] = [];
  for (const f of found) {
    let status = f.emailStatus;
    if (status !== 'verified' && s.hunterKey && f.email && f.source === 'apollo') status = await verify(f.email, s);
    const c: Contact = { ...f, emailStatus: status, id: scopedId(pid, `${domain}:${f.email}`), profileId: pid, jobIds: [jobId], rank: titleRank(f.title, wanted), createdAt: Date.now() };
    await d.put('contacts', c);
    out.push(c);
  }
  await patchJob(jobId, { contactsFetchedAt: Date.now() });
  await logEvent('info', `Found ${out.length} contact(s) at ${job.company}`, jobId);
  return out;
}
