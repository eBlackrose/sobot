// Loads the built extension and lets it fill live application forms in review
// mode. It NEVER submits: this only checks that fields are found and filled.
// Usage: npm run e2e -- [url ...]
import { chromium } from 'playwright';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ext = path.resolve(process.env.SOBOT_OUT || 'dist');
const profile = {
  firstName: 'Testy', lastName: 'McTestface', email: 'testy.mctestface@example.com', phone: '+1 512 555 0100',
  city: 'Austin', state: 'Texas', country: 'United States', postalCode: '78701', address: '1 Test St',
  linkedin: 'https://www.linkedin.com/in/testy', github: 'https://github.com/testy', portfolio: 'https://testy.dev',
  currentCompany: 'Example Co', currentTitle: 'Software Engineer', yearsOfExperience: '6',
  authorizedToWork: 'yes', requiresSponsorship: 'no', willingToRelocate: 'yes', salaryExpectation: '$150,000',
  noticePeriod: '2 weeks', earliestStartDate: '2 weeks from offer', workAuthorization: 'US citizen',
  resumeText: 'Testy McTestface. Software Engineer at Example Co, 2020-present. TypeScript, React, Node.',
  resumeFileName: 'resume.pdf', resumeFileType: 'application/pdf',
  resumeFileData: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64'),
  education: [{ school: 'University of Texas at Austin', degree: "Bachelor's Degree", field: 'Computer Science', startYear: '2012', endYear: '2016' }],
};

async function firstJob(kind, token) {
  const j = async (u) => (await fetch(u)).json();
  if (kind === 'greenhouse') { const d = await j(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs`); return d.jobs?.[0] && `https://job-boards.greenhouse.io/${token}/jobs/${d.jobs[0].id}`; }
  if (kind === 'lever') { const d = await j(`https://api.lever.co/v0/postings/${token}?mode=json&limit=1`); return d[0] && `${d[0].hostedUrl}/apply`; }
  if (kind === 'ashby') { const d = await j(`https://api.ashbyhq.com/posting-api/job-board/${token}`); return d.jobs?.[0] && `${d.jobs[0].jobUrl}/application`; }
}

let urls = process.argv.slice(2);
if (!urls.length) {
  const picks = [['greenhouse', ['anthropic', 'figma', 'discord']], ['lever', ['palantir', 'plaid', 'mistral']], ['ashby', ['ramp', 'notion', 'linear']]];
  for (const [kind, tokens] of picks) {
    for (const t of tokens) {
      const u = await firstJob(kind, t).catch(() => undefined);
      if (u) { urls.push(u); break; }
    }
  }
}

const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'sobot-e2e-')), {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
// Dummy key: AI answering fails cleanly, so this exercises the deterministic path only.
// The feed is off: the boards behind these live forms must not be read in the background by a test.
await sw.evaluate(async (profile) => {
  // Let the extension finish creating its first profile, then fill that profile in.
  for (let i = 0; i < 50 && !(await chrome.storage.local.get('profileIds')).profileIds; i++) await new Promise((r) => setTimeout(r, 100));
  await chrome.storage.local.set({ 'profile:default': { ...profile, id: 'default', label: 'Test', prefs: {} }, profileIds: ['default'], activeProfile: 'default', settings: { aiProvider: 'openai', openaiKey: 'sk-test-invalid', applyMode: 'review', feedOn: false } });
}, profile);

for (const url of urls) {
  console.log(`\n=== ${url}`);
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    // Ask the content script to run exactly as the Fill button would.
    await page.waitForSelector('[data-sobot]', { timeout: 40000, state: 'attached' });
    const tabId = await sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u || t.url?.startsWith(u.split('?')[0]))?.id, page.url());
    await sw.evaluate(async (id) => chrome.tabs.sendMessage(id, { type: 'sobot.fill' }), tabId);
    await page.waitForFunction(() => document.documentElement.dataset.sobotDone === '1', null, { timeout: 90000 });
    const rows = await page.evaluate(() => JSON.parse(document.documentElement.dataset.sobotRows ?? '[]'));
    let ok = 0;
    for (const r of rows) {
      const real = r.actual ? ` => page has "${String(r.actual).slice(0, 50)}"` : '';
      console.log(`  [${r.status.padEnd(7)}] ${r.kind.padEnd(8)} ${r.required ? '*' : ' '} ${r.label.slice(0, 70)}${r.detail ? `  (${r.detail.slice(0, 60)})` : ''}${real}`);
      if (r.status === 'filled') ok++;
    }
    console.log(`  -> ${ok}/${rows.length} filled, ${rows.filter((r) => r.status === 'FAILED').length} failed, ${rows.filter((r) => r.status === 'blocked').length} blocked`);
    if (pageErrors.length) console.log('  page errors:', pageErrors.slice(0, 3));
  } catch (e) {
    console.log('  ERROR', e.message.split('\n')[0]);
  }
  await page.close();
}
await ctx.close();
