import { formUrl } from '../shared/ats';
import { stillUnanswered } from '../shared/classify';
import { appliedToday, db, jobsOf, logEvent, patchJob } from '../shared/db';
import { getActiveProfileId, getProfile, getSettings } from '../shared/settings';
import { applyRank } from '../shared/startup';
import type { Job } from '../shared/types';
import { notify } from './notify';

/**
 * The apply queue works one job at a time in one tab. State lives in
 * chrome.storage.session because the service worker can be stopped at any time.
 */
export interface QueueState {
  running: boolean;
  /** The profile this run applies for. */
  profileId?: string;
  tabId?: number;
  jobId?: string;
  startedAt?: number;
  note?: string;
  /** The person was already told that this job's site needs them. */
  told?: boolean;
}

const NEXT = 'queue-next';
const WATCHDOG = 'queue-watchdog';
/** ChatGPT in a tab answers more slowly than the API, so it gets longer. */
const timeoutMs = (provider: string) => (provider === 'chatgpt' ? 14 : 5) * 60_000;

export async function getQueue(): Promise<QueueState> {
  return ((await chrome.storage.session.get('queue')).queue as QueueState) ?? { running: false };
}
const setQueue = (q: QueueState) => chrome.storage.session.set({ queue: q });

const HOLD = 'applyHold';
type Hold = Record<string, string[]>;

/**
 * A form asked something only the profile may answer, and the profile has no
 * answer. Stop here and remember what was asked: the next form would stop at
 * the same question, and a job that went to "Needs you" is not tried again.
 */
export async function holdForProfile(profileId: string, labels: string[], tabId?: number) {
  const all = ((await chrome.storage.local.get(HOLD))[HOLD] as Hold) ?? {};
  await chrome.storage.local.set({ [HOLD]: { ...all, [profileId]: [...new Set([...(all[profileId] ?? []), ...labels])] } });
  const note = holdNote(labels);
  await stopQueue(note);
  if (tabId !== undefined) chrome.tabs.remove(tabId).catch(() => {});
  await logEvent('warn', note);
  notify('Sobot is waiting for you', note);
}

const holdNote = (labels: string[]) => `Applying is paused: forms ask about ${labels.join(', ')} and My profile has no answer. Fill it in under My profile, then press Start applying. No job was used up.`;

/** What applying is still waiting for; the hold lifts by itself once the profile has the answers. */
async function heldFor(profileId: string): Promise<string[]> {
  const all = ((await chrome.storage.local.get(HOLD))[HOLD] as Hold) ?? {};
  if (!all[profileId]?.length) return [];
  const p = await getProfile(profileId);
  // The salary answer is worked out per job from the floor and target.
  const left = stillUnanswered(all[profileId], { ...p, salaryExpectation: p.salaryExpectation || p.salaryTarget || p.salaryFloor });
  if (left.length !== all[profileId].length) await chrome.storage.local.set({ [HOLD]: { ...all, [profileId]: left } });
  return left;
}

export async function startQueue() {
  const q = await getQueue();
  if (q.running) return q;
  const pid = await getActiveProfileId();
  const held = await heldFor(pid);
  if (held.length) throw new Error(holdNote(held));
  if (!(await pick(pid))) {
    const fresh = (await jobsOf(pid)).filter((j) => j.status === 'new').length;
    throw new Error(fresh ? `Nothing is queued yet. Open Jobs in the dashboard and press Queue on the jobs you want (${fresh} new).` : 'There are no jobs to apply to yet. Press "Import jobs from Jobright" first, then queue the ones you want under Jobs in the dashboard.');
  }
  await setQueue({ running: true, profileId: pid });
  await chrome.alarms.create(WATCHDOG, { periodInMinutes: 1 });
  await next();
  return getQueue();
}

export async function stopQueue(note?: string) {
  const q = await getQueue();
  if (q.jobId) {
    const j = await db().then((d) => d.get('jobs', q.jobId!));
    if (j?.status === 'applying') await patchJob(j.id, { status: 'queued' });
  }
  await chrome.alarms.clear(NEXT);
  await chrome.alarms.clear(WATCHDOG);
  await setQueue({ running: false, note });
}

async function pick(profileId: string): Promise<Job | undefined> {
  const d = await db();
  const queued = await d.getAllFromIndex('jobs', 'status', 'queued');
  return queued.filter((j) => j.profileId === profileId && (j.applyUrl || j.url)).sort((a, b) => applyRank(b) - applyRank(a))[0];
}

async function next() {
  const q = await getQueue();
  if (!q.running || q.jobId) return;
  const pid = q.profileId ?? (await getActiveProfileId());
  const s = await getSettings(pid);
  if ((await appliedToday(pid)) >= s.dailyApplyCap) return stopQueue(`Daily cap of ${s.dailyApplyCap} applications reached`);
  const job = await pick(pid);
  if (!job) return stopQueue('Queue finished');
  await patchJob(job.id, { status: 'applying', error: undefined });
  // Review mode needs the tab in front of you; auto mode works in a background tab.
  const tab = await chrome.tabs.create({ url: formUrl(job.applyUrl || job.url), active: s.applyMode === 'review' });
  await setQueue({ running: true, profileId: pid, tabId: tab.id, jobId: job.id, startedAt: Date.now() });
}

/** Called when the current job reaches an outcome (or its tab goes away). */
export async function jobFinished(jobId: string, closeTab: boolean) {
  const q = await getQueue();
  if (q.jobId !== jobId) return;
  if (closeTab && q.tabId !== undefined) chrome.tabs.remove(q.tabId).catch(() => {});
  // The form stays open, filled as far as the bot got: remember where, so the person gets there in one click.
  else if (q.tabId !== undefined) await patchJob(jobId, { formTab: q.tabId });
  await setQueue({ running: q.running, profileId: q.profileId });
  if (!q.running) return;
  const s = await getSettings(q.profileId);
  // chrome.alarms cannot fire sooner than 30s.
  await chrome.alarms.create(NEXT, { delayInMinutes: Math.max(30, s.applyDelaySec) / 60 });
}

export async function queueJobForTab(tabId: number | undefined): Promise<string | undefined> {
  const q = await getQueue();
  return tabId !== undefined && q.tabId === tabId ? q.jobId : undefined;
}

/** The queue's tab finished loading. Say so when it landed on a site where Sobot has no form filler, instead of waiting in silence. */
export async function onTabLoaded(tabId: number) {
  if (!(await queueJobForTab(tabId))) return;
  // Apply links often pass through one or two redirects first.
  await new Promise((r) => setTimeout(r, 6000));
  const q = await getQueue();
  if (q.tabId !== tabId || !q.jobId || q.told) return;
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (tab?.status !== 'complete') return;
  if (await chrome.tabs.sendMessage(tabId, { type: 'sobot.ping' }).then((r) => r === true, () => false)) return;
  const job = await db().then((d) => d.get('jobs', q.jobId!));
  if (job?.status !== 'applying') return;
  const site = tab.url ? new URL(tab.url).hostname.replace(/^www\./, '') : 'This site';
  const reason = `${site} is not a site Sobot fills by itself. In its tab, go to the application form, click the Sobot icon and press "Fill the form on this page".`;
  await logEvent('warn', `${job.company} / ${job.title}: ${reason}`, job.id);
  notify(`${job.company} needs you`, reason);
  if ((await getSettings(q.profileId)).applyMode === 'auto') {
    await patchJob(job.id, { status: 'needs_review', error: reason });
    await jobFinished(job.id, false);
  } else await setQueue({ ...q, told: true, note: reason });
}

export async function onAlarm(name: string) {
  if (name === NEXT) return next();
  if (name !== WATCHDOG) return;
  const q = await getQueue();
  if (!q.running) return chrome.alarms.clear(WATCHDOG);
  if (!q.jobId) {
    if (!(await chrome.alarms.get(NEXT))) await next();
    return;
  }
  const s = await getSettings(q.profileId);
  // In review mode the human sets the pace, so there is no timeout.
  if (s.applyMode === 'auto' && Date.now() - (q.startedAt ?? 0) > timeoutMs(s.aiProvider)) {
    await patchJob(q.jobId, { status: 'needs_review', error: 'Timed out before the form was completed. Tab left open.' });
    await logEvent('warn', 'Application timed out', q.jobId);
    await jobFinished(q.jobId, false);
  }
}

export async function onTabRemoved(tabId: number) {
  const q = await getQueue();
  if (q.tabId !== tabId || !q.jobId) return;
  const j = await db().then((d) => d.get('jobs', q.jobId!));
  if (j?.status === 'applying') await patchJob(j.id, { status: 'needs_review', error: 'Tab was closed before submitting' });
  await jobFinished(q.jobId, false);
}
