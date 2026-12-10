import { describe, expect, it } from 'vitest';
import { autoSite, fillable } from '../../src/shared/ats';
import { BOARD_SITES, answersXml, boardFromUrl, boardId, detailUrl, firstPageOnly, listBody, listHasText, listUrl, pageSize as pageSizeOf, parseDetail, parseList, strip, tokenOk, withRemote } from '../../src/shared/boards';
import type { Posting } from '../../src/shared/types';

// Answers in the shape each site sends, written by hand. The companies are made up.

const ghJob = (extra: object = {}) => ({
  absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/4012345008',
  data_compliance: [{ type: 'gdpr', requires_consent: false, requires_processing_consent: false, requires_retention_consent: false, retention_period: null, demographic_data_consent_applies: false }],
  internal_job_id: 4000111008,
  location: { name: 'Remote - US' },
  metadata: null,
  id: 4012345008,
  updated_at: '2026-12-01T13:29:50-05:00',
  requisition_id: 'R-101',
  title: 'Senior Full Stack Engineer',
  company_name: 'Acme',
  first_published: '2026-11-20T09:15:00-05:00',
  language: 'en',
  pay_input_ranges: [{ min_cents: 12000000, max_cents: 15000000, currency_type: 'USD', title: 'Annual base salary', blurb: '<p>Plus equity.</p>' }],
  ...extra,
});
const ghList = (...jobs: object[]) => ({ jobs, meta: { total: jobs.length } });

const leverJob = (extra: Record<string, unknown> = {}) => ({
  additional: '<div>Acme is an equal opportunity employer.</div>',
  additionalPlain: 'Acme is an equal opportunity employer.',
  categories: { commitment: 'Full-time', department: 'Engineering', location: 'Remote - United States', team: 'Platform', allLocations: ['Remote - United States', 'Remote - Canada'] },
  createdAt: Date.UTC(2026, 11, 2, 15, 30),
  descriptionPlain: 'Acme builds tools for small shops.',
  description: '<div>Acme builds tools for small shops.</div>',
  id: '0a1b2c3d-1111-4222-8333-444455556666',
  lists: [{ text: 'What you will do', content: '<li>Ship features</li><li>Review code</li>' }],
  text: 'Full Stack Engineer',
  country: 'US',
  workplaceType: 'remote',
  opening: '',
  openingPlain: '',
  descriptionBody: '<div>Acme builds tools for small shops.</div>',
  descriptionBodyPlain: 'Acme builds tools for small shops.',
  hostedUrl: 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-444455556666',
  applyUrl: 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-444455556666/apply',
  salaryRange: { currency: 'USD', interval: 'per-year-salary', min: 140000, max: 170000 },
  ...extra,
});

const ashbyJob = (extra: Record<string, unknown> = {}) => ({
  id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  title: 'Product Engineer',
  department: 'Engineering',
  team: 'Product',
  employmentType: 'FullTime',
  location: 'North America',
  secondaryLocations: [{ location: 'Remote (US)', address: { postalAddress: { addressCountry: 'USA' } } }, { location: 'Remote (Canada)', address: { postalAddress: { addressCountry: 'Canada' } } }],
  publishedAt: '2026-12-05T17:02:11.000+00:00',
  isListed: true,
  isRemote: true,
  workplaceType: 'Remote',
  address: { postalAddress: { addressLocality: 'Austin', addressRegion: 'Texas', addressCountry: 'United States' } },
  jobUrl: 'https://jobs.ashbyhq.com/YoungCo/7c9e6679-7425-40de-944b-e07fc1f90ae7',
  applyUrl: 'https://jobs.ashbyhq.com/YoungCo/7c9e6679-7425-40de-944b-e07fc1f90ae7/application',
  descriptionHtml: '<p>Young Co is a team of nine.</p><p>You will own the web app.</p>',
  descriptionPlain: 'Young Co is a team of nine.\n\nYou will own the web app.',
  shouldDisplayCompensationOnJobPostings: true,
  compensation: {
    compensationTierSummary: '$150K – $190K • Offers Equity',
    scrapeableCompensationSalarySummary: '$150K - $190K',
    compensationTiers: [{ tierSummary: '$150K – $190K • Offers Equity', components: [{ compensationType: 'Salary', interval: '1 YEAR', currencyCode: 'USD', minValue: 150000, maxValue: 190000 }] }],
    summaryComponents: [{ compensationType: 'Salary', interval: '1 YEAR', currencyCode: 'USD', minValue: 150000, maxValue: 190000 }],
  },
  ...extra,
});
const ashbyList = (...jobs: object[]) => ({ apiVersion: '1', jobs });

const workableJob = (extra: Record<string, unknown> = {}) => ({
  title: 'Full Stack Engineer',
  shortcode: 'A1B2C3D4E5',
  code: '',
  employment_type: 'Full-time',
  telecommuting: true,
  department: 'Engineering',
  url: 'https://apply.workable.com/j/A1B2C3D4E5',
  shortlink: 'https://apply.workable.com/j/A1B2C3D4E5',
  application_url: 'https://apply.workable.com/j/A1B2C3D4E5/apply',
  published_on: '2026-12-06',
  created_at: '2026-12-01',
  country: 'United States',
  city: 'Austin',
  state: 'Texas',
  education: '',
  experience: '',
  function: 'Engineering',
  industry: 'Computer Software',
  locations: [{ country: 'United States', countryCode: 'US', city: 'Austin', region: 'Texas', hidden: false }],
  description: '<p>Acme sells bikes online.</p><ul><li>React</li><li>Node</li></ul>',
  ...extra,
});
const workableList = (...jobs: object[]) => ({ name: 'Acme Bikes', description: null, jobs });

describe('board addresses', () => {
  it('names the sites and gives every board one id, whatever the spelling', () => {
    expect(BOARD_SITES).toEqual(['greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters', 'recruitee', 'gem', 'rippling', 'teamtailor', 'personio', 'workday']);
    expect(boardId('lever', 'YoungCo')).toBe('lever:youngco');
    expect(boardId('ashby', 'Young Co')).toBe('ashby:young co');
  });
  it('asks each site for its list, Greenhouse without the descriptions', () => {
    expect(listUrl({ ats: 'greenhouse', token: 'acme' })).toBe('https://boards-api.greenhouse.io/v1/boards/acme/jobs?pay_transparency=true');
    expect(listUrl({ ats: 'lever', token: 'YoungCo' })).toBe('https://api.lever.co/v0/postings/YoungCo?mode=json');
    expect(listUrl({ ats: 'ashby', token: 'Young Co' })).toBe('https://api.ashbyhq.com/posting-api/job-board/Young%20Co?includeCompensation=true');
    expect(listUrl({ ats: 'workable', token: 'acme-bikes' })).toBe('https://apply.workable.com/api/v1/widget/accounts/acme-bikes?details=true');
  });
  it('reads an EU Lever board from the EU address', () => {
    expect(listUrl({ ats: 'lever', token: 'acme', eu: true })).toBe('https://api.eu.lever.co/v0/postings/acme?mode=json');
    // Greenhouse serves its EU boards from the one address.
    expect(listUrl({ ats: 'greenhouse', token: 'acme', eu: true })).toBe('https://boards-api.greenhouse.io/v1/boards/acme/jobs?pay_transparency=true');
  });
  it('never lets a board name change the address it is put into', () => {
    expect(listUrl({ ats: 'lever', token: 'acme/../x?y=1#z' })).toBe('https://api.lever.co/v0/postings/acme%2F..%2Fx%3Fy%3D1%23z?mode=json');
    expect(detailUrl({ ats: 'greenhouse', token: 'a b' }, '7/8')).toBe('https://boards-api.greenhouse.io/v1/boards/a%20b/jobs/7%2F8?pay_transparency=true');
  });
  it('has a single-posting address only where the list has no text', () => {
    expect(detailUrl({ ats: 'greenhouse', token: 'acme' }, '4012345008')).toBe('https://boards-api.greenhouse.io/v1/boards/acme/jobs/4012345008?pay_transparency=true');
    for (const ats of ['lever', 'ashby', 'workable'] as const) {
      expect(detailUrl({ ats, token: 'acme' }, '1'), ats).toBeUndefined();
      expect(listHasText(ats), ats).toBe(true);
    }
    expect(listHasText('greenhouse')).toBe(false);
  });
});

describe('boards named by a link', () => {
  it('finds the board in job links and board links of the four sites', () => {
    expect(boardFromUrl('https://job-boards.greenhouse.io/acme/jobs/4012345008')).toEqual({ ats: 'greenhouse', token: 'acme' });
    expect(boardFromUrl('https://boards.greenhouse.io/acme')).toEqual({ ats: 'greenhouse', token: 'acme' });
    expect(boardFromUrl('https://job-boards.greenhouse.io/embed/job_app?for=acme&token=4012345008')).toEqual({ ats: 'greenhouse', token: 'acme' });
    expect(boardFromUrl('https://jobs.lever.co/YoungCo/0a1b2c3d-1111-4222-8333-444455556666/apply')).toEqual({ ats: 'lever', token: 'YoungCo' });
    expect(boardFromUrl('https://jobs.ashbyhq.com/Young%20Co/7c9e6679-7425-40de-944b-e07fc1f90ae7')).toEqual({ ats: 'ashby', token: 'Young Co' });
    expect(boardFromUrl('https://apply.workable.com/acme-bikes/j/A1B2C3D4E5/')).toEqual({ ats: 'workable', token: 'acme-bikes' });
  });
  it('marks a Lever board on the EU site', () => {
    expect(boardFromUrl('https://jobs.eu.lever.co/acme/0a1b2c3d-1111-4222-8333-444455556666')).toEqual({ ats: 'lever', token: 'acme', eu: true });
    expect(boardFromUrl('https://jobs.eu.lever.co/acme')).toEqual({ ats: 'lever', token: 'acme', eu: true });
  });
  it('gives nothing for a link without a board name, another site, or no link at all', () => {
    // A company's own page shows the posting id but not the board.
    expect(boardFromUrl('https://acme.example.com/careers?gh_jid=4012345008')).toBeUndefined();
    // Workable's short link has the posting code where the board name would be.
    expect(boardFromUrl('https://apply.workable.com/j/A1B2C3D4E5')).toBeUndefined();
    expect(boardFromUrl('https://boards.greenhouse.io/embed/job_board?foo=1')).toBeUndefined();
    expect(boardFromUrl('https://jobs.lever.co/')).toBeUndefined();
    expect(boardFromUrl('https://acme.bamboohr.com/careers/12')).toBeUndefined();
    // A Rippling job link names the company's board; the language in front of it, or alone, does not.
    expect(boardFromUrl('https://ats.rippling.com/acme/jobs/7f3a9b1c')).toEqual({ ats: 'rippling', token: 'acme' });
    expect(boardFromUrl('https://ats.rippling.com/en-US/young-co/jobs/7f3a9b1c')).toEqual({ ats: 'rippling', token: 'young-co' });
    expect(boardFromUrl('https://ats.rippling.com/en-US')).toBeUndefined();
    expect(boardFromUrl('https://ats.rippling.com/go-to')).toEqual({ ats: 'rippling', token: 'go-to' });
    expect(boardFromUrl('https://ats.rippling.com/')).toBeUndefined();
    expect(boardFromUrl('https://acme.example.com/jobs/1')).toBeUndefined();
    expect(boardFromUrl('greenhouse')).toBeUndefined();
  });
  it('never takes a doubtful name for a board, because asking for a board that does not exist gets Sobot throttled', () => {
    // Links to the sites' own API: the first path part is not the board.
    expect(boardFromUrl('https://boards-api.greenhouse.io/v1/boards/acme/jobs')).toBeUndefined();
    expect(boardFromUrl('https://apply.workable.com/api/v1/widget/accounts/acme-bikes')).toBeUndefined();
    expect(boardFromUrl('https://job-boards.greenhouse.io/embed/job_app?for=acme/../x&token=1')).toBeUndefined();
    expect(boardFromUrl('https://jobs.ashbyhq.com/a%2Fb/7c9e6679-7425-40de-944b-e07fc1f90ae7')).toBeUndefined();
    expect(boardFromUrl(`https://jobs.lever.co/${'a'.repeat(101)}`)).toBeUndefined();
    expect(boardFromUrl(`https://jobs.lever.co/${'a'.repeat(100)}`)?.token).toHaveLength(100);
  });
  it('takes only a name of the shape the site gives its boards', () => {
    // An escape left in the name would be escaped once more in the list address, which then names no board.
    expect(boardFromUrl('https://apply.workable.com/acme%2Dbikes/j/A1B2C3D4E5')).toBeUndefined();
    expect(boardFromUrl('https://jobs.lever.co/Young%20Co/0a1b2c3d-1111-4222-8333-444455556666')).toBeUndefined();
    expect(boardFromUrl('https://jobs.ashbyhq.com/acme%ZZ/7c9e6679-7425-40de-944b-e07fc1f90ae7')).toBeUndefined();
    // ".." would change the address it is put into: /v1/boards/../jobs is read as /v1/jobs.
    expect(boardFromUrl('https://boards.greenhouse.io/embed/job_board?for=..')).toBeUndefined();
    expect(boardFromUrl('https://boards.greenhouse.io/embed/job_board?for=.')).toBeUndefined();
    // A link glued to what came after it.
    expect(boardFromUrl('https://jobs.lever.co/acme&utm_source=example')).toBeUndefined();
    expect(boardFromUrl('https://apply.workable.com/acme-bikes;x=1/j/A1B2C3D4E5')).toBeUndefined();
    expect(boardFromUrl('https://job-boards.greenhouse.io/embed/job_app?for=acme%20inc&token=1')).toBeUndefined();
    // A line break in an Ashby name.
    expect(boardFromUrl('https://jobs.ashbyhq.com/acme%0d%0aevil/7c9e6679-7425-40de-944b-e07fc1f90ae7')).toBeUndefined();
    // Real names: dots, dashes and underscores everywhere, and on Ashby whatever the company typed.
    expect(boardFromUrl('https://jobs.lever.co/acme-2.example_co')).toEqual({ ats: 'lever', token: 'acme-2.example_co' });
    expect(boardFromUrl('https://apply.workable.com/1acme/')).toEqual({ ats: 'workable', token: '1acme' });
    expect(boardFromUrl('https://jobs.ashbyhq.com/Young%20%26%20Co.%20(EU)')).toEqual({ ats: 'ashby', token: 'Young & Co. (EU)' });
  });
  it('holds a name in a link to the same rule as a name in a public list', () => {
    // One rule, kept in one place: a board the list may name can be followed by its link, and a name the list must drop is no board in a link either.
    // A Workday board is named by three parts of its address, not by one word: it has its own test.
    const link = (ats: Exclude<(typeof BOARD_SITES)[number], 'workday'>, name: string) =>
      // On these three the board's name is the start of the host.
      ats === 'recruitee' || ats === 'teamtailor' || ats === 'personio'
        ? `https://${name}.${{ recruitee: 'recruitee.com', teamtailor: 'teamtailor.com', personio: 'jobs.personio.com' }[ats]}/`
        : { greenhouse: 'https://boards.greenhouse.io/', lever: 'https://jobs.lever.co/', ashby: 'https://jobs.ashbyhq.com/', workable: 'https://apply.workable.com/', smartrecruiters: 'https://careers.smartrecruiters.com/', gem: 'https://jobs.gem.com/', rippling: 'https://ats.rippling.com/' }[ats] + encodeURIComponent(name).replace(/%26/g, '&');
    for (const ats of BOARD_SITES) {
      if (ats === 'workday') continue;
      for (const name of ['acme', 'Acme-2', 'acme_co', 'acme.example', 'ada&grace', '1acme', 'a'.repeat(100), 'a'.repeat(101), '-acme', '.acme', '&acme', 'acme+co', 'acme=co', 'Young Co', 'Young Co (EU)']) {
        expect(!!boardFromUrl(link(ats, name)), `${ats} ${name}`).toBe(tokenOk(ats, name));
      }
    }
    expect(tokenOk('lever', 'ada&grace')).toBe(true);
    expect(boardFromUrl('https://jobs.lever.co/ada&grace/0a1b2c3d-1111-4222-8333-444455556666')).toEqual({ ats: 'lever', token: 'ada&grace' });
    expect(tokenOk('ashby', 'Young Co')).toBe(true);
    expect(tokenOk('lever', 'Young Co')).toBe(false);
  });
});

describe('greenhouse', () => {
  it('reads every field of a list row, with the pay and the company name', () => {
    const { name, postings } = parseList('greenhouse', ghList(ghJob()), 'acme');
    expect(name).toBe('Acme');
    expect(postings).toEqual([
      {
        id: '4012345008',
        title: 'Senior Full Stack Engineer',
        url: 'https://job-boards.greenhouse.io/acme/jobs/4012345008',
        applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/4012345008',
        location: 'Remote - US',
        remote: true,
        postedAt: Date.parse('2026-11-20T09:15:00-05:00'),
        postedKind: 'first',
        salary: '$120,000 - $150,000 USD',
      },
    ]);
  });
  it('applies on the company\'s own site when the posting lives there, where Sobot has no form filler', () => {
    // The hosted form of such a board only forwards to the company's site, so it is not what a person or autopilot should open.
    const own = 'https://acme.example.com/careers?gh_jid=4012345008';
    const [p] = parseList('greenhouse', ghList(ghJob({ absolute_url: own })), 'acme').postings;
    expect(p).toMatchObject({ id: '4012345008', url: own, applyUrl: own });
    expect(fillable(p.applyUrl)).toBe(false);
    expect(parseDetail('greenhouse', ghJob({ absolute_url: own, content: '<p>Build things.</p>' }), 'acme')).toMatchObject({ url: own, applyUrl: own, description: 'Build things.' });
    // A name that only looks like Greenhouse is the company's site too.
    expect(parseList('greenhouse', ghList(ghJob({ absolute_url: 'https://greenhouse.io.example.com/jobs/4012345008' })), 'acme').postings[0].applyUrl).toBe('https://greenhouse.io.example.com/jobs/4012345008');
  });
  it('applies on the hosted form when the posting lives on Greenhouse', () => {
    const hosted = 'https://job-boards.greenhouse.io/acme/jobs/4012345008';
    for (const at of [hosted, 'https://boards.greenhouse.io/acme/jobs/4012345008', 'https://job-boards.eu.greenhouse.io/acme/jobs/4012345008?gh_src=abc']) {
      const [p] = parseList('greenhouse', ghList(ghJob({ absolute_url: at })), 'acme').postings;
      expect(p, at).toMatchObject({ url: at, applyUrl: hosted });
      expect(fillable(p.applyUrl), at).toBe(true);
    }
    // No address at all, or one that is not a web address: the hosted form is both the page and the form.
    for (const bad of [undefined, 'javascript:alert(1)', 42]) {
      expect(parseList('greenhouse', ghList(ghJob({ absolute_url: bad })), 'acme').postings[0]).toMatchObject({ url: hosted, applyUrl: hosted });
    }
  });
  it('does not decide about remote when the place only names a country', () => {
    const [us, office, anywhere] = parseList('greenhouse', ghList(ghJob({ location: { name: 'United States' } }), ghJob({ id: 2, location: { name: 'New York, NY' } }), ghJob({ id: 3, location: { name: 'Remote in the US' } })), 'acme').postings;
    expect(us.remote).toBeUndefined();
    expect(us.location).toBe('United States');
    expect(office.remote).toBeUndefined();
    expect(anywhere.remote).toBe(true);
  });
  it('takes only the first-published date, never the date of the last edit', () => {
    const [p] = parseList('greenhouse', ghList(ghJob({ first_published: null })), 'acme').postings;
    expect(p.postedAt).toBeUndefined();
    expect(p.postedKind).toBeUndefined();
  });
  it('leaves the pay out when the row has none, and reads other currencies', () => {
    const [none, empty, eur, flat] = parseList(
      'greenhouse',
      ghList(ghJob({ pay_input_ranges: undefined }), ghJob({ id: 2, pay_input_ranges: [] }), ghJob({ id: 3, pay_input_ranges: [{ min_cents: null, max_cents: null, currency_type: 'USD' }, { min_cents: 7000000, max_cents: 9000000, currency_type: 'EUR' }] }), ghJob({ id: 4, pay_input_ranges: [{ min_cents: 13000000, max_cents: 13000000, currency_type: 'USD' }] })),
      'acme',
    ).postings;
    expect(none.salary).toBeUndefined();
    expect(empty.salary).toBeUndefined();
    expect(eur.salary).toBe('70,000 - 90,000 EUR');
    expect(flat.salary).toBe('$130,000 USD');
  });
  it('reads one posting with its text and department', () => {
    const body = {
      ...ghJob({ location: { name: 'United States' } }),
      content: '&lt;p&gt;Acme is a fully remote team.&lt;/p&gt;\n&lt;ul&gt;&lt;li&gt;Build the shop&lt;/li&gt;&lt;li&gt;Fix what breaks&lt;/li&gt;&lt;/ul&gt;',
      departments: [{ id: 501, name: 'Engineering', child_ids: [], parent_id: null }, { id: 502, name: 'Product', child_ids: [], parent_id: null }],
      offices: [{ id: 601, name: 'US', location: 'United States', child_ids: [], parent_id: null }],
    };
    expect(parseDetail('greenhouse', body, 'acme')).toEqual({
      id: '4012345008',
      title: 'Senior Full Stack Engineer',
      url: 'https://job-boards.greenhouse.io/acme/jobs/4012345008',
      applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/4012345008',
      location: 'United States',
      remote: undefined,
      postedAt: Date.parse('2026-11-20T09:15:00-05:00'),
      postedKind: 'first',
      salary: '$120,000 - $150,000 USD',
      description: 'Acme is a fully remote team.\n\nBuild the shop\nFix what breaks',
      department: 'Engineering',
    });
  });
  it('reads a board without jobs as empty, and refuses an answer of another shape', () => {
    expect(parseList('greenhouse', ghList(), 'acme')).toEqual({ name: undefined, postings: [] });
    for (const bad of [{ status: 404, error: 'Job not found' }, { jobs: 'none' }, [], null, '<html></html>']) expect(() => parseList('greenhouse', bad, 'acme'), JSON.stringify(bad)).toThrow('unexpected answer');
    // Rows are there but none has an id and a title: the format changed.
    expect(() => parseList('greenhouse', { jobs: [{ job_id: 1, name: 'Engineer' }, { job_id: 2, name: 'Designer' }] }, 'acme')).toThrow('unexpected answer');
    expect(() => parseDetail('greenhouse', { status: 404, error: 'Job not found' }, 'acme')).toThrow('unexpected answer');
    expect(() => parseDetail('greenhouse', null, 'acme')).toThrow('unexpected answer');
  });
  it('drops a single row without a title instead of failing the whole board', () => {
    expect(parseList('greenhouse', ghList(ghJob(), ghJob({ id: 9, title: null })), 'acme').postings.map((p) => p.id)).toEqual(['4012345008']);
  });
  it('lists a posting once when the site sends its id twice', () => {
    // The same id as a number and as text is one posting; the first row is kept.
    const { postings } = parseList('greenhouse', ghList(ghJob(), ghJob({ title: 'Senior Full Stack Engineer (copy)' }), ghJob({ id: '4012345008' }), ghJob({ id: 2 })), 'acme');
    expect(postings.map((p) => [p.id, p.title])).toEqual([['4012345008', 'Senior Full Stack Engineer'], ['2', 'Senior Full Stack Engineer']]);
    expect(parseList('lever', [leverJob(), leverJob({ text: 'Full Stack Engineer II' })], 'acme').postings.map((p) => p.title)).toEqual(['Full Stack Engineer']);
    expect(parseList('ashby', ashbyList(ashbyJob(), ashbyJob()), 'youngco').postings).toHaveLength(1);
    expect(parseList('workable', workableList(workableJob(), workableJob({ city: 'Denver', state: 'Colorado' })), 'acme-bikes').postings.map((p) => p.location)).toEqual(['Austin, Texas, United States']);
  });
  it('reads a description that is not text as no description, without failing the board', () => {
    expect(parseDetail('greenhouse', { ...ghJob(), content: { html: '<p>Acme</p>' } }, 'acme').description).toBeUndefined();
    expect(parseList('lever', [leverJob({ lists: [{ text: 'What you will do', content: 5 }] })], 'acme').postings[0].description).toBe('Acme builds tools for small shops.\n\nWhat you will do\n\nAcme is an equal opportunity employer.');
    expect(parseList('ashby', ashbyList(ashbyJob({ descriptionPlain: null, descriptionHtml: ['<p>Young Co</p>'] })), 'youngco').postings[0].description).toBeUndefined();
    expect(parseList('workable', workableList(workableJob({ description: 5 }), workableJob({ shortcode: 'B2' })), 'acme-bikes').postings.map((p) => p.description)).toEqual([undefined, 'Acme sells bikes online.\nReact\nNode']);
  });
});

describe('lever', () => {
  it('reads every field of a posting', () => {
    expect(parseList('lever', [leverJob()], 'acme')).toEqual({
      postings: [
        {
          id: '0a1b2c3d-1111-4222-8333-444455556666',
          title: 'Full Stack Engineer',
          url: 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-444455556666',
          applyUrl: 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-444455556666/apply',
          location: 'Remote - United States; Remote - Canada',
          remote: true,
          description: 'Acme builds tools for small shops.\n\nWhat you will do\nShip features\nReview code\n\nAcme is an equal opportunity employer.',
          postedAt: Date.UTC(2026, 11, 2, 15, 30),
          postedKind: 'created',
          salary: '$140,000 - $170,000 USD per year',
          department: 'Platform',
        },
      ],
    });
  });
  it('takes hybrid and on-site for not remote, whatever the place says', () => {
    const [hybrid, onsite] = parseList('lever', [leverJob({ workplaceType: 'hybrid', categories: { location: 'Remote - United States' } }), leverJob({ id: 'b', workplaceType: 'onsite', categories: { location: 'Austin, TX' } })], 'acme').postings;
    expect(hybrid.remote).toBe(false);
    expect(onsite.remote).toBe(false);
  });
  it('lets the place decide when Lever does not say, and decides nothing when the place does not say either', () => {
    const [named, silent, missing] = parseList(
      'lever',
      [leverJob({ workplaceType: 'unspecified' }), leverJob({ id: 'b', workplaceType: 'unspecified', categories: { location: 'Austin, TX', allLocations: ['Austin, TX'] } }), leverJob({ id: 'c', workplaceType: undefined, categories: { location: 'United States' } })],
      'acme',
    ).postings;
    expect(named.remote).toBe(true);
    expect(silent.remote).toBeUndefined();
    expect(silent.location).toBe('Austin, TX');
    expect(missing.remote).toBeUndefined();
  });
  it('builds the form address itself when Lever gives none Sobot can fill, on the EU site for an EU board', () => {
    const id = '0a1b2c3d-1111-4222-8333-444455556666';
    const eu = leverJob({ hostedUrl: `https://jobs.eu.lever.co/acme/${id}`, applyUrl: `https://jobs.eu.lever.co/acme/${id}/apply` });
    expect(parseList('lever', [eu], 'acme', true).postings[0]).toMatchObject({ url: `https://jobs.eu.lever.co/acme/${id}`, applyUrl: `https://jobs.eu.lever.co/acme/${id}/apply` });
    expect(parseList('lever', [leverJob({ applyUrl: undefined })], 'acme', true).postings[0].applyUrl).toBe(`https://jobs.eu.lever.co/acme/${id}/apply`);
    expect(parseList('lever', [leverJob({ applyUrl: 'https://acme.example.com/apply' })], 'acme').postings[0].applyUrl).toBe(`https://jobs.lever.co/acme/${id}/apply`);
    expect(parseList('lever', [leverJob({ applyUrl: 'javascript:alert(1)', hostedUrl: 'javascript:alert(1)' })], 'acme').postings[0]).toMatchObject({ url: `https://jobs.lever.co/acme/${id}/apply`, applyUrl: `https://jobs.lever.co/acme/${id}/apply` });
  });
  it('words the pay with its period, and leaves it out without a figure', () => {
    const pay = (salaryRange: unknown) => parseList('lever', [leverJob({ salaryRange })], 'acme').postings[0].salary;
    expect(pay({ currency: 'USD', interval: 'per-hour-wage', min: 60, max: 85 })).toBe('$60 - $85 USD per hour');
    expect(pay({ currency: 'GBP', interval: 'per-year-salary', min: 80000, max: 95000 })).toBe('80,000 - 95,000 GBP per year');
    expect(pay({ currency: 'USD', interval: 'per-year-salary', min: null, max: null })).toBeUndefined();
    expect(pay(undefined)).toBeUndefined();
  });
  it('lives without the optional parts', () => {
    const [p] = parseList('lever', [{ id: 'x1', text: 'Engineer', hostedUrl: 'https://jobs.lever.co/acme/x1', categories: {}, createdAt: 0 }], 'acme').postings;
    expect(p).toEqual({ id: 'x1', title: 'Engineer', url: 'https://jobs.lever.co/acme/x1', applyUrl: 'https://jobs.lever.co/acme/x1/apply', location: undefined, remote: undefined, description: undefined, postedAt: undefined, postedKind: undefined, salary: undefined, department: undefined });
  });
  it('reads a board without jobs as empty, and refuses an answer of another shape', () => {
    expect(parseList('lever', [], 'acme')).toEqual({ postings: [] });
    for (const bad of [{ ok: false, error: 'Document not found' }, { jobs: [] }, null, 'Not Found']) expect(() => parseList('lever', bad, 'acme'), JSON.stringify(bad)).toThrow('unexpected answer');
    expect(() => parseList('lever', [{ title: 'Engineer', uuid: 'x1' }], 'acme')).toThrow('unexpected answer');
  });
});

describe('ashby', () => {
  it('reads every field of a job', () => {
    expect(parseList('ashby', ashbyList(ashbyJob()), 'youngco')).toEqual({
      postings: [
        {
          id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
          title: 'Product Engineer',
          url: 'https://jobs.ashbyhq.com/YoungCo/7c9e6679-7425-40de-944b-e07fc1f90ae7',
          // The site's own address, with its spelling of the board name.
          applyUrl: 'https://jobs.ashbyhq.com/YoungCo/7c9e6679-7425-40de-944b-e07fc1f90ae7/application',
          location: 'North America; Remote (US); Remote (Canada)',
          remote: true,
          description: 'Young Co is a team of nine.\n\nYou will own the web app.',
          postedAt: Date.parse('2026-12-05T17:02:11.000+00:00'),
          postedKind: 'last',
          salary: '$150K – $190K • Offers Equity',
          department: 'Engineering',
        },
      ],
    });
  });
  it('does not take a hybrid job for remote because isRemote is set', () => {
    const [hybrid, office] = parseList('ashby', ashbyList(ashbyJob({ workplaceType: 'Hybrid', isRemote: true, location: 'San Francisco', secondaryLocations: [] }), ashbyJob({ id: 'b', workplaceType: 'OnSite', isRemote: false, location: 'Austin' })), 'youngco').postings;
    expect(hybrid.remote).toBe(false);
    expect(office.remote).toBe(false);
  });
  it('lets the place decide when the workplace type is empty', () => {
    const [named, second, silent] = parseList(
      'ashby',
      ashbyList(
        ashbyJob({ workplaceType: null, isRemote: null, location: 'Remote, Global', secondaryLocations: [] }),
        ashbyJob({ id: 'b', workplaceType: null, isRemote: null }),
        // isRemote alone is no reason: it is set for hybrid jobs too.
        ashbyJob({ id: 'c', workplaceType: null, isRemote: true, location: 'Austin', secondaryLocations: [] }),
      ),
      'youngco',
    ).postings;
    expect(named.remote).toBe(true);
    expect(second.remote).toBe(true);
    expect(silent.remote).toBeUndefined();
  });
  it('leaves out jobs the company does not list', () => {
    const { postings } = parseList('ashby', ashbyList(ashbyJob({ isListed: false }), ashbyJob({ id: 'b' }), ashbyJob({ id: 'c', isListed: undefined })), 'youngco');
    expect(postings.map((p) => p.id)).toEqual(['b', 'c']);
    expect(parseList('ashby', ashbyList(ashbyJob({ isListed: false })), 'youngco').postings).toEqual([]);
  });
  it('falls back to the page text, the built form address and no pay', () => {
    const [p] = parseList('ashby', ashbyList(ashbyJob({ descriptionPlain: undefined, applyUrl: undefined, compensation: undefined, publishedAt: undefined, secondaryLocations: undefined })), 'Young Co').postings;
    expect(p).toMatchObject({ description: 'Young Co is a team of nine.\nYou will own the web app.', applyUrl: 'https://jobs.ashbyhq.com/Young%20Co/7c9e6679-7425-40de-944b-e07fc1f90ae7/application', location: 'North America' });
    expect(p.salary).toBeUndefined();
    expect(p.postedAt).toBeUndefined();
    expect(p.postedKind).toBeUndefined();
  });
  it('reads a board without jobs as empty, and refuses an answer of another shape', () => {
    expect(parseList('ashby', ashbyList(), 'youngco')).toEqual({ postings: [] });
    for (const bad of [{ apiVersion: '1' }, { jobs: null }, [], null, 'Not Found']) expect(() => parseList('ashby', bad, 'youngco'), JSON.stringify(bad)).toThrow('unexpected answer');
    expect(() => parseList('ashby', { jobs: [{ jobId: 'a', name: 'Engineer' }] }, 'youngco')).toThrow('unexpected answer');
  });
});

describe('workable', () => {
  it('reads every field of a job, and the company name', () => {
    expect(parseList('workable', workableList(workableJob()), 'acme-bikes')).toEqual({
      name: 'Acme Bikes',
      postings: [
        {
          id: 'A1B2C3D4E5',
          title: 'Full Stack Engineer',
          url: 'https://apply.workable.com/j/A1B2C3D4E5',
          applyUrl: 'https://apply.workable.com/acme-bikes/j/A1B2C3D4E5/apply/',
          location: 'Austin, Texas, United States',
          remote: true,
          description: 'Acme sells bikes online.\nReact\nNode',
          postedAt: Date.parse('2026-12-06'),
          postedKind: 'day',
          department: 'Engineering',
        },
      ],
    });
  });
  it('takes a job for not remote unless Workable says it is', () => {
    const [no, blank] = parseList('workable', workableList(workableJob({ telecommuting: false }), workableJob({ shortcode: 'B2', telecommuting: undefined, city: '', state: '', country: 'Canada' })), 'acme-bikes').postings;
    expect(no.remote).toBe(false);
    expect(blank.remote).toBe(false);
    expect(blank.location).toBe('Canada');
  });
  it('reads a board without jobs as empty, and refuses an answer of another shape', () => {
    expect(parseList('workable', workableList(), 'acme-bikes')).toEqual({ name: 'Acme Bikes', postings: [] });
    for (const bad of [{ name: 'Acme Bikes' }, { error: 'Not found' }, [], null, 'Too many requests']) expect(() => parseList('workable', bad, 'acme-bikes'), JSON.stringify(bad)).toThrow('unexpected answer');
    expect(() => parseList('workable', { name: 'Acme Bikes', jobs: [{ id: 1, title: 'Engineer' }] }, 'acme-bikes')).toThrow('unexpected answer');
  });
});

describe('page text', () => {
  it('turns a description into plain lines, as before', () => {
    expect(strip('<h2>About</h2><p>We build &amp; ship.</p><ul><li>One</li><li>Two</li></ul>')).toBe('About\nWe build & ship.\nOne\nTwo');
    expect(strip('&lt;p&gt;Pay: &quot;good&quot;&lt;/p&gt;&lt;br&gt;&lt;br&gt;&lt;br&gt;&lt;br&gt;&lt;p&gt;It&#39;s&nbsp;remote&lt;/p&gt;')).toBe('Pay: "good"\n\nIt\'s remote');
    expect(strip(undefined)).toBe('');
    expect(strip('')).toBe('');
  });
  it('gives no text for what is not text', () => {
    for (const odd of [5, null, {}, ['<p>x</p>'], true]) expect(strip(odd as unknown as string), JSON.stringify(odd)).toBe('');
  });
});

describe('remote read from the text', () => {
  const p = (extra: Partial<Posting>): Posting => ({ id: '1', title: 'Full Stack Engineer', url: 'https://job-boards.greenhouse.io/acme/jobs/1', location: 'United States', ...extra });
  it('fills in what the site did not say', () => {
    expect(withRemote(p({ description: 'Acme is a fully remote company.' })).remote).toBe(true);
    expect(withRemote(p({ description: 'Join our team in the Austin office.' })).remote).toBe(false);
    // The place is read too.
    expect(withRemote(p({ description: 'Join our team.', location: 'Texas; Remote (US)' })).remote).toBe(true);
  });
  it('never overrules the site, and waits for the text', () => {
    expect(withRemote(p({ remote: false, description: 'Acme is a fully remote company.' })).remote).toBe(false);
    expect(withRemote(p({ remote: true, description: 'Join our team in the Austin office.' })).remote).toBe(true);
    expect(withRemote(p({})).remote).toBeUndefined();
    expect(withRemote(p({ description: '' })).remote).toBeUndefined();
  });
  it('looks only at the start of a long text', () => {
    const filler = 'We care about our customers. '.repeat(120);
    expect(filler.length).toBeGreaterThan(3000);
    expect(withRemote(p({ description: `${filler}Our sister company is fully remote.` })).remote).toBe(false);
    expect(withRemote(p({ description: `This is a fully remote role. ${filler}` })).remote).toBe(true);
  });
  it('reads exactly the first 3,000 characters', () => {
    const pad = (n: number) => `${'x'.repeat(n - 1)} `;
    // The statement ends on character 3,000.
    expect(withRemote(p({ description: `${pad(2988)}fully remote` })).remote).toBe(true);
    // One character later it is cut to "fully remot".
    expect(withRemote(p({ description: `${pad(2989)}fully remote` })).remote).toBe(false);
  });
  it('does not make a job remote whose text says it is not', () => {
    const row = ghJob({ location: { name: 'United States' } });
    for (const said of ['This is not a 100% remote role.', 'This position cannot be fully remote.', 'Acme isn&#39;t a remote-first company.', 'We offer 4 weeks of work from anywhere per year.']) {
      expect(withRemote(parseDetail('greenhouse', { ...row, content: `&lt;p&gt;${said}&lt;/p&gt;` }, 'acme')).remote, said).toBe(false);
    }
  });
  it('makes a Greenhouse job located "United States" remote once its text says so', () => {
    const row = ghJob({ location: { name: 'United States' } });
    const [listed] = parseList('greenhouse', ghList(row), 'acme').postings;
    expect(withRemote(listed).remote).toBeUndefined();
    const full = parseDetail('greenhouse', { ...row, content: '&lt;p&gt;This is a remote position, open to people anywhere in the US.&lt;/p&gt;' }, 'acme');
    expect(withRemote(full).remote).toBe(true);
  });
});

describe('smartrecruiters', () => {
  // The shape of the real answers, with made-up content.
  const srRow = (over: object = {}) => ({
    id: '744000000000001',
    name: ' Senior Full Stack Engineer ',
    uuid: '0a1b2c3d-1111-4222-8333-444455556666',
    refNumber: 'REF1Z',
    company: { identifier: 'AcmeBikes', name: 'Acme Bikes' },
    releasedDate: '2026-12-08T18:53:52.969Z',
    location: { city: 'Austin', region: 'TX', country: 'us', remote: true, hybrid: false, fullLocation: 'Austin, TX, United States' },
    department: { id: '1', label: 'Engineering' },
    typeOfEmployment: { id: 'permanent', label: 'Full-time' },
    ref: 'https://api.smartrecruiters.com/v1/companies/AcmeBikes/postings/744000000000001',
    ...over,
  });
  const srList = (rows: object[], totalFound = rows.length) => ({ offset: 0, limit: 100, totalFound, content: rows });

  it('asks for a hundred postings at a time, and for one posting by its number', () => {
    expect(listUrl({ ats: 'smartrecruiters', token: 'AcmeBikes' })).toBe('https://api.smartrecruiters.com/v1/companies/AcmeBikes/postings?limit=100&offset=0');
    expect(listUrl({ ats: 'smartrecruiters', token: 'AcmeBikes' }, 200)).toBe('https://api.smartrecruiters.com/v1/companies/AcmeBikes/postings?limit=100&offset=200');
    expect(detailUrl({ ats: 'smartrecruiters', token: 'AcmeBikes' }, '744000000000001')).toBe('https://api.smartrecruiters.com/v1/companies/AcmeBikes/postings/744000000000001');
    expect(listHasText('smartrecruiters')).toBe(false);
  });

  it('reads every field of a list row, the company name and how many postings there are in all', () => {
    const got = parseList('smartrecruiters', srList([srRow(), srRow({ id: '744000000000002', name: 'Designer' })], 244), 'AcmeBikes');
    expect(got.name).toBe('Acme Bikes');
    expect(got.total).toBe(244);
    expect(got.postings).toHaveLength(2);
    expect(got.postings[0]).toEqual({
      id: '744000000000001',
      title: 'Senior Full Stack Engineer',
      url: 'https://jobs.smartrecruiters.com/AcmeBikes/744000000000001',
      applyUrl: 'https://jobs.smartrecruiters.com/AcmeBikes/744000000000001',
      location: 'Austin, TX, United States',
      remote: true,
      postedAt: Date.parse('2026-12-08T18:53:52.969Z'),
      postedKind: 'released',
      department: 'Engineering',
    });
  });

  it('gives a posting the key its page link has, so a job found on a job site and on the board is one row', () => {
    const p = parseList('smartrecruiters', srList([srRow()]), 'AcmeBikes').postings[0];
    expect(boardFromUrl(p.url)).toEqual({ ats: 'smartrecruiters', token: 'AcmeBikes' });
    expect(boardFromUrl('https://jobs.smartrecruiters.com/AcmeBikes/744000000000001-senior-full-stack-engineer?oga=true')).toEqual({ ats: 'smartrecruiters', token: 'AcmeBikes' });
    expect(boardFromUrl('https://careers.smartrecruiters.com/AcmeBikes')).toEqual({ ats: 'smartrecruiters', token: 'AcmeBikes' });
  });

  it('takes no board from the pages of the site that name no company', () => {
    for (const link of ['https://www.smartrecruiters.com/blog/hiring', 'https://api.smartrecruiters.com/v1/companies/AcmeBikes/postings', 'https://jobs.smartrecruiters.com/external-referrals/company/AcmeBikes/publication/1', 'https://jobs.smartrecruiters.com/oneclick-ui/company/AcmeBikes/publication/1']) {
      expect(boardFromUrl(link), link).toBeUndefined();
    }
  });

  it('takes a mix of office and home for not remote, and lets the place decide when the site says nothing', () => {
    const remote = (location: object) => parseList('smartrecruiters', srList([srRow({ location })]), 'AcmeBikes').postings[0].remote;
    expect(remote({ city: 'Montreal', remote: false, hybrid: true, fullLocation: 'Montreal, QC, Canada' })).toBe(false);
    expect(remote({ city: 'Montreal', remote: false, fullLocation: 'Montreal, QC, Canada' })).toBe(false);
    expect(remote({ fullLocation: 'Remote, United States' })).toBe(true);
    expect(remote({ fullLocation: 'United States' })).toBeUndefined();
  });

  it('builds the place from its parts when the site gives no full one, and lives without a place or a date', () => {
    const one = (over: object) => parseList('smartrecruiters', srList([srRow(over)]), 'AcmeBikes').postings[0];
    expect(one({ location: { city: 'Austin', region: 'TX', country: 'us' } }).location).toBe('Austin, TX, US');
    const bare = one({ location: undefined, releasedDate: undefined, department: undefined });
    expect(bare).toEqual({ id: '744000000000001', title: 'Senior Full Stack Engineer', url: 'https://jobs.smartrecruiters.com/AcmeBikes/744000000000001', applyUrl: 'https://jobs.smartrecruiters.com/AcmeBikes/744000000000001', location: undefined, remote: undefined, postedAt: undefined, postedKind: undefined, department: undefined });
  });

  it('reads one posting with its text, the job before the company, and signs written as numbers', () => {
    const body = {
      ...srRow(),
      postingUrl: 'https://jobs.smartrecruiters.com/AcmeBikes/744000000000001-senior-full-stack-engineer',
      applyUrl: 'https://jobs.smartrecruiters.com/AcmeBikes/744000000000001-senior-full-stack-engineer?oga=true',
      jobAd: {
        sections: {
          companyDescription: { title: 'Company Description', text: '<p>Acme Bikes builds bikes.</p>' },
          jobDescription: { title: 'Job Description', text: '<p><strong>The role&#xa0;</strong></p><p>You&#8217;ll build the billing API.</p>' },
          qualifications: { title: 'Qualifications', text: '<ul><li><p>5+ years of TypeScript</p></li></ul>' },
          additionalInformation: { title: 'Additional Information', text: '' },
          videos: { title: 'Videos', urls: ['https://example.com/v'] },
        },
      },
      active: true,
    };
    const p = parseDetail('smartrecruiters', body, 'AcmeBikes');
    expect(p.id).toBe('744000000000001');
    expect(p.description).toBe('The role \nYou’ll build the billing API.\n\n5+ years of TypeScript\n\nAcme Bikes builds bikes.');
    expect(p.url).toBe('https://jobs.smartrecruiters.com/AcmeBikes/744000000000001');
    expect(parseDetail('smartrecruiters', { ...srRow(), jobAd: {} }, 'AcmeBikes').description).toBeUndefined();
  });

  it('reads a company without jobs (or one that does not exist) as empty, and refuses an answer of another shape', () => {
    expect(parseList('smartrecruiters', srList([]), 'AcmeBikes')).toEqual({ name: undefined, postings: [], total: 0 });
    expect(() => parseList('smartrecruiters', { content: [] }, 'AcmeBikes')).toThrow('unexpected answer');
    expect(() => parseList('smartrecruiters', { totalFound: 3 }, 'AcmeBikes')).toThrow('unexpected answer');
    expect(() => parseList('smartrecruiters', srList([{ uuid: 'x' }]), 'AcmeBikes')).toThrow('unexpected answer');
    expect(() => parseDetail('smartrecruiters', { message: 'not found' }, 'AcmeBikes')).toThrow('unexpected answer');
  });
});

describe('signs written as numbers in a posting', () => {
  it('turns them into the signs, and leaves alone what is not one', () => {
    expect(strip('<p>Caf&#233; &#x2014; open&#xa0;daily &#0; &#x110000; &#xD800;</p>')).toBe('Café — open daily &#0; &#x110000; &#xD800;');
  });
});

describe('recruitee', () => {
  // The shape of the real answers, with made-up content.
  const rcOffer = (over: object = {}) => ({
    id: 2821049,
    slug: 'senior-full-stack-engineer',
    title: ' Senior Full Stack Engineer ',
    status: 'published',
    company_name: 'Acme Bikes',
    location: 'Austin, Texas, United States',
    city: 'Austin',
    state_name: 'Texas',
    country: 'United States',
    remote: true,
    hybrid: false,
    on_site: false,
    department: 'Engineering',
    description: '<p>Build the billing API.</p>',
    requirements: '<ul><li><p>5+ years of TypeScript</p></li></ul>',
    salary: { min: '120000', max: '150000', period: 'year', currency: 'USD' },
    careers_url: 'https://acmebikes.recruitee.com/o/senior-full-stack-engineer',
    careers_apply_url: 'https://acmebikes.recruitee.com/o/senior-full-stack-engineer/c/new',
    created_at: '2026-11-09 15:03:06 UTC',
    published_at: '2026-11-09 15:11:23 UTC',
    ...over,
  });

  it('asks the company\'s own host for its list, and has no address for one posting', () => {
    expect(listUrl({ ats: 'recruitee', token: 'AcmeBikes' })).toBe('https://acmebikes.recruitee.com/api/offers/');
    expect(detailUrl({ ats: 'recruitee', token: 'acmebikes' }, 'senior-full-stack-engineer')).toBeUndefined();
    expect(listHasText('recruitee')).toBe(true);
  });

  it('reads every field of an offer, and the company name', () => {
    const got = parseList('recruitee', { offers: [rcOffer()] }, 'acmebikes');
    expect(got.name).toBe('Acme Bikes');
    expect(got.postings).toEqual([
      {
        id: 'senior-full-stack-engineer',
        title: 'Senior Full Stack Engineer',
        url: 'https://acmebikes.recruitee.com/o/senior-full-stack-engineer',
        applyUrl: 'https://acmebikes.recruitee.com/o/senior-full-stack-engineer/c/new',
        location: 'Austin, Texas, United States',
        remote: true,
        description: 'Build the billing API.\n\n5+ years of TypeScript',
        postedAt: Date.UTC(2026, 10, 9, 15, 11, 23),
        postedKind: 'last',
        salary: '$120,000 - $150,000 USD per year',
        department: 'Engineering',
      },
    ]);
  });

  it('names a posting by the word in its address, so a link from anywhere finds the same job', () => {
    const p = parseList('recruitee', { offers: [rcOffer()] }, 'acmebikes').postings[0];
    expect(boardFromUrl(p.url)).toEqual({ ats: 'recruitee', token: 'acmebikes' });
    expect(boardFromUrl(p.applyUrl!)).toEqual({ ats: 'recruitee', token: 'acmebikes' });
    expect(fillable(p.applyUrl)).toBe(false);
  });

  it('takes a mix of office and home for not remote, and lets the place decide when the offer says nothing', () => {
    const remote = (over: object) => parseList('recruitee', { offers: [rcOffer({ remote: undefined, hybrid: undefined, on_site: undefined, ...over })] }, 'acmebikes').postings[0].remote;
    expect(remote({ remote: true, hybrid: true })).toBe(false);
    expect(remote({ remote: false, hybrid: true, on_site: false })).toBe(false);
    expect(remote({ on_site: true })).toBe(false);
    expect(remote({ remote: false })).toBe(false);
    expect(remote({ location: 'Remote, Poland' })).toBe(true);
    expect(remote({})).toBeUndefined();
  });

  it('builds what the offer leaves out, and skips an offer that is not published', () => {
    const one = (over: object) => parseList('recruitee', { offers: [rcOffer(over)] }, 'acmebikes').postings[0];
    const bare = one({ slug: undefined, careers_url: undefined, careers_apply_url: undefined, location: undefined, salary: { min: null, max: null, period: null, currency: null }, published_at: undefined, requirements: null });
    expect(bare).toMatchObject({ id: '2821049', url: 'https://acmebikes.recruitee.com/o/2821049', applyUrl: 'https://acmebikes.recruitee.com/o/2821049/c/new', location: 'Austin, Texas, United States', description: 'Build the billing API.', postedAt: Date.UTC(2026, 10, 9, 15, 3, 6) });
    expect(bare.salary).toBeUndefined();
    expect(parseList('recruitee', { offers: [rcOffer({ status: 'draft' }), rcOffer({ id: 2, slug: 'designer', title: 'Designer' })] }, 'acmebikes').postings.map((p) => p.id)).toEqual(['designer']);
  });

  it('reads a board without jobs as empty, and refuses an answer of another shape', () => {
    expect(parseList('recruitee', { offers: [] }, 'acmebikes')).toEqual({ name: undefined, postings: [] });
    expect(() => parseList('recruitee', { error: 'Not Found' }, 'acmebikes')).toThrow('unexpected answer');
    expect(() => parseList('recruitee', [], 'acmebikes')).toThrow('unexpected answer');
    expect(() => parseList('recruitee', { offers: [{ guid: 'x' }] }, 'acmebikes')).toThrow('unexpected answer');
  });

  it('takes for a board name only what a host name may have, and no word of the site itself', () => {
    for (const name of ['acme', 'acme-bikes', '11bitstudios', 'a']) expect(tokenOk('recruitee', name), name).toBe(true);
    for (const name of ['acme.example', 'acme_co', 'ada&grace', '-acme', 'acme-', 'a'.repeat(64), 'acme bikes', 'acme@evil.example', 'acme/x']) expect(tokenOk('recruitee', name), name).toBe(false);
    expect(boardFromUrl('https://acmebikes.recruitee.com/o/senior-full-stack-engineer')).toEqual({ ats: 'recruitee', token: 'acmebikes' });
    for (const link of ['https://www.recruitee.com/pricing', 'https://app.recruitee.com/', 'https://api.recruitee.com/c/1/offers', 'https://recruitee.com/', 'https://careers.acme.example.com/o/engineer']) expect(boardFromUrl(link), link).toBeUndefined();
  });
});

describe('gem', () => {
  const gemPost = (over: object = {}) => ({
    id: 'am9icG9zdDq8eyEoxWtqrxn_tFsQLKau',
    title: ' Senior Full Stack Engineer ',
    absolute_url: 'https://jobs.gem.com/acme-bikes/am9icG9zdDq8eyEoxWtqrxn_tFsQLKau',
    content: '<h3><strong>About Acme</strong></h3><div>Build the billing API.</div>',
    content_plain: 'About Acme\nBuild the billing API.',
    created_at: '2026-07-09T19:16:56.706Z',
    first_published_at: '2026-07-09T19:17:02.814Z',
    updated_at: '2026-11-06T00:59:07.417Z',
    departments: [{ id: 'd1', name: 'Engineering' }],
    employment_type: 'full_time',
    location: { name: 'United States - Remote' },
    location_type: 'remote',
    offices: [{ id: 'o1', name: 'Remote - US', location: { name: '' } }, { id: 'o2', name: 'REMOTE' }],
    ...over,
  });

  it('asks for the board\'s list, which has the text', () => {
    expect(listUrl({ ats: 'gem', token: 'acme-bikes' })).toBe('https://api.gem.com/job_board/v0/acme-bikes/job_posts/');
    expect(detailUrl({ ats: 'gem', token: 'acme-bikes' }, 'x')).toBeUndefined();
    expect(listHasText('gem')).toBe(true);
  });

  it('reads every field of a post', () => {
    expect(parseList('gem', [gemPost()], 'acme-bikes')).toEqual({
      postings: [
        {
          id: 'am9icG9zdDq8eyEoxWtqrxn_tFsQLKau',
          title: 'Senior Full Stack Engineer',
          url: 'https://jobs.gem.com/acme-bikes/am9icG9zdDq8eyEoxWtqrxn_tFsQLKau',
          applyUrl: 'https://jobs.gem.com/acme-bikes/am9icG9zdDq8eyEoxWtqrxn_tFsQLKau',
          location: 'United States - Remote; Remote - US; REMOTE',
          remote: true,
          description: 'About Acme\nBuild the billing API.',
          postedAt: Date.parse('2026-07-09T19:17:02.814Z'),
          postedKind: 'first',
          department: 'Engineering',
        },
      ],
    });
    const p = parseList('gem', [gemPost()], 'acme-bikes').postings[0];
    expect(boardFromUrl(p.url)).toEqual({ ats: 'gem', token: 'acme-bikes' });
    expect(fillable(p.applyUrl)).toBe(false);
  });

  it('believes a place that says remote over a type left at "in office", and takes in office for not remote otherwise', () => {
    const remote = (over: object) => parseList('gem', [gemPost(over)], 'acme-bikes').postings[0].remote;
    expect(remote({ location_type: 'in_office', location: { name: 'United States - Remote' }, offices: [{ name: 'Remote - US' }] })).toBe(true);
    expect(remote({ location_type: 'in_office', location: { name: 'United States' }, offices: [{ name: 'San Francisco (On-Site)' }] })).toBe(false);
    expect(remote({ location_type: 'hybrid', location: { name: 'London, United Kingdom' }, offices: [] })).toBe(false);
    expect(remote({ location_type: undefined, location: { name: 'United States' }, offices: undefined })).toBeUndefined();
  });

  it('falls back to the page text and lives without the optional parts', () => {
    const p = parseList('gem', [gemPost({ content_plain: undefined, absolute_url: undefined, departments: [], first_published_at: undefined, location: undefined, offices: undefined, location_type: undefined })], 'acme-bikes').postings[0];
    expect(p).toMatchObject({ url: 'https://jobs.gem.com/acme-bikes/am9icG9zdDq8eyEoxWtqrxn_tFsQLKau', description: 'About Acme\nBuild the billing API.' });
    expect(p.postedAt).toBeUndefined();
    expect(p.location).toBeUndefined();
    expect(p.department).toBeUndefined();
  });

  it('reads a board without jobs as empty, and refuses an answer of another shape', () => {
    expect(parseList('gem', [], 'acme-bikes')).toEqual({ postings: [] });
    expect(() => parseList('gem', { code: 404, message: 'Job board with vanity URL path acme-bikes not found' }, 'acme-bikes')).toThrow('unexpected answer');
    expect(() => parseList('gem', [{ internal_job_id: 'x' }], 'acme-bikes')).toThrow('unexpected answer');
  });
});

describe('workday', () => {
  const now = Date.UTC(2026, 11, 9, 15, 30);
  const DAY = 86_400_000;
  const today = Date.UTC(2026, 11, 9);
  // The shape of the real answers, with made-up content.
  const wdRow = (over: object = {}) => ({
    title: ' Senior Full Stack Engineer ',
    externalPath: '/job/Remote---Texas/Senior-Full-Stack-Engineer_R0117',
    locationsText: 'Remote - Texas',
    postedOn: 'Posted Today',
    remoteType: 'Remote',
    bulletFields: ['R0117'],
    ...over,
  });
  const wdList = (rows: object[], total = rows.length) => ({ total, jobPostings: rows, facets: [], userAuthenticated: false });
  const board = { ats: 'workday' as const, token: 'acme.wd5/careers' };

  it('asks the company\'s own host with the question in the body, 20 at a time, and one posting by its name', () => {
    expect(listUrl(board)).toBe('https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/careers/jobs');
    expect(listUrl({ ats: 'workday', token: 'Acme.WD5/Careers' })).toBe('https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/careers/jobs');
    expect(listBody(board)).toEqual({ appliedFacets: {}, limit: 20, offset: 0, searchText: '' });
    expect(listBody({ ats: 'lever' })).toBeUndefined();
    expect(detailUrl(board, 'Senior-Full-Stack-Engineer_R0117')).toBe('https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/careers/job/Senior-Full-Stack-Engineer_R0117');
    expect(listHasText('workday')).toBe(false);
    expect(firstPageOnly('workday')).toBe(true);
    expect(firstPageOnly('smartrecruiters')).toBe(false);
  });

  it('reads every field of a list row, and how many postings there are in all', () => {
    const got = parseList('workday', wdList([wdRow(), wdRow({ title: 'Designer', externalPath: '/job/Austin/Designer_R0118', remoteType: 'On-site', locationsText: 'US, Texas, Austin', postedOn: 'Posted 3 Days Ago' })], 771), 'acme.wd5/careers', undefined, now);
    expect(got.total).toBe(771);
    expect(got.name).toBe('acme');
    expect(got.postings[0]).toEqual({
      id: 'Senior-Full-Stack-Engineer_R0117',
      title: 'Senior Full Stack Engineer',
      url: 'https://acme.wd5.myworkdayjobs.com/careers/job/Senior-Full-Stack-Engineer_R0117',
      applyUrl: 'https://acme.wd5.myworkdayjobs.com/careers/job/Senior-Full-Stack-Engineer_R0117',
      location: 'Remote - Texas',
      remote: true,
      postedAt: today,
      postedKind: 'day',
    });
    expect(got.postings[1]).toMatchObject({ id: 'Designer_R0118', remote: false, postedAt: today - 3 * DAY });
  });

  it('turns "posted so many days ago" into the start of that day', () => {
    const at = (postedOn: unknown) => parseList('workday', wdList([wdRow({ postedOn })]), 'acme.wd5/careers', undefined, now).postings[0].postedAt;
    expect(at('Posted Today')).toBe(today);
    expect(at('Posted Yesterday')).toBe(today - DAY);
    expect(at('Posted 15 Days Ago')).toBe(today - 15 * DAY);
    expect(at('Posted 30+ Days Ago')).toBe(today - 30 * DAY);
    expect(at('Posted 1 Day Ago')).toBe(today - DAY);
    expect(at('Soon')).toBeUndefined();
    expect(at(undefined)).toBeUndefined();
  });

  it('gives a posting the key its page link has, with or without a language and a place in the link', () => {
    const p = parseList('workday', wdList([wdRow()]), 'acme.wd5/careers', undefined, now).postings[0];
    expect(boardFromUrl(p.url)).toEqual({ ats: 'workday', token: 'acme.wd5/careers' });
    for (const link of ['https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/Remote---Texas/Senior-Full-Stack-Engineer_R0117', 'https://acme.wd5.myworkdayjobs.com/Careers/job/Remote---Texas/Senior-Full-Stack-Engineer_R0117/apply', 'https://acme.wd5.myworkdayjobs.com/careers']) {
      expect(boardFromUrl(link), link).toEqual({ ats: 'workday', token: 'acme.wd5/careers' });
    }
    expect(fillable(p.applyUrl)).toBe(false);
  });

  it('takes for a board only a company, its data centre and its job site, and no address of the site\'s own', () => {
    for (const name of ['acme.wd5/careers', '3m.wd1/search', 'acme_co.wd103/External_Careers']) expect(tokenOk('workday', name), name).toBe(true);
    for (const name of ['acme', 'acme/careers', 'acme.wd5', 'acme.wd5/', 'acme.wd5/careers/x', 'acme.example/careers', '../x.wd5/careers', 'acme.wd5/car eers', 'acme.wd5/c?x', 'acme@evil.example.wd5/careers']) expect(tokenOk('workday', name), name).toBe(false);
    for (const link of ['https://acme.wd5.myworkdayjobs.com/', 'https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/careers/jobs', 'https://www.myworkdayjobs.com/careers', 'https://acme.myworkdayjobs.com/careers']) expect(boardFromUrl(link), link).toBeUndefined();
  });

  it('reads one posting with its text and its own date', () => {
    const body = {
      jobPostingInfo: { id: 'e95a', title: 'Senior Full Stack Engineer', jobDescription: '<p>Build the billing API.</p><p>Remote in the United States.</p>', location: 'Remote - Texas', postedOn: 'Posted Today', startDate: '2026-12-08', jobReqId: 'R0117', jobPostingId: 'Senior-Full-Stack-Engineer_R0117', remoteType: 'Remote', externalUrl: 'https://acme.wd5.myworkdayjobs.com/Careers/job/Remote---Texas/Senior-Full-Stack-Engineer_R0117' },
      hiringOrganization: { name: 'Acme Bikes Inc.', url: '' },
    };
    expect(parseDetail('workday', body, 'acme.wd5/careers', now)).toEqual({
      id: 'Senior-Full-Stack-Engineer_R0117',
      title: 'Senior Full Stack Engineer',
      url: 'https://acme.wd5.myworkdayjobs.com/Careers/job/Remote---Texas/Senior-Full-Stack-Engineer_R0117',
      applyUrl: 'https://acme.wd5.myworkdayjobs.com/careers/job/Senior-Full-Stack-Engineer_R0117',
      location: 'Remote - Texas',
      remote: true,
      postedAt: Date.UTC(2026, 11, 8),
      postedKind: 'day',
      description: 'Build the billing API.\nRemote in the United States.',
    });
  });

  it('reads a board without jobs as empty, and refuses an answer of another shape', () => {
    expect(parseList('workday', wdList([]), 'acme.wd5/careers')).toEqual({ name: 'acme', postings: [], total: 0 });
    expect(() => parseList('workday', { errorCode: 'S22', httpStatus: 403, message: 'permission denied' }, 'acme.wd5/careers')).toThrow('unexpected answer');
    expect(() => parseList('workday', { jobPostings: [] }, 'acme.wd5/careers')).toThrow('unexpected answer');
    expect(() => parseList('workday', wdList([{ bulletFields: ['R1'] }]), 'acme.wd5/careers')).toThrow('unexpected answer');
    expect(() => parseDetail('workday', { errorCode: 'S22' }, 'acme.wd5/careers')).toThrow('unexpected answer');
  });
});

// Made-up answers in the shape Rippling's public board gave on 2026-12-09: one row per place a job is open in,
// no text and no date in the list, both with the single posting.
describe('rippling', () => {
  const ID = '5f0a1c2e-1111-4222-8333-444455556666';
  const row = (place: string, over: object = {}) => ({ uuid: ID, name: 'Senior Full Stack Engineer ', department: { id: 'Engineering', label: 'Engineering' }, url: `https://ats.rippling.com/acme-bikes/jobs/${ID}`, workLocation: { label: place, id: place }, ...over });
  const one = (over: object = {}) => ({
    uuid: ID,
    name: 'Senior Full Stack Engineer ',
    description: { company: '<div><h2>About Acme</h2><p>We make bikes.</p></div>', role: '<div><p>Build the billing API.</p><p>React and Node.js.</p></div>' },
    workLocations: ['Remote (United States)', 'Austin, TX'],
    department: { name: 'Platform', base_department: 'Engineering' },
    createdOn: '2026-10-07T11:35:32.937000-07:00',
    url: `https://ats.rippling.com/acme-bikes/jobs/${ID}`,
    companyName: 'Acme Bikes',
    payRangeDetails: [],
    ...over,
  });

  it('asks the board for its list, and one posting for its text', () => {
    expect(listUrl({ ats: 'rippling', token: 'acme-bikes' })).toBe('https://api.rippling.com/platform/api/ats/v1/board/acme-bikes/jobs');
    expect(detailUrl({ ats: 'rippling', token: 'acme-bikes' }, ID)).toBe(`https://api.rippling.com/platform/api/ats/v1/board/acme-bikes/jobs/${ID}`);
    expect(listHasText('rippling')).toBe(false);
    expect(firstPageOnly('rippling')).toBe(false);
    expect(listBody({ ats: 'rippling' })).toBeUndefined();
  });

  it('counts a job listed under several places once, with all its places', () => {
    const other = { uuid: 'aaaa1111-2222-4333-8444-555566667777', name: 'Office Manager', department: { label: 'People' }, workLocation: { label: 'Austin, TX' } };
    const { postings } = parseList('rippling', [row('Austin, TX'), row('Remote (United States)'), row('Austin, TX'), other], 'acme-bikes');
    expect(postings).toEqual([
      {
        id: ID,
        title: 'Senior Full Stack Engineer',
        url: `https://ats.rippling.com/acme-bikes/jobs/${ID}`,
        applyUrl: `https://ats.rippling.com/acme-bikes/jobs/${ID}`,
        location: 'Austin, TX; Remote (United States)',
        remote: true,
        postedAt: undefined,
        postedKind: undefined,
        department: 'Engineering',
      },
      { id: other.uuid, title: 'Office Manager', url: `https://ats.rippling.com/acme-bikes/jobs/${other.uuid}`, applyUrl: `https://ats.rippling.com/acme-bikes/jobs/${other.uuid}`, location: 'Austin, TX', remote: undefined, postedAt: undefined, postedKind: undefined, department: 'People' },
    ]);
    // The link of a posting names its board again.
    expect(boardFromUrl(postings[0].url)).toEqual({ ats: 'rippling', token: 'acme-bikes' });
  });

  it('names the first few places of a job that is open nearly everywhere, and still sees "remote" among the rest', () => {
    const states = ['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'Remote (United States)'];
    const [p] = parseList('rippling', states.map((s) => row(s)), 'acme-bikes').postings;
    expect(p.location).toBe('AL; AK; AZ; AR; CA; CO');
    expect(p.remote).toBe(true);
  });

  it('reads the single posting for the text, the job\'s own words first, and for the day it was created', () => {
    const p = parseDetail('rippling', one(), 'acme-bikes');
    expect(p).toMatchObject({ id: ID, title: 'Senior Full Stack Engineer', location: 'Remote (United States); Austin, TX', remote: true, postedAt: Date.parse('2026-10-07T18:35:32.937Z'), postedKind: 'created', department: 'Platform' });
    expect(p.description).toBe('Build the billing API.\nReact and Node.js.\n\nAbout Acme\nWe make bikes.');
    expect(parseDetail('rippling', one({ description: '<p>Plain text.</p>', createdOn: undefined, workLocations: undefined }), 'acme-bikes')).toMatchObject({ description: 'Plain text.', postedAt: undefined, location: undefined });
    expect(parseDetail('rippling', one({ description: null }), 'acme-bikes').description).toBeUndefined();
  });

  it('takes an empty list for a board without jobs, and anything else for a changed format', () => {
    expect(parseList('rippling', [], 'acme-bikes')).toEqual({ postings: [] });
    expect(() => parseList('rippling', { error_code: 'RESOURCE_NOT_FOUND', message: 'Job Board not found', resource: null }, 'acme-bikes')).toThrow('unexpected answer');
    expect(() => parseList('rippling', [{ id: 'x', title: 'Engineer' }], 'acme-bikes')).toThrow('unexpected answer');
    expect(() => parseDetail('rippling', { error_code: 'RESOURCE_NOT_FOUND' }, 'acme-bikes')).toThrow('unexpected answer');
  });

  it('is filled but not submitted by Sobot', () => {
    const form = 'https://ats.rippling.com/acme-bikes/jobs/5f0a1c2e-1111-4222-8333-444455556666';
    expect(fillable(form)).toBe(true);
    expect(autoSite(form)).toBe(false);
  });
});

describe('teamtailor', () => {
  // The shape of the real feed, with made-up content.
  const item = (over: { id?: string; title?: string; remote?: string; places?: string; link?: string } = {}) => `
    <item>
      <title>${over.title ?? 'Senior Full Stack Engineer'}</title>
      <description>&lt;p&gt;Build the billing API for Ada &amp;amp; Grace.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;5+ years of TypeScript&lt;/li&gt;&lt;/ul&gt;</description>
      <pubDate>Mon, 07 Dec 2026 11:31:06 +0100</pubDate>
      <link>${over.link ?? `https://acmebikes.teamtailor.com/jobs/${over.id ?? '8848061'}-senior-full-stack-engineer`}</link>
      <remoteStatus>${over.remote ?? 'fully'}</remoteStatus>
      <guid>e72e8d71-0000-4000-8000-c0d674bcb31f</guid>
      <tt:locations>${
        over.places ??
        `
        <tt:location>
          <tt:name>Head office</tt:name>
          <tt:address>1 Main St</tt:address>
          <tt:zip>78701</tt:zip>
          <tt:city>Austin</tt:city>
          <tt:country>United States</tt:country>
        </tt:location>
        <tt:location>
          <tt:name>Stockholm</tt:name>
          <tt:city>Stockholm</tt:city>
          <tt:country>Sweden</tt:country>
        </tt:location>`
      }
      </tt:locations>
      <tt:department>Engineering</tt:department>
      <tt:role>Engineer</tt:role>
      <tt:division/>
    </item>`;
  const feed = (...items: string[]) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:tt="https://teamtailor.com/locations">
  <channel>
    <title>Acme Bikes</title>
    <description>Current job openings</description>
    <link>https://acmebikes.teamtailor.com/jobs</link>${items.join('')}
  </channel>
</rss>`;

  it("asks the company's own host for its feed, 100 postings at a time", () => {
    expect(listUrl({ ats: 'teamtailor', token: 'AcmeBikes' })).toBe('https://acmebikes.teamtailor.com/jobs.rss?per_page=100');
    expect(listUrl({ ats: 'teamtailor', token: 'acmebikes' }, 200)).toBe('https://acmebikes.teamtailor.com/jobs.rss?per_page=100&offset=200');
    expect(detailUrl({ ats: 'teamtailor', token: 'acmebikes' }, '8848061')).toBeUndefined();
    expect(listHasText('teamtailor')).toBe(true);
    expect(answersXml('teamtailor')).toBe(true);
    expect(answersXml('greenhouse')).toBe(false);
    expect(firstPageOnly('teamtailor')).toBe(false);
    expect(listBody({ ats: 'teamtailor' })).toBeUndefined();
  });

  it('reads every field of a posting, and the company name', () => {
    const got = parseList('teamtailor', feed(item()), 'AcmeBikes');
    expect(got.name).toBe('Acme Bikes');
    // The feed does not say how many postings the board has.
    expect(got.total).toBeUndefined();
    expect(got.postings).toEqual([
      {
        id: '8848061',
        title: 'Senior Full Stack Engineer',
        url: 'https://acmebikes.teamtailor.com/jobs/8848061-senior-full-stack-engineer',
        applyUrl: 'https://acmebikes.teamtailor.com/jobs/8848061-senior-full-stack-engineer',
        location: 'Austin, United States; Stockholm, Sweden',
        remote: true,
        description: 'Build the billing API for Ada & Grace.\n5+ years of TypeScript',
        postedAt: Date.UTC(2026, 11, 7, 10, 31, 6),
        postedKind: 'last',
        department: 'Engineering',
      },
    ]);
    expect(boardFromUrl(got.postings[0].url)).toEqual({ ats: 'teamtailor', token: 'acmebikes' });
  });

  it('takes remote from the site\'s own word, and from the place when the site says nothing', () => {
    const remote = (over: Parameters<typeof item>[0]) => parseList('teamtailor', feed(item(over)), 'acmebikes').postings[0].remote;
    expect(remote({ remote: 'hybrid' })).toBe(false);
    expect(remote({ remote: 'onsite' })).toBe(false);
    expect(remote({ remote: 'none' })).toBeUndefined();
    expect(remote({ remote: 'temporary' })).toBeUndefined();
    expect(remote({ remote: 'none', places: '<tt:location><tt:name>Remote (US)</tt:name></tt:location>' })).toBe(true);
    const [p] = parseList('teamtailor', feed(item({ places: '<tt:location><tt:name>Remote (US)</tt:name></tt:location>' })), 'acmebikes').postings;
    expect(p.location).toBe('Remote (US)');
    expect(parseList('teamtailor', feed(item({ places: '' })), 'acmebikes').postings[0].location).toBeUndefined();
  });

  it('keeps each posting once, leaves out an item that names no posting, and keeps a link on the company\'s own address', () => {
    const own = 'https://careers.example.com/jobs/7000001-designer';
    const { postings } = parseList('teamtailor', feed(item(), item(), item({ link: 'https://acmebikes.teamtailor.com/', title: 'About us' }), item({ link: own, title: 'Designer' })), 'acmebikes');
    expect(postings.map((p) => [p.id, p.title, p.url])).toEqual([
      ['8848061', 'Senior Full Stack Engineer', 'https://acmebikes.teamtailor.com/jobs/8848061-senior-full-stack-engineer'],
      ['7000001', 'Designer', own],
    ]);
  });

  it('reads a board without postings as empty, and anything else as a broken answer', () => {
    expect(parseList('teamtailor', feed(), 'acmebikes')).toEqual({ name: 'Acme Bikes', postings: [] });
    // Items of which none can be read: the format changed.
    expect(() => parseList('teamtailor', feed(item({ link: 'https://acmebikes.teamtailor.com/' })), 'acmebikes')).toThrow('unexpected answer');
    expect(() => parseList('teamtailor', '<?xml version="1.0"?><error>no</error>', 'acmebikes')).toThrow('unexpected answer');
    expect(() => parseList('teamtailor', { jobs: [] }, 'acmebikes')).toThrow('unexpected answer');
    expect(() => parseList('teamtailor', undefined, 'acmebikes')).toThrow('unexpected answer');
  });

  it('knows its links, and that its own pages are no boards', () => {
    expect(boardFromUrl('https://acmebikes.teamtailor.com/en/jobs/8848061-senior-full-stack-engineer/applications/new')).toEqual({ ats: 'teamtailor', token: 'acmebikes' });
    expect(boardFromUrl('https://career.teamtailor.com/jobs')).toEqual({ ats: 'teamtailor', token: 'career' });
    for (const link of ['https://www.teamtailor.com/en/', 'https://app.teamtailor.com/', 'https://support.teamtailor.com/en/articles/1', 'https://a.b.teamtailor.com/jobs', 'https://teamtailor.com/']) expect(boardFromUrl(link), link).toBeUndefined();
    // The form is on the posting's page and Sobot has no filler for it.
    expect(fillable('https://acmebikes.teamtailor.com/jobs/8848061-senior-full-stack-engineer/applications/new')).toBe(false);
  });
});

describe('personio', () => {
  // The shape of the real answer, with made-up content.
  const position = (over: { id?: string; text?: boolean; offices?: string; name?: string } = {}) => `
<position>
    <id>${over.id ?? '2919711'}</id>
    <subcompany>Acme Bikes GmbH &amp; Co. KG</subcompany>
    ${over.offices ?? '<office>Berlin</office>\n    <additionalOffices>\n        <office>Munich</office>\n    </additionalOffices>'}
    <department>Engineering &amp; Product</department>
    <recruitingCategory>Tech</recruitingCategory>
    <name>${over.name ?? 'Senior Full Stack Engineer (d/f/m)'}</name>${
      over.text === false
        ? ''
        : `
    <jobDescriptions>
        <jobDescription>
            <name>What you&#039;ll do</name>
            <value><![CDATA[<p>Build the billing API.</p>]]></value>
        </jobDescription>
        <jobDescription>
            <name>What you need</name>
            <value><![CDATA[<ul><li>5+ years of TypeScript</li></ul>]]></value>
        </jobDescription>
    </jobDescriptions>
    <jobDescriptionCombined><![CDATA[<h2>What you'll do</h2><p>Build the billing API.</p>]]></jobDescriptionCombined>`
    }
    <employmentType>permanent</employmentType>
    <seniority>experienced</seniority>
    <schedule>full-time</schedule>
    <yearsOfExperience>2-5</yearsOfExperience>
    <keywords>TypeScript,Billing</keywords>
    <occupation>software_and_web_development</occupation>
    <occupationCategory>it_software</occupationCategory>
    <createdAt>2026-12-03T10:48:56+00:00</createdAt>
    <applyUrl>https://acmebikes.jobs.personio.com/job/${over.id ?? '2919711'}</applyUrl>
</position>`;
  const list = (...positions: string[]) => `<?xml version="1.0" encoding="UTF-8"?>\n\n<workzag-jobs>\n${positions.join('\n')}\n</workzag-jobs>\n`;

  it("asks the company's own host for its list, in English, in one answer", () => {
    expect(listUrl({ ats: 'personio', token: 'AcmeBikes' })).toBe('https://acmebikes.jobs.personio.com/xml?language=en');
    expect(detailUrl({ ats: 'personio', token: 'acmebikes' }, '2919711')).toBeUndefined();
    expect(listHasText('personio')).toBe(true);
    expect(answersXml('personio')).toBe(true);
    expect(pageSizeOf('personio')).toBeUndefined();
    expect(pageSizeOf('teamtailor')).toBe(100);
  });

  it('reads every field of a position', () => {
    const got = parseList('personio', list(position()), 'AcmeBikes');
    expect(got.name).toBeUndefined();
    expect(got.postings).toEqual([
      {
        id: '2919711',
        title: 'Senior Full Stack Engineer (d/f/m)',
        url: 'https://acmebikes.jobs.personio.com/job/2919711?language=en',
        applyUrl: 'https://acmebikes.jobs.personio.com/job/2919711?language=en',
        location: 'Berlin; Munich',
        remote: undefined,
        description: "What you'll do\nBuild the billing API.\n\nWhat you need\n5+ years of TypeScript",
        postedAt: Date.UTC(2026, 11, 3, 10, 48, 56),
        postedKind: 'created',
        department: 'Engineering & Product',
      },
    ]);
    expect(boardFromUrl(got.postings[0].url)).toEqual({ ats: 'personio', token: 'acmebikes' });
  });

  it('reads a position the company wrote in another language without its text, and a remote office as remote', () => {
    const [p] = parseList('personio', list(position({ text: false, name: 'Buchhalter (m/w/d)', offices: '<office>Remote (Germany)</office>' })), 'acmebikes').postings;
    expect(p).toMatchObject({ title: 'Buchhalter (m/w/d)', location: 'Remote (Germany)', remote: true });
    expect(p.description).toBeUndefined();
    expect(parseList('personio', list(position({ offices: '' })), 'acmebikes').postings[0].location).toBeUndefined();
  });

  it('keeps each position once, reads a board without positions as empty, and anything else as a broken answer', () => {
    expect(parseList('personio', list(position(), position(), position({ id: '2919712', name: 'Designer' })), 'acmebikes').postings.map((p) => [p.id, p.title])).toEqual([
      ['2919711', 'Senior Full Stack Engineer (d/f/m)'],
      ['2919712', 'Designer'],
    ]);
    expect(parseList('personio', list(), 'acmebikes')).toEqual({ postings: [] });
    expect(parseList('personio', '<?xml version="1.0" encoding="UTF-8"?>\n<workzag-jobs/>', 'acmebikes')).toEqual({ postings: [] });
    expect(() => parseList('personio', list(position({ id: 'x' })), 'acmebikes')).toThrow('unexpected answer');
    expect(() => parseList('personio', '<?xml version="1.0"?><error>no</error>', 'acmebikes')).toThrow('unexpected answer');
    expect(() => parseList('personio', { jobs: [] }, 'acmebikes')).toThrow('unexpected answer');
  });

  it('knows its links', () => {
    expect(boardFromUrl('https://acmebikes.jobs.personio.com/job/2919711?language=en#apply')).toEqual({ ats: 'personio', token: 'acmebikes' });
    expect(boardFromUrl('https://acmebikes.jobs.personio.com/')).toEqual({ ats: 'personio', token: 'acmebikes' });
    for (const link of ['https://www.personio.com/', 'https://www.jobs.personio.com/', 'https://acmebikes.jobs.personio.de/job/2919711', 'https://a.b.jobs.personio.com/']) expect(boardFromUrl(link), link).toBeUndefined();
    expect(fillable('https://acmebikes.jobs.personio.com/job/2919711')).toBe(false);
  });
});
