// Smoke test: every dashboard tab and the popup render without errors.
import { chromium } from 'playwright';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NO_BOARD_HOSTS, POSTING_URL, leverBoard, standInBoards } from './standins.mjs';

const ext = path.resolve(process.env.SOBOT_OUT || 'dist');
const shot = process.argv[2];
const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'sobot-ui-')), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, NO_BOARD_HOSTS],
});
// The company boards are stand-ins: one made-up board with one posting, and no other board exists.
await standInBoards(ctx, leverBoard);
const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
const id = new URL(sw.url()).host;
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(`chrome-extension://${id}/dashboard.html`);
await page.waitForSelector('nav button');

// Add a job by its link: the background reads the posting from the company's board (a stand-in), then look at it.
const added = await page.evaluate((url) => chrome.runtime.sendMessage({ type: 'job.addUrl', url }), POSTING_URL);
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
// The top bar is on every page; starting with nothing queued says what to do instead.
await page.click('.top button:text-is("Start applying")');
await page.waitForSelector('.top-msg');
check('top bar: Start applying with nothing queued says what to do', /press Queue/.test(await page.innerText('.top-msg')) && (await page.locator('.top button:text-is("Import from Jobright")').count()) === 1, await page.innerText('.top-msg'));

// Autopilot is off until the person turns it on, and it refuses to start before there is a profile to apply with.
check('autopilot is off at first', (await page.getAttribute('.top .switch', 'aria-checked')) === 'false');
page.once('dialog', (d) => d.accept());
await page.click('.top .switch');
await page.waitForFunction(() => /My profile is missing/.test(document.querySelector('.top-msg')?.textContent ?? ''));
check('autopilot does not start without a name, an email and a resume', (await page.getAttribute('.top .switch', 'aria-checked')) === 'false', await page.innerText('.top-msg'));

// Emails: Gmail needs a one-time setup, shown as steps instead of an error.
await page.click('nav button[data-tab="outreach"]');
await page.waitForSelector('#gmail-setup');
check('the Emails page shows the Gmail setup steps and the address to copy', (await page.locator('#gmail-setup .steps li').count()) === 6 && /chromiumapp\.org/.test(await page.innerText('#gmail-setup code')) && (await page.isDisabled('button:text-is("Connect Gmail")')));
await page.fill('#gmail-setup input', 'GOCSPX-this-is-the-secret');
check('a wrong value is refused with the reason', (await page.isDisabled('#gmail-setup button.primary')) && /client secret/.test(await page.innerText('#gmail-setup .err')));
await page.fill('#gmail-setup input', '1234567890-abc123.apps.googleusercontent.com');
await page.click('#gmail-setup button.primary');
await page.waitForSelector('#gmail-setup', { state: 'detached' });
check('with a client ID saved, Connect Gmail is ready to press', await page.isEnabled('button:text-is("Connect Gmail")'));
if (shot) {
  await page.evaluate(() => chrome.storage.local.remove('settings'));
  await page.reload();
  await page.waitForSelector('#gmail-setup');
  await page.screenshot({ path: `${shot}-gmail.png`, fullPage: true });
}

// Outreach is one switch: off hides the setup and is remembered.
await page.click('#outreach-mode [data-mode="off"]');
await page.waitForFunction(() => /No contact search/.test(document.querySelector('#outreach-mode')?.textContent ?? ''));
await page.reload();
await page.waitForSelector('#outreach-mode [data-mode="off"][aria-checked="true"]');
check('outreach can be switched off on the Emails page', (await page.locator('#gmail-setup').count()) === 0);
await page.click('nav button[data-tab="settings"]');
await page.waitForSelector('#outreach-mode [data-mode="off"][aria-checked="true"]');
check('Settings shows the same switch and hides what does not apply', (await page.locator('input[aria-label="Who to contact"]').count()) === 0);
await page.click('#outreach-mode [data-mode="draft"]');
await page.waitForSelector('input[aria-label="Who to contact"]');
await page.fill('input[aria-label="Skip titles containing"]', 'contractor');
await page.keyboard.press('Enter');
check('words to skip are tags', /contractor/.test(await page.innerText('.tagbox >> nth=0')));
if (shot) await page.screenshot({ path: `${shot}-settings.png`, fullPage: true });

// Jobs: a click opens the job beside the list; company size and founding year decide where it is listed.
const rowStatus = async () => { await page.waitForSelector('tbody tr[data-job]'); return (await page.locator('tbody tr[data-job] .st').first().innerText()).toLowerCase(); };
await page.click('nav button[data-tab="jobs"]');
await page.click('tbody tr[data-job]');
await page.waitForSelector('.jobpanel');
check('clicking a job opens it beside the list, which stays', (await page.locator('tbody tr.on').count()) === 1 && /Startup\?/.test(await page.innerText('.jobpanel .tags')) && (await page.innerText('.views .chip.on')).startsWith('New'));
check('rows and the panel show a logo, and company facts are shown as text, not as boxes to fill', (await page.locator('tbody td.co .logo').count()) === 1 && (await page.locator('.jp-head .logo.big').count()) === 1 && /People\s*Not known/i.test(await page.innerText('.jp-body .facts')) && (await page.locator('.jp-body .grid input').count()) === 0);
if (shot) await page.screenshot({ path: `${shot}-panel.png` });
await page.click('.jp-body button:text-is("Fix")');
await page.fill('.jobpanel input[placeholder="e.g. 11-50"]', '1001-5000');
await page.keyboard.press('Tab');
await page.waitForSelector('.views [data-view="other"]');
check('a company over the size limit moves to "Filtered out"', /Not a startup/.test(await page.innerText('.jobpanel .tags')) && (await page.locator('tbody tr[data-job]').count()) === 0 && /under "Filtered out"/.test(await page.innerText('tbody')));
await page.fill('.jobpanel input[placeholder="e.g. 11-50"]', '11-50');
await page.fill('.jobpanel input[placeholder="e.g. 2023"]', String(new Date().getFullYear() - 2));
await page.keyboard.press('Tab');
await page.waitForFunction(() => [...document.querySelectorAll('.jobpanel .tags .tag')].some((e) => e.textContent.trim() === 'Startup'));
check('with a small size and a recent year it is a startup again', (await page.locator('tbody tr[data-job]').count()) === 1 && (await page.locator('tbody td.over').count()) === 0);
if (shot) await page.screenshot({ path: `${shot}-startup.png` });
for (const t of ['Resume', 'Contacts', 'Activity', 'Posting']) await page.click(`.jp-tabs button:text("${t}")`);
check('the posting is readable in the panel', (await page.innerText('.jp-body')).length > 200);
await page.selectOption('.jobpanel select.st', 'applied');
await page.click('nav button[data-tab="interviews"]');
await page.selectOption('.ivform select >> nth=0', { index: 1 });
await page.fill('.ivform input[placeholder="With (names)"]', 'Sam the CTO');
await page.click('text=Add interview');
await page.waitForSelector('article.mail');
check('interview saved and listed as upcoming', (await page.locator('main').innerText()).includes('Sam the CTO'));
await page.click('nav button[data-tab="jobs"]');
await page.waitForTimeout(300);
check('adding an interview moves the job to interview', (await rowStatus()) === 'interview');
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
  await page.waitForSelector('#resume .notice.ok, #resume .notice.bad', { timeout: 30000 });
  await page.waitForSelector('.pill.ok:text("Saved")');
  const got = await page.evaluate(async () => { const id = (await chrome.storage.local.get('activeProfile')).activeProfile; return (await chrome.storage.local.get('profile:' + id))['profile:' + id]; });
  check('a failed AI step says so and offers another try', (await page.locator('#resume .notice.bad').count()) === 1 && (await page.locator('#resume button:text-is("Try again")').count()) === 1);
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
// Choices are chosen, not typed.
await page.locator('#target select').first().selectOption({ label: 'Full-stack + AI' });
await page.locator('#selfid select').nth(0).selectOption('Female');
await page.locator('#basics label:has(> span:text-is("Country")) select').selectOption('United States');
await page.locator('#basics label:has(> span:text-is("State")) select').selectOption({ label: 'Texas' });
await page.selectOption('select[aria-label="Start, month"]', 'Mar');
await page.selectOption('select[aria-label="Start, year"]', '2021');
await page.fill('#experience input[aria-label="Tech used here"]', 'React, Postgres,');
await page.click('#skills button:text-is("+ Add a group")');
await page.fill('#skills input[aria-label="Skills in Languages"]', 'TypeScript');
await page.keyboard.press('Enter');
await page.waitForTimeout(900);
const mine = () => page.evaluate(async () => { const id = (await chrome.storage.local.get('activeProfile')).activeProfile; return (await chrome.storage.local.get('profile:' + id))['profile:' + id]; });
const p1 = await mine();
check('select boxes, months and tags are saved', p1.prefs.target === 'both' && p1.gender === 'Female' && p1.state === 'TX' && p1.work[0].start === 'Mar 2021' && p1.work[0].tech === 'React, Postgres' && p1.skills === 'Languages: TypeScript', JSON.stringify({ t: p1.prefs.target, g: p1.gender, s: p1.state, w: p1.work[0].start, tech: p1.work[0].tech, sk: p1.skills }));
// A skill jobs ask for is added with what the person did.
await page.evaluate((pid) => new Promise((res) => { const q = indexedDB.open('sobot'); q.onsuccess = () => { q.result.transaction('jobs', 'readwrite').objectStore('jobs').put({ id: pid + '~gap', profileId: pid, source: 'jobright', ats: 'lever', title: 'Full Stack Engineer', company: 'Gap Co', remote: true, url: 'https://example.com/gap', discoveredAt: 1, status: 'new', statusAt: 1, analysis: { keywords: ['Kubernetes', 'React', 'Terraform'], strengths: [], gaps: [], mustHave: [], niceToHave: [], redFlags: [] } }).onsuccess = () => { new BroadcastChannel('sobot-db').postMessage(['jobs']); res(); }; }; }), p1.id);
await page.reload();
await page.waitForSelector('#skillgaps .chip');
check('skills jobs ask for and the profile lacks are listed', (await page.innerText('#skillgaps .tags')).replace(/\s+/g, ' ').trim() === 'Kubernetes 1 Terraform 1', await page.innerText('#skillgaps .tags'));
await page.click('#skillgaps .chip:has-text("Kubernetes")');
check('a skill cannot be added without saying what was done', await page.isDisabled('#skillgaps button:text-is("Add to my profile")'));
await page.fill('#skillgaps textarea', 'Moved the compiler build farm to a cluster');
if (shot) await page.locator('#skills').screenshot({ path: `${shot}-gaps.png` });
await page.click('#skillgaps button:text-is("Add to my profile")');
await page.click('#skillgaps .chip:has-text("Terraform")');
await page.click('#skillgaps button:text-is("I have not used it")');
await page.waitForSelector('#skillgaps', { state: 'detached' });
await page.waitForTimeout(900);
const p2 = await mine();
check('it lands in the chosen job, and a "no" is remembered', /Kubernetes: Moved the compiler/.test(p2.work[0].extra) && /Kubernetes/.test(p2.work[0].tech) && p2.skillsNo === 'Terraform');
if (shot) await page.screenshot({ path: `${shot}-profile-full.png`, fullPage: true });
await page.evaluate((pid) => new Promise((res) => { const q = indexedDB.open('sobot'); q.onsuccess = () => { q.result.transaction('jobs', 'readwrite').objectStore('jobs').delete(pid + '~gap').onsuccess = () => { new BroadcastChannel('sobot-db').postMessage(['jobs']); res(); }; }; }), p1.id);
const dl = page.waitForEvent('download');
await page.click('text=Download resume PDF');
check('standard resume PDF downloads from the profile', /Grace.*\.pdf/.test((await dl).suggestedFilename()));
await page.click('nav button[data-tab="jobs"]');
await page.waitForTimeout(500);
check('new profile has no jobs', (await page.locator('main').innerText()).includes('No jobs here yet'));
const again = await page.evaluate((url) => chrome.runtime.sendMessage({ type: 'job.addUrl', url }), POSTING_URL);
check('same posting can be tracked separately per profile', again.ok && again.data.status === 'new' && again.data.id.includes('~'), again.ok ? again.data.id.slice(0, 40) : again.error);
await page.selectOption('nav .who select', { index: 0 });
await page.waitForTimeout(800);
check('switching back shows the first profile job again', (await rowStatus()) === 'interview');
page.once('dialog', (d) => d.accept());
await page.click('nav button[data-tab="profiles"]');
await page.waitForSelector('.pcard');
if (shot) await page.screenshot({ path: `${shot}-profiles.png` });
check('profiles screen lists both people with their numbers', (await page.locator('.pcard').count()) === 2 && /1 roles/.test((await page.locator('.pcard >> nth=1').innerText()).replace(/\s+/g, ' ')));
await page.locator('.pcard >> nth=1').locator('button:text-is("Delete")').click();
await page.waitForFunction(() => document.querySelectorAll('.pcard').length === 1);
const left = await page.evaluate(async () => new Promise((res) => { const q = indexedDB.open('sobot'); q.onsuccess = () => { const g = q.result.transaction('jobs').objectStore('jobs').getAll(); g.onsuccess = () => res(g.result.map((j) => j.profileId)); }; }));
check('deleting a profile removes only its own data', left.length === 1 && left[0] === 'default', JSON.stringify(left));

// A background left over from an older build: the page reloads the extension once, then explains.
{
  const old = await ctx.newPage();
  await old.addInitScript(() => {
    const real = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (m) => (m.type === 'build' ? Promise.resolve({ ok: true }) : real(m));
    chrome.runtime.reload = () => (window.reloaded = true);
  });
  await old.goto(`chrome-extension://${id}/dashboard.html`);
  const reloaded = await old.waitForFunction(() => window.reloaded, null, { timeout: 8000 }).then(() => true, () => false);
  await old.reload();
  const told = await old.waitForSelector('.notice.stale', { timeout: 8000 }).then(() => true, () => false);
  check('an outdated background is reloaded once, then reported', reloaded && told && !(await old.evaluate(() => window.reloaded)), JSON.stringify({ reloaded, told }));
  check('the normal dashboard shows no such warning', (await page.locator('.notice.stale').count()) === 0);
  await old.close();
  await page.evaluate(() => chrome.storage.local.remove(['reopen', 'pageReloadedFor']));
}

const popup = await ctx.newPage();
popup.on('pageerror', (e) => errors.push(e.message));
await popup.goto(`chrome-extension://${id}/popup.html`);
await popup.waitForSelector('.popup button');
console.log('popup     ', (await popup.locator('.popup').innerText()).replace(/\s+/g, ' '));
console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'no page errors');
await ctx.close();
process.exit(errors.length || fail ? 1 : 0);
