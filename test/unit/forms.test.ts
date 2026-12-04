// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { scanFields } from '../../src/content/autofill/fields';
import { setSelect, setValue } from '../../src/content/autofill/setters';
import { applyUrlFor, jobKey, parseAtsUrl } from '../../src/shared/ats';
import { DECLINE, matchOption, questionKey, resolveField } from '../../src/shared/classify';
import { EMPTY_PROFILE } from '../../src/shared/settings';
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
  it('declines EEO questions by default and leaves open questions to the AI', () => {
    expect(val('Gender', 'select')).toBe(DECLINE);
    expect(val('Veteran Status', 'select')).toBe(DECLINE);
    expect(val('Why do you want to work at Acme?', 'textarea')).toBe('unknown');
    expect(val('How many years of experience do you have with Rust?')).toBe('unknown');
    expect(val('Resume/CV', 'file')).toBe('resume');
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
