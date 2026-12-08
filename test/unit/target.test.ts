// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { fitToOptions } from '../../src/background/plan';
import { profileForJobAnswers } from '../../src/background/jobtools';
import { readMonth } from '../../src/dashboard/Inputs';
import { DECLINE, matchOption } from '../../src/shared/classify';
import { parseJobrightPage } from '../../src/shared/jobright';
import { DEFAULT_SETTINGS, EMPTY_PROFILE } from '../../src/shared/settings';
import { jobVerdict } from '../../src/shared/startup';
import { misfit, placeOf, titleFits } from '../../src/shared/target';
import type { Job } from '../../src/shared/types';

describe('target role', () => {
  it('takes the role\'s own titles and the close ones', () => {
    for (const t of ['Senior Full Stack Engineer', 'Full-Stack Developer', 'Software Engineer II', 'Senior Product Engineer', 'Founding Engineer', 'Software Engineer, Full Stack (Platform)']) expect(titleFits(t, 'fullstack'), t).toBe(true);
    for (const t of ['AI Engineer', 'Senior LLM Engineer', 'Applied AI Engineer', 'GenAI Developer', 'Machine Learning Engineer', 'Software Engineer, AI']) expect(titleFits(t, 'ai'), t).toBe(true);
    for (const t of ['Full Stack Engineer', 'Founding AI Engineer']) expect(titleFits(t, 'both') && titleFits(t, ''), t).toBe(true);
  });
  it('leaves other kinds of engineering out', () => {
    for (const t of ['Backend Engineer', 'Software Engineer, iOS', 'Data Engineer', 'DevOps Engineer', 'AI Sales Engineer', 'Engineering Manager, AI', 'Product Manager', 'Mechanical Engineer']) expect(titleFits(t, 'both'), t).toBe(false);
    expect(titleFits('AI Engineer', 'fullstack')).toBe(false);
    expect(titleFits('Full Stack Engineer', 'ai')).toBe(false);
  });
});

describe('remote only', () => {
  const at = (location: string, remote = true, description = '', country = 'United States') => placeOf({ location, remote, description }, country);
  it('keeps remote jobs open to the United States, worldwide, or with no place named', () => {
    for (const l of ['United States · Remote', 'Remote - US', 'Austin, TX', 'Remote (US or Canada)', 'Anywhere', 'Remote', '', 'Remote, Indiana', 'Santa Fe, New Mexico']) expect(at(l), l).toBe('remote');
  });
  it('drops hybrid, on-site and jobs that do not say they are remote', () => {
    expect(at('New York, NY', false)).toBe('no');
    expect(at('Hybrid - San Francisco (remote Fridays)')).toBe('no');
    expect(at('Remote', true, 'This role is hybrid, with 3 days a week in our SF office.')).toBe('no');
    expect(at('Remote', true, 'We work in the office 4 days a week.')).toBe('no');
    expect(at('Remote', true, 'This is a remote role. Join us for two offsites a year in our New York office.')).toBe('remote');
  });
  it('tells a job for another country apart', () => {
    for (const l of ['Remote, Canada', 'London, UK · Remote', 'Remote - EMEA', 'Anywhere in Europe', 'Bengaluru']) expect(at(l), l).toBe('abroad');
    expect(at('Remote', true, 'Candidates must be based in Germany or Austria.')).toBe('abroad');
    expect(at('Remote', true, 'You must be authorized to work in the United States.')).toBe('remote');
    expect(at('Berlin, Germany', true, '', 'Germany')).toBe('remote');
    expect(at('Remote, United States', true, '', 'Germany')).toBe('abroad');
  });
  const job = { source: 'jobright', title: 'Full Stack Engineer', company: 'Acme', location: 'Remote, Canada', remote: true } as Job;
  it('keeps a job in another country only when the fit is very good', () => {
    expect(misfit({ ...job, score: 84 }, DEFAULT_SETTINGS)?.tag).toBe('Other country');
    expect(misfit({ ...job, score: 85 }, DEFAULT_SETTINGS)).toBeUndefined();
  });
  it('filters new jobs out with the reason, but not one the person added by hand', () => {
    const office = { ...job, location: 'New York, NY', remote: false };
    expect(jobVerdict(office, DEFAULT_SETTINGS)).toMatchObject({ kind: 'no', tag: 'Not remote' });
    expect(jobVerdict({ ...job, title: 'Backend Engineer' }, DEFAULT_SETTINGS)).toMatchObject({ kind: 'no', tag: 'Other role' });
    expect(jobVerdict({ ...office, source: 'manual' }, DEFAULT_SETTINGS).kind).toBe('unknown');
    expect(misfit({ ...job, location: 'Remote', title: 'Backend Engineer' }, { ...DEFAULT_SETTINGS, titleInclude: 'backend' })).toBeUndefined();
    expect(misfit({ ...job, location: 'Remote', title: 'Full Stack Intern' }, DEFAULT_SETTINGS)?.why).toMatch(/"intern"/);
  });
  it('does not take a hybrid Jobright job for a remote one', () => {
    const page = (workModel: string) => parseJobrightPage(`<script id="__NEXT_DATA__">${JSON.stringify({ props: { pageProps: { dataSource: { jobResult: { jobId: 'a1', jobTitle: 'Engineer', isRemote: true, workModel }, companyResult: { companyName: 'Acme' } } } } })}</script>`);
    expect(page('Hybrid')?.remote).toBe(false);
    expect(page('Remote')?.remote).toBe(true);
    expect(page('')?.remote).toBe(true);
  });
  it('never answers "authorized to work" for a country the person did not answer it for', () => {
    const me = { ...EMPTY_PROFILE, country: 'United States', authorizedToWork: 'yes' as const, requiresSponsorship: 'no' as const, salaryFloor: '140000', salaryTarget: '170000' };
    expect(profileForJobAnswers(me, job)).toMatchObject({ authorizedToWork: '', requiresSponsorship: '' });
    expect(profileForJobAnswers(me, { ...job, location: 'Remote, US' })).toMatchObject({ authorizedToWork: 'yes', requiresSponsorship: 'no', salaryExpectation: '$170,000' });
  });
});

describe('choices on forms', () => {
  it('finds the same answer in the form\'s own words', () => {
    expect(matchOption(['Woman', 'Man', 'Non-binary'], 'Male', 'eeo:gender')).toBe('Man');
    expect(matchOption(['Female', 'Other'], 'Male', 'eeo:gender')).toBeUndefined();
    expect(matchOption(['Asian (Not Hispanic or Latino)', 'White (Not Hispanic or Latino)', 'Hispanic or Latino'], 'Hispanic or Latino', 'eeo:race')).toBe('Hispanic or Latino');
    expect(matchOption(['Asian (Not Hispanic or Latino)', 'White (Not Hispanic or Latino)', 'Hispanic or Latino'], 'White', 'eeo:race')).toBe('White (Not Hispanic or Latino)');
    const vets = ['I identify as one or more of the classifications of a protected veteran', 'I am not a protected veteran', "I don't wish to answer"];
    expect(matchOption(vets, 'I am not a protected veteran', 'eeo:veteran')).toBe(vets[1]);
    expect(matchOption(vets, 'I am a protected veteran', 'eeo:veteran')).toBe(vets[0]);
    const dis = ['Yes, I have a disability, or have had one in the past', 'No, I do not have a disability and have not had one in the past', 'I do not want to answer'];
    expect(matchOption(dis, 'No, I do not have a disability', 'eeo:disability')).toBe(dis[1]);
    expect(matchOption(dis, 'Yes, I have a disability', 'eeo:disability')).toBe(dis[0]);
    expect(matchOption(dis, DECLINE, 'eeo:disability')).toBe(dis[2]);
    expect(matchOption(['Texas', 'Tennessee'], 'TX', 'state')).toBe('Texas');
    expect(matchOption(["Bachelor's Degree", "Master's Degree"], 'B.Sc.', 'degree')).toBe("Bachelor's Degree");
    expect(matchOption(['USA', 'Canada'], 'United States', 'country')).toBe('USA');
  });
  it('writes words, never an internal code, when a text box asks what the person declines to say', () => {
    expect(fitToOptions({ kind: 'text', options: [] }, DECLINE)).toBe('Prefer not to say');
    expect(fitToOptions({ kind: 'combobox', options: [] }, DECLINE)).toBeUndefined();
  });
  it('reads months however they were typed', () => {
    expect(readMonth('March 2021')).toEqual({ m: 'Mar', y: '2021' });
    expect(readMonth('03/2021')).toEqual({ m: 'Mar', y: '2021' });
    expect(readMonth('2021')).toEqual({ m: '', y: '2021' });
    expect(readMonth('Summer 2021')).toBeUndefined();
  });
});
