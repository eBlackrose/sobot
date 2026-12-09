import { formUrl, jobKey, looseKey, parseAtsUrl } from '../shared/ats';
import { appliedToday, db, deleteProfileData, jobsOf, logEvent, patchJob } from '../shared/db';
import { profileHolds } from '../shared/classify';
import { resumePatch } from '../shared/profileFill';
import { infoFromText } from '../shared/startup';
import { misfit } from '../shared/target';
import { BUILD } from '../shared/build';
import { fillKey, type FillStatus, type Msg, type PageContext, type Reply, type ResumeFile } from '../shared/messages';
import { aiReady, getActiveProfileId, getProfile, getSettings, removeProfile, saveProfile, scopedId, setActiveProfile } from '../shared/settings';
import type { Job } from '../shared/types';
import { parseResume } from './ai';
import { AUTOPILOT, afterImport, autopilotCheck, autopilotNote, ensureAutopilot, setAutopilot } from './autopilot';
import { findContacts } from './contacts';
import { addWatch, checkAllCompanies, fetchPosting, scoreAndStore, upsertJob } from './discovery';
import { connectGmail } from './gmail';
import { importFromJobright } from './jobrightTab';
import { chat } from './llm';
import { checkInbox } from './inbox';
import { SEND_ALARM, afterApplied, draftFollowUps, draftFor, sendApproved, sendOutreach } from './outreach';
import { analyze, ensureAnalysis, ensureResume, profileForJobAnswers, resumeFile } from './jobtools';
import { notify } from './notify';
import { learnAnswers, planFields } from './plan';
import { getQueue, holdForProfile, jobFinished, onAlarm, onTabLoaded, onTabRemoved, queueJobForTab, startQueue, stopQueue } from './queue';

import { reopenAfterReload, startAutoReload } from './autoreload';

void reopenAfterReload().then(startAutoReload);

/** Older versions kept company facts as one line of text in the job's notes. Move them to their own fields, once. */
async function moveCompanyFacts() {
  if ((await chrome.storage.local.get('factsMoved')).factsMoved) return;
  const d = await db();
  for (const j of await d.getAll('jobs')) {
    const info = infoFromText(j.notes);
    if (!j.companyInfo && (info.size || info.founded || info.stage)) await d.put('jobs', { ...j, companyInfo: info, notes: undefined });
  }
  await chrome.storage.local.set({ factsMoved: true });
}
void moveCompanyFacts();

const WATCH = 'watch-check';
const DAILY = 'daily';

async function ensureAlarms() {
  const s = await getSettings();
  // Same pace as autopilot. Kept as its own timer so the companies are still read while autopilot is off.
  const every = Math.max(30, s.jobrightIntervalMin);
  if ((await chrome.alarms.get(WATCH))?.periodInMinutes !== every) await chrome.alarms.create(WATCH, { periodInMinutes: every });
  if (!(await chrome.alarms.get(DAILY))) await chrome.alarms.create(DAILY, { periodInMinutes: 720, delayInMinutes: 5 });
  await ensureAutopilot();
}
chrome.runtime.onInstalled.addListener((d) => {
  ensureAlarms();
  if (d.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html#setup') });
});
chrome.runtime.onStartup.addListener(ensureAlarms);
chrome.storage.onChanged.addListener((c, area) => {
  if (area === 'local' && c.settings) ensureAlarms();
});

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name === WATCH) {
    // With autopilot on, its own round reads the companies, then queues what it found.
    if (!(await getSettings()).autopilot) await checkAllCompanies();
    // Who answered, and what companies wrote back.
    await checkInbox();
  }
  else if (a.name === DAILY) await draftFollowUps();
  else if (a.name === SEND_ALARM) await sendApproved();
  else if (a.name === AUTOPILOT) await autopilotCheck();
  else await onAlarm(a.name);
});
chrome.tabs.onRemoved.addListener((id) => void onTabRemoved(id));
chrome.tabs.onUpdated.addListener((id, info) => {
  if (info.status === 'complete') void onTabLoaded(id);
});

/** Find the job a page belongs to: the queue's job for this tab, else by URL. */
async function jobForPage(url: string, tabId?: number): Promise<{ job?: Job; queued: boolean }> {
  const d = await db();
  const qid = await queueJobForTab(tabId);
  if (qid) return { job: await d.get('jobs', qid), queued: true };
  return { job: await d.get('jobs', scopedId(await getActiveProfileId(), jobKey(url))), queued: false };
}

/** Make sure a job row exists for a page the user (or Jobright) opened directly. */
async function ensureJob(url: string, tabId: number | undefined, hint: { title?: string; company?: string }): Promise<Job | undefined> {
  const found = await jobForPage(url, tabId);
  if (found.job) return found.job;
  const ref = parseAtsUrl(url);
  const posting = await fetchPosting(url);
  const title = posting?.title || hint.title;
  const company = posting?.company || hint.company || ref?.token;
  if (!title || !company) return undefined;
  const { job } = await upsertJob({ profileId: await getActiveProfileId(), source: 'manual', ats: ref?.ats ?? 'other', title, company, url, applyUrl: url, location: posting?.location, description: posting?.description, salary: posting?.salary });
  return job;
}

/**
 * Read the stored resume text into the empty parts of a profile. Progress and
 * result are saved here, not by the page: the answer takes a minute and the
 * page may be closed or refreshed by then.
 */
async function fillProfile(id: string): Promise<string[]> {
  const status = (s: FillStatus) => chrome.storage.session.set({ [fillKey(id)]: s });
  await status({ state: 'running', at: Date.now() });
  try {
    const { resumeText } = await getProfile(id);
    if (!resumeText.trim()) throw new Error('There is no resume text to read yet. Upload a PDF or paste the text.');
    const got = await parseResume(resumeText);
    const patch = resumePatch(await getProfile(id), got, resumeText);
    await saveProfile(patch, id);
    const filled = Object.keys(patch);
    await status({ state: 'done', at: Date.now(), filled });
    return filled;
  } catch (e) {
    await status({ state: 'error', at: Date.now(), message: (e as Error).message });
    throw e;
  }
}

async function handle(msg: Msg, sender: chrome.runtime.MessageSender): Promise<unknown> {
  const tabId = sender.tab?.id;
  switch (msg.type) {
    case 'page.context': {
      const { job, queued } = await jobForPage(msg.url, tabId);
      const [s, profile] = await Promise.all([getSettings(job?.profileId), getProfile(job?.profileId)]);
      const ctx: PageContext = {
        job: job && { ...job, description: undefined },
        queued,
        mode: s.applyMode,
        minConfidence: s.autoSubmitMinConfidence,
        ready: !!(aiReady(s) && profile.firstName && profile.email),
        alreadyApplied: !!job?.appliedAt,
      };
      return ctx;
    }
    case 'page.plan': {
      let job = await ensureJob(msg.url, tabId, {});
      const profile = await getProfile(job?.profileId);
      // Read the posting first: the salary answer depends on it.
      if (job) job = await ensureAnalysis(job, profile);
      return planFields(job ?? {}, profileForJobAnswers(profile, job), msg.fields);
    }
    case 'page.resume': {
      // The queue's tab belongs to the queue's job; any other tab is matched by its address.
      const { job } = await jobForPage(sender.tab?.url ?? '', tabId);
      const f: ResumeFile | null = await resumeFile(await getProfile(job?.profileId), job);
      return f;
    }
    case 'page.report': {
      const job = await ensureJob(msg.url, tabId, {});
      if (!job) return null;
      const [s, profile] = await Promise.all([getSettings(job.profileId), getProfile(job.profileId)]);
      const queuedId = await queueJobForTab(tabId);
      if (msg.outcome === 'applied') {
        const first = !job.appliedAt;
        await patchJob(job.id, { status: 'applied', appliedAt: job.appliedAt ?? Date.now(), appliedVia: queuedId ? 'sobot' : (job.appliedVia ?? 'manual'), answers: msg.answers ?? job.answers, error: undefined });
        if (msg.learned) await learnAnswers(msg.learned, profile, !(queuedId && s.applyMode === 'auto'), job.company);
        await logEvent('info', `Applied: ${job.company} / ${job.title}`, job.id);
        if (queuedId) await jobFinished(job.id, true);
        if (first) void afterApplied(job.id);
      } else if (queuedId && s.applyMode === 'auto' && msg.outcome === 'needs_review' && profileHolds(msg.reason, profileForJobAnswers(profile, job)).length) {
        // Nothing was submitted and the next form would stop at the same question: the job stays queued and applying waits.
        const lacking = profileHolds(msg.reason, profileForJobAnswers(profile, job));
        await patchJob(job.id, { status: 'queued', error: undefined }, `Not applied yet: My profile has no answer for ${lacking.join(', ')}`);
        await holdForProfile(job.profileId, lacking, tabId);
      } else if (queuedId || job.status === 'new' || job.status === 'queued') {
        await patchJob(job.id, { status: msg.outcome, error: msg.reason, answers: msg.answers ?? job.answers }, msg.reason);
        await logEvent('warn', `${msg.outcome}: ${job.company} / ${job.title}: ${msg.reason ?? ''}`, job.id);
        if (queuedId && s.applyMode === 'auto') notify(`${job.company} needs you`, `${job.title}: ${msg.reason ?? 'something on the form needs a person'}. The tab is left open; the bot has moved on to the next job.`);
        // In auto mode move on and leave the tab open for the human; in review mode the human is already on it.
        if (queuedId && s.applyMode === 'auto') await jobFinished(job.id, false);
      }
      return null;
    }

    case 'jobright.cards': {
      // Say which cards are new (their job pages get read) and which auto-apply buttons to press.
      const pid = await getActiveProfileId();
      const s = await getSettings(pid);
      let budget = Math.min(s.jobrightPerRun, s.dailyApplyCap - (await appliedToday(pid)));
      const all = await jobsOf(pid);
      const byId = new Map(all.filter((j) => j.jobrightId).map((j) => [j.jobrightId!, j]));
      const need: string[] = [];
      const click: string[] = [];
      const left = { role: 0, place: 0, abroad: 0 };
      for (const c of msg.cards) {
        if (!c.title || !c.company) continue;
        const known = byId.get(c.key) ?? all.find((j) => looseKey(j.company, j.title) === looseKey(c.company, c.title));
        if (c.alreadyApplied) {
          // Jobright's own applied list: record it as history.
          if (!known) need.push(c.key);
          else if (!known.appliedAt) await patchJob(known.id, { status: c.outcome ?? 'applied', appliedAt: c.appliedOn ?? Date.now(), appliedVia: 'jobright', appliedEarlier: true }, 'Listed as applied on Jobright');
          continue;
        }
        const not = misfit({ title: c.title, location: c.location, score: c.score }, s);
        const passes = !not;
        if (not && !known) left[not.tag === 'Other role' ? 'role' : not.tag === 'Other country' ? 'abroad' : 'place']++;
        if (!known && passes) need.push(c.key);
        if (c.canAutoApply && passes && budget > 0 && !known?.appliedAt && known?.status !== 'skipped' && known?.status !== 'rejected') {
          click.push(c.key);
          budget--;
        }
      }
      return { need, click, left };
    }
    case 'jobright.detail': {
      const j = msg.job;
      const pid = await getActiveProfileId();
      const ref = j.applyUrl ? parseAtsUrl(j.applyUrl) : undefined;
      // Rows of the Applied list may carry no Jobright id; company and title identify those.
      const hasId = /^[a-z0-9]{16,}$/i.test(j.id);
      const status = j.applied ? (j.outcome ?? 'applied') : 'new';
      const { job, created } = await upsertJob({
        profileId: pid,
        source: 'jobright',
        ats: ref?.ats ?? 'other',
        title: j.title,
        company: j.company,
        companyDomain: j.companyDomain,
        location: j.location,
        remote: j.remote,
        url: j.url,
        applyUrl: j.applyUrl,
        description: j.description,
        postedAt: j.postedAt,
        status,
      }, hasId ? undefined : `jobright:${looseKey(j.company, j.title)}`);
      await patchJob(job.id, {
        jobrightId: hasId ? j.id : job.jobrightId,
        score: job.score ?? j.score,
        scoreReason: job.scoreReason ?? j.scoreReason,
        companyInfo: { ...j.companyInfo, ...job.companyInfo },
        logo: job.logo ?? j.logo,
        ...(j.applied && !job.appliedAt ? { status, appliedAt: j.appliedOn ?? Date.now(), appliedVia: 'jobright' as const, appliedEarlier: true } : {}),
        // Show it in the history on the day it happened, not today.
        ...(created && j.applied && j.appliedOn ? { statusAt: j.appliedOn, history: [{ at: j.appliedOn, status, note: 'From your Jobright Applied list' }] } : {}),
      });
      return job.id;
    }
    case 'jobright.clicked': {
      const job = (await jobsOf(await getActiveProfileId())).find((j) => j.jobrightId === msg.key);
      if (job && !job.appliedAt) {
        await patchJob(job.id, { status: 'applied', appliedAt: Date.now(), appliedVia: 'jobright' }, 'Jobright auto-apply clicked. Check Jobright for the final outcome.');
        await logEvent('info', `Jobright auto-apply clicked: ${job.company} / ${job.title}`, job.id);
        void afterApplied(job.id);
      }
      return null;
    }
    case 'jobright.done':
      await logEvent('info', `Jobright run finished. ${msg.note ?? ''}`);
      await afterImport(tabId, msg.note);
      return null;
    case 'jobright.run':
      return importFromJobright();

    case 'queue.start':
      return startQueue();
    case 'queue.stop':
      await stopQueue('Stopped');
      return getQueue();
    case 'queue.status': {
      const pid = await getActiveProfileId();
      const s = await getSettings(pid);
      return {
        ...(await getQueue()),
        appliedToday: await appliedToday(pid),
        cap: s.dailyApplyCap,
        autopilot: s.autopilot,
        nextCheck: s.autopilot ? (await chrome.alarms.get(AUTOPILOT))?.scheduledTime : undefined,
        autoNote: (await autopilotNote())?.text,
      };
    }
    case 'autopilot.set':
      return setAutopilot(msg.on);
    case 'wait':
      // A page in a background tab cannot wait by itself: its timers are slowed down.
      await new Promise((r) => setTimeout(r, Math.min(Math.max(0, msg.ms), 20_000)));
      return null;

    case 'watch.add':
      return addWatch(msg.input, msg.domain);
    case 'watch.check':
      return checkAllCompanies();
    case 'job.addUrl': {
      const job = await ensureJob(msg.url, undefined, {});
      if (!job) throw new Error('Could not read that posting. Supported: Greenhouse, Lever, Ashby and Workable job URLs.');
      return scoreAndStore(job);
    }
    case 'job.score': {
      const job = await (await db()).get('jobs', msg.id);
      if (!job) throw new Error('Job not found');
      return scoreAndStore(job);
    }
    case 'job.analyze': {
      const job = await (await db()).get('jobs', msg.id);
      if (!job) throw new Error('Job not found');
      return analyze(job, await getProfile(job.profileId));
    }
    case 'job.resume': {
      const job = await (await db()).get('jobs', msg.id);
      if (!job) throw new Error('Job not found');
      return ensureResume(job, await getProfile(job.profileId), !!msg.fresh);
    }
    case 'job.resumePdf': {
      const job = await (await db()).get('jobs', msg.id);
      if (!job) throw new Error('Job not found');
      return resumeFile(await getProfile(job.profileId), job, true);
    }
    case 'job.open': {
      const job = await (await db()).get('jobs', msg.id);
      if (!job) throw new Error('Job not found');
      const link = job.applyUrl || job.url;
      const tab = job.formTab !== undefined ? await chrome.tabs.get(job.formTab).catch(() => undefined) : undefined;
      const host = (u?: string) => {
        try {
          return new URL(u ?? '').hostname;
        } catch {
          return '';
        }
      };
      // Tab numbers are handed out again after a restart: only a tab that still shows this job's site is the one.
      if (tab?.id !== undefined && host(tab.url) === host(formUrl(link))) {
        await chrome.tabs.update(tab.id, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
        return 'tab';
      }
      await chrome.tabs.create({ url: formUrl(link) });
      return 'new';
    }
    case 'profile.resumePdf':
      return resumeFile(await getProfile(msg.id), undefined, true);
    case 'contacts.find':
      return findContacts(msg.jobId);
    case 'outreach.draft':
      return draftFor(msg.jobId, msg.contactId);
    case 'outreach.send':
      return sendOutreach(msg.id);
    case 'outreach.sendApproved':
      return sendApproved();
    case 'gmail.connect':
      return connectGmail();
    case 'inbox.check':
      return checkInbox(true);
    case 'profile.fill':
      return fillProfile(msg.id);
    case 'profile.switch': {
      // The queue works for one profile at a time: stop it before changing who is applying.
      if ((await getQueue()).running) await stopQueue('Stopped: profile changed');
      await setActiveProfile(msg.id);
      return null;
    }
    case 'profile.delete': {
      const q = await getQueue();
      if (q.running && q.profileId === msg.id) await stopQueue('Stopped: profile deleted');
      await removeProfile(msg.id);
      await deleteProfileData(msg.id);
      return null;
    }
    case 'build':
      return BUILD;
    case 'llm.test':
      return chat({ system: 'Reply with the single word: ok', user: 'ping' });
    default:
      // Never answer "ok" to something this version does not know.
      throw new Error(`Sobot was updated and needs a reload: open chrome://extensions and press the reload arrow on Sobot. (${(msg as { type: string }).type})`);
  }
}

chrome.runtime.onMessage.addListener((msg: Msg, sender, sendResponse: (r: Reply) => void) => {
  if (sender.id !== chrome.runtime.id) return false;
  handle(msg, sender)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e: Error) => sendResponse({ ok: false, error: e.message }));
  return true; // async response
});
