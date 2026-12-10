// Stand-ins for the company job boards, shared by the browser tests. No test may reach a real board:
// the hosts Sobot reads boards from do not resolve in the test browser, and every request to them is answered here.

/** Every host the feed asks: the job-board sites and the public list of boards. */
export const BOARD_HOSTS = ['boards-api.greenhouse.io', 'api.lever.co', 'api.eu.lever.co', 'api.ashbyhq.com', 'apply.workable.com', 'api.smartrecruiters.com', '*.recruitee.com', 'api.gem.com', 'api.rippling.com', '*.teamtailor.com', '*.jobs.personio.com', '*.myworkdayjobs.com', 'storage.stapply.ai'];

/** The job sites whose public feeds Sobot can read (the hosts in src/shared/sites.ts). */
export const SITE_HOSTS = ['hn.algolia.com', 'himalayas.app', 'weworkremotely.com', 'www.workingnomads.com', 'remotefirstjobs.com', 'jobicy.com', 'remoteok.com', 'remotive.com'];

/** The public list of YC companies and the board pages a logo is read from. A test that shows such a page routes it itself. */
export const PAGE_HOSTS = ['yc-oss.github.io', 'job-boards.greenhouse.io', 'jobs.lever.co', 'jobs.eu.lever.co', 'jobs.ashbyhq.com', 'careers.smartrecruiters.com'];

/** A Chromium switch: the board hosts and the job sites resolve to nothing, so a request that gets past the stand-ins fails instead of leaving the machine. */
export const NO_BOARD_HOSTS = `--host-resolver-rules=${[...BOARD_HOSTS, ...SITE_HOSTS, ...PAGE_HOSTS].map((h) => `MAP ${h} ~NOTFOUND`).join(', ')}`;

/**
 * Answer every request to a board host, from pages and from the background worker alike.
 * `answer(url)`: what to send back as JSON for this address. Nothing means "not found", which is what a board that does not exist says.
 * Returns the addresses that were asked for, in order.
 * apply.workable.com is also where Workable's application forms live: a test that needs one adds its own route after this one (the last route added wins).
 */
export async function standInBoards(ctx, answer = () => undefined) {
  const asked = [];
  for (const host of BOARD_HOSTS) {
    await ctx.route(`https://${host}/**`, (r) => {
      const url = r.request().url();
      asked.push(url);
      const body = answer(url);
      return r.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? {}) });
    });
  }
  return asked;
}

// A made-up company with one posting on a made-up Lever board, for the tests that add a job by its link.
const TOKEN = 'acme-example';
const ID = '5ac21346-8e0c-4494-8e7a-3eb92ff77902';
export const POSTING_URL = `https://jobs.lever.co/${TOKEN}/${ID}`;
const POSTING = {
  id: ID,
  text: 'Senior Full Stack Engineer',
  hostedUrl: POSTING_URL,
  applyUrl: `${POSTING_URL}/apply`,
  // Two months old. Once the link is added, the feed reads this board by itself, and on a first read of a board nobody follows
  // it keeps nothing that old. So the only jobs in a test are the ones the test adds, whenever the feed's timer happens to run.
  createdAt: Date.now() - 60 * 86_400_000,
  workplaceType: 'remote',
  categories: { location: 'Remote - United States', commitment: 'Full-time', team: 'Engineering', allLocations: ['Remote - United States'] },
  descriptionPlain:
    'Acme Example builds invoicing software for small bike shops. We are twelve people, all remote in the United States, and we are hiring a senior full stack engineer to own features from the database to the browser. You will work in TypeScript, React, Node.js and PostgreSQL, ship several times a week, and talk to the shops that use what you build.',
  lists: [
    { text: 'What you will do', content: '<li>Build features end to end in React and Node.js</li><li>Own the GraphQL API and the PostgreSQL schema</li><li>Review code and help two junior engineers grow</li>' },
    { text: 'What we look for', content: '<li>5+ years with TypeScript and React</li><li>Node.js and PostgreSQL in production</li><li>Clear writing</li>' },
  ],
  additionalPlain: 'Salary range: $150,000 - $200,000 per year, with equity. Acme Example is an equal opportunity employer.',
};

/** The answer of the made-up Lever board, for `standInBoards`. Any other board does not exist. */
export const leverBoard = (url) => (url.startsWith(`https://api.lever.co/v0/postings/${TOKEN}?`) ? [POSTING] : undefined);
