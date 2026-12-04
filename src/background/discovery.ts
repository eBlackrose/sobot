import { applyUrlFor, jobKey, looseKey, parseAtsUrl } from '../shared/ats';
import { db, logEvent } from '../shared/db';
import { aiReady, csv, getActiveProfileId, getProfile, getSettings, scopedId } from '../shared/settings';
import type { Job, Settings, WatchCompany } from '../shared/types';
import { scoreJob } from './ai';

type Listed = Pick<Job, 'title' | 'url' | 'location' | 'remote' | 'description' | 'postedAt' | 'salary'> & { jobId: string };

const strip = (html: string | undefined) => {
  if (!html) return '';
  const unescaped = html.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return unescaped
    .replace(/<(br|\/p|\/li|\/h\d|\/div)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

async function getJson(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).hostname}`);
  return res.json();
}

/** Public, unauthenticated job board APIs. */
async function listJobs(c: WatchCompany): Promise<{ name?: string; jobs: Listed[] }> {
  const t = encodeURIComponent(c.token);
  switch (c.ats) {
    case 'greenhouse': {
      const j = await getJson(`https://boards-api.greenhouse.io/v1/boards/${t}/jobs?content=true`);
      return {
        name: j.jobs?.[0]?.company_name,
        jobs: (j.jobs ?? []).map((x: any) => ({
          jobId: String(x.id),
          title: x.title,
          url: x.absolute_url,
          location: x.location?.name,
          remote: /remote/i.test(x.location?.name ?? ''),
          description: strip(x.content),
          postedAt: Date.parse(x.first_published ?? x.updated_at) || undefined,
        })),
      };
    }
    case 'lever': {
      const j = await getJson(`https://api.lever.co/v0/postings/${t}?mode=json`);
      return {
        jobs: (j ?? []).map((x: any) => ({
          jobId: x.id,
          title: x.text,
          url: x.hostedUrl,
          location: x.categories?.location,
          remote: x.workplaceType === 'remote' || /remote/i.test(x.categories?.location ?? ''),
          description: [x.descriptionPlain, ...(x.lists ?? []).map((l: any) => `${l.text}\n${strip(l.content)}`), x.additionalPlain].filter(Boolean).join('\n\n'),
          postedAt: x.createdAt,
        })),
      };
    }
    case 'ashby': {
      const j = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${t}?includeCompensation=true`);
      return {
        jobs: (j.jobs ?? []).map((x: any) => ({
          jobId: x.id,
          title: x.title,
          url: x.jobUrl,
          location: x.location,
          remote: !!x.isRemote,
          description: x.descriptionPlain ?? strip(x.descriptionHtml),
          salary: x.compensation?.compensationTierSummary,
          postedAt: Date.parse(x.publishedAt) || undefined,
        })),
      };
    }
    case 'workable': {
      const j = await getJson(`https://apply.workable.com/api/v1/widget/accounts/${t}?details=true`);
      return {
        name: j.name,
        jobs: (j.jobs ?? []).map((x: any) => ({
          jobId: x.shortcode,
          title: x.title,
          url: x.url,
          location: [x.city, x.state, x.country].filter(Boolean).join(', '),
          remote: !!x.telecommuting,
          description: strip(x.description),
          postedAt: Date.parse(x.published_on) || undefined,
        })),
      };
    }
  }
}

/** Description for a single posting, used when the user lands on an application page directly. */
export async function fetchPosting(url: string): Promise<Partial<Job> | undefined> {
  const r = parseAtsUrl(url);
  if (!r?.token || !r.jobId) return undefined;
  const t = encodeURIComponent(r.token);
  try {
    if (r.ats === 'greenhouse') {
      const x = await getJson(`https://boards-api.greenhouse.io/v1/boards/${t}/jobs/${r.jobId}`);
      return { title: x.title, company: x.company_name, location: x.location?.name, description: strip(x.content) };
    }
    if (r.ats === 'lever') {
      const x = await getJson(`https://api.lever.co/v0/postings/${t}/${r.jobId}`);
      return { title: x.text, location: x.categories?.location, description: [x.descriptionPlain, x.additionalPlain].filter(Boolean).join('\n\n') };
    }
    if (r.ats === 'ashby' || r.ats === 'workable') {
      const { jobs } = await listJobs({ id: '', profileId: '', ats: r.ats, token: r.token, name: '', addedAt: 0 });
      const x = jobs.find((j) => j.jobId === r.jobId);
      return x && { title: x.title, location: x.location, description: x.description, salary: x.salary };
    }
  } catch {
    /* description is a nice-to-have */
  }
  return undefined;
}

const has = (hay: string, needles: string[]) => needles.some((n) => new RegExp(`(^|[^a-z0-9])${n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(hay.toLowerCase()));

/** Cheap keyword filters applied before any model call. */
export function passesFilters(j: Pick<Job, 'title' | 'location' | 'remote'>, s: Settings): boolean {
  const inc = csv(s.titleInclude);
  const exc = csv(s.titleExclude);
  if (inc.length && !has(j.title, inc)) return false;
  if (exc.length && has(j.title, exc)) return false;
  if (s.remoteOnly && !j.remote && !/remote/i.test(j.location ?? '')) return false;
  const loc = csv(s.locationInclude);
  if (loc.length && !j.remote && !has(j.location ?? '', loc)) return false;
  return true;
}

/** Insert a job unless it (or a same-company same-title twin) already exists. */
export async function upsertJob(j: Omit<Job, 'id' | 'discoveredAt' | 'status' | 'statusAt'> & Partial<Pick<Job, 'status'>>): Promise<{ job: Job; created: boolean }> {
  const d = await db();
  const id = scopedId(j.profileId, jobKey(j.applyUrl || j.url));
  const existing = (await d.get('jobs', id)) ?? (await d.getAllFromIndex('jobs', 'company', j.company)).find((x) => x.profileId === j.profileId && looseKey(x.company, x.title) === looseKey(j.company, j.title));
  if (existing) {
    // Fill gaps only; never downgrade status.
    const merged: Job = { ...existing, description: existing.description || j.description, companyDomain: existing.companyDomain || j.companyDomain, applyUrl: existing.applyUrl || j.applyUrl, location: existing.location || j.location };
    await d.put('jobs', merged);
    return { job: merged, created: false };
  }
  const now = Date.now();
  const job: Job = { ...j, id, discoveredAt: now, status: j.status ?? 'new', statusAt: now, history: [{ at: now, status: j.status ?? 'new', note: `Found via ${j.source}` }] };
  await d.put('jobs', job);
  return { job, created: true };
}

export async function scoreAndStore(job: Job) {
  const [profile, s] = await Promise.all([getProfile(job.profileId), getSettings(job.profileId)]);
  if (!aiReady(s) || !profile.resumeText) return job;
  try {
    const { score, reason } = await scoreJob(job, profile, s);
    const d = await db();
    const cur = (await d.get('jobs', job.id)) ?? job;
    const next = { ...cur, score: Math.round(score), scoreReason: reason };
    await d.put('jobs', next);
    return next;
  } catch (e) {
    await logEvent('warn', `Scoring failed for ${job.company} / ${job.title}: ${(e as Error).message}`, job.id);
    return job;
  }
}

export async function checkCompany(c: WatchCompany): Promise<number> {
  const d = await db();
  const s = await getSettings(c.profileId);
  let added = 0;
  try {
    const { name, jobs } = await listJobs(c);
    if (name && (!c.name || c.name === c.token)) c.name = name;
    for (const l of jobs) {
      if (!passesFilters(l, s)) continue;
      const { job, created } = await upsertJob({
        profileId: c.profileId,
        source: 'watchlist',
        ats: c.ats,
        title: l.title,
        company: c.name || c.token,
        companyDomain: c.domain,
        location: l.location,
        remote: l.remote,
        url: l.url,
        applyUrl: applyUrlFor(c.ats, c.token, l.jobId),
        description: l.description,
        salary: l.salary,
        postedAt: l.postedAt,
      });
      if (created) {
        added++;
        await scoreAndStore(job);
      }
    }
    c.lastError = undefined;
  } catch (e) {
    c.lastError = (e as Error).message;
  }
  c.lastCheckedAt = Date.now();
  await d.put('watch', c);
  return added;
}

export async function checkAllCompanies() {
  const companies = await (await db()).getAll('watch');
  let added = 0;
  for (const c of companies) added += await checkCompany(c);
  if (added) await logEvent('info', `Watchlist check found ${added} new matching job(s)`);
  return added;
}

/** Add a company from a job-board URL (or "ats:slug"). */
export async function addWatch(input: string, domain?: string): Promise<WatchCompany> {
  const m = input.trim().match(/^(greenhouse|lever|ashby|workable):(.+)$/i);
  const ref = m ? { ats: m[1].toLowerCase(), token: m[2].trim() } : parseAtsUrl(input.trim());
  if (!ref?.token || !['greenhouse', 'lever', 'ashby', 'workable'].includes(ref.ats)) {
    throw new Error('Paste a Greenhouse, Lever, Ashby or Workable job-board URL, or "ats:slug".');
  }
  const d = await db();
  const profileId = await getActiveProfileId();
  const id = scopedId(profileId, `${ref.ats}:${ref.token.toLowerCase()}`);
  const existing = await d.get('watch', id);
  if (existing) return existing;
  const c: WatchCompany = { id, profileId, ats: ref.ats as WatchCompany['ats'], token: ref.token, name: ref.token, domain, addedAt: Date.now() };
  await d.put('watch', c);
  await checkCompany(c);
  if (c.lastError) {
    await d.delete('watch', id);
    throw new Error(`Could not read that board: ${c.lastError}`);
  }
  return c;
}
