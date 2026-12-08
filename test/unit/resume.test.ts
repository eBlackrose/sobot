// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { agencyReason, applyRank, autoApply, companyInfo, infoFromText, jobVerdict, sizeMax, startupVerdict, viewOf, whyNotAuto } from '../../src/shared/startup';
import { addSkill, guardResume, headlineFor, jobMatch, numbersBacked, skillGaps, unused } from '../../src/shared/resume';
import { mentions, techIn } from '../../src/shared/tech';
import { renderResumePdf } from '../../src/shared/resumePdf';
import { money, salaryAsk } from '../../src/shared/salary';
import { DEFAULT_SETTINGS, EMPTY_PROFILE, hasResume, profileCompleteness, profileGaps } from '../../src/shared/settings';
import type { Profile } from '../../src/shared/types';

describe('startup rule', () => {
  const lim = { ...DEFAULT_SETTINGS, startupMaxSize: 50, startupMaxAge: 5 };
  const post = { source: 'jobright' as const, title: 'Full Stack Engineer', location: 'Remote' };
  it('reads company size however it is written', () => {
    expect(sizeMax('11-50 employees')).toBe(50);
    expect(sizeMax('1,001-5,000')).toBe(5000);
    expect(sizeMax('10001+')).toBe(10002);
    expect(sizeMax('')).toBeUndefined();
  });
  it('says no on one known fact over a limit, and yes only when size and year are both known', () => {
    expect(startupVerdict({ size: '11-50', founded: 2023 }, lim, 2026)).toMatchObject({ kind: 'yes' });
    expect(startupVerdict({ size: '11-50', founded: 2021 }, lim, 2026).kind).toBe('yes');
    expect(startupVerdict({ size: '51-200', founded: 2023 }, lim, 2026)).toMatchObject({ kind: 'no', why: '51-200 people (your limit is 50)' });
    expect(startupVerdict({ size: '11-50', founded: 2017 }, lim, 2026).kind).toBe('no');
    expect(startupVerdict({ founded: 2010 }, lim, 2026).kind).toBe('no');
    expect(startupVerdict({ size: '11-50' }, lim, 2026)).toMatchObject({ kind: 'unknown', why: 'founding year not known' });
    expect(startupVerdict({}, lim, 2026).kind).toBe('unknown');
  });
  it('uses what was saved or typed before what the AI read, and still reads facts saved as text by older versions', () => {
    expect(infoFromText('Early Stage · 11-50 employees · $2.2M raised · founded 2017 · H-1B sponsor')).toEqual({ stage: 'Early Stage', size: '11-50', funding: '$2.2M', founded: 2017, sponsorsVisa: true });
    expect(infoFromText('Call Sam back on Friday')).toEqual({});
    const a = { companyStage: 'Series B', companySize: '201-500', companyFounded: 2012 } as never;
    expect(companyInfo({ notes: 'Seed · 1-10 employees', analysis: a })).toMatchObject({ stage: 'Seed', size: '1-10', founded: 2012 });
    expect(companyInfo({ companyInfo: { size: '11-50', founded: 2024 }, analysis: a })).toMatchObject({ stage: 'Series B', size: '11-50', founded: 2024 });
  });
  it('keeps new jobs at companies over the limits apart from the rest', () => {
    expect(viewOf({ status: 'new' }, { kind: 'no', why: '' })).toBe('other');
    expect(viewOf({ status: 'new' }, { kind: 'unknown', why: '' })).toBe('new');
    expect(viewOf({ status: 'applied' }, { kind: 'no', why: '' })).toBe('applied');
    expect(viewOf({ status: 'needs_review' }, { kind: 'yes', why: '' })).toBe('review');
  });
  it('recognises staffing agencies by name, by the source flag and by how the posting is written', () => {
    expect(agencyReason({ company: 'Robert Half' })).toMatch(/staffing or recruiting firm/);
    expect(agencyReason({ company: 'Insight Global, LLC' })).toBeTruthy();
    expect(agencyReason({ company: 'Bright Path Staffing' })).toBeTruthy();
    expect(agencyReason({ company: 'Acme', companyInfo: { agency: true } })).toMatch(/listed as a staffing agency/);
    expect(agencyReason({ company: 'Acme', description: 'Our client, a fintech scale-up, is hiring.' })).toMatch(/"our client"/);
    expect(agencyReason({ company: 'Acme', description: 'We build tools our clients love.' })).toBeUndefined();
    expect(agencyReason({ company: 'Halfmoon Robotics' })).toBeUndefined();
    // An agency is never a startup job, whatever is known about the firm itself.
    expect(jobVerdict({ ...post, company: 'Jobot', companyInfo: { size: '11-50', founded: 2024 } }, lim, 2026)).toMatchObject({ kind: 'no', tag: 'Agency' });
    expect(viewOf({ status: 'new' }, jobVerdict({ ...post, company: 'Jobot' }, lim, 2026))).toBe('other');
    expect(jobVerdict({ ...post, company: 'Acme', companyInfo: { size: '11-50', founded: 2024 } }, lim, 2026)).toMatchObject({ kind: 'yes' });
  });
  it('lets autopilot queue only new jobs with a form it can fill, a good fit and nothing against the company', () => {
    const rules = { autoApplyUnknown: true, minScore: 60 };
    const job = { status: 'new' as const, applyUrl: 'https://jobs.lever.co/acme/1', score: 80 };
    const yes = { kind: 'yes' as const, why: '' };
    const unknown = { kind: 'unknown' as const, why: '' };
    expect(autoApply(job, yes, rules)).toBe(true);
    expect(autoApply(job, unknown, rules)).toBe(true);
    expect(autoApply(job, unknown, { ...rules, autoApplyUnknown: false })).toBe(false);
    expect(autoApply(job, { kind: 'no', why: '' }, rules)).toBe(false);
    expect(autoApply({ ...job, score: 59 }, yes, rules)).toBe(false);
    expect(autoApply({ ...job, score: undefined }, yes, rules)).toBe(false);
    expect(autoApply({ ...job, applyUrl: 'https://careers.example.com/1' }, yes, rules)).toBe(false);
    expect(autoApply({ ...job, applyUrl: undefined }, yes, rules)).toBe(false);
    // Never a job that was already decided on or tried: nothing is applied to twice.
    for (const status of ['queued', 'applied', 'needs_review', 'skipped', 'failed', 'rejected'] as const) expect(autoApply({ ...job, status }, yes, rules)).toBe(false);
  });
  it('says why autopilot leaves a job for the person', () => {
    const rules = { autoApplyUnknown: true, minScore: 60 };
    const job = { applyUrl: 'https://jobs.lever.co/acme/1', score: 80 };
    const yes = { kind: 'yes' as const, why: '' };
    expect(whyNotAuto(job, yes, rules)).toBeUndefined();
    expect(whyNotAuto({ ...job, score: 40 }, yes, rules)).toBe('fit 40 is under your minimum of 60');
    expect(whyNotAuto({ ...job, score: undefined }, yes, rules)).toMatch(/no fit score/);
    expect(whyNotAuto({ ...job, applyUrl: 'https://acme.wd1.myworkdayjobs.com/careers/job/1' }, yes, rules)).toBe('the form is on myworkdayjobs.com, which Sobot cannot fill');
    expect(whyNotAuto({ ...job, applyUrl: undefined }, yes, rules)).toMatch(/no application link/);
    expect(whyNotAuto(job, { kind: 'unknown', why: 'company size not known' }, { ...rules, autoApplyUnknown: false })).toBe('company size not known');
    expect(whyNotAuto(job, { kind: 'no', why: '5000 people (your limit is 50)' }, rules)).toMatch(/your limit/);
  });
  it('applies to a fresh posting before a slightly better match that has been open for days', () => {
    const now = Date.UTC(2026, 11, 7, 12);
    const hours = (h: number) => now - h * 3_600_000;
    const rank = (score: number, postedAt?: number) => applyRank({ score, postedAt }, now);
    expect(rank(82, hours(3))).toBeGreaterThan(rank(88, hours(200)));
    expect(rank(82, hours(40))).toBeGreaterThan(rank(85, hours(200)));
    // A much better match still goes first, and an unknown date gets no head start.
    expect(rank(95, hours(200))).toBeGreaterThan(rank(82, hours(3)));
    expect(rank(82)).toBe(82);
  });
});

describe('salary', () => {
  const me = { salaryFloor: '140000', salaryTarget: '170k', salaryCurrency: 'USD', seniority: 'Senior' };
  const job = { salaryMin: 0, salaryMax: 0, salaryCurrency: '', companyStage: '', level: 'Senior' };
  it('reads money however it is typed', () => {
    expect([money('$150,000'), money('150k'), money('1.2m'), money(''), money(90000)]).toEqual([150000, 150000, 1200000, 0, 90000]);
  });
  it('asks inside a posted range, at or above target, never over the top of the range', () => {
    expect(salaryAsk(me, { ...job, salaryMin: 150000, salaryMax: 200000 }).ask).toBe(183000);
    expect(salaryAsk(me, { ...job, salaryMin: 120000, salaryMax: 160000 }).ask).toBe(160000);
    expect(salaryAsk({ ...me, salaryTarget: '260000' }, { ...job, salaryMin: 150000, salaryMax: 200000 }).ask).toBe(200000);
  });
  it('never goes below the floor and says so', () => {
    const r = salaryAsk(me, { ...job, salaryMin: 90000, salaryMax: 120000 });
    expect(r.ask).toBe(140000);
    expect(r.reason).toMatch(/below your floor/);
    expect(salaryAsk({ ...me, salaryTarget: '141000' }, { ...job, companyStage: 'Seed' }).ask).toBe(140000);
  });
  it('adjusts the target for company stage and level when no range is posted', () => {
    expect(salaryAsk(me, job).ask).toBe(170000);
    expect(salaryAsk(me, { ...job, companyStage: 'Seed' }).ask).toBe(162000);
    expect(salaryAsk(me, { ...job, companyStage: 'Public' }).ask).toBe(179000);
    expect(salaryAsk(me, { ...job, level: 'Staff' }).ask).toBe(184000);
    expect(salaryAsk(me, { ...job, salaryMax: 90000, salaryCurrency: 'EUR' }).ask).toBe(170000);
    expect(salaryAsk({ ...me, salaryFloor: '', salaryTarget: '' }, job).ask).toBe(0);
  });
});

describe('tailored resume', () => {
  const person: Profile = {
    ...EMPTY_PROFILE, firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', phone: '+1 555 0100', city: 'Austin', state: 'TX', headline: 'Backend Engineer', summary: 'Backend engineer with 8 years in payments.',
    skills: 'Languages: Go, TypeScript\nData: PostgreSQL, Redis',
    work: [
      { id: 'r1', company: 'Acme', title: 'Senior Engineer', location: 'Remote', start: 'Mar 2021', end: '', tech: 'Go, Kafka', bullets: 'Cut payment latency by 40% by moving settlement to Kafka streams\nLed a team of 5 engineers', extra: 'Ran the on-call rotation for 12 services' },
      { id: 'r2', company: 'Beta', title: 'Engineer', location: 'Austin', start: '2017', end: 'Feb 2021', tech: 'TypeScript', bullets: 'Built the billing API in TypeScript', extra: '' },
    ],
    projects: [{ name: 'ledgerd', url: 'https://github.com/x/ledgerd', description: 'Double-entry ledger in Go', tech: 'Go' }],
    education: [{ school: 'UT Austin', degree: 'BSc', field: 'Computer Science', startYear: '2012', endYear: '2016' }],
  };
  it('keeps only what the profile backs up', () => {
    const out = guardResume(
      {
        headline: 'Senior Backend Engineer',
        summary: 'Backend engineer with 8 years in payments and streaming.',
        skills: [{ group: 'Languages', items: ['Go', 'Rust', 'TypeScript'] }, { group: 'Infra', items: ['Kubernetes', 'Kafka'] }, { group: 'Made up', items: ['Haskell'] }],
        roles: [
          { roleId: 'r1', bullets: ['Reduced payment latency by 40% by moving settlement onto Kafka streams', 'Grew revenue by 300% through a new pricing engine', '— Ran the on-call rotation covering 12 services'] },
          { roleId: 'ghost', bullets: ['Invented a role that does not exist at all'] },
        ],
        projects: [{ name: 'ledgerd', bullets: ['Wrote a double-entry ledger in Go'] }, { name: 'fake-project', bullets: ['Never happened but sounds good'] }],
        gaps: ['Kubernetes'],
      },
      person,
    );
    expect(out.skills).toEqual([{ group: 'Languages', items: ['Go', 'TypeScript'] }, { group: 'Infra', items: ['Kafka'] }]);
    expect(out.roles.map((r) => r.roleId)).toEqual(['r1', 'r2']);
    expect(out.roles[0].bullets).toEqual(['Reduced payment latency by 40% by moving settlement onto Kafka streams', 'Ran the on-call rotation covering 12 services']);
    // A role the model skipped keeps its own bullets: no gap in the work history.
    expect(out.roles[1].bullets).toEqual(['Built the billing API in TypeScript']);
    expect(out.projects.map((x) => x.name)).toEqual(['ledgerd']);
    // The model does not decide what the person calls themselves.
    expect(out.headline).toBe('Backend Engineer');
    expect(guardResume({ summary: 'Engineer with 15 years of experience.' }, person).summary).toBe(person.summary);
    expect(guardResume(undefined, person)).toMatchObject({ headline: 'Backend Engineer', roles: [{ roleId: 'r1' }, { roleId: 'r2' }] });
    expect(numbersBacked('saved 40% and $1,200', 'saved 40 percent, 1200 dollars')).toBe(true);
    expect(numbersBacked('saved 41%', 'saved 40%')).toBe(false);
  });
  it('throws out a line naming a tool that job never used, even when the person used it elsewhere', () => {
    const out = guardResume({ roles: [{ roleId: 'r1', bullets: ['Moved settlement onto Kafka streams running on Kubernetes', 'Rebuilt the settlement service in Golang on Kafka'] }, { roleId: 'r2', bullets: ['Built the billing API in TypeScript on top of Kafka'] }] }, person);
    expect(out.roles[0].bullets).toEqual(['Rebuilt the settlement service in Golang on Kafka']);
    expect(out.roles[1].bullets).toEqual(['Built the billing API in TypeScript']);
    expect(guardResume({ summary: 'Backend engineer who runs everything on Kubernetes.' }, person).summary).toBe(person.summary);
  });
  it('knows the same technology under its other names, and does not take ordinary words for one', () => {
    expect(mentions('Tuned Postgres', 'PostgreSQL') && mentions('Built with Next.js', 'React') && mentions('Ran on EKS', 'K8s') && mentions('Ran on EKS', 'AWS')).toBe(true);
    expect(mentions('Used React', 'React performance tuning') || mentions('Used React', 'Next.js') || mentions('Wrote JavaScript', 'Java')).toBe(false);
    expect(techIn('Helped the team go to market and express ideas that spark joy')).toEqual([]);
    expect(techIn('Wrote Go services')).toEqual(['Go']);
  });
  it('adds skills the job asks for and the person has, and never the others', () => {
    const job = { title: 'Full Stack Engineer', terms: ['Postgres', 'Redis', 'Kafka', 'Kubernetes'] };
    const out = guardResume({ skills: [{ group: 'Languages', items: ['Go'] }] }, person, job);
    expect(out.skills).toEqual([{ group: 'Languages', items: ['Go'] }, { group: 'Other', items: ['Postgres', 'Redis', 'Kafka'] }]);
    expect(jobMatch(person, out, job.terms)).toEqual({ shown: ['Postgres', 'Redis', 'Kafka'], missing: ['Kubernetes'] });
    expect(unused(person, { ...out, roles: [{ roleId: 'r1', bullets: ['Led a team'] }] }, ['Kafka', 'Redis', 'Kubernetes'])).toEqual(['Kafka']);
  });
  it('uses the job\'s title as the headline only when the work behind it is real', () => {
    const full: Profile = { ...person, seniority: 'Senior', headline: 'Full-stack engineer' };
    expect(headlineFor('Senior Full Stack Engineer, Payments (Remote, US)', full)).toBe('Senior Full Stack Engineer');
    expect(headlineFor('Senior Engineer, Full Stack', full)).toBe('Senior Engineer, Full Stack');
    expect(headlineFor('Staff Software Engineer', full)).toBe('Software Engineer');
    expect(headlineFor('Founding Engineer', full)).toBe('Full-stack engineer');
    expect(headlineFor('AI Engineer', full)).toBe('Full-stack engineer');
    expect(headlineFor('AI Engineer', { ...full, work: [{ ...person.work[0], extra: 'Built a RAG assistant on OpenAI' }] })).toBe('AI Engineer');
    expect(headlineFor('Full Stack Engineer', person)).toBe('Backend Engineer');
  });
  it('collects the skills jobs ask for and lets the person add one with what they did', () => {
    const j = (keywords: string[]) => ({ status: 'new' as const, analysis: { keywords } as never });
    const jobs = [j(['Kubernetes', 'Go', 'Terraform']), j(['K8s', 'Postgres']), { status: 'new' as const }];
    expect(skillGaps(jobs, person)).toEqual([{ term: 'Kubernetes', jobs: 2 }, { term: 'Terraform', jobs: 1 }]);
    expect(skillGaps(jobs, { ...person, skillsNo: 'Terraform' }).map((g) => g.term)).toEqual(['Kubernetes']);
    const added = { ...person, ...addSkill(person, 'Kubernetes', 'Moved 12 services to a shared cluster', 'r1') };
    expect(skillGaps(jobs, added).map((g) => g.term)).toEqual(['Terraform']);
    expect(guardResume({ roles: [{ roleId: 'r1', bullets: ['Moved 12 services onto a shared Kubernetes cluster'] }] }, added).roles[0].bullets[0]).toMatch(/Kubernetes/);
    // Used outside a job: fine in the skills list, not in a job's lines.
    const hobby = { ...person, ...addSkill(person, 'Kubernetes', 'Ran a home cluster for side projects', '') };
    const out = guardResume({ skills: [{ group: 'Cloud', items: ['Kubernetes'] }], roles: [{ roleId: 'r1', bullets: ['Moved services onto a shared Kubernetes cluster'] }] }, hobby);
    expect(out.skills[0].items).toEqual(['Kubernetes']);
    expect(out.roles[0].bullets.join()).not.toMatch(/Kubernetes/);
  });
  it('makes a PDF that reads back as text in the right order', async () => {
    const { bytes } = await renderResumePdf(person, guardResume(undefined, person));
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
    const content = await (await doc.getPage(1)).getTextContent();
    const text = content.items.map((i) => ('str' in i ? i.str : '')).join(' ').replace(/\s+/g, ' ');
    const at = ['Ada Lovelace', 'ada@example.com', 'SUMMARY', 'SKILLS', 'PostgreSQL', 'EXPERIENCE', 'Senior Engineer', 'Mar 2021 - Present', 'Acme', 'Cut payment latency', 'Beta', 'PROJECTS', 'EDUCATION'].map((x) => text.indexOf(x));
    expect(at.every((x, i) => x >= 0 && (!i || x > at[i - 1])), JSON.stringify(at)).toBe(true);
  });
  it('keeps a long job title whole and makes the email and links clickable', async () => {
    const title = 'Senior Software Engineer, Payments Platform, Developer Experience and Internal Tools for Merchants';
    const who: Profile = { ...person, linkedin: 'https://www.linkedin.com/in/ada-example/', github: 'github.com/ada-example', work: [{ ...person.work[0], title }, ...person.work.slice(1)] };
    const { bytes } = await renderResumePdf(who, guardResume(undefined, who));
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const page = await (await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise).getPage(1);
    const text = (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ').replace(/\s+/g, ' ');
    expect(text).toContain('Developer Experience');
    expect(text).toContain('Internal Tools for Merchants');
    expect(text).toContain('linkedin.com/in/ada-example');
    const links = (await page.getAnnotations()).filter((a) => a.subtype === 'Link').map((a) => a.url);
    expect(links).toEqual(['mailto:ada@example.com', 'https://linkedin.com/in/ada-example', 'https://github.com/ada-example']);
  });
  it('renders a real-text PDF that stays within two pages', async () => {
    const one = await renderResumePdf(person, guardResume(undefined, person));
    expect(one.pages).toBe(1);
    expect(new TextDecoder('latin1').decode(one.bytes.slice(0, 5))).toBe('%PDF-');
    const long = 'Rebuilt the “settlement” pipeline — moving it to streams, which cut latency and removed a nightly batch job that had failed weekly ✓';
    const big: Profile = { ...person, work: Array.from({ length: 9 }, (_, i) => ({ ...person.work[0], id: `w${i}`, company: `Company ${i}`, bullets: Array(6).fill(long).join('\n') })) };
    const two = await renderResumePdf(big, guardResume(undefined, big));
    expect(two.pages).toBe(2);
  });
  it('knows what a profile is missing', () => {
    expect(profileGaps(EMPTY_PROFILE)).toHaveLength(12);
    expect(profileCompleteness(EMPTY_PROFILE)).toBe(0);
    expect(profileGaps(person)).toEqual(['Location', 'Work authorization answers', 'Salary floor and target', 'LinkedIn', 'Target role']);
    expect(hasResume(person) && !hasResume(EMPTY_PROFILE)).toBe(true);
  });
});
