import { appliedFor, appliedToday, jobsOf, logEvent, patchJob } from '../shared/db';
import { ledgerOf } from '../shared/ledger';
import { aiReady, autopilotGaps, getActiveProfileId, getProfile, getSettings, saveSettings } from '../shared/settings';
import { applyRank, autoApply, jobVerdict, onePerFirm, withoutTwins } from '../shared/startup';
import { AUTO_TAB as TAB, importFromJobright } from './jobrightTab';
import { notify } from './notify';
import { approveWaiting, sendApproved } from './outreach';
import { getQueue, startQueue } from './queue';

/**
 * Autopilot: on a timer, read Jobright in a background tab, queue the new jobs
 * that pass the person's rules and start applying. Everything it decides is
 * decided by `autoApply` in shared/startup.ts.
 */
export const AUTOPILOT = 'autopilot';
const NOTE = 'autopilotNote';

const say = (text: string) => chrome.storage.local.set({ [NOTE]: { at: Date.now(), text } });
export const autopilotNote = async () => (await chrome.storage.local.get(NOTE))[NOTE] as { at: number; text: string } | undefined;

/** Keep the timer in step with the setting. */
export async function ensureAutopilot() {
  const s = await getSettings();
  if (!s.autopilot) return chrome.alarms.clear(AUTOPILOT);
  const every = Math.max(10, s.jobrightIntervalMin);
  const cur = await chrome.alarms.get(AUTOPILOT);
  if (cur?.periodInMinutes !== every) await chrome.alarms.create(AUTOPILOT, { periodInMinutes: every, delayInMinutes: every });
}

export async function setAutopilot(on: boolean) {
  if (on) {
    const [s, p] = await Promise.all([getSettings(), getProfile()]);
    if (!aiReady(s)) throw new Error('Autopilot needs the AI engine. Choose ChatGPT or add an OpenAI key in Settings first.');
    const missing = autopilotGaps(p);
    if (missing.length) throw new Error(`Autopilot cannot apply yet: My profile is missing ${missing.join(', ')}.`);
  }
  await saveSettings({ autopilot: on });
  await ensureAutopilot();
  if (on) {
    await say('Looking for new jobs now…');
    void autopilotCheck();
  } else await say('Autopilot is off.');
  return on;
}

/**
 * One round: read Jobright. Queueing and applying follow when its tab reports
 * that it is done. The company boards are not read here: the feed
 * (background/feed.ts) reads them every minute, autopilot on or off, and
 * queues a job itself once it has its fit score.
 */
export async function autopilotCheck() {
  const pid = await getActiveProfileId();
  if (!(await getSettings(pid)).autopilot) return;
  // Emails written while Sobot was not sending by itself go out now, at the sender's own pace.
  if (await approveWaiting().catch(() => 0)) void sendApproved().catch(() => {});
  try {
    await importFromJobright(true);
  } catch (e) {
    await logEvent('warn', `Autopilot could not read Jobright: ${(e as Error).message}`);
    await say(`Could not read Jobright: ${(e as Error).message}`);
    await queueAndApply();
  }
}

/** The Jobright tab finished reading its list. */
export async function afterImport(tabId: number | undefined, note: string | undefined) {
  const mine = (await chrome.storage.session.get(TAB))[TAB] as number | undefined;
  if (tabId !== undefined && tabId === mine) {
    await chrome.storage.session.remove(TAB);
    chrome.tabs.remove(tabId).catch(() => {});
  }
  // An import the person started counts too: its jobs are queued straight away.
  if (!(await getSettings()).autopilot) return;
  if (/No job cards recognised/.test(note ?? '')) {
    // Most often: signed out of Jobright. Say it once, not every half hour.
    const { jobrightTold } = await chrome.storage.session.get('jobrightTold');
    if (!jobrightTold) notify('Sobot cannot read Jobright', 'Open jobright.ai and sign in. Autopilot will try again at its next check.');
    await chrome.storage.session.set({ jobrightTold: true });
    await say('Jobright showed no jobs. Check that you are signed in to jobright.ai.');
  } else await chrome.storage.session.remove('jobrightTold');
  await queueAndApply(note);
}

/** Queue the best new jobs that pass the rules, up to what is left of today's limit, and start applying. */
export async function queueAndApply(found?: string): Promise<number> {
  const pid = await getActiveProfileId();
  const s = await getSettings(pid);
  if (!s.autopilot) return 0;
  const jobs = await jobsOf(pid);
  const waiting = jobs.filter((j) => j.status === 'queued' || j.status === 'applying').length;
  const room = s.dailyApplyCap - (await appliedToday(pid)) - waiting;
  const led = ledgerOf(await appliedFor(pid));
  const now = Date.now();
  // Best first, and never a job whose twin (the same opening under another link) was already acted on, nor two rows of one opening,
  // nor an opening Submit was pressed for before, nor a second job at one company within the days the person set.
  const pass = onePerFirm(
    withoutTwins(
      jobs.filter((j) => autoApply(j, jobVerdict(j, s), s, now, led)).sort((a, b) => applyRank(b) - applyRank(a)),
      jobs,
    ),
    jobs,
    s.applyPerCompanyDays,
  );
  const take = pass.slice(0, Math.max(0, room));
  for (const j of take) await patchJob(j.id, { status: 'queued', queuedBy: 'auto' }, 'Queued by autopilot');
  if (take.length) await logEvent('info', `Autopilot queued ${take.length} job(s)`);
  const at = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  await say(`Last check ${at}: ${found ? `${found}. ` : ''}${take.length ? `${take.length} queued to apply.` : pass.length ? "Today's limit is reached; the rest wait for tomorrow." : 'Nothing new passed your rules.'}`);
  // A refusal (applying is waiting for the person) is said where the person looks, not logged every half hour.
  if ((take.length || waiting) && !(await getQueue()).running) await startQueue().catch((e: Error) => say(e.message));
  return take.length;
}
