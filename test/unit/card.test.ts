import { describe, expect, it } from 'vitest';
import { jobCard, stackOf } from '../../src/shared/card';
import { progressLine, rowState } from '../../src/content/autofill/panel';
import { DEFAULT_SETTINGS, EMPTY_PROFILE } from '../../src/shared/settings';
import type { Job, JobAnalysis, Profile } from '../../src/shared/types';

const analysis = (over: Partial<JobAnalysis>): JobAnalysis =>
  ({ analyzedAt: 1, level: 'Senior', yearsRequired: 5, mustHave: [], niceToHave: [], keywords: [], salaryMin: 0, salaryMax: 0, salaryCurrency: 'USD', companyStage: '', companySize: '', workModel: 'remote', strengths: [], gaps: [], ...over }) as JobAnalysis;
const job = (over: Partial<Job> = {}): Job =>
  ({ id: 'greenhouse:young:1', profileId: 'default', source: 'watchlist', ats: 'greenhouse', title: 'Full Stack Engineer', company: 'Young Labs', location: 'Remote, United States', remote: true, url: 'https://job-boards.greenhouse.io/young/jobs/1', status: 'new', createdAt: 1, ...over }) as Job;
const ada: Profile = { ...EMPTY_PROFILE, firstName: 'Ada', skills: 'Languages: TypeScript, Python\nData: Postgres', summary: 'Builds web products with React.' };

describe('the job card in the sidebar of a form', () => {
  it('lists the technologies the posting must have first, each once', () => {
    const j = job({ description: 'We run on AWS and Kubernetes.', analysis: analysis({ mustHave: ['5 years of TypeScript', 'React'], keywords: ['React', 'PostgreSQL', 'fast-paced team'], niceToHave: ['Go'] }) });
    const stack = stackOf(j);
    expect(stack.slice(0, 2)).toEqual(['React', 'PostgreSQL']);
    expect(stack).toEqual(expect.arrayContaining(['TypeScript', 'Go', 'AWS', 'Kubernetes']));
    expect(stack.filter((t) => t === 'React')).toHaveLength(1);
    expect(stack).not.toContain('fast-paced team');
  });
  it('reads them from the posting itself when the job was not read by the AI yet', () => {
    expect(stackOf(job({ description: 'Our stack: Python, Django and Postgres on GCP.' }))).toEqual(expect.arrayContaining(['Python', 'Django', 'PostgreSQL', 'GCP']));
    expect(stackOf(job())).toEqual([]);
  });
  it('marks what the profile shows, in any spelling, and invents nothing', () => {
    const c = jobCard(job({ score: 81.6, scoreReason: 'Strong on the web stack.', analysis: analysis({ mustHave: ['React', 'PostgreSQL', 'Kubernetes'], gaps: ['Kubernetes in production'], salaryMin: 150000, salaryMax: 190000, companyStage: 'Seed', companySize: '11-50' }) }), ada, DEFAULT_SETTINGS);
    expect(c.score).toBe(82);
    expect(c.stack).toEqual([
      { name: 'React', have: true },
      { name: 'PostgreSQL', have: true },
      { name: 'Kubernetes', have: false },
    ]);
    expect(c.startup).toBe(true);
    expect(c.facts.join(' | ')).toMatch(/Remote/);
    expect(c.facts.join(' | ')).toMatch(/150k–190k USD/);
    expect(c.gaps).toEqual(['Kubernetes in production']);
  });
  it('shows no score for a job that has none, and no picture address without a source', () => {
    const c = jobCard(job(), ada, DEFAULT_SETTINGS);
    expect(c.score).toBeUndefined();
    expect(c.logos).toEqual([]);
    expect(jobCard(job({ logo: 'https://cdn.example.com/y.png', companyDomain: 'young.example' }), ada, DEFAULT_SETTINGS).logos).toEqual(['https://cdn.example.com/y.png', 'https://icons.duckduckgo.com/ip3/young.example.ico']);
  });
});

describe('where a question of the form stands', () => {
  const row = (action: 'fill' | 'block' | 'skip' | 'resume', ok: boolean, done: boolean) => ({ plan: { action }, ok, done });
  it('is ready once answered, and filled only after the form took the answer', () => {
    expect(rowState(row('fill', false, false))).toBe('ready');
    expect(rowState(row('fill', true, true))).toBe('filled');
    expect(rowState(row('resume', false, true))).toBe('failed');
    expect(rowState(row('block', false, true))).toBe('needs');
    expect(rowState(row('skip', true, true))).toBe('skipped');
  });
  it('sums up the form in one line, leaving out what was skipped', () => {
    expect(progressLine(['ready', 'ready', 'needs', 'skipped'])).toBe('0 of 3 filled · 2 to go · 1 needs you');
    expect(progressLine(['filled', 'filled', 'skipped'])).toBe('2 of 2 filled');
    expect(progressLine(['skipped'])).toBe('');
  });
});
