// Runs the Jobright import in a real browser against the pages saved under public/ (no Jobright account needed).
import { chromium } from 'playwright';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NO_BOARD_HOSTS, standInBoards } from './standins.mjs';

const dir = 'public/jobright pages';
const listFile = `${dir}/Job Recommendations _ Jobright AI.html`;
const jobFile = `${dir}/Senior Engineer, Full stack @ Noovo _ Jobright.ai.html`;
if (!existsSync(listFile) || !existsSync(jobFile)) {
  console.log('Saved Jobright pages not found, nothing to test.');
  process.exit(0);
}
const strip = (h) => h.replace(/<script(?![^>]*__NEXT_DATA__)[\s\S]*?<\/script>/g, '');
const list = strip(readFileSync(listFile, 'utf8'));
const job = strip(readFileSync(jobFile, 'utf8'));

// The Applied list as it looks on screen: a table in its own scroll area that loads 20 more rows near the end.
const APPLIED = `<!doctype html><body style="margin:0"><div>Jobs (130)</div><div>Applied on</div><div id="applied-jobs-list-scroll" style="height:600px;overflow-y:auto"><div id="rows"></div></div><script>
  const box = document.querySelector('#applied-jobs-list-scroll'), rows = document.querySelector('#rows'); let n = 0, busy = false;
  const more = () => { for (let k = 0; k < 20 && n < 130; k++, n++) rows.insertAdjacentHTML('beforeend', '<div style="display:flex;height:79px"><div><div>Past Co ' + n + '</div><div><span>Engineer ' + n + '</span><span>Job Closed</span></div><div>United States · Remote</div></div><div>Nov ' + (1 + n % 28) + ', 2026</div><div><span>Applied</span></div></div>'); busy = false; };
  setTimeout(more, 1500);
  box.addEventListener('scroll', () => { if (!busy && box.scrollTop + box.clientHeight > box.scrollHeight - 200) { busy = true; setTimeout(more, 700); } });
</script>`;
const ext = path.resolve(process.env.SOBOT_OUT || 'dist');
const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'sobot-jr-')), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1400, height: 900 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, NO_BOARD_HOSTS],
});
// The apply links name company boards, which the feed then reads by itself. None of them exists here, and no real one is asked.
await standInBoards(ctx);
let detailFetches = 0;
await ctx.route('https://jobright.ai/**', (r) => {
  const u = new URL(r.request().url());
  const m = u.pathname.match(/^\/jobs\/info\/([a-z0-9]+)/);
  if (m) {
    detailFetches++;
    // One saved job page stands in for all of them: give each its own id and employer link.
    return r.fulfill({ contentType: 'text/html', body: job.replaceAll('6b11e72e16fb26a9adf2d715', m[1]).replaceAll('"jobTitle":"Senior Engineer, Full stack"', '"jobTitle":"Full Stack Engineer ' + m[1].slice(-6) + '"').replaceAll('https://easyapply.jobs/r/aLmlkJa27JZ0xa3KRENw', `https://jobs.lever.co/example/${m[1]}`) });
  }
  if (u.pathname === '/jobs/applied') return r.fulfill({ contentType: 'text/html', body: APPLIED });
  if (u.pathname.startsWith('/jobs/')) return r.fulfill({ contentType: 'text/html', body: list });
  return r.fulfill({ status: 404, body: '' });
});
const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
const id = new URL(sw.url()).host;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`);
  if (!ok) fail++;
};

const jr = await ctx.newPage();
const opened = [];
ctx.on('page', (p) => opened.push(p));
await jr.goto('https://jobright.ai/jobs/recommend');
await jr.waitForSelector('.job-card-flag-classname');
const cards = await jr.locator('.job-card-flag-classname').count();
await jr.waitForFunction(() => [...document.documentElement.children].some((e) => e.textContent?.startsWith('Sobot:')));
await jr.evaluate(() => [...document.documentElement.children].find((e) => e.textContent?.startsWith('Sobot:')).click());
await jr.waitForFunction(() => [...document.documentElement.children].some((e) => /Sobot: (done|No job|Saved)/.test(e.textContent ?? '')), null, { timeout: 120_000 });
const badge = await jr.evaluate(() => [...document.documentElement.children].find((e) => e.textContent?.startsWith('Sobot:')).textContent);

const dash = await ctx.newPage();
await dash.goto(`chrome-extension://${id}/dashboard.html#jobs`);
const jobs = await dash.evaluate(() => new Promise((res) => { const q = indexedDB.open('sobot'); q.onsuccess = () => { const g = q.result.transaction('jobs').objectStore('jobs').getAll(); g.onsuccess = () => res(g.result); }; }));
console.log(`cards on page: ${cards}, job pages read: ${detailFetches}, badge: "${badge}"`);
for (const j of jobs.slice(0, 4)) console.log(`  ${j.company} / ${j.title} | ${j.status} | fit ${j.score} | ${j.ats} ${j.applyUrl} | ${j.companyDomain} | ${JSON.stringify(j.companyInfo)}`);
const leftOut = [...badge.matchAll(/(\d+) (?:not remote|only for another country|another kind of role)/g)].reduce((n, m) => n + Number(m[1]), 0);
check('every card was saved as a job or counted as left out, with the reason', jobs.length > 0 && jobs.length + leftOut === cards, `${jobs.length} saved + ${leftOut} left out of ${cards}`);
check('jobs carry the employer apply link, recognised as a supported form', jobs.every((j) => j.ats === 'lever' && j.applyUrl?.startsWith('https://jobs.lever.co/example/')));
check('jobs carry description, company website, Jobright score and startup facts', jobs.every((j) => j.description && j.companyDomain && j.score > 0 && j.title && j.companyInfo?.stage === 'Early Stage' && j.companyInfo.size === '11-50' && j.companyInfo.founded === 2017 && j.jobrightId));
check('nothing was marked applied and no Apply button was clicked', jobs.every((j) => j.status === 'new' && !j.appliedAt) && opened.filter((p) => !p.url().startsWith("chrome-extension://")).length === 0, `tabs opened by clicks: ${opened.filter((p) => !p.url().startsWith("chrome-extension://")).length}`);

// Second run: nothing new, no job pages re-read.
const before = detailFetches;
await jr.evaluate(() => [...document.documentElement.children].find((e) => e.textContent?.startsWith('Sobot:')).click());
await jr.waitForFunction(() => [...document.documentElement.children].some((e) => /Sobot: done, 0 job/.test(e.textContent ?? '')), null, { timeout: 60_000 });
check('running again saves nothing twice', detailFetches === before);
await dash.reload();
await dash.waitForSelector('tbody tr');
check('a company founded in 2017 is listed under "Filtered out", not under New', (await dash.innerText('.views [data-view="other"]')).includes(String(jobs.length)) && (await dash.innerText('.views [data-view="new"]')).trim().endsWith('0'), await dash.innerText('.views'));
check('imported jobs can be queued for applying', (await dash.locator('td.actions button:text-is("Queue")').count()) === jobs.length);

// Starting with nothing queued must say what to do, not claim that it started.
const call = (p, m) => p.evaluate((x) => chrome.runtime.sendMessage(x), m);
const empty = await call(dash, { type: 'queue.start' });
check('Start applying with nothing queued says what to do', !empty.ok && /press Queue/.test(empty.error) && !(await call(dash, { type: 'queue.status' })).data.running, empty.error);

// A job on a site without a form filler: the person is told, the queue does not wait in silence.
await ctx.route('https://careers.example.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<h1>Engineer</h1><button>Apply</button>' }));
await dash.evaluate(() => new Promise((res) => { const q = indexedDB.open('sobot'); q.onsuccess = () => { const s = q.result.transaction('jobs', 'readwrite').objectStore('jobs'); const g = s.getAll(); g.onsuccess = () => { s.put({ ...g.result[0], status: 'queued', applyUrl: 'https://careers.example.com/1' }).onsuccess = () => { new BroadcastChannel('sobot-db').postMessage(['jobs']); res(); }; }; }; }));
const started = await call(dash, { type: 'queue.start' });
let st;
for (let i = 0; i < 20 && !st?.note; i++) { await dash.waitForTimeout(1000); st = (await call(dash, { type: 'queue.status' })).data; }
check('an employer site Sobot cannot fill is explained', started.ok && /is not a site Sobot fills by itself/.test(st?.note ?? ''), st?.note);
await call(dash, { type: 'queue.stop' });

// The Applied list is history: it must not use up today's limit.
await call(dash, { type: 'jobright.detail', job: { id: 'old1', title: 'Old job', company: 'Old Co', url: 'https://jobright.ai/jobs/info/old1', applied: true } });
check('jobs from the Applied list do not count as applied today', (await call(dash, { type: 'queue.status' })).data.appliedToday === 0);

const jobsNow = () => dash.evaluate(() => new Promise((res) => { const q = indexedDB.open('sobot'); q.onsuccess = () => { const g = q.result.transaction('jobs').objectStore('jobs').getAll(); g.onsuccess = () => res(g.result); }; }));
const ap = await ctx.newPage();
await ap.goto('https://jobright.ai/jobs/applied');
const go = await call(dash, { type: 'jobright.run' });
const fin = await ap.waitForFunction(() => [...document.documentElement.children].map((e) => e.textContent ?? '').find((t) => /Sobot: (done|No job)/.test(t)), null, { timeout: 120_000 }).then((h) => h.jsonValue(), (e) => e.message);
const past = (await jobsNow()).filter((j) => j.company.startsWith('Past Co'));
check('the whole Applied list is saved as past applications', go.ok && past.length === 130 && past.every((j) => j.status === 'applied' && j.appliedEarlier), `${past.length}/130 "${fin}"`);
check('past applications keep the date they were made', past.every((j) => new Date(j.appliedAt).getMonth() === 10 && j.statusAt === j.appliedAt));
check('they do not use up the daily limit', (await call(dash, { type: 'queue.status' })).data.appliedToday === 0);
await ap.close();

// Autopilot: reads Jobright's list by itself in a background tab, queues what passes the rules and starts applying.
// The list answer here is built from the saved job page, on the assumption that list entries have the same shape.
{
  const at = job.indexOf('>', job.indexOf('id="__NEXT_DATA__"')) + 1;
  const src = JSON.parse(job.slice(at, job.indexOf('</script>', at))).props.pageProps.dataSource;
  const hex = (n) => 'aaaa' + String(n).padStart(20, '0');
  const young = String(new Date().getFullYear() - 2);
  const make = (n, company, c = {}) => ({ ...src, displayScore: 90, jobResult: { ...src.jobResult, jobId: hex(n), jobTitle: `Full Stack Auto Engineer ${n}`, applyLink: `https://jobs.lever.co/example/${hex(n)}`, originalUrl: '' }, companyResult: { ...src.companyResult, companyName: company, companyFoundYear: young, isAgency: false, ...c } });
  const other = (n, company, j) => { const x = make(n, company); return { ...x, jobResult: { ...x.jobResult, ...j } }; };
  const all = [make(1, 'Young Co'), make(2, 'Staff Co', { isAgency: true }), make(3, 'Old Co', { companyFoundYear: '2012' }), make(4, 'Unknown Co', { companyFoundYear: '' }), other(5, 'Hybrid Co', { workModel: 'Hybrid' }), other(6, 'Role Co', { jobTitle: 'Backend Engineer' }), ...Array.from({ length: 19 }, (_, i) => make(i + 7, `Filler ${i + 5}`, { companySize: '1001-5000 employees' }))];
  const asked = [];
  await ctx.route('https://jobright.ai/swan/recommend/list/jobs**', (r) => {
    const q = new URL(r.request().url()).searchParams;
    asked.push(`${q.get('position')}:${q.get('refresh')}`);
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, result: { jobList: all.slice(Number(q.get('position')), Number(q.get('position')) + 20) } }) });
  });
  // No job page for these: the list entry alone must be enough.
  await ctx.route(/jobright\.ai\/jobs\/info\/aaaa/, (r) => r.fulfill({ status: 404, body: '' }));
  await ctx.route('https://jobs.lever.co/**', (r) => r.fulfill({ contentType: 'text/html', body: '<h1>Engineer</h1>' }));
  // Tabs the extension opens by itself are not reliably caught by the test's stand-in pages, so it is handed spare tabs opened here.
  const spare = [await ctx.newPage(), await ctx.newPage()];
  await (ctx.serviceWorkers()[0] ?? sw).evaluate(() => {
    chrome.tabs.create = async (o) => {
      const t = (await chrome.tabs.query({})).find((x) => x.url === 'about:blank');
      if (!t) throw new Error('test: no spare tab left');
      return chrome.tabs.update(t.id, { url: o.url });
    };
  });
  await dash.evaluate(async () => {
    const k = 'profile:default';
    const cur = (await chrome.storage.local.get(k))[k] ?? {};
    await chrome.storage.local.set({ [k]: { ...cur, id: 'default', label: 'Test', country: 'United States', prefs: { ...cur.prefs, target: 'fullstack' }, firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', authorizedToWork: 'yes', requiresSponsorship: 'no', salaryFloor: '150000', work: [{ id: 'r1', company: 'Acme', title: 'Engineer', location: '', start: '2018', end: '', tech: '', bullets: 'Built things', extra: '' }] } });
  });
  const on = await call(dash, { type: 'autopilot.set', on: true });
  const auto = async () => (await jobsNow()).filter((j) => j.title.startsWith('Full Stack Auto Engineer'));
  const byAutopilot = (j) => (j.history ?? []).some((h) => h.note === 'Queued by autopilot');
  let got = [];
  for (let i = 0; i < 120 && !got.some(byAutopilot); i++) { await dash.waitForTimeout(1000); got = await auto(); }
  const st2 = (await call(dash, { type: 'queue.status' })).data;
  const name = (n) => got.find((j) => j.company === n);
  check('autopilot turns on and reads both pages of the list in a background tab', on.ok && got.length === 23 && asked.includes('0:false') && asked.includes('20:false'), `${got.length}/23 asked ${asked.join(' ')}`);
  check('a hybrid job and another kind of role are not saved at all, and the note says how many', !(await jobsNow()).some((j) => /Hybrid Co|Role Co/.test(j.company)) && /left out: 1 not remote, 1 another kind of role/.test(st2.autoNote ?? ''), st2.autoNote);
  check('it queues the young startup and the company nothing is known against', got.filter(byAutopilot).map((j) => j.company).sort().join() === 'Unknown Co,Young Co', got.filter(byAutopilot).map((j) => j.company).join());
  check('the staffing agency, the old company and the big companies are left alone', name('Staff Co')?.status === 'new' && name('Staff Co').companyInfo.agency === true && name('Old Co')?.status === 'new' && got.filter((j) => j.company.startsWith('Filler')).every((j) => j.status === 'new'));
  check('jobs keep the company logo', got.every((j) => /^https:\/\//.test(j.logo ?? '')), name('Young Co')?.logo?.slice(0, 40));
  check('applying starts by itself and the top bar knows when the next check is', (st2.running || got.some((j) => j.status === 'needs_review')) && st2.autopilot && st2.nextCheck > Date.now(), JSON.stringify({ running: st2.running, note: st2.autoNote }));
  check('the tab autopilot opened for Jobright is closed again', spare.filter((p) => !p.isClosed() && p.url().includes('jobright.ai')).length === 0);
  await call(dash, { type: 'autopilot.set', on: false });
  await call(dash, { type: 'queue.stop' });
  check('turning autopilot off stops the checks', !(await call(dash, { type: 'queue.status' })).data.autopilot && !(await (ctx.serviceWorkers()[0] ?? sw).evaluate(() => chrome.alarms.get('autopilot'))));
  await dash.reload();
  await dash.waitForSelector('tbody tr');
  await dash.click('.views [data-view="other"]');
  await dash.waitForSelector('td.co .tag.bad');
  const agencyTags = await dash.locator('tbody tr', { hasText: 'Staff Co' }).locator('td.co .tag.bad').allInnerTexts();
  check('the agency is listed under "Filtered out" with an Agency tag', agencyTags.some((t) => t.trim() === 'Agency'), agencyTags);
  if (process.argv[2]) await dash.screenshot({ path: `${process.argv[2]}-agency.png` });
  for (const p of spare) if (!p.isClosed()) await p.close();
}

// Sobot was updated while the Jobright tab stayed open: Chrome refuses messages to that tab until it is refreshed.
// (The test browser cannot reload an extension, so the refusal is imitated here.)
await (ctx.serviceWorkers()[0] ?? sw).evaluate(async () => {
  const real = chrome.tabs.sendMessage.bind(chrome.tabs);
  const [t] = await chrome.tabs.query({ url: '*://*.jobright.ai/*' });
  let refreshed = false;
  chrome.tabs.onUpdated.addListener((id, info) => { if (id === t.id && info.status === 'loading') refreshed = true; });
  chrome.tabs.sendMessage = (id, m) => (id === t.id && !refreshed ? Promise.reject(new Error('Could not establish connection. Receiving end does not exist.')) : real(id, m));
});
let refreshes = 0;
jr.on('load', () => refreshes++);
const again = await call(dash, { type: 'jobright.run' });
check('importing works from a Jobright tab opened before an update', again.ok && refreshes === 1, JSON.stringify({ again, refreshes }));
const ended = await jr.waitForFunction(() => [...document.documentElement.children].some((e) => /Sobot: done/.test(e.textContent ?? '')), null, { timeout: 60_000 }).then(() => true, () => false);
check('and the import runs to the end there', ended);
await ctx.close();
process.exit(fail ? 1 : 0);
