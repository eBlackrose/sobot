// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { fitToOptions } from '../../src/background/plan';
import { profileForJobAnswers } from '../../src/background/jobtools';
import { readMonth } from '../../src/dashboard/Inputs';
import { DECLINE, matchOption } from '../../src/shared/classify';
import { parseJobrightPage } from '../../src/shared/jobright';
import { DEFAULT_SETTINGS, EMPTY_PROFILE } from '../../src/shared/settings';
import { jobVerdict } from '../../src/shared/startup';
import { abroadPlace, mayFit, misfit, placeOf, saysRemote, titleFits, titleMisfit } from '../../src/shared/target';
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
  it('leaves out a remote job for another country however well it fits: only US-remote jobs are kept', () => {
    for (const score of [undefined, 40, 85, 100]) expect(misfit({ ...job, score }, DEFAULT_SETTINGS), String(score)).toEqual({ tag: 'Other country', why: 'remote, but only for people in another country' });
    // The job in the screenshot of 2026-12-09.
    expect(misfit({ ...job, title: 'Product Solutions Engineer', location: 'Brazil - Remote' }, DEFAULT_SETTINGS)?.tag).toBe('Other country');
    for (const l of ['Remote - Brasil', 'São Paulo, Brazil (Remote)', 'Remote, Buenos Aires', 'Mexico City · Remote', 'Remote (Bogotá)', 'Remote - Calgary', 'Remote, Kyiv', 'Remote - Gurugram']) expect(misfit({ ...job, location: l }, DEFAULT_SETTINGS)?.tag, l).toBe('Other country');
    // Open to the United States as well, or no place named: kept.
    for (const l of ['Remote (US or Brazil)', 'Remote - Americas', 'Remote', 'Worldwide', 'Athens, GA (Remote)', 'Remote - Paris, TX']) expect(misfit({ ...job, location: l }, DEFAULT_SETTINGS), l).toBeUndefined();
  });
  it('already leaves a posting for another country out at the first look, before its text is read', () => {
    const p = { title: 'Full Stack Engineer', remote: undefined };
    expect(mayFit({ ...p, location: 'Brazil - Remote' }, DEFAULT_SETTINGS)).toBe(false);
    expect(mayFit({ ...p, location: 'Remote - US' }, DEFAULT_SETTINGS)).toBe(true);
    expect(mayFit({ ...p, location: undefined }, DEFAULT_SETTINGS)).toBe(true);
    expect(abroadPlace('London, UK')).toBe(true);
    expect(abroadPlace('London, United Kingdom', 'United Kingdom')).toBe(false);
    expect(abroadPlace(undefined)).toBe(false);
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

describe('first look at a posting from a board', () => {
  const rules = DEFAULT_SETTINGS;
  it('judges the title alone, with the reason misfit gives', () => {
    expect(titleMisfit('Senior Full Stack Engineer', rules)).toBeUndefined();
    expect(titleMisfit('Backend Engineer', rules)).toEqual({ tag: 'Other role', why: 'the title is not a Full-stack + AI one' });
    expect(titleMisfit('Full Stack Intern', rules)).toEqual({ tag: 'Other role', why: 'the title contains "intern", which you skip' });
    expect(titleMisfit('Backend Engineer', { ...rules, titleInclude: 'backend' })).toBeUndefined();
    expect(titleMisfit('AI Engineer', { ...rules, target: 'fullstack' })?.why).toBe('the title is not a Full-stack one');
  });
  it('leaves misfit as it was: the title first, then the place', () => {
    for (const title of ['Backend Engineer', 'Full Stack Intern', 'Principal AI Engineer']) {
      expect(misfit({ title, location: 'Remote - US', remote: true }, rules), title).toEqual(titleMisfit(title, rules));
      expect(misfit({ title, location: 'New York, NY', remote: false }, rules)?.tag, title).toBe('Other role');
    }
    expect(misfit({ title: 'Full Stack Engineer', location: 'New York, NY', remote: false }, rules)).toEqual({ tag: 'Not remote', why: 'the job is not fully remote, or does not say that it is' });
    expect(misfit({ title: 'Full Stack Engineer', location: 'United States' }, rules)?.tag).toBe('Not remote');
    expect(misfit({ title: 'Full Stack Engineer', location: 'Remote - US', remote: true }, rules)).toBeUndefined();
  });
  it('lets a posting through when the title fits and nothing says office', () => {
    const title = 'Full Stack Engineer';
    // A country or a city says nothing yet: the posting's text decides later.
    for (const location of ['United States', 'New York, NY', 'Remote - US', undefined]) expect(mayFit({ title, location }, rules), location).toBe(true);
    expect(mayFit({ title, location: 'Remote - US', remote: true }, rules)).toBe(true);
    expect(mayFit({ title: 'Backend Engineer', location: 'Remote - US', remote: true }, { ...rules, titleInclude: 'backend' })).toBe(true);
  });
  it('stops a posting on the title, on a site that says not remote, and on a place that says office', () => {
    const title = 'Full Stack Engineer';
    expect(mayFit({ title: 'Backend Engineer', location: 'Remote - US', remote: true }, rules)).toBe(false);
    expect(mayFit({ title: 'Full Stack Intern', location: 'Remote - US', remote: true }, rules)).toBe(false);
    expect(mayFit({ title, location: 'Remote - US', remote: false }, rules)).toBe(false);
    for (const location of ['Hybrid - New York', 'San Francisco (On-site)', 'Onsite, Denver', 'Austin, TX - In-Office', 'Remote; Hybrid (Boston)']) expect(mayFit({ title, location }, rules), location).toBe(false);
  });
});

describe('text that says the job is remote', () => {
  it('takes a plain statement', () => {
    for (const t of [
      'This is a fully remote position.',
      'Acme is 100% remote.',
      'We are a remote-first company with people in nine states.',
      'This is a remote role.',
      'This is a full-time remote position on our web team.',
      'This position is remote.',
      'You can work from anywhere.',
      'This role is remote within the United States.',
      'We hire remote across the US and Canada.',
      'Location: Remote (US)',
      'Location: Remote - United States',
      'Texas; Remote (US)',
      'This is a remote role. It is not a hybrid role.',
    ]) expect(saysRemote(t), t).toBe(true);
  });
  it('does not take a maybe', () => {
    for (const t of [
      '',
      'Acme is a remote-friendly company.',
      'This role is hybrid or remote.',
      'This role can be remote or hybrid within the United States.',
      'Location: Hybrid/Remote - US',
      'This is a fully remote or in person role.',
      'Hybrid or fully remote, depending on the team.',
      'We are hiring for a remote role.',
      'You will lead a remote team and look after remote servers.',
      'Hopefully remote some day.',
      'Perks: work from anywhere for 4 weeks a year.',
    ]) expect(saysRemote(t), t).toBe(false);
  });
  it('does not take a statement the same text takes back', () => {
    for (const t of [
      'Remote work is not possible for this role.',
      'There is no remote option for this role, although other teams are fully remote.',
      'This is not a fully remote role.',
      "This role isn't fully remote.",
      'This is a hybrid role. Some of our other teams are fully remote.',
      'We are in the office 3 days a week; the rest of the week is fully remote.',
    ]) expect(saysRemote(t), t).toBe(false);
  });
  it('does not take a statement with a "not" a few words before it', () => {
    for (const t of [
      "This isn't a fully remote role.",
      'This is not a 100% remote role.',
      'Please note this is not a completely remote position.',
      'This position cannot be fully remote.',
      'This role is not eligible to be fully remote.',
      'We do not offer fully remote arrangements.',
      'We are unable to consider fully remote applicants.',
      'This role is no longer fully remote.',
      'There is no fully remote option.',
      "Acme isn't a remote-first company.",
      "You can't work from anywhere in this role.",
      'Unlike fully remote companies, we work together in person.',
      'We offer hybrid work rather than fully remote roles.',
      'This is an office job instead of a fully remote one.',
      'This role is never fully remote.',
      'Location: Non-Remote - US',
    ]) expect(saysRemote(t), t).toBe(false);
  });
  it('reads curly apostrophes and non-breaking spaces as the plain ones', () => {
    for (const t of ['This isn\u2019t a fully remote role.', 'Acme isn&#8217;t a remote-first company.', 'You can&rsquo;t work from anywhere.']) expect(saysRemote(t), t).toBe(false);
    for (const t of ['This is a\u00a0fully\u00a0remote role.', 'We\u2019re a remote-first company.', 'Location: Remote\u00a0(US)']) expect(saysRemote(t), t).toBe(true);
  });
  it('still takes a statement when the "not" is about something else', () => {
    for (const t of [
      "We don't have an office and are fully remote.",
      "We don't have offices, so everyone is fully remote.",
      'We do not have an office because we are fully remote.',
      'This is not a hybrid role (fully remote).',
      'Not your usual job - fully remote.',
      'There is no office. Acme is 100% remote.',
      'Not only are we fully remote, we always have been.',
      'We are not just fully remote, we also work when we like.',
      "We don't commute so we are fully remote.",
      "We don't commute since we are fully remote.",
      // Too many words in between to be about the same thing.
      'We do not ask anyone to sit in an office when the whole team is fully remote.',
      "Can't relocate? No problem: we are remote-first.",
    ]) expect(saysRemote(t), t).toBe(true);
  });
  it('does not take the perk of a few weeks a year away from the office', () => {
    for (const t of [
      'We have a hybrid work environment and 4 weeks of work from anywhere per year.',
      'You get 30 days to work from anywhere each year.',
      'Four weeks a year to work from anywhere.',
      'Enjoy our work from anywhere policy.',
      'Benefits: work from anywhere (4 weeks per year).',
    ]) expect(saysRemote(t), t).toBe(false);
    for (const t of ['You can work from anywhere in the United States.', 'Work from anywhere (US only).']) expect(saysRemote(t), t).toBe(true);
  });
  it('does not take a list of ways to work', () => {
    for (const t of ['This role is remote, hybrid, or onsite.', 'The position is remote, hybrid or in-office depending on the team.', 'Fully remote, hybrid, or in-office: your choice.', 'This role is hybrid, remote, or on-site.']) expect(saysRemote(t), t).toBe(false);
    // A comma before something else is no list.
    for (const t of ['This role is remote, and we have no office.', 'No office, fully remote.', 'This role is not hybrid, it is fully remote.']) expect(saysRemote(t), t).toBe(true);
  });
  it('takes "this is a remote position" with other words after "remote"', () => {
    for (const t of ['This is a remote, full-time position.', 'This is a remote full-time role.', 'This is a remote contract position based in the US.']) expect(saysRemote(t), t).toBe(true);
    for (const t of ['This is a remote or hybrid position.', 'This is a remote-friendly, full-time position.', 'This is a remote, hybrid, or in-office role.']) expect(saysRemote(t), t).toBe(false);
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
