// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { collect as collectJobright } from '../../src/content/jobright';
import { parseJobrightPage } from '../../src/shared/jobright';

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
    expect(j.companyFacts).toMatch(/Early Stage · 11-50 employees/);
    expect(parseJobrightPage('<html></html>')).toBeUndefined();
  });
});
