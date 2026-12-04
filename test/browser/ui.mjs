// Smoke test: every dashboard tab and the popup render without errors.
import { chromium } from 'playwright';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ext = path.resolve('dist');
const shot = process.argv[2];
const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'sobot-ui-')), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
const id = new URL(sw.url()).host;
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(`chrome-extension://${id}/dashboard.html`);
await page.waitForSelector('nav button');

// Real data path: add a job from a public board through the background, then look at it.
const added = await page.evaluate(async () => {
  const list = await (await fetch('https://api.lever.co/v0/postings/palantir?mode=json&limit=1')).json();
  return chrome.runtime.sendMessage({ type: 'job.addUrl', url: list[0].hostedUrl });
});
console.log('job.addUrl ->', added.ok ? `${added.data.company} / ${added.data.title}` : added.error);

for (const tab of ['overview', 'jobs', 'interviews', 'history', 'outreach', 'contacts', 'watchlist', 'answers', 'profile', 'profiles', 'settings', 'log']) {
  await page.click(`nav button[data-tab="${tab}"]`);
  await page.waitForTimeout(400);
  const text = (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 90);
  console.log(`${tab.padEnd(10)} ${text}`);
  if (shot && (tab === 'overview' || tab === 'jobs')) await page.screenshot({ path: `${shot}-${tab}.png` });
}
// Interviews and history: mark the job applied, add an interview, see both on the timeline.
let fail = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!ok) fail++; };
await page.click('nav button[data-tab="jobs"]');
await page.selectOption('tbody select.st', 'applied');
await page.click('nav button[data-tab="interviews"]');
await page.selectOption('.ivform select >> nth=0', { index: 1 });
await page.fill('.ivform input[placeholder="With (names)"]', 'Sam the CTO');
await page.click('text=Add interview');
await page.waitForSelector('article.mail');
check('interview saved and listed as upcoming', (await page.locator('main').innerText()).includes('Sam the CTO'));
await page.click('nav button[data-tab="jobs"]');
await page.waitForTimeout(300);
check('adding an interview moves the job to interview', (await page.inputValue('tbody select.st')) === 'interview');
await page.click('nav button[data-tab="history"]');
const hist = await page.locator('.timeline').innerText();
check('history shows the application and the interview', /Applied via manual/.test(hist) && /Recruiter screen/.test(hist) && /Status: interview/.test(hist));

// Profiles: a second profile starts empty and does not see the first one's jobs.
await page.selectOption('nav .who select', '+');
await page.fill('input[placeholder="Person\'s name"]', 'Second person');
await page.click('text=Create and fill in');
await page.waitForFunction(() => document.querySelector('nav .who select')?.selectedOptions[0]?.textContent === 'Second person');
await page.waitForSelector('.profile .title-input');
// Upload a resume PDF: its text is read automatically (the AI step is pointed at a dead key here, so only the reading is checked).
{
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const pg = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lines = ['Grace Hopper', 'grace@example.com', 'EXPERIENCE', 'Staff Engineer, Navy, 1944 - 1966', ...Array.from({ length: 8 }, (_, i) => `Wrote compiler component number ${i + 1} and documented how it worked for the team`)];
  lines.forEach((l, i) => pg.drawText(l, { x: 50, y: 740 - i * 18, size: 11, font }));
  const file = path.join(tmpdir(), 'grace-resume.pdf');
  (await import('node:fs')).writeFileSync(file, await doc.save());
  await page.evaluate(() => chrome.storage.local.set({ settings: { aiProvider: 'openai', openaiKey: 'sk-test-invalid' } }));
  await page.setInputFiles('#resume input[type=file]', file);
  await page.waitForSelector('#resume .notice.ok, .profile .err', { timeout: 30000 });
  await page.waitForSelector('.pill.ok:text("Saved")');
  const got = await page.evaluate(async () => { const id = (await chrome.storage.local.get('activeProfile')).activeProfile; return (await chrome.storage.local.get('profile:' + id))['profile:' + id]; });
  check('uploading a resume PDF reads its text into the profile', got.resumeFileName === 'grace-resume.pdf' && got.resumeText.startsWith('Grace Hopper') && got.resumeText.split(String.fromCharCode(10)).length >= 10, JSON.stringify({ f: got.resumeFileName, n: got.resumeText.length, t: got.resumeText.slice(0, 50), label: got.label }));
}
// The detailed profile: add a role, see it saved and counted.
await page.fill('#basics input >> nth=0', 'Grace');
await page.click('text=+ Add a role');
await page.fill('#experience .row-card input >> nth=0', 'Staff Engineer');
await page.fill('#experience .row-card input >> nth=1', 'Navy');
await page.fill('#experience .row-card textarea >> nth=0', 'Wrote the first compiler');
await page.waitForSelector('.pill.ok:text("Saved")');
const stored = await page.evaluate(async () => { const id = (await chrome.storage.local.get('activeProfile')).activeProfile; return (await chrome.storage.local.get('profile:' + id))['profile:' + id]; });
check('profile edits are saved to the new profile', stored.firstName === 'Grace' && stored.work[0].company === 'Navy' && stored.label === 'Second person', JSON.stringify({ fn: stored.firstName, label: stored.label, work: stored.work.length, n: stored.resumeText.length }));
if (shot) await page.screenshot({ path: `${shot}-profile.png` });
const dl = page.waitForEvent('download');
await page.click('text=Download resume PDF');
check('standard resume PDF downloads from the profile', /Grace.*\.pdf/.test((await dl).suggestedFilename()));
await page.click('nav button[data-tab="jobs"]');
await page.waitForTimeout(500);
check('new profile has no jobs', (await page.locator('main').innerText()).includes('No jobs here yet'));
const again = await page.evaluate(async () => {
  const list = await (await fetch('https://api.lever.co/v0/postings/palantir?mode=json&limit=1')).json();
  return chrome.runtime.sendMessage({ type: 'job.addUrl', url: list[0].hostedUrl });
});
check('same posting can be tracked separately per profile', again.ok && again.data.status === 'new' && again.data.id.includes('~'), again.ok ? again.data.id.slice(0, 40) : again.error);
await page.selectOption('nav .who select', { index: 0 });
await page.waitForTimeout(800);
check('switching back shows the first profile job again', (await page.inputValue('tbody select.st')) === 'interview');
page.once('dialog', (d) => d.accept());
await page.click('nav button[data-tab="profiles"]');
await page.waitForSelector('.pcard');
if (shot) await page.screenshot({ path: `${shot}-profiles.png` });
check('profiles screen lists both people with their numbers', (await page.locator('.pcard').count()) === 2 && /1 roles/.test((await page.locator('.pcard >> nth=1').innerText()).replace(/\s+/g, ' ')));
await page.locator('.pcard >> nth=1').locator('button:text-is("Delete")').click();
await page.waitForFunction(() => document.querySelectorAll('.pcard').length === 1);
const left = await page.evaluate(async () => new Promise((res) => { const q = indexedDB.open('sobot'); q.onsuccess = () => { const g = q.result.transaction('jobs').objectStore('jobs').getAll(); g.onsuccess = () => res(g.result.map((j) => j.profileId)); }; }));
check('deleting a profile removes only its own data', left.length === 1 && left[0] === 'default', JSON.stringify(left));

const popup = await ctx.newPage();
popup.on('pageerror', (e) => errors.push(e.message));
await popup.goto(`chrome-extension://${id}/popup.html`);
await popup.waitForSelector('.popup button');
console.log('popup     ', (await popup.locator('.popup').innerText()).replace(/\s+/g, ' '));
console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'no page errors');
await ctx.close();
process.exit(errors.length || fail ? 1 : 0);
