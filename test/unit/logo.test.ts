import { describe, expect, it } from 'vitest';
import { logoPage, logoUrl, pageLogo, siteGuess } from '../../src/shared/logo';
import { ycPatch, ycRows } from '../../src/shared/yc';
import { companyInfo, jobVerdict, signsIn, startupVerdict } from '../../src/shared/startup';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { SITES } from '../../src/shared/sites';

describe('company logos', () => {
  it('keeps a picture address only when it is a plain https address', () => {
    expect(logoUrl('https://cdn.example.com/logos/acme.png')).toBe('https://cdn.example.com/logos/acme.png');
    expect(logoUrl(' https://cdn.example.com/a.png ')).toBe('https://cdn.example.com/a.png');
    expect(logoUrl('http://cdn.example.com/a.png')).toBeUndefined();
    expect(logoUrl('javascript:alert(1)')).toBeUndefined();
    expect(logoUrl('https://cdn.example.com/a.png" onerror="x')).toBeUndefined();
    expect(logoUrl('')).toBeUndefined();
    expect(logoUrl(undefined)).toBeUndefined();
    expect(logoUrl(42)).toBeUndefined();
  });

  it('finds the company website in its own posting', () => {
    expect(siteGuess('Acme', 'Read more at https://www.acme.com/about before you apply.')).toBe('acme.com');
    expect(siteGuess('Acme, Inc.', 'Questions? Write to careers@acme.io.')).toBe('acme.io');
    expect(siteGuess('Acme', 'See getacme.com and our blog.')).toBe('getacme.com');
    expect(siteGuess('Acme', 'See acmehq.com.')).toBe('acmehq.com');
    expect(siteGuess('Acme AI', 'We are acme.ai, and we build robots.')).toBe('acme.ai');
    expect(siteGuess('Acme Labs', 'Visit acme.dev today.')).toBe('acme.dev');
    expect(siteGuess('Blue Sky', 'Our site: blue-sky.co.uk/jobs')).toBe('blue-sky.co.uk');
    expect(siteGuess('Acme', 'Docs live at docs.acme.com/start')).toBe('acme.com');
  });

  it('guesses nothing from an address that belongs to somebody else', () => {
    expect(siteGuess('Acme', 'We use github.com and notion.so every day. Apply at boards.greenhouse.io/acme.')).toBeUndefined();
    expect(siteGuess('Acme', 'You know Node.js and write readme.md files. Send acme.pdf.')).toBeUndefined();
    expect(siteGuess('Acme', 'Our customers include acmecorp-rival.com.')).toBeUndefined();
    expect(siteGuess('Go', 'See go.dev')).toBeUndefined();
    expect(siteGuess('Acme', undefined)).toBeUndefined();
    expect(siteGuess('', 'acme.com')).toBeUndefined();
  });

  it('takes the logo a job site gives with a job', () => {
    const now = Date.UTC(2026, 11, 9);
    const fresh = { ids: [] };
    const none = () => false;
    const ok = SITES.remoteok.take([{ legal: 'x' }, { id: '1', company: 'Acme', position: 'Engineer', url: 'https://remoteok.com/remote-jobs/1', company_logo: 'https://cdn.example.com/acme.png', epoch: now / 1000 }], fresh, now, none);
    expect(ok.items[0].logo).toBe('https://cdn.example.com/acme.png');
    const bare = SITES.remoteok.take([{ id: '2', company: 'Acme', position: 'Engineer', url: 'https://remoteok.com/remote-jobs/2', company_logo: '', epoch: now / 1000 }], fresh, now, none);
    expect('logo' in bare.items[0]).toBe(false);
    const rem = SITES.remotive.take({ jobs: [{ id: 7, company_name: 'Acme', title: 'Engineer', url: 'https://remotive.com/remote-jobs/software-dev/engineer-7', company_logo: 'https://cdn.example.com/r.png', publication_date: '2026-12-08T10:00:00' }] }, fresh, now, none);
    expect(rem.items[0].logo).toBe('https://cdn.example.com/r.png');
  });
});

describe('what a posting says about its own company', () => {
  const lim = { ...DEFAULT_SETTINGS, startupMaxSize: 50, startupMaxAge: 5 };

  it('reads the stage, the head count and the founding year when the company says them about itself', () => {
    expect(signsIn('We are a seed-stage startup building tools for nurses.')).toEqual({ stage: 'Seed' });
    expect(signsIn('Acme just raised a $12M Series A led by Example Ventures.')).toEqual({ stage: 'Series A' });
    expect(signsIn('A pre-seed company. Founded in 2025.')).toEqual({ stage: 'Pre-seed', founded: 2025 });
    expect(signsIn('We’re a team of 14 across three time zones.')).toEqual({ size: '14' });
    expect(signsIn("We're a small, fully remote team of about 30.")).toEqual({ size: '30' });
    expect(signsIn('We are now 1200 people in nine offices.')).toEqual({ size: '1200' });
    expect(signsIn('A 9-person startup. An early-stage company.')).toEqual({ stage: 'Early Stage', size: '9' });
  });

  it('reads nothing from words about customers, one team or the job', () => {
    expect(signsIn('We sell to seed-stage startups and to companies with 500+ employees.')).toEqual({});
    expect(signsIn('You will join a team of 8 engineers and plant the seed of a new product.')).toEqual({});
    expect(signsIn('Our customers raised their Series B with our help? No: they were founded in 3020.')).toEqual({});
    expect(signsIn(undefined)).toEqual({});
  });

  it('uses those words only when nothing better is known', () => {
    const text = 'We are a seed-stage startup founded in 2024. We are a team of 14.';
    expect(companyInfo({ description: text })).toMatchObject({ stage: 'Seed', size: '14', founded: 2024 });
    expect(companyInfo({ description: text, companyInfo: { size: '51-200', founded: 2012 } })).toMatchObject({ size: '51-200', founded: 2012 });
  });

  it('calls a company at an early stage a startup, unless a known fact is over a limit', () => {
    expect(startupVerdict({ stage: 'Seed' }, lim, 2026)).toEqual({ kind: 'yes', why: 'Seed company' });
    expect(startupVerdict({ stage: 'Series A', size: '11-50' }, lim, 2026)).toEqual({ kind: 'yes', why: 'Series A company, 11-50 people' });
    expect(startupVerdict({ stage: 'Seed', size: '201-500' }, lim, 2026).kind).toBe('no');
    expect(startupVerdict({ stage: 'Series C' }, lim, 2026).kind).toBe('unknown');
    expect(startupVerdict({ stage: 'Public' }, lim, 2026).kind).toBe('unknown');
    const job = { source: 'board' as const, title: 'Full Stack Engineer', location: 'Remote, United States', remote: true, company: 'Acme' };
    expect(jobVerdict({ ...job, description: 'We are a team of 14, founded in 2024.' }, lim, 2026).kind).toBe('yes');
    expect(jobVerdict({ ...job, description: 'We are now 1200 people.' }, lim, 2026)).toMatchObject({ kind: 'no', why: '1200 people (your limit is 50)' });
    expect(jobVerdict({ ...job, description: 'A nice place to work.' }, lim, 2026).kind).toBe('unknown');
  });
});

describe('logos from a company board page', () => {
  it('knows the board page of a job by its link', () => {
    expect(logoPage({ url: 'https://job-boards.greenhouse.io/acme/jobs/77', applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/77' })).toBe('https://job-boards.greenhouse.io/acme');
    expect(logoPage({ url: 'https://jobs.lever.co/Acme/1b2c3d4e-0000-4000-8000-000000000001', applyUrl: 'https://jobs.lever.co/Acme/1b2c3d4e-0000-4000-8000-000000000001/apply' })).toBe('https://jobs.lever.co/Acme');
    expect(logoPage({ url: 'https://jobs.eu.lever.co/acme/1b2c3d4e-0000-4000-8000-000000000001' })).toBe('https://jobs.eu.lever.co/acme');
    expect(logoPage({ url: 'https://jobs.ashbyhq.com/acme/1b2c3d4e-0000-4000-8000-000000000001' })).toBe('https://jobs.ashbyhq.com/acme');
    expect(logoPage({ url: 'https://remoteok.com/remote-jobs/1' })).toBeUndefined();
    expect(logoPage({ url: 'not a link' })).toBeUndefined();
  });

  it('reads the logo a board page shows', () => {
    expect(pageLogo('<head><meta property="og:image" content="https://cdn.example.com/logos/acme.png?1&amp;2" /></head>')).toBe('https://cdn.example.com/logos/acme.png?1&2');
    expect(pageLogo('<meta content="https://cdn.example.com/a.png" property="og:image">')).toBe('https://cdn.example.com/a.png');
    expect(pageLogo('<meta property="og:image" content="https://cdn.example.com/wide.png"><script>{"logoSquareImageUrl":"https:\u002F\u002Fcdn.example.com\u002Fsquare.png"}</script>')).toBe('https://cdn.example.com/square.png');
    expect(pageLogo('<meta property="og:image" content="/relative.png">')).toBeUndefined();
    expect(pageLogo('<h1>Jobs</h1>')).toBeUndefined();
  });
});

describe('the public list of YC companies', () => {
  const list = [
    { name: 'Acme Robotics', website: 'https://www.acmerobotics.example', small_logo_thumb_url: 'https://cdn.example.com/acme.png', team_size: 18, batch: 'Summer 2023', status: 'Active', one_liner: 'Robots for farms' },
    { name: 'Old Giant', website: 'https://oldgiant.example', team_size: 4000, batch: 'Winter 2012', status: 'Public' },
    { name: 'Closed Shop', website: 'https://closed.example', team_size: 2, batch: 'Winter 2020', status: 'Inactive' },
    { name: 'Twin', website: 'https://twin-one.example', team_size: 5, batch: 'Fall 2024', status: 'Active' },
    { name: 'Twinly', website: 'https://a.example', team_size: 5, batch: 'Fall 2024', status: 'Active' },
    { name: 'Twinly', website: 'https://b.example', team_size: 9, batch: 'Winter 2022', status: 'Active' },
    'junk',
  ];
  const rows = ycRows(list);
  const lim = { ...DEFAULT_SETTINGS, startupMaxSize: 50, startupMaxAge: 5 };

  it('keeps companies that are alive and whose name is theirs alone', () => {
    expect(Object.keys(rows).sort()).toEqual(['acmerobotics', 'oldgiant', 'twin']);
    expect(rows.acmerobotics).toEqual({ name: 'Acme Robotics', domain: 'acmerobotics.example', logo: 'https://cdn.example.com/acme.png', size: 18, batch: 'Summer 2023', year: 2023, about: 'Robots for farms' });
    expect(ycRows({ error: 'not the list' })).toEqual({});
  });

  it('fills what a job does not know: website, logo, size, batch', () => {
    const job = { source: 'board' as const, title: 'Full Stack Engineer', location: 'Remote, United States', remote: true, company: 'Acme Robotics, Inc.' };
    const patch = ycPatch(job, rows)!;
    expect(patch).toEqual({ companyDomain: 'acmerobotics.example', logo: 'https://cdn.example.com/acme.png', companyInfo: { size: '18', founded: 2023, stage: 'YC Summer 2023', about: 'Robots for farms' } });
    expect(jobVerdict({ ...job, ...patch }, lim, 2026)).toMatchObject({ kind: 'yes' });
    expect(jobVerdict({ ...job, company: 'Old Giant', ...ycPatch({ company: 'Old Giant' }, rows) }, lim, 2026).kind).toBe('no');
  });

  it('leaves alone what is known, and a company of the same name with another website', () => {
    expect(ycPatch({ company: 'Acme Robotics', companyDomain: 'acmerobotics.example', logo: 'https://cdn.example.com/own.png', companyInfo: { size: '11-50', founded: 2022, stage: 'Seed', about: 'x' } }, rows)).toBeUndefined();
    expect(ycPatch({ company: 'Acme Robotics', companyDomain: 'other.example' }, rows)).toBeUndefined();
    expect(ycPatch({ company: 'Nobody Listed' }, rows)).toBeUndefined();
    expect(ycPatch({ company: 'Twinly' }, rows)).toBeUndefined();
  });
});
