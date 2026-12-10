// The whole flow in one run, with a stand-in for every outside service:
// resume upload -> profile -> autopilot reads a job list -> analysis -> resume per job -> form filled and
// submitted -> contacts -> emails -> follow-up. Nothing leaves the machine: the AI, the job list, the
// application forms, the contact finder and Gmail are all answered here.
// Optional argument: a folder for screenshots and the uploaded resume PDFs.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BOARD_HOSTS, NO_BOARD_HOSTS, PAGE_HOSTS, standInBoards } from './standins.mjs';

const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });
const t0 = Date.now();
const at = () => `${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s`;
const say = (s) => console.log(`[${at()}] ${s}`);
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`);
  if (!ok) fail++;
};

// ---- the person -------------------------------------------------------------------------------------------------
const RESUME = [
  'Ada Lovelace',
  'Austin, TX | ada@example.com | (512) 555-0100 | linkedin.com/in/ada-example | github.com/ada-example',
  'Senior Full-Stack Engineer',
  'SUMMARY',
  'Full-stack engineer with 8 years building web products in TypeScript, React and Node.js.',
  'EXPERIENCE',
  'Senior Software Engineer, Acme Payments, Remote | Mar 2021 - Present',
  '- Built the billing dashboard in React and TypeScript used by 4,000 merchants',
  '- Designed a GraphQL API on Node.js and PostgreSQL that replaced 12 REST endpoints',
  '- Moved deployments to AWS ECS with Docker, cutting release time from 2 hours to 15 minutes',
  '- Mentored 3 engineers and led the checkout rewrite',
  'Software Engineer, Brightside Labs, Austin, TX | Jun 2018 - Feb 2021',
  '- Shipped a Next.js marketing site and a React component library',
  '- Wrote Python services for data import, processing 2 million rows a day',
  '- Added end-to-end tests with Playwright',
  'EDUCATION',
  'B.S. Computer Science, University of Texas at Austin, 2018',
  'SKILLS',
  'Languages: TypeScript, JavaScript, Python, SQL',
  'Frontend: React, Next.js',
  'Backend: Node.js, GraphQL, PostgreSQL',
  'Cloud: AWS, Docker',
];

// ---- the job list -----------------------------------------------------------------------------------------------
const hex = (n) => 'aaaa' + String(n).padStart(20, '0');
const young = String(new Date().getFullYear() - 2);
const posted = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
const entry = (n, company, title, o = {}) => {
  const slug = company.toLowerCase().replace(/[^a-z]/g, '');
  return {
    displayScore: o.score ?? 90,
    rankDesc: 'Strong match on stack and level',
    jobResult: {
      jobId: hex(n),
      jobTitle: title,
      jobLocation: o.location ?? 'United States',
      workModel: o.workModel ?? 'Remote',
      isRemote: true,
      applyLink: o.apply ?? `https://jobs.lever.co/${slug}/${hex(n)}`,
      publishTime: posted,
      jobSummary: `${company} is hiring a ${title} to build its product with React, TypeScript, Node.js and PostgreSQL on AWS.`,
      coreResponsibilities: ['Build features end to end in React and Node.js', 'Own the GraphQL API and the PostgreSQL schema', 'Ship to AWS several times a day'],
      qualifications: { mustHave: ['5+ years with React and TypeScript', 'Node.js and PostgreSQL in production', 'Kubernetes'], preferredHave: ['GraphQL', 'Startup experience'] },
    },
    companyResult: { companyName: company, companySize: o.size ?? '11-50 employees', companyFoundYear: o.founded ?? young, companyURL: `https://www.${slug}.standin.dev`, isAgency: false, fundraisingCurrentStage: 'Seed' },
  };
};
const LIST = [
  entry(1, 'Young Co', 'Senior Full Stack Engineer', { score: 92 }),
  entry(2, 'Young Co', 'AI Engineer', { score: 90 }),
  entry(3, 'Agent Co', 'Full Stack Engineer', { score: 88 }),
  entry(4, 'Clear Co', 'Full Stack Engineer', { score: 86 }),
  entry(5, 'Captcha Co', 'Software Engineer', { score: 84 }),
  entry(12, 'Notice Co', 'Full Stack Engineer', { score: 82 }),
  entry(6, 'Low Co', 'Full Stack Engineer', { score: 40 }),
  entry(7, 'Workday Co', 'Full Stack Engineer', { score: 91, apply: 'https://workdayco.wd1.myworkdayjobs.com/en-US/careers/job/1' }),
  entry(8, 'Big Co', 'Full Stack Engineer', { size: '1001-5000 employees' }),
  entry(9, 'Hybrid Co', 'Full Stack Engineer', { workModel: 'Hybrid', location: 'New York, NY' }),
  entry(10, 'Role Co', 'Backend Engineer'),
  entry(11, 'London Co', 'Full Stack Engineer', { location: 'London, United Kingdom', score: 70 }),
];

// ---- the application form (Lever's shape: questions in a list, a normal form post, then a thank-you page) -------
const q = (label, field, required = true) => `<li class="application-question"><label><div class="application-label">${label}${required ? '<span class="required">✱</span>' : ''}</div><div class="application-field">${field}</div></label></li>`;
const sel = (name, opts, required) => `<select name="${name}"${required ? ' required' : ''}><option value="">Select...</option>${opts.map((o) => `<option>${o}</option>`).join('')}</select>`;
const form = (slug) => `<!doctype html><title>Apply</title><body style="font:14px sans-serif;max-width:640px;margin:20px auto">
<h2>Full Stack Engineer</h2>
<form id="application-form" method="post" enctype="multipart/form-data"><ul style="list-style:none;padding:0">
${q('Resume/CV', '<input type="file" name="resume" required>')}
${q('Full name', '<input type="text" name="name" required>')}
${q('Email', '<input type="email" name="email" required>')}
${q('Phone', '<input type="text" name="phone" required>')}
${q('Current location', '<input type="text" name="location">', false)}
${q('Current company', '<input type="text" name="org">', false)}
${q('LinkedIn URL', '<input type="text" name="urls[LinkedIn]">', false)}
${q('GitHub URL', '<input type="text" name="urls[GitHub]">', false)}
${q('Portfolio URL', '<input type="text" name="urls[Portfolio]">', false)}
<li class="application-question"><div class="application-label">Are you legally authorized to work in the United States?<span class="required">✱</span></div><div class="application-field"><label><input type="radio" name="auth" value="Yes" required>Yes</label><label><input type="radio" name="auth" value="No">No</label></div></li>
${q('Will you now or in the future require sponsorship for employment visa status?', sel('sponsor', ['Yes', 'No'], true))}
${q('What are your salary expectations?', '<input type="text" name="salary" required>')}
${q('Why do you want to work here?', '<textarea name="why" required></textarea>')}
${q('How many years of experience do you have with React?', '<input type="text" name="react" required>')}
${q('How did you hear about this job?', sel('source', ['LinkedIn', 'Company website', 'Referral', 'Other']), false)}
${slug === 'clearco' ? '<li class="application-question"><div class="application-label">Do you have an active U.S. security clearance?<span class="required">✱</span></div><div class="application-field"><label><input type="radio" name="clearance" value="Yes" required>Yes</label><label><input type="radio" name="clearance" value="No">No</label></div></li>' : ''}
${slug === 'noticeco' ? q('What is your notice period?', '<input type="text" name="notice" required>') : ''}
${q('Cover letter', '<textarea name="cover"></textarea>', false)}
${q('Additional information', '<textarea name="comments"></textarea>', false)}
${q('Gender', sel('eeo[gender]', ['Male', 'Female', 'Decline to self-identify']), false)}
${q('Race', sel('eeo[race]', ['Asian', 'Black or African American', 'Hispanic or Latino', 'White', 'Two or more races', 'Decline to self-identify']), false)}
${q('Veteran status', sel('eeo[veteran]', ['I am a veteran', 'I am not a veteran', 'Decline to self-identify']), false)}
<li class="application-question"><label><input type="checkbox" name="consent" required> I agree to the privacy policy<span class="required">✱</span></label></li>
</ul>
${slug === 'captchaco' ? '<iframe src="https://www.google.com/recaptcha/api2/bframe?k=test" style="width:320px;height:480px"></iframe>' : ''}
<button type="submit">Submit application</button></form>
<script>
  document.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, data = {};
    for (const [k, v] of new FormData(f)) data[k] = v instanceof File ? { file: v.name, type: v.type, b64: btoa(String.fromCharCode(...new Uint8Array(await v.arrayBuffer()))) } : v;
    await fetch(location.pathname.replace(/apply$/, 'record'), { method: 'POST', body: JSON.stringify(data) });
    location.href = location.pathname.replace(/apply$/, 'thanks');
  });
</script>`;

// ---- stand-ins inside the background worker: the AI, the contact finder, Gmail, Google sign-in and the company boards
// `hosts`: the hosts company boards are read from. `boards`: what they answer, by the start of the address (see boardAnswers).
function stubs({ hosts, boards }) {
  if (globalThis.__flow) {
    globalThis.__flow.boards = boards;
    return false;
  }
  const F = (globalThis.__flow = { calls: [], mails: [], outside: [], notes: [], auth: [], inbox: [], read: true, reads: 0, boards });
  const real = globalThis.fetch.bind(globalThis);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  const ai = (name, user) => {
    const company = (user.match(/<job>\nCompany: (.*)/) ?? [])[1] ?? '';
    if (name === 'profile')
      return {
        firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', phone: '(512) 555-0100', city: 'Austin', state: 'TX', country: '',
        linkedin: 'linkedin.com/in/ada-example', github: 'github.com/ada-example', portfolio: '', currentCompany: 'Acme Payments', currentTitle: 'Senior Software Engineer', yearsOfExperience: '8',
        headline: 'Senior Full-Stack Engineer', summary: 'Full-stack engineer with 8 years building web products in TypeScript, React and Node.js.',
        skills: 'Languages: TypeScript, JavaScript, Python, SQL\nFrontend: React, Next.js\nBackend: Node.js, GraphQL, PostgreSQL\nCloud: AWS, Docker', seniority: 'Senior', certifications: '', spokenLanguages: '',
        work: [
          { company: 'Acme Payments', title: 'Senior Software Engineer', location: 'Remote', start: 'Mar 2021', end: '', tech: 'React, TypeScript, GraphQL, Node.js, PostgreSQL, AWS, ECS, Docker', bullets: 'Built the billing dashboard in React and TypeScript used by 4,000 merchants\nDesigned a GraphQL API on Node.js and PostgreSQL that replaced 12 REST endpoints\nMoved deployments to AWS ECS with Docker, cutting release time from 2 hours to 15 minutes\nMentored 3 engineers and led the checkout rewrite' },
          { company: 'Brightside Labs', title: 'Software Engineer', location: 'Austin, TX', start: 'Jun 2018', end: 'Feb 2021', tech: 'Next.js, React, Python, Playwright', bullets: 'Shipped a Next.js marketing site and a React component library\nWrote Python services for data import, processing 2 million rows a day\nAdded end-to-end tests with Playwright' },
        ],
        projects: [],
        education: [{ school: 'University of Texas at Austin', degree: 'B.S.', field: 'Computer Science', startYear: '', endYear: '2018' }],
      };
    if (name === 'analysis')
      return { level: 'Senior', yearsRequired: 5, mustHave: ['5+ years with React and TypeScript', 'Node.js and PostgreSQL in production', 'Kubernetes'], niceToHave: ['GraphQL', 'Startup experience'], keywords: ['React', 'TypeScript', 'Node.js', 'PostgreSQL', 'AWS', 'GraphQL', 'Kubernetes'], salaryMin: 150000, salaryMax: 190000, salaryCurrency: 'USD', companyStage: 'Seed', companySize: '', companyFounded: 0, workModel: 'Remote (US)', strengths: ['React and TypeScript', 'Node.js and PostgreSQL'], gaps: ['Kubernetes'], redFlags: [], summary: `A product engineering role at ${company}. Small team, full ownership.` };
    if (name === 'resume') {
      const ids = [...new Set([...user.matchAll(/\[role id=([^\]]+)\]/g)].map((m) => m[1]))];
      return {
        headline: 'Senior Full-Stack Engineer',
        summary: 'Full-stack engineer with 8 years building web products in TypeScript, React and Node.js. Most recently built billing and checkout at a payments company.',
        skills: [{ group: 'Frontend', items: ['React', 'TypeScript', 'Next.js'] }, { group: 'Backend', items: ['Node.js', 'GraphQL', 'PostgreSQL', 'Kubernetes'] }, { group: 'Cloud', items: ['AWS', 'Docker'] }],
        roles: [
          { roleId: ids[0], bullets: ['Built the billing dashboard in React and TypeScript, used by 4,000 merchants to manage invoices and payouts', 'Designed a GraphQL API on Node.js and PostgreSQL that replaced 12 REST endpoints and simplified the client code', 'Moved deployments to AWS ECS with Docker, cutting release time from 2 hours to 15 minutes', 'Cut page load time by 73% by moving the rendering tier to Kubernetes', 'Mentored 3 engineers and led the checkout rewrite'] },
          { roleId: ids[1], bullets: ['Shipped a Next.js marketing site and a React component library shared by two product teams', 'Wrote Python services for data import, processing 2 million rows a day'] },
        ],
        projects: [],
        gaps: ['Kubernetes'],
      };
    }
    if (name === 'answers') {
      const answers = [...user.matchAll(/<question id="([^"]+)" type="([^"]+)"[^>]*>([\s\S]*?)<\/question>/g)].map(([, id, , body]) => {
        const label = body.split('\n')[0];
        const options = /\nOptions: (\[.*\])/.test(body) ? JSON.parse(body.match(/\nOptions: (\[.*\])/)[1]) : [];
        if (/why do you want/i.test(label)) return { id, answer: `I have spent the last four years building billing and checkout at Acme Payments in React and Node.js, and ${company} is working on the same kind of product at an earlier stage. I would like to own features end to end on a small team.`, confidence: 0.85 };
        if (/how did you hear/i.test(label)) return { id, answer: options.find((o) => /company website/i.test(o)) ?? 'Company website', confidence: 0.9 };
        if (/years of experience .* react/i.test(label)) return { id, answer: '8', confidence: 0.9 };
        return { id, answer: '', confidence: 0 };
      });
      return { answers };
    }
    if (name === 'email') {
      const first = ((user.match(/<recipient>\nName: (\S+)/) ?? [])[1] ?? 'there');
      const follow = /<earlier_email>/.test(user);
      return { subject: follow ? 'Re: full stack role' : `full stack role at ${company}`, body: follow ? `Hi ${first}, a short follow-up on my application. I wrote up how we made releases much quicker at Acme Payments. Happy to send it over.` : `Hi ${first},\n\nI applied for the engineering role at ${company} today. At Acme Payments I built the billing dashboard merchants use every day, and the GraphQL API behind it.\n\nWould you have ten minutes to look at my application?` };
    }
    if (name === 'score') return { score: 80, reason: 'Meets the stack and level.' };
    if (name === 'letter') return `${company} is building what I spent four years on at Acme Payments.\n\nI built the billing dashboard and the GraphQL API behind it.\n\nAda Lovelace`;
    return 'ok';
  };
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input?.url ?? input);
    if (url.startsWith('https://api.openai.com/')) {
      const body = JSON.parse(init.body);
      const [system, user] = body.messages.map((m) => m.content);
      const name = body.response_format?.json_schema?.name ?? (/cover letter/.test(system) ? 'letter' : 'text');
      F.calls.push({ name, at: Date.now(), company: (user.match(/<job>\nCompany: (.*)/) ?? [])[1] ?? '', chars: system.length + user.length, asked: name === 'answers' ? [...user.matchAll(/<question id="[^"]+" type="[^"]+"[^>]*>([^\n<]*)/g)].map((m) => m[1]) : undefined });
      await new Promise((r) => setTimeout(r, 400));
      const reply = ai(name, user);
      return json({ choices: [{ message: { content: typeof reply === 'string' ? reply : JSON.stringify(reply) } }] });
    }
    if (url.startsWith('https://api.hunter.io/')) {
      const u = new URL(url);
      F.calls.push({ name: `hunter${u.pathname.replace('/v2', '')}`, at: Date.now(), company: u.searchParams.get('domain') ?? '' });
      const d = u.searchParams.get('domain');
      if (u.pathname.endsWith('/domain-search') && d)
        return json({ data: { organization: d.split('.')[0], emails: [
          { value: `grace@${d}`, first_name: 'Grace', last_name: 'Hopper', position: 'CTO', verification: { status: 'valid' } },
          { value: `linus@${d}`, first_name: 'Linus', last_name: 'Founder', position: 'Founder & CEO', verification: { status: 'accept_all' } },
          { value: `sam@${d}`, first_name: 'Sam', last_name: 'Recruiter', position: 'Technical Recruiter', verification: { status: 'valid' } },
          { value: `pat@${d}`, first_name: 'Pat', last_name: 'Sales', position: 'Account Executive', verification: { status: 'valid' } },
        ] } });
      return json({ data: {} });
    }
    if (url.startsWith('https://dns.google/')) {
      // "Which mail servers does this domain have": every stand-in company has one.
      const u = new URL(url);
      (F.dns ??= []).push({ name: `dns ${u.searchParams.get('type')}`, company: u.searchParams.get('name') ?? '' });
      return json({ Status: 0, Answer: [{ type: 15, data: '10 mx.mail.test.' }] });
    }
    if (url.startsWith('https://gmail.googleapis.com/') && !init.body) {
      // The stand-in inbox: conversations, a search, single messages. Answers only what Gmail's metadata format gives.
      F.reads++;
      if (!F.read) return json({ error: { message: 'insufficient scope' } }, 403);
      const u = new URL(url);
      const wire = (m) => ({ id: m.id, threadId: m.threadId, labelIds: m.mine ? ['SENT'] : ['INBOX'], snippet: m.snippet ?? '', internalDate: String(m.at), payload: { headers: [{ name: 'From', value: m.from }, { name: 'Subject', value: m.subject ?? '' }, ...Object.entries(m.headers ?? {}).map(([name, value]) => ({ name, value }))] } });
      const own = F.mails.map((m) => ({ id: m.id, threadId: m.threadId, mine: true, from: 'Ada Lovelace <ada@example.com>', subject: (m.mime.match(/^Subject: (.*)$/m) ?? [])[1] ?? '', at: m.at }));
      const thread = u.pathname.match(/\/threads\/([^/]+)$/);
      if (thread) return json({ messages: [...own, ...F.inbox].filter((m) => m.threadId === thread[1]).map(wire) });
      const one = u.pathname.match(/\/messages\/([^/]+)$/);
      if (one) return json(wire(F.inbox.find((m) => m.id === one[1])));
      const q = u.searchParams.get('q') ?? '';
      const from = (q.match(/from:(\S+?)[\s}]/) ?? q.match(/from:(\S+)$/) ?? [])[1];
      const after = Number((q.match(/after:(\d+)/) ?? [])[1] ?? 0) * 1000;
      const phrase = (q.match(/^"([^"]+)"/) ?? [])[1];
      const hits = F.inbox.filter((m) => m.at >= after && (from ? m.from.toLowerCase().includes(from.toLowerCase() + '>') || m.from.toLowerCase().endsWith(from.toLowerCase()) : phrase ? `${m.from} ${m.subject} ${m.snippet}`.includes(phrase) : false));
      return json({ messages: hits.map((m) => ({ id: m.id })) });
    }
    if (url.startsWith('https://gmail.googleapis.com/')) {
      const raw = JSON.parse(init.body).raw.replace(/-/g, '+').replace(/_/g, '/');
      const id = `m${F.mails.length + 1}`;
      F.mails.push({ id, at: Date.now(), auth: init.headers.Authorization, mime: atob(raw), threadId: JSON.parse(init.body).threadId ?? `t${F.mails.length + 1}` });
      return json({ id, threadId: F.mails.at(-1).threadId });
    }
    // Company job boards, the public list of them, the list of YC companies and the board pages a logo is read from: "not found", unless the test gave the address an answer.
    // "*.name" stands for every host under it: Recruitee and Workday give each company its own.
    const host = URL.canParse(url) ? new URL(url).host : '';
    if (url.startsWith('https://') && hosts.some((h) => (h.startsWith('*.') ? host.endsWith(h.slice(1)) : host === h))) {
      const known = Object.keys(F.boards).find((k) => url.startsWith(k));
      return known ? json(F.boards[known]) : json({}, 404);
    }
    F.outside.push(url);
    return real(input, init);
  };
  chrome.identity.launchWebAuthFlow = async (o) => {
    F.auth.push(o.interactive ? 'window shown' : 'silent');
    return `https://test.chromiumapp.org/#access_token=test-token&expires_in=3600&scope=${encodeURIComponent('https://www.googleapis.com/auth/gmail.send' + (F.read ? ' https://www.googleapis.com/auth/gmail.readonly' : ''))}`;
  };
  chrome.notifications.create = (o, cb) => {
    F.notes.push(`${o.title}: ${o.message}`);
    cb?.();
  };
  // Tabs the extension opens by itself are not caught by the test's stand-in pages, so it is handed spare tabs opened here.
  chrome.tabs.create = async (o) => {
    const t = (await chrome.tabs.query({})).find((x) => x.url === 'about:blank');
    if (!t) throw new Error('test: no spare tab left');
    return chrome.tabs.update(t.id, { url: o.url });
  };
  return true;
}

// ---- browser ----------------------------------------------------------------------------------------------------
const ext = path.resolve(process.env.SOBOT_OUT || 'dist');
const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'sobot-flow-')), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1400, height: 900 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, NO_BOARD_HOSTS],
});
// What the company boards answer: the start of an address -> the JSON it gives. A board that is not here does not exist ("not found").
// To give one an answer, add it here and call arm().
const boardAnswers = {};
// The same answers for a request made before the worker has its stand-ins, or just after Chrome restarted it. No real board is ever asked.
await standInBoards(ctx, (url) => boardAnswers[Object.keys(boardAnswers).find((k) => url.startsWith(k))]);
const HTML = 'text/html; charset=utf-8';
const posts = [];
const listAsked = [];
await ctx.route('https://jobright.ai/**', (r) => {
  const u = new URL(r.request().url());
  if (u.pathname.startsWith('/swan/recommend/list/jobs')) {
    listAsked.push(Date.now());
    const p = Number(u.searchParams.get('position'));
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, result: { jobList: LIST.slice(p, p + 20) } }) });
  }
  if (u.pathname === '/jobs/recommend') return r.fulfill({ contentType: HTML, body: '<!doctype html><title>Jobright</title><body>Recommended</body>' });
  return r.fulfill({ status: 404, body: '' });
});
await ctx.route('https://jobs.lever.co/**', (r) => {
  const req = r.request();
  const [, slug, id, tail] = new URL(req.url()).pathname.split('/');
  if (tail === 'record') {
    posts.push({ slug, id, at: Date.now(), data: JSON.parse(req.postData() ?? '{}') });
    return r.fulfill({ body: 'ok' });
  }
  if (tail === 'thanks') return r.fulfill({ contentType: HTML, body: '<!doctype html><h1>Application submitted!</h1><p>Thank you for applying. We will be in touch.</p>' });
  if (tail === 'apply') return r.fulfill({ contentType: HTML, body: form(slug) });
  return r.fulfill({ contentType: HTML, body: '<!doctype html><h1>Job</h1>' });
});
await ctx.route('https://www.google.com/recaptcha/**', (r) => r.fulfill({ contentType: HTML, body: '<body>Select all squares with traffic lights</body>' }));

const worker = () => ctx.serviceWorkers()[0];
const sw0 = worker() ?? (await ctx.waitForEvent('serviceworker'));
const extId = new URL(sw0.url()).host;
let restarts = 0;
const arm = async () => {
  if (await worker().evaluate(stubs, { hosts: [...BOARD_HOSTS, ...PAGE_HOSTS], boards: boardAnswers })) restarts++;
};
await arm();
const F = () => worker().evaluate(() => globalThis.__flow);

const dash = await ctx.newPage();
const pageErrors = [];
dash.on('pageerror', (e) => pageErrors.push(e.message));
// The made-up companies have no website icon to load; that is not an error of the page.
dash.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && pageErrors.push(m.text()));
await dash.goto(`chrome-extension://${extId}/dashboard.html#profile`);
await dash.waitForSelector('nav button');
const call = (m) => dash.evaluate((x) => chrome.runtime.sendMessage(x), m);
const rows = (store) => dash.evaluate((s) => new Promise((res) => { const o = indexedDB.open('sobot'); o.onsuccess = () => { const g = o.result.transaction(s).objectStore(s).getAll(); g.onsuccess = () => res(g.result); }; }), store);
const put = (store, row) => dash.evaluate(([s, v]) => new Promise((res) => { const o = indexedDB.open('sobot'); o.onsuccess = () => { const tx = o.result.transaction(s, 'readwrite'); tx.objectStore(s).put(v); tx.oncomplete = () => { new BroadcastChannel('sobot-db').postMessage([s]); res(); }; }; }), [store, row]);
const profile = () => dash.evaluate(async () => (await chrome.storage.local.get('profile:default'))['profile:default']);
const shot = async (name, full = false) => out && (await dash.screenshot({ path: path.join(out, `${name}.png`), fullPage: full }));
const goTab = async (tab) => {
  await dash.click(`nav button[data-tab="${tab}"]`);
  await dash.waitForTimeout(700);
};

// ================================================= 1. Profile ====================================================
say('STEP 1: upload a resume, let the AI fill the profile');
await dash.evaluate(() => chrome.storage.local.set({ settings: { aiProvider: 'openai', openaiKey: 'sk-test', hunterKey: 'h-test', googleClientId: '1234567890-abc123.apps.googleusercontent.com', emailBusinessHours: false, emailGapMinMin: 1, emailGapMaxMin: 1, applyDelaySec: 30, applyPerCompanyDays: 0 } }));
// One application per company in a while is switched off for steps 2 to 7, which apply to two jobs at one company; step 9 switches it on.
{
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const pg = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  RESUME.forEach((l, i) => pg.drawText(l, { x: 40, y: 750 - i * 16, size: 10, font }));
  const file = path.join(tmpdir(), 'ada-resume.pdf');
  writeFileSync(file, await doc.save());
  const t = Date.now();
  await dash.setInputFiles('#resume input[type=file]', file);
  await dash.waitForSelector('#resume .notice.ok, #resume .notice.bad', { timeout: 60000 });
  await dash.waitForTimeout(1200);
  const p = await profile();
  check('1.1 the uploaded PDF is read and the profile is filled from it', p.firstName === 'Ada' && p.work.length === 2 && p.education.length === 1 && /TypeScript/.test(p.skills), `in ${Date.now() - t}ms: ${await dash.innerText('#resume .notice')}`);
  check('1.2 the roles keep their dates, tech and bullets', p.work[0].start === 'Mar 2021' && p.work[0].end === '' && /GraphQL/.test(p.work[0].tech) && p.work[0].bullets.split('\n').length === 4, JSON.stringify({ start: p.work[0].start, tech: p.work[0].tech }));
  check('1.3 country is filled in for a US state', p.country === 'United States', `country "${p.country}"`);
  await dash.reload();
  await dash.waitForSelector('#resume');
  const todo = await dash.evaluate(() => [...document.querySelectorAll('.profile .missing, .profile .gaps-list li, .profile .todo li')].map((e) => e.textContent));
  say(`  still missing after the AI step, as the page words it: ${JSON.stringify(todo)}`);
  await shot('1-profile-after-upload', true);
  const ready = await call({ type: 'autopilot.set', on: true });
  check('1.4 autopilot refuses to start until the target role, the work authorization answers and a salary are there', !ready.ok && /target role/.test(ready.error) && /work authorization/.test(ready.error) && /salary/.test(ready.error), ready.error ?? 'it started');
  // The person picks the target role and answers the questions only they can answer.
  await dash.locator('#target select').first().selectOption({ label: 'Full-stack + AI' });
  await dash.fill('#target input[placeholder="e.g. 140000"]', '150000');
  await dash.fill('#target input[placeholder="e.g. 170000"]', '180000');
  await dash.locator('#auth select').nth(0).selectOption({ label: 'Yes' });
  await dash.locator('#auth select').nth(1).selectOption({ label: 'No' });
  await dash.waitForSelector('.pill.ok:text("Saved")');
  await dash.waitForTimeout(900);
  const saved = await profile();
  check('1.5 what was chosen on the page is saved', saved.prefs.target === 'both' && saved.authorizedToWork === 'yes' && saved.requiresSponsorship === 'no' && saved.salaryFloor === '150000', JSON.stringify({ t: saved.prefs.target, a: saved.authorizedToWork, s: saved.requiresSponsorship, f: saved.salaryFloor }));
}

// ================================================= 2. Finding jobs ==============================================
say('STEP 2: turn autopilot on; it reads the job list in a background tab');
const spare = [];
for (let i = 0; i < 12; i++) spare.push(await ctx.newPage());
await dash.bringToFront();
await arm();
const seen = new Map();
const timeline = [];
const watch = setInterval(async () => {
  try {
    for (const j of await rows('jobs')) {
      if (seen.get(j.id) !== j.status) {
        timeline.push(`[${at()}] ${j.company} / ${j.title}: ${seen.get(j.id) ?? '(saved)'} -> ${j.status}${j.error ? ` (${j.error})` : ''}`);
        seen.set(j.id, j.status);
      }
    }
  } catch { /* page busy */ }
}, 1000);
const tOn = Date.now();
const on = await call({ type: 'autopilot.set', on: true });
check('2.1 autopilot turns on', on.ok, on.error ?? '');
let jobs = [];
const byCo = (c, t) => jobs.find((j) => j.company === c && (!t || j.title === t));
for (let i = 0; i < 90; i++) {
  await dash.waitForTimeout(1000);
  jobs = await rows('jobs');
  if (jobs.some((j) => (j.history ?? []).some((h) => h.note === 'Queued by autopilot'))) break;
}
const st = (await call({ type: 'queue.status' })).data;
say(`  list read and jobs queued ${Math.round((Date.now() - tOn) / 1000)}s after switching on. Note: "${st.autoNote}"`);
check('2.2 remote jobs with a fitting title are saved; the hybrid job, the backend job and the middling match in another country are not', jobs.length === 9 && !byCo('Hybrid Co') && !byCo('Role Co') && !byCo('London Co'), `${jobs.length} saved: ${jobs.map((j) => j.company).join(', ')}`);
check('2.3 saved jobs carry the description, apply link, score, company facts and posting time', jobs.every((j) => j.description && j.applyUrl && j.score && j.companyInfo?.size && j.postedAt), JSON.stringify(jobs.filter((j) => !(j.description && j.applyUrl && j.score && j.companyInfo?.size && j.postedAt)).map((j) => j.company)));
const queuedBy = jobs.filter((j) => (j.history ?? []).some((h) => h.note === 'Queued by autopilot')).map((j) => `${j.company}/${j.title}`);
check('2.4 only startups with a supported form and a good score are queued', queuedBy.length === 6 && !queuedBy.some((x) => /Low Co|Workday Co|Big Co|London Co/.test(x)), queuedBy.join(' | '));
check('2.5 the note says how many were left out, and why', /left out: 1 not remote, 1 only for another country, 1 another kind of role/.test(st.autoNote ?? ''), st.autoNote);
await goTab('jobs');
await shot('2-jobs-after-import');
say(`  views: ${(await dash.innerText('.views')).replace(/\s+/g, ' ')}`);

// ================================================= 3-4. Applying ================================================
say('STEP 3-4: the queue analyses each job, writes its resume, fills the form and submits');
const settled = (j) => ['applied', 'needs_review', 'failed'].includes(j.status);
const mine = () => jobs.filter((j) => queuedBy.includes(`${j.company}/${j.title}`) && j.company !== 'Notice Co');
let qs;
for (let i = 0; i < 480; i++) {
  await dash.waitForTimeout(1000);
  jobs = await rows('jobs');
  if (i % 20 === 0) await arm();
  if (i === 25) await shot('3-top-bar-while-applying');
  qs = (await call({ type: 'queue.status' })).data;
  if (mine().every(settled) && !qs.running) break;
}
for (const l of timeline) console.log(`  ${l}`);
const flow = await F();
const callsFor = (c) => flow.calls.filter((x) => x.company === c).map((x) => x.name);
const y1 = byCo('Young Co', 'Senior Full Stack Engineer');
const y2 = byCo('Young Co', 'AI Engineer');
const ag = byCo('Agent Co');
check('3.1 the three ordinary forms were submitted and confirmed', [y1, y2, ag].every((j) => j?.status === 'applied' && j.appliedVia === 'sobot'), [y1, y2, ag].map((j) => `${j?.company}:${j?.status}${j?.error ? ` (${j.error})` : ''}`).join(' | '));
check('3.2 one form post per job, never two', posts.length === 3 && new Set(posts.map((p) => p.id)).size === 3, `${posts.length} posts`);
await shot('3-jobs-after-applying');
check('3.3 a required question the profile cannot answer stops the bot and is left for the person', byCo('Clear Co')?.status === 'needs_review' && /clearance/i.test(byCo('Clear Co').error ?? ''), byCo('Clear Co')?.error);
check('3.4 a captcha stops the bot: nothing is submitted', byCo('Captcha Co')?.status === 'needs_review' && /captcha/i.test(byCo('Captcha Co').error ?? '') && !posts.some((p) => p.slug === 'captchaco'), byCo('Captcha Co')?.error);
check('3.5 the person is told about both', flow.notes.filter((n) => /needs you/.test(n)).length === 2, JSON.stringify(flow.notes));
check('3.6 a question only the profile may answer pauses applying; that job is not used up', byCo('Notice Co')?.status === 'queued' && !qs.running && /paused: forms ask about notice period/.test(qs.note ?? '') && flow.notes.some((n) => /waiting for you/.test(n)), `${byCo('Notice Co')?.status}: ${qs.note}`);
say(`  AI requests for the first application: ${callsFor('Young Co').join(', ')}`);
say(`  AI requests in total: ${flow.calls.filter((c) => !c.name.startsWith('hunter')).length}; biggest prompt ${Math.max(...flow.calls.map((c) => c.chars ?? 0))} characters`);
const p1 = posts.find((p) => p.id === hex(1))?.data ?? {};
console.log('  what the first form received:');
for (const [k, v] of Object.entries(p1)) console.log(`    ${k.padEnd(16)} ${typeof v === 'string' ? JSON.stringify(v.slice(0, 110)) : `${v.file} (${v.type}, ${Math.round(v.b64.length * 0.75 / 1024)} KB)`}`);
check('4.1 contact details and links are right', p1.name === 'Ada Lovelace' && p1.email === 'ada@example.com' && /555-0100/.test(p1.phone ?? '') && /Austin/.test(p1.location ?? '') && /linkedin\.com\/in\/ada-example/.test(p1['urls[LinkedIn]'] ?? '') && /github\.com\/ada-example/.test(p1['urls[GitHub]'] ?? ''), JSON.stringify({ loc: p1.location, li: p1['urls[LinkedIn]'], org: p1.org }));
check('4.2 knockout questions are answered from the profile', p1.auth === 'Yes' && p1.sponsor === 'No');
check('4.3 the salary is this job\'s figure, inside the posted range and not under the floor', /\d/.test(p1.salary ?? '') && Number((p1.salary ?? '').replace(/[^\d]/g, '')) >= 150000 && Number((p1.salary ?? '').replace(/[^\d]/g, '')) <= 190000, p1.salary);
check('4.4 open questions are answered by the AI, the cover letter is written', /Acme Payments/.test(p1.why ?? '') && p1.react === '8' && p1.source === 'Company website' && /Ada Lovelace/.test(p1.cover ?? ''));
check('4.5 nothing was said about gender, race or veteran status: "decline" was chosen', [p1['eeo[gender]'], p1['eeo[race]'], p1['eeo[veteran]']].every((v) => v === 'Decline to self-identify'), JSON.stringify([p1['eeo[gender]'], p1['eeo[race]'], p1['eeo[veteran]']]));
check('4.6 the consent box is ticked and the optional box left empty', p1.consent === 'on' && !p1.comments);
// The resume that was attached.
let pdfText = '';
if (p1.resume?.b64) {
  const bytes = Buffer.from(p1.resume.b64, 'base64');
  if (out) writeFileSync(path.join(out, p1.resume.file), bytes);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  for (let n = 1; n <= doc.numPages; n++) pdfText += (await (await doc.getPage(n)).getTextContent()).items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join('') + '\n';
  say(`  attached resume: ${p1.resume.file}, ${doc.numPages} page(s)`);
  console.log(pdfText.split('\n').filter((l) => l.trim()).map((l) => `    | ${l}`).join('\n'));
}
check('4.7 the attached file is a PDF written for this job, named after the person and the company', /^Ada_Lovelace.*Young.*\.pdf$/.test(p1.resume?.file ?? '') && p1.resume?.type === 'application/pdf', p1.resume?.file);
check('4.8 its headline is the job\'s title, its text is selectable and in reading order', /Senior Full Stack Engineer/.test(pdfText) && pdfText.indexOf('Ada Lovelace') < pdfText.indexOf('Acme Payments') && pdfText.indexOf('Acme Payments') < pdfText.indexOf('Brightside Labs') && pdfText.indexOf('Brightside Labs') < pdfText.indexOf('University of Texas'));
check('4.9 the invented bullet (a number and a tool the person never used) is not in it, nor the invented skill', !/73%/.test(pdfText) && !/Kubernetes/.test(pdfText));
check('4.10 the job keeps what was answered, for the record', (y1?.answers ?? []).length > 10 && y1.answers.some((a) => /salary/i.test(a.label) && a.value), `${(y1?.answers ?? []).length} answers kept`);
const memory = await rows('answers');
check('4.11 short answers are remembered for the next form; knockout answers, "why here" and tick boxes are not', memory.some((a) => /years of experience/i.test(a.question)) && !memory.some((a) => /authorized|sponsorship|why do you want|privacy policy/i.test(a.question)), memory.map((a) => `${a.question} = ${String(a.answer).slice(0, 20)} (${a.source})`).join(' | ') || 'nothing remembered');
const agentAsked = flow.calls.filter((c) => c.company === 'Agent Co' && c.name === 'answers').flatMap((c) => c.asked ?? []);
const pAgent = posts.find((p) => p.slug === 'agentco')?.data ?? {};
check('4.12 the next company gets its own "why here" answer, and remembered facts are not asked again', /Agent Co/.test(pAgent.why ?? '') && !/Young Co/.test(pAgent.why ?? '') && pAgent.react === '8' && agentAsked.some((q) => /why do you want/i.test(q)) && !agentAsked.some((q) => /years of experience|how did you hear/i.test(q)), `asked the AI: ${agentAsked.join(' | ')}; why: ${(pAgent.why ?? '').slice(0, 120)}`);
const openTabs = ctx.pages().filter((p) => p.url().startsWith('https://jobs.lever.co'));
check('4.13 tabs of submitted forms are closed, and the one that waits for the profile; only the two that need the person stay open', openTabs.length === 2, openTabs.map((p) => p.url().split('/')[3]).join(', '));

// ================================================= 5-6. Contacts and emails =====================================
say('STEP 5-6: contacts are looked up and emails go out, one at a time');
let outreach = [];
for (let i = 0; i < 330; i++) {
  await dash.waitForTimeout(1000);
  if (i % 20 === 0) await arm();
  outreach = await rows('outreach');
  if (outreach.length >= 6 && !outreach.some((o) => o.status === 'approved' || o.status === 'sending')) break;
}
const contacts = await rows('contacts');
const f2 = await F();
console.log(`  contacts: ${contacts.map((c) => `${c.name} (${c.title}, ${c.email}, ${c.emailStatus}, jobs ${c.jobIds.length})`).join(' | ')}`);
console.log(`  emails:   ${outreach.map((o) => `${o.to} ${o.status}${o.error ? ` [${o.error.slice(0, 60)}]` : ''}`).join(' | ')}`);
check('5.1 three people per company, the salesperson is not one of them', contacts.length === 6 && !contacts.some((c) => /Pat/.test(c.name)), `${contacts.length} contacts`);
check('5.2 the second job at the same company reuses its people: one lookup per company', f2.calls.filter((c) => c.name === 'hunter/domain-search').length === 2, `${f2.calls.filter((c) => c.name.startsWith('hunter')).map((c) => `${c.name} ${c.company}`).join(', ')}`);
check('5.3 one email thread per person, even with two jobs at the company', new Set(outreach.map((o) => o.contactId)).size === outreach.length && outreach.length === 6, `${outreach.length} emails for ${new Set(outreach.map((o) => o.contactId)).size} people`);
check('6.1 emails to verified addresses were sent, one at a time with a gap', f2.mails.length === 4 && f2.mails.every((m, i) => i === 0 || m.at - f2.mails[i - 1].at > 50_000), `${f2.mails.length} sent, gaps ${f2.mails.slice(1).map((m, i) => Math.round((m.at - f2.mails[i].at) / 1000) + 's').join(', ')}`);
const dns = f2.dns ?? [];
check('6.1a before an email is written, the mail servers of its domain are looked up: once per company, and only the domain is sent', dns.length === 2 && new Set(dns.map((c) => c.company)).size === 2 && dns.every((c) => c.name === 'dns MX' && !c.company.includes('@')), dns.map((c) => `${c.name} ${c.company}`).join(', '));
check('6.2 the unverified address was held back for the person to decide', outreach.filter((o) => o.status === 'draft' && /could not be verified/.test(o.error ?? '')).length === 2);
const mime = f2.mails[0]?.mime ?? '';
console.log(mime.split('\r\n').slice(0, 6).map((l) => `    | ${l}`).join('\n'));
console.log(`    | ${Buffer.from(mime.split('\r\n\r\n')[1] ?? '', 'base64').toString().replace(/\n/g, '\n    | ')}`);
check('6.3 the email has the recipient, a subject, the text and a signature', /^To: (grace|sam)@/.test(mime) && /Subject: full stack role at/.test(mime) && /Ada Lovelace/.test(Buffer.from(mime.split('\r\n\r\n')[1] ?? '', 'base64').toString()));
check('6.4 Google sign-in was not shown as a surprise window', f2.auth.every((a) => a === 'silent'), f2.auth.join(', '));
await goTab('outreach');
await shot('6-emails', true);
// The person decides to send one of the held emails anyway.
{
  await dash.locator('article.mail:has-text("could not be verified") button:text-is("Approve anyway")').first().click();
  await dash.waitForSelector('button:has-text("Send 1 approved")');
  await dash.click('button:has-text("Send 1 approved")');
  let n = 0;
  for (let i = 0; i < 20 && n < 5; i++) {
    await dash.waitForTimeout(1000);
    n = (await F()).mails.length;
  }
  const left = (await rows('outreach')).filter((o) => o.status === 'draft');
  check('6.5 a held email goes out once the person approves it anyway; the other one stays a draft', n === 5 && left.length === 1, `${n} sent, ${left.length} draft(s) left`);
}

// ================================================= 7. Next round ================================================
say('STEP 7: the next check finds the same list: nothing is applied to twice');
await arm();
await call({ type: 'autopilot.set', on: false });
const before = posts.length;
await call({ type: 'autopilot.set', on: true });
for (let i = 0; i < 60; i++) {
  await dash.waitForTimeout(1000);
  if (/Last check|paused/.test((await call({ type: 'queue.status' })).data.autoNote ?? '')) break;
}
const st2 = (await call({ type: 'queue.status' })).data;
await dash.waitForTimeout(8000);
check('7.1 a second check saves nothing twice and applies to nothing', (await rows('jobs')).length === 9 && posts.length === before && !st2.running, st2.autoNote);
check('7.2 the day\'s count is right, and the top bar says why applying waits', st2.appliedToday === 3 && /paused: forms ask about notice period/.test(st2.autoNote ?? ''), `applied today ${st2.appliedToday} of ${st2.cap}: ${st2.autoNote}`);
// Opening an applied job's form again by hand.
{
  const again = await ctx.newPage();
  await again.goto(`https://jobs.lever.co/youngco/${hex(1)}/apply`);
  await again.waitForTimeout(4000);
  const c = await again.evaluate(() => chrome?.runtime ? 'has chrome' : 'page world').catch(() => 'page world');
  const got = await call({ type: 'page.context', url: again.url() });
  check('7.3 the form of a job already applied to is not filled again', got.ok && got.data.alreadyApplied === true && (await again.inputValue('input[name="name"]')) === '', c);
  await again.close();
}
// Follow-ups: the inbox decides. Each case below is one person Sobot wrote to.
{
  const sw = (fn, arg) => worker().evaluate(fn, arg);
  const mailIn = (m) => sw((x) => globalThis.__flow.inbox.push({ id: `in${globalThis.__flow.inbox.length + 1}`, at: Date.now(), ...x }), m);
  const daily = async () => {
    await arm();
    await sw(() => chrome.alarms.create('daily', { when: Date.now() + 500 }));
  };
  const sent = (await rows('outreach')).filter((o) => o.status === 'sent');
  for (const o of sent) await put('outreach', { ...o, sentAt: Date.now() - 6 * 86_400_000 });
  const dom = (o) => o.to.split('@')[1];
  // An unverified address that was sent "anyway" (6.5; which of the two depends on the order of the list) comes first in its group, so it never plays
  // the quiet person: its follow-up would rightly be held back as unverified, and 7.9 would fail by chance.
  const checked = new Set((await rows('contacts')).filter((c) => c.emailStatus === 'verified').map((c) => c.id));
  const groups = [...new Set(sent.map(dom))].map((d) => sent.filter((o) => dom(o) === d).sort((x, y) => Number(checked.has(x.contactId)) - Number(checked.has(y.contactId)))).sort((x, y) => x.length - y.length);
  const [two, three] = groups;
  const [answers, colleague] = two;
  const [bounces, away, quiet] = three;
  const ups = async () => (await rows('outreach')).filter((o) => o.step === 1);
  const first = async (o) => (await rows('outreach')).find((x) => x.id === o.id);
  say(`  ${sent.length} first emails: ${two.length} at ${dom(two[0])}, ${three.length} at ${dom(three[0])}`);

  // 1. Reading the inbox is not allowed: nothing may be sent blind.
  await sw(() => { globalThis.__flow.read = false; return chrome.storage.session.remove('gmailToken:default'); });
  const mailsBefore = (await F()).mails.length;
  await daily();
  await dash.waitForTimeout(6000);
  const blind = await F();
  check('7.4 when the inbox cannot be read, no follow-up is written or sent, and the person is told', (await ups()).length === 0 && blind.mails.length === mailsBefore && blind.notes.some((n) => /Follow-ups are waiting/.test(n)), `${(await ups()).length} follow-ups; ${blind.notes.filter((n) => /Follow-ups/.test(n)).join(' | ')}`);

  // 2. The inbox is readable again and holds an answer, a bounce, an automatic reply.
  await sw(() => { globalThis.__flow.read = true; return chrome.storage.session.remove('gmailToken:default'); });
  await mailIn({ threadId: answers.gmailThreadId, from: `Answering Person <${answers.to}>`, subject: `Re: ${answers.subject}`, snippet: 'Thanks for reaching out. Happy to talk next week.' });
  await mailIn({ threadId: bounces.gmailThreadId, from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', subject: 'Delivery Status Notification (Failure)', snippet: `Address not found. Your message wasn't delivered to ${bounces.to}`, headers: { 'X-Failed-Recipients': bounces.to } });
  await mailIn({ threadId: away.gmailThreadId, from: `Away Person <${away.to}>`, subject: `Automatic reply: ${away.subject}`, snippet: 'I am out of the office until Monday.', headers: { 'Auto-Submitted': 'auto-replied' } });
  await daily();
  let list = [];
  for (let i = 0; i < 60; i++) {
    await dash.waitForTimeout(1000);
    list = await ups();
    if (list.length >= 2 && list.some((o) => o.status === 'sent')) break;
  }
  const by = (o) => list.filter((u) => u.contactId === o.contactId);
  const contacts = await rows('contacts');
  const f1 = await F();
  check('7.5 someone who answered gets no follow-up and is marked as answered, and the person is told', (await first(answers)).status === 'replied' && by(answers).length === 0 && f1.notes.some((n) => /answered/.test(n)), `${(await first(answers)).status}; ${f1.notes.filter((n) => /answered/.test(n)).join(' | ')}`);
  check('7.6 a bounced address gets no follow-up and is never used again', by(bounces).length === 0 && /bounced/.test((await first(bounces)).stop ?? '') && contacts.find((c) => c.id === bounces.contactId)?.emailStatus === 'invalid', (await first(bounces)).stop);
  check('7.7 an automatic "away" reply is not an answer: the follow-up waits and counts from it', by(away).length === 0 && (await first(away)).awayAt > 0 && (await first(away)).status === 'sent', `awayAt ${(await first(away)).awayAt}`);
  check('7.8 after a colleague at the same company answered, the follow-up is written but held for the person', by(colleague).length === 1 && by(colleague)[0].status === 'draft' && /^Held: .* at the same company wrote/.test(by(colleague)[0].error ?? ''), `${by(colleague)[0]?.status}: ${by(colleague)[0]?.error}`);
  const q = by(quiet)[0];
  const qMail = f1.mails.filter((m) => m.threadId === quiet.gmailThreadId);
  check('7.9 with no answer, one follow-up goes out in the same conversation', list.length === 2 && q?.status === 'sent' && /^Re: /.test(q.subject) && qMail.length === 2, `${list.length} follow-ups: ${list.map((o) => `${o.to} ${o.status}`).join(', ')}`);

  // 3. The held one is approved by the person, and then that person answers before it is sent.
  const held = by(colleague)[0];
  await put('outreach', { ...held, status: 'approved', error: undefined, anyway: true });
  await mailIn({ threadId: colleague.gmailThreadId, from: `Late Answer <${colleague.to}>`, subject: `Re: ${colleague.subject}`, snippet: 'Got it, thanks. Please stop emailing me.' });
  await arm();
  const sentBefore = (await F()).mails.length;
  await call({ type: 'outreach.sendApproved' });
  await dash.waitForTimeout(3000);
  const late = (await rows('outreach')).find((o) => o.id === held.id);
  check('7.10 an answer that arrives after approval still stops the follow-up, at the moment of sending', late.status === 'skipped' && (await F()).mails.length === sentBefore && (await first(colleague)).status === 'replied', `${late.status}: ${late.error}`);
  check('7.11 "please stop emailing me" marks the person do-not-contact', (await rows('contacts')).find((c) => c.id === colleague.contactId)?.doNotContact === true);
  // 4. Running the daily step again changes nothing: never a second follow-up.
  await daily();
  await dash.waitForTimeout(6000);
  check('7.12 the daily step run again writes no second follow-up for anyone', (await ups()).length === 2 && (await F()).mails.length === sentBefore, `${(await ups()).length} follow-ups, ${(await F()).mails.length} emails`);
  // 5. Mail about applications: an invitation and a rejection.
  const applied = (await rows('jobs')).filter((j) => j.status === 'applied');
  const [inv, rej] = [applied.find((j) => j.company === 'Agent Co'), applied.find((j) => j.company === 'Young Co' && /AI Engineer/.test(j.title))];
  await mailIn({ threadId: 'ats1', from: 'Agent Co Hiring <hiring@ats.invalid>', subject: 'Agent Co: next steps', snippet: 'We would love to chat. Could you share your availability this week?' });
  await mailIn({ threadId: 'ats2', from: 'Young Co <no-reply@ats.invalid>', subject: 'Your application for AI Engineer at Young Co', snippet: 'Thank you for your time. Unfortunately we have decided to move forward with other candidates.' });
  await arm();
  const said = await call({ type: 'inbox.check' });
  const after = await rows('jobs');
  const st = (j) => after.find((x) => x.id === j.id)?.status;
  const other = applied.find((j) => j.company === 'Young Co' && j.id !== rej.id);
  check('7.13 a clear invitation moves the job to interview, a clear "no" to rejected, and only the job the email names', st(inv) === 'interview' && st(rej) === 'rejected' && st(other) === 'applied' && (await F()).notes.some((n) => /wants to talk/.test(n)), `${st(inv)}, ${st(rej)}, ${st(other)}: ${said.data}`);
}
// The person adds the missing answer; applying carries on with the job that waited.
{
  const cur = await profile();
  await dash.evaluate((p) => chrome.storage.local.set({ 'profile:default': p }), { ...cur, noticePeriod: '2 weeks' });
  await arm();
  const go = await call({ type: 'queue.start' });
  for (let i = 0; i < 90; i++) {
    await dash.waitForTimeout(1000);
    jobs = await rows('jobs');
    if (settled(byCo('Notice Co'))) break;
  }
  const np = posts.find((p) => p.slug === 'noticeco')?.data ?? {};
  check('7.14 with the answer in the profile, applying starts again and the waiting job is applied to', go.ok && byCo('Notice Co')?.status === 'applied' && np.notice === '2 weeks', `${go.ok ? '' : go.error} ${byCo('Notice Co')?.status} notice="${np.notice}"`);
}
// ================================================= 9. The applied ledger =========================================
say('STEP 9: every press of Submit is on record, and no second application follows from a deleted or re-queued job');
{
  const del = (store, id) => dash.evaluate(([st, k]) => new Promise((res) => { const o = indexedDB.open('sobot'); o.onsuccess = () => { const tx = o.result.transaction(st, 'readwrite'); tx.objectStore(st).delete(k); tx.oncomplete = () => { new BroadcastChannel('sobot-db').postMessage([st]); res(); }; }; }), [store, id]);
  const check2 = async () => {
    await arm();
    await call({ type: 'autopilot.set', on: false });
    await call({ type: 'autopilot.set', on: true });
  };
  const ledger = await rows('applied');
  const st9 = (await call({ type: 'queue.status' })).data;
  check('9.1 each submitted form has one row in the ledger, and the count for the day comes from it', ledger.length === 4 && ledger.every((r) => r.by === 'bot' && r.via === 'sobot' && r.confirmedAt && r.profileId === 'default') && st9.appliedToday === 4, `${ledger.length} rows, applied today ${st9.appliedToday}`);

  // The person deletes an applied job; the next check finds the posting again on the job list.
  const before9 = posts.length;
  const y1id = byCo('Young Co', 'Senior Full Stack Engineer').id;
  await del('jobs', y1id);
  await check2();
  let back;
  for (let i = 0; i < 90 && !back; i++) {
    await dash.waitForTimeout(1000);
    back = (await rows('jobs')).find((j) => j.company === 'Young Co' && j.title === 'Senior Full Stack Engineer');
  }
  await dash.waitForTimeout(12000);
  jobs = await rows('jobs');
  back = byCo('Young Co', 'Senior Full Stack Engineer');
  check('9.2 an applied job that was deleted and found again is not queued and gets no second form', back?.status === 'new' && !back.appliedAt && posts.length === before9, `${back?.status} posts ${posts.length - before9}`);

  // The person sets an applied job back to queued and starts applying.
  const y2 = byCo('Young Co', 'AI Engineer');
  await put('jobs', { ...y2, status: 'queued' });
  await arm();
  await call({ type: 'queue.start' });
  for (let i = 0; i < 60; i++) {
    await dash.waitForTimeout(1000);
    jobs = await rows('jobs');
    if (byCo('Young Co', 'AI Engineer').status !== 'queued') break;
  }
  await dash.waitForTimeout(3000);
  const requeued = byCo('Young Co', 'AI Engineer');
  check('9.3 a job put back in the queue after Submit was pressed is left for the person, and no form is opened', requeued.status === 'needs_review' && /Submit was already pressed.*does not apply twice/.test(requeued.error ?? '') && posts.length === before9, `${requeued.status}: ${requeued.error}`);
  await call({ type: 'queue.stop' });

  // A press is written down before it happens: it counts at once, with no confirmation, and Sobot gets no second one.
  const clear = byCo('Clear Co');
  const first = await call({ type: 'page.submitting', url: clear.applyUrl, by: 'bot' });
  const today = (await call({ type: 'queue.status' })).data.appliedToday;
  const second = await call({ type: 'page.submitting', url: clear.applyUrl, by: 'bot' });
  const person = await call({ type: 'page.submitting', url: clear.applyUrl, by: 'person' });
  check('9.4 a press counts toward the day before any confirmation; Sobot is refused a second press, the person never is', first.ok && first.data === null && today === 5 && /already pressed/.test(second.data ?? '') && person.ok && person.data === null && (await rows('applied')).length === 5, `first ${JSON.stringify(first.data)}, today ${today}, second ${JSON.stringify(second.data)}, person ${JSON.stringify(person.data)}`);

  // Another job at a company that just got an application, with the rule switched on.
  const s9 = (await dash.evaluate(async () => (await chrome.storage.local.get('settings')).settings));
  await dash.evaluate((v) => chrome.storage.local.set({ settings: v }), { ...s9, applyPerCompanyDays: 30 });
  const ag9 = byCo('Agent Co');
  const { appliedAt: _a, appliedVia: _v, answers: _an, jobrightId: _j, dupKey: _d, error: _e, ...rest } = ag9;
  await put('jobs', { ...rest, id: 'manual:agentco-second', keys: [], title: 'Staff Full Stack Engineer', status: 'new', statusAt: Date.now(), history: [], score: 95, source: 'manual' });
  await check2();
  await dash.waitForTimeout(25000);
  jobs = await rows('jobs');
  const twin = jobs.find((j) => j.id === 'manual:agentco-second');
  await goTab('jobs');
  await dash.click('.views [data-view="new"]');
  await dash.waitForTimeout(3500);
  const newList = (await dash.innerText('tbody')).replace(/\s+/g, ' ');
  check('9.5 autopilot leaves a second job at a company that got an application lately, and the Jobs page says why', twin?.status === 'new' && posts.length === before9 && /Not auto-applied: Agent Co got an application on .* one job per company in 30 days/.test(newList), `${twin?.status}; ${newList.match(/Not auto-applied: Agent Co[^.]*/)?.[0] ?? 'no reason shown'}`);
}
clearInterval(watch);
for (const l of timeline.filter((x) => /Notice Co/.test(x))) console.log(`  ${l}`);
await call({ type: 'autopilot.set', on: false });
await call({ type: 'queue.stop' });

// ================================================= What the person sees =========================================
say('The dashboard after the run');
for (const tab of ['overview', 'jobs', 'history', 'contacts', 'log']) {
  await goTab(tab);
  await shot(`8-${tab}`, tab !== 'jobs');
}
await goTab('jobs');
for (const v of ['review', 'applied', 'other', 'new']) {
  await dash.click(`.views [data-view="${v}"]`);
  await dash.waitForTimeout(400);
  console.log(`  ${v.padEnd(8)} ${(await dash.innerText('tbody')).replace(/\s+/g, ' ').slice(0, 330)}`);
  await shot(`8-jobs-${v}`);
}
await dash.click('.views [data-view="applied"]');
await dash.click('tbody tr[data-job]');
await dash.waitForSelector('.jobpanel');
for (const t of ['Resume', 'Contacts', 'Activity']) {
  await dash.click(`.jp-tabs button:text("${t}")`);
  await dash.waitForTimeout(500);
  await shot(`8-panel-${t.toLowerCase()}`);
}
const log = await rows('log');
console.log('  log:');
for (const l of log.slice(-40)) console.log(`    ${l.level.padEnd(5)} ${l.message.slice(0, 170)}`);
const f3 = await F();
check('8.1 no page errors in the dashboard', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
check('8.2 the extension called no outside address it was not expected to', f3.outside.filter((u) => !/^chrome-extension:/.test(u)).length === 0, [...new Set(f3.outside.map((u) => new URL(u).host))].join(', '));
say(`background worker restarts during the run: ${restarts - 1}`);
say(`done, ${fail} failed`);
await ctx.close();
process.exit(fail ? 1 : 0);
