import { dupKey, jobKeys, joinable, mergeJob, parseAtsUrl } from '../shared/ats';
import { boardFromUrl, boardId, boardNameOk, detailUrl, listBody, listUrl, parseDetail, parseList } from '../shared/boards';
import { db, getBoard, logEvent } from '../shared/db';
import { SITE, boardSites } from '../shared/feedText';
import { siteFeedName } from '../shared/sites';
import { BOARD_ALT } from '../shared/kinds';
import { aiReady, getActiveProfileId, getProfile, getSettings, hasResume, scopedId } from '../shared/settings';
import type { BoardAts, Job, JobSource, WatchCompany } from '../shared/types';
import { scoreJob } from './ai';
import { noteFreshJobs } from './enrich';
import { ask, dropPin, pinBoard, tryBoard } from './feed';

/**
 * Description for a single posting, used when the person lands on an application page directly.
 * Asked through the feed's own door (`ask`), so a site's pace and its pauses hold here too. Nothing when the site is paused or the read fails.
 */
export async function fetchPosting(url: string): Promise<Partial<Job> | undefined> {
  const board = boardFromUrl(url);
  const id = parseAtsUrl(url)?.jobId;
  if (!board || !id) return undefined;
  try {
    // Greenhouse and SmartRecruiters have an address for one posting; the other sites give the text with the board's list.
    const one = detailUrl(board, id);
    const res = await ask(board.ats, one ?? listUrl(board), undefined, !!one, one ? undefined : listBody(board));
    if (res.outcome !== 'ok') return undefined;
    if (one) {
      const p = parseDetail(board.ats, res.body, board.token);
      const said = res.body as { company_name?: unknown; company?: { name?: unknown }; hiringOrganization?: { name?: unknown } };
      const company = said.company_name ?? said.company?.name ?? said.hiringOrganization?.name;
      return { title: p.title, company: typeof company === 'string' && company.trim() ? company.trim() : undefined, location: p.location, description: p.description, salary: p.salary };
    }
    const list = parseList(board.ats, res.body, board.token, board.eu);
    const p = list.postings.find((x) => x.id === id);
    return p && { title: p.title, company: list.name, location: p.location, description: p.description, salary: p.salary };
  } catch {
    /* description is a nice-to-have */
  }
  return undefined;
}

const FOUND: Record<JobSource, string> = { jobright: 'Jobright', watchlist: 'a company you follow', board: "the company's job board", manual: 'a link you opened or added', site: 'a job site' };

/**
 * Save a posting as a job, or join it to the row it already has. `keys`: every key the posting is known under, the one a new row gets first.
 * The row is looked for under each key, and then among the rows of the same company and title that can be the same posting (`joinable`).
 * Looking and writing happen in one step, so two sources that bring the same posting at the same moment cannot both create a row.
 * A row that exists keeps its status, history and score: only gaps are filled and the keys are added (`mergeJob`).
 */
export async function upsertJob(j: Omit<Job, 'id' | 'discoveredAt' | 'status' | 'statusAt'> & Partial<Pick<Job, 'status'>>, keys: string[] = jobKeys(j.applyUrl || j.url)): Promise<{ job: Job; created: boolean }> {
  const scoped = [...new Set((keys.length ? keys : jobKeys(j.applyUrl || j.url)).map((k) => scopedId(j.profileId, k)))];
  const opening = dupKey(j.profileId, j.company, j.title);
  // A row without a company or a title has no opening to compare.
  const named = !opening.endsWith('|') && !opening.includes('||');
  const tx = (await db()).transaction('jobs', 'readwrite');
  let existing: Job | undefined;
  for (const k of scoped) {
    existing = (await tx.store.get(k)) ?? (await tx.store.index('keys').get(k));
    if (existing) break;
  }
  if (!existing && named) {
    existing = (await tx.store.index('dup').getAll(opening)).filter((row) => row.profileId === j.profileId && joinable(row, j, scoped)).sort((a, b) => a.discoveredAt - b.discoveredAt)[0];
  }
  if (existing) {
    const merged = mergeJob(existing, j, scoped);
    merged.keys ??= [];
    await tx.store.put(merged);
    await tx.done;
    return { job: merged, created: false };
  }
  const now = Date.now();
  const [id, ...others] = scoped;
  const status = j.status ?? 'new';
  const job: Job = { ...j, id, keys: others, dupKey: opening, discoveredAt: now, status, statusAt: now, history: [{ at: now, status, note: `Found via ${j.source === 'site' && j.via ? siteFeedName(j.via) : (FOUND[j.source] ?? j.source)}` }] };
  await tx.store.put(job);
  await tx.done;
  // Its logo and the facts about its company are looked up in the next round.
  void noteFreshJobs();
  return { job, created: true };
}

export async function scoreAndStore(job: Job) {
  const [profile, s] = await Promise.all([getProfile(job.profileId), getSettings(job.profileId)]);
  if (!aiReady(s) || !(profile.resumeText || hasResume(profile))) return job;
  try {
    const { score, reason } = await scoreJob(job, profile, s);
    const d = await db();
    const cur = (await d.get('jobs', job.id)) ?? job;
    const next = { ...cur, score: Math.round(score), scoreReason: reason };
    await d.put('jobs', next);
    return next;
  } catch (e) {
    await logEvent('warn', `Scoring failed for ${job.company} / ${job.title}: ${(e as Error).message}`, job.id);
    return job;
  }
}

/**
 * Follow a company from a job-board URL (or "ats:slug"). Its board is read at once. A board that does not exist or cannot be read is not kept:
 * the error says why. While the site is paused the company is kept and its row says when it will be read.
 * The jobs it brings get their fit score from the feed (`scoreNext`), newest first.
 */
export async function addWatch(input: string, domain?: string): Promise<WatchCompany> {
  const text = input.trim();
  const typed = text.match(new RegExp(`^(${BOARD_ALT}):(.+)$`, 'i'));
  let ref: { ats: BoardAts; token: string; eu?: boolean } | undefined;
  if (typed) {
    const ats = typed[1].toLowerCase() as BoardAts;
    const token = typed[2].trim();
    // Before any request: a name that cannot be a board is never asked for, because sites throttle whoever asks for boards that do not exist.
    if (!boardNameOk(ats, token)) throw new Error("That does not look like a board name. Paste the address of the company's job board instead.");
    ref = { ats, token };
  } else ref = boardFromUrl(text);
  if (!ref) throw new Error(`Paste the address of a company's job board on ${boardSites()}, or write it as "greenhouse:acme".`);

  const d = await db();
  const profileId = await getActiveProfileId();
  const board = boardId(ref.ats, ref.token);
  const id = scopedId(profileId, board);
  const existing = await d.get('watch', id);
  if (existing) return existing;
  const known = await getBoard(board);
  // Workable is never asked twice for a board it does not know.
  if (known?.ats === 'workable' && known.why === 'gone') {
    throw new Error("Could not read that board: Workable said earlier that it does not exist. Open the company's job page and paste the address from there.");
  }
  const w: WatchCompany = { id, profileId, ats: ref.ats, token: ref.token, ...(ref.eu ? { eu: true } : {}), name: known && known.name !== known.token ? known.name : ref.token, domain, addedAt: Date.now() };
  await d.put('watch', w);

  const undo = async () => {
    await d.delete('watch', id);
    await dropPin(board, true);
  };
  let got: Awaited<ReturnType<typeof tryBoard>>;
  try {
    await pinBoard(w);
    got = await tryBoard(board);
  } catch (e) {
    await undo();
    throw e;
  }
  if (got.read === 'gone' || got.read === 'failed') {
    await undo();
    throw new Error(`Could not read that board: ${got.error ?? `${SITE[ref.ats]} did not answer.`}`);
  }

  // The read may have put the company's name on the row.
  const row = (await d.get('watch', id)) ?? w;
  if (got.read === 'read') return row;
  let lastError = got.board?.error;
  if (got.read === 'waiting') lastError = got.error ? `${got.error} This board is read after that.` : 'Not read yet. Sobot reads it within the next few minutes.';
  else if (got.board?.why === 'gone') lastError = `${SITE[ref.ats]} said earlier that this board does not exist. If it is back, press "Try again" next to it under "Boards with a problem".`;
  const next: WatchCompany = { ...row, lastError };
  await d.put('watch', next);
  return next;
}
