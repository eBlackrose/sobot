import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { nudgeRow, sightAsk } from '../../src/shared/sightings';
import { SITES, SITE_FEED, SITE_IDS, hnCard, isNews, isSite, rssItems, siteAfter, siteDue, siteFeedName, siteOutcome, withSeen, type SiteState } from '../../src/shared/sites';
import { autoApply, whyNotAuto } from '../../src/shared/startup';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import type { Board, Job } from '../../src/shared/types';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NOW = new Date(2026, 11, 9, 14, 15).getTime();
const none = () => false;
const fresh: SiteState = { ids: [] };

describe('the table of job sites and what has to stay in step with it', () => {
  const manifest = JSON.parse(readFileSync('static/manifest.json', 'utf8')) as { host_permissions: string[] };
  const standins = readFileSync('test/browser/standins.mjs', 'utf8');

  it('Chrome lets Sobot ask every feed, and the test browsers keep every feed host from being reached', () => {
    for (const id of SITE_IDS) {
      expect(manifest.host_permissions, id).toContain(`https://${SITES[id].host}/*`);
      expect(standins, id).toContain(`'${SITES[id].host}'`);
      expect(new URL(SITES[id].url(fresh, NOW)).host, id).toBe(SITES[id].host);
    }
  });
  it('no feed is read more often than every ten minutes, and Remotive under four times a day', () => {
    for (const id of SITE_IDS) expect(SITES[id].everyMs, id).toBeGreaterThanOrEqual(10 * MIN);
    expect(DAY / SITES.remotive.everyMs).toBeLessThan(4);
  });
  it('every feed says how late it is and what the site asks, and none is switched on by itself', () => {
    for (const id of SITE_IDS) {
      expect(SITES[id].late.length, id).toBeGreaterThan(5);
      expect(SITES[id].asks.length, id).toBeGreaterThan(20);
    }
    expect(DEFAULT_SETTINGS.sites).toEqual([]);
    expect(isSite('remoteok')).toBe(true);
    expect(isSite('linkedin')).toBe(false);
    expect(siteFeedName('remoteok')).toBe('Remote OK');
    expect(siteFeedName('elsewhere')).toBe('elsewhere');
  });
});

describe('rssItems', () => {
  it('reads each item, undoing entities and CDATA once', () => {
    const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title>
      <item><title>Acme &amp; Sons: Senior Engineer</title><link>https://jobs.example.com/a?x=1&amp;y=2</link><description>&lt;p&gt;Fully remote.&lt;/p&gt;</description><pubDate>Wed, 09 Dec 2026 16:37:38 +0000</pubDate></item>
      <item><title><![CDATA[Bright <Labs>: Designer]]></title><guid isPermaLink="true">b-2</guid></item>
    </channel></rss>`;
    expect(rssItems(xml)).toEqual([
      { title: 'Acme & Sons: Senior Engineer', link: 'https://jobs.example.com/a?x=1&y=2', description: '<p>Fully remote.</p>', pubdate: 'Wed, 09 Dec 2026 16:37:38 +0000' },
      { title: 'Bright <Labs>: Designer', guid: 'b-2' },
    ]);
    expect(rssItems('<rss><channel></channel></rss>')).toEqual([]);
  });
});

describe('Hacker News: Who is hiring?', () => {
  const hit = (id: string, text: string, parent = '900') => ({ objectID: id, parent_id: Number(parent), story_id: 900, created_at_i: Math.floor((NOW - HOUR) / 1000), comment_text: text });
  const acme = 'Acme Robotics (YC W24) | Senior Full Stack Engineer | Austin, TX | REMOTE (US) | Full-time | <a href="https:&#x2F;&#x2F;jobs.ashbyhq.com&#x2F;acme-robotics&#x2F;1f0e" rel="nofollow">https:&#x2F;&#x2F;jobs.ashbyhq.com&#x2F;acme-robotics&#x2F;1f0e</a><p>We build robots. TypeScript and Go.';

  it('reads a posting written in the usual one-line form', () => {
    const c = hnCard(hit('101', acme))!;
    expect(c).toMatchObject({ key: '101', company: 'Acme Robotics', title: 'Senior Full Stack Engineer', url: 'https://news.ycombinator.com/item?id=101', location: 'Austin, TX, REMOTE (US)', remote: true, links: ['https://jobs.ashbyhq.com/acme-robotics/1f0e'], postedAt: Math.floor((NOW - HOUR) / 1000) * 1000 });
    expect(c.description).toContain('We build robots.');
    // The link in the comment names the company's own board.
    expect(sightAsk({ company: c.company, title: c.title, url: c.url, links: c.links }).board).toEqual({ id: 'ashby:acme-robotics', url: 'https://jobs.ashbyhq.com/acme-robotics/1f0e' });
  });
  it('knows an office job from a remote one', () => {
    const c = hnCard(hit('102', 'Machina | Software Engineer | San Francisco, CA | ONSITE | Full-time | https://machina.example/hiring<p>Hiring 5 engineers.'))!;
    expect(c).toMatchObject({ company: 'Machina', title: 'Software Engineer', location: 'San Francisco, CA, ONSITE', remote: false });
  });
  it('leaves out people looking for work and comments that are not postings', () => {
    expect(hnCard(hit('103', 'SEEKING WORK | Remote (CET) | Async-first<p>Python engineer.'))).toBeUndefined();
    expect(hnCard(hit('104', 'Is this still open?'))).toBeUndefined();
    expect(hnCard(hit('105', ''))).toBeUndefined();
  });
  it('looks the thread up first, then asks for its comments, and after that only for newer ones', () => {
    expect(SITES.hn.url(fresh, NOW)).toBe('https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=6');
    const threads = { hits: [{ objectID: '901', title: 'Ask HN: Who wants to be hired? (December 2026)' }, { objectID: '900', title: 'Ask HN: Who is hiring? (December 2026)' }] };
    const found = SITES.hn.take(threads, fresh, NOW, none);
    expect(found).toEqual({ items: [], patch: { thread: { id: '900', title: 'Ask HN: Who is hiring? (December 2026)', at: NOW } }, more: true });
    const st: SiteState = { ...fresh, ...found.patch };
    expect(SITES.hn.url(st, NOW + 1000)).toBe('https://hn.algolia.com/api/v1/search_by_date?tags=comment,story_900&hitsPerPage=1000');
    const got = SITES.hn.take({ hits: [hit('101', acme), hit('106', 'I applied, thanks!', '101')] }, st, NOW + 1000, none);
    // A reply to a posting is not a posting.
    expect(got.items.map((i) => i.key)).toEqual(['101']);
    expect(got.more).toBeUndefined();
    const later: SiteState = { ...st, ...got.patch };
    expect(SITES.hn.url(later, NOW + 10 * MIN)).toBe(`https://hn.algolia.com/api/v1/search_by_date?tags=comment,story_900&hitsPerPage=1000&numericFilters=created_at_i>${Math.floor((NOW - HOUR) / 1000)}`);
  });
  it('looks for a new thread after a few hours, and starts that one from its first comment', () => {
    const st: SiteState = { ids: [], thread: { id: '900', title: 'Ask HN: Who is hiring? (December 2026)', at: NOW - 7 * HOUR }, since: NOW - HOUR };
    expect(SITES.hn.url(st, NOW)).toContain('author_whoishiring');
    const same = SITES.hn.take({ hits: [{ objectID: '900', title: 'Ask HN: Who is hiring? (December 2026)' }] }, st, NOW, none);
    expect(same.patch).toEqual({ thread: { id: '900', title: 'Ask HN: Who is hiring? (December 2026)', at: NOW } });
    const next = SITES.hn.take({ hits: [{ objectID: '950', title: 'Ask HN: Who is hiring? (January 2027)' }] }, st, NOW, none);
    expect(next.patch).toEqual({ thread: { id: '950', title: 'Ask HN: Who is hiring? (January 2027)', at: NOW }, since: 0 });
  });
  it('refuses an answer that is not the list', () => {
    expect(() => SITES.hn.take({ message: 'nope' }, fresh, NOW, none)).toThrow(/no list of hits/);
    expect(() => SITES.hn.take({ hits: [{ objectID: '1', title: 'Ask HN: Freelancer? Seeking freelancer?' }] }, fresh, NOW, none)).toThrow(/thread/);
  });
});

describe('the other feeds', () => {
  it('Himalayas: a page of twenty, the next page only while everything is new', () => {
    const job = (n: number) => ({ title: 'Senior Full Stack Engineer', companyName: `Co ${n}`, locationRestrictions: ['United States', 'Canada'], minSalary: 120000, maxSalary: 150000, currency: 'USD', description: '<p>Fully remote.</p>', pubDate: Math.floor(NOW / 1000) - n, applicationLink: `https://himalayas.app/companies/co-${n}/jobs/senior-engineer-${n}?utm_source=api`, guid: `https://himalayas.app/companies/co-${n}/jobs/senior-engineer-${n}` });
    expect(SITES.himalayas.url(fresh, NOW)).toBe('https://himalayas.app/jobs/api?limit=20');
    const got = SITES.himalayas.take({ jobs: [job(1), job(2)], nextCursor: 'abc=' }, fresh, NOW, none);
    expect(got.items[0]).toEqual({ key: 'senior-engineer-1', company: 'Co 1', title: 'Senior Full Stack Engineer', url: 'https://himalayas.app/companies/co-1/jobs/senior-engineer-1', location: 'Remote, United States, Canada', remote: true, description: 'Fully remote.', salary: '120,000 to 150,000 USD', postedAt: (Math.floor(NOW / 1000) - 1) * 1000 });
    expect(got.more).toBe(true);
    expect(SITES.himalayas.url({ ...fresh, ...got.patch }, NOW)).toBe('https://himalayas.app/jobs/api?limit=20&cursor=abc%3D');
    // One of them is known: the read has reached what it saw before.
    const seen = SITES.himalayas.take({ jobs: [job(1), job(2)], nextCursor: 'abc=' }, fresh, NOW, (k) => k === 'senior-engineer-2');
    expect(seen.more).toBe(false);
    expect(seen.patch).toEqual({ cursor: undefined });
    expect(SITES.himalayas.take({ jobs: [{ ...job(3), locationRestrictions: [] }] }, fresh, NOW, none).items[0].location).toBe('Remote, worldwide');
  });
  it('Remote OK: the first row is the note about its terms', () => {
    const body = [{ last_updated: 1, legal: 'Please link back.' }, { id: '1138780', epoch: Math.floor(NOW / 1000), company: 'Acme', position: 'Staff Engineer', location: 'Worldwide', salary_min: 60000, salary_max: 90000, description: '<p>Remote.</p>', url: 'https://remoteOK.com/remote-jobs/remote-staff-engineer-acme-1138780' }];
    expect(SITES.remoteok.take(body, fresh, NOW, none).items).toEqual([{ key: '1138780', company: 'Acme', title: 'Staff Engineer', url: 'https://remoteok.com/remote-jobs/remote-staff-engineer-acme-1138780', location: 'Remote, Worldwide', remote: true, description: 'Remote.', salary: '60,000 to 90,000 USD', postedAt: Math.floor(NOW / 1000) * 1000 }]);
    expect(() => SITES.remoteok.take({ error: 'x' }, fresh, NOW, none)).toThrow();
  });
  it('We Work Remotely: "Company: Role", with the region as the place', () => {
    const xml = `<rss version="2.0"><channel><item><title>Acme: Senior Engineer: Platform</title><region>USA Only</region><description>&lt;p&gt;Hello&lt;/p&gt;</description><pubDate>Wed, 09 Dec 2026 12:00:00 +0000</pubDate><guid>https://weworkremotely.com/remote-jobs/acme-senior-engineer</guid><link>https://weworkremotely.com/remote-jobs/acme-senior-engineer?utm_source=rss&amp;utm_medium=feed</link></item><item><title>No colon here</title><guid>https://weworkremotely.com/remote-jobs/x</guid></item></channel></rss>`;
    expect(SITES.wwr.take(xml, fresh, NOW, none).items).toEqual([{ key: 'acme-senior-engineer', company: 'Acme', title: 'Senior Engineer: Platform', url: 'https://weworkremotely.com/remote-jobs/acme-senior-engineer', location: 'Remote, USA Only', remote: true, description: 'Hello', postedAt: Date.UTC(2026, 11, 9, 12) }]);
    expect(() => SITES.wwr.take('<html><body>Please sign in</body></html>', fresh, NOW, none)).toThrow(/RSS/);
  });
  it('Working Nomads: the id is in the link', () => {
    const body = [{ url: 'https://www.workingnomads.com/job/go/2084697/', title: 'Data Engineer', company_name: 'Acme', location: 'USA', pub_date: '2026-12-09T13:15:52-05:00', description: '<p>Hi</p>' }];
    expect(SITES.nomads.take(body, fresh, NOW, none).items).toEqual([{ key: '2084697', company: 'Acme', title: 'Data Engineer', url: 'https://www.workingnomads.com/job/go/2084697/', location: 'USA', remote: true, description: 'Hi', postedAt: Date.UTC(2026, 11, 9, 18, 15, 52) }]);
  });
  it('Remote First Jobs: "Role at Company"', () => {
    const xml = `<rss version="2.0"><channel><item><title>Engineer at Large at Acme Group</title><link>https://remotefirstjobs.com/companies/acme-group/jobs/engineer-896418</link><guid isPermaLink="true">engineer-896418</guid><pubDate>Wed, 09 Dec 2026 16:37:38 +0000</pubDate></item></channel></rss>`;
    expect(SITES.remotefirst.take(xml, fresh, NOW, none).items).toEqual([{ key: 'engineer-896418', company: 'Acme Group', title: 'Engineer at Large', url: 'https://remotefirstjobs.com/companies/acme-group/jobs/engineer-896418', remote: true, postedAt: Date.UTC(2026, 11, 9, 16, 37, 38) }]);
  });
  it('Remotive: a date without a time zone is read as UTC', () => {
    const body = { '0-legal-notice': 'Please link back.', jobs: [{ id: 2091045, url: 'https://remotive.com/remote-jobs/software-dev/engineer-2091045', title: 'Engineer', company_name: 'Acme', candidate_required_location: 'USA', salary: '$100k', publication_date: '2026-12-07T01:10:52', description: '<p>x</p>' }] };
    expect(SITES.remotive.take(body, fresh, NOW, none).items).toEqual([{ key: '2091045', company: 'Acme', title: 'Engineer', url: 'https://remotive.com/remote-jobs/software-dev/engineer-2091045', location: 'Remote, USA', remote: true, description: 'x', salary: '$100k', postedAt: Date.UTC(2026, 11, 7, 1, 10, 52) }]);
  });
  it('Jobicy', () => {
    const body = { jobs: [{ id: 168232, url: 'https://jobicy.com/jobs/168232-engineer', jobTitle: 'Graphics Engineer &#8211; Games', companyName: 'Acme', jobGeo: 'USA', jobDescription: '<p>Build.</p>', pubDate: '2026-12-09T12:51:14+00:00', salaryMin: 108000, salaryMax: 154300, salaryCurrency: 'USD' }] };
    expect(SITES.jobicy.take(body, fresh, NOW, none).items).toEqual([{ key: '168232', company: 'Acme', title: 'Graphics Engineer – Games', url: 'https://jobicy.com/jobs/168232-engineer', location: 'Remote, USA', remote: true, description: 'Build.', salary: '108,000 to 154,300 USD', postedAt: Date.UTC(2026, 11, 9, 12, 51, 14) }]);
  });
  it('gives a job the feed lists twice once', () => {
    const one = '<item><title>Acme: Engineer</title><guid>https://weworkremotely.com/remote-jobs/acme-engineer</guid></item>';
    expect(SITES.wwr.take(`<rss version="2.0"><channel>${one}${one}</channel></rss>`, fresh, NOW, none).items).toHaveLength(1);
  });
  it('leaves out a card without a company, a title or a web address, and never fails on one', () => {
    expect(SITES.jobicy.take({ jobs: [{ id: 1, url: 'javascript:alert(1)', jobTitle: 'Engineer', companyName: 'Acme' }, { id: 2, url: 'https://jobicy.com/jobs/2', jobTitle: '', companyName: 'Acme' }, null, 7] }, fresh, NOW, none).items).toEqual([]);
  });
});

describe('what an answer means for a feed', () => {
  it('reads a feed of the right kind', () => {
    expect(siteOutcome({ status: 200, text: '{"jobs":[]}' }, 'json')).toEqual({ outcome: 'ok', body: { jobs: [] } });
    expect(siteOutcome({ status: 200, text: '<?xml version="1.0"?><rss version="2.0"></rss>' }, 'xml').outcome).toBe('ok');
    expect(siteOutcome({ status: 304 }, 'xml').outcome).toBe('same');
  });
  it('takes a web page where the feed should be for a refusal, never for "no jobs"', () => {
    expect(siteOutcome({ status: 200, text: '<!doctype html><html><body>Checking your browser</body></html>' }, 'json').outcome).toBe('blocked');
    expect(siteOutcome({ status: 200, text: '<html><body>Sign in</body></html>' }, 'xml').outcome).toBe('blocked');
    expect(siteOutcome({ status: 403, challenge: true }, 'json').outcome).toBe('blocked');
    expect(siteOutcome({ status: 403 }, 'json').outcome).toBe('blocked');
    // The sign-in page of a hotel network came from another host: not the site refusing.
    expect(siteOutcome({ status: 200, text: '<html>Log in to the wifi</html>', moved: true }, 'json').outcome).toBe('failed');
  });
  it('knows slow down, gone and plain failures apart', () => {
    expect(siteOutcome({ status: 429 }, 'json').outcome).toBe('throttled');
    expect(siteOutcome({ status: 503 }, 'xml').outcome).toBe('throttled');
    expect(siteOutcome({ status: 404 }, 'json').outcome).toBe('gone');
    expect(siteOutcome({ status: 500 }, 'json').outcome).toBe('failed');
    expect(siteOutcome({ status: 0 }, 'json').outcome).toBe('failed');
    expect(siteOutcome({ status: 200, text: 'not json' }, 'json').outcome).toBe('failed');
    expect(siteOutcome({ status: 200, text: '{"a":1}' }, 'xml').outcome).toBe('failed');
  });
});

describe('when a feed is read next', () => {
  const feed = { name: 'Remote OK', everyMs: HOUR };
  it('comes round after its own interval when the read worked', () => {
    const st = siteAfter({ ids: ['a'], fails: 2, error: 'x', pausedUntil: NOW - 1 }, feed, 'ok', NOW);
    expect(st).toEqual({ ids: ['a'], fails: 0, at: NOW, nextAt: NOW + HOUR });
    expect(siteDue(st, NOW + 59 * MIN)).toBe(false);
    expect(siteDue(st, NOW + HOUR)).toBe(true);
    expect(siteDue(undefined, NOW)).toBe(true);
    expect(siteAfter({ ids: [] }, feed, 'same', NOW).nextAt).toBe(NOW + HOUR);
  });
  it('leaves a feed that says slow down alone for hours, longer each time, and believes a longer wait the site names', () => {
    const one = siteAfter({ ids: [] }, feed, 'throttled', NOW, { status: 429 });
    expect(one.pausedUntil).toBe(NOW + SITE_FEED.slowMs);
    expect(one.error).toMatch(/^Remote OK asked Sobot to slow down \(429\)\. Sobot leaves it alone until \d\d:\d\d( tomorrow)? and then tries again\.$/);
    expect(siteDue(one, NOW + HOUR)).toBe(false);
    const two = siteAfter(one, feed, 'throttled', NOW + 7 * HOUR, { status: 429 });
    expect(two.pausedUntil).toBe(NOW + 7 * HOUR + 2 * SITE_FEED.slowMs);
    expect(siteAfter({ ids: [] }, feed, 'throttled', NOW, { retryAfterMs: 10 * HOUR }).pausedUntil).toBe(NOW + 10 * HOUR);
    expect(siteAfter({ ids: [] }, feed, 'throttled', NOW, { retryAfterMs: 90 * DAY }).pausedUntil).toBe(NOW + DAY);
  });
  it('leaves a feed that refuses or checks for robots alone for a day', () => {
    const st = siteAfter({ ids: [] }, feed, 'blocked', NOW, { status: 200 });
    expect(st.pausedUntil).toBe(NOW + DAY);
    expect(st.error).toContain('showed a check for robots instead of its feed');
    expect(siteAfter({ ids: [] }, feed, 'blocked', NOW, { status: 403 }).error).toContain('refused the request (403)');
  });
  it('tries a failed read again later, twice as late each time, and says what to do when the feed is gone', () => {
    const one = siteAfter({ ids: [], at: NOW - HOUR }, feed, 'failed', NOW, { why: 'no connection' });
    expect(one.nextAt).toBe(NOW + HOUR);
    expect(one.at).toBe(NOW - HOUR);
    expect(one.error).toMatch(/^The feed of Remote OK could not be read \(no connection\)\. Sobot tries again at \d\d:\d\d( tomorrow)?\.$/);
    expect(siteAfter(one, feed, 'failed', NOW, { status: 500 }).nextAt).toBe(NOW + 2 * HOUR);
    expect(siteAfter({ ids: [], fails: 20 }, feed, 'failed', NOW).nextAt).toBe(NOW + DAY);
    expect(siteAfter({ ids: [] }, feed, 'gone', NOW, { status: 404 }).error).toContain('switch this feed off');
  });
  it('remembers the cards it saw, newest first, up to a limit', () => {
    expect(withSeen({ ids: ['a', 'b'] }, ['c', 'a']).ids).toEqual(['c', 'a', 'b']);
    const st: SiteState = { ids: ['a'] };
    expect(withSeen(st, [])).toBe(st);
    expect(withSeen({ ids: Array.from({ length: SITE_FEED.idsMax }, (_, i) => `k${i}`) }, ['new']).ids).toHaveLength(SITE_FEED.idsMax);
  });
});

describe('what a card from a feed may do', () => {
  const board = (p: Partial<Board> = {}): Board => ({ id: 'greenhouse:acme', ats: 'greenhouse', token: 'acme', name: 'Acme', origin: 'directory', tier: 'cold', dueAt: NOW + 20 * HOUR, okAt: NOW - 4 * HOUR, ids: [], gone1: [], todo: [], fails: 0, ...p });

  it('is news for three days, and without a date only after the first read', () => {
    expect(isNews({ postedAt: NOW - 2 * DAY }, true, NOW)).toBe(true);
    expect(isNews({ postedAt: NOW - 4 * DAY }, false, NOW)).toBe(false);
    expect(isNews({}, true, NOW)).toBe(false);
    expect(isNews({}, false, NOW)).toBe(true);
  });
  it('moves no board that was read after the job was posted: that board has it already', () => {
    // A feed that is a day late names a job posted yesterday; the board was read four hours ago.
    expect(nudgeRow(board(), NOW, NOW - DAY)).toBeUndefined();
    expect(nudgeRow(board(), NOW, NOW - HOUR)?.nudge).toBe(NOW);
    expect(nudgeRow(board({ okAt: undefined, tier: 'new', dueAt: NOW }), NOW, NOW - DAY)?.nudge).toBe(NOW);
  });
  it('is never applied to by Sobot: the sites ask that people apply through their link', () => {
    const job: Job = { id: 'default|remoteok:1', profileId: 'default', source: 'site', via: 'remoteok', ats: 'other', title: 'Senior Full Stack Engineer', company: 'Acme', location: 'Remote, USA', remote: true, url: 'https://remoteok.com/remote-jobs/1', applyUrl: 'https://remoteok.com/remote-jobs/1', discoveredAt: NOW, status: 'new', statusAt: NOW, score: 95, companyInfo: { size: '11-50', founded: 2024 } };
    const s = { ...DEFAULT_SETTINGS, autoApplyUnknown: true };
    const startup = { kind: 'yes' as const, why: '' };
    expect(autoApply(job, startup, s, NOW)).toBe(false);
    // Even if its link were a form Sobot can fill.
    const onForm = { ...job, applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/1' };
    expect(autoApply(onForm, startup, s, NOW)).toBe(false);
    expect(autoApply({ ...onForm, source: 'board' }, startup, s, NOW)).toBe(true);
    expect(whyNotAuto(onForm, startup, s, NOW)).toBe('it was found on a job site: open the posting there and apply yourself');
  });
});
