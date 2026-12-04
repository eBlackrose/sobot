import { jobKey, looseKey, parseAtsUrl } from '../shared/ats';
import { appliedToday, db, deleteProfileData, jobsOf, logEvent, patchJob } from '../shared/db';
import { resumePatch } from '../shared/profileFill';
import type { Msg, PageContext, Reply, ResumeFile } from '../shared/messages';
import { aiReady, getActiveProfileId, getProfile, getSettings, removeProfile, saveProfile, scopedId, setActiveProfile } from '../shared/settings';
import type { Job } from '../shared/types';
import { parseResume } from './ai';
import { findContacts } from './contacts';
import { addWatch, checkAllCompanies, fetchPosting, passesFilters, scoreAndStore, upsertJob } from './discovery';
import { connectGmail } from './gmail';
import { chat } from './llm';
import { SEND_ALARM, afterApplied, draftFollowUps, draftFor, sendApproved, sendOutreach } from './outreach';
import { analyze, ensureAnalysis, ensureResume, profileForJobAnswers, resumeFile } from './jobtools';
import { learnAnswers, planFields } from './plan';
import { getQueue, jobFinished, onAlarm, onTabRemoved, queueJobForTab, startQueue, stopQueue } from './queue';

import { reopenAfterReload, startAutoReload } from './autoreload';

void reopenAfterReload().then(startAutoReload);

/** A desktop notification, so nobody has to watch the bot work. */
function notify(title: string, message: string) {
  chrome.notifications?.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message: message.slice(0, 240) }, () => void chrome.runtime.lastError);
}

const WATCH = 'watch-check';
const DAILY = 'daily';

async function ensureAlarms() {
  const s = await getSettings();
  await chrome.alarms.create(WATCH, { periodInMinutes: Math.max(30, s.watchIntervalMin) });
  if (!(await chrome.alarms.get(DAILY))) await chrome.alarms.create(DAILY, { periodInMinutes: 720, delayInMinutes: 5 });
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
  if (a.name === WATCH) await checkAllCompanies();
  else if (a.name === DAILY) await draftFollowUps();
  else if (a.name === SEND_ALARM) await sendApproved();
  else await onAlarm(a.name);
});
chrome.tabs.onRemoved.addListener((id) => void onTabRemoved(id));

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
        if (msg.learned) await learnAnswers(msg.learned, profile, !(queuedId && s.applyMode === 'auto'));
        await logEvent('info', `Applied: ${job.company} / ${job.title}`, job.id);
        if (queuedId) await jobFinished(job.id, true);
        if (first) void afterApplied(job.id);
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
      for (const c of msg.cards) {
        if (!c.title || !c.company) continue;
        const known = byId.get(c.key) ?? all.find((j) => looseKey(j.company, j.title) === looseKey(c.company, c.title));
        if (c.alreadyApplied) {
          // Jobright's own applied list: record it as history.
          if (!known) need.push(c.key);
          else if (!known.appliedAt) await patchJob(known.id, { status: 'applied', appliedAt: Date.now(), appliedVia: 'jobright', jobrightId: c.key }, 'Listed as applied on Jobright');
          continue;
        }
        const passes = passesFilters({ title: c.title, location: c.location, remote: /remote/i.test(c.location ?? '') }, s);
        if (!known && passes) need.push(c.key);
        if (c.canAutoApply && passes && budget > 0 && !known?.appliedAt && known?.status !== 'skipped' && known?.status !== 'rejected') {
          click.push(c.key);
          budget--;
        }
      }
      return { need, click };
    }
    case 'jobright.detail': {
      const j = msg.job;
      const pid = await getActiveProfileId();
      const ref = j.applyUrl ? parseAtsUrl(j.applyUrl) : undefined;
      const { job } = await upsertJob({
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
        status: j.applied ? 'applied' : 'new',
      });
      await patchJob(job.id, {
        jobrightId: j.id,
        score: job.score ?? j.score,
        scoreReason: job.scoreReason ?? j.scoreReason,
        notes: job.notes ?? j.companyFacts,
        ...(j.applied && !job.appliedAt ? { status: 'applied' as const, appliedAt: Date.now(), appliedVia: 'jobright' as const } : {}),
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
      return null;
    case 'jobright.run': {
      const [tab] = await chrome.tabs.query({ url: '*://*.jobright.ai/*' });
      if (tab?.id) {
        await chrome.tabs.update(tab.id, { active: true });
        await chrome.tabs.sendMessage(tab.id, { type: 'jobright.start' });
        return tab.id;
      }
      // No Jobright tab yet: open one and start once it has loaded.
      const t = await chrome.tabs.create({ url: 'https://jobright.ai/jobs/recommend', active: true });
      const onDone = (id: number, info: { status?: string }) => {
        if (id !== t.id || info.status !== 'complete') return;
        chrome.tabs.onUpdated.removeListener(onDone);
        setTimeout(() => chrome.tabs.sendMessage(id, { type: 'jobright.start' }).catch(() => {}), 4000);
      };
      chrome.tabs.onUpdated.addListener(onDone);
      return t.id;
    }

    case 'queue.start':
      return startQueue();
    case 'queue.stop':
      await stopQueue('Stopped');
      return getQueue();
    case 'queue.status':
      return { ...(await getQueue()), appliedToday: await appliedToday(await getActiveProfileId()) };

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
    case 'profile.fill': {
      // Saved here, not by the page: the answer takes a minute and the page may be closed by then.
      const { resumeText } = await getProfile(msg.id);
      if (!resumeText.trim()) throw new Error('There is no resume text to read yet.');
      const got = await parseResume(resumeText);
      const patch = resumePatch(await getProfile(msg.id), got, resumeText);
      await saveProfile(patch, msg.id);
      return patch;
    }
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
    case 'llm.test':
      return chat({ system: 'Reply with the single word: ok', user: 'ping' });
  }
}

chrome.runtime.onMessage.addListener((msg: Msg, sender, sendResponse: (r: Reply) => void) => {
  if (sender.id !== chrome.runtime.id) return false;
  handle(msg, sender)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e: Error) => sendResponse({ ok: false, error: e.message }));
  return true; // async response
});
