// Runs the Jobright import in a real browser against the pages saved under public/ (no Jobright account needed).
import { chromium } from 'playwright';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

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

const ext = path.resolve('dist');
const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'sobot-jr-')), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1400, height: 900 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
let detailFetches = 0;
await ctx.route('https://jobright.ai/**', (r) => {
  const u = new URL(r.request().url());
  const m = u.pathname.match(/^\/jobs\/info\/([a-z0-9]+)/);
  if (m) {
    detailFetches++;
    // One saved job page stands in for all of them: give each its own id and employer link.
    return r.fulfill({ contentType: 'text/html', body: job.replaceAll('6b11e72e16fb26a9adf2d715', m[1]).replaceAll('"jobTitle":"Senior Engineer, Full stack"', '"jobTitle":"Engineer ' + m[1].slice(-6) + '"').replaceAll('https://easyapply.jobs/r/aLmlkJa27JZ0xa3KRENw', `https://jobs.lever.co/example/${m[1]}`) });
  }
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
for (const j of jobs.slice(0, 4)) console.log(`  ${j.company} / ${j.title} | ${j.status} | fit ${j.score} | ${j.ats} ${j.applyUrl} | ${j.companyDomain} | ${j.notes}`);
check('every card on the page was saved as a job', jobs.length === cards && cards > 0, `${jobs.length}/${cards}`);
check('jobs carry the employer apply link, recognised as a supported form', jobs.every((j) => j.ats === 'lever' && j.applyUrl?.startsWith('https://jobs.lever.co/example/')));
check('jobs carry description, company website, Jobright score and startup facts', jobs.every((j) => j.description && j.companyDomain && j.score > 0 && j.title && /Early Stage/.test(j.notes ?? '') && j.jobrightId));
check('nothing was marked applied and no Apply button was clicked', jobs.every((j) => j.status === 'new' && !j.appliedAt) && opened.filter((p) => !p.url().startsWith("chrome-extension://")).length === 0, `tabs opened by clicks: ${opened.filter((p) => !p.url().startsWith("chrome-extension://")).length}`);

// Second run: nothing new, no job pages re-read.
const before = detailFetches;
await jr.evaluate(() => [...document.documentElement.children].find((e) => e.textContent?.startsWith('Sobot:')).click());
await jr.waitForFunction(() => [...document.documentElement.children].some((e) => /Sobot: done, 0 job/.test(e.textContent ?? '')), null, { timeout: 60_000 });
check('running again saves nothing twice', detailFetches === before);
await dash.reload();
await dash.waitForSelector('tbody tr');
check('imported jobs can be queued for applying', (await dash.locator('td.actions button:text-is("Queue")').count()) === cards);
await ctx.close();
process.exit(fail ? 1 : 0);
