// One request to each kind of company job board, on a real board, read with the same code the feed uses. It tells whether the real answers
// still have the shape Sobot expects. Run it by hand before the feed is switched on and whenever a site seems to have changed:
//
//   npm run probe                              the boards named below
//   npm run probe -- ashby:linear lever:plaid  boards you name, as <site>:<board name>
//   npm run probe -- sites                     the public feeds of job sites, one request each (two for Hacker News)
//   npm run probe -- site:remoteok             one of them
//
// Remotive asks for at most four reads a day: run the job sites by hand and not in a loop.
// It sends no cookies, asks each site once (twice where the list has no text: the list, then one posting) and is not part of `npm run check`.
import { build } from 'esbuild';

// Public job boards of well-known companies. A company that moves to another system gives "not found" here: name another board then.
const DEFAULT = ['greenhouse:vercel', 'lever:360learning', 'ashby:linear', 'smartrecruiters:Ubisoft2', 'recruitee:11bitstudios', 'gem:11x-ai', 'rippling:rippling', 'teamtailor:career', 'personio:personio', 'workday:3m.wd1/search'];

const bundle = await build({
  stdin: { contents: "export * from './src/shared/boards'; export { readAnswer } from './src/shared/feed'; export { DIRECTORY, boardsFromCsv } from './src/shared/directory'; export { SITES, SITE_IDS, siteOutcome } from './src/shared/sites'; export { sightAsk } from './src/shared/sightings';", resolveDir: '.', loader: 'ts' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  logLevel: 'silent',
});
const lib = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const { BOARD_SITES, tokenOk, answersXml, listUrl, listBody, detailUrl, parseList, parseDetail, withRemote, readAnswer, DIRECTORY, boardsFromCsv, SITES, SITE_IDS, siteOutcome, sightAsk } = lib;

let bad = 0;
const line = (ok, what, note = '') => {
  console.log(`${ok ? 'fine   ' : 'CHANGED'}  ${what}${note ? `  (${note})` : ''}`);
  if (!ok) bad++;
};

/** One request the way the feed sends it: no cookies, no cache. */
async function ask(url, post, xml = false) {
  const begun = Date.now();
  try {
    const how = post === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(post) };
    const res = await fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'follow', ...how, signal: AbortSignal.timeout(30_000) });
    const text = res.status === 200 ? await res.text() : undefined;
    if (text === undefined) void res.body?.cancel().catch(() => {});
    const got = { status: res.status, type: res.headers.get('content-type'), challenge: res.headers.get('cf-mitigated')?.toLowerCase() === 'challenge', text, moved: !!res.url && new URL(res.url).host !== new URL(url).host };
    return { ...readAnswer(got, false, xml), status: res.status, ms: Date.now() - begun, kb: text ? Math.round(text.length / 1024) : 0, etag: !!res.headers.get('etag'), text };
  } catch (e) {
    return { outcome: 'failed', status: 0, ms: Date.now() - begun, kb: 0, etag: false, error: e?.name === 'TimeoutError' ? 'no answer in 30 seconds' : 'no connection' };
  }
}

const share = (list, has) => `${list.filter(has).length} of ${list.length}`;
const day = (t) => new Date(t).toISOString().slice(0, 10);

/** One job site's feed, read the way the extension reads it. */
async function probeSite(id) {
  const feed = SITES[id];
  console.log(`--- ${feed.name}`);
  let st = { ids: [] };
  let items = [];
  for (let step = 0; step < Math.min(feed.steps, 2); step++) {
    const url = feed.url(st, Date.now());
    console.log(url);
    const begun = Date.now();
    let got = { status: 0 };
    let tag = false;
    try {
      const res = await fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'follow', headers: { Accept: feed.kind === 'xml' ? 'application/rss+xml, application/xml, text/xml' : 'application/json' }, signal: AbortSignal.timeout(30_000) });
      const text = res.status === 200 ? await res.text() : undefined;
      if (text === undefined) void res.body?.cancel().catch(() => {});
      got = { status: res.status, type: res.headers.get('content-type'), challenge: res.headers.get('cf-mitigated')?.toLowerCase() === 'challenge', text, moved: !!res.url && new URL(res.url).host !== new URL(url).host };
      tag = !!res.headers.get('etag');
    } catch {
      /* no answer */
    }
    const { outcome, body } = siteOutcome(got, feed.kind);
    if (outcome !== 'ok') return line(false, `the feed did not come (${got.status || 'no answer'})`, { gone: 'not found: the site may have moved its feed', throttled: 'the site says too many requests', blocked: 'the site refused or showed a check for robots', failed: 'the answer is not the feed' }[outcome] ?? outcome);
    console.log(`answer: ${got.status} in ${Date.now() - begun} ms, ${Math.round((got.text?.length ?? 0) / 1024)} KB, ${tag ? 'with' : 'without'} a version tag`);
    let r;
    try {
      r = feed.take(body, st, Date.now(), () => false);
    } catch (e) {
      return line(false, 'the feed could not be read', String(e?.message ?? e));
    }
    st = { ...st, ...r.patch };
    items = r.items;
    // The next page of a feed in pages is not asked for: one page shows the shape.
    if (!r.more || items.length) break;
    if (st.thread) console.log(`         thread: ${st.thread.title}`);
  }
  line(items.length > 0, `${items.length} job cards read`);
  if (!items.length) return;
  const now = Date.now();
  line(new Set(items.map((i) => i.key)).size === items.length, 'no card comes twice');
  const dated = items.filter((i) => i.postedAt);
  line(dated.length >= items.length * 0.9 && dated.every((i) => i.postedAt > Date.UTC(2005, 0, 1) && i.postedAt < now + 86_400_000), `a date on ${share(items, (i) => i.postedAt)}`, dated.length ? `newest ${((now - Math.max(...dated.map((i) => i.postedAt))) / 3_600_000).toFixed(1)} hours old` : '');
  line(items.filter((i) => (i.description?.length ?? 0) > 100).length >= items.length * 0.8, `the text on ${share(items, (i) => (i.description?.length ?? 0) > 100)}`);
  console.log(`         a place on ${share(items, (i) => i.location)}; pay on ${share(items, (i) => i.salary)}; a link to the company's own board on ${share(items, (i) => sightAsk(i).board)}`);
  console.log(`         for example: "${items[0].title}" at ${items[0].company}, ${items[0].location ?? 'no place'}\n         ${items[0].url}`);
}

const all = process.argv.slice(2);
const wantSites = all.flatMap((a) => (a === 'sites' ? SITE_IDS : a.startsWith('site:') ? [a.slice(5)] : []));
const args = all.filter((a) => a !== 'sites' && !a.startsWith('site:'));
for (const id of wantSites) {
  if (!SITE_IDS.includes(id)) {
    console.log(`"${id}" is not a job site Sobot reads. Sites: ${SITE_IDS.join(', ')}.`);
    bad++;
    continue;
  }
  await probeSite(id);
}
const named = args.length ? args : wantSites.length ? [] : DEFAULT;
if (!all.length) console.log('Workable is left out: it blocks an address that asks for a board that does not exist.\nTo try it, name a board you know: npm run probe -- workable:<board name>\n');

for (const arg of named) {
  const [ats, ...rest] = arg.split(':');
  const token = rest.join(':');
  if (!BOARD_SITES.includes(ats) || !tokenOk(ats, token)) {
    console.log(`"${arg}" is not <site>:<board name>. Sites: ${BOARD_SITES.join(', ')}.`);
    bad++;
    continue;
  }
  const board = { ats, token };
  const url = listUrl(board);
  console.log(`--- ${ats}: ${token}\n${url}`);
  const a = await ask(url, listBody(board), answersXml(ats));
  if (a.outcome !== 'ok') {
    const why = a.error ?? { gone: 'not found: the company may have moved to another system, try another board', throttled: 'the site says too many requests', blocked: 'the site showed a check for robots or refused', failed: `unexpected answer ${a.status}` }[a.outcome] ?? a.outcome;
    line(false, `the list did not come (${a.status || 'no answer'})`, why);
    continue;
  }
  let parsed;
  try {
    parsed = parseList(ats, a.body, token);
  } catch (e) {
    line(false, 'the list could not be read', String(e?.message ?? e));
    continue;
  }
  const list = parsed.postings.map(withRemote);
  console.log(`answer: ${a.status} in ${a.ms} ms, ${a.kb} KB, ${a.etag ? 'with' : 'without'} a version tag (a tag lets an unchanged board answer with nothing)`);
  line(list.length > 0, `${list.length} postings read${parsed.total > list.length ? ` of ${parsed.total} (the list comes in pages; this is the first)` : ''}`, list.length ? `company name: ${parsed.name ?? 'not given'}` : 'a board with no open jobs, or the list has a new shape; try another board before trusting this');
  if (!list.length) continue;
  line(list.every((p) => p.id && p.title && /^https:\/\//.test(p.url)), 'every posting has an id, a title and a link');
  line(new Set(list.map((p) => p.id)).size === list.length, 'no id comes twice');
  const dated = list.filter((p) => p.postedAt);
  const now = Date.now();
  // Rippling's list has no dates at all: the single posting gives the date, and it is checked there.
  const datesLater = !dated.length && !!detailUrl(board, list[0].id);
  if (datesLater) console.log('         no posting date in the list on this system: the posting read by itself gives it');
  else line(dated.length === list.length && dated.every((p) => p.postedAt > Date.UTC(2005, 0, 1) && p.postedAt < now + 86_400_000), `a posting date on ${share(list, (p) => p.postedAt)}`, dated.length ? `newest ${day(Math.max(...dated.map((p) => p.postedAt)))}, kind: ${[...new Set(dated.map((p) => p.postedKind))].join(', ')}` : '');
  console.log(`         a place on ${share(list, (p) => p.location)}; remote said on ${share(list, (p) => p.remote !== undefined)}; pay on ${share(list, (p) => p.salary)}; an apply link on ${share(list, (p) => p.applyUrl)}`);
  let text = list;
  if (detailUrl(board, list[0].id)) {
    const newest = [...list].sort((x, y) => (y.postedAt ?? 0) - (x.postedAt ?? 0))[0];
    const d = await ask(detailUrl(board, newest.id));
    let one;
    try {
      one = d.outcome === 'ok' ? withRemote(parseDetail(ats, d.body, token)) : undefined;
    } catch {
      one = undefined;
    }
    line(!!one && one.id === newest.id && (one.description?.length ?? 0) > 200, 'one posting read by itself has its text', one ? `${one.description?.length ?? 0} characters in ${d.ms} ms` : `answer ${d.status || 'none'}`);
    text = one ? [one] : [];
    if (datesLater) line(!!one?.postedAt && one.postedAt > Date.UTC(2005, 0, 1) && one.postedAt < now + 86_400_000, 'the posting read by itself has its date', one?.postedAt ? day(one.postedAt) : 'no date');
  } else {
    line(list.filter((p) => (p.description?.length ?? 0) > 200).length >= list.length * 0.9, `the posting text on ${share(list, (p) => (p.description?.length ?? 0) > 200)}`);
  }
  const p = text[0] ?? list[0];
  console.log(`         for example: "${p.title}", ${p.location ?? 'no place'}${p.remote ? ', remote' : ''}\n         ${p.url}`);
}

if (!all.length) {
  // The public list is only asked whether it is there; the feed downloads it once a week when it is switched on.
  for (const ats of DIRECTORY.sites) {
    const url = DIRECTORY.csv(ats);
    try {
      const res = await fetch(url, { headers: { Range: 'bytes=0-4095' }, signal: AbortSignal.timeout(30_000) });
      const head = (await res.text()).split('\n').slice(0, -1).join('\n');
      const rows = res.status === 200 || res.status === 206 ? boardsFromCsv(ats, head) : [];
      line(rows.length > 0, `public list for ${ats}: ${rows.length} boards in the first lines`, rows.length ? `for example ${rows[0].name}` : `answer ${res.status}`);
    } catch {
      line(false, `public list for ${ats}`, 'no connection');
    }
  }
}

console.log(bad ? `\n${bad} thing${bad === 1 ? '' : 's'} changed or did not answer. Do not switch the feed on for that site until it is looked at.` : '\nEverything read as expected.');
process.exit(bad ? 1 : 0);
