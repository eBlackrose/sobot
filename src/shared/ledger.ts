import { companyKey, dupKey } from './ats';
import type { Applied, Job } from './types';

/**
 * The applied ledger: one row per press of Submit, written before the press. It outlives the job row, so a job that was deleted and found
 * again, or set back to queued, still shows that the opening has this person's application. Decisions only; the store is in db.ts.
 */

/** What identifies a job here. A row without profile, company and title is found by its keys only. */
type Who = Partial<Pick<Job, 'id' | 'keys' | 'dupKey' | 'profileId' | 'company' | 'title'>>;

const DAY = 86_400_000;

export const firmKey = (profileId: string, company: string) => `${profileId}|${companyKey(company)}`;

const openingOf = (j: Who) => j.dupKey || (j.profileId && j.company && j.title ? dupKey(j.profileId, j.company, j.title) : undefined);
const firmOf = (j: Who) => (j.profileId && j.company ? firmKey(j.profileId, j.company) : undefined);

export const midnight = (now: number) => new Date(now).setHours(0, 0, 0, 0);

/** The ledger row for a press on this job. */
export function appliedRow(
  j: Pick<Job, 'id' | 'profileId' | 'company' | 'title'> & Partial<Pick<Job, 'keys' | 'dupKey' | 'applyUrl' | 'url'>>,
  x: { at: number; via: Applied['via']; by: Applied['by']; earlier?: boolean; confirmed?: boolean },
): Applied {
  return {
    id: j.id,
    profileId: j.profileId,
    at: x.at,
    keys: [...new Set([j.id, ...(j.keys ?? [])])],
    dupKey: j.dupKey || dupKey(j.profileId, j.company, j.title),
    firm: firmKey(j.profileId, j.company),
    company: j.company,
    title: j.title,
    url: j.applyUrl || j.url || '',
    via: x.via,
    by: x.by,
    ...(x.earlier ? { earlier: true as const } : {}),
    ...(x.confirmed ? { confirmedAt: x.at } : {}),
  };
}

/** What the queue wrote on a job when Submit was pressed and no confirmation followed. */
const PRESSED = /submit was clicked|captcha appeared on submit/i;

/** The row a job saved before the ledger existed stands for: an application, or a press that was never confirmed. Nothing for any other job. */
export function appliedFromJob(j: Job): Applied | undefined {
  if (j.appliedAt) {
    const via = j.appliedVia ?? 'manual';
    return appliedRow(j, { at: j.appliedAt, via, by: via === 'manual' ? 'person' : 'bot', earlier: j.appliedEarlier, confirmed: true });
  }
  if ((j.status === 'needs_review' || j.status === 'failed') && PRESSED.test(j.error ?? '')) return appliedRow(j, { at: j.statusAt, via: 'sobot', by: 'bot' });
  return undefined;
}

export interface Ledger {
  /** The press this opening already had: under any of the job's keys, or under the same company and title. */
  sent(j: Who): Applied | undefined;
  /** The latest press at the same company for another opening within `days`. Nothing when `days` is 0. */
  firm(j: Who, now: number, days: number): Applied | undefined;
  /** Presses since local midnight, without those read from a job site's Applied list. */
  today(now: number): number;
}

/** One profile's ledger rows, indexed once: a list of thousands of jobs is checked against it. */
export function ledgerOf(rows: Applied[]): Ledger {
  const byKey = new Map<string, Applied>();
  const byDup = new Map<string, Applied>();
  const byFirm = new Map<string, Applied[]>();
  for (const r of rows) {
    for (const k of r.keys) if (!byKey.has(k)) byKey.set(k, r);
    if (!byDup.has(r.dupKey)) byDup.set(r.dupKey, r);
    const list = byFirm.get(r.firm);
    if (list) list.push(r);
    else byFirm.set(r.firm, [r]);
  }
  return {
    sent(j) {
      for (const k of [j.id, ...(j.keys ?? [])]) {
        const hit = k && byKey.get(k);
        if (hit) return hit;
      }
      const opening = openingOf(j);
      return opening ? byDup.get(opening) : undefined;
    },
    firm(j, now, days) {
      const f = firmOf(j);
      if (!(days > 0) || !f) return undefined;
      const opening = openingOf(j);
      return (byFirm.get(f) ?? []).filter((r) => r.dupKey !== opening && now - r.at <= days * DAY).sort((a, b) => b.at - a.at)[0];
    },
    today(now) {
      const start = midnight(now);
      return rows.filter((r) => !r.earlier && r.at >= start).length;
    },
  };
}

const onDay = (at: number) => new Date(at).toLocaleDateString([], { dateStyle: 'medium' });

/** In words, for the Jobs page and a job's note. */
export const sentNote = (r: Pick<Applied, 'at'>) => `Submit was already pressed for this job on ${onDay(r.at)}`;
export const firmNote = (r: Pick<Applied, 'at' | 'company'>, days: number) => `${r.company} got an application on ${onDay(r.at)}, and Sobot applies by itself to one job per company in ${days} days`;

/**
 * May Submit be pressed now? Nothing when yes, else the reason in words. A person pressing the page's own button is never refused:
 * the press is only written down. Sobot never presses for an opening that had a press, and not past the day's limit.
 */
export function maySubmit(x: { by: Applied['by']; sent?: Pick<Applied, 'at'>; today: number; cap: number }): string | undefined {
  if (x.by === 'person') return undefined;
  if (x.sent) return `${sentNote(x.sent)}. Sobot does not press it twice. Check the company's site or your email, and press the button on the page yourself if it did not go through.`;
  if (x.today >= x.cap) return `Today's limit of ${x.cap} applications is reached. This one waits for tomorrow, or press the button on the page yourself.`;
  return undefined;
}
