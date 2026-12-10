// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readerLine } from '../../src/shared/feedText';
import { CARDS_MAX, READERS, READER_IDS, ageOf, cardItem, cleanCards, pageWall, postingsIn, readCards, readerFor, tooOld } from '../../src/shared/readers';
import { siteFeedName } from '../../src/shared/sites';

// Every page here is made up: the companies do not exist and no page was saved from a real site.
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const page = (body: string, title = 'Jobs') => new DOMParser().parseFromString(`<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`, 'text/html');

describe('which page a reader is for', () => {
  it('knows a site by its address', () => {
    expect(readerFor('https://builtin.com/jobs/remote/dev-engineering')).toBe('builtin');
    expect(readerFor('https://www.builtin.com/job/senior-engineer/123456')).toBe('builtin');
    expect(readerFor('https://www.indeed.com/jobs?q=engineer')).toBe('indeed');
    expect(readerFor('https://www.glassdoor.com/Job/remote-engineer-jobs.htm')).toBe('glassdoor');
    expect(readerFor('https://hiring.cafe/')).toBe('hiringcafe');
  });
  it('reads LinkedIn only on its job pages', () => {
    expect(readerFor('https://www.linkedin.com/jobs/search/?keywords=engineer')).toBe('linkedin');
    expect(readerFor('https://www.linkedin.com/jobs/view/4012345678/')).toBe('linkedin');
    expect(readerFor('https://www.linkedin.com/feed/')).toBeUndefined();
    expect(readerFor('https://www.linkedin.com/in/ada-lovelace/')).toBeUndefined();
    expect(readerFor('https://www.linkedin.com/messaging/')).toBeUndefined();
  });
  it('has no reader for anything else', () => {
    expect(readerFor('http://builtin.com/jobs')).toBeUndefined();
    expect(readerFor('https://builtin.com.example.com/jobs')).toBeUndefined();
    expect(readerFor('https://example.com/builtin.com/jobs')).toBeUndefined();
    expect(readerFor('not an address')).toBeUndefined();
    expect(readerFor(undefined)).toBeUndefined();
  });
  it('asks Chrome for no more than the sites it reads', () => {
    for (const id of READER_IDS) {
      const r = READERS[id];
      const hosts = new Set(r.origins.map((o) => new URL(o.replace(/\*$/, '')).host));
      for (const m of r.matches) {
        expect(m).toMatch(/^https:\/\/[a-z.]+\/[\w/]*\*$/);
        expect(hosts.has(new URL(m.replace(/\*$/, '')).host)).toBe(true);
      }
      for (const o of r.origins) expect(o).toMatch(/^https:\/\/[a-z.]+\/\*$/);
    }
  });
  it('gives LinkedIn a warning and names every reader for "via ..."', () => {
    expect(READERS.linkedin.warning).toMatch(/can limit or close an account/);
    expect(READER_IDS.filter((id) => READERS[id].warning)).toEqual(['linkedin']);
    expect(siteFeedName('builtin')).toBe('Built In');
    expect(siteFeedName('linkedin')).toBe('LinkedIn');
    expect(siteFeedName('remoteok')).toBe('Remote OK');
  });
});

describe('how old a card says its job is', () => {
  it('reads the usual wordings', () => {
    expect(ageOf('3 Hours Ago')).toBe(3 * HOUR);
    expect(ageOf('Posted 2 days ago')).toBe(2 * DAY);
    expect(ageOf('An hour ago')).toBeUndefined();
    expect(ageOf('Just posted')).toBe(0);
    expect(ageOf('Today')).toBe(0);
    expect(ageOf('Yesterday')).toBe(DAY);
    expect(ageOf('30+ days ago')).toBe(30 * DAY);
    expect(ageOf('Reposted 1 week ago')).toBe(7 * DAY);
    expect(ageOf('5 minutes ago')).toBe(5 * MIN);
    expect(ageOf('2 months ago')).toBe(60 * DAY);
    expect(ageOf('4d ago')).toBe(4 * DAY);
    expect(ageOf('2d')).toBe(2 * DAY);
    expect(ageOf('posted 3w')).toBe(21 * DAY);
    expect(ageOf('1mo')).toBe(30 * DAY);
  });
  it('takes nothing else for an age', () => {
    for (const t of ['Senior Engineer', '401k match', '3D artist', '5 days a week in the office', '24h support team', 'Series B, 200 people', '2 d flights of stairs', '']) expect(ageOf(t), t).toBeUndefined();
  });
});

// A list in the shape Built In's public job list had on 2026-12-09: its own data-id marks, no machine-readable list.
const builtinCard = (id: number, company: string, title: string, extra = '<span>Remote</span><span>United States</span>', age = '3 Hours Ago') => `
  <div data-id="job-card" id="job-card-${id}">
    <a href="/company/${company.toLowerCase().replace(/\W+/g, '-')}"><img alt="${company} Logo" src="data:,"></a>
    <a data-id="company-title" href="/company/${company.toLowerCase().replace(/\W+/g, '-')}"><span>${company}</span></a>
    <h2><a data-id="job-card-title" href="/job/${title.toLowerCase().replace(/\W+/g, '-')}/${id}">${title}</a></h2>
    <div><span>${age}</span>${extra}<span>120K-150K Annually</span><span>Senior level</span></div>
    <button>Save</button><span>Easy Apply</span>
    <div>Top Skills: <span>React</span><span>Node.js</span></div>
  </div>`;

describe('Built In', () => {
  const doc = page(`<nav><a href="/jobs">Jobs</a><a href="/companies">Companies</a></nav><div id="list">
    ${builtinCard(4455667, 'Quiet Co', 'Senior Full Stack Engineer')}
    ${builtinCard(4455668, 'Nimbus Works', 'Staff Engineer', '<span>Hybrid</span><span>Austin, TX</span>', 'Reposted 2 Days Ago')}
    ${builtinCard(4455669, 'Harbor & Sons', 'Office Manager', '<span>In-Office</span><span>Chicago, IL</span>', 'Yesterday')}
  </div>`);
  const cards = readCards(doc, 'builtin', 'https://builtin.com/jobs/remote');

  it('reads every card with its company, title, place and age', () => {
    expect(cards).toEqual([
      { key: '4455667', title: 'Senior Full Stack Engineer', company: 'Quiet Co', url: 'https://builtin.com/job/senior-full-stack-engineer/4455667', location: 'Remote, United States', remote: true, ageMs: 3 * HOUR },
      { key: '4455668', title: 'Staff Engineer', company: 'Nimbus Works', url: 'https://builtin.com/job/staff-engineer/4455668', location: 'Hybrid, Austin, TX', ageMs: 2 * DAY },
      { key: '4455669', title: 'Office Manager', company: 'Harbor & Sons', url: 'https://builtin.com/job/office-manager/4455669', location: 'In-Office, Chicago, IL', ageMs: DAY },
    ]);
  });
  it('still reads them when the site drops its marks: by the job links and the lines of text', () => {
    const plain = page(doc.body.innerHTML.replace(/ data-id="[^"]+"/g, ''));
    expect(readCards(plain, 'builtin', 'https://builtin.com/jobs/remote')).toEqual(cards);
  });
  it('counts a job once, whatever links to it', () => {
    const twice = page(`${builtinCard(4455667, 'Quiet Co', 'Senior Full Stack Engineer')}${builtinCard(4455667, 'Quiet Co', 'Senior Full Stack Engineer')}<a href="/job/senior-full-stack-engineer/4455667?ref=side">See job</a>`);
    expect(readCards(twice, 'builtin', 'https://builtin.com/jobs').map((c) => c.key)).toEqual(['4455667']);
  });
  it('leaves out a card it cannot name the company of, and reads nothing from a page without jobs', () => {
    const noCompany = page(`<div data-id="job-card"><h2><a data-id="job-card-title" href="/job/engineer/777001">Engineer</a></h2><span>Remote</span></div>${builtinCard(777002, 'Quiet Co', 'Designer')}`);
    expect(readCards(noCompany, 'builtin', 'https://builtin.com/jobs').map((c) => c.key)).toEqual(['777002']);
    expect(readCards(page('<h1>Tech news</h1><a href="/articles/hiring-trends">Hiring trends</a><a href="/company/quiet-co">Quiet Co</a>'), 'builtin', 'https://builtin.com/')).toEqual([]);
  });
  it('does not guess from a lone job link on a page without the marks: the box around it is the whole page', () => {
    const lone = page('<nav><a href="/jobs">Jobs</a><a href="/companies">Companies</a></nav><p>Tech news of the week</p><a href="/job/engineer/777003">Engineer</a><p>Quiet Co</p>');
    expect(readCards(lone, 'builtin', 'https://builtin.com/articles/x')).toEqual([]);
  });
  it('reads the open job on a job\'s own page from what the page tells search engines', () => {
    const job = page(`<h1>Senior Full Stack Engineer</h1><script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Organization', name: 'Built In' },
        { '@type': 'JobPosting', title: 'Senior Full Stack Engineer', hiringOrganization: { '@type': 'Organization', name: 'Quiet Co' }, jobLocationType: 'TELECOMMUTE', jobLocation: { address: { addressLocality: 'Austin', addressRegion: 'TX', addressCountry: 'US' } }, description: '<p>Fully remote.</p><p>React and Node.js.</p>' },
      ],
    })}</script><script type="application/ld+json">{ broken</script>`);
    expect(postingsIn(job, 'builtin', 'https://builtin.com/job/senior-full-stack-engineer/4455667?utm=x')).toEqual([
      { key: '4455667', title: 'Senior Full Stack Engineer', company: 'Quiet Co', url: 'https://builtin.com/job/senior-full-stack-engineer/4455667', location: 'Remote, Austin, TX, US', remote: true, description: 'Fully remote.\nReact and Node.js.' },
    ]);
    expect(readCards(job, 'builtin', 'https://builtin.com/job/senior-full-stack-engineer/4455667').map((c) => c.key)).toEqual(['4455667']);
    // The same block on a page that is not a job's page names no job.
    expect(postingsIn(job, 'builtin', 'https://builtin.com/jobs')).toEqual([]);
  });
});

describe('the other sites, by their job links (their real pages were not compared yet)', () => {
  it('Indeed: the id on the link, the company and place by their test marks', () => {
    const card = (jk: string, title: string, company: string, place: string, href = `/rc/clk?jk=${jk}&bb=abc`) => `
      <li><div class="x1"><h2><a data-jk="${jk}" href="${href}" aria-label="full details of ${title}"><span title="${title}">${title}</span></a></h2>
        <span data-testid="company-name">${company}</span><div data-testid="text-location">${place}</div>
        <span>4.1</span><span>$120,000 - $150,000 a year</span><span>Posted 2 days ago</span></div></li>`;
    const doc = page(`<ul>${card('a1b2c3d4e5f60718', 'Senior Full Stack Engineer', 'Quiet Co', 'Remote in Austin, TX')}${card('b1b2c3d4e5f60719', 'Data Engineer', 'Nimbus Works', 'Denver, CO', '/pagead/clk?mo=r&ad=xyz')}</ul>`);
    expect(readCards(doc, 'indeed', 'https://www.indeed.com/jobs?q=engineer')).toEqual([
      { key: 'a1b2c3d4e5f60718', title: 'Senior Full Stack Engineer', company: 'Quiet Co', url: 'https://www.indeed.com/viewjob?jk=a1b2c3d4e5f60718', location: 'Remote in Austin, TX', remote: true, ageMs: 2 * DAY },
      { key: 'b1b2c3d4e5f60719', title: 'Data Engineer', company: 'Nimbus Works', url: 'https://www.indeed.com/viewjob?jk=b1b2c3d4e5f60719', location: 'Denver, CO', ageMs: 2 * DAY },
    ]);
  });
  it('Glassdoor: the company comes first in a card', () => {
    const card = (id: number, company: string, title: string, place: string) => `
      <li data-test="jobListing"><span data-test="employer-name">${company}</span><span>4.3 ★</span>
        <a data-test="job-title" href="/job-listing/${title.toLowerCase().replace(/\W+/g, '-')}-JV.htm?jl=${id}&src=x">${title}</a>
        <div data-test="emp-location">${place}</div><div>$120K - $150K (Employer est.)</div><div>24h</div></li>`;
    const doc = page(`<ul>${card(1009876543, 'Quiet Co', 'Senior Full Stack Engineer', 'Remote')}${card(1009876544, 'Nimbus Works', 'Data Engineer', 'Denver, CO')}</ul>`);
    const cards = readCards(doc, 'glassdoor', 'https://www.glassdoor.com/Job/remote-engineer-jobs.htm');
    expect(cards.map((c) => [c.key, c.company, c.title, c.location, c.ageMs])).toEqual([
      ['1009876543', 'Quiet Co', 'Senior Full Stack Engineer', 'Remote', DAY],
      ['1009876544', 'Nimbus Works', 'Data Engineer', 'Denver, CO', DAY],
    ]);
    // Without the marks the lines of the card still say who and where.
    const plain = page(doc.body.innerHTML.replace(/ data-test="[^"]+"/g, ''));
    expect(readCards(plain, 'glassdoor', 'https://www.glassdoor.com/Job/remote-engineer-jobs.htm').map((c) => [c.key, c.company, c.title, c.location])).toEqual([
      ['1009876543', 'Quiet Co', 'Senior Full Stack Engineer', 'Remote'],
      ['1009876544', 'Nimbus Works', 'Data Engineer', 'Denver, CO'],
    ]);
  });
  it('LinkedIn: the number in the job link, title first', () => {
    const card = (id: string, title: string, company: string, place: string, slug = '') => `
      <li data-occludable-job-id="${id}"><div data-job-id="${id}"><a href="/jobs/view/${slug}${id}/?refId=abc">${title}</a>
        <div><span>${company}</span></div><div><span>${place}</span></div><span>Promoted</span><span>Easy Apply</span><time>2 hours ago</time></div></li>`;
    const doc = page(`<ul>${card('4012345678', 'Senior Full Stack Engineer', 'Quiet Co', 'United States (Remote)')}${card('4012345679', 'Data Engineer', 'Nimbus Works', 'Denver, CO (Hybrid)', 'data-engineer-at-nimbus-works-')}</ul>`);
    expect(readCards(doc, 'linkedin', 'https://www.linkedin.com/jobs/search/?keywords=engineer')).toEqual([
      { key: '4012345678', title: 'Senior Full Stack Engineer', company: 'Quiet Co', url: 'https://www.linkedin.com/jobs/view/4012345678/', location: 'United States (Remote)', remote: true, ageMs: 2 * HOUR },
      { key: '4012345679', title: 'Data Engineer', company: 'Nimbus Works', url: 'https://www.linkedin.com/jobs/view/4012345679/', location: 'Denver, CO (Hybrid)', ageMs: 2 * HOUR },
    ]);
  });
  it('HiringCafe: no marks known at all, only the job links and the lines around them', () => {
    const card = (id: string, title: string, company: string, place: string) => `<div class="c"><a href="/viewjob/${id}"><span>${title}</span></a><span>${company}</span><span>${place}</span><span>2d</span><span>$140k-$170k/yr</span></div>`;
    const doc = page(`<div>${card('k3x9q2mzp1', 'Senior Full Stack Engineer', 'Quiet Co', 'Remote')}${card('k3x9q2mzp2', 'Data Engineer', 'Nimbus Works', 'Denver, CO')}</div>`);
    expect(readCards(doc, 'hiringcafe', 'https://hiring.cafe/')).toEqual([
      { key: 'k3x9q2mzp1', title: 'Senior Full Stack Engineer', company: 'Quiet Co', url: 'https://hiring.cafe/viewjob/k3x9q2mzp1', location: 'Remote', remote: true, ageMs: 2 * DAY },
      { key: 'k3x9q2mzp2', title: 'Data Engineer', company: 'Nimbus Works', url: 'https://hiring.cafe/viewjob/k3x9q2mzp2', location: 'Denver, CO', ageMs: 2 * DAY },
    ]);
  });
});

describe('a page that is not a list of jobs', () => {
  const list = page(builtinCard(1234567, 'Quiet Co', 'Engineer'));
  it('sees a check for robots by its title, its frame or its form, on any site', () => {
    expect(pageWall(page('<p>Checking your browser</p>', 'Just a moment...'), 'https://builtin.com/jobs', 'builtin')).toBe('check');
    expect(pageWall(page('<p>Sorry</p>', 'Attention Required! | Cloudflare'), 'https://hiring.cafe/', 'hiringcafe')).toBe('check');
    expect(pageWall(page('<iframe src="https://challenges.example.com/turnstile/v0/x"></iframe>'), 'https://www.indeed.com/jobs?q=x', 'indeed')).toBe('check');
    expect(pageWall(page('<form id="challenge-form"></form>'), 'https://www.glassdoor.com/Job/x.htm', 'glassdoor')).toBe('check');
    expect(pageWall(page('<div class="g-recaptcha"></div>', 'Security Verification'), 'https://www.linkedin.com/jobs/search/', 'linkedin')).toBe('check');
  });
  it('sees a sign-in wall by where the site sent the person', () => {
    expect(pageWall(page('<form><input name="session_key"></form>', 'Sign in'), 'https://www.linkedin.com/authwall?trk=x&sessionRedirect=y', 'linkedin')).toBe('sign-in');
    expect(pageWall(page('<form></form>', 'Sign in'), 'https://www.glassdoor.com/profile/login_input.htm', 'glassdoor')).toBe('sign-in');
  });
  it('takes an ordinary list for what it is', () => {
    expect(pageWall(list, 'https://builtin.com/jobs', 'builtin')).toBeUndefined();
    expect(pageWall(page('<h1>Access to jobs for everyone</h1>', 'Remote jobs'), 'https://www.linkedin.com/jobs/search/', 'linkedin')).toBeUndefined();
  });
});

describe('what a page hands over is checked before use', () => {
  const good = { key: '4455667', title: ' Senior  Engineer ', company: 'Quiet Co', url: 'https://builtin.com/job/senior-engineer/4455667', location: 'Remote', remote: true, ageMs: HOUR, description: 'Text' };
  it('takes a proper card, tidied', () => {
    expect(cleanCards([good], 'builtin')).toEqual([{ ...good, title: 'Senior Engineer' }]);
  });
  it('drops what is no card, a card of another site, and a second card with the same key', () => {
    const got = cleanCards(
      [
        null,
        'text',
        { ...good, key: '' },
        { ...good, key: 'a b c d' },
        { ...good, key: 'x'.repeat(41) },
        { ...good, key: '1111111', title: '' },
        { ...good, key: '2222222', company: 7 },
        { ...good, key: '3333333', url: 'https://example.com/job/x/3333333' },
        { ...good, key: '4444444', url: 'javascript:alert(1)' },
        { ...good, key: '5555555', url: 'http://builtin.com/job/x/5555555' },
        good,
        { ...good, title: 'The same again' },
        { ...good, key: '6666666', url: 'https://www.builtin.com/job/x/6666666', ageMs: -5, remote: 'yes', location: 9, extra: 'ignored' },
      ],
      'builtin',
    );
    expect(got.map((c) => c.key)).toEqual(['4455667', '6666666']);
    expect(got[1]).toEqual({ key: '6666666', title: 'Senior Engineer', company: 'Quiet Co', url: 'https://www.builtin.com/job/x/6666666', description: 'Text' });
    expect(cleanCards('not a list', 'builtin')).toEqual([]);
    expect(cleanCards(undefined, 'builtin')).toEqual([]);
  });
  it('takes no more than one list at a time, and cuts what is too long', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ ...good, key: `k${100000 + i}`, title: 'T'.repeat(900) }));
    const got = cleanCards(many, 'builtin');
    expect(got).toHaveLength(CARDS_MAX);
    expect(got[0].title).toHaveLength(200);
  });
});

describe('a card as a job-site item', () => {
  const NOW = Date.UTC(2026, 11, 9, 12);
  it('dates it from its age, and keeps a card without an age undated', () => {
    expect(cardItem({ key: 'k1', title: 'Engineer', company: 'Quiet Co', url: 'https://builtin.com/job/e/1234567', location: 'Remote', remote: true, ageMs: 3 * HOUR }, NOW)).toEqual({ key: 'k1', title: 'Engineer', company: 'Quiet Co', url: 'https://builtin.com/job/e/1234567', location: 'Remote', remote: true, postedAt: NOW - 3 * HOUR });
    expect(cardItem({ key: 'k1', title: 'Engineer', company: 'Quiet Co', url: 'https://builtin.com/job/e/1234567' }, NOW)).toEqual({ key: 'k1', title: 'Engineer', company: 'Quiet Co', url: 'https://builtin.com/job/e/1234567' });
  });
  it('calls a card old only when it says so', () => {
    expect(tooOld({ ageMs: 31 * DAY }, 30)).toBe(true);
    expect(tooOld({ ageMs: 29 * DAY }, 30)).toBe(false);
    expect(tooOld({}, 30)).toBe(false);
  });
});

describe('the line beside a reader\'s switch', () => {
  const NOW = Date.UTC(2026, 11, 9, 12);
  const day = new Date(NOW).toISOString().slice(0, 10);
  it('says what state it is in and what to do', () => {
    expect(readerLine('Built In', false, false, {}, undefined, NOW)).toBe('Off.');
    expect(readerLine('Built In', true, false, {}, undefined, NOW)).toBe('Chrome does not allow Sobot to read Built In any more. Switch it off and on again to allow it.');
    expect(readerLine('Built In', true, true, {}, undefined, NOW)).toBe('Switched on. Open a list of jobs on Built In: Sobot reads the cards you see.');
    expect(readerLine('Built In', true, true, { at: NOW - 5 * MIN }, undefined, NOW)).toBe('Last looked 5 min ago. Nothing new today.');
  });
  it('says what the cards brought today', () => {
    const stat = { at: NOW, day, today: { cards: 12, learned: 0, nudged: 2, kept: 3 }, all: { cards: 12, learned: 0, nudged: 2, kept: 3 } };
    expect(readerLine('Built In', true, true, { at: NOW - 2 * HOUR }, stat, NOW)).toBe('Last looked 2 h ago. Today: 12 new job cards, 2 boards read early, 3 jobs kept.');
  });
  it('says what stood in the way on the last page, until a list is read again', () => {
    expect(readerLine('HiringCafe', true, true, { at: NOW - HOUR, wall: 'check', wallAt: NOW - MIN }, undefined, NOW)).toBe('The last HiringCafe page you opened showed a check for robots. Sobot read nothing there: such a check is yours to answer.');
    expect(readerLine('LinkedIn', true, true, { wall: 'sign-in', wallAt: NOW - MIN }, undefined, NOW)).toBe('The last LinkedIn page you opened asked you to sign in, so nothing was read there.');
    expect(readerLine('LinkedIn', true, true, { at: NOW - MIN, wall: 'sign-in', wallAt: NOW - HOUR }, undefined, NOW)).toBe('Last looked 1 min ago. Nothing new today.');
  });
});
