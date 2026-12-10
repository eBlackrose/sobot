// Drives the ChatGPT engine end to end against a stand-in chat page (no account needed):
// background opens the tab, the content script types and sends, the reply is streamed and parsed.
// The stand-in copies ChatGPT's element names; it proves the plumbing, not ChatGPT's real markup.
import { chromium } from 'playwright';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NO_BOARD_HOSTS, POSTING_URL, leverBoard, standInBoards } from './standins.mjs';

const FAKE = `<!doctype html><title>fake chat</title>
<main></main>
<form><div id="prompt-textarea" class="ProseMirror" contenteditable="true"></div><button type="button" data-testid="send-button" disabled>Send</button></form>
<script>
  const ed = document.querySelector('#prompt-textarea'), btn = document.querySelector('button'), main = document.querySelector('main');
  window.prompts = [];
  ed.addEventListener('paste', (e) => { e.preventDefault(); ed.innerText = e.clipboardData.getData('text/plain'); btn.disabled = !ed.innerText.trim(); });
  btn.addEventListener('click', () => {
    if (btn.dataset.testid !== 'send-button') return;
    const prompt = ed.innerText; ed.innerText = ''; btn.dataset.testid = 'stop-button';
    const roleId = (prompt.split('[role id=')[1] || '').split(']')[0];
    const reply = /single word: ok/.test(prompt) ? { text: 'ok' }
      : /"roleId"/.test(prompt) ? { headline: 'Software Engineer', summary: 'Engineer with 8 years in TypeScript.', skills: [{ group: 'Languages', items: ['TypeScript', 'COBOL'] }], roles: [{ roleId, bullets: ['Built the billing API in TypeScript for the payments team', 'Grew revenue by 900% with a made-up project'] }], projects: [], gaps: ['Kubernetes'] }
      : /"mustHave"/.test(prompt) ? { level: 'Senior', yearsRequired: 5, mustHave: ['TypeScript'], niceToHave: [], keywords: ['TypeScript'], salaryMin: 150000, salaryMax: 200000, salaryCurrency: 'USD', companyStage: 'Series B', companySize: '51-200', companyFounded: 2019, workModel: 'Remote', strengths: ['TypeScript'], gaps: ['Kubernetes'], redFlags: [], summary: 'A backend role.' }
      : { score: 77, reason: 'Echo of ' + prompt.length + ' chars' };
    const full = JSON.stringify(reply);
    const box = document.createElement('div'); box.dataset.messageAuthorRole = 'assistant';
    box.innerHTML = '<div class="markdown"><p>Here you go:</p><pre><code></code></pre></div>'; main.append(box);
    const code = box.querySelector('code'); let i = 0;
    const t = setInterval(() => { i += 4; code.textContent = full.slice(0, i); if (i >= full.length) { clearInterval(t); btn.dataset.testid = 'send-button'; btn.disabled = true; } }, 300);
  });
</script>`;

const ext = path.resolve(process.env.SOBOT_OUT || 'dist');
const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'sobot-gpt-')), {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, NO_BOARD_HOSTS],
});
// The company boards are stand-ins: one made-up board with one posting, and no other board exists.
await standInBoards(ctx, leverBoard);
const urls = [];
await ctx.route('https://chatgpt.com/**', (r) => {
  urls.push(r.request().url());
  return r.fulfill({ contentType: 'text/html', body: FAKE });
});
const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
const id = new URL(sw.url()).host;
const page = await ctx.newPage();
await page.goto(`chrome-extension://${id}/dashboard.html`);
await page.waitForSelector('nav button');

let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`);
  if (!ok) fail++;
};
const call = (msg) => page.evaluate((m) => chrome.runtime.sendMessage(m), msg);

// Playwright only intercepts tabs it knows from the start, so hand the engine a tab opened here.
const chatTab = await ctx.newPage();
await chatTab.goto('https://chatgpt.com/');
await page.bringToFront();
await sw.evaluate(async () => chrome.storage.session.set({ gptTab: (await chrome.tabs.query({ url: 'https://chatgpt.com/*' }))[0].id }));

let t = Date.now();
const r1 = await call({ type: 'llm.test' });
check('plain-text request through the chat tab', r1.ok && r1.data === 'ok', `${JSON.stringify(r1)} in ${Date.now() - t}ms`);
check('uses a temporary chat', urls.some((u) => u.includes('temporary-chat=true')), urls.at(-1));
const tabs1 = ctx.pages().filter((p) => p.url().startsWith('https://chatgpt.com'));
check('one background chat tab, dashboard still in front', tabs1.length === 1 && (await page.evaluate(() => document.visibilityState)) === 'visible');

// Two requests at once must queue, reuse the same tab, and each get its own fresh chat.
t = Date.now();
const [a, b] = await Promise.all([call({ type: 'llm.test' }), call({ type: 'llm.test' })]);
check('concurrent requests are queued', a.ok && b.ok && a.data === 'ok' && b.data === 'ok', `in ${Date.now() - t}ms`);
check('still exactly one chat tab', ctx.pages().filter((p) => p.url().startsWith('https://chatgpt.com')).length === 1);
check('a fresh chat per request', urls.length >= 3, `${urls.length} page loads`);

// Structured request: score a job (needs a resume on the profile).
await page.evaluate(async () => {
  const k = 'profile:default';
  const cur = (await chrome.storage.local.get(k))[k] ?? {};
  await chrome.storage.local.set({ [k]: { ...cur, id: 'default', label: 'Test', prefs: {}, firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', resumeText: 'Ada Lovelace. Software engineer, 8 years, TypeScript.', skills: 'Languages: TypeScript', seniority: 'Senior', salaryFloor: '140000', salaryTarget: '170000', salaryCurrency: 'USD', work: [{ id: 'r1', company: 'Acme', title: 'Engineer', location: 'Remote', start: '2018', end: '', tech: 'TypeScript', bullets: 'Built the billing API in TypeScript', extra: '' }] }, profileIds: ['default'], activeProfile: 'default' });
});
const added = await page.evaluate((url) => chrome.runtime.sendMessage({ type: 'job.addUrl', url }), POSTING_URL);
check('structured request (job fit score) through the chat tab', added.ok && added.data.score === 77, added.ok ? `score ${added.data.score}: ${added.data.scoreReason}` : added.error);

// Analyse the job, write its resume, build the PDF.
if (added.ok) {
  const an = await call({ type: 'job.analyze', id: added.data.id });
  check('job analysis gives level, stage, founding year and a salary figure inside the posted range', an.ok && an.data.analysis.level === 'Senior' && an.data.analysis.companyFounded === 2019 && an.data.analysis.salaryAsk === 183000, an.ok ? `ask ${an.data.analysis.salaryAsk}: ${an.data.analysis.salaryReason}` : an.error);
  const rs = await call({ type: 'job.resume', id: added.data.id });
  const data = rs.ok ? rs.data.resume.data : undefined;
  check('resume for the job is written from the profile', !!data && data.roles[0].roleId === 'r1' && data.roles[0].bullets.length === 1, rs.ok ? JSON.stringify(data.roles[0].bullets) : rs.error);
  check('invented skill and invented number are removed', !!data && JSON.stringify(data.skills) === '[{"group":"Languages","items":["TypeScript"]}]' && !JSON.stringify(data).includes('900%'));
  const pdf = await call({ type: 'job.resumePdf', id: added.data.id });
  check('resume PDF is produced', pdf.ok && atob(pdf.data.data).startsWith('%PDF-') && /Ada_Lovelace_.*\.pdf/.test(pdf.data.name), pdf.ok ? `${pdf.data.name}, ${Math.round(pdf.data.data.length * 0.75 / 1024)} KB` : pdf.error);
}

// ChatGPT renames its elements now and then: no role markers, no <pre><code>, and a stop button that never goes away.
{
  const odd = FAKE.replace("box.dataset.messageAuthorRole = 'assistant';", "const me = document.createElement('div'); me.textContent = prompt; main.append(me);")
    .replace('<div class="markdown"><p>Here you go:</p><pre><code></code></pre></div>', '<div>JSON</div><div class="x"></div>')
    .replace("querySelector('code')", "querySelector('.x')")
    .replace("btn.dataset.testid = 'send-button'; btn.disabled = true;", '')
    .replace("{ score: 77", "/\"firstName\"/.test(prompt) ? { firstName: 'ADA', lastName: 'KING', email: 'ada@example.com', phone: '', city: 'Austin', state: 'TX', country: '', linkedin: '', github: '', portfolio: '', currentCompany: '', currentTitle: '', yearsOfExperience: '8', headline: 'Engineer', summary: 'Engineer.', skills: 'Languages: Go', seniority: 'Senior', certifications: '', spokenLanguages: '', work: [{ company: 'Acme', title: 'Engineer', location: '', start: 'Jan 2020', end: '', bullets: 'Built it', tech: 'Go' }], projects: [], education: [] } : { score: 77");
  await ctx.unroute('https://chatgpt.com/**');
  await ctx.route('https://chatgpt.com/**', (r) => r.fulfill({ contentType: 'text/html', body: odd }));
  const id2 = await page.evaluate(async () => {
    const { profileIds } = await chrome.storage.local.get('profileIds');
    const base = (await chrome.storage.local.get('profile:' + profileIds[0]))['profile:' + profileIds[0]];
    const blank = Object.fromEntries(Object.entries(base).map(([k, v]) => [k, Array.isArray(v) ? [] : typeof v === 'string' ? '' : v]));
    await chrome.storage.local.set({ 'profile:px': { ...blank, id: 'px', label: 'Profile 2', resumeText: 'ADA KING\nAustin, TX | ada@example.com' }, profileIds: [...profileIds, 'px'], activeProfile: 'px' });
    return 'px';
  });
  await page.goto(`chrome-extension://${id}/dashboard.html#profile`);
  await page.reload();
  await page.click('text=Fill in my profile from this resume');
  await page.waitForSelector('#resume .notice:has-text("Reading your resume")');
  check('contact details appear at once, before ChatGPT answers', (await page.inputValue('#basics input >> nth=0')) === 'Ada');
  if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}-reading.png` });
  // Refreshing the page in the middle must not lose the result.
  await page.reload();
  await page.waitForSelector('#resume .notice:has-text("Reading your resume")');
  await page.waitForSelector('#resume .notice.ok, #resume .notice.bad', { timeout: 90000 });
  await page.waitForSelector('#experience .row-card');
  const shown = await page.inputValue('#basics input >> nth=0');
  const saved = await page.evaluate(async (k) => (await chrome.storage.local.get(k))[k], 'profile:' + id2);
  check('resume fills the profile on an unfamiliar ChatGPT layout', shown === 'Ada' && saved.firstName === 'Ada' && saved.work[0]?.company === 'Acme' && saved.label === 'Ada King' && saved.country === 'United States', JSON.stringify({ shown, label: saved.label, err: await page.locator('.notice.bad').allInnerTexts() }));
}

// Signed-out page must fail with a clear message, never hang.
await ctx.unroute('https://chatgpt.com/**');
await ctx.route('https://chatgpt.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<button data-testid="login-button">Log in</button>' }));
const out = await call({ type: 'llm.test' });
await new Promise((r) => setTimeout(r, 300));
check('signed-out ChatGPT gives a clear error', !out.ok && /signed out/i.test(out.error), out.error ?? '');

await ctx.close();
process.exit(fail ? 1 : 0);
