// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { scanFields } from '../../src/content/autofill/fields';
import { pickOption, setSelect, setValue, typeText } from '../../src/content/autofill/setters';
import { applyUrlFor, formUrl, jobKey, parseAtsUrl } from '../../src/shared/ats';
import { DECLINE, matchOption, profileHolds, questionKey, resolveField, reusableAnswer, stillUnanswered } from '../../src/shared/classify';
import { jobLine } from '../../src/shared/resume';
import { EMPTY_PROFILE, autopilotGaps } from '../../src/shared/settings';
import type { Profile } from '../../src/shared/types';

const p: Profile = { ...EMPTY_PROFILE, firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', phone: '+1 555 0100', city: 'Austin', state: 'TX', country: 'United States', linkedin: 'https://linkedin.com/in/ada', authorizedToWork: 'yes', requiresSponsorship: 'no', salaryExpectation: '$180,000' };
const val = (label: string, kind: Parameters<typeof resolveField>[1] = 'text', prof = p) => {
  const r = resolveField(label, kind, prof);
  return r.type === 'value' ? r.value : r.type;
};

describe('ats urls', () => {
  it('parses the main boards', () => {
    expect(parseAtsUrl('https://job-boards.greenhouse.io/acme/jobs/123?gh_src=x')).toMatchObject({ ats: 'greenhouse', token: 'acme', jobId: '123' });
    expect(parseAtsUrl('https://job-boards.greenhouse.io/embed/job_app?for=acme&token=123')).toMatchObject({ ats: 'greenhouse', token: 'acme', jobId: '123' });
    expect(parseAtsUrl('https://jobs.lever.co/acme/ab-12/apply')).toMatchObject({ ats: 'lever', token: 'acme', jobId: 'ab-12', isApplyPage: true });
    expect(parseAtsUrl('https://jobs.ashbyhq.com/Acme%20Inc/uuid/application')).toMatchObject({ ats: 'ashby', token: 'Acme Inc', jobId: 'uuid' });
    expect(parseAtsUrl('https://apply.workable.com/acme/j/ABC123/apply/')).toMatchObject({ ats: 'workable', token: 'acme', jobId: 'ABC123', isApplyPage: true });
    expect(parseAtsUrl('https://acme.com/careers?gh_jid=77')).toMatchObject({ ats: 'greenhouse', jobId: '77' });
    expect(parseAtsUrl('https://example.com/')).toBeUndefined();
  });
  it('gives one key to every URL of the same posting', () => {
    const k = jobKey('https://jobs.lever.co/acme/ab-12');
    expect(jobKey('https://jobs.lever.co/acme/ab-12/apply?lever-source=x')).toBe(k);
    expect(jobKey('https://boards.greenhouse.io/Acme/jobs/5')).toBe(jobKey(applyUrlFor('greenhouse', 'acme', '5')));
    expect(jobKey('https://jobs.ashbyhq.com/acme/u1')).toBe(jobKey(applyUrlFor('ashby', 'acme', 'u1')));
    expect(jobKey('https://foo.com/careers/1/apply')).toBe(jobKey('https://www.foo.com/careers/1'));
  });
});

describe('form links', () => {
  it('goes to the page that has the form, whatever link the job came with', () => {
    expect(formUrl('https://jobs.lever.co/acme/ab-12?lever-source=x')).toBe('https://jobs.lever.co/acme/ab-12/apply?lever-source=x');
    expect(formUrl('https://jobs.lever.co/acme/ab-12/apply')).toBe('https://jobs.lever.co/acme/ab-12/apply');
    expect(formUrl('https://jobs.ashbyhq.com/acme/uuid/')).toBe('https://jobs.ashbyhq.com/acme/uuid/application');
    expect(formUrl('https://apply.workable.com/acme/j/ABC123/')).toBe('https://apply.workable.com/acme/j/ABC123/apply');
    expect(formUrl('https://job-boards.greenhouse.io/acme/jobs/5')).toBe('https://job-boards.greenhouse.io/acme/jobs/5');
    expect(formUrl('https://example.com/careers/1')).toBe('https://example.com/careers/1');
  });
});

describe('field rules', () => {
  it('maps identity fields', () => {
    expect(val('First Name')).toBe('Ada');
    expect(val('Last name *')).toBe('Lovelace');
    expect(val('Full name')).toBe('Ada Lovelace');
    expect(val('Name')).toBe('Ada Lovelace');
    expect(val('Email address')).toBe('ada@example.com');
    expect(val('Phone')).toBe('+1 555 0100');
    expect(val('LinkedIn Profile')).toBe('https://linkedin.com/in/ada');
    expect(val('Current location')).toBe('Austin, TX, United States');
  });
  it('treats sponsorship and authorization as separate knockout questions', () => {
    expect(val('Will you now or in the future require sponsorship for employment visa status?', 'select')).toBe('No');
    expect(val('Do you require sponsorship to obtain work authorization?', 'radio')).toBe('No');
    expect(val('Are you legally authorized to work in the United States?', 'select')).toBe('Yes');
    expect(val('What are your salary expectations?')).toBe('$180,000');
  });
  it('blocks knockout questions the profile does not answer, never guesses', () => {
    expect(val('Do you require visa sponsorship?', 'select', EMPTY_PROFILE)).toBe('blocked');
    expect(val('Are you willing to relocate?', 'radio')).toBe('blocked');
    expect(val('Social Security Number')).toBe('blocked');
    expect(val('Date of birth')).toBe('blocked');
  });
  it('knows which questions stopped a form only because the profile is silent, so applying can wait instead of using up jobs', () => {
    const empty = { ...p, authorizedToWork: '' as const, requiresSponsorship: '' as const, salaryExpectation: '', noticePeriod: '' };
    const said = (label: string, prof: Profile) => {
      const r = resolveField(label, 'radio', prof);
      return `${label}: ${r.type === 'blocked' ? r.reason : ''}`;
    };
    const reason = [said('Are you legally authorized to work in the United States?', empty), said('Will you require sponsorship?', empty), said('Do you have an active security clearance?', empty)].join(' · ');
    expect(profileHolds(reason, empty)).toEqual(['work authorization', 'sponsorship']);
    // Once the profile has the answers nothing holds; a question the bot never answers does not hold either.
    expect(profileHolds(reason, p)).toEqual([]);
    expect(profileHolds(said('Do you have an active security clearance?', empty), empty)).toEqual([]);
    expect(profileHolds('A captcha needs you', empty)).toEqual([]);
    expect(stillUnanswered(['notice period', 'salary'], { ...empty, noticePeriod: '2 weeks' })).toEqual(['salary']);
  });
  it('reuses a remembered answer only where it cannot be wrong for the next company', () => {
    // Short facts carry over.
    expect(reusableAnswer('How many years of experience do you have with React?', '8', 'Young Co')).toBe(true);
    expect(reusableAnswer('How did you hear about this job?', 'Company website', 'Young Co')).toBe(true);
    // Written for one company: it names it, asks why here, or is a long text.
    expect(reusableAnswer('Anything else?', 'I have followed Young Co since launch.', 'Young Co')).toBe(false);
    expect(reusableAnswer('Why do you want to work here?', 'I like small teams.', 'Young Co')).toBe(false);
    expect(reusableAnswer('What interests you about this role?', 'The product.', '')).toBe(false);
    expect(reusableAnswer('Describe a project you are proud of', 'x'.repeat(200), '')).toBe(false);
    expect(reusableAnswer('Cover letter', 'Dear team', '')).toBe(false);
    // Only the profile answers these, also when a form asks them as free text.
    expect(reusableAnswer('Are you legally authorized to work in the United States?', 'Yes', '')).toBe(false);
    expect(reusableAnswer('Will you now or in the future require sponsorship for employment visa status?', 'No', '')).toBe(false);
    expect(reusableAnswer('What are your salary expectations?', '$150,000', '')).toBe(false);
  });
  it('lets autopilot start only with the answers nearly every form asks for', () => {
    const ready: Profile = { ...p, prefs: { target: 'fullstack' }, salaryFloor: '150000', work: [{ id: 'r1', company: 'Acme', title: 'Engineer', location: '', start: '', end: '', tech: '', bullets: '', extra: '' }] };
    expect(autopilotGaps(ready)).toEqual([]);
    expect(autopilotGaps({ ...ready, requiresSponsorship: '' })).toEqual(['the two work authorization answers']);
    expect(autopilotGaps({ ...ready, salaryFloor: '', salaryTarget: '' })).toEqual(['a salary floor or target']);
    expect(autopilotGaps({ ...ready, prefs: {} })).toEqual(['a target role']);
  });
  it('declines EEO questions by default and leaves open questions to the AI', () => {
    expect(val('Gender', 'select')).toBe(DECLINE);
    expect(val('Veteran Status', 'select')).toBe(DECLINE);
    expect(val('Why do you want to work at Acme?', 'textarea')).toBe('unknown');
    expect(val('How many years of experience do you have with Rust?')).toBe('unknown');
    expect(val('Resume/CV', 'file')).toBe('resume');
  });
  it('answers "most recent employer" from the work history, but not "current employer" for someone between jobs', () => {
    const between = { ...p, work: [{ id: 'r1', company: 'Acme', title: 'Engineer', location: '', start: 'Jan 2020', end: 'Sep 2026', tech: '', bullets: '', extra: '' }] };
    expect(val('Current or most recent employer', 'text', between)).toBe('Acme');
    expect(val('Most recent job title', 'text', between)).toBe('Engineer');
    expect(val('Current company', 'text', between)).toBe('unknown');
    expect(jobLine(between)).toBe('Most recent job: Engineer at Acme (ended Sep 2026)');
    expect(jobLine(p)).toBe('');
  });
  it('normalises question keys', () => {
    expect(questionKey('Why Acme?  *')).toBe(questionKey('why acme'));
  });
});

describe('matchOption', () => {
  it('matches yes/no, decline and near-exact options', () => {
    expect(matchOption(['Select...', 'Yes', 'No'], 'No')).toBe('No');
    expect(matchOption(['Yes, I am authorized', 'No, I am not'], 'Yes')).toBe('Yes, I am authorized');
    expect(matchOption(['Male', 'Female', 'Decline To Self Identify'], DECLINE)).toBe('Decline To Self Identify');
    expect(matchOption(["I don't wish to answer", 'Yes', 'No'], DECLINE)).toBe("I don't wish to answer");
    expect(matchOption(['United States', 'United Kingdom'], 'United States')).toBe('United States');
  });
  it('returns nothing when ambiguous or absent', () => {
    expect(matchOption(['Yes, with sponsorship', 'Yes, without sponsorship', 'No'], 'Yes')).toBeUndefined();
    expect(matchOption(['Red', 'Blue'], 'Green')).toBeUndefined();
    expect(matchOption(['Male', 'Female'], DECLINE)).toBeUndefined();
  });
});

describe('dom', () => {
  it('scans labels, groups and required flags', () => {
    document.body.innerHTML = `
      <form>
        <label for="fn">First Name *</label><input id="fn" required>
        <div class="field"><label>Why us?</label><textarea name="why"></textarea></div>
        <label for="c">Country</label><select id="c"><option>Select</option><option>Canada</option><option>United States</option></select>
        <fieldset><legend>Do you require sponsorship? *</legend>
          <label><input type="radio" name="s" value="1"> Yes</label>
          <label><input type="radio" name="s" value="0"> No</label>
        </fieldset>
        <label for="r">Resume/CV</label><input id="r" type="file" style="display:none">
        <input type="hidden" name="token" value="x">
      </form>`;
    // jsdom has no layout, so give visible controls a size.
    for (const el of document.querySelectorAll<HTMLElement>('input:not([type=hidden]):not([type=file]), select, textarea')) el.getBoundingClientRect = () => ({ width: 100, height: 20 }) as DOMRect;
    const f = scanFields();
    expect(f.map((x) => [x.label, x.kind, x.required])).toEqual([
      ['First Name', 'text', true],
      ['Why us?', 'textarea', false],
      ['Country', 'select', false],
      ['Do you require sponsorship?', 'radio', true],
      ['Resume/CV', 'file', false],
    ]);
    expect(f[3].options).toEqual(['Yes', 'No']);
    expect(setValue(f[0].el as HTMLInputElement, 'Ada')).toBe(true);
    expect(setSelect(f[2].el as HTMLSelectElement, 'United States')).toBe(true);
    expect(scanFields()[2].current).toBe('United States');
  });
});

describe('a search box for a place', () => {
  it('is typed into one letter at a time, and typing stops once the list shows the place', async () => {
    document.body.innerHTML = '<input id="loc">';
    const input = document.getElementById('loc') as HTMLInputElement;
    const seen: string[] = [];
    const keys: string[] = [];
    input.addEventListener('input', () => seen.push(input.value));
    input.addEventListener('keydown', (e) => keys.push(e.key));
    await typeText(input, 'Austin', () => input.value === 'Aust');
    expect(seen).toEqual(['A', 'Au', 'Aus', 'Aust']);
    expect(keys).toEqual(['A', 'u', 's', 't']);
    // What was in the box before is cleared first, and without a sign from the list the whole word is typed.
    seen.length = 0;
    await typeText(input, 'Reno');
    expect(seen).toEqual(['', 'R', 'Re', 'Ren', 'Reno']);
  });
  it('takes the option that is the place, never one that only shares a word', () => {
    const o = (...t: string[]) => t.map((textContent) => ({ textContent }));
    expect(pickOption(o('Austin, Minnesota, United States', 'Austin, Texas, United States'), 'Austin, Texas')?.textContent).toBe('Austin, Texas, United States');
    expect(pickOption(o('San Antonio, Texas, United States', 'Texas City, Texas'), 'Austin, Texas')).toBeUndefined();
    expect(pickOption(o('New York, NY', 'York, PA'), 'New York')?.textContent).toBe('New York, NY');
    expect(pickOption(o('Austin'), ' austin ')?.textContent).toBe('Austin');
    expect(pickOption([], 'Austin, Texas')).toBeUndefined();
  });
});
