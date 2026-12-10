/**
 * The public list of Y Combinator companies (yc-oss.github.io, built each day from YC's own public directory).
 * It says what a job board does not: how many people a startup has, when it went through YC, its website and its logo.
 * A job's company is found in it by name only, so a name that two listed companies share is left out, and so are
 * companies that have closed.
 */
import { logoUrl, nameKey } from './logo';
import type { CompanyInfo, Job } from './types';

export const YC = {
  url: 'https://yc-oss.github.io/api/companies/all.json',
  /** The list changes a little every day; a week-old copy is good enough for size and logo. */
  everyMs: 7 * 24 * 60 * 60_000,
};

export interface YcRow {
  name: string;
  domain?: string;
  logo?: string;
  /** Head count as YC lists it. */
  size?: number;
  /** "Summer 2021". */
  batch?: string;
  /** The year of the batch. */
  year?: number;
  status?: 'Public' | 'Acquired';
  about?: string;
}

export type YcRows = Record<string, YcRow>;

/** A listed company that is still a startup: private, and not grown past this many people. */
export const YC_SMALL = 200;
export const ycStartup = (r: YcRow | undefined): boolean => !!r && !r.status && (r.size ?? 0) <= YC_SMALL;

const host = (v: unknown): string | undefined => {
  try {
    const h = new URL(String(v ?? '')).hostname.toLowerCase().replace(/^www\./, '');
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? h : undefined;
  } catch {
    return undefined;
  }
};

/** The list as rows by company name. Anything that is not the list gives no rows. */
export function ycRows(body: unknown): YcRows {
  const out: YcRows = {};
  const twice = new Set<string>();
  for (const x of Array.isArray(body) ? body : []) {
    if (!x || typeof x !== 'object') continue;
    const c = x as Record<string, unknown>;
    const name = typeof c.name === 'string' ? c.name.trim() : '';
    const key = nameKey(name);
    if (key.length < 4 || c.status === 'Inactive') continue;
    if (out[key] || twice.has(key)) {
      delete out[key];
      twice.add(key);
      continue;
    }
    const row: YcRow = { name: name.slice(0, 120) };
    const domain = host(c.website);
    if (domain) row.domain = domain;
    const logo = logoUrl(c.small_logo_thumb_url);
    if (logo) row.logo = logo;
    const size = Number(c.team_size);
    if (Number.isInteger(size) && size > 0) row.size = size;
    const batch = typeof c.batch === 'string' ? c.batch.trim() : '';
    const year = Number(/\b(20\d\d)\b/.exec(batch)?.[1]);
    if (batch && year) {
      row.batch = batch.slice(0, 30);
      row.year = year;
    }
    if (c.status === 'Public' || c.status === 'Acquired') row.status = c.status;
    if (typeof c.one_liner === 'string' && c.one_liner.trim()) row.about = c.one_liner.trim().slice(0, 200);
    out[key] = row;
  }
  return out;
}

/**
 * What the list adds to a job: only what the job does not have yet. A job whose company website is known and is not
 * the listed one belongs to another company of the same name, and gets nothing.
 */
export function ycPatch(j: Pick<Job, 'company' | 'companyDomain' | 'logo' | 'companyInfo'>, rows: YcRows): Partial<Pick<Job, 'companyDomain' | 'logo' | 'companyInfo'>> | undefined {
  const row = rows[nameKey(j.company)];
  if (!row) return undefined;
  const mine = j.companyDomain?.toLowerCase().replace(/^www\./, '');
  if (mine && row.domain && mine !== row.domain) return undefined;
  const out: Partial<Pick<Job, 'companyDomain' | 'logo' | 'companyInfo'>> = {};
  if (!j.companyDomain && row.domain) out.companyDomain = row.domain;
  if (!j.logo && row.logo) out.logo = row.logo;
  const has = j.companyInfo ?? {};
  const add: CompanyInfo = {};
  if (!has.size && row.size) add.size = String(row.size);
  if (!has.founded && row.year) add.founded = row.year;
  if (!has.stage) add.stage = row.status ?? (row.batch ? `YC ${row.batch}` : undefined);
  if (!has.about && row.about) add.about = row.about;
  for (const k of Object.keys(add) as (keyof CompanyInfo)[]) if (add[k] === undefined) delete add[k];
  if (Object.keys(add).length) out.companyInfo = { ...has, ...add };
  return Object.keys(out).length ? out : undefined;
}
