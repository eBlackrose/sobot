// The database upgrade on data from older versions of Sobot. People have real history in this database and there is no server copy,
// so this builds a database the way versions 1, 2 and 5 left it, lets the extension open it, and looks at what came out.
import { chromium } from 'playwright';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NO_BOARD_HOSTS, standInBoards } from './standins.mjs';

const ext = path.resolve(process.env.SOBOT_OUT || 'dist');
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${ok ? '' : JSON.stringify(extra)}`);
  if (!ok) fail++;
};

const ctx = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'sobot-upgrade-')), {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, NO_BOARD_HOSTS],
});
await standInBoards(ctx);
const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
const id = new URL(sw.url()).host;
// A page of the extension that runs none of its code: the dashboard would open the database itself every few seconds.
const page = await ctx.newPage();
await page.goto(`chrome-extension://${id}/app.css`);
// The dashboard that opens on first install, and anything else that polls.
for (const p of ctx.pages()) if (p !== page) await p.close();
// Nothing in the background may open the database while the old one is being built.
await page.evaluate(() => chrome.storage.local.set({ settings: { feedOn: false, autopilot: false } }));
await page.waitForTimeout(1500);

const HOUR = 3_600_000;
const MIN = 60_000;
const now = Date.now();
/** Jobs as older versions stored them: no opening key, no list of keys. */
const oldJobs = (withProfile) => {
  const base = (id, over) => ({ id, source: 'jobright', ats: 'greenhouse', title: 'Full Stack Engineer', company: `Co ${id}`, url: `https://job-boards.greenhouse.io/co/jobs/${id}`, applyUrl: `https://job-boards.greenhouse.io/co/jobs/${id}`, discoveredAt: now - 50 * HOUR, status: 'new', statusAt: now - 50 * HOUR, ...(withProfile ? { profileId: 'default' } : {}), ...over });
  return [
    base('greenhouse:co:1', { company: 'Applied Co', status: 'applied', appliedAt: now - MIN, appliedVia: 'sobot', statusAt: now - MIN, history: [{ at: now - MIN, status: 'applied' }], notes: 'my own note' }),
    base('greenhouse:co:2', { company: 'Pressed Co', status: 'needs_review', error: 'Submit was clicked but no confirmation appeared. Check manually; do not re-apply blindly.', statusAt: now - 2 * MIN }),
    base('greenhouse:co:3', { company: 'New Co' }),
    base('greenhouse:co:4', { company: 'Stopped Co', status: 'needs_review', error: 'A captcha needs you' }),
    base('greenhouse:co:5', { company: 'Earlier Co', status: 'applied', appliedAt: now - 300 * HOUR, appliedVia: 'jobright', appliedEarlier: true }),
  ];
};

/** Delete the database and build it again the way an old version did. `version` 1 or 2. */
const buildOld = (version) =>
  page.evaluate(
    async ([v, jobs]) => {
      const done = (req) => new Promise((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error)), (req.onblocked = () => rej(new Error('blocked')))));
      await done(indexedDB.deleteDatabase('sobot'));
      const open = indexedDB.open('sobot', v);
      open.onupgradeneeded = () => {
        const d = open.result;
        const j = d.createObjectStore('jobs', { keyPath: 'id' });
        j.createIndex('status', 'status');
        j.createIndex('company', 'company');
        d.createObjectStore('contacts', { keyPath: 'id' }).createIndex('domain', 'domain');
        const o = d.createObjectStore('outreach', { keyPath: 'id' });
        o.createIndex('status', 'status');
        o.createIndex('jobId', 'jobId');
        o.createIndex('contactId', 'contactId');
        d.createObjectStore('answers', { keyPath: 'key' });
        d.createObjectStore('watch', { keyPath: 'id' });
        d.createObjectStore('log', { keyPath: 'id', autoIncrement: true }).createIndex('at', 'at');
        if (v >= 2) d.createObjectStore('interviews', { keyPath: 'id' }).createIndex('jobId', 'jobId');
      };
      const d = await done(open);
      const tx = d.transaction(['jobs', 'contacts', 'answers', 'watch', 'log'], 'readwrite');
      for (const j of jobs) tx.objectStore('jobs').put(j);
      const mine = v >= 2 ? { profileId: 'default' } : {};
      tx.objectStore('contacts').put({ id: 'c1', name: 'Grace Hopper', email: 'grace@example.com', domain: 'example.com', ...mine });
      tx.objectStore('answers').put({ key: 'years of experience', question: 'Years of experience', answer: '8', ...mine });
      tx.objectStore('watch').put({ id: 'greenhouse:co', ats: 'greenhouse', token: 'co', name: 'Co', addedAt: 1, ...mine });
      tx.objectStore('log').put({ at: 1, level: 'info', message: 'an old line' });
      await new Promise((res, rej) => ((tx.oncomplete = res), (tx.onerror = () => rej(tx.error))));
      d.close();
    },
    [version, oldJobs(version >= 2)],
  );

/** Everything in the database as it is now, read without the extension's own code. */
const dump = () =>
  page.evaluate(async () => {
    const done = (req) => new Promise((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error))));
    const d = await done(indexedDB.open('sobot'));
    const out = { version: d.version, stores: [...d.objectStoreNames], indexes: {}, rows: {} };
    const tx = d.transaction(out.stores);
    for (const s of out.stores) {
      out.indexes[s] = [...tx.objectStore(s).indexNames];
      out.rows[s] = await done(tx.objectStore(s).getAll());
    }
    d.close();
    return out;
  });

for (const from of [2, 1]) {
  console.log(`--- a database left by version ${from}`);
  let built = true;
  await buildOld(from).catch((e) => {
    built = false;
    check(`${from}.0 the old database could be built for the test`, false, String(e));
  });
  if (!built) continue;
  // The first thing the background does with the database opens it, and that runs every upgrade step at once.
  const st = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'queue.status' }));
  const db = await dump();
  const job = (n) => db.rows.jobs.find((j) => j.id === `greenhouse:co:${n}`);
  check(`${from}.1 the database is at today's version with every store`, st?.ok && db.version === 6 && ['jobs', 'contacts', 'outreach', 'answers', 'watch', 'interviews', 'log', 'boards', 'applied', 'postings', 'sightings'].every((s) => db.stores.includes(s)), { ok: st?.ok, error: st?.error, version: db.version, stores: db.stores });
  check(`${from}.2 no job, contact, saved answer, followed company or log line was lost or changed in what it says`, db.rows.jobs.length === 5 && job(1)?.notes === 'my own note' && job(1).status === 'applied' && job(1).appliedVia === 'sobot' && job(1).history?.length === 1 && job(2)?.error?.startsWith('Submit was clicked') && db.rows.contacts[0]?.email === 'grace@example.com' && db.rows.answers[0]?.answer === '8' && db.rows.watch[0]?.token === 'co' && db.rows.log[0]?.message === 'an old line', { jobs: db.rows.jobs.length, job1: job(1) });
  check(`${from}.3 every row belongs to a profile`, ['jobs', 'contacts', 'answers', 'watch', 'applied'].every((s) => db.rows[s].every((r) => r.profileId === 'default')), Object.fromEntries(['jobs', 'contacts', 'answers', 'watch', 'applied'].map((s) => [s, db.rows[s].map((r) => r.profileId)])));
  check(`${from}.4 every job has its opening key and can be found through the new indexes`, db.rows.jobs.every((j) => typeof j.dupKey === 'string' && j.dupKey.startsWith('default|') && Array.isArray(j.keys)) && ['status', 'company', 'dup', 'keys', 'profile'].every((i) => db.indexes.jobs.includes(i)), { indexes: db.indexes.jobs, dup: db.rows.jobs.map((j) => j.dupKey) });
  const led = Object.fromEntries(db.rows.applied.map((r) => [r.id, r]));
  check(`${from}.5 the ledger starts with the applications already made, and with the press that was never confirmed; nothing else`, db.rows.applied.length === 3 && led['greenhouse:co:1']?.confirmedAt > 0 && led['greenhouse:co:1'].by === 'bot' && led['greenhouse:co:2'] && !led['greenhouse:co:2'].confirmedAt && led['greenhouse:co:5']?.earlier === true && db.rows.applied.every((r) => r.firm.startsWith('default|') && r.dupKey.startsWith('default|') && r.keys.includes(r.id)), db.rows.applied);
  check(`${from}.6 today's count is the two presses made today, not the application read from an Applied list`, st?.data?.appliedToday === 2, st?.data?.appliedToday);
}

// Version 5 had company boards, without the names a job site's card is matched by.
console.log('--- a database left by version 5');
{
  const boards = [
    { id: 'greenhouse:acme', ats: 'greenhouse', token: 'acme', name: 'Acme Robotics, Inc.', origin: 'directory', tier: 'cold', dueAt: now + HOUR, okAt: now - HOUR, readAt: now - 50 * HOUR, ids: ['1', '2'], gone1: [], todo: [], fails: 0, open: 2 },
    { id: 'lever:bright-labs', ats: 'lever', token: 'bright-labs', name: 'bright-labs', origin: 'learned', tier: 'new', dueAt: now, ids: [], gone1: [], todo: [], fails: 0 },
    { id: 'ashby:stopped', ats: 'ashby', token: 'stopped', name: 'Stopped Co', origin: 'pin', tier: 'off', why: 'stopped', ids: [], gone1: [], todo: [], fails: 0 },
  ];
  let built = true;
  await page
    .evaluate(async (rows) => {
      const done = (req) => new Promise((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error)), (req.onblocked = () => rej(new Error('blocked')))));
      await done(indexedDB.deleteDatabase('sobot'));
      const open = indexedDB.open('sobot', 5);
      open.onupgradeneeded = () => {
        const d = open.result;
        const j = d.createObjectStore('jobs', { keyPath: 'id' });
        for (const [name, key, opt] of [['status', 'status'], ['company', 'company'], ['dup', 'dupKey'], ['keys', 'keys', { multiEntry: true }], ['profile', 'profileId']]) j.createIndex(name, key, opt);
        d.createObjectStore('contacts', { keyPath: 'id' }).createIndex('domain', 'domain');
        const o = d.createObjectStore('outreach', { keyPath: 'id' });
        for (const k of ['status', 'jobId', 'contactId']) o.createIndex(k, k);
        d.createObjectStore('answers', { keyPath: 'key' });
        d.createObjectStore('watch', { keyPath: 'id' });
        d.createObjectStore('log', { keyPath: 'id', autoIncrement: true }).createIndex('at', 'at');
        d.createObjectStore('interviews', { keyPath: 'id' }).createIndex('jobId', 'jobId');
        const b = d.createObjectStore('boards', { keyPath: 'id' });
        b.createIndex('due', ['ats', 'tier', 'dueAt']);
        b.createIndex('tier', 'tier');
        const a = d.createObjectStore('applied', { keyPath: 'id' });
        for (const [name, key, opt] of [['keys', 'keys', { multiEntry: true }], ['dup', 'dupKey'], ['firm', 'firm'], ['at', 'at']]) a.createIndex(name, key, opt);
        const p = d.createObjectStore('postings', { keyPath: 'id' });
        p.createIndex('at', ['at', 'id']);
        p.createIndex('closed', 'closedAt');
      };
      const d = await done(open);
      const tx = d.transaction(['boards', 'postings'], 'readwrite');
      for (const b of rows) tx.objectStore('boards').put(b);
      tx.objectStore('postings').put({ id: 'greenhouse:acme:1', board: 'greenhouse:acme', company: 'Acme Robotics, Inc.', title: 'Engineer', url: 'https://job-boards.greenhouse.io/acme/jobs/1', seenAt: 1, at: 1 });
      await new Promise((res, rej) => ((tx.oncomplete = res), (tx.onerror = () => rej(tx.error))));
      d.close();
    }, boards)
    .catch((e) => {
      built = false;
      check('5.0 the old database could be built for the test', false, String(e));
    });
  if (built) {
    const st = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'queue.status' }));
    const db = await dump();
    const b = (id) => db.rows.boards.find((x) => x.id === id);
    check('5.1 the database is at today\'s version, with the store for job cards and the two new ways to find a board', st?.ok && db.version === 6 && db.stores.includes('sightings') && ['due', 'tier', 'names', 'nudge'].every((i) => db.indexes.boards.includes(i)), { ok: st?.ok, error: st?.error, version: db.version, indexes: db.indexes.boards });
    check('5.2 every board can be found by its company name and its board name', JSON.stringify(b('greenhouse:acme')?.names) === '["acmerobotics","acme"]' && JSON.stringify(b('lever:bright-labs')?.names) === '["brightlabs"]' && JSON.stringify(b('ashby:stopped')?.names) === '["stopped"]', db.rows.boards.map((x) => x.names));
    const same = boards.every((old) => Object.entries(old).every(([k, v]) => JSON.stringify(b(old.id)?.[k]) === JSON.stringify(v)));
    check('5.3 nothing else about a board changed, no board waits to be read early, and the stored postings are still there', same && db.rows.boards.length === 3 && db.rows.boards.every((x) => x.nudge === undefined) && db.rows.postings.length === 1, db.rows.boards);
  }
}

console.log(fail ? `${fail} failed` : 'done, 0 failed');
await ctx.close();
process.exit(fail ? 1 : 0);
