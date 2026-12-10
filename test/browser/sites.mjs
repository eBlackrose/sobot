// The public feeds of job sites in the built extension, against stand-ins. Nothing leaves the machine: every job site and board host
// is answered here with made-up jobs, and any other address the extension asks for is refused and fails the run.
// No form is filled or submitted and no email is sent.
import { chromium } from 'playwright';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BOARD_HOSTS, PAGE_HOSTS, SITE_HOSTS } from './standins.mjs';

const t0 = Date.now();
const at = () => `${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s`;
const say = (s) => console.log(`[${at()}] ${s}`);
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${ok ? '' : JSON.stringify(extra)}`);
  if (!ok) fail++;
};
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const secs = (ms) => Math.floor(ms / 1000);

// ---- what the stand-in sites answer -------------------------------------------------------------------------------------
const rok = (id, company, position, location, ageMs) => ({ id: String(id), epoch: secs(Date.now() - ageMs), company, position, location, description: '<p>Fully remote. React and Node.js.</p>', salary_min: 120000, salary_max: 150000, url: `https://remoteOK.com/remote-jobs/remote-job-${id}`, apply_url: `https://remoteOK.com/remote-jobs/remote-job-${id}` });
const site = {
  remoteok: [
    { last_updated: 1, legal: 'Please link back to Remote OK.' },
    // A company Sobot knows a board for, one it does not, a role that does not fit, and a job from weeks ago.
    rok(501, 'Acme, Inc.', 'Senior Full Stack Engineer', 'USA', HOUR),
    rok(502, 'Nimbus Works', 'Senior Full Stack Engineer', 'USA', 2 * HOUR),
    rok(503, 'Nimbus Works', 'Office Manager', 'USA', 2 * HOUR),
    rok(504, 'Oldtimer Co', 'Full Stack Engineer', 'USA', 40 * DAY),
  ],
  hnThreads: { hits: [{ objectID: '9001', title: 'Ask HN: Who wants to be hired? (December 2026)' }, { objectID: '9000', title: 'Ask HN: Who is hiring? (December 2026)' }] },
  hnComments: {
    hits: [
      { objectID: '9101', parent_id: 9000, story_id: 9000, created_at_i: secs(Date.now() - HOUR), comment_text: 'Bright Labs (YC W25) | Senior Full Stack Engineer | REMOTE (US) | Full-time | <a href="https:&#x2F;&#x2F;jobs.ashbyhq.com&#x2F;brightlabs&#x2F;11aa" rel="nofollow">https:&#x2F;&#x2F;jobs.ashbyhq.com&#x2F;brightlabs&#x2F;11aa</a><p>We build lab software in TypeScript.' },
      { objectID: '9102', parent_id: 9000, story_id: 9000, created_at_i: secs(Date.now() - 2 * HOUR), comment_text: 'SEEKING WORK | Remote | Python<p>Ten years of experience.' },
      { objectID: '9103', parent_id: 9101, story_id: 9000, created_at_i: secs(Date.now() - 30 * MIN), comment_text: 'Is this role open to Canada?' },
      { objectID: '9104', parent_id: 9000, story_id: 9000, created_at_i: secs(Date.now() - 3 * HOUR), comment_text: 'Solo Studio | Senior Full Stack Engineer | REMOTE (US) | Full-time<p>Fully remote in the United States. Write to jobs at our site.' },
    ],
  },
  wwrMode: 'check',
  jobicyMode: '429',
};
const json = (body, extra = {}) => ({ status: 200, type: 'application/json', body: JSON.stringify(body), ...extra });
function answer(u) {
  if (u.host === 'remoteok.com' && u.pathname === '/api') return json(site.remoteok);
  if (u.host === 'hn.algolia.com' && u.pathname === '/api/v1/search_by_date') return (u.searchParams.get('tags') ?? '').includes('author_whoishiring') ? json(site.hnThreads) : json(site.hnComments);
  if (u.host === 'weworkremotely.com') return { status: 200, type: 'text/html', body: '<!doctype html><html><body>Checking your browser before you continue</body></html>' };
  if (u.host === 'jobicy.com') return { status: 429, type: 'application/json', body: '{}', headers: { 'Retry-After': '120' } };
  // Company boards: the two the test knows, each with one posting.
  if (u.host === 'boards-api.greenhouse.io' && u.pathname === '/v1/boards/acme/jobs') return json({ jobs: [{ id: 1, title: 'Senior Full Stack Engineer', absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/1', location: { name: 'Remote - US' }, first_published: new Date(Date.now() - 3 * DAY).toISOString(), company_name: 'Acme' }] });
  if (u.host === 'boards-api.greenhouse.io' && u.pathname === '/v1/boards/acme/jobs/1') return json({ id: 1, title: 'Senior Full Stack Engineer', absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/1', location: { name: 'Remote - US' }, first_published: new Date(Date.now() - 3 * DAY).toISOString(), company_name: 'Acme', content: '<p>Fully remote in the United States. React and Node.js.</p>' });
  if (u.host === 'api.ashbyhq.com' && u.pathname === '/posting-api/job-board/brightlabs') return json({ jobs: [{ id: '11aa', title: 'Senior Full Stack Engineer', location: 'Remote - US', workplaceType: 'Remote', isListed: true, publishedAt: new Date(Date.now() - HOUR).toISOString(), jobUrl: 'https://jobs.ashbyhq.com/brightlabs/11aa', applyUrl: 'https://jobs.ashbyhq.com/brightlabs/11aa/application', descriptionPlain: 'Fully remote in the United States. TypeScript.' }] });
  if (u.host === 'boards-api.greenhouse.io' && u.pathname === '/v1/boards/harborlabs/jobs') return json({ jobs: [] });
  return { status: 404, type: 'application/json', body: '{}' };
}

// ---- a job site as a page: a made-up list in the shape of Built In's -----------------------------------------------------------
const biCard = (id, company, title, place, age) =>
  `<div data-id="job-card" id="job-card-${id}"><a data-id="company-title" href="/company/c${id}"><span>${company}</span></a><h2><a data-id="job-card-title" href="/job/${title.toLowerCase().replace(/\W+/g, '-')}/${id}">${title}</a></h2><div><span>${age}</span>${place.map((p) => `<span>${p}</span>`).join('')}</div><button>Save</button></div>`;
const builtin = {
  cards: [
    // A company Sobot knows a board for, one it does not, a role that does not fit, and a job from weeks ago.
    biCard(7700001, 'Harbor Labs', 'Senior Full Stack Engineer', ['Remote', 'United States'], '1 Hour Ago'),
    biCard(7700002, 'Pine Street Robotics', 'Senior Full Stack Engineer', ['Remote', 'United States'], '2 Hours Ago'),
    biCard(7700003, 'Pine Street Robotics', 'Office Manager', ['In-Office', 'Chicago, IL'], '2 Hours Ago'),
    biCard(7700004, 'Greybeard Systems', 'Full Stack Engineer', ['Remote', 'United States'], '45 Days Ago'),
  ],
};
const builtinPage = (u) => {
  if (u.pathname === '/jobs/remote') return `<!doctype html><html><head><title>Remote jobs</title></head><body><nav><a href="/jobs">Jobs</a><a href="/companies">Companies</a></nav><div id="list">${builtin.cards.join('')}</div></body></html>`;
  // A check for robots, with a job card under it that must not be read.
  if (u.pathname === '/jobs/checking') return `<!doctype html><html><head><title>Just a moment...</title></head><body><p>Checking your browser before you continue.</p>${biCard(7700009, 'Behind The Check Co', 'Senior Full Stack Engineer', ['Remote', 'United States'], '1 Hour Ago')}${biCard(7700010, 'Also Behind Co', 'Senior Full Stack Engineer', ['Remote', 'United States'], '1 Hour Ago')}</body></html>`;
  return undefined;
};

// ---- browser ------------------------------------------------------------------------------------------------------------
// Chrome's own question ("allow Sobot to read this site?") cannot be answered by a test. So the test loads a copy of the build
// whose manifest already allows the stand-in for Built In; the reader's own switch still starts off.
const ext = await mkdtemp(path.join(tmpdir(), 'sobot-ext-'));
await cp(path.resolve(process.env.SOBOT_OUT || 'dist'), ext, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(ext, 'manifest.json'), 'utf8'));
manifest.host_permissions.push('https://builtin.com/*', 'https://www.builtin.com/*');
await writeFile(path.join(ext, 'manifest.json'), JSON.stringify(manifest, null, 2));
const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'sobot-sites-')), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1400, height: 1000 },
  // No host name resolves: a request that gets past the routes below fails instead of leaving the machine.
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--host-resolver-rules=MAP * ~NOTFOUND'],
});
const outside = [];
await ctx.route('**/*', (r) => {
  const url = r.request().url();
  if (!/^https?:/.test(url)) return r.continue();
  outside.push(url);
  return r.abort('blockedbyclient');
});
// The list of YC companies and the board pages a logo is read from: not part of this test. They answer "not here", which Sobot takes as no logo.
for (const host of PAGE_HOSTS) await ctx.route(`https://${host}/**`, (r) => r.fulfill({ status: 404, contentType: "text/plain", body: "" }));
/** Every request to a job site or a board host. */
const asked = [];
for (const host of [...BOARD_HOSTS, ...SITE_HOSTS]) {
  await ctx.route(`https://${host}/**`, async (r) => {
    const req = r.request();
    const u = new URL(req.url());
    const headers = await req.allHeaders();
    const got = answer(u);
    asked.push({ t: Date.now(), host: u.host, path: u.pathname, query: u.search, status: got.status, cookie: headers.cookie, inm: headers['if-none-match'] });
    await r.fulfill({ status: got.status, contentType: got.type ?? 'application/json', headers: got.headers ?? {}, body: got.body ?? '' }).catch(() => {});
  });
}
/** Every request to the stand-in for Built In: only the pages the test itself opens may be in here. */
const builtinAsked = [];
await ctx.route('https://builtin.com/**', async (r) => {
  const u = new URL(r.request().url());
  if (u.pathname !== '/favicon.ico') builtinAsked.push({ path: u.pathname, kind: r.request().resourceType() });
  const body = builtinPage(u);
  await r.fulfill(body ? { status: 200, contentType: 'text/html', body } : { status: 404, contentType: 'text/html', body: 'Not found' }).catch(() => {});
});
// The pages of the job sites and of the application forms: none may be opened by Sobot.
const opened = [];
function stubs() {
  if (globalThis.__sites) return false;
  const F = (globalThis.__sites = { notes: [], tabs: [], patrol: [] });
  const realCreate = chrome.tabs.create.bind(chrome.tabs);
  chrome.tabs.create = (o) => {
    // A saved search on the stand-in for Built In is opened for real; any other page Sobot opens is written down and replaced.
    // A tab the extension opens by itself is not reliably caught by the stand-in pages, so it is handed a spare tab the test opened.
    if ((o.url ?? '').startsWith('https://builtin.com/')) {
      F.patrol.push({ url: o.url, active: o.active });
      return chrome.tabs.query({}).then((all) => {
        const t = all.find((x) => x.url === 'about:blank');
        if (!t) throw new Error('test: no spare tab left');
        return chrome.tabs.update(t.id, { url: o.url });
      });
    }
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
const notes = [];
/** The pages Sobot opened by itself on the stand-in for Built In. */
const patrolled = [];
const arm = async () => {
  for (let i = 0; i < 50; i++) {
    const w = worker();
    try {
      if (!w) throw new Error('no worker');
      const got = await w.evaluate(() => {
        const F = globalThis.__sites;
        return F ? { notes: F.notes.splice(0), tabs: F.tabs.splice(0), patrol: F.patrol.splice(0) } : undefined;
      });
      if (got) {
        notes.push(...got.notes);
        patrolled.push(...got.patrol);
        opened.push(...got.tabs.filter((u) => /^https?:/.test(u ?? '')));
      }
      await w.evaluate(stubs);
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
const goTab = async (tab) => {
  await page.click(`nav button[data-tab="${tab}"]`);
  await page.waitForTimeout(900);
};
const until = async (ok, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (await ok()) return true;
    await page.waitForTimeout(250);
  }
  return false;
};
const to = (host) => asked.filter((a) => a.host === host);
const line = (id) => page.locator(`#sources li[data-source="${id}"]`).innerText();

// The person: Ada. Autopilot off, no AI scoring; reading boards on, as a new install has it.
await page.evaluate(async () => {
  const base = (await chrome.storage.local.get('profile:default'))['profile:default'] ?? {};
  await chrome.storage.local.set({ 'profile:default': { ...base, id: 'default', firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', country: 'United States', resumeText: 'Ada Lovelace. Senior full-stack engineer, 8 years of TypeScript, React and Node.js.' } });
});
await settings({ feedOn: true, feedPace: 'fast', feedDirectory: false, feedScoresPerDay: 0, autopilot: false });
// A company board Sobot already knows, read three hours ago, with its own turn a day away.
await put('boards', { id: 'greenhouse:acme', ats: 'greenhouse', token: 'acme', name: 'Acme', origin: 'learned', tier: 'cold', dueAt: Date.now() + DAY, okAt: Date.now() - 3 * HOUR, readAt: Date.now() - 3 * DAY, ids: ['1'], gone1: [], todo: [], fails: 0, open: 1, names: ['acme'] });
await put('boards', { id: 'greenhouse:harborlabs', ats: 'greenhouse', token: 'harborlabs', name: 'Harbor Labs', origin: 'learned', tier: 'cold', dueAt: Date.now() + DAY, okAt: Date.now() - 3 * HOUR, readAt: Date.now() - 3 * DAY, ids: [], gone1: [], todo: [], fails: 0, open: 0, names: ['harbor', 'harborlabs'] });
await page.waitForTimeout(500);

// ================================================= 1. Off until switched on =============================================
say('1. every job site is off until it is switched on');
await goTab('sources');
await page.waitForSelector('#sources li[data-source]');
let st = (await call({ type: 'sites.status' })).data;
const shown = await page.locator('#sources li[data-source]').count();
check('1.1 the card lists every job site, each switched off, and nothing was asked of any of them', st.length === 8 && st.every((r) => r.on === false) && shown === 8 && SITE_HOSTS.every((h) => to(h).length === 0), { st: st.map((r) => [r.id, r.on]), shown, asked: asked.map((a) => a.host) });
check('1.2 a site that is off says so', /Off\./.test(await line('remoteok')), await line('remoteok'));

// ================================================= 2. A feed of jobs ====================================================
say('2. Remote OK: a known company is read early, an unknown one becomes a job to apply to on the site');
const t2 = Date.now();
await page.click('[data-source-switch="remoteok"]');
await until(async () => ((await local('site:remoteok'))?.at ?? 0) >= t2);
await arm();
let jobs = await rows('jobs');
let acme = await boardRow('greenhouse:acme');
const kept = jobs.filter((j) => j.source === 'site');
const nimbus = kept[0];
check('2.1 switching it on reads the feed once, without cookies', to('remoteok.com').length === 1 && to('remoteok.com')[0].path === '/api' && !to('remoteok.com')[0].cookie && (await local('settings')).sites.join() === 'remoteok', to('remoteok.com'));
check('2.2 the company Sobot has a board for is not kept from the site: its own board is moved ahead instead', acme.nudgedAt >= t2 && !jobs.some((j) => j.source === 'site' && /acme/i.test(j.company)), { nudgedAt: acme.nudgedAt, kept: kept.map((j) => j.company) });
check('2.3 the fitting job of a company without a board is kept once, with the site named and its page as the link', kept.length === 1 && nimbus.company === 'Nimbus Works' && nimbus.via === 'remoteok' && nimbus.url === 'https://remoteok.com/remote-jobs/remote-job-502' && nimbus.applyUrl === nimbus.url && nimbus.ats === 'other' && nimbus.status === 'new' && nimbus.remote === true && nimbus.postedKind === 'feed' && /React/.test(nimbus.description ?? '') && nimbus.profileId === 'default', kept);
check('2.4 the other role and the job from weeks ago are not kept', !jobs.some((j) => /Office Manager/.test(j.title) || /Oldtimer/.test(j.company)), jobs.map((j) => [j.company, j.title]));
const read2 = await until(async () => asked.some((a) => a.path === '/v1/boards/acme/jobs'), 75_000);
acme = await boardRow('greenhouse:acme');
check('2.5 the feed reads that company\'s own board in its next round, a day before its turn', read2 && acme.okAt >= t2, { read2, okAt: acme.okAt - t2, nudge: acme.nudge });
await page.waitForSelector('#sources li[data-source="remoteok"]');
const l2 = await until(async () => /Today: 4 new job cards, 1 board read early, 1 job kept\./.test(await line('remoteok')), 20_000);
check('2.6 the card says when it was read and what it brought', l2, await line('remoteok'));

const n2 = to('remoteok.com').length;
let r = await call({ type: 'sites.read', id: 'remoteok' });
jobs = await rows('jobs');
const src = (await local('feed:sources')).remoteok;
check('2.7 a second read doubles nothing: no second job, no second count', r.ok && to('remoteok.com').length === n2 + 1 && jobs.filter((j) => j.source === 'site').length === 1 && src.today.cards === 4 && src.today.kept === 1 && src.today.nudged === 1, { ok: r.ok, error: r.error, src });
// A new job appears on the site.
site.remoteok.splice(1, 0, rok(505, 'Second Wind Labs', 'Staff Full Stack Engineer', 'Worldwide', 10 * MIN));
r = await call({ type: 'sites.read', id: 'remoteok' });
jobs = await rows('jobs');
const second = jobs.find((j) => j.company === 'Second Wind Labs');
check('2.8 a job that appears later is kept as a new one', r.ok && second?.source === 'site' && second.backlog !== true && second.location === 'Remote, Worldwide', second ?? r.error);

await goTab('jobs');
// The page reads the database again every few seconds.
await until(async () => (await page.locator('[data-way="self"]').count()) >= 2, 12_000);
const jobsText = await page.innerText('main');
const tags = await page.locator('[data-way="self"]').allInnerTexts();
check('2.9 the Jobs page names the site as the source and marks the job as one to apply to yourself', /via Remote OK/.test(jobsText) && tags.length >= 2 && tags.every((t) => t.trim() === 'Apply yourself'), { tags, has: /via Remote OK/.test(jobsText) });

// ================================================= 3. Hacker News =======================================================
say('3. Hacker News "Who is hiring?": the thread, then its postings');
await goTab('sources');
await page.waitForSelector('#sources li[data-source]');
const t3 = Date.now();
await page.click('[data-source-switch="hn"]');
await until(async () => ((await local('site:hn'))?.at ?? 0) >= t3);
const hn = to('hn.algolia.com');
const bright = await boardRow('ashby:brightlabs');
jobs = await rows('jobs');
const solo = jobs.find((j) => j.company === 'Solo Studio');
check('3.1 it looks the thread up, then asks for that thread\'s comments', hn.length === 2 && /author_whoishiring/.test(hn[0].query) && /story_9000/.test(hn[1].query), hn);
check('3.2 a posting with a link to the company\'s own board teaches Sobot that board, and is not kept from the site', bright?.origin === 'learned' && bright.name === 'Bright Labs' && !jobs.some((j) => j.source === 'site' && j.company === 'Bright Labs'), bright ?? 'no board');
check('3.3 a posting without such a link is kept, with the comment as its page; people looking for work and replies are not postings', solo?.via === 'hn' && solo.url === 'https://news.ycombinator.com/item?id=9104' && !jobs.some((j) => /SEEKING|Is this role/.test(`${j.company} ${j.title}`)) && (await local('feed:sources')).hn.today.cards === 2, { solo, hn: (await local('feed:sources')).hn });
r = await call({ type: 'sites.read', id: 'hn' });
const hn2 = to('hn.algolia.com').slice(2);
check('3.4 the next read asks only for comments newer than the newest it has', r.ok && hn2.length === 1 && /story_9000/.test(hn2[0].query) && /numericFilters=created_at_i%3E\d+|numericFilters=created_at_i>\d+/.test(hn2[0].query), hn2);

// ================================================= 4. A site that refuses ===============================================
say('4. a site that shows a check for robots, and one that says slow down');
const notes0 = notes.length;
await page.click('[data-source-switch="wwr"]');
await until(async () => !!(await local('site:wwr'))?.pausedUntil);
await arm();
const wwr = await local('site:wwr');
check('4.1 a web page where the feed should be pauses that site for a day, and the person is told once', to('weworkremotely.com').length === 1 && wwr.pausedUntil > Date.now() + 23 * HOUR && /check for robots/.test(wwr.error) && notes.slice(notes0).filter((n) => /We Work Remotely is paused/.test(n)).length === 1, { wwr, notes: notes.slice(notes0) });
r = await call({ type: 'sites.read', id: 'wwr' });
await arm();
check('4.2 it is not asked again while the pause runs, whoever asks', to('weworkremotely.com').length === 1 && notes.slice(notes0).length === 1, { asked: to('weworkremotely.com').length, notes: notes.slice(notes0) });
const l4 = await until(async () => /showed a check for robots instead of its feed/.test(await line('wwr')), 20_000);
const readNow = page.locator('#sources li[data-source="wwr"] button', { hasText: 'Read now' });
check('4.3 the card says why, and "Read now" waits for the pause to end', l4 && (await readNow.isDisabled()), await line('wwr'));
await page.click('[data-source-switch="jobicy"]');
await until(async () => !!(await local('site:jobicy'))?.pausedUntil);
const jobicy = await local('site:jobicy');
check('4.4 "too many requests" pauses that site for hours, not the others', to('jobicy.com').length === 1 && jobicy.pausedUntil > Date.now() + 5 * HOUR && /slow down \(429\)/.test(jobicy.error) && !(await local('site:remoteok')).pausedUntil, jobicy);

// ================================================= 5. The timer =========================================================
say('5. the timer reads a feed when its hour is over (this waits for the next full minute)');
const n5 = to('remoteok.com').length;
const rokState = await local('site:remoteok');
check('5.1 a feed that was just read is not due for an hour', rokState.nextAt > Date.now() + 55 * MIN, rokState.nextAt - Date.now());
await setLocal({ 'site:remoteok': { ...rokState, nextAt: Date.now() - 1000 } });
const timed = await until(async () => to('remoteok.com').length > n5, 80_000);
check('5.2 once it is due, the one-minute timer reads it without anybody asking', timed && to('weworkremotely.com').length === 1 && to('jobicy.com').length === 1, { timed, wwr: to('weworkremotely.com').length });
// Switched off: nothing more, due or not.
await page.click('[data-source-switch="remoteok"]');
await page.waitForTimeout(500);
check('5.3 switching a site off takes it out of the settings', !(await local('settings')).sites.includes('remoteok'), (await local('settings')).sites);

// ================================================= 6. A site read in your own tab =======================================
say('6. Built In, read in a tab the person opened');
await goTab('sources');
await page.waitForSelector('#readers li[data-reader]');
const readerLine = (id) => page.locator(`#readers li[data-reader="${id}"]`).innerText();
const registered = async () => (await worker().evaluate(() => chrome.scripting.getRegisteredContentScripts())).map((x) => x.id);
const seenOn = async () => (await rows('sightings')).filter((x) => x.site === 'builtin');
let rd = (await call({ type: 'readers.status' })).data;
check('6.1 the card lists five sites, each switched off, and no reader is started', rd.length === 5 && rd.every((x) => x.on === false) && (await page.locator('#readers li[data-reader]').count()) === 5 && (await registered()).length === 0 && /Off\./.test(await readerLine('builtin')), { rd, registered: await registered() });

const tab = await ctx.newPage();
await tab.addInitScript(() => {
  window.__clicks = 0;
  addEventListener('click', () => window.__clicks++, true);
});
await tab.goto('https://builtin.com/jobs/remote');
await tab.waitForTimeout(3000);
const html0 = await tab.evaluate(() => document.documentElement.outerHTML);
check('6.2 while it is off, a page of that site is not read', (await seenOn()).length === 0 && !(await local('reader:builtin')) && (await tab.locator('[data-id="job-card"]').count()) === 4, await seenOn());
r = await call({ type: 'site.cards', site: 'builtin', cards: [{ key: '9999999', title: 'Senior Full Stack Engineer', company: 'Forged Co', url: 'https://builtin.com/job/x/9999999' }] });
check('6.3 cards are taken only from a tab of that site: the same message from another page is ignored', r.ok && r.data.took === 0 && (await seenOn()).length === 0, r);

// LinkedIn: the first click shows the warning and switches nothing on.
await page.click('[data-reader-switch="linkedin"]');
const warned = await page.locator('[data-reader-warning="linkedin"]').innerText().catch(() => '');
await page.click('[data-reader-warning="linkedin"] button:has-text("Leave it off")');
check('6.4 LinkedIn shows its warning first and stays off when the person leaves it', /can limit or close an account/.test(warned) && !((await local('settings')).readers ?? []).includes('linkedin') && (await page.locator('[data-reader-warning]').count()) === 0, warned);

await page.click('[data-reader-switch="builtin"]');
const on6 = await until(async () => (await registered()).includes('reader-builtin'));
rd = (await call({ type: 'readers.status' })).data;
check('6.5 switching Built In on starts its reader, and only that one', on6 && (await registered()).join() === 'reader-builtin' && (await local('settings')).readers.join() === 'builtin' && rd.find((x) => x.id === 'builtin').on && /Open a list of jobs on Built In/.test(await readerLine('builtin')), { registered: await registered(), line: await readerLine('builtin') });

const t6 = Date.now();
const loads0 = builtinAsked.length;
await tab.reload();
await until(async () => (await seenOn()).length >= 4);
jobs = await rows('jobs');
let harbor = await boardRow('greenhouse:harborlabs');
const pine = jobs.filter((j) => j.via === 'builtin');
let seen6 = await seenOn();
check('6.6 the cards on the page are read once each', seen6.length === 4 && seen6.every((x) => x.profileId === 'default' && x.at >= t6), seen6.map((x) => [x.key, x.did]));
check('6.7 the company Sobot has a board for is not kept from the site: its own board is moved ahead', harbor.nudgedAt >= t6 && !jobs.some((j) => /harbor/i.test(j.company)) && seen6.find((x) => x.company === 'Harbor Labs')?.did === 'nudged', { nudgedAt: harbor.nudgedAt, did: seen6.map((x) => [x.company, x.did]) });
check('6.8 the fitting job of a company without a board is kept, with the site named and its page as the only link', pine.length === 1 && pine[0].company === 'Pine Street Robotics' && pine[0].title === 'Senior Full Stack Engineer' && pine[0].source === 'site' && pine[0].url === 'https://builtin.com/job/senior-full-stack-engineer/7700002' && pine[0].applyUrl === pine[0].url && pine[0].location === 'Remote, United States' && Math.abs(Date.now() - 2 * HOUR - pine[0].postedAt) < 5 * MIN, pine);
check('6.9 the other role and the job from weeks ago are not kept', !jobs.some((j) => j.via === 'builtin' && (/Office Manager/.test(j.title) || /Greybeard/.test(j.company))), jobs.filter((j) => j.via === 'builtin').map((j) => [j.company, j.title]));

await tab.reload();
await tab.waitForTimeout(3500);
const html1 = await tab.evaluate(() => document.documentElement.outerHTML);
jobs = await rows('jobs');
check('6.10 the same page again doubles nothing', (await seenOn()).length === 4 && jobs.filter((j) => j.via === 'builtin').length === 1 && (await local('feed:sources')).builtin.today.cards === 3, { seen: (await seenOn()).length, src: (await local('feed:sources')).builtin });

// A card the site adds while the page is open (the test adds it, as the site's own script would).
await tab.evaluate((html) => document.querySelector('#list').insertAdjacentHTML('beforeend', html), biCard(7700005, 'Lantern Bio', 'Senior Full Stack Engineer', ['Remote', 'United States'], '5 Minutes Ago'));
const later = await until(async () => (await rows('jobs')).some((j) => j.company === 'Lantern Bio'), 12_000);
check('6.11 a card that appears later on the open page is read too', later && (await seenOn()).length === 5, (await seenOn()).map((x) => x.company));

const feel = await tab.evaluate(() => ({ clicks: window.__clicks, y: window.scrollY, focus: document.activeElement?.tagName }));
const mine6 = builtinAsked.slice(loads0);
check('6.12 the reader only looked: the page is as the site sent it, nothing was pressed or moved, and the site was asked for nothing', html1 === html0 && feel.clicks === 0 && feel.y === 0 && feel.focus === 'BODY' && mine6.length === 2 && mine6.every((a) => a.kind === 'document' && a.path === '/jobs/remote'), { same: html1 === html0, feel, mine6 });
const l6 = await until(async () => /Last looked .*Today: 4 new job cards, 1 board read early, 2 jobs kept\./.test(await readerLine('builtin')), 25_000);
check('6.13 the card says when it last looked and what the cards brought', l6, await readerLine('builtin'));

// A check for robots where the list should be.
const notes6 = notes.length;
await tab.goto('https://builtin.com/jobs/checking');
const walled = await until(async () => (await local('reader:builtin'))?.wall === 'check');
await arm();
const l6w = await until(async () => /showed a check for robots\. Sobot read nothing there/.test(await readerLine('builtin')), 25_000);
check('6.14 on a page with a check for robots nothing is read; the card says so and nobody is rung up, since the person is looking at it', walled && (await seenOn()).length === 5 && l6w && notes.length === notes6, { wall: (await local('reader:builtin'))?.wall, seen: (await seenOn()).length, line: await readerLine('builtin'), notes: notes.slice(notes6) });

await goTab('jobs');
await until(async () => /via Built In/.test(await page.innerText('main')), 12_000);
check('6.15 the Jobs page names Built In as the source', /via Built In/.test(await page.innerText('main')));

await goTab('sources');
await page.waitForSelector('#readers li[data-reader]');
await page.click('[data-reader-switch="builtin"]');
const off6 = await until(async () => (await registered()).length === 0);
builtin.cards.push(biCard(7700006, 'Tidewater Apps', 'Senior Full Stack Engineer', ['Remote', 'United States'], '1 Hour Ago'));
await tab.goto('https://builtin.com/jobs/remote');
await tab.waitForTimeout(3500);
check('6.16 switched off, its reader is stopped and the next page of that site is not read', off6 && (await local('settings')).readers.length === 0 && (await seenOn()).length === 5 && (await tab.locator('[data-id="job-card"]').count()) === 5 && !(await rows('jobs')).some((j) => j.company === 'Tidewater Apps'), { registered: await registered(), seen: (await seenOn()).length });
await tab.close();

// ================================================= 7. The patrol ========================================================
say('7. Sobot opens a saved search on Built In by itself');
const builtinTabs = () => ctx.pages().filter((p) => p.url().startsWith('https://builtin.com'));
const patrolText = () => page.locator('[data-patrol-line="builtin"]').innerText();
const pst = () => local('patrol:builtin');
/** A blank tab for the patrol to use (see the stand-in for chrome.tabs.create); the dashboard stays the page in front. */
const spare = async () => {
  await ctx.newPage();
  await page.bringToFront();
};
await page.click('[data-reader-switch="builtin"]');
await until(async () => (await registered()).includes('reader-builtin'));
await page.waitForSelector('[data-patrol="builtin"]');
check('7.1 opening pages by itself is off, and its switch waits for a saved search', (await page.locator('[data-patrol-switch="builtin"]').isDisabled()) && /Save the address of a search on Built In first/.test(await patrolText()) && !((await local('settings')).patrolSites ?? []).length && (await page.locator('[data-patrol]').count()) === 1, await patrolText());

await page.click('[data-patrol-edit="builtin"]');
await page.fill('[data-patrol-urls="builtin"]', 'https://www.indeed.com/jobs?q=engineer\nbuiltin.com/jobs/remote');
await page.click('[data-patrol-save="builtin"]');
await until(async () => ((await local('settings')).patrolUrls?.builtin ?? []).length === 1);
const err7 = await page.locator('[data-patrol="builtin"] .err').allInnerTexts();
check('7.2 an address of another site is refused in plain words, and the good one is saved', (await local('settings')).patrolUrls.builtin.join() === 'https://builtin.com/jobs/remote' && err7.length === 1 && /not a page Sobot reads on Built In/.test(err7[0]), err7);
await page.click('[data-patrol-edit="builtin"]');

r = await call({ type: 'patrol.now', id: 'builtin' });
await arm();
check('7.3 with its switch off no page is opened, whoever asks', !r.ok && /open by itself/.test(r.error) && patrolled.length === 0 && /^Off\. When on, Sobot opens your search in a background tab/.test(await patrolText()), { r, patrolled });

await page.click('[data-patrol-switch="builtin"]');
await until(async () => ((await local('settings')).patrolSites ?? []).includes('builtin'));
builtin.cards.push(biCard(7700007, 'Juniper Health', 'Senior Full Stack Engineer', ['Remote', 'United States'], '10 Minutes Ago'));
const t7 = Date.now();
const loads7 = builtinAsked.length;
await spare();
r = await call({ type: 'patrol.now', id: 'builtin' });
await arm();
let ps = await pst();
jobs = await rows('jobs');
check('7.4 it opens the saved search in a background tab, one page, and closes the tab when the list was read', r.ok && patrolled.length === 1 && patrolled[0].url === 'https://builtin.com/jobs/remote' && patrolled[0].active === false && builtinTabs().length === 0 && builtinAsked.length === loads7 + 1 && builtinAsked.at(-1).kind === 'document', { r: r.error, patrolled, open: builtinTabs().map((p) => p.url()), asked: builtinAsked.slice(loads7) });
check('7.5 what the page listed is taken like any other card, and the next turn is 20 minutes away', jobs.some((j) => j.company === 'Juniper Health' && j.via === 'builtin') && ps.okAt >= t7 && !ps.error && !ps.pausedUntil && ps.today === 1 && Math.abs(ps.nextAt - t7 - 20 * MIN) < MIN, { ps, kept: jobs.filter((j) => j.via === 'builtin').map((j) => j.company) });
const took7 = Date.now() - t7;
check('7.6 the tab stays open only as long as the list needs', took7 < 20_000, took7);

// A form is being filled: nothing else is opened meanwhile.
await page.evaluate(() => chrome.storage.session.set({ queue: { running: false, jobId: 'made-up' } }));
r = await call({ type: 'patrol.now', id: 'builtin' });
await page.evaluate(() => chrome.storage.session.set({ queue: { running: false } }));
await arm();
check('7.7 while an application form is being filled no page is opened', !r.ok && /filling an application form/.test(r.error) && patrolled.length === 1, { r, patrolled });

// A check for robots where the search should be.
await settings({ patrolUrls: { builtin: ['https://builtin.com/jobs/checking'] } });
const notes7 = notes.length;
const seen7 = (await seenOn()).length;
await spare();
r = await call({ type: 'patrol.now', id: 'builtin' });
await arm();
ps = await pst();
const mine7 = notes.slice(notes7).filter((n) => /Built In/.test(n));
check('7.8 a check for robots closes the tab at once and stops the site for a day; the person is told once and nothing on the page is read', r.ok && patrolled.length === 2 && builtinTabs().length === 0 && ps.pausedUntil > Date.now() + 23 * HOUR && /showed a check for robots when Sobot opened your search\. Sobot never answers such a check/.test(ps.error) && mine7.length === 1 && /^Sobot stopped opening Built In/.test(mine7[0]) && (await seenOn()).length === seen7, { ps, mine7, tabs: builtinTabs().length });
r = await call({ type: 'patrol.now', id: 'builtin' });
await arm();
const l7 = await until(async () => /showed a check for robots when Sobot opened your search/.test(await patrolText()), 25_000);
check('7.9 while it is stopped nothing opens it, and the card says why with a "Try again" button', !r.ok && /is stopped/.test(r.error) && patrolled.length === 2 && l7 && (await page.locator('[data-patrol-again="builtin"]').count()) === 1 && (await page.locator('[data-patrol-now="builtin"]').count()) === 0, { r, line: await patrolText() });

await page.click('[data-patrol-again="builtin"]');
const lifted = await until(async () => !(await pst()).pausedUntil);
// Kept from its turn for now, so the timer does not open it in the middle of the next check.
await setLocal({ 'patrol:builtin': { ...(await pst()), nextAt: Date.now() + HOUR } });
check('7.10 "Try again" ends the stop; the day\'s count stays', lifted && !(await pst()).error && (await pst()).today === 2, await pst());

// A page of the site without any list of jobs (this waits for the page's time to run out).
await settings({ patrolUrls: { builtin: ['https://builtin.com/jobs/nothing'] } });
await spare();
r = await call({ type: 'patrol.now', id: 'builtin' });
await arm();
ps = await pst();
check('7.11 a page without a list of jobs stops the site too, and says to check the address', r.ok && patrolled.length === 3 && builtinTabs().length === 0 && ps.pausedUntil > Date.now() + 23 * HOUR && /showed a page without a list of jobs Sobot can read\. Check the address you saved/.test(ps.error) && notes.slice(notes7).filter((n) => /Built In/.test(n)).length === 2, { ps, notes: notes.slice(notes7) });

// The timer: due, in the daytime, and only then.
await settings({ patrolUrls: { builtin: ['https://builtin.com/jobs/remote'] } });
const t12 = Date.now();
await spare();
r = await call({ type: 'patrol.resume', id: 'builtin' });
const hour = new Date().getHours();
const daytime = hour >= 7 && hour < 23;
const n7 = patrolled.length;
const went = await until(async () => {
  await arm();
  return patrolled.length > n7;
}, 80_000);
await until(async () => (await pst()).okAt >= t12 && builtinTabs().length === 0, 20_000);
await arm();
ps = await pst();
check(`7.12 once it is due the one-minute timer opens the search by itself in the daytime, and at night it does not (it is ${hour}:00 here)`, daytime ? went && patrolled.length === n7 + 1 && patrolled.at(-1).active === false && builtinTabs().length === 0 && !ps.pausedUntil && ps.okAt >= t12 && ps.today === 4 : !went, { daytime, went, ps });
// The table at the top of the page: every source, what it brought and how late it is.
const tableRow = async (id) => (await page.locator(`#source-table tr[data-source-row="${id}"]`).innerText().catch(() => '')).replace(/\s+/g, ' ');
const t7ok = await until(async () => /dated cards/.test(await tableRow('builtin')), 25_000);
const tb = { boards: await tableRow('boards'), remoteok: await tableRow('remoteok'), hn: await tableRow('hn'), builtin: await tableRow('builtin'), indeed: await tableRow('indeed') };
check('7.14 the Sources table lists company boards first, then every job site that is on or ever showed something, with how late each is', t7ok && /^Company job boards Asked directly/.test(tb.boards) && /Remote OK Public feed \(switched off\).*5 new job cards/.test(tb.remoteok) && /Hacker News.*Public feed, every 10 minutes/.test(tb.hn) && /Built In Pages you open, and your saved searches by itself .*About (1 hour|\d+ minutes) after posting \(6 dated cards\)/.test(tb.builtin) && tb.indeed === '', tb);
// Off again: the reader and with it the patrol.
await page.click('[data-reader-switch="builtin"]');
await until(async () => (await registered()).length === 0);
r = await call({ type: 'patrol.now', id: 'builtin' });
await arm();
check('7.13 with the site switched off nothing is opened, though its patrol switch is still on', !r.ok && patrolled.length === (daytime ? n7 + 1 : n7) && (await local('settings')).patrolSites.includes('builtin'), { r, patrolled: patrolled.length });

// ================================================= 8. Nothing else ======================================================
await arm();
check('8.1 no page was opened but the saved searches on the stand-in', opened.length === 0, opened);
check('8.2 no other web address was asked for', outside.length === 0, [...new Set(outside)].slice(0, 5));
check('8.3 no errors on the page', pageErrors.length === 0, pageErrors.slice(0, 3));
check('8.4 no request carried a cookie', asked.every((a) => !a.cookie), asked.filter((a) => a.cookie).map((a) => a.host));

console.log(`[${at()}] ${fail ? `${fail} failed` : 'done, 0 failed'}`);
await ctx.close();
process.exit(fail ? 1 : 0);
