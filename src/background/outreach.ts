import { db, logEvent, sentToday } from '../shared/db';
import { getActiveProfileId, getProfile, getSettings, hasContactKey } from '../shared/settings';
import type { Outreach, Settings } from '../shared/types';
import { draftOutreach } from './ai';
import { findContacts } from './contacts';
import { sendMail } from './gmail';

const uid = () => crypto.randomUUID();

/** While autopilot is on and outreach is set to send, new drafts are approved at once and sent by the usual sender. */
export const sendsByItself = (s: Settings) => s.autopilot && s.outreach === 'send' && !!s.googleClientId;

export async function draftFor(jobId: string, contactId: string, step = 0, approved = false): Promise<Outreach> {
  const d = await db();
  const [job, contact] = await Promise.all([d.get('jobs', jobId), d.get('contacts', contactId)]);
  if (!job || !contact) throw new Error('Job or contact not found');
  if (!contact.email) throw new Error(`${contact.name} has no email address`);
  if (contact.doNotContact) throw new Error(`${contact.name} is marked do-not-contact`);
  const [profile, s] = await Promise.all([getProfile(job.profileId), getSettings(job.profileId)]);
  const prior = (await d.getAllFromIndex('outreach', 'contactId', contactId)).filter((o) => o.status === 'sent').sort((a, b) => (b.sentAt ?? 0) - (a.sentAt ?? 0))[0];
  const { subject, body } = await draftOutreach(job, contact, profile, s, step > 0 && prior ? { subject: prior.subject, body: prior.body } : undefined);
  const o: Outreach = {
    id: uid(),
    profileId: job.profileId,
    contactId,
    jobId,
    to: contact.email,
    subject: step > 0 && prior ? `Re: ${prior.subject.replace(/^(re:\s*)+/i, '')}` : subject,
    body,
    status: approved ? 'approved' : 'draft',
    createdAt: Date.now(),
    step,
    gmailThreadId: step > 0 ? prior?.gmailThreadId : undefined,
  };
  await d.put('outreach', o);
  return o;
}

/** After an application: find people, then queue one draft per person who has never been emailed. */
export async function afterApplied(jobId: string) {
  const job = await (await db()).get('jobs', jobId);
  if (!job) return;
  const s = await getSettings(job.profileId);
  if (s.outreach === 'off' || !hasContactKey(s)) return;
  try {
    const contacts = await findContacts(jobId);
    const d = await db();
    for (const c of contacts.sort((a, b) => a.rank - b.rank).slice(0, s.contactsPerCompany)) {
      if (!c.email || c.emailStatus === 'invalid' || c.doNotContact) continue;
      const existing = await d.getAllFromIndex('outreach', 'contactId', c.id);
      if (existing.length) continue; // one thread per person, even across several roles
      await draftFor(jobId, c.id, 0, sendsByItself(s));
    }
    if (sendsByItself(s)) await sendApproved();
  } catch (e) {
    await logEvent('warn', `Contact search failed: ${(e as Error).message}`, jobId);
  }
}

export async function sendOutreach(id: string): Promise<Outreach> {
  const d = await db();
  const o = await d.get('outreach', id);
  if (!o) throw new Error('Email not found');
  if (o.status === 'sent' || o.status === 'sending') throw new Error('Already sent');
  const s = await getSettings(o.profileId);
  if ((await sentToday(o.profileId)) >= s.dailyEmailCap) throw new Error(`Daily email cap (${s.dailyEmailCap}) reached`);
  if (/@(example\.(com|org|net)|test\.com)$/i.test(o.to)) throw new Error('Placeholder address, not sent');
  const contact = await d.get('contacts', o.contactId);
  if (contact?.doNotContact) throw new Error('Contact is marked do-not-contact');
  // Mark first: if the worker dies mid-send, the email is never sent twice.
  await d.put('outreach', { ...o, status: 'sending' });
  try {
    const r = await sendMail(o.to, o.subject, o.body, o.gmailThreadId, o.profileId);
    const sent: Outreach = { ...o, status: 'sent', sentAt: Date.now(), gmailMessageId: r.id, gmailThreadId: r.threadId, error: undefined };
    await d.put('outreach', sent);
    return sent;
  } catch (e) {
    const failed: Outreach = { ...o, status: 'failed', error: (e as Error).message };
    await d.put('outreach', failed);
    throw e;
  }
}

export const SEND_ALARM = 'outreach-send';

/** How many emails this profile may send today: the cap, lowered while the address is new. */
export function capFor(s: Settings, firstSentAt: number | undefined, now = Date.now()): number {
  if (!s.emailWarmup) return s.dailyEmailCap;
  const days = firstSentAt ? (now - firstSentAt) / 86_400_000 : 0;
  return Math.min(s.dailyEmailCap, days < 7 ? 5 : days < 14 ? 10 : s.dailyEmailCap);
}

/** Weekdays 8:00-18:00 local time: when a person would plausibly write, and when it gets read. */
export function inSendWindow(s: Settings, d = new Date()): boolean {
  return !s.emailBusinessHours || (d.getDay() >= 1 && d.getDay() <= 5 && d.getHours() >= 8 && d.getHours() < 18);
}

const setStatus = (profileId: string, note: string) => chrome.storage.local.get('sendStatus').then((g) => chrome.storage.local.set({ sendStatus: { ...((g.sendStatus as object) ?? {}), [profileId]: note } }));

/**
 * Send approved emails one at a time with a human-sized, random wait between
 * them. Called when the user presses Send and then by an alarm until the
 * approved list is empty. Returns a line describing what happens next.
 */
export async function sendApproved(): Promise<string> {
  const d = await db();
  const approved = await d.getAllFromIndex('outreach', 'status', 'approved');
  const pids = [...new Set(approved.map((o) => o.profileId))];
  if (!pids.length) {
    await chrome.alarms.clear(SEND_ALARM);
    return 'Nothing approved to send.';
  }
  const active = await getActiveProfileId();
  let note = '';
  let sentOne = false;
  for (const pid of pids) {
    const s = await getSettings(pid);
    const mine = approved.filter((o) => o.profileId === pid).sort((a, b) => a.createdAt - b.createdAt);
    let line: string;
    if (s.outreach === 'off') line = `${mine.length} waiting: outreach is off. Turn it on at the top of the Emails page to send them.`;
    else if (!inSendWindow(s)) line = `${mine.length} waiting: emails go out on weekdays between 8:00 and 18:00.`;
    else {
      const all = (await d.getAll('outreach')).filter((o) => o.profileId === pid && o.sentAt);
      const cap = capFor(s, Math.min(...all.map((o) => o.sentAt!)) || undefined);
      const today = await sentToday(pid);
      if (today >= cap) line = `${mine.length} waiting: today's limit of ${cap} is reached${cap < s.dailyEmailCap ? ' (new address, ramping up slowly)' : ''}. Sending continues tomorrow.`;
      else if (sentOne) line = `${mine.length} waiting.`;
      else {
        const o = mine[0];
        const contact = await d.get('contacts', o.contactId);
        if (!s.emailSendRisky && !o.anyway && contact && contact.emailStatus !== 'verified') {
          // An unverified address that bounces counts against the sender: hold it for the user.
          await d.put('outreach', { ...o, status: 'draft', error: `Not sent: ${o.to} could not be verified (${contact.emailStatus ?? 'unknown'}). Bounces hurt your sending address. Press "Approve anyway" to send this one, or allow unverified addresses in Settings for all of them.` });
          line = `${mine.length - 1} waiting. One held back: unverified address.`;
          sentOne = true; // move on after the usual wait
        } else {
          try {
            await sendOutreach(o.id);
            sentOne = true;
            line = mine.length > 1 ? `Sent 1, ${mine.length - 1} waiting. The next one goes in a few minutes.` : 'All approved emails are sent.';
          } catch (e) {
            const msg = (e as Error).message;
            if (/sign-in|client ID|401|cap/i.test(msg)) {
              // Not this email's fault: put it back and wait for the user.
              await d.put('outreach', { ...o, status: 'approved', error: msg });
              await setStatus(pid, `Stopped: ${msg}`);
              if (pid === active) note = `Stopped: ${msg}`;
              continue;
            }
            sentOne = true;
            line = `One failed (${msg}). ${mine.length - 1} waiting.`;
          }
        }
      }
    }
    await setStatus(pid, line);
    if (pid === active) note = line;
  }
  const left = (await d.getAllFromIndex('outreach', 'status', 'approved')).length;
  if (left) {
    const s = await getSettings();
    const lo = Math.max(1, s.emailGapMinMin);
    const hi = Math.max(lo, s.emailGapMaxMin);
    // After a send: a random human-sized gap. Otherwise (outside hours, limit reached): look again in half an hour.
    await chrome.alarms.create(SEND_ALARM, { delayInMinutes: sentOne ? lo + Math.random() * (hi - lo) : 30 });
  } else await chrome.alarms.clear(SEND_ALARM);
  return note || 'Sending started.';
}

/** Draft one follow-up for emails sent N days ago that have no reply recorded. Drafts go to the review queue. */
export async function draftFollowUps() {
  const d = await db();
  const all = await d.getAll('outreach');
  const prefs = new Map<string, Settings>();
  let n = 0;
  let auto = 0;
  for (const o of all) {
    if (o.status !== 'sent' || o.step !== 0) continue;
    if (!prefs.has(o.profileId)) prefs.set(o.profileId, await getSettings(o.profileId));
    const s = prefs.get(o.profileId)!;
    const wait = s.followUpDays;
    if (s.outreach === 'off' || !wait || (o.sentAt ?? Infinity) > Date.now() - wait * 86_400_000) continue;
    const thread = all.filter((x) => x.contactId === o.contactId);
    if (thread.some((x) => x.step > 0 || x.status === 'replied')) continue;
    const job = await d.get('jobs', o.jobId);
    if (!job || ['rejected', 'interview', 'offer'].includes(job.status)) continue;
    try {
      await draftFor(o.jobId, o.contactId, 1, sendsByItself(s));
      n++;
      if (sendsByItself(s)) auto++;
    } catch (e) {
      await logEvent('warn', `Follow-up draft failed: ${(e as Error).message}`, o.jobId);
    }
  }
  if (n) await logEvent('info', `Drafted ${n} follow-up email(s)${auto ? `, ${auto} sent by autopilot` : ' for review'}`);
  if (auto) await sendApproved();
  return n;
}
