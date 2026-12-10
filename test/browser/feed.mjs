// The job feed in the built extension, against stand-in company boards. Nothing leaves the machine: every board host,
// the public list of boards and the AI are answered here, and any other address the extension asks for is refused and fails the run.
// Time is driven, not waited for: rounds are started with "feed.tick", and a board is made due by moving its time back in storage.
// No form is filled or submitted and no email is sent. Optional argument: a folder for screenshots of the Jobs and Companies pages.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BOARD_HOSTS, PAGE_HOSTS } from './standins.mjs';

const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });
const t0 = Date.now();
const at = () => `${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s`;
const say = (s) => console.log(`[${at()}] ${s}`);
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !extra ? '' : `  ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`}`);
  if (!ok) fail++;
};

const DAY = 86_400_000;
const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const THIS_YEAR = new Date().getFullYear();
/** The pace the test runs at ("fast"), start of one request to the start of the next. Workable's list is the only Workable request here. */
const GAP = { 'boards-api.greenhouse.io': 1200, 'api.lever.co': 1200, 'api.ashbyhq.com': 2000, 'apply.workable.com': 10_000, 'api.smartrecruiters.com': 1200, 'youngrc.recruitee.com': 1200, 'api.gem.com': 1200, 'api.rippling.com': 1200, 'youngtt.teamtailor.com': 1200, 'youngpe.jobs.personio.com': 1200, 'youngwd.wd5.myworkdayjobs.com': 2000 };

// ---- the stand-in boards ----------------------------------------------------------------------------------------------
// Greenhouse: a light list without text, and one address per posting with its text.
const ghJob = (board, company, id, title, place, ageMs) => ({ id, title, absolute_url: `https://job-boards.greenhouse.io/${board}/jobs/${id}`, location: { name: place }, first_published: iso(Date.now() - ageMs), updated_at: iso(Date.now()), company_name: company });
const acmeAll = {
  201: ghJob('acme', 'Acme', 201, 'Senior Full Stack Engineer', 'Remote - US', 3 * DAY),
  202: ghJob('acme', 'Acme', 202, 'Full Stack Engineer', 'United States', 2 * DAY),
  203: ghJob('acme', 'Acme', 203, 'Account Executive', 'Remote - US', 2 * DAY),
  204: ghJob('acme', 'Acme', 204, 'Founding Full Stack Engineer', 'Remote - US', 20 * MIN),
  205: ghJob('acme', 'Acme', 205, 'Full Stack Engineer II', 'Remote - US', 20 * MIN),
  206: ghJob('acme', 'Acme', 206, 'Senior Full Stack Developer', 'Remote - US', 20 * MIN),
};
const ghText = {
  201: '<p>Acme makes scheduling software for bike shops. Remote within the United States.</p><ul><li>TypeScript, React, Node.js</li></ul>',
  202: '<p>This is a fully remote role, open to candidates anywhere in the United States. You will build our billing product in React and Node.js.</p>',
  203: '<p>Sell our product to bike shops. Remote within the United States.</p>',
  555: '<p>New Co is a small team, fully remote in the United States. React, Node.js and PostgreSQL.</p>',
};
const ghDefault = '<p>Fully remote in the United States. React and Node.js.</p>';
const big = Array.from({ length: 80 }, (_, i) => ghJob('bigco', 'Big Co', 9000 + i, `Full Stack Engineer ${i + 1}`, 'Remote - US', 2 * DAY));
const newco = [ghJob('newco', 'New Co', 555, 'Full Stack Engineer', 'Remote - US', 1 * DAY)];
// Lever: the list carries the text.
const uuid = (n) => `5ac21346-8e0c-4494-8e7a-${String(n).padStart(12, '0')}`;
const lv = (token, n, title, ageMs, o = {}) => ({ id: uuid(n), text: title, hostedUrl: `https://jobs.lever.co/${token}/${uuid(n)}`, applyUrl: `https://jobs.lever.co/${token}/${uuid(n)}/apply`, createdAt: Date.now() - ageMs, workplaceType: 'remote', categories: { location: 'Remote - United States', team: 'Engineering', commitment: 'Full-time' }, descriptionPlain: 'Young Co builds booking software for small gyms. We are a team of nine, all remote in the United States. '.repeat(3), ...o });
const youngAll = {
  1: lv('youngco', 1, 'Senior Full Stack Engineer', 2 * DAY),
  2: lv('youngco', 2, 'Staff Full Stack Engineer', 2 * DAY, { workplaceType: 'hybrid', categories: { location: 'New York, NY' }, descriptionPlain: 'Hybrid: three days a week in our New York office. '.repeat(3) }),
  3: lv('youngco', 3, 'Full Stack Engineer', 10 * MIN),
};
// Ashby: one remote AI engineer whose workplace type is empty and whose place says Remote, one on site.
const ashbyJob = (board, id, title, location, workplaceType, ageMs) => ({ id, title, location, workplaceType, isListed: true, publishedAt: iso(Date.now() - ageMs), jobUrl: `https://jobs.ashbyhq.com/${board}/${id}`, applyUrl: `https://jobs.ashbyhq.com/${board}/${id}/application`, descriptionPlain: 'We build tools that help clinics answer patient questions with language models. Python, TypeScript, React.' });
// Workable.
const wkJob = (token, code, title) => ({ shortcode: code, title, telecommuting: true, country: 'United States', published_on: iso(Date.now() - DAY).slice(0, 10), url: `https://apply.workable.com/${token}/j/${code}/`, description: '<p>Fully remote in the United States. React and Node.js.</p>' });

const board = {
  acme: [201, 202, 203],
  acmeMode: 'ok', // 'ok' | '500' | 'broken'
  young: [1, 2],
  wk: 'ok',
  throttle: true, // slowco answers 429
  slow: {}, // detail ids answered slowly (the worker is stopped while one is on its way)
  sr: {}, // SmartRecruiters companies, newest posting first (filled below)
  srFail: undefined, // the page that starts at this offset does not come
};
// Recruitee (each company on its own host) and Gem: the whole list with its text in one answer.
const rcOffer = (slug, title, o = {}) => ({ id: slug.length, slug, title, status: 'published', company_name: 'Young RC', location: 'Austin, Texas, United States', remote: true, hybrid: false, on_site: false, department: 'Engineering', description: '<p>Fully remote in the United States. You will build the billing API in React and Node.js.</p>', requirements: '<ul><li>TypeScript</li></ul>', salary: { min: null, max: null, period: null, currency: null }, careers_url: `https://youngrc.recruitee.com/o/${slug}`, careers_apply_url: `https://youngrc.recruitee.com/o/${slug}/c/new`, published_at: iso(Date.now() - DAY).replace('T', ' ').replace(/\.\d+Z$/, ' UTC'), ...o });
const rcOffers = [rcOffer('senior-full-stack-engineer', 'Senior Full Stack Engineer'), rcOffer('office-manager', 'Office Manager', { remote: false, on_site: true })];
const GEM_ID = 'am9icG9zdDq8eyEoxWtqrxn_tFsQLKau';
const gemPost = (id, title, o = {}) => ({ id, title, absolute_url: `https://jobs.gem.com/younggem/${id}`, content: '<div>Fully remote in the United States. You will build the billing API in React and Node.js.</div>', content_plain: 'Fully remote in the United States. You will build the billing API in React and Node.js.', first_published_at: iso(Date.now() - DAY), departments: [{ name: 'Engineering' }], location: { name: 'United States - Remote' }, location_type: 'remote', offices: [{ name: 'Remote - US' }], ...o });
const gemPosts = [gemPost(GEM_ID, 'Senior Full Stack Engineer'), gemPost('b2ZmaWNlbWFuYWdlcg', 'Office Manager', { location_type: 'in_office', location: { name: 'United States' }, offices: [{ name: 'San Francisco (On-Site)' }] })];
// Workday: each company on its own host, asked with POST, 20 at a time, newest first, dates as words, no text in the list.
const wdId = (k) => `Posting-${k}_R${1000 + k}`;
const wdJob = (k, title, postedOn) => ({ id: wdId(k), title, externalPath: `/job/Remote---Texas/${wdId(k)}`, locationsText: 'Remote - Texas', postedOn, remoteType: 'Remote', bulletFields: [`R${1000 + k}`] });
board.wd = Array.from({ length: 45 }, (_, k) => wdJob(k, k === 3 ? 'Senior Full Stack Engineer' : 'Warehouse Associate ' + k, k < 2 ? 'Posted Today' : `Posted ${k} Days Ago`));
// SmartRecruiters: a list in pages of a hundred, newest first, without text; one address per posting with its text.
const srId = (k) => String(744000000000000 + k);
const srName = { PagedCo: 'Paged Co', HugeCo: 'Huge Co', ListedCo: 'Listed Co' };
const srJob = (co, k, title, ageMs) => ({ id: srId(k), name: title, company: { identifier: co, name: srName[co] }, releasedDate: iso(Date.now() - ageMs), location: { city: 'Austin', region: 'TX', country: 'us', remote: true, hybrid: false, fullLocation: 'Austin, TX, United States' }, department: { id: '1', label: 'Engineering' } });
// Posting k of n is k hours old, so the list is newest first. One fits Ada; it is on the second page.
const srBoard = (co, count, fits) => Array.from({ length: count }, (_, k) => srJob(co, k, k === fits ? 'Senior Full Stack Engineer' : 'Warehouse Associate ' + k, (k + 2) * 3_600_000));
board.sr = { PagedCo: srBoard('PagedCo', 230, 150), HugeCo: srBoard('HugeCo', 700, -1), ListedCo: srBoard('ListedCo', 230, -1) };
// Rippling: one row per place a job is open in, no text and no date in the list; both come with the single posting.
const RIP_ID = '5f0a1c2e-1111-4222-8333-444455556666';
const RIP_OTHER = '5f0a1c2e-1111-4222-8333-444455557777';
const ripRow = (uuid, name, place) => ({ uuid, name, department: { id: 'Engineering', label: 'Engineering' }, url: `https://ats.rippling.com/youngrip/jobs/${uuid}`, workLocation: { label: place, id: place } });
const ripRows = [ripRow(RIP_ID, 'Senior Full Stack Engineer', 'Remote (United States)'), ripRow(RIP_ID, 'Senior Full Stack Engineer', 'Austin, TX'), ripRow(RIP_OTHER, 'Office Manager', 'Austin, TX')];
const ripOne = { uuid: RIP_ID, name: 'Senior Full Stack Engineer', description: { company: '<p>Young Rip makes payroll simple.</p>', role: '<p>Fully remote in the United States. You will build the billing API in React and Node.js.</p>' }, workLocations: ['Remote (United States)', 'Austin, TX'], department: { name: 'Engineering' }, createdOn: new Date(Date.now() - 2 * 3_600_000).toISOString(), url: `https://ats.rippling.com/youngrip/jobs/${RIP_ID}`, companyName: 'Young Rip' };
// Teamtailor: an RSS feed on each company's own host, a hundred postings at a time, newest first, without a count.
const ttItem = (k, title, remote) =>
  `<item><title>${title}</title><description>&lt;p&gt;Fully remote in the United States. You will build the billing API in React and Node.js.&lt;/p&gt;</description><pubDate>${new Date(Date.now() - (k + 2) * 3_600_000).toUTCString()}</pubDate>` +
  `<link>https://youngtt.teamtailor.com/jobs/${8800000 + k}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}</link><remoteStatus>${remote}</remoteStatus><guid>guid-${k}</guid>` +
  `<tt:locations><tt:location><tt:name>Austin</tt:name><tt:city>Austin</tt:city><tt:country>United States</tt:country></tt:location></tt:locations><tt:department>Engineering</tt:department><tt:division/></item>`;
const ttFeed = (name, items) => `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:tt="https://teamtailor.com/locations"><channel><title>${name}</title><description>Current job openings</description><link>https://example.com/jobs</link>${items.join('')}</channel></rss>`;
// Young TT has 130 postings. The one that fits Ada is on the second page.
const TT_FIT = 120;
board.tt = Array.from({ length: 130 }, (_, k) => ttItem(k, k === TT_FIT ? 'Senior Full Stack Engineer' : 'Warehouse Associate ' + k, k === TT_FIT ? 'fully' : 'onsite'));
// Personio: every position of a company in one XML answer, with its text where the company wrote it in the language asked for.
const pePosition = (id, name, office, text) =>
  `<position><id>${id}</id><subcompany>Young PE GmbH &amp; Co. KG</subcompany><office>${office}</office><department>Engineering</department><name>${name}</name>` +
  (text ? `<jobDescriptions><jobDescription><name>What you&#039;ll do</name><value><![CDATA[<p>${text}</p>]]></value></jobDescription></jobDescriptions>` : '') +
  `<employmentType>permanent</employmentType><schedule>full-time</schedule><createdAt>${new Date(Date.now() - 3 * 3_600_000).toISOString().replace(/\.\d+Z$/, '+00:00')}</createdAt><applyUrl>https://youngpe.jobs.personio.com/job/${id}</applyUrl></position>`;
const peList = (positions) => `<?xml version="1.0" encoding="UTF-8"?>\n\n<workzag-jobs>\n${positions.join('\n')}\n</workzag-jobs>\n`;
const PE_ID = '2919711';
const pePositions = [pePosition(PE_ID, 'Senior Full Stack Engineer (d/f/m)', 'Remote (United States)', 'Fully remote in the United States. You will build the billing API in React and Node.js.'), pePosition('2919712', 'Buchhalter (m/w/d)', 'Berlin', '')];
const csv = {
  greenhouse: 'name,slug,url\n"Acme, Inc.",acmelist,https://job-boards.greenhouse.io/acmelist\nBig Co,bigco,https://job-boards.greenhouse.io/bigco\nBad Name,../secret,https://example.com/\n',
  ashby: 'name,slug,url\nClera,clera,https://jobs.ashbyhq.com/clera\nSmall List Co,smalllist,https://jobs.ashbyhq.com/smalllist\n',
  lever: 'name,slug,url\nQuiet Co,quietco,https://jobs.lever.co/quietco\n',
  smartrecruiters: 'name,slug,url\nQuiet SR Co,QuietSR,https://careers.smartrecruiters.com/QuietSR\n', // a second board is added to it in part 18
  recruitee: 'name,slug,url\nQuiet RC,quietrc,https://quietrc.recruitee.com\n',
  gem: 'name,slug,url\nQuiet Gem,quietgem,https://jobs.gem.com/quietgem\n',
  rippling: 'name,slug,url\nQuiet Rip,quiet-rip,https://ats.rippling.com/quiet-rip/jobs\n',
  // A company with its own address for its job site is listed by that address: it names no board.
  teamtailor: 'name,slug,url\nQuiet TT,quiettt,https://quiettt.teamtailor.com\nOwn Site Co,https://jobs.example.com,https://jobs.example.com\n',
  personio: 'name,slug,url\nQuiet PE,quietpe,https://quietpe.jobs.personio.com\n',
};

const json = (body, extra = {}) => ({ status: 200, type: 'application/json', body: JSON.stringify(body), ...extra });
/** What a board host answers for this address. Nothing named here does not exist (404), as on the real sites. */
function answer(u, headers, method = 'GET', sent = undefined) {
  const p = u.pathname;
  if (u.host === 'boards-api.greenhouse.io') {
    let m = p.match(/^\/v1\/boards\/acme\/jobs(?:\/(\d+))?$/);
    if (m) {
      if (m[1]) {
        const j = acmeAll[m[1]];
        return board.acme.includes(Number(m[1])) ? json({ ...j, content: ghText[m[1]] ?? ghDefault, departments: [{ name: 'Engineering' }] }, board.slow[m[1]] ? { delay: board.slow[m[1]] } : {}) : { status: 404 };
      }
      if (board.acmeMode === '500') return { status: 500, type: 'text/plain', body: 'Internal Server Error' };
      if (board.acmeMode === 'broken') return json({});
      return json({ jobs: board.acme.map((id) => acmeAll[id]) });
    }
    if (/^\/v1\/boards\/bigco\/jobs$/.test(p)) return json({ jobs: big });
    if (/^\/v1\/boards\/acmelist\/jobs$/.test(p)) return json({ jobs: [] });
    m = p.match(/^\/v1\/boards\/newco\/jobs(?:\/(\d+))?$/);
    if (m) return m[1] ? json({ ...newco.find((j) => String(j.id) === m[1]), content: ghText[m[1]] ?? ghDefault }) : json({ jobs: newco });
    return { status: 404 };
  }
  if (u.host === 'api.lever.co') {
    if (p === '/v0/postings/youngco') {
      const list = board.young.map((n) => youngAll[n]);
      const etag = `"lv-${board.young.join('.')}"`;
      if (headers['if-none-match'] === etag) return { status: 304, headers: { ETag: etag } };
      return json(list, { headers: { ETag: etag } });
    }
    if (p === '/v0/postings/quietco') return json([]);
    return { status: 404 };
  }
  if (u.host === 'api.ashbyhq.com') {
    if (p === '/posting-api/job-board/brightside') return json({ jobs: [ashbyJob('brightside', 'b1', 'AI Engineer', 'Remote', null, DAY), ashbyJob('brightside', 'b2', 'Senior AI Engineer', 'San Francisco, CA', 'OnSite', DAY)] });
    if (p === '/posting-api/job-board/smalllist') return json({ jobs: [ashbyJob('smalllist', 's1', 'AI Engineer', 'Remote - US', 'Remote', DAY)] });
    if (p === '/posting-api/job-board/slowco') return board.throttle ? { status: 429, type: 'text/plain', body: 'Too Many Requests' } : json({ jobs: [] });
    return { status: 404 };
  }
  if (u.host === 'apply.workable.com') {
    if (p === '/api/v1/widget/accounts/smallco') return board.wk === 'ok' ? json({ name: 'Small Co', jobs: [wkJob('smallco', 'AB12CD34', 'Full Stack Engineer')] }) : { status: 404 };
    if (p === '/api/v1/widget/accounts/robotco') return { status: 200, type: 'text/html', body: '<!doctype html><html><head><title>Just a moment...</title></head><body>Checking your browser before accessing the site.</body></html>' };
    return { status: 404 };
  }
  if (u.host === 'api.smartrecruiters.com') {
    const m = p.match(/^\/v1\/companies\/([^/]+)\/postings(?:\/(\d+))?$/);
    const all = m && board.sr[m[1]];
    // As the real site: a company it does not know is a company without jobs.
    if (!all) return json({ offset: 0, limit: 100, totalFound: 0, content: [] });
    if (m[2]) {
      const one = all.find((j) => j.id === m[2]);
      return one ? json({ ...one, jobAd: { sections: { jobDescription: { title: 'Job Description', text: '<p>Fully remote in the United States. React and Node.js.</p>' }, companyDescription: { title: 'Company Description', text: '<p>A made-up company.</p>' } } } }) : { status: 404 };
    }
    const from = Number(u.searchParams.get('offset') ?? 0);
    const limit = Number(u.searchParams.get('limit') ?? 100);
    if (board.srFail === from) return { status: 500, type: 'text/plain', body: 'Internal Server Error' };
    return json({ offset: from, limit, totalFound: all.length, content: all.slice(from, from + limit) });
  }
  if (u.host.endsWith('.recruitee.com')) {
    if (p !== '/api/offers/') return { status: 404, body: JSON.stringify({ error: 'Not Found' }) };
    if (u.host === 'youngrc.recruitee.com') return json({ offers: rcOffers });
    if (u.host === 'quietrc.recruitee.com') return json({ offers: [] });
    return { status: 404, body: JSON.stringify({ error: 'Not Found' }) };
  }
  if (u.host.endsWith('.myworkdayjobs.com')) {
    // A company that closed its job site answers in Workday's own words.
    if (u.host === 'closedco.wd5.myworkdayjobs.com') return { status: 403, type: 'application/json;charset=ISO-8859-1', body: JSON.stringify({ errorCode: 'S22', httpStatus: 403, message: 'permission denied' }) };
    if (u.host !== 'youngwd.wd5.myworkdayjobs.com') return { status: 404, body: '{}' };
    if (p === '/wday/cxs/youngwd/careers/jobs') {
      if (method !== 'POST') return { status: 405, type: 'text/plain', body: 'Method Not Allowed' };
      const from = sent?.offset ?? 0;
      return json({ total: board.wd.length, jobPostings: board.wd.slice(from, from + (sent?.limit ?? 20)).map(({ id, ...row }) => row), facets: [], userAuthenticated: false });
    }
    const m = p.match(/^\/wday\/cxs\/youngwd\/careers\/job\/([^/]+)$/);
    const one = m && board.wd.find((j) => j.id === decodeURIComponent(m[1]));
    return one ? json({ jobPostingInfo: { id: 'x', title: one.title, jobDescription: '<p>Fully remote in the United States. You will build the billing API in React and Node.js.</p>', location: one.locationsText, postedOn: one.postedOn, startDate: iso(Date.now() - DAY).slice(0, 10), jobPostingId: one.id, remoteType: one.remoteType, externalUrl: `https://youngwd.wd5.myworkdayjobs.com/Careers${one.externalPath}` }, hiringOrganization: { name: 'Young WD Inc.' } }) : { status: 404, body: '{}' };
  }
  if (u.host === 'api.gem.com') {
    if (p === '/job_board/v0/younggem/job_posts/') return json(gemPosts);
    if (p === '/job_board/v0/quietgem/job_posts/') return json([]);
    return { status: 404, body: JSON.stringify({ code: 404, message: 'Job board with vanity URL path not found' }) };
  }
  if (u.host === 'api.rippling.com') {
    if (p === '/platform/api/ats/v1/board/youngrip/jobs') return json(ripRows);
    if (p === `/platform/api/ats/v1/board/youngrip/jobs/${RIP_ID}`) return json(ripOne);
    if (p === '/platform/api/ats/v1/board/quiet-rip/jobs') return json([]);
    return { status: 404, type: 'application/json', body: JSON.stringify({ error_code: 'RESOURCE_NOT_FOUND', message: 'Job Board not found', resource: null }) };
  }
  if (u.host.endsWith('.teamtailor.com')) {
    // A company the site does not know gets the site's own "not found" page.
    const notFound = { status: 404, type: 'text/html', body: '<!doctype html><title>Page not found</title>' };
    if (p !== '/jobs.rss') return notFound;
    const rss = (body, tag) => (headers['if-none-match'] === tag ? { status: 304, headers: { ETag: tag } } : { status: 200, type: 'application/rss+xml; charset=utf-8', body, headers: { ETag: tag } });
    if (u.host === 'quiettt.teamtailor.com') return rss(ttFeed('Quiet TT', []), 'W/"tt-quiet"');
    if (u.host !== 'youngtt.teamtailor.com') return notFound;
    const from = Number(u.searchParams.get('offset') ?? 0);
    const size = Number(u.searchParams.get('per_page') ?? 100);
    return rss(ttFeed('Young TT', board.tt.slice(from, from + size)), `W/"tt-${board.tt.length}-${from}"`);
  }
  if (u.host.endsWith('.jobs.personio.com')) {
    const notFound = { status: 404, type: 'text/html', body: '<!doctype html><title>Not found</title>' };
    if (p !== '/xml') return notFound;
    const xml = (body, tag) => (headers['if-none-match'] === tag ? { status: 304, headers: { ETag: tag } } : { status: 200, type: 'text/xml', body, headers: { ETag: tag } });
    if (u.host === 'quietpe.jobs.personio.com') return xml(peList([]), '"pe-quiet"');
    if (u.host === 'youngpe.jobs.personio.com') return xml(peList(pePositions), '"pe-young"');
    return notFound;
  }
  if (u.host === 'storage.stapply.ai') {
    const m = p.match(/^\/jobs\/v1\/(greenhouse|ashby|lever|smartrecruiters|recruitee|gem|rippling|teamtailor|personio)\/companies\.csv$/);
    return m ? { status: 200, type: 'text/csv', body: csv[m[1]] } : { status: 404 };
  }
  return { status: 404 };
}

// ---- browser ----------------------------------------------------------------------------------------------------------
const ext = path.resolve(process.env.SOBOT_OUT || 'dist');
const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'sobot-feed-')), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1400, height: 1000 },
  // No host name resolves: a request that gets past the routes below fails instead of leaving the machine.
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--host-resolver-rules=MAP * ~NOTFOUND'],
});
// Added first, so every route below wins over it: any other web address is refused and written down.
const outside = [];
await ctx.route('**/*', (r) => {
  const url = r.request().url();
  if (!/^https?:/.test(url)) return r.continue();
  outside.push(url);
  return r.abort('blockedbyclient');
});
/** Requests for the public list of YC companies and for board pages (where a logo is read), and the pictures the dashboard loaded. */
const pagesAsked = [];
/** The companies the stand-in YC list names besides its made-up hundred. */
let ycNames = [];
for (const host of PAGE_HOSTS) {
  await ctx.route(`https://${host}/**`, (r) => {
    const u = new URL(r.request().url());
    pagesAsked.push(`${u.host}${u.pathname}`);
    if (host === 'yc-oss.github.io') {
      const made = Array.from({ length: 120 }, (_, i) => ({ name: `Madeup Startup ${i}`, website: `https://madeup${i}.example`, team_size: 5 + i, batch: 'Winter 2024', status: 'Active' }));
      const named = ycNames.map((name) => ({ name, website: 'https://listed.example', small_logo_thumb_url: 'https://cdn.example.com/yc/listed.png', team_size: 12, batch: 'Summer 2024', status: 'Active', one_liner: 'A made-up company' }));
      return r.fulfill({ status: 200, contentType: 'application/json', headers: { etag: '"yc-1"' }, body: JSON.stringify([...made, ...named]) });
    }
    return r.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><head><meta property="og:image" content="https://cdn.example.com/logos${u.pathname}.png"></head><title>stand-in</title>` });
  });
}
await ctx.route('https://cdn.example.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') }));
/** Every request to a board host or the public list: when it came, when it was answered, what was sent back. */
const asked = [];
/** Application forms that were opened: there must be none. */
const forms = [];
for (const host of BOARD_HOSTS) {
  await ctx.route(`https://${host}/**`, async (r) => {
    const req = r.request();
    const u = new URL(req.url());
    const headers = await req.allHeaders();
    // apply.workable.com is also where Workable's forms are: a form must never be opened by this test.
    if (u.host === 'apply.workable.com' && !u.pathname.startsWith('/api/')) {
      forms.push(req.url());
      return r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>stand-in</title>' });
    }
    const sent = req.method() === 'POST' ? req.postDataJSON() : undefined;
    const got = answer(u, headers, req.method(), sent);
    const rec = { t: Date.now(), method: req.method(), sent, host: u.host, path: u.pathname, url: req.url(), status: got.status, inm: headers['if-none-match'], cookie: headers.cookie };
    asked.push(rec);
    // Every answer takes a moment, so two requests to one site at the same time would overlap here.
    await new Promise((res) => setTimeout(res, got.delay ?? 100));
    rec.done = Date.now();
    await r.fulfill({ status: got.status, contentType: got.type ?? 'application/json', headers: got.headers ?? {}, body: got.body ?? '' }).catch(() => (rec.lost = true));
  });
}
// The AI: a fit score after a short wait, counted. Nothing else is expected to be asked of it.
const ai = [];
await ctx.route('https://api.openai.com/**', async (r) => {
  const body = JSON.parse(r.request().postData() ?? '{}');
  const name = body.response_format?.json_schema?.name ?? 'text';
  const user = body.messages?.at(-1)?.content ?? '';
  ai.push({ t: Date.now(), name, title: (user.match(/Title: (.*)/) ?? [])[1] });
  await new Promise((res) => setTimeout(res, 2500));
  const content = name === 'score' ? JSON.stringify({ score: 80, reason: 'Meets the stack and level.' }) : 'ok';
  await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content } }] }) }).catch(() => {});
});
// Application forms on the board sites: none may open.
for (const host of ['jobs.lever.co', 'job-boards.greenhouse.io', 'boards.greenhouse.io', 'jobs.ashbyhq.com']) {
  await ctx.route(`https://${host}/**`, (r) => {
    // A company's board page (one path part, asked for by the worker, not opened in a tab) is where its logo is read: that is not a form.
    if (/^\/[^/]+\/?$/.test(new URL(r.request().url()).pathname) && r.request().resourceType() === 'fetch') return r.fallback();
    forms.push(r.request().url());
    return r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>stand-in</title>' });
  });
}

// Inside the worker: how each request was made (cookies, cache, If-None-Match) and the notifications. Set again after a restart.
function stubs() {
  if (globalThis.__feed) return false;
  const F = (globalThis.__feed = { calls: [], notes: [] });
  const real = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input, init = {}) => {
    const url = String(input?.url ?? input);
    const h = init.headers ?? {};
    F.calls.push({ url, at: Date.now(), credentials: init.credentials, cache: init.cache, inm: h['If-None-Match'] ?? (typeof h.get === 'function' ? h.get('If-None-Match') : undefined) });
    return real(input, init);
  };
  // Tabs the extension opens are not caught by the routes of this script: an application form would open on the real site. Written down, and a blank tab instead.
  F.tabs = [];
  const realCreate = chrome.tabs.create.bind(chrome.tabs);
  chrome.tabs.create = (o) => {
    F.tabs.push(o.url);
    return realCreate({ ...o, url: 'about:blank' });
  };
  chrome.notifications.create = (...a) => {
    const o = a.find((x) => x && typeof x === 'object');
    F.notes.push(`${o?.title}: ${o?.message}`);
    a.find((x) => typeof x === 'function')?.();
  };
  return true;
}
const worker = () => ctx.serviceWorkers().at(-1);
const sw0 = worker() ?? (await ctx.waitForEvent('serviceworker'));
const extId = new URL(sw0.url()).host;
let arms = 0;
const calls = [];
const notes = [];
/** Take what the worker wrote down so far, and put the stand-ins in place if the worker is a new one. */
const arm = async () => {
  for (let i = 0; i < 50; i++) {
    const w = worker();
    try {
      if (!w) throw new Error('no worker');
      const got = await w.evaluate(() => {
        const F = globalThis.__feed;
        if (!F) return undefined;
        const r = { calls: F.calls.splice(0), notes: F.notes.splice(0), tabs: F.tabs.splice(0) };
        return r;
      });
      if (got) {
        calls.push(...got.calls);
        notes.push(...got.notes);
        forms.push(...got.tabs.filter((u) => /^https?:/.test(u ?? '')));
      }
      if (await w.evaluate(stubs)) arms++;
      return;
    } catch {
      await new Promise((res) => setTimeout(res, 200));
    }
  }
  throw new Error('the background worker did not come back');
};
await arm();

const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|ERR_BLOCKED_BY_CLIENT/.test(m.text()) && pageErrors.push(m.text()));
await page.goto(`chrome-extension://${extId}/dashboard.html`);
await page.waitForSelector('nav button');
const call = (m) => page.evaluate((x) => chrome.runtime.sendMessage(x), m);
const rows = (store) => page.evaluate((s) => new Promise((res) => { const o = indexedDB.open('sobot'); o.onsuccess = () => { const g = o.result.transaction(s).objectStore(s).getAll(); g.onsuccess = () => res(g.result); }; }), store);
const put = (store, row) => page.evaluate(([s, v]) => new Promise((res) => { const o = indexedDB.open('sobot'); o.onsuccess = () => { const tx = o.result.transaction(s, 'readwrite'); tx.objectStore(s).put(v); tx.oncomplete = () => { new BroadcastChannel('sobot-db').postMessage([s]); res(); }; }; }), [store, row]);
const local = (k) => page.evaluate(async (x) => (await chrome.storage.local.get(x))[x], k);
const setLocal = (o) => page.evaluate((x) => chrome.storage.local.set(x), o);
const settings = async (patch) => setLocal({ settings: { ...((await local('settings')) ?? {}), ...patch } });
const boardRow = async (id) => (await rows('boards')).find((b) => b.id === id);
const due = async (id, patch = {}) => put('boards', { ...(await boardRow(id)), dueAt: 1, ...patch });
const tick = async () => {
  await arm();
  const r = await call({ type: 'feed.tick' });
  if (!r?.ok) say(`  feed.tick did not answer as expected: ${JSON.stringify(r)}`);
  return r?.data;
};
const jobsWith = (jobs, key) => jobs.filter((j) => j.id === key || (j.keys ?? []).includes(key));
const since = (n) => asked.slice(n);
const paths = (n) => since(n).map((a) => `${a.status} ${a.host}${a.path}`);
const run = async () => (await call({ type: 'feed.status' })).data.run;
const goTab = async (tab) => {
  await page.click(`nav button[data-tab="${tab}"]`);
  await page.waitForTimeout(900);
};

// The person: Ada, with a resume and the AI switched on. The feed's timer is off: the test starts every round itself.
await page.evaluate(async () => {
  const base = (await chrome.storage.local.get('profile:default'))['profile:default'] ?? {};
  await chrome.storage.local.set({
    'profile:default': { ...base, id: 'default', firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', resumeText: 'Ada Lovelace. Senior full-stack engineer, 8 years of TypeScript, React, Node.js and PostgreSQL.' },
  });
});
await settings({ feedOn: false, feedPace: 'fast', feedDirectory: false, feedScoresPerDay: 0, aiProvider: 'openai', openaiKey: 'sk-test', autopilot: false });
await page.waitForTimeout(600);
check('0.1 the feed timer is off while the test drives the rounds', !(await worker().evaluate(() => chrome.alarms.get('feed'))));

// ================================================= 1. Follow a company =================================================
say('1. follow a company on Lever');
let n = asked.length;
let r = await call({ type: 'watch.add', input: 'https://jobs.lever.co/youngco' });
let jobs = await rows('jobs');
const L1 = `lever:youngco:${uuid(1)}`;
const j1 = jobsWith(jobs, L1)[0];
check('1.1 the company is followed and its board was read at once', r.ok && (await boardRow('lever:youngco'))?.pinned === true && since(n).length === 1, r.error ?? paths(n));
check('1.2 the fitting posting is a job from a followed company, marked as already open, with the employer\'s date and its kind', j1?.source === 'watchlist' && j1.backlog === true && j1.postedAt === youngAll[1].createdAt && j1.postedKind === 'created' && j1.status === 'new', j1 && { source: j1.source, backlog: j1.backlog, postedAt: j1.postedAt, kind: j1.postedKind });
check('1.3 the hybrid posting is not saved', jobsWith(jobs, `lever:youngco:${uuid(2)}`).length === 0 && jobs.length === 1, jobs.map((j) => j.id));
check('1.4 following made no AI request', ai.length === 0, ai);

// ================================================= 3. Not changed ======================================================
say('3. nothing changed: the site answers "not modified"');
const etag1 = (await boardRow('lever:youngco')).etag;
await due('lever:youngco');
await arm();
let c0 = calls.length;
n = asked.length;
let before = JSON.stringify((await rows('jobs')).map((j) => [j.id, j.status, j.closedAt]));
let run0 = await run();
await tick();
await arm();
const lvCall = calls.slice(c0).find((c) => c.url.includes('/v0/postings/youngco'));
check('3.1 the second round sent the stored marker and got "not modified"', !!etag1 && lvCall?.inm === etag1 && since(n).length === 1 && since(n)[0].status === 304 && since(n)[0].inm === etag1, { etag1, sent: lvCall?.inm, asked: paths(n) });
let run1 = await run();
check('3.2 no job was written and nothing closed', JSON.stringify((await rows('jobs')).map((j) => [j.id, j.status, j.closedAt])) === before && run1.closed === run0.closed && run1.kept === run0.kept);

// ================================================= 4. A new posting ====================================================
say('4. a new posting appears');
board.young = [1, 2, 3];
await due('lever:youngco');
const tA = Date.now();
await tick();
const tB = Date.now();
const j3 = jobsWith(await rows('jobs'), `lever:youngco:${uuid(3)}`)[0];
run1 = await run();
check('4.1 it is a new job that is not marked as already open, found within the round', j3?.status === 'new' && !j3.backlog && j3.discoveredAt >= tA && j3.discoveredAt <= tB, j3 && { backlog: j3.backlog, discoveredAt: j3.discoveredAt - tA });
check('4.2 the day\'s counters say 1 new and 1 kept', run1.fresh === 1 && run1.kept === 1, run1);

// ================================================= 5. Greenhouse ========================================================
say('5. follow a company on Greenhouse, and the other stand-in boards');
n = asked.length;
r = await call({ type: 'watch.add', input: 'https://job-boards.greenhouse.io/acme' });
const gh5 = since(n).filter((a) => a.host === 'boards-api.greenhouse.io');
jobs = await rows('jobs');
check('5.1 the light list was asked once, then only the two engineering postings', r.ok && gh5.filter((a) => a.path === '/v1/boards/acme/jobs').length === 1 && gh5.length === 3 && gh5.some((a) => a.path.endsWith('/jobs/201')) && gh5.some((a) => a.path.endsWith('/jobs/202')) && !gh5.some((a) => a.path.endsWith('/jobs/203')), r.error ?? paths(n));
const j202 = jobsWith(jobs, 'greenhouse:acme:202')[0];
check('5.2 the posting located "United States" whose text says fully remote is saved; the sales role is not', !!jobsWith(jobs, 'greenhouse:acme:201')[0] && j202?.remote === true && /fully remote/.test(j202.description ?? '') && !jobsWith(jobs, 'greenhouse:acme:203').length && r.data?.name === 'Acme');
r = await call({ type: 'watch.add', input: 'https://jobs.ashbyhq.com/brightside' });
jobs = await rows('jobs');
check('5.3 Ashby: the remote AI engineer (no workplace type, "Remote" as its place) is saved, the on-site one is not', r.ok && jobsWith(jobs, 'ashby:brightside:b1').length === 1 && jobsWith(jobs, 'ashby:brightside:b1')[0].remote === true && !jobsWith(jobs, 'ashby:brightside:b2').length, r.error ?? jobs.map((j) => j.id));
r = await call({ type: 'watch.add', input: 'workable:smallco' });
jobs = await rows('jobs');
check('5.4 Workable: the remote posting is saved, under the company\'s name', r.ok && r.data.name === 'Small Co' && jobsWith(jobs, 'workable:smallco:AB12CD34').length === 1, r.error ?? jobs.map((j) => j.id));

// ================================================= 6. Closed needs two reads ===========================================
say('6. a posting is taken down');
board.acme = [201, 203];
await due('greenhouse:acme');
await tick();
let jb = jobsWith(await rows('jobs'), 'greenhouse:acme:202')[0];
check('6.1 missing from one read: the job is unchanged', jb.status === 'new' && !jb.closedAt && (await boardRow('greenhouse:acme')).gone1.includes('202'), { status: jb.status, closedAt: jb.closedAt });
await due('greenhouse:acme');
await tick();
jb = jobsWith(await rows('jobs'), 'greenhouse:acme:202')[0];
check('6.2 missing from the second read: it has the date and, still new, is set aside with the reason', jb.status === 'skipped' && !!jb.closedAt && jb.autoClosed === true && jb.history.at(-1)?.note === 'The company took this posting down', { status: jb.status, note: jb.history.at(-1)?.note });
board.acme = [201, 202, 203];
await due('greenhouse:acme');
await tick();
jb = jobsWith(await rows('jobs'), 'greenhouse:acme:202');
check('6.3 listed again: the same job is new again', jb.length === 1 && jb[0].status === 'new' && !jb[0].closedAt, jb.map((j) => [j.status, j.closedAt]));

// ================================================= 7. A failed read closes nothing =====================================
say('7. reads that fail');
board.acme = [202, 203];
await due('greenhouse:acme');
await tick();
const gone1 = (await boardRow('greenhouse:acme')).gone1;
for (const mode of ['500', 'broken']) {
  board.acmeMode = mode;
  await due('greenhouse:acme');
  const t = Date.now();
  await tick();
  const b = await boardRow('greenhouse:acme');
  const j = jobsWith(await rows('jobs'), 'greenhouse:acme:201')[0];
  check(`7.${mode === '500' ? 1 : 2} an answer of ${mode === '500' ? 'error 500' : '{}'}: nothing closes, the lists stay, the board is tried again later`, j.status === 'new' && !j.closedAt && JSON.stringify(b.gone1) === JSON.stringify(gone1) && gone1.includes('201') && b.fails === (mode === '500' ? 1 : 2) && b.dueAt > t + 3 * MIN && !!b.error, { status: j.status, gone1: b.gone1, fails: b.fails, dueIn: b.dueAt - t, error: b.error });
}
board.acmeMode = 'ok';
board.acme = [201, 202, 203];
await due('greenhouse:acme');
await tick();
let ba = await boardRow('greenhouse:acme');
check('7.3 a good read afterwards: the failures are forgotten and the posting that was missing once is still open', ba.fails === 0 && !ba.error && !ba.gone1.length && jobsWith(await rows('jobs'), 'greenhouse:acme:201')[0].status === 'new', { fails: ba.fails, gone1: ba.gone1 });

// ================================================= 9. A board that is gone =============================================
say('9. boards that do not exist');
n = asked.length;
r = await call({ type: 'watch.add', input: 'https://jobs.lever.co/goneco' });
check('9.1 a followed board that answers 404 on its first read is not kept, and the person is told what to do', !r.ok && /Could not read that board: Lever says this board does not exist/.test(r.error ?? '') && !(await rows('watch')).some((w) => w.token === 'goneco') && !(await boardRow('lever:goneco')) && since(n).length === 1, r.error ?? r);
board.wk = 'gone';
await due('workable:smallco');
await tick();
const wk = await boardRow('workable:smallco');
const wkJobRow = jobsWith(await rows('jobs'), 'workable:smallco:AB12CD34')[0];
check('9.2 a Workable board that answers 404 later is switched off at once, and its unsent job set aside', wk.tier === 'off' && wk.why === 'gone' && wk.dueAt === undefined && wkJobRow.status === 'skipped' && wkJobRow.autoClosed === true, { tier: wk.tier, why: wk.why, job: wkJobRow.status });

// ================================================= 8. A refusal pauses the whole site ==================================
say('8. sites that refuse');
n = asked.length;
r = await call({ type: 'watch.add', input: 'ashby:slowco' });
let ashbyHost = await local('feed:ashby');
check('8.1 the 429 board pauses its site; the company is kept and its row says so', r.ok && ashbyHost?.pausedUntil > Date.now() + 10 * MIN && /429/.test(r.data.lastError ?? '') && since(n).length === 1, r.data?.lastError ?? r.error);
await due('ashby:brightside');
n = asked.length;
await tick();
check('8.2 in the next round no request at all goes to that site', !since(n).some((a) => a.host === 'api.ashbyhq.com'), paths(n));
await goTab('watchlist');
await page.waitForSelector('#feed-paused li[data-site="ashby"]');
const ashbyLine = await page.innerText('#feed-paused li[data-site="ashby"]');
check('8.3 the Companies page says the site is paused, until when and why, without opening anything', /^Ashby: paused until \d\d:\d\d/.test(ashbyLine) && /too many requests/i.test(ashbyLine), ashbyLine);
await arm();
const notesBefore = notes.length;
n = asked.length;
r = await call({ type: 'watch.add', input: 'workable:robotco' });
await arm();
const wkHost = await local('feed:workable');
const told = notes.slice(notesBefore);
check('8.4 a web page in place of the list is a check for robots: the site is paused and the person is told once', r.ok && wkHost?.pausedUntil > Date.now() + 5 * 3600_000 && told.length === 1 && /Sobot paused Workable/.test(told[0]) && since(n).length === 1, { told, until: wkHost?.pausedUntil, lastError: r.data?.lastError ?? r.error });
await due('workable:robotco');
n = asked.length;
await tick();
await arm();
check('8.5 nothing is retried while the pause runs, and nobody is told twice', !since(n).some((a) => a.host === 'apply.workable.com') && notes.length === notesBefore + 1, paths(n));
// The Ashby pause is over and the site answers again, as far as the rest of the test is concerned.
board.throttle = false;
await setLocal({ 'feed:ashby': { ...(await local('feed:ashby')), pausedUntil: Date.now() - 1000, nextAt: 0 } });

// ================================================= 10. One row per posting =============================================
say('10. Jobright brings the same posting, and a new board');
const jrId = (k) => `${k}${'0'.repeat(20)}`.slice(0, 24);
r = await call({ type: 'jobright.detail', job: { id: jrId('aaaa1'), title: 'Senior Full Stack Engineer', company: 'Young Co', location: 'United States', remote: true, url: `https://jobright.ai/jobs/info/${jrId('aaaa1')}`, applyUrl: youngAll[1].applyUrl, description: 'Young Co is hiring a senior full stack engineer.', companyInfo: { size: '11-50', founded: THIS_YEAR - 2 } } });
jobs = await rows('jobs');
check('10.1 a Jobright job whose apply link is the Lever posting already known: still one row for that posting', r.ok && jobsWith(jobs, L1).length === 1 && jobsWith(jobs, L1)[0].id === r.data && jobsWith(jobs, L1)[0].jobrightId === jrId('aaaa1'), r.error ?? jobsWith(jobs, L1).map((j) => j.id));
r = await call({ type: 'jobright.detail', job: { id: jrId('aaaa2'), title: 'Full Stack Engineer', company: 'New Co', location: 'United States', remote: true, url: `https://jobright.ai/jobs/info/${jrId('aaaa2')}`, applyUrl: 'https://job-boards.greenhouse.io/newco/jobs/555', description: 'New Co is hiring.', companyInfo: { size: '11-50', founded: THIS_YEAR - 1 } } });
let nb = await boardRow('greenhouse:newco');
check('10.2 a Jobright job whose link names a new Greenhouse board: Sobot learns the board, never read yet', r.ok && nb?.origin === 'learned' && nb.tier === 'new' && nb.readAt === undefined && nb.dueAt <= Date.now(), nb ?? r.error);
n = asked.length;
await tick();
nb = await boardRow('greenhouse:newco');
const newcoList = since(n).find((a) => a.path === '/v1/boards/newco/jobs');
check('10.3 the next round reads it as a first read, and the posting is still one row', !!newcoList && !newcoList.inm && nb.readAt > 0 && nb.ids.includes('555') && jobsWith(await rows('jobs'), 'greenhouse:newco:555').length === 1, { asked: paths(n), readAt: nb.readAt });

// ================================================= 12. The public list =================================================
say('12. the public list of boards');
await settings({ feedDirectory: true });
await page.waitForTimeout(300);
n = asked.length;
r = await call({ type: 'feed.directory' });
let bs = await rows('boards');
const byId = (id) => bs.find((b) => b.id === id);
const listIds = ['greenhouse:acmelist', 'greenhouse:bigco', 'ashby:smalllist', 'lever:quietco', 'smartrecruiters:quietsr', 'recruitee:quietrc', 'gem:quietgem', 'rippling:quiet-rip', 'teamtailor:quiettt', 'personio:quietpe'];
check('12.1 the lists add their boards as never read and due, with the quoted name that has a comma; the bad name is dropped', r.ok && r.data.added === 11 && listIds.every((id) => byId(id)?.origin === 'directory' && byId(id).tier === 'new' && byId(id).readAt === undefined && byId(id).dueAt <= Date.now()) && byId('greenhouse:acmelist').name === 'Acme, Inc.' && !bs.some((b) => /secret/.test(b.id)) && since(n).filter((a) => a.host === 'storage.stapply.ai').length === Object.keys(csv).length, r.error ?? r.data);
check('12.2 the reposter is parked without a time to be read', byId('ashby:clera')?.tier === 'parked' && byId('ashby:clera').why === 'reposts' && byId('ashby:clera').dueAt === undefined, byId('ashby:clera'));
n = asked.length;
await tick();
bs = await rows('boards');
jobs = await rows('jobs');
check('12.3 the round reads the list boards, and never asks for the reposter', since(n).some((a) => a.path === '/v1/boards/acmelist/jobs') && since(n).some((a) => a.path === '/posting-api/job-board/smalllist') && since(n).some((a) => a.path === '/v0/postings/quietco') && !asked.some((a) => /clera/.test(a.path)), paths(n));
const bigB = byId('greenhouse:bigco');
check('12.4 the large board is parked after its first read, no posting of it is read on its own, none of its jobs is saved', bigB.tier === 'parked' && bigB.why === 'large' && bigB.open === 80 && bigB.ids.length === 0 && !jobs.some((j) => /bigco/.test(j.id)) && !asked.some((a) => /\/bigco\/jobs\/\d/.test(a.path)), { tier: bigB.tier, why: bigB.why, open: bigB.open });
const sl = jobsWith(jobs, 'ashby:smalllist:s1')[0];
check('12.5 a fitting posting of a list company is saved as a job from a company board', sl?.source === 'board' && sl.status === 'new', sl && { source: sl.source, status: sl.status });

// ================================================= 13. Scoring =========================================================
say('13. fit scores, one at a time');
await settings({ feedScoresPerDay: 2 });
await page.waitForTimeout(300);
const scoredBefore = (await rows('jobs')).filter((j) => j.score !== undefined).length;
const perRound = [];
let triedSeen = false;
for (let i = 0; i < 3; i++) {
  const a0 = ai.length;
  await tick();
  // The score comes after the round, in the background. Watch the row while the AI is asked.
  for (let k = 0; k < 30; k++) {
    await page.waitForTimeout(250);
    const now = await rows('jobs');
    if (now.some((j) => j.scoreTries === 1 && j.score === undefined)) triedSeen = true;
    if (ai.length > a0 && now.filter((j) => j.score !== undefined).length >= scoredBefore + perRound.reduce((s, x) => s + x, 0) + 1) break;
    if (i === 2 && k >= 12) break;
  }
  await page.waitForTimeout(600);
  perRound.push(ai.length - a0);
}
jobs = await rows('jobs');
const scored = jobs.filter((j) => j.score !== undefined);
const st13 = (await call({ type: 'feed.status' })).data;
check('13.1 one AI request per round at most, only fit scores', perRound[0] === 1 && perRound[1] === 1 && ai.every((x) => x.name === 'score'), { perRound, names: ai.map((x) => x.name) });
check('13.2 the try is counted on the job before the AI answers', triedSeen);
check('13.3 with 2 scores a day, the third job stays unscored', perRound[2] === 0 && scored.length === scoredBefore + 2 && st13.unscored >= 1 && st13.run.scored === 2, { perRound, scored: scored.length, unscored: st13.unscored, run: st13.run.scored });

// ================================================= 11. Never queue a twin ==============================================
say('11. autopilot and the queue');
const mk = (id, o) => ({ id, profileId: 'default', source: 'watchlist', ats: 'lever', location: 'Remote - United States', remote: true, status: 'new', statusAt: Date.now(), discoveredAt: Date.now(), history: [], keys: [], description: 'Fully remote in the United States. React and Node.js.', companyInfo: { size: '11-50', founded: THIS_YEAR - 2 }, ...o });
await put('jobs', mk('lever:twinco:aaaa', { title: 'Full Stack Engineer', company: 'Twin Co', url: 'https://jobs.lever.co/twinco/aaaa', applyUrl: 'https://jobs.lever.co/twinco/aaaa/apply', status: 'applied', appliedAt: Date.now() - DAY, score: 90 }));
await put('jobs', mk('greenhouse:twinco:111', { ats: 'greenhouse', title: 'Full Stack Engineer', company: 'Twin Co', url: 'https://job-boards.greenhouse.io/twinco/jobs/111', applyUrl: 'https://job-boards.greenhouse.io/twinco/jobs/111', score: 90 }));
// A job autopilot may queue, on a site that is paused (Workable, 8.4): it is queued, and its form does not open while the pause runs.
await put('jobs', mk('workable:controlco:ABC123', { ats: 'workable', title: 'Full Stack Engineer', company: 'Control Co', url: 'https://apply.workable.com/controlco/j/ABC123/', applyUrl: 'https://apply.workable.com/controlco/j/ABC123/', score: 90 }));
if (sl) await put('jobs', { ...sl, score: 90 });
// The two jobs scored in 13 would rightly be queued: their score is put under the minimum, so only the rows above decide.
for (const j of (await rows('jobs')).filter((x) => x.score === 80)) await put('jobs', { ...j, score: 40 });
await settings({ autopilot: true, applyMode: 'auto' });
await page.waitForTimeout(300);
r = await call({ type: 'jobright.done', note: 'test round' });
await page.waitForTimeout(800);
jobs = await rows('jobs');
const st = (id) => jobs.find((j) => j.id === id)?.status;
check('11.1 with one row of an opening applied, autopilot leaves its twin alone (a job without one is queued)', r.ok && st('greenhouse:twinco:111') === 'new' && st('workable:controlco:ABC123') === 'queued', { twin: st('greenhouse:twinco:111'), control: st('workable:controlco:ABC123') });
r = await call({ type: 'jobright.mayClick', card: { key: 'jr-twin', company: 'Twin Co', title: 'Full Stack Engineer' } });
check('11.2 Jobright\'s button is not pressed for that opening either', r.ok && r.data === false, r);
check('12.6 a job from a list company of unknown size is not queued while "open jobs a list company may have" is 0', !!sl && st(sl.id) === 'new' && !forms.length, sl && st(sl.id));
const q11 = (await call({ type: 'queue.status' })).data;
check('11.3 the queued job on the paused site waits: no form opens and the note says why', !q11.running && /Workable refused/.test(q11.note ?? '') && !forms.length, { note: q11.note, forms });
await goTab('jobs');
const jobsText = await page.innerText('main');
check('12.7 the Jobs page says why that job is not applied to by itself', /Not auto-applied: the company came from the public list and its size is not known/.test(jobsText));
await settings({ autopilot: false, applyMode: 'review' });
await put('jobs', { ...jobs.find((j) => j.id === 'workable:controlco:ABC123'), status: 'skipped' });
// A queued job whose posting the board no longer lists, after a fresh read.
const X = `lever:youngco:${uuid(99)}`;
await put('jobs', mk(X, { title: 'Full Stack Engineer, Payments', company: 'Young Co', url: `https://jobs.lever.co/youngco/${uuid(99)}`, applyUrl: `https://jobs.lever.co/youngco/${uuid(99)}/apply`, status: 'queued', score: 85 }));
await put('boards', { ...(await boardRow('lever:youngco')), okAt: Date.now() - 40 * MIN });
n = asked.length;
r = await call({ type: 'queue.start' });
await page.waitForTimeout(800);
const jx = (await rows('jobs')).find((j) => j.id === X);
check('11.4 a queued job whose posting a fresh read does not list is not opened: the board is read once and the job is closed', since(n).filter((a) => a.path === '/v0/postings/youngco').length === 1 && jx.status === 'skipped' && !!jx.closedAt && !forms.length && !(await call({ type: 'queue.status' })).data.running, { asked: paths(n), status: jx.status, forms, q: r.data?.note ?? r.error });

// ================================================= 12. The list switched off ===========================================
say('12. the public list switched off');
await settings({ feedDirectory: false });
await page.waitForTimeout(300);
for (const id of ['greenhouse:acmelist', 'ashby:smalllist', 'lever:quietco', 'greenhouse:bigco']) await due(id);
n = asked.length;
await tick();
bs = await rows('boards');
check('12.8 switching the list off stops its boards from being read', !since(n).some((a) => /acmelist|smalllist|quietco|bigco/.test(a.path)) && ['greenhouse:acmelist', 'ashby:smalllist', 'lever:quietco', 'greenhouse:bigco'].every((id) => bs.find((b) => b.id === id).dueAt === undefined), paths(n));

// ================================================= 14. The worker stops in the middle ==================================
say('14. the background worker is stopped in the middle of a round');
board.acme = [201, 202, 203, 204, 205, 206];
board.slow = { 204: 2500, 205: 2500, 206: 2500 };
await due('greenhouse:acme');
await arm();
const jobsBefore = (await rows('jobs')).length;
n = asked.length;
const pending = call({ type: 'feed.tick' }).catch((e) => ({ stopped: e.message }));
for (let i = 0; i < 100 && !since(n).some((a) => a.path.endsWith('/jobs/205')); i++) await page.waitForTimeout(100);
const cdp = await ctx.newCDPSession(page);
await cdp.send('ServiceWorker.enable');
await cdp.send('ServiceWorker.stopAllWorkers');
const stoppedAt = Date.now();
say(`  stopped while ${since(n).at(-1)?.path} was on its way: ${JSON.stringify(await Promise.race([pending, new Promise((res) => setTimeout(() => res('no answer'), 3000))]))}`);
await page.waitForTimeout(500);
await call({ type: 'feed.status' }).catch(() => undefined);
const armsBefore = arms;
await arm();
check('14.1 the worker really stopped and started again', arms === armsBefore + 1 && Date.now() - stoppedAt < 20_000, { arms, armsBefore });
let mid = await boardRow('greenhouse:acme');
say(`  after the stop: todo ${JSON.stringify(mid.todo)}, ids ${mid.ids.length}`);
board.slow = {};
await tick();
await page.waitForTimeout(300);
jobs = await rows('jobs');
ba = await boardRow('greenhouse:acme');
check('14.2 the next round finishes the work: no job is doubled', [204, 205, 206].every((id) => jobsWith(jobs, `greenhouse:acme:${id}`).length === 1) && jobs.length === jobsBefore + 3, { added: jobs.length - jobsBefore, per: [204, 205, 206].map((id) => jobsWith(jobs, `greenhouse:acme:${id}`).length) });
check('14.3 the board\'s lists are intact', JSON.stringify([...ba.ids].sort()) === JSON.stringify(['201', '202', '203', '204', '205', '206']) && !ba.todo.length && !ba.gone1.length && ba.fails === 0, { ids: ba.ids, todo: ba.todo, gone1: ba.gone1, fails: ba.fails });

// ================================================= 17. Every posting is kept ===========================================
say('17. every posting is kept, and a change of filters checks them again');
{
  let seen = await rows('postings');
  const of = (b) => seen.filter((x) => x.board === b);
  const one = (id) => seen.find((x) => x.id === id);
  jobs = await rows('jobs');
  check('17.1 every listed posting has a light row, also the ones that are no job: the hybrid role and the sales role', of('lever:youngco').length === 3 && !!one(`lever:youngco:${uuid(2)}`) && one('greenhouse:acme:203')?.title === 'Account Executive' && !jobsWith(jobs, 'greenhouse:acme:203').length && seen.every((x) => x.id.startsWith(`${x.board}:`) && x.company && x.title && x.url), { young: of('lever:youngco').length, sales: one('greenhouse:acme:203')?.title });
  const old1 = one(L1);
  const new3 = one(`lever:youngco:${uuid(3)}`);
  check('17.2 a posting that was open at the first read says so; one that appeared later does not, and is dated by the employer', old1?.base === true && new3 && !new3.base && new3.at === youngAll[3].createdAt && new3.seenAt >= tA, { old: old1?.base, new: new3 && { base: new3.base, at: new3.at } });
  check('17.3 a posting that was taken down and came back is open; the postings of a board that is gone are closed', one('greenhouse:acme:202') && one('greenhouse:acme:202').closedAt === undefined && of('workable:smallco').length > 0 && of('workable:smallco').every((x) => x.closedAt > 0), { back: one('greenhouse:acme:202')?.closedAt, gone: of('workable:smallco').map((x) => x.closedAt) });
  check('17.4 the large board, of which no job is saved, has its 80 postings kept all the same', of('greenhouse:bigco').length === 80 && !jobs.some((j) => /bigco/.test(j.id)), of('greenhouse:bigco').length);

  // The person widens the filters. Nothing is due, so the round asks nobody; its housekeeping looks through the stored postings.
  const acme = await boardRow('greenhouse:acme');
  await put('boards', { ...acme, dueAt: Date.now() + 3600_000 });
  const run17 = await run();
  const jobs17 = jobs.length;
  await settings({ titleInclude: 'account executive' });
  n = asked.length;
  await tick();
  const moved = await boardRow('greenhouse:acme');
  check('17.5 after a change of filters, the board with a stored posting that fits now is first in line, and no site was asked for that', moved.dueAt === 1 && !since(n).some((a) => /\/acme\//.test(a.path)), { dueAt: moved.dueAt, asked: paths(n) });
  c0 = calls.length;
  n = asked.length;
  await tick();
  await tick();
  jobs = await rows('jobs');
  const sales = jobsWith(jobs, 'greenhouse:acme:203')[0];
  const listCall = calls.slice(c0).find((c) => c.url.endsWith('/v1/boards/acme/jobs') || /\/v1\/boards\/acme\/jobs\?/.test(c.url));
  const run18 = await run();
  const after = await boardRow('greenhouse:acme');
  check('17.6 its next read checks every posting again: the sales role becomes a job, marked as already open, and nothing is counted as new', sales?.status === 'new' && sales.backlog === true && !!sales.description && jobs.length === jobs17 + 1 && run18.fresh === run17.fresh && run18.kept === run17.kept && !!listCall && !listCall.inm && since(n).filter((a) => /\/acme\/jobs\/\d/.test(a.path)).length === 1, { sales: sales && { status: sales.status, backlog: sales.backlog }, jobs: jobs.length - jobs17, fresh: run18.fresh - run17.fresh, inm: listCall?.inm, asked: paths(n) });
  const st17 = (await call({ type: 'feed.status' })).data;
  seen = await rows('postings');
  check('17.7 the board remembers the filters it was checked against, and the card counts the kept postings', !!after.sifted && after.sifted !== acme.sifted && st17.postings === seen.length && !st17.sweep, { sifted: [acme.sifted, after.sifted], postings: st17.postings, sweep: st17.sweep });

  await goTab('postings');
  await page.waitForSelector('table[data-postings] tbody tr');
  // The page opens on the postings that pass the filters; the rest (another country, another role, an office) come with the chip switched off.
  const fitting = await page.locator('table[data-postings] tbody tr').count();
  const leftOut = await page.locator('table[data-postings] tbody tr', { hasText: 'Left out' }).count();
  await page.selectOption('select[aria-label="Which postings"]', 'all');
  await page.waitForTimeout(1200);
  const shown = await page.locator('table[data-postings] tbody tr').count();
  const open = seen.filter((x) => x.closedAt === undefined).length;
  await page.fill('input[type="search"]', 'account exec');
  await page.waitForFunction(() => document.querySelectorAll('table[data-postings] tbody tr').length === 1, null, { timeout: 8000 }).catch(() => {});
  const found = await page.locator('table[data-postings] tbody').innerText();
  check('17.8a the All postings page opens on the postings that pass the filters, and shows the others on request', fitting >= 1 && fitting < shown && leftOut === 0, { fitting, shown, leftOut });
  check('17.8 the All postings page lists the open postings newest first, and search finds one by its title', shown === Math.min(open, 100) && /Acme/.test(found) && /Account Executive/.test(found) && /In your Jobs/.test(found) && (await page.locator('table[data-postings] tbody tr').count()) === 1, { shown, open, found: found.replace(/\s+/g, ' ').slice(0, 120) });
  await page.fill('input[type="search"]', 'small co');
  await page.waitForTimeout(1200);
  const none = await page.locator('table[data-postings] tbody tr').count();
  await page.click('button.chip:text("Open only")');
  await page.waitForSelector('table[data-postings] tbody tr', { timeout: 8000 }).catch(() => {});
  const closedText = await page.locator('table[data-postings]').innerText().catch(() => '');
  check('17.9 postings that were taken down are left out until "Open only" is switched off, and then say so', none === 0 && /Small Co/.test(closedText) && /taken down/.test(closedText), { none, closedText: closedText.replace(/\s+/g, ' ').slice(0, 120) });
}

// ================================================= 18. A list that comes in pages ======================================
say('18. SmartRecruiters: a list in pages, newest first');
{
  const SR = 'api.smartrecruiters.com';
  const srAsks = (from) => since(from).filter((a) => a.host === SR);
  const offsets = (from, co) => srAsks(from).filter((a) => a.path === `/v1/companies/${co}/postings`).map((a) => Number(new URL(a.url).searchParams.get('offset')));
  const srKey = (co, k) => `smartrecruiters:${co.toLowerCase()}:${srId(k)}`;

  // A followed company with 230 postings: three pages, read whole.
  n = asked.length;
  r = await call({ type: 'watch.add', input: 'https://careers.smartrecruiters.com/PagedCo' });
  let paged = await boardRow('smartrecruiters:pagedco');
  jobs = await rows('jobs');
  let seen18 = (await rows('postings')).filter((s) => s.board === 'smartrecruiters:pagedco');
  check('18.1 a followed board of 230 postings is read whole, a hundred at a time', r.ok && paged?.pinned === true && paged.open === 230 && paged.ids.length === 230 && String(offsets(n, 'PagedCo')) === '0,100,200', { error: r.error, open: paged?.open, ids: paged?.ids?.length, asked: paths(n) });
  check('18.2 every one of them is kept as a posting, with the company name the site gave', seen18.length === 230 && seen18.every((s) => s.company === 'Paged Co' && !s.closedAt) && paged.name === 'Paged Co', { rows: seen18.length, name: paged?.name });
  // The fitting one is on the second page; its text comes from its own read (in this round or the next).
  if ((await boardRow('smartrecruiters:pagedco')).todo.length) await tick();
  jobs = await rows('jobs');
  const fit18 = jobsWith(jobs, srKey('PagedCo', 150))[0];
  check('18.3 the fitting posting on the second page is a job, already open, with its text and the link to its page', fit18?.source === 'watchlist' && fit18.backlog === true && /Fully remote/.test(fit18.description ?? '') && fit18.applyUrl === `https://jobs.smartrecruiters.com/PagedCo/${srId(150)}` && fit18.ats === 'smartrecruiters' && fit18.postedKind === 'released', fit18 && { source: fit18.source, backlog: fit18.backlog, applyUrl: fit18.applyUrl, ats: fit18.ats, kind: fit18.postedKind, text: (fit18.description ?? '').slice(0, 40) });

  // A new posting comes first and pushes every other one down by one; one from the last page is taken down.
  board.sr.PagedCo = [srJob('PagedCo', 999, 'Staff Full Stack Engineer', 5 * MIN), ...board.sr.PagedCo.filter((j) => j.id !== srId(229))];
  await due('smartrecruiters:pagedco');
  n = asked.length;
  await tick();
  if ((await boardRow('smartrecruiters:pagedco')).todo.length) await tick();
  paged = await boardRow('smartrecruiters:pagedco');
  jobs = await rows('jobs');
  const new18 = jobsWith(jobs, srKey('PagedCo', 999))[0];
  check('18.4 the new posting is found and saved as new; the one that is missing is missing once, not closed', new18 && !new18.backlog && paged.ids.length === 230 && paged.gone1.length === 1 && paged.gone1[0] === srId(229) && jobsWith(jobs, srKey('PagedCo', 150)).length === 1, { new: new18 && { backlog: new18.backlog }, ids: paged.ids.length, gone1: paged.gone1 });
  await due('smartrecruiters:pagedco');
  await tick();
  seen18 = (await rows('postings')).filter((s) => s.board === 'smartrecruiters:pagedco');
  check('18.5 missing from a second whole read, its posting is closed', seen18.find((s) => s.id.endsWith(`:${srId(229)}`))?.closedAt > 0 && seen18.filter((s) => !s.closedAt).length === 230 && (await boardRow('smartrecruiters:pagedco')).gone1.length === 0, { closed: seen18.filter((s) => s.closedAt).map((s) => s.id), open: seen18.filter((s) => !s.closedAt).length });

  // A page that fails in the middle: nothing is changed, and nothing is taken for closed.
  board.srFail = 100;
  board.sr.PagedCo = board.sr.PagedCo.filter((j) => j.id !== srId(228));
  await due('smartrecruiters:pagedco');
  n = asked.length;
  await tick();
  paged = await boardRow('smartrecruiters:pagedco');
  check('18.6 a page that does not come leaves the board as it was', offsets(n, 'PagedCo').includes(100) && !offsets(n, 'PagedCo').includes(200) && paged.gone1.length === 0 && paged.ids.length === 230, { asked: paths(n), gone1: paged.gone1, ids: paged.ids.length });
  board.srFail = undefined;
  board.sr.PagedCo = [...board.sr.PagedCo, srJob('PagedCo', 228, 'Warehouse Associate 228', 3 * DAY)];

  // A followed company with 700 postings: only its newest hundred are read, and nothing is closed by not being among them.
  n = asked.length;
  r = await call({ type: 'watch.add', input: 'https://careers.smartrecruiters.com/HugeCo' });
  let huge = await boardRow('smartrecruiters:hugeco');
  check('18.7 a followed board of 700 postings is known by its newest hundred', r.ok && huge?.open === 700 && huge.ids.length === 100 && String(offsets(n, 'HugeCo')) === '0', { error: r.error, open: huge?.open, ids: huge?.ids?.length, asked: paths(n) });
  board.sr.HugeCo = [srJob('HugeCo', 9001, 'Senior Full Stack Engineer', 5 * MIN), ...board.sr.HugeCo];
  await due('smartrecruiters:hugeco');
  n = asked.length;
  await tick();
  if ((await boardRow('smartrecruiters:hugeco')).todo.length) await tick();
  huge = await boardRow('smartrecruiters:hugeco');
  jobs = await rows('jobs');
  const seenHuge = (await rows('postings')).filter((s) => s.board === 'smartrecruiters:hugeco');
  check('18.8 its new posting is a new job; the posting pushed off the first page is still known and not closed', jobsWith(jobs, srKey('HugeCo', 9001))[0]?.backlog !== true && jobsWith(jobs, srKey('HugeCo', 9001)).length === 1 && huge.ids.length === 101 && huge.gone1.length === 0 && seenHuge.length === 101 && seenHuge.every((s) => !s.closedAt), { job: jobsWith(jobs, srKey('HugeCo', 9001)).length, ids: huge.ids.length, gone1: huge.gone1, rows: seenHuge.length, closed: seenHuge.filter((s) => s.closedAt).length });

  // A company from the public list with more postings than a startup has: one page is enough to know that.
  csv.smartrecruiters = 'name,slug,url\nQuiet SR Co,QuietSR,https://careers.smartrecruiters.com/QuietSR\nListed Co,ListedCo,https://careers.smartrecruiters.com/ListedCo\n';
  r = await call({ type: 'feed.directory' });
  const listed = await boardRow('smartrecruiters:listedco');
  if (listed) {
    await due('smartrecruiters:listedco');
    n = asked.length;
    await tick();
    const after = await boardRow('smartrecruiters:listedco');
    check('18.9 a large board named by the public list costs one request and is parked', r.ok && r.data.added === 1 && listed.origin === 'directory' && String(offsets(n, 'ListedCo')) === '0' && after.tier === 'parked' && after.open === 230, { added: r.data?.added, asked: paths(n), tier: after.tier, open: after.open });
  } else check('18.9 the public list named the SmartRecruiters board', false, 'smartrecruiters:listedco is not a board');
  check('18.10 no cookie went to the site and two requests never overlapped', srAsks(0).every((a) => !a.cookie) && srAsks(0).every((a, i, all) => i === 0 || a.t >= all[i - 1].done), srAsks(0).length);
}

// ================================================= 19. Recruitee and Gem ==============================================
say('19. Recruitee, Gem, Rippling, Teamtailor and Personio: boards read whole, and forms that are left to the person');
{
  n = asked.length;
  r = await call({ type: 'watch.add', input: 'https://youngrc.recruitee.com/o/senior-full-stack-engineer' });
  const rc = await boardRow('recruitee:youngrc');
  jobs = await rows('jobs');
  const rcJob = jobsWith(jobs, 'recruitee:youngrc:senior-full-stack-engineer')[0];
  check('19.1 a Recruitee company is followed from a job link and read with one request to its own host', r.ok && rc?.pinned === true && rc.name === 'Young RC' && since(n).length === 1 && since(n)[0].host === 'youngrc.recruitee.com' && since(n)[0].path === '/api/offers/', { error: r.error, name: rc?.name, asked: paths(n) });
  check('19.2 its fitting offer is a job with the text and the link to its form; the other offer is not', rcJob?.source === 'watchlist' && rcJob.ats === 'recruitee' && rcJob.applyUrl === 'https://youngrc.recruitee.com/o/senior-full-stack-engineer/c/new' && /billing API/.test(rcJob.description ?? '') && rcJob.remote === true && jobsWith(jobs, 'recruitee:youngrc:office-manager').length === 0, rcJob && { source: rcJob.source, ats: rcJob.ats, applyUrl: rcJob.applyUrl, remote: rcJob.remote });
  n = asked.length;
  r = await call({ type: 'watch.add', input: 'https://jobs.gem.com/younggem' });
  const gm = await boardRow('gem:younggem');
  jobs = await rows('jobs');
  const gmJob = jobsWith(jobs, 'gem:younggem:' + GEM_ID)[0];
  check('19.3 a Gem board is followed from its address and its fitting post is a job', r.ok && gm?.pinned === true && since(n).length === 1 && since(n)[0].host === 'api.gem.com' && gmJob?.ats === 'gem' && gmJob.applyUrl === 'https://jobs.gem.com/younggem/' + GEM_ID && gmJob.postedKind === 'first' && /billing API/.test(gmJob.description ?? ''), { error: r.error, asked: paths(n), job: gmJob && { ats: gmJob.ats, applyUrl: gmJob.applyUrl, kind: gmJob.postedKind } });
  r = await call({ type: 'watch.add', input: 'https://nosuchrc.recruitee.com/' });
  check('19.4 a company the site does not know is not kept', !r.ok && !(await boardRow('recruitee:nosuchrc')), r);
  // The same list again: nothing new, nothing closed, no second row.
  await due('recruitee:youngrc');
  await due('gem:younggem');
  await tick();
  jobs = await rows('jobs');
  const seen19 = (await rows('postings')).filter((p) => p.board === 'recruitee:youngrc' || p.board === 'gem:younggem');
  check('19.5 a second read doubles nothing, and every listed posting is kept', jobsWith(jobs, 'recruitee:youngrc:senior-full-stack-engineer').length === 1 && jobsWith(jobs, 'gem:younggem:' + GEM_ID).length === 1 && seen19.length === 4 && seen19.every((p) => !p.closedAt), { rows: seen19.map((p) => p.id) });
  // Rippling: followed from a job link; the list names the jobs, the fitting one is read by itself for its text and date.
  n = asked.length;
  r = await call({ type: 'watch.add', input: `https://ats.rippling.com/youngrip/jobs/${RIP_ID}` });
  // The posting's own text is read in the same go when the company is followed; a round does it otherwise.
  if (!jobsWith(await rows('jobs'), 'rippling:youngrip:' + RIP_ID).length) await tick();
  const rip = await boardRow('rippling:youngrip');
  jobs = await rows('jobs');
  const ripJob = jobsWith(jobs, 'rippling:youngrip:' + RIP_ID)[0];
  const ripAsked = since(n).filter((a) => a.host === 'api.rippling.com').map((a) => a.path);
  check('19.7 a Rippling board is followed from a job link: one request for the list, one for the posting that could fit', r.ok && rip?.pinned === true && ripAsked.length === 2 && ripAsked[0] === '/platform/api/ats/v1/board/youngrip/jobs' && ripAsked[1] === `/platform/api/ats/v1/board/youngrip/jobs/${RIP_ID}`, { error: r.error, ripAsked });
  check('19.8 its job listed under two places is one job, with the text, the date and the posting\'s page; the other role is not kept', jobsWith(jobs, 'rippling:youngrip:' + RIP_ID).length === 1 && ripJob.ats === 'rippling' && ripJob.applyUrl === `https://ats.rippling.com/youngrip/jobs/${RIP_ID}` && ripJob.location === 'Remote (United States); Austin, TX' && ripJob.remote === true && ripJob.postedKind === 'created' && /billing API/.test(ripJob.description ?? '') && jobsWith(jobs, 'rippling:youngrip:' + RIP_OTHER).length === 0, ripJob && { ats: ripJob.ats, applyUrl: ripJob.applyUrl, location: ripJob.location, remote: ripJob.remote, kind: ripJob.postedKind });
  r = await call({ type: 'watch.add', input: 'https://ats.rippling.com/nosuchrip/jobs' });
  check('19.9 a Rippling board that does not exist is not kept, and Rippling is not paused for it', !r.ok && !(await boardRow('rippling:nosuchrip')) && !((await call({ type: 'feed.status' })).data.hosts.rippling?.pausedUntil > Date.now()), r);
  // Teamtailor: an XML feed in pages of a hundred that does not say how many postings there are.
  n = asked.length;
  r = await call({ type: 'watch.add', input: `https://youngtt.teamtailor.com/jobs/${8800000 + TT_FIT}-senior-full-stack-engineer` });
  const tt = await boardRow('teamtailor:youngtt');
  jobs = await rows('jobs');
  const ttKey = 'teamtailor:youngtt:' + (8800000 + TT_FIT);
  const ttJob = jobsWith(jobs, ttKey)[0];
  const ttAsked = since(n).filter((a) => a.host === 'youngtt.teamtailor.com').map((a) => new URL(a.url).pathname + new URL(a.url).search);
  check('19.10 a Teamtailor company is followed from a job link, and its feed is read page after page until a page is not full', r.ok && tt?.pinned === true && tt.name === 'Young TT' && tt.open === 130 && ttAsked.length === 2 && ttAsked[0] === '/jobs.rss?per_page=100' && ttAsked[1] === '/jobs.rss?per_page=100&offset=100', { error: r.error, name: tt?.name, open: tt?.open, ttAsked });
  check('19.11 the posting that fits, on the second page, is a job with its text and its own page; the form is left to the person', jobsWith(jobs, ttKey).length === 1 && ttJob.ats === 'teamtailor' && ttJob.applyUrl === `https://youngtt.teamtailor.com/jobs/${8800000 + TT_FIT}-senior-full-stack-engineer` && ttJob.remote === true && ttJob.postedKind === 'last' && /billing API/.test(ttJob.description ?? '') && ttJob.status !== 'queued' && !jobs.some((j) => /Warehouse/.test(j.title) && /teamtailor/.test(j.id)), ttJob && { ats: ttJob.ats, applyUrl: ttJob.applyUrl, remote: ttJob.remote, kind: ttJob.postedKind, status: ttJob.status });
  // Personio: one XML answer per company.
  n = asked.length;
  r = await call({ type: 'watch.add', input: 'https://youngpe.jobs.personio.com/' });
  const pe = await boardRow('personio:youngpe');
  jobs = await rows('jobs');
  const peJob = jobsWith(jobs, 'personio:youngpe:' + PE_ID)[0];
  const peAsked = since(n).filter((a) => a.host === 'youngpe.jobs.personio.com').map((a) => new URL(a.url).pathname + new URL(a.url).search);
  check('19.12 a Personio company is followed from its address with one request, and its fitting position is a job with its text', r.ok && pe?.pinned === true && pe.open === 2 && peAsked.length === 1 && peAsked[0] === '/xml?language=en' && peJob?.ats === 'personio' && peJob.applyUrl === `https://youngpe.jobs.personio.com/job/${PE_ID}?language=en` && peJob.remote === true && peJob.postedKind === 'created' && /billing API/.test(peJob.description ?? '') && jobsWith(jobs, 'personio:youngpe:2919712').length === 0, { error: r.error, open: pe?.open, peAsked, job: peJob && { ats: peJob.ats, applyUrl: peJob.applyUrl, remote: peJob.remote, kind: peJob.postedKind } });
  r = await call({ type: 'watch.add', input: 'https://nosuchtt.teamtailor.com/jobs' });
  const r2 = await call({ type: 'watch.add', input: 'https://nosuchpe.jobs.personio.com/' });
  const hosts19 = (await call({ type: 'feed.status' })).data.hosts;
  check('19.13 a company neither site knows is not kept, and neither site is paused for it', !r.ok && !r2.ok && !(await boardRow('teamtailor:nosuchtt')) && !(await boardRow('personio:nosuchpe')) && !(hosts19.teamtailor?.pausedUntil > Date.now()) && !(hosts19.personio?.pausedUntil > Date.now()), { tt: r.error, pe: r2.error });
  // The same lists again: each board's version tag is sent, the sites answer "not changed", and nothing is doubled or closed.
  n = asked.length;
  await due('teamtailor:youngtt');
  await due('personio:youngpe');
  await tick();
  jobs = await rows('jobs');
  const again19 = since(n).filter((a) => a.host === 'youngtt.teamtailor.com' || a.host === 'youngpe.jobs.personio.com');
  const seenXml = (await rows('postings')).filter((p) => p.board === 'teamtailor:youngtt' || p.board === 'personio:youngpe');
  check('19.14 a second read sends each board\'s version tag, gets "not changed", and doubles or closes nothing', again19.length === 2 && again19.every((a) => !!a.inm && a.status === 304) && jobsWith(jobs, ttKey).length === 1 && jobsWith(jobs, 'personio:youngpe:' + PE_ID).length === 1 && seenXml.length === 132 && seenXml.every((p) => !p.closedAt), { asked: again19.map((a) => `${a.status} ${a.host} ${a.inm}`), rows: seenXml.length });
  const st19 = (await call({ type: 'feed.status' })).data;
  check('19.6 the feed reports on each of the new sites', ['smartrecruiters', 'recruitee', 'gem', 'rippling', 'teamtailor', 'personio'].every((a) => a in st19.hosts && (st19.hosts[a]?.ok ?? 0) > 0), Object.fromEntries(Object.entries(st19.hosts).map(([k, v]) => [k, v?.ok])));
}

// ================================================= 20. Workday =======================================================
say('20. Workday: the newest postings of a company\'s own job site, and a form the person fills');
{
  const WD = 'workday:youngwd.wd5/careers';
  const wdKey = (k) => WD + ':' + wdId(k);
  n = asked.length;
  r = await call({ type: 'watch.add', input: 'https://youngwd.wd5.myworkdayjobs.com/en-US/Careers' });
  if ((await boardRow(WD))?.todo.length) await tick();
  let wd = await boardRow(WD);
  jobs = await rows('jobs');
  const lists = () => since(n).filter((a) => a.path === '/wday/cxs/youngwd/careers/jobs');
  const fit20 = jobsWith(jobs, wdKey(3))[0];
  check('20.1 a Workday company is followed from its address: one question, sent in the body, for the newest 20 of 45', r.ok && wd?.pinned === true && wd.open === 45 && wd.ids.length === 20 && lists().length === 1 && lists()[0].method === 'POST' && lists()[0].sent?.limit === 20 && lists()[0].sent?.offset === 0 && !lists()[0].cookie, { error: r.error, open: wd?.open, ids: wd?.ids?.length, asked: paths(n) });
  check('20.2 the fitting posting is a job, already open, with its text and the link to its page', fit20?.ats === 'workday' && fit20.source === 'watchlist' && fit20.backlog === true && fit20.applyUrl === 'https://youngwd.wd5.myworkdayjobs.com/careers/job/' + wdId(3) && /billing API/.test(fit20.description ?? '') && fit20.postedKind === 'day', fit20 && { ats: fit20.ats, backlog: fit20.backlog, applyUrl: fit20.applyUrl, kind: fit20.postedKind });
  board.wd = [wdJob(99, 'Staff Full Stack Engineer', 'Posted Today'), ...board.wd];
  await page.waitForTimeout(300);
  await due(WD);
  await tick();
  if ((await boardRow(WD)).todo.length) await tick();
  wd = await boardRow(WD);
  jobs = await rows('jobs');
  const seen20 = (await rows('postings')).filter((p) => p.board === WD);
  check('20.3 a new posting is a new job; the one it pushed off the first page is still known, and nothing is closed', jobsWith(jobs, wdKey(99)).length === 1 && jobsWith(jobs, wdKey(99))[0].backlog !== true && wd.ids.length === 21 && wd.gone1.length === 0 && seen20.length === 21 && seen20.every((p) => !p.closedAt), { job: jobsWith(jobs, wdKey(99)).length, ids: wd.ids.length, gone1: wd.gone1, rows: seen20.length });
  r = await call({ type: 'watch.add', input: 'https://closedco.wd5.myworkdayjobs.com/careers' });
  const st20 = (await call({ type: 'feed.status' })).data;
  check('20.4 a company that closed its job site is not kept, and Workday as a whole is not paused for it', !r.ok && !(await boardRow('workday:closedco.wd5/careers')) && !st20.hosts.workday?.pausedUntil, { ok: r.ok, error: r.error, host: st20.hosts.workday });
  await goTab('jobs');
  const tags = await page.locator('[data-way="self"]').allInnerTexts();
  check('20.5 the Jobs page marks the jobs whose form Sobot cannot fill', tags.length >= 1 && tags.every((t) => t.trim() === 'Apply yourself'), tags.slice(0, 3));
  // The filter beside the search: one way of applying at a time.
  const shownRows = async () => ({ all: await page.locator('tr[data-job]').count(), self: await page.locator('tr[data-job]:has([data-way="self"])').count() });
  const before = await shownRows();
  if (out) await page.screenshot({ path: path.join(out, 'feed-jobs.png') });
  await page.selectOption('select[aria-label="How you apply"]', 'self');
  const onlySelf = await shownRows();
  await page.selectOption('select[aria-label="How you apply"]', 'auto');
  const onlyAuto = await shownRows();
  await page.selectOption('select[aria-label="How you apply"]', '');
  const after = await shownRows();
  check('20.6 the Jobs page can show only the jobs you apply to yourself, or only the ones Sobot applies to', before.self >= 1 && before.all > before.self && onlySelf.all === before.self && onlySelf.self === before.self && onlyAuto.self === 0 && onlyAuto.all >= 1 && onlyAuto.all < before.all && after.all === before.all, { before, onlySelf, onlyAuto, after });
}

// ================================================= 21. A job site names a company ====================================
say('21. a job site names a company: its own board is read ahead of its turn');
{
  const HOUR = 3_600_000;
  const card = (k, company, title) => ({ key: jrId(k), title, company, location: 'Remote - US', url: `https://jobright.ai/jobs/info/${jrId(k)}`, canAutoApply: false, alreadyApplied: false });
  /** A board whose own turn is a day away and whose last read was an hour ago. */
  const cold = async (id, keep = {}) => {
    const { nudge: _n, nudgedAt: _a, ...b } = await boardRow(id);
    await put('boards', { ...b, tier: 'cold', dueAt: Date.now() + DAY, okAt: Date.now() - HOUR, ...keep });
  };
  const until = async (ok, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      if (await ok()) return true;
      await page.waitForTimeout(250);
    }
    return false;
  };
  for (const id of ['lever:quietco', 'ashby:smalllist', 'greenhouse:acmelist']) await cold(id);
  const named = await boardRow('lever:quietco');
  // Reading is switched on for this part: with it off, no board is moved ahead.
  await settings({ feedOn: true });
  const t21 = Date.now();
  n = asked.length;
  r = await call({
    type: 'jobright.cards',
    cards: [card('cccc1', 'Quiet Co.', 'Senior Full Stack Engineer'), card('cccc2', 'Small List Co', 'Office Manager'), card('cccc3', 'Nobody Knows Inc', 'Senior Full Stack Engineer'), card('cccc4', 'Young Co', 'Full Stack Engineer II')],
  });
  let q = await boardRow('lever:quietco');
  const sm = await boardRow('ashby:smalllist');
  const yo = await boardRow('lever:youngco');
  check('21.1 a card that names a company moves the board known under that name ahead', r.ok && JSON.stringify(named.names) === '["quiet","quietco"]' && q.nudgedAt >= t21 && q.dueAt > Date.now() + HOUR, { ok: r.ok, error: r.error, names: named.names, nudge: q.nudge, nudgedAt: q.nudgedAt });
  check('21.2 a card for another kind of role moves nothing, and a followed board keeps its own turn', sm.nudgedAt === undefined && sm.nudge === undefined && yo.pinned === true && yo.nudgedAt === undefined, { small: [sm.nudge, sm.nudgedAt], young: [yo.pinned, yo.tier, yo.nudgedAt] });
  await tick();
  const read21 = await until(async () => since(n).some((a) => a.path === '/v0/postings/quietco'));
  q = await boardRow('lever:quietco');
  check('21.3 the next round reads that board, a day before its own turn, and it waits no longer', read21 && q.nudge === undefined && q.okAt >= t21 && !since(n).some((a) => /smalllist/.test(a.path)), { asked: paths(n), nudge: q.nudge, okAt: q.okAt - t21 });

  // The same card tomorrow, and another job at the same company a minute later.
  await cold('lever:quietco', { nudgedAt: q.nudgedAt });
  r = await call({ type: 'jobright.cards', cards: [card('cccc1', 'Quiet Co.', 'Senior Full Stack Engineer'), card('cccc5', 'Quiet Co', 'Staff Full Stack Engineer')] });
  q = await boardRow('lever:quietco');
  const sights = await rows('sightings');
  const src = (await local('feed:sources'))?.jobright;
  check('21.4 a card shown again counts once, and one board is not moved ahead twice in half an hour', r.ok && q.nudge === undefined && sights.length === 5 && sights.every((x) => x.profileId === 'default' && x.site === 'jobright') && sights.find((x) => x.key === jrId('cccc1'))?.did === 'nudged' && sights.find((x) => x.key === jrId('cccc5'))?.did === 'none' && src?.today.cards === 5 && src.today.nudged === 1 && src.today.learned === 0, { nudge: q.nudge, sights: sights.map((x) => [x.company, x.did]), src });

  // A job Jobright shows for the first time, with an apply link on a board Sobot already knows.
  const t21b = Date.now();
  n = asked.length;
  r = await call({ type: 'jobright.detail', job: { id: jrId('cccc6'), title: 'Full Stack Engineer', company: 'Acme', location: 'United States', remote: true, url: `https://jobright.ai/jobs/info/${jrId('cccc6')}`, applyUrl: 'https://job-boards.greenhouse.io/acmelist/jobs/4242', description: 'Acme is hiring a full stack engineer.', companyInfo: { size: '11-50', founded: THIS_YEAR - 2 } } });
  const al = await boardRow('greenhouse:acmelist');
  await tick();
  const read21b = await until(async () => since(n).some((a) => a.path === '/v1/boards/acmelist/jobs'));
  check('21.5 a new Jobright job whose apply link is on a board Sobot reads moves that board ahead too', r.ok && al.nudgedAt >= t21b && read21b, { ok: r.ok, error: r.error, nudgedAt: al.nudgedAt, asked: paths(n) });

  // With reading switched off nothing is moved: it would only wait.
  await settings({ feedOn: false });
  await cold('ashby:smalllist');
  r = await call({ type: 'jobright.cards', cards: [card('cccc7', 'Small List Co', 'Senior Full Stack Engineer')] });
  const off21 = await boardRow('ashby:smalllist');
  check('21.6 with reading switched off no board is moved ahead', r.ok && off21.nudge === undefined && off21.nudgedAt === undefined, [off21.nudge, off21.nudgedAt]);
  // As the earlier parts left it: a board from the public list has no turn while the list is off.
  for (const id of ['lever:quietco', 'ashby:smalllist', 'greenhouse:acmelist']) {
    const { dueAt: _d, ...b } = await boardRow(id);
    await put('boards', b);
  }
  await goTab('watchlist');
  const line21 = await page.locator('#feed [data-feed="named"]').innerText({ timeout: 8000 }).catch(() => '');
  check('21.7 the Job boards card says what the job site brought today', /^Today Jobright showed 6 new job cards: 1 board moved ahead to be read at once\.$/.test(line21.trim()), line21);
}

// ================================================= 15. The page ========================================================
say('15. the Companies page');
await goTab('watchlist');
await page.waitForSelector('#feed-problems li[data-board="workable:smallco"]');
const feedText = await page.innerText('#feed');
const status15 = (await call({ type: 'feed.status' })).data;
const tiles = await page.locator('#feed .facts').first().innerText();
check('15.1 the Job boards card shows how many boards are read and today\'s counts', /Sobot reads \d+ company boards/.test(feedText) && /New postings/i.test(tiles) && new RegExp(`Kept as jobs\\s+${status15.run.kept}`, 'i').test(tiles) && new RegExp(`New postings\\s+${status15.run.fresh}`, 'i').test(tiles), tiles.replace(/\s+/g, ' '));
await page.click('#feed-sites-box summary');
check('15.2 it shows the paused site at once, and every system behind its summary', /Workable: paused until/.test(await page.innerText('#feed-paused li[data-site="workable"]')) && /job systems fine, \d+ paused/.test(await page.innerText('#feed-sites-box summary')) && /Greenhouse: fine/.test(await page.innerText('#feed-sites li[data-site="greenhouse"]')));
const prob = page.locator('#feed-problems li[data-board="workable:smallco"]');
check('15.3 a board with a problem, with what happened and its Try again button', /does not exist any more/.test(await prob.innerText()) && (await prob.locator('button', { hasText: 'Try again' }).count()) === 1, await prob.innerText());
n = asked.length;
await prob.locator('button', { hasText: 'Try again' }).click();
await page.waitForSelector('#feed .err');
check('15.4 Try again on a Workable board that is gone asks nothing and says what to do', /copy its address and follow it again/.test(await page.innerText('#feed .err')) && !since(n).length, await page.innerText('#feed .err'));
await page.click('#feed-skips summary');
await page.waitForTimeout(800);
const skipsText = await page.innerText('#feed-skips');
const hybrid = (await page.locator('#feed-skips li', { hasText: 'Staff Full Stack Engineer' }).allInnerTexts())[0] ?? '';
check('15.5 the left-out list holds the hybrid posting with its reason', /New York/.test(hybrid) && /remote|hybrid|on site/i.test(hybrid.split('\n').slice(1).join(' ')), hybrid || skipsText.slice(0, 300));
if (out) await page.screenshot({ path: path.join(out, 'feed-companies.png'), fullPage: true });

// ================================================= 23. Logos and startup facts ==========================================
say('23. logos and startup facts');
{
  const withPage = (j) => /^https:\/\/(job-boards\.greenhouse\.io|jobs\.(eu\.)?lever\.co|jobs\.ashbyhq\.com)\//.test(j.applyUrl ?? j.url ?? '');
  // Rounds go on until every company's page was read: a round reads a few.
  for (let i = 0; i < 12 && (await local('enrich:fresh')); i++) await tick();
  let jobs = await rows('jobs');
  const paged = jobs.filter(withPage);
  const logoOk = paged.filter((j) => /^https:\/\/cdn\.example\.com\/logos\/[^/]+\.png$/.test(j.logo ?? ''));
  check('23.1 a job from a company board has the logo its board page shows', paged.length >= 3 && logoOk.length === paged.length, { jobs: paged.length, withLogo: logoOk.length, sample: paged.find((j) => !logoOk.includes(j))?.applyUrl });
  const boardPages = pagesAsked.filter((p) => !p.startsWith('yc-oss'));
  check('23.2 each board page was asked for once', boardPages.length >= 1 && new Set(boardPages).size === boardPages.length, boardPages.slice(0, 8));
  check('23.3 the list of YC companies was asked for once', pagesAsked.filter((p) => p.startsWith('yc-oss')).length === 1, pagesAsked.filter((p) => p.startsWith('yc-oss')).length);

  // A company in the list: its size, batch and website are filled in, and what the job already had stays.
  const bare = jobs.find((j) => !j.companyInfo?.size && !j.companyDomain && j.company.replace(/[^a-z0-9]/gi, '').length >= 4);
  ycNames = bare ? [bare.company] : [];
  await setLocal({ 'yc:state': {}, 'enrich:fresh': true });
  await tick();
  jobs = await rows('jobs');
  const now = bare && jobs.find((j) => j.id === bare.id);
  check('23.4 a job at a company in the YC list gets its size, batch and website, and keeps its own logo', !!now && now.companyInfo?.size === '12' && now.companyInfo?.founded === 2024 && now.companyInfo?.stage === 'YC Summer 2024' && now.companyDomain === 'listed.example' && (bare.logo ? now.logo === bare.logo : now.logo === 'https://cdn.example.com/yc/listed.png'), now && { company: now.company, info: now.companyInfo, domain: now.companyDomain, logo: now.logo });
  await goTab('jobs');
  await page.selectOption('select[aria-label="Kind of company"]', 'yes');
  await page.waitForTimeout(400);
  const startups = await page.locator('tbody tr[data-job]').count();
  const tagged = await page.locator('tbody tr[data-job] .tag.good', { hasText: 'Startup' }).count();
  await page.selectOption('select[aria-label="Kind of company"]', '');
  check('23.5 the Jobs page can show startups only', startups >= 1 && tagged <= startups, { startups, tagged });
}

// ================================================= 2. Polite requests (the whole run) ==================================
say('2. how every board request was made');
await arm();
const boardCalls = calls.filter((c) => Object.keys(GAP).some((h) => c.url.startsWith(`https://${h}/`)));
check('2.1 every board request went out without cookies and without the cache', boardCalls.length > 20 && boardCalls.every((c) => c.credentials === 'omit' && c.cache === 'no-store') && asked.every((a) => !a.cookie), { seen: boardCalls.length, bad: boardCalls.filter((c) => c.credentials !== 'omit' || c.cache !== 'no-store').slice(0, 3) });
const overlap = [];
const short = [];
for (const host of Object.keys(GAP)) {
  const list = asked.filter((a) => a.host === host && !(host === 'apply.workable.com' && !a.path.startsWith('/api/'))).sort((a, b) => a.t - b.t);
  for (let i = 1; i < list.length; i++) {
    // A request on its way when the worker was stopped (14) has nobody waiting for it any more, and the next worker cannot know of it.
    const cut = list[i - 1].t <= stoppedAt && stoppedAt <= list[i - 1].done;
    if (list[i].t < list[i - 1].done && !cut) overlap.push(`${host} ${list[i - 1].path} / ${list[i].path}`);
    // A little room for the time the request takes to reach this script.
    if (list[i].t - list[i - 1].t < GAP[host] - 150) short.push(`${host} ${list[i].t - list[i - 1].t}ms`);
  }
}
check('2.2 never two requests at the same time to one site', !overlap.length, overlap.slice(0, 5));
check('2.3 between two requests to one site, at least the pace\'s gap', !short.length, short.slice(0, 5));

// ================================================= What else ===========================================================
check('16.1 nothing was asked of any other address, and no application form was opened', !outside.length && !forms.length, { outside: [...new Set(outside)].slice(0, 5), forms });
check('16.2 no page errors in the dashboard', !pageErrors.length, pageErrors.slice(0, 3));
const log = await rows('log');
say(`log: ${log.slice(-12).map((l) => `${l.level}: ${l.message}`).join(' | ')}`);
say(`requests to board hosts: ${asked.length}; AI requests: ${ai.length}; worker starts seen: ${arms}`);
say(`done, ${fail} failed`);
await ctx.close();
process.exitCode = fail ? 1 : 0;
