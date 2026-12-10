import { describe, expect, it } from 'vitest';
import { applyUrlFor, companyKey, dupKey, formUrl, jobKey, jobKeys, joinable, keyedJob, mergeJob, parseAtsUrl, sameOpening, strongKey } from '../../src/shared/ats';
import { DEFAULT_PROFILE_ID, scopedId } from '../../src/shared/settings';
import type { Job } from '../../src/shared/types';

describe('job links', () => {
  it('keeps the posting id of a board shown inside a company page', () => {
    const ashby = parseAtsUrl('https://acme.example.com/careers?ashby_jid=7c1f0a52-11aa-4c0e-9f3b-2d5e8a7b6c41&utm_source=x');
    expect(ashby).toMatchObject({ ats: 'ashby', jobId: '7c1f0a52-11aa-4c0e-9f3b-2d5e8a7b6c41', isApplyPage: false });
    expect(ashby?.token).toBeUndefined();
    const gh = parseAtsUrl('https://acme.example.com/careers?gh_jid=77');
    expect(gh).toMatchObject({ ats: 'greenhouse', jobId: '77' });
    expect(gh?.token).toBeUndefined();
    expect(parseAtsUrl('https://acme.example.com/careers?ashby_jid=')).toBeUndefined();
  });
  it('reads the short Workable link as a posting whose board is not known', () => {
    for (const link of ['https://apply.workable.com/j/ABC123', 'https://apply.workable.com/j/ABC123/apply']) {
      const r = parseAtsUrl(link);
      expect(r, link).toMatchObject({ ats: 'workable', jobId: 'ABC123' });
      expect(r?.token, link).toBeUndefined();
    }
    expect(parseAtsUrl('https://apply.workable.com/j/ABC123/apply')?.isApplyPage).toBe(true);
    expect(parseAtsUrl('https://apply.workable.com/acme/j/ABC123/')).toMatchObject({ token: 'acme', jobId: 'ABC123' });
  });
  it('skips the language part of a Rippling link', () => {
    expect(parseAtsUrl('https://ats.rippling.com/en-US/acme/jobs/7f3a9b1c')).toMatchObject({ ats: 'rippling', token: 'acme', jobId: '7f3a9b1c' });
    expect(parseAtsUrl('https://ats.rippling.com/fr-CA/young-co/jobs/9b1c7f3a/apply')).toMatchObject({ token: 'young-co', jobId: '9b1c7f3a' });
    expect(parseAtsUrl('https://ats.rippling.com/en-US/acme')).toMatchObject({ token: 'acme' });
    // A board whose own name looks like a language code is still a board.
    expect(parseAtsUrl('https://ats.rippling.com/go-to/jobs/7f3a9b1c')).toMatchObject({ token: 'go-to', jobId: '7f3a9b1c' });
    expect(parseAtsUrl('https://ats.rippling.com/go-to/')).toMatchObject({ token: 'go-to' });
    expect(parseAtsUrl('https://ats.rippling.com/acme/jobs/7f3a9b1c')).toMatchObject({ token: 'acme', jobId: '7f3a9b1c' });
  });
  it('reads Teamtailor and Personio links: the company in the host, the number as the posting', () => {
    expect(parseAtsUrl('https://acmebikes.teamtailor.com/jobs/8848061-senior-engineer')).toEqual({ ats: 'teamtailor', token: 'acmebikes', jobId: '8848061', isApplyPage: false });
    expect(parseAtsUrl('https://acmebikes.teamtailor.com/en/jobs/8848061-senior-engineer/applications/new')).toEqual({ ats: 'teamtailor', token: 'acmebikes', jobId: '8848061', isApplyPage: true });
    expect(parseAtsUrl('https://acmebikes.teamtailor.com/jobs/8848061')).toMatchObject({ token: 'acmebikes', jobId: '8848061' });
    // The list of jobs and other pages name the company and no posting.
    for (const link of ['https://acmebikes.teamtailor.com/jobs', 'https://acmebikes.teamtailor.com/', 'https://acmebikes.teamtailor.com/departments/engineering', 'https://acmebikes.teamtailor.com/jobs/internal']) {
      expect(parseAtsUrl(link), link).toEqual({ ats: 'teamtailor', token: 'acmebikes', jobId: undefined, isApplyPage: false });
    }
    expect(parseAtsUrl('https://acmebikes.jobs.personio.com/job/2919711?language=en#apply')).toEqual({ ats: 'personio', token: 'acmebikes', jobId: '2919711', isApplyPage: false });
    expect(parseAtsUrl('https://acmebikes.jobs.personio.com/')).toEqual({ ats: 'personio', token: 'acmebikes', jobId: undefined, isApplyPage: false });
    expect(parseAtsUrl('https://acmebikes.jobs.personio.de/job/2919711')).toBeUndefined();
    expect(jobKeys('https://acmebikes.teamtailor.com/jobs/8848061-senior-engineer')).toEqual(['teamtailor:acmebikes:8848061']);
    expect(jobKeys('https://acmebikes.jobs.personio.com/job/2919711?language=en')).toEqual(['personio:acmebikes:2919711']);
    expect(applyUrlFor('teamtailor', 'acmebikes', '8848061')).toBe('https://acmebikes.teamtailor.com/jobs/8848061');
    expect(applyUrlFor('personio', 'acmebikes', '2919711')).toBe('https://acmebikes.jobs.personio.com/job/2919711?language=en');
  });
  it('takes the number in front as the id of a SmartRecruiters posting', () => {
    expect(parseAtsUrl('https://jobs.smartrecruiters.com/Acme/743999999-senior-engineer?oga=true')).toMatchObject({ ats: 'smartrecruiters', token: 'Acme', jobId: '743999999' });
    expect(parseAtsUrl('https://jobs.smartrecruiters.com/Acme/743999999')).toMatchObject({ token: 'Acme', jobId: '743999999' });
  });
  it('says when a Lever board is on the EU site', () => {
    expect(parseAtsUrl('https://jobs.eu.lever.co/acme/ab-12/apply')).toMatchObject({ ats: 'lever', token: 'acme', jobId: 'ab-12', eu: true, isApplyPage: true });
    expect(parseAtsUrl('https://jobs.eu.lever.co/acme')).toMatchObject({ token: 'acme', eu: true });
    expect(parseAtsUrl('https://jobs.lever.co/acme/ab-12')?.eu).toBeUndefined();
  });
  it('finds the board of an embedded Greenhouse board, and never takes "embed" for one', () => {
    expect(parseAtsUrl('https://boards.greenhouse.io/embed/job_board?for=acme')).toMatchObject({ ats: 'greenhouse', token: 'acme', isApplyPage: false });
    expect(parseAtsUrl('https://boards.greenhouse.io/embed/job_board/js?for=acme')?.token).toBe('acme');
    expect(parseAtsUrl('https://boards.greenhouse.io/embed/job_board')?.token).toBeUndefined();
    expect(parseAtsUrl('https://job-boards.greenhouse.io/embed/job_app?for=acme&token=123')).toMatchObject({ token: 'acme', jobId: '123', isApplyPage: true });
    // A name with nothing after the "=" is a missing one.
    expect(parseAtsUrl('https://boards.greenhouse.io/embed/job_board?for=')?.token).toBeUndefined();
    expect(parseAtsUrl('https://boards.greenhouse.io/embed/job_app?for=acme&token=&gh_jid=77')).toMatchObject({ token: 'acme', jobId: '77' });
  });
  it('reads a Greenhouse link with the id after the question mark', () => {
    expect(parseAtsUrl('https://boards.greenhouse.io/acme?gh_jid=77')).toMatchObject({ ats: 'greenhouse', token: 'acme', jobId: '77' });
    // The id in the path is the posting; a tracking copy after it changes nothing.
    expect(parseAtsUrl('https://boards.greenhouse.io/acme/jobs/77?gh_jid=77')).toMatchObject({ token: 'acme', jobId: '77', isApplyPage: true });
  });
  it('does not take an Ashby form that belongs to no posting, or the board script, for a posting', () => {
    const form = 'https://jobs.ashbyhq.com/acme/form/general-application';
    expect(parseAtsUrl(form)).toMatchObject({ ats: 'ashby', token: 'acme', isApplyPage: true });
    expect(parseAtsUrl(form)?.jobId).toBeUndefined();
    expect(parseAtsUrl('https://jobs.ashbyhq.com/acme/embed')?.jobId).toBeUndefined();
    // "form" as an id would be one posting for every company on the site: such a page is known by its address.
    expect(jobKeys(form)).toEqual(['url:jobs.ashbyhq.com/acme/form/general-application']);
    expect(jobKeys('https://jobs.ashbyhq.com/young-co/form/general-application').filter((k) => jobKeys(form).includes(k))).toEqual([]);
    expect(jobKeys('https://jobs.ashbyhq.com/acme/form/referral')).not.toEqual(jobKeys(form));
    // It is the form already: no step to add.
    expect(formUrl(form)).toBe(form);
    expect(sameOpening({ url: form }, { url: 'https://jobs.ashbyhq.com/acme/u1' })).toBe(true);
  });
  it('never throws on a badly escaped link', () => {
    expect(parseAtsUrl('https://jobs.ashbyhq.com/acme%zz/u1')).toMatchObject({ ats: 'ashby', token: 'acme%zz', jobId: 'u1' });
    expect(jobKey('https://jobs.ashbyhq.com/acme%zz/u1')).toBe('ashby:acme%zz:u1');
  });
  it('adds the form step only on the site that has one', () => {
    expect(formUrl('https://acme.example.com/careers?ashby_jid=u1')).toBe('https://acme.example.com/careers?ashby_jid=u1');
    expect(formUrl('https://jobs.ashbyhq.com/acme/u1')).toBe('https://jobs.ashbyhq.com/acme/u1/application');
    expect(formUrl('https://apply.workable.com/j/ABC123')).toBe('https://apply.workable.com/j/ABC123/apply');
    expect(formUrl('https://jobs.eu.lever.co/acme/ab-12')).toBe('https://jobs.eu.lever.co/acme/ab-12/apply');
  });
});

describe('job keys', () => {
  it('names a posting by site, board and id, and by the id alone where ids are unique across the site', () => {
    expect(jobKeys('https://job-boards.greenhouse.io/Acme/jobs/77?gh_src=x')).toEqual(['greenhouse:acme:77', 'greenhouse:?:77']);
    expect(jobKeys('https://jobs.eu.lever.co/acme/ab-12/apply')).toEqual(['lever:acme:ab-12', 'lever:?:ab-12']);
    expect(jobKeys('https://jobs.ashbyhq.com/Acme%20Inc/u1/application')).toEqual(['ashby:acme inc:u1', 'ashby:?:u1']);
    expect(jobKeys('https://apply.workable.com/acme/j/ABC123/apply/').slice(0, 2)).toEqual(['workable:acme:ABC123', 'workable:?:ABC123']);
    // On the other sites an id means something only on its own board.
    expect(jobKeys('https://acme.bamboohr.com/careers/45')).toEqual(['bamboohr:acme:45']);
    expect(jobKeys('https://ats.rippling.com/en-US/acme/jobs/7f3a9b1c')).toEqual(['rippling:acme:7f3a9b1c']);
    expect(jobKeys('https://jobs.smartrecruiters.com/Acme/743999999')).toEqual(['smartrecruiters:acme:743999999']);
  });
  it('names a posting by its id alone when the link does not say which board', () => {
    expect(jobKeys('https://acme.example.com/careers?gh_jid=77')).toEqual(['greenhouse:?:77']);
    expect(jobKeys('https://acme.example.com/careers?ashby_jid=u1')).toEqual(['ashby:?:u1']);
    expect(jobKeys('https://apply.workable.com/j/ABC123')[0]).toBe('workable:?:ABC123');
    expect(jobKeys('https://boards.greenhouse.io/embed/job_app?token=123')).toEqual(['greenhouse:?:123']);
  });
  it('keeps the address as the key of a page that is not a known posting', () => {
    expect(jobKeys('https://www.example.com/careers/1/apply')).toEqual(['url:example.com/careers/1']);
    expect(jobKeys('https://example.com/careers/1/')).toEqual(['url:example.com/careers/1']);
    // A Workday posting has a key of its own now; the address it was saved under before stays as another name.
    expect(jobKeys('https://acme.wd1.myworkdayjobs.com/en-US/careers/job/Remote/Engineer_R1/apply')).toEqual(['workday:acme.wd1/careers:Engineer_R1', 'url:acme.wd1.myworkdayjobs.com/en-US/careers/job/Remote/Engineer_R1']);
    expect(jobKeys('https://acme.wd1.myworkdayjobs.com/careers/job/Engineer_R1')[0]).toBe('workday:acme.wd1/careers:Engineer_R1');
    expect(jobKeys('https://acme.wd1.myworkdayjobs.com/en-US/careers')).toEqual(['url:acme.wd1.myworkdayjobs.com/en-US/careers']);
    // A board without a posting is a page like any other.
    expect(jobKeys('https://jobs.lever.co/acme')).toEqual(['url:jobs.lever.co/acme']);
    expect(jobKeys('https://boards.greenhouse.io/embed/job_board?for=acme')).toEqual(['url:boards.greenhouse.io/embed/job_board']);
    expect(jobKeys('not a link')).toEqual(['url:not a link']);
  });
  it('gives jobKey the first key, as a string, for every kind of link', () => {
    for (const link of ['https://jobs.lever.co/acme/ab-12', 'https://acme.example.com/careers?gh_jid=77', 'https://apply.workable.com/j/ABC123', 'https://example.com/careers/1', 'not a link', '']) {
      expect(typeof jobKey(link), link).toBe('string');
      expect(jobKey(link), link).toBe(jobKeys(link)[0]);
    }
  });
  it('still finds a row saved under the key an older version gave the link', () => {
    // Each link with the key the version before the feed stored it under. These keys were right: a new row still gets them.
    const same: [string, string][] = [
      ['https://job-boards.greenhouse.io/acme/jobs/123?gh_src=x', 'greenhouse:acme:123'],
      ['https://boards.greenhouse.io/Acme/jobs/5', 'greenhouse:acme:5'],
      ['https://job-boards.greenhouse.io/embed/job_app?for=acme&token=123', 'greenhouse:acme:123'],
      ['https://jobs.lever.co/acme/ab-12/apply?lever-source=x', 'lever:acme:ab-12'],
      ['https://jobs.eu.lever.co/acme/ab-12', 'lever:acme:ab-12'],
      ['https://jobs.ashbyhq.com/Acme%20Inc/u1/application', 'ashby:acme inc:u1'],
      ['https://apply.workable.com/acme/j/ABC123/apply/', 'workable:acme:ABC123'],
      ['https://jobs.smartrecruiters.com/Acme/743999999', 'smartrecruiters:acme:743999999'],
      ['https://acme.bamboohr.com/careers/45', 'bamboohr:acme:45'],
      ['https://ats.rippling.com/acme/jobs/7f3a9b1c/apply', 'rippling:acme:7f3a9b1c'],
      ['https://www.example.com/careers/1/apply', 'url:example.com/careers/1'],
    ];
    for (const [link, old] of same) expect(jobKey(link), link).toBe(old);
    // These links get a better first key now; the old one stays as another name for the posting.
    const renamed: [string, string][] = [
      ['https://acme.wd1.myworkdayjobs.com/en-US/careers/job/Remote/Engineer_R1/apply', 'url:acme.wd1.myworkdayjobs.com/en-US/careers/job/Remote/Engineer_R1'],
      ['https://apply.workable.com/j/ABC123', 'workable:j:ABC123'],
      ['https://apply.workable.com/j/ABC123/apply', 'workable:j:ABC123'],
      ['https://jobs.smartrecruiters.com/Acme/743999999-senior-engineer?oga=true', 'smartrecruiters:acme:743999999-senior-engineer'],
      // A company page that has the id in its path too was a good key.
      ['https://acme.example.com/careers/77?gh_jid=77', 'url:acme.example.com/careers/77'],
      ['https://acme.example.com/jobs/senior-engineer-77/?gh_jid=77', 'url:acme.example.com/jobs/senior-engineer-77'],
    ];
    for (const [link, old] of renamed) {
      expect(jobKeys(link).slice(1), link).toContain(old);
      expect(jobKey(link), link).not.toBe(old);
    }
  });
  it('finds a row saved from the short Workable link when the board lists the posting', () => {
    const saved = 'workable:j:ABC123';
    expect(jobKeys('https://apply.workable.com/acme/j/ABC123')).toContain(saved);
    expect(jobKeys('https://apply.workable.com/acme/j/XYZ789')).not.toContain(saved);
  });
  it('no longer gives two postings on one company page the same key', () => {
    const a = jobKeys('https://acme.example.com/careers?gh_jid=77');
    const b = jobKeys('https://acme.example.com/careers?gh_jid=78');
    expect(a[0]).not.toBe(b[0]);
    expect(a.filter((k) => b.includes(k))).toEqual([]);
    // The old key was the page, shared by every job on it: a lookup under it would find another job.
    expect(a).not.toContain('url:acme.example.com/careers');
    expect(jobKeys('https://acme.example.com/careers?ashby_jid=u1')).not.toContain('url:acme.example.com/careers');
    expect(jobKeys('https://boards.greenhouse.io/acme?gh_jid=77')).not.toContain('url:boards.greenhouse.io/acme');
    // The same for the key a Rippling link with a language part used to get: one key for every job of every company.
    expect(jobKeys('https://ats.rippling.com/en-US/acme/jobs/7f3a9b1c')).not.toContain('rippling:en-us:jobs');
    // A path that only looks like it holds the id does not make the page a posting.
    expect(jobKeys('https://acme7.example.com/careers/1977?gh_jid=77')).toEqual(['greenhouse:?:77']);
  });
  it('gives every link to one posting a key in common', () => {
    const shared = (x: string, y: string) => jobKeys(x).filter((k) => jobKeys(y).includes(k));
    const hosted = 'https://job-boards.greenhouse.io/acme/jobs/77';
    expect(jobKey('https://job-boards.greenhouse.io/embed/job_app?for=acme&token=77')).toBe(jobKey(hosted));
    expect(jobKey(applyUrlFor('greenhouse', 'acme', '77'))).toBe(jobKey(hosted));
    expect(shared('https://acme.example.com/careers?gh_jid=77', hosted)).toEqual(['greenhouse:?:77']);
    expect(shared('https://acme.example.com/careers?ashby_jid=u1', 'https://jobs.ashbyhq.com/acme/u1/application')).toEqual(['ashby:?:u1']);
    expect(shared('https://apply.workable.com/j/ABC123', applyUrlFor('workable', 'acme', 'ABC123'))).toContain('workable:?:ABC123');
    expect(shared('https://jobs.smartrecruiters.com/Acme/743999999-senior-engineer', 'https://jobs.smartrecruiters.com/Acme/743999999')).toEqual(['smartrecruiters:acme:743999999']);
    // Another posting of the same board shares nothing.
    expect(shared(hosted, 'https://job-boards.greenhouse.io/acme/jobs/78')).toEqual([]);
    expect(shared('https://acme.bamboohr.com/careers/45', 'https://young-co.bamboohr.com/careers/45')).toEqual([]);
  });
  it('tells a key with site, board and posting from the weaker ones', () => {
    for (const k of ['greenhouse:acme:77', 'lever:acme:ab-12', 'ashby:acme inc:u1', 'workable:acme:ABC123', 'rippling:acme:7f3a9b1c', 'p1abc~greenhouse:acme:77']) expect(strongKey(k), k).toBe(true);
    for (const k of ['greenhouse:?:77', 'p1abc~ashby:?:u1', 'url:example.com/careers/1', 'url:example.com/a:b:c', 'jobright:acme|seniorengineer', 'workable:j:ABC123', 'greenhouse:acme', 'greenhouse:acme:', '']) expect(strongKey(k), k).toBe(false);
    // Every first key of a full link is strong; the first key of a link without a board is not.
    expect(strongKey(jobKey('https://jobs.lever.co/acme/ab-12'))).toBe(true);
    expect(strongKey(jobKey('https://apply.workable.com/j/ABC123'))).toBe(false);
    expect(jobKeys('https://apply.workable.com/acme/j/ABC123').filter(strongKey)).toEqual(['workable:acme:ABC123']);
  });
});

describe('same opening', () => {
  const at = (applyUrl: string | undefined, url = 'https://jobs.example.com/listing/1') => ({ url, applyUrl });
  it('keeps two postings of one board apart, however alike they look', () => {
    // The US copy and the Canada copy of one role.
    expect(sameOpening(at('https://job-boards.greenhouse.io/acme/jobs/101'), at('https://job-boards.greenhouse.io/acme/jobs/102'))).toBe(false);
    expect(sameOpening(at('https://jobs.lever.co/acme/ab-12/apply'), at(undefined, 'https://jobs.lever.co/acme/cd-34'))).toBe(false);
    expect(sameOpening(at('https://acme.example.com/careers?gh_jid=101'), at('https://job-boards.greenhouse.io/acme/jobs/102'))).toBe(false);
  });
  it('takes a job site row with a redirect link and the board row for one posting', () => {
    const jobright = { url: 'https://jobs.example.com/listing/1', applyUrl: 'https://go.example.com/r/9f8e7d' };
    const board = { url: 'https://jobs.lever.co/acme/ab-12', applyUrl: 'https://jobs.lever.co/acme/ab-12/apply' };
    expect(sameOpening(jobright, board)).toBe(true);
    expect(sameOpening(board, jobright)).toBe(true);
    expect(sameOpening({ url: 'https://jobs.example.com/listing/1' }, board)).toBe(true);
  });
  it('matches a link that has only the id with the full link of the same posting', () => {
    expect(sameOpening(at('https://acme.example.com/careers?gh_jid=77'), at('https://job-boards.greenhouse.io/acme/jobs/77'))).toBe(true);
    expect(sameOpening(at('https://apply.workable.com/j/ABC123'), at('https://apply.workable.com/acme/j/ABC123/apply/'))).toBe(true);
    expect(sameOpening(at('https://apply.workable.com/j/ABC123'), at('https://apply.workable.com/acme/j/XYZ789/apply/'))).toBe(false);
    expect(sameOpening(at('https://acme.example.com/careers?ashby_jid=u1'), at('https://jobs.ashbyhq.com/acme/u2'))).toBe(false);
    // One id written in capitals and in small letters is one posting.
    expect(sameOpening(at('https://apply.workable.com/j/abc123'), at('https://apply.workable.com/acme/j/ABC123/apply/'))).toBe(true);
    expect(sameOpening(at('https://jobs.lever.co/acme/AB-12/apply'), at('https://jobs.lever.co/acme/ab-12'))).toBe(true);
  });
  it('reads both links of a row, and does not rule a posting on another site out', () => {
    // A board row whose own page is on the company site and whose form is on Greenhouse.
    const board = { url: 'https://acme.example.com/careers?gh_jid=77', applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/77' };
    expect(sameOpening(board, at('https://job-boards.greenhouse.io/embed/job_app?for=acme&token=77'))).toBe(true);
    expect(sameOpening(board, at('https://job-boards.greenhouse.io/acme/jobs/78'))).toBe(false);
    // The company moved its board: the id on the other site says nothing.
    expect(sameOpening(board, at('https://jobs.ashbyhq.com/acme/u1'))).toBe(true);
  });
});

describe('joining two rows of one posting', () => {
  const DAY = 86_400_000;
  const now = Date.UTC(2026, 11, 8, 12);
  /** A job a job site listed, with its own redirect link, as it is saved today. */
  const listed = (over: Partial<Job> = {}): Job => ({
    id: 'url:go.example.com/r/9f8e7d',
    profileId: 'default',
    source: 'jobright',
    ats: 'other',
    title: 'Senior Full Stack Engineer',
    company: 'Acme',
    url: 'https://jobs.example.com/listing/1',
    applyUrl: 'https://go.example.com/r/9f8e7d',
    postedAt: now - 4 * 3_600_000,
    postedKind: 'feed',
    discoveredAt: now - 3_600_000,
    score: 88,
    scoreReason: 'Strong match',
    companyInfo: { size: '11-50', stage: 'Seed' },
    status: 'new',
    statusAt: now - 3_600_000,
    history: [{ at: now - 3_600_000, status: 'new', note: 'Found via jobright' }],
    ...over,
  });
  /** The same posting as the company's own Greenhouse board lists it. */
  const board: Partial<Job> = {
    profileId: 'default',
    source: 'board',
    ats: 'greenhouse',
    title: 'Sr. Full-Stack Engineer',
    company: 'Acme, Inc.',
    companyDomain: 'acme.example.com',
    url: 'https://job-boards.greenhouse.io/acme/jobs/77',
    applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/77',
    location: 'Remote, United States',
    remote: true,
    description: 'Build the product with a team of six.',
    salary: '$150,000 - $180,000 USD',
    logo: 'https://acme.example.com/logo.png',
    postedAt: now - 33 * DAY,
    postedKind: 'first',
    companyInfo: { size: '51-200', founded: 2023, openJobs: 12 },
    status: 'new',
    score: 10,
  };
  const boardKeys = ['greenhouse:acme:77', 'greenhouse:?:77'];

  it('fills what the row did not know and leaves what it knew', () => {
    const had = listed({ status: 'applied', description: 'The text the job site showed.', location: 'United States', remote: false });
    const m = mergeJob(had, board, boardKeys);
    expect(m).toMatchObject({ description: 'The text the job site showed.', location: 'United States', remote: false });
    expect(m).toMatchObject({ companyDomain: 'acme.example.com', salary: '$150,000 - $180,000 USD', logo: 'https://acme.example.com/logo.png' });
    // Company facts one by one: what was known stays, what was not is added.
    expect(m.companyInfo).toEqual({ size: '11-50', stage: 'Seed', founded: 2023, openJobs: 12 });
    const bare = mergeJob(listed({ status: 'applied', applyUrl: undefined, postedAt: undefined, postedKind: undefined, companyInfo: undefined }), board, boardKeys);
    expect(bare).toMatchObject({ applyUrl: board.applyUrl, description: board.description, location: 'Remote, United States', remote: true, postedAt: board.postedAt, postedKind: 'first' });
    expect(bare.companyInfo).toEqual(board.companyInfo);
    // An empty text is a gap like a missing one, in the row and in its company facts.
    const blank = mergeJob(listed({ status: 'applied', location: '', description: '', companyInfo: { size: '', stage: 'Seed' } }), board, boardKeys);
    expect(blank).toMatchObject({ location: 'Remote, United States', description: board.description, companyInfo: { size: '51-200', stage: 'Seed', founded: 2023 } });
    // Nothing to add leaves the row as it is.
    expect(mergeJob(had, { source: 'jobright' }, [])).toEqual({ ...had, dupKey: dupKey('default', 'Acme', 'Senior Full Stack Engineer') });
  });
  it('adds the keys the posting is also known under, once each and never its own id', () => {
    expect(mergeJob(listed(), board, boardKeys).keys).toEqual(boardKeys);
    const again = mergeJob(listed({ keys: ['greenhouse:?:77', 'jobright:acme|seniorfullstackengineer'] }), board, [...boardKeys, 'url:go.example.com/r/9f8e7d']);
    expect(again.keys).toEqual(['greenhouse:?:77', 'jobright:acme|seniorfullstackengineer', 'greenhouse:acme:77']);
    expect(mergeJob(listed(), {}, []).keys).toBeUndefined();
    // A row that is applied to still learns its other names: that is what stops a second application.
    expect(mergeJob(listed({ status: 'applied' }), board, boardKeys).keys).toEqual(boardKeys);
  });
  it('takes the employer\'s own link and date while the job is still new', () => {
    const m = mergeJob(listed(), board, boardKeys);
    expect(m).toMatchObject({ applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/77', url: 'https://job-boards.greenhouse.io/acme/jobs/77', ats: 'greenhouse', postedAt: now - 33 * DAY, postedKind: 'first' });
    // It stays the job site's row: its score and company facts are the ones the person saw.
    expect(m).toMatchObject({ id: 'url:go.example.com/r/9f8e7d', source: 'jobright', title: 'Senior Full Stack Engineer', company: 'Acme', score: 88, scoreReason: 'Strong match', discoveredAt: now - 3_600_000 });
    // A followed company's board counts the same.
    expect(mergeJob(listed(), { ...board, source: 'watchlist' }, boardKeys).applyUrl).toBe(board.applyUrl);
    // A board row without a date leaves the date there is, with its kind.
    expect(mergeJob(listed(), { ...board, postedAt: undefined, postedKind: undefined }, boardKeys)).toMatchObject({ applyUrl: board.applyUrl, postedAt: now - 4 * 3_600_000, postedKind: 'feed' });
  });
  it('leaves link, site and date alone once the job is past new, or when the other row is no better', () => {
    const kept = { applyUrl: 'https://go.example.com/r/9f8e7d', url: 'https://jobs.example.com/listing/1', ats: 'other', postedAt: now - 4 * 3_600_000, postedKind: 'feed' };
    for (const status of ['queued', 'applying', 'needs_review', 'applied', 'skipped', 'failed', 'interview', 'rejected', 'offer'] as const) expect(mergeJob(listed({ status }), board, boardKeys), status).toMatchObject({ ...kept, status });
    // Another job site's row, or a board whose form Sobot cannot fill, is not an upgrade.
    expect(mergeJob(listed(), { ...board, source: 'jobright' }, boardKeys)).toMatchObject(kept);
    expect(mergeJob(listed(), { ...board, source: 'manual' }, boardKeys)).toMatchObject(kept);
    expect(mergeJob(listed(), { ...board, applyUrl: 'https://acme.example.com/careers?gh_jid=77' }, boardKeys)).toMatchObject(kept);
    expect(mergeJob(listed(), { ...board, applyUrl: undefined }, boardKeys)).toMatchObject(kept);
  });
  it('never changes status, score, history or what was submitted', () => {
    const answers = [{ label: 'Email', value: 'ada@example.com', source: 'profile' as const, confidence: 1 }];
    const applied = listed({ status: 'applied', statusAt: now, appliedAt: now, appliedVia: 'sobot', answers, history: [{ at: now, status: 'applied' }], scoreTries: 1, notes: 'Call Grace back' });
    const incoming: Partial<Job> = { ...board, id: 'greenhouse:acme:77', profileId: 'p2', status: 'new', statusAt: 5, score: 10, scoreReason: 'x', history: [], answers: [], appliedAt: undefined, discoveredAt: 5, notes: 'other', scoreTries: 0, backlog: true, closedAt: 9 };
    const m = mergeJob(applied, incoming, boardKeys);
    for (const k of ['id', 'profileId', 'status', 'statusAt', 'history', 'score', 'scoreReason', 'answers', 'appliedAt', 'appliedVia', 'discoveredAt', 'notes', 'scoreTries', 'source', 'title', 'company', 'backlog', 'closedAt'] as const) expect(m[k], k).toEqual(applied[k]);
    const fresh = mergeJob(listed(), incoming, boardKeys);
    for (const k of ['id', 'profileId', 'status', 'statusAt', 'history', 'score', 'scoreReason', 'discoveredAt', 'source', 'title', 'company', 'backlog', 'closedAt'] as const) expect(fresh[k], k).toEqual(listed()[k]);
  });
  it('sets the opening key when the row has none, and returns a new row', () => {
    expect(mergeJob(listed(), board, boardKeys).dupKey).toBe('default|acme|seniorfullstackengineer');
    expect(mergeJob(listed({ dupKey: 'default|acme|kept' }), board, boardKeys).dupKey).toBe('default|acme|kept');
    const before = listed({ keys: ['greenhouse:?:77'] });
    const copy = structuredClone(before);
    const m = mergeJob(before, board, boardKeys);
    expect(m).not.toBe(before);
    expect(before).toEqual(copy);
  });
});

describe('the opening key of a company', () => {
  it('gives a board called by its short name and a job site\'s spelling one key', () => {
    // Lever and Ashby give no company name, so the board is called "brightlabs" where a job site writes "Bright Labs".
    expect(companyKey('Bright Labs')).toBe('brightlabs');
    expect(companyKey('brightlabs')).toBe('brightlabs');
    expect(companyKey('Bright Lab')).toBe('brightlab');
    expect(dupKey('default', 'Bright Labs', 'Senior Full Stack Engineer')).toBe(dupKey('default', 'brightlabs', 'Sr. Full-Stack Engineer'));
    // "Labs" with a legal ending behind it stays too.
    expect(companyKey('Bright Labs, Inc.')).toBe('brightlabs');
  });
  it('still drops the legal ending and a leading "The"', () => {
    expect(companyKey('Acme, Inc.')).toBe('acme');
    expect(companyKey('acme')).toBe('acme');
    expect(companyKey('The Acme Company')).toBe('acme');
    expect(companyKey('Acme Co., Ltd.')).toBe('acme');
    expect(companyKey('Young & Co')).toBe('youngand');
    expect(companyKey('Acme GmbH')).toBe('acme');
  });
});

describe('may a saved row take in a posting of the same company and title', () => {
  const us = ['greenhouse:acme:101', 'greenhouse:?:101'];
  const canada = ['greenhouse:acme:102', 'greenhouse:?:102'];
  const boardRow = (id: string) => ({ url: `https://job-boards.greenhouse.io/acme/jobs/${id}`, applyUrl: `https://job-boards.greenhouse.io/acme/jobs/${id}` });
  /** A job site's row: its links are redirects that name no posting. */
  const listed = (keys?: string[]) => ({ id: 'url:go.example.com/r/9f8e7d', keys, url: 'https://jobs.example.com/listing/1', applyUrl: 'https://go.example.com/r/9f8e7d' });

  it('joins a job site row that names no posting with the board\'s posting', () => {
    expect(joinable(listed(), boardRow('101'), us)).toBe(true);
    expect(joinable(listed(['jobright:acme|seniorfullstackengineer']), boardRow('101'), us)).toBe(true);
  });
  it('keeps the Canada copy apart once the US copy was joined to the row, although its links are still redirects', () => {
    const joined = listed(us);
    expect(joinable(joined, boardRow('102'), canada)).toBe(false);
    // The same posting coming in again still finds its row.
    expect(joinable(joined, boardRow('101'), us)).toBe(true);
    // Keys of another profile are scoped; the rule is the same.
    expect(joinable({ ...listed(), id: 'p2~url:go.example.com/r/9f8e7d', keys: us.map((k) => `p2~${k}`) }, boardRow('102'), canada.map((k) => `p2~${k}`))).toBe(false);
    expect(joinable({ ...listed(), keys: us.map((k) => `p2~${k}`) }, boardRow('101'), us.map((k) => `p2~${k}`))).toBe(true);
  });
  it('keeps two postings apart when the row itself is one of them', () => {
    expect(joinable({ id: 'greenhouse:acme:101', ...boardRow('101') }, boardRow('102'), canada)).toBe(false);
    // The row's links were replaced by a job site's, its id still says which posting it is.
    expect(joinable({ id: 'greenhouse:acme:101', url: 'https://jobs.example.com/listing/1', applyUrl: 'https://go.example.com/r/9f8e7d' }, { url: 'https://go.example.com/r/1' }, canada)).toBe(false);
    expect(joinable({ id: 'greenhouse:?:101', url: 'https://jobs.example.com/listing/1' }, { url: 'https://go.example.com/r/1' }, canada)).toBe(false);
    expect(joinable({ id: 'lever:acme:AB-12', url: 'https://jobs.example.com/listing/1' }, { url: 'https://go.example.com/r/1' }, ['lever:acme:ab-12'])).toBe(true);
  });
  it('lets a posting on another site join: the company moved its board', () => {
    expect(joinable(listed(us), { url: 'https://jobs.ashbyhq.com/acme/u1' }, ['ashby:acme:u1', 'ashby:?:u1'])).toBe(true);
    // An Ashby board name may hold a colon; the id is what follows the last one.
    expect(joinable({ id: 'ashby:acme: eu:u1', url: 'https://jobs.example.com/listing/1' }, { url: 'https://go.example.com/r/1' }, ['ashby:acme: eu:u2'])).toBe(false);
    expect(joinable({ id: 'ashby:acme: eu:u1', url: 'https://jobs.example.com/listing/1' }, { url: 'https://go.example.com/r/1' }, ['ashby:?:u1'])).toBe(true);
  });
  it('does not take the key of a page for a posting', () => {
    expect(joinable(listed(['url:acme.example.com/careers', 'jobright:acme|engineer']), boardRow('101'), us)).toBe(true);
    expect(joinable(listed(), { url: 'https://acme.example.com/careers/1' }, ['url:acme.example.com/careers/1'])).toBe(true);
  });
  it('says no whenever the links themselves name two postings', () => {
    expect(joinable({ id: 'x', ...boardRow('101') }, boardRow('102'), [])).toBe(false);
  });
});

describe('keys for a row saved before jobs had them', () => {
  const old = (over: Partial<Job> = {}): Job => ({
    id: 'greenhouse:acme:77',
    profileId: 'default',
    source: 'watchlist',
    ats: 'greenhouse',
    title: 'Senior Full Stack Engineer',
    company: 'Acme, Inc.',
    url: 'https://job-boards.greenhouse.io/acme/jobs/77',
    applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/77',
    discoveredAt: 1,
    status: 'applied',
    statusAt: 1,
    ...over,
  });
  const keyed = (j: Job) => keyedJob(j, scopedId, DEFAULT_PROFILE_ID);

  it('gives it its opening key and the other names of its link, never its own id', () => {
    expect(keyed(old())).toEqual({ ...old(), dupKey: 'default|acme|seniorfullstackengineer', keys: ['greenhouse:?:77'] });
    // Everything else stays: it is the record of what was applied to.
    expect(keyed(old())).toMatchObject({ status: 'applied', id: 'greenhouse:acme:77' });
  });
  it('scopes the keys to the row\'s profile', () => {
    const row = old({ id: 'p2~lever:acme:ab-12', profileId: 'p2', applyUrl: 'https://jobs.lever.co/acme/ab-12/apply', url: 'https://jobs.lever.co/acme/ab-12' });
    expect(keyed(row)).toMatchObject({ dupKey: 'p2|acme|seniorfullstackengineer', keys: ['p2~lever:?:ab-12'] });
    // A row from before profiles existed belongs to the first one.
    const { profileId: _none, ...bare } = old();
    expect(keyed(bare as Job)).toMatchObject({ dupKey: 'default|acme|seniorfullstackengineer', keys: ['greenhouse:?:77'] });
  });
  it('writes the profile of a row from before profiles, so the upgrade that runs beside it cannot lose it', () => {
    const { profileId: _none, ...bare } = old();
    expect(keyed(bare as Job)?.profileId).toBe('default');
    // Even when the row has its keys already.
    expect(keyed({ ...bare, dupKey: 'default|acme|kept', keys: [] } as unknown as Job)).toMatchObject({ profileId: 'default', dupKey: 'default|acme|kept' });
  });
  it('finds a posting saved under its old key by the new ones', () => {
    // The short Workable link was once saved with "j" as the board.
    const short = old({ id: 'workable:j:ABC123', ats: 'workable', applyUrl: 'https://apply.workable.com/j/ABC123', url: 'https://apply.workable.com/j/ABC123' });
    expect(keyed(short)?.keys).toEqual(['workable:?:ABC123']);
    // A company page with "?gh_jid=" was saved under the page's address, one key for every posting on that page. The row keeps that id,
    // gets the posting's own key, and the page's address is never one of its other names.
    const page = old({ id: 'url:acme.example.com/careers', applyUrl: 'https://acme.example.com/careers?gh_jid=77', url: 'https://acme.example.com/careers?gh_jid=77' });
    expect(keyed(page)?.keys).toEqual(['greenhouse:?:77']);
    const other = old({ id: 'url:acme.example.com/careers', applyUrl: 'https://acme.example.com/careers?gh_jid=78', url: 'https://acme.example.com/careers?gh_jid=78' });
    expect(keyed(other)?.keys).toEqual(['greenhouse:?:78']);
  });
  it('takes the keys from the apply link, and from the page only when there is no apply link', () => {
    const listed = old({ id: 'url:go.example.com/r/9f8e7d', source: 'jobright', applyUrl: 'https://go.example.com/r/9f8e7d', url: 'https://jobs.example.com/listing/1' });
    expect(keyed(listed)?.keys).toEqual([]);
    expect(keyed(old({ id: 'x', applyUrl: undefined }))?.keys).toEqual(['greenhouse:acme:77', 'greenhouse:?:77']);
  });
  it('uses the same company key as a new row, so "Bright Labs" finds "brightlabs"', () => {
    expect(keyed(old({ company: 'Bright Labs' }))?.dupKey).toBe(dupKey('default', 'brightlabs', 'Senior Full Stack Engineer'));
  });
  it('leaves a row that has both alone, and one without company or title without an opening key', () => {
    expect(keyed(old({ dupKey: 'default|acme|kept', keys: [] }))).toBeUndefined();
    expect(keyed(old({ dupKey: 'default|acme|kept', keys: ['greenhouse:?:77'] }))).toBeUndefined();
    expect(keyed(old({ dupKey: 'default|acme|kept' }))).toMatchObject({ dupKey: 'default|acme|kept', keys: ['greenhouse:?:77'] });
    const nameless = keyed(old({ company: '' }));
    expect(nameless?.dupKey).toBeUndefined();
    expect(nameless?.keys).toEqual(['greenhouse:?:77']);
    // Only the keys were missing.
    expect(keyed(old({ keys: ['greenhouse:?:77'] }))).toMatchObject({ dupKey: 'default|acme|seniorfullstackengineer', keys: ['greenhouse:?:77'] });
  });
});
