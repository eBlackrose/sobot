import type { JobAnalysis, Profile } from './types';

/** "150k", "$150,000", "150000 USD" -> 150000. 0 when there is no number. */
export function money(v: string | number | undefined): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const m = (v ?? '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(k|m)?/i);
  if (!m) return 0;
  return Math.round(Number(m[1]) * (m[2]?.toLowerCase() === 'k' ? 1000 : m[2]?.toLowerCase() === 'm' ? 1_000_000 : 1));
}

export function formatMoney(n: number, currency = 'USD') {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD', maximumFractionDigits: 0 }).format(n);
  } catch {
    return `${n.toLocaleString('en-US')} ${currency}`;
  }
}

const LEVELS = ['intern', 'junior', 'mid', 'senior', 'staff', 'principal'];
/** Position on the ladder, -1 when the text names no level. */
export function levelRank(s: string | undefined): number {
  const t = (s ?? '').toLowerCase();
  if (/intern/.test(t)) return 0;
  if (/junior|entry|associate|new grad/.test(t)) return 1;
  if (/principal|distinguished|fellow/.test(t)) return 5;
  if (/staff|lead|architect/.test(t)) return 4;
  if (/senior|\bsr\b/.test(t)) return 3;
  if (/mid|intermediate|\bii\b/.test(t)) return 2;
  return LEVELS.indexOf(t);
}

const round = (n: number) => Math.round(n / 1000) * 1000;

/**
 * The figure to give when a form asks for salary expectation.
 * Inside the posted range when there is one, otherwise the profile's target
 * adjusted for company stage and level. Never below the profile's floor.
 */
export function salaryAsk(p: Pick<Profile, 'salaryFloor' | 'salaryTarget' | 'salaryCurrency' | 'seniority'>, a: Pick<JobAnalysis, 'salaryMin' | 'salaryMax' | 'salaryCurrency' | 'companyStage' | 'level'>): { ask: number; reason: string } {
  const floor = money(p.salaryFloor);
  const target = money(p.salaryTarget) || floor;
  const cur = p.salaryCurrency || 'USD';
  if (!target) return { ask: 0, reason: 'No salary floor or target set in the profile.' };
  const f = (n: number) => formatMoney(n, cur);
  const sameCurrency = !a.salaryCurrency || a.salaryCurrency.toUpperCase() === cur.toUpperCase();

  if (a.salaryMax > 0 && sameCurrency) {
    const lo = a.salaryMin > 0 ? a.salaryMin : a.salaryMax * 0.8;
    const upper = lo + 0.65 * (a.salaryMax - lo);
    const ask = round(Math.min(a.salaryMax, Math.max(target, upper)));
    if (ask < floor) return { ask: round(floor), reason: `Posted range ${f(lo)} to ${f(a.salaryMax)} tops out below your floor of ${f(floor)}; answering your floor. Consider skipping this job.` };
    return { ask, reason: `Posted range ${f(lo)} to ${f(a.salaryMax)}; asking in its upper part, at or above your target of ${f(target)} where the range allows.` };
  }

  const notes: string[] = [];
  let factor = 1;
  const stage = (a.companyStage ?? '').toLowerCase();
  if (/pre-?seed|seed|early|series a\b|angel/.test(stage)) {
    factor *= 0.95;
    notes.push(`${a.companyStage}: cash pay is usually lower and equity higher, so 5% under target`);
  } else if (/late|series [d-z]\b|public|ipo|private equity/.test(stage)) {
    factor *= 1.05;
    notes.push(`${a.companyStage}: larger companies pay more cash, so 5% over target`);
  } else if (stage) notes.push(`${a.companyStage}: target unchanged`);
  const diff = levelRank(a.level) >= 0 && levelRank(p.seniority) >= 0 ? levelRank(a.level) - levelRank(p.seniority) : 0;
  if (diff > 0) {
    factor *= 1.08;
    notes.push(`role is a level above yours (${a.level}), so 8% more`);
  } else if (diff < 0) {
    factor *= 0.95;
    notes.push(`role is a level below yours (${a.level}), so 5% less`);
  }
  if (a.salaryMax > 0 && !sameCurrency) notes.push(`posted pay is in ${a.salaryCurrency}, not compared`);
  const ask = Math.max(round(floor), round(target * factor));
  return { ask, reason: `No posted range. Target ${f(target)}${notes.length ? `; ${notes.join('; ')}` : ''}. Floor ${f(floor)}.` };
}
