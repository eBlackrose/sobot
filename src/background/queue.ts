import { appliedToday, db, logEvent, patchJob } from '../shared/db';
import { getActiveProfileId, getSettings } from '../shared/settings';
import type { Job } from '../shared/types';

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
}

const NEXT = 'queue-next';
const WATCHDOG = 'queue-watchdog';
/** ChatGPT in a tab answers more slowly than the API, so it gets longer. */
const timeoutMs = (provider: string) => (provider === 'chatgpt' ? 14 : 5) * 60_000;

export async function getQueue(): Promise<QueueState> {
  return ((await chrome.storage.session.get('queue')).queue as QueueState) ?? { running: false };
}
const setQueue = (q: QueueState) => chrome.storage.session.set({ queue: q });

export async function startQueue() {
  const q = await getQueue();
  if (q.running) return q;
  await setQueue({ running: true, profileId: await getActiveProfileId() });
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
  return queued.filter((j) => j.profileId === profileId && (j.applyUrl || j.url)).sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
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
  const tab = await chrome.tabs.create({ url: job.applyUrl || job.url, active: s.applyMode === 'review' });
  await setQueue({ running: true, profileId: pid, tabId: tab.id, jobId: job.id, startedAt: Date.now() });
}

/** Called when the current job reaches an outcome (or its tab goes away). */
export async function jobFinished(jobId: string, closeTab: boolean) {
  const q = await getQueue();
  if (q.jobId !== jobId) return;
  if (closeTab && q.tabId !== undefined) chrome.tabs.remove(q.tabId).catch(() => {});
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
