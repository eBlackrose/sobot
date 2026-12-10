import { db, logEvent, sentToday } from '../shared/db';
import { getActiveProfileId, getProfile, getSettings, hasContactKey } from '../shared/settings';
import type { Outreach, Settings } from '../shared/types';
import { draftOutreach } from './ai';
import { companySite } from './research';
import { findContacts } from './contacts';
import { followUpDue, FOLLOW_UP_TOO_LATE_DAYS } from '../shared/mail';
import { NO_READ, searchMail, sendMail } from './gmail';
import { colleagueNote, look, record, sendHeldUntil } from './inbox';
import { unreachable } from './address';
import { notify } from './notify';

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
  // What colleagues at the same company were already sent, so this one is built and worded differently.
  const mates = new Set((await d.getAll('contacts')).filter((c) => c.profileId === job.profileId && c.id !== contactId && (contact.domain ? c.domain === contact.domain : c.company === contact.company)).map((c) => c.id));
  const others = step > 0 ? [] : (await d.getAll('outreach')).filter((o) => o.profileId === job.profileId && o.step === 0 && mates.has(o.contactId)).sort((a, b) => b.createdAt - a.createdAt);
  // What the company says about itself, so a first email is about their business and not only about the posting.
  const site = step > 0 ? undefined : await companySite(job).catch(() => undefined);
  const { subject, body, shape } = await draftOutreach(job, contact, profile, s, step > 0 && prior ? { subject: prior.subject, body: prior.body } : undefined, others, site);
  const o: Outreach = {
    id: uid(),
    profileId: job.profileId,
    contactId,
    jobId,
    to: contact.email,
    subject: step > 0 && prior ? `Re: ${prior.subject.replace(/^(re:\s*)+/i, '')}` : subject,
    body,
    shape,
    status: approved ? 'approved' : 'draft',
    createdAt: Date.now(),
    step,
    gmailThreadId: step > 0 ? prior?.gmailThreadId : undefined,
  };
  await d.put('outreach', o);
  return o;
}

/**
 * Drafts that only wait because they were written while Sobot was not sending by itself: approve them, for every profile
 * that sends by itself now. A draft held back for a reason (an unverified address) stays a draft for the person to decide.
 * Returns how many were approved. Sending is still the work of sendApproved, with its caps, gaps and hours.
 */
export async function approveWaiting(): Promise<number> {
  const d = await db();
  const drafts = (await d.getAllFromIndex('outreach', 'status', 'draft')).filter((o) => !o.error);
  let n = 0;
  const sends = new Map<string, boolean>();
  for (const o of drafts) {
    if (!sends.has(o.profileId)) sends.set(o.profileId, sendsByItself(await getSettings(o.profileId)));
    if (!sends.get(o.profileId)) continue;
    const tx = d.transaction('outreach', 'readwrite');
    const cur = await tx.store.get(o.id);
    if (cur?.status === 'draft' && !cur.error) {
      await tx.store.put({ ...cur, status: 'approved' });
      n++;
    }
    await tx.done;
  }
  return n;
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
      // Checked before anything is written: no AI request for an address nothing can reach.
      const bad = await unreachable(c.email);
      if (bad) {
        await d.put('contacts', { ...c, emailStatus: 'invalid' });
        await logEvent('info', `No email written to ${c.name}: ${bad}.`, jobId);
        continue;
      }
      const existing = await d.getAllFromIndex('outreach', 'contactId', c.id);
      if (existing.length) continue; // one thread per person, even across several roles
      await draftFor(jobId, c.id, 0, sendsByItself(s));
    }
    if (sendsByItself(s)) await sendApproved();
  } catch (e) {
    await logEvent('warn', `Contact search failed: ${(e as Error).message}`, jobId);
  }
}

/**
 * The last look at the inbox, right before an email leaves. An answer can
 * arrive between writing a follow-up and sending it, so the check at writing
 * time is not enough. Throws with the reason when the email must not go; the
 * row is already put where it belongs by then.
 */
async function inboxAllows(o: Outreach) {
  const d = await db();
  const all = await d.getAllFromIndex('outreach', 'contactId', o.contactId);
  if (o.step === 0) {
    // A first email to someone you already write with would read as if you did not know them.
    if (o.anyway) return;
    const known = await searchMail(`{from:${o.to} to:${o.to}}`, o.profileId, 1).catch(() => []);
    if (!known.length) return;
    const why = `Held: you already have email with ${o.to} in your mailbox. Sobot does not send an introduction to someone you are in touch with. Press "Approve anyway" if you want it sent.`;
    await d.put('outreach', { ...o, status: 'draft', error: why });
    throw new Error(why);
  }
  const first = all.find((x) => x.step === 0 && (x.status === 'sent' || x.status === 'replied'));
  const stop = async (why: string) => {
    await d.put('outreach', { ...o, status: 'skipped', error: why });
    throw new Error(why);
  };
  if (!first) return stop('Not sent: the first email to this person was never sent.');
  if (first.status === 'replied') return stop('Not sent: this person already answered.');
  if (first.stop) return stop(`Not sent: ${first.stop}`);
  const job = await d.get('jobs', o.jobId);
  if (job && ['rejected', 'interview', 'offer'].includes(job.status)) return stop(`Not sent: the job is now marked "${job.status}".`);
  // Fails when the inbox cannot be read: then nothing is sent and the email keeps waiting.
  const v = await look(first);
  await record(first, v);
  if (v.state === 'quiet') return;
  if (v.state === 'company') {
    if (o.anyway) return;
    const why = colleagueNote(v);
    await d.put('outreach', { ...o, status: 'draft', error: why });
    throw new Error(why);
  }
  if (v.state === 'away') {
    // Written again when the days after the automatic reply have passed.
    await d.delete('outreach', o.id);
    throw new Error('Not sent: an automatic "away" reply came in. The follow-up waits until they are back.');
  }
  // Answered, bounced or taken over by you: record() has already taken this follow-up out of the queue.
  throw new Error(`Not sent: ${v.state === 'replied' ? 'this person answered in the meantime' : v.state === 'bounced' ? 'the first email bounced' : 'you wrote to this person yourself'}.`);
}

export async function sendOutreach(id: string): Promise<Outreach> {
  const d = await db();
  const o = await d.get('outreach', id);
  if (!o) throw new Error('Email not found');
  if (o.status === 'sent' || o.status === 'sending') throw new Error('Already sent');
  const s = await getSettings(o.profileId);
  if ((await sentToday(o.profileId)) >= s.dailyEmailCap) throw new Error(`Daily email cap (${s.dailyEmailCap}) reached`);
  const contact = await d.get('contacts', o.contactId);
  if (contact?.doNotContact) throw new Error('Contact is marked do-not-contact');
  // The last check of the address itself: one that cannot get email is taken out for good, not tried again.
  const bad = await unreachable(o.to);
  if (bad) {
    const why = `Not sent: ${bad}.`;
    await d.put('outreach', { ...o, status: 'skipped', error: why });
    if (contact) await d.put('contacts', { ...contact, emailStatus: 'invalid' });
    throw new Error(why);
  }
  await inboxAllows(o);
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
    else if (await sendHeldUntil(pid))
      line = `${mine.length} waiting: Gmail blocked one of your emails as suspicious, so nothing is sent until ${new Date(await sendHeldUntil(pid)).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. Sending fewer a day helps.`;
    else if (!inSendWindow(s)) line = `${mine.length} waiting: emails go out on weekdays between 8:00 and 18:00.`;
    else {
      const all = (await d.getAll('outreach')).filter((o) => o.profileId === pid && o.sentAt);
      const cap = capFor(s, Math.min(...all.map((o) => o.sentAt!)) || undefined);
      const today = await sentToday(pid);
      if (today >= cap) line = `${mine.length} waiting: today's limit of ${cap} is reached${cap < s.dailyEmailCap ? ' (new address, ramping up slowly)' : ''}. Sending continues tomorrow.`;
      else if (sentOne) line = `${mine.length} waiting.`;
      else {
        // A follow-up that waits for the inbox to be readable does not hold up first emails.
        const o = mine.find((x) => !(x.step > 0 && /read your inbox/.test(x.error ?? ''))) ?? mine[0];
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
            if (/sign-in|client ID|401|cap|read your inbox/i.test(msg)) {
              // Not this email's fault: put it back and wait for the user.
              await d.put('outreach', { ...o, status: 'approved', error: msg });
              await setStatus(pid, `Stopped: ${msg}`);
              if (pid === active) note = `Stopped: ${msg}`;
              continue;
            }
            sentOne = true;
            line = /^(Not sent|Held):/.test(msg) ? `${msg} ${mine.length - 1} waiting.` : `One failed (${msg}). ${mine.length - 1} waiting.`;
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

/**
 * Write the one follow-up for first emails that are old enough and that
 * nobody answered. The inbox is read for each of them first; when it cannot
 * be read, no follow-up is written at all and the person is told why.
 */
export async function draftFollowUps() {
  const d = await db();
  const all = await d.getAll('outreach');
  const prefs = new Map<string, Settings>();
  const blind = new Set<string>();
  let n = 0;
  let auto = 0;
  for (const o of all) {
    if (o.status !== 'sent' || o.step !== 0 || o.stop || blind.has(o.profileId)) continue;
    if (!prefs.has(o.profileId)) prefs.set(o.profileId, await getSettings(o.profileId));
    const s = prefs.get(o.profileId)!;
    if (s.outreach === 'off') continue;
    const thread = all.filter((x) => x.contactId === o.contactId);
    if (thread.some((x) => x.step > 0 || x.status === 'replied')) continue;
    const due = followUpDue(o.sentAt, s.followUpDays, Date.now(), o.awayAt);
    if (due === 'late') {
      await d.put('outreach', { ...o, stop: `No follow-up: the first email is more than ${s.followUpDays + FOLLOW_UP_TOO_LATE_DAYS} days old, and a reminder this late reads as odd.` });
      continue;
    }
    if (due !== 'due') continue;
    const [job, contact] = await Promise.all([d.get('jobs', o.jobId), d.get('contacts', o.contactId)]);
    if (!job || ['rejected', 'interview', 'offer'].includes(job.status)) continue;
    if (!contact || contact.doNotContact || contact.emailStatus === 'invalid') continue;
    try {
      const v = await look(o);
      await record(o, v);
      if (v.state !== 'quiet' && v.state !== 'company') continue;
      // Someone else at the company wrote: the follow-up is written but waits for the person, whatever the mode.
      const held = v.state === 'company';
      const f = await draftFor(o.jobId, o.contactId, 1, !held && sendsByItself(s));
      if (held) await d.put('outreach', { ...f, error: colleagueNote(v) });
      n++;
      if (!held && sendsByItself(s)) auto++;
    } catch (e) {
      const msg = (e as Error).message;
      if (/read your inbox/.test(msg)) {
        // Without the inbox nobody knows who answered: every follow-up of this profile waits.
        blind.add(o.profileId);
        await setStatus(o.profileId, `Follow-ups are waiting. ${msg}`);
        await logEvent('warn', `Follow-ups are waiting. ${msg}`);
        notify('Follow-ups are waiting', msg === NO_READ ? 'Sobot cannot read your inbox, so it cannot see who answered. Open Emails in the dashboard and press Connect Gmail.' : msg);
      } else await logEvent('warn', `Follow-up not written: ${msg}`, o.jobId);
    }
  }
  if (n) await logEvent('info', `Drafted ${n} follow-up email(s)${auto ? `, ${auto} sent by autopilot` : ' for review'}`);
  if (auto) await sendApproved();
  return n;
}
