// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { collectApplied, collect as collectJobright } from '../../src/content/jobright';
import { listUrl, parseJobrightList, parseJobrightPage } from '../../src/shared/jobright';

describe('jobright list answers', () => {
  const item = (id: string, extra: object = {}) => ({ displayScore: 91.4, jobResult: { jobId: id, jobTitle: 'Engineer', applyLink: 'https://jobs.lever.co/acme/1', jdLogo: 'https://img.example.com/acme.png', isRemote: true }, companyResult: { companyName: 'Acme', companySize: '11-50 employees', companyFoundYear: '2024', companyURL: 'https://www.acme.example.com/', isAgency: false, ...extra } });
  it('reads the jobs of one page, with logo, startup facts and the agency flag', () => {
    const got = parseJobrightList({ success: true, result: { jobList: [item('a1'), item('a2', { isAgency: true, companyName: 'Staff Co' })] } })!;
    expect(got.map((j) => [j.id, j.company, j.companyInfo?.agency])).toEqual([['a1', 'Acme', undefined], ['a2', 'Staff Co', true]]);
    expect(got[0]).toMatchObject({ applyUrl: 'https://jobs.lever.co/acme/1', logo: 'https://img.example.com/acme.png', score: 91, companyDomain: 'acme.example.com', companyInfo: { size: '11-50', founded: 2024 } });
  });
  it('tells an empty list from an answer it does not understand', () => {
    expect(parseJobrightList({ result: { jobList: [] } })).toEqual([]);
    expect(parseJobrightList({ success: false })).toBeUndefined();
    expect(parseJobrightList({ result: { jobList: [{ id: 1 }, { id: 2 }] } })).toBeUndefined();
  });
  it('asks for the next page the way the page itself asked, without making Jobright rebuild the list', () => {
    const next = new URL(listUrl('https://jobright.ai/swan/recommend/list/jobs?refresh=true&sortCondition=1&position=0&count=20&reqJobIds=x', 'https://jobright.ai', 40));
    expect(Object.fromEntries(next.searchParams)).toEqual({ refresh: 'false', sortCondition: '1', position: '40', count: '20' });
    expect(listUrl(undefined, 'https://jobright.ai', 0)).toBe('https://jobright.ai/swan/recommend/list/jobs?sortCondition=0&refresh=false&position=0&count=20');
  });
});

describe('jobright applied list', () => {
  const row = (company: string, title: string, date: string, status = 'Applied', tags = '', logo = '<img alt="">', attr = '') =>
    `<div class="x1" ${attr}><div class="x2">${logo}<div><div>${company}</div><div><span>${title}</span>${tags}</div><div><span>United States</span><span>+2 more</span><span> · </span><span>Remote</span><span> · </span><span>$92K/yr - $125K/yr</span></div></div></div><div>${date}</div><div><div class="sel"><input><span>${status}</span></div></div></div>`;
  const page = (rows: string) => `<nav><a>Recommended</a><a>Applied <b>3</b></a></nav><main><div class="h"><div>Jobs (3)</div><div>Applied on</div><div>Status: All</div></div><div id="applied-jobs-list-scroll"><div>${rows}</div></div></main>`;
  it('reads every row from what it shows, without relying on class names', () => {
    document.body.innerHTML = page(
      row('Acme', 'Senior Engineer', 'Dec 3, 2026', 'Applied', '<span>Applied with autofill</span><span>Job Closed</span>') +
        row('Beta Labs', 'IoT Engineer', 'Nov 30, 2026', 'Interviewing', '', '<div>B</div>') +
        row('Gamma', 'Staff Engineer', 'Nov 2, 2026', 'Rejected', '', '<img alt="">', 'data-row-key="6b11e72e16fb26a9adf2d715"'),
    );
    const got = collectApplied().map((f) => f.card);
    expect(got.map((c) => [c.company, c.title, c.outcome])).toEqual([['Acme', 'Senior Engineer', undefined], ['Beta Labs', 'IoT Engineer', 'interview'], ['Gamma', 'Staff Engineer', 'rejected']]);
    expect(got.every((c) => c.alreadyApplied && !c.canAutoApply)).toBe(true);
    expect(got[0].location).toBe('United States · Remote');
    expect(new Date(got[0].appliedOn!).toDateString()).toBe('Thu Dec 03 2026');
    expect(got[2]).toMatchObject({ key: '6b11e72e16fb26a9adf2d715', url: 'https://jobright.ai/jobs/info/6b11e72e16fb26a9adf2d715' });
  });
  it('reads a list with a single row, also when the scroll area has another name', () => {
    document.body.innerHTML = page(row('Acme', 'Senior Engineer', 'Dec 3, 2026')).replace('applied-jobs-list-scroll', 'renamed');
    expect(collectApplied().map((f) => [f.card.company, f.card.title])).toEqual([['Acme', 'Senior Engineer']]);
    document.body.innerHTML = '<p>Dec 3, 2026</p>';
    expect(collectApplied()).toEqual([]);
  });
});

// Uses the Jobright pages saved under public/ when they are there (they are personal, so not required).
const JR = 'public/jobright pages';
const jrList = `${JR}/Job Recommendations _ Jobright AI.html`;
const jrJob = `${JR}/Senior Engineer, Full stack @ Noovo _ Jobright.ai.html`;
describe.skipIf(!existsSync(jrList) || !existsSync(jrJob))('jobright (saved pages)', () => {
  it('reads the job cards on the recommendations page and never treats Apply buttons as auto-apply', () => {
    document.documentElement.innerHTML = readFileSync(jrList, 'utf8').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
    const found = collectJobright({ jobrightApplyPattern: 'auto[\\s-]?apply|apply with autofill|quick apply', jobrightCardSelector: '' }, '/jobs/recommend');
    expect(found.length).toBeGreaterThanOrEqual(5);
    for (const f of found) {
      expect(f.card.key).toMatch(/^[a-z0-9]{16,}$/);
      expect(f.card.title && f.card.company).toBeTruthy();
      expect(f.card.canAutoApply).toBe(false);
    }
    expect(found.map((f) => f.card.company)).toContain('Noovo');
    expect(found.find((f) => f.card.company === 'Noovo')!.card).toMatchObject({ title: 'Senior Engineer, Full stack', score: 79, alreadyApplied: false });
    expect(collectJobright({ jobrightApplyPattern: '', jobrightCardSelector: '' }, '/jobs/applied')[0].card.alreadyApplied).toBe(true);
  });
  it('reads the employer apply link, description and company facts from a job page', () => {
    const j = parseJobrightPage(readFileSync(jrJob, 'utf8'))!;
    expect(j).toMatchObject({ id: '6b11e72e16fb26a9adf2d715', title: 'Senior Engineer, Full stack', company: 'Noovo', companyDomain: 'noovolife.com', remote: true, score: 80, url: 'https://jobright.ai/jobs/info/6b11e72e16fb26a9adf2d715' });
    expect(j.applyUrl).toMatch(/^https:\/\//);
    expect(j.description).toMatch(/Responsibilities:\n- /);
    expect(j.companyInfo).toMatchObject({ stage: 'Early Stage', size: '11-50', founded: 2017 });
    expect(parseJobrightPage('<html></html>')).toBeUndefined();
  });
});
