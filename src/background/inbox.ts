import { db, logEvent, patchJob } from '../shared/db';
import { aboutCompany, address, companyDomain, jobMailKind, mailKind, verdict, type Verdict } from '../shared/mail';
import { getSettings } from '../shared/settings';
import type { Outreach } from '../shared/types';
import { readThread, searchMail } from './gmail';
import { notify } from './notify';

/** How long nothing is sent after the mail service held an email back as suspicious. */
export const SEND_HOLD = 24 * 3_600_000;

/** Until when sending is paused for this profile, or 0. */
export const sendHeldUntil = async (profileId: string): Promise<number> => {
  const until = (((await chrome.storage.local.get('sendHold')).sendHold ?? {}) as Record<string, number>)[profileId] ?? 0;
  return until > Date.now() ? until : 0;
};

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/**
 * Look in the inbox for an answer to one first email. Throws when the inbox
 * cannot be read: the caller then sends nothing.
 */
export async function look(first: Outreach): Promise<Verdict> {
  if (!first.gmailThreadId || !first.sentAt) throw new Error('This email has no Gmail conversation recorded, so Sobot cannot check for an answer.');
  const d = await db();
  const mine = (await d.getAllFromIndex('outreach', 'contactId', first.contactId)).filter((o) => o.gmailMessageId);
  const after = Math.floor(first.sentAt / 1000) - 60;
  const domain = companyDomain(first.to);
  const thread = await readThread(first.gmailThreadId, first.profileId);
  const fromContact = await searchMail(`from:${first.to} after:${after}`, first.profileId);
  const fromCompany = domain ? await searchMail(`from:${domain} after:${after}`, first.profileId) : [];
  return verdict({ thread, fromContact, fromCompany, sentIds: mine.map((o) => o.gmailMessageId!), contactEmail: first.to, firstSentAt: first.sentAt });
}

/** Take waiting follow-ups for this person out of the queue, with the reason. */
async function cancelFollowUps(first: Outreach, why: string) {
  const d = await db();
  for (const o of await d.getAllFromIndex('outreach', 'contactId', first.contactId)) {
    if (o.step > 0 && (o.status === 'draft' || o.status === 'approved' || o.status === 'failed')) await d.put('outreach', { ...o, status: 'skipped', error: why });
  }
}

/** Write down what the inbox said, so the dashboard shows it and no later step has to guess. */
export async function record(first: Outreach, v: Verdict): Promise<void> {
  const d = await db();
  const cur = (await d.get('outreach', first.id)) ?? first;
  const contact = await d.get('contacts', first.contactId);
  const who = contact?.name ?? first.to;
  const job = await d.get('jobs', first.jobId);
  const base = { ...cur, checkedAt: Date.now() };
  if (v.state === 'replied') {
    if (cur.status === 'replied') return void (await d.put('outreach', base));
    await d.put('outreach', { ...base, status: 'replied', repliedAt: v.at });
    await cancelFollowUps(first, `Not sent: ${who} answered on ${day(v.at)}.`);
    if (v.optOut && contact) await d.put('contacts', { ...contact, doNotContact: true });
    await logEvent('info', `${who}${job ? ` (${job.company})` : ''} answered your email${v.optOut ? ' and asked not to be contacted. Sobot will not write to them again' : ''}: "${v.subject}"`, first.jobId);
    notify(`${who} answered`, `${job?.company ?? ''}: "${v.subject}". No follow-up will be sent. Open Gmail to reply.`);
  } else if (v.state === 'bounced' && v.blocked) {
    if (cur.stop) return void (await d.put('outreach', base));
    // Gmail held the email back itself. The address is not at fault; sending more now would make it worse.
    await d.put('outreach', { ...base, stop: `Gmail did not deliver this email on ${day(v.at)}: it found the message suspicious. The address itself may be fine. No follow-up.` });
    await cancelFollowUps(first, `Not sent: Gmail did not deliver the first email to ${first.to}.`);
    const until = Date.now() + SEND_HOLD;
    const holds = ((await chrome.storage.local.get('sendHold')).sendHold ?? {}) as Record<string, number>;
    await chrome.storage.local.set({ sendHold: { ...holds, [first.profileId]: until } });
    await logEvent('warn', `Gmail blocked your email to ${first.to} as suspicious. Sobot sends nothing for a day, so your address is not marked as a sender of spam. Sending fewer emails a day and a signature without links both help.`, first.jobId);
    notify('Gmail blocked one of your emails', 'It found the message suspicious and did not deliver it. Sobot pauses sending for a day. The Emails page says more.');
  } else if (v.state === 'bounced') {
    if (cur.stop) return void (await d.put('outreach', base));
    await d.put('outreach', { ...base, stop: `This email bounced on ${day(v.at)}: the address does not exist. No follow-up, and the address is not used again.` });
    if (contact) await d.put('contacts', { ...contact, emailStatus: 'invalid' });
    await cancelFollowUps(first, `Not sent: the first email to ${first.to} bounced.`);
    await logEvent('warn', `The email to ${first.to} bounced. The address is marked invalid and gets no more email.`, first.jobId);
  } else if (v.state === 'yours') {
    if (cur.stop) return void (await d.put('outreach', base));
    await d.put('outreach', { ...base, stop: `You wrote in this conversation yourself on ${day(v.at)}, so Sobot leaves it to you. No follow-up.` });
    await cancelFollowUps(first, `Not sent: you wrote to ${who} yourself.`);
  } else if (v.state === 'away') await d.put('outreach', { ...base, awayAt: v.at });
  else await d.put('outreach', base);
}

/** The note on a follow-up that waits for the person because someone else at the company wrote. */
export const colleagueNote = (v: Extract<Verdict, { state: 'company' }>) =>
  `Held: ${v.from} at the same company wrote to you on ${day(v.at)} ("${v.subject}"). Read that first. Press "Approve anyway" only if a follow-up to this person still makes sense.`;

const HOUR = 3_600_000;

/**
 * The regular look at the inbox: answers to outreach, and answers to
 * applications. Quietly does nothing when the inbox cannot be read; the
 * follow-up step is the one that tells the person.
 */
export async function checkInbox(force = false): Promise<string> {
  const d = await db();
  const now = Date.now();
  let answered = 0;
  let news = 0;
  const firsts = (await d.getAll('outreach'))
    .filter((o) => o.step === 0 && o.status === 'sent' && !o.stop && (o.sentAt ?? 0) > now - 45 * 24 * HOUR && (force || (o.checkedAt ?? 0) < now - 3 * HOUR))
    .sort((a, b) => (a.checkedAt ?? 0) - (b.checkedAt ?? 0))
    .slice(0, 40);
  const off = new Map<string, boolean>();
  const isOff = async (pid: string) => {
    if (!off.has(pid)) {
      const s = await getSettings(pid);
      off.set(pid, !s.googleClientId);
    }
    return off.get(pid)!;
  };
  try {
    for (const o of firsts) {
      if (await isOff(o.profileId)) continue;
      const v = await look(o);
      await record(o, v);
      if (v.state === 'replied') answered++;
    }
    const applied = (await d.getAll('jobs')).filter((j) => j.status === 'applied');
    const names = (m: { subject: string; snippet: string }, title: string) => `${m.subject} ${m.snippet}`.toLowerCase().includes(title.toLowerCase());
    const jobs = applied
      .filter((j) => (j.appliedAt ?? 0) > now - 60 * 24 * HOUR && (force || (j.mailCheckedAt ?? 0) < now - 6 * HOUR))
      .sort((a, b) => (a.mailCheckedAt ?? 0) - (b.mailCheckedAt ?? 0))
      .slice(0, 30);
    for (const j of jobs) {
      if (await isOff(j.profileId)) continue;
      const mails = (await searchMail(`"${j.company.replace(/"/g, '')}" after:${Math.floor(j.appliedAt! / 1000)} -in:sent -in:chats`, j.profileId)).filter((m) => aboutCompany(m, j.company, j.companyDomain));
      // With two applications at one company, an email that names the other role is about the other one.
      const others = applied.filter((x) => x.id !== j.id && x.profileId === j.profileId && x.company === j.company);
      const forOther = (m: (typeof mails)[number]) => !names(m, j.title) && others.some((x) => names(m, x.title));
      // The oldest clear email decides; a bounce or your own mail never does.
      const hit = mails.sort((a, b) => a.at - b.at).find((m) => mailKind(m) !== 'mine' && jobMailKind(m) && !forOther(m));
      const kind = hit && jobMailKind(hit);
      if (hit && kind) {
        const note = `Email from ${address(hit.from)} on ${day(hit.at)}: "${hit.subject}"`;
        await patchJob(j.id, { status: kind, mailCheckedAt: now }, note);
        await logEvent('info', `${j.company} / ${j.title}: ${kind === 'rejected' ? 'the company said no' : 'looks like an invitation to talk'}. ${note}`, j.id);
        if (kind === 'interview') notify(`${j.company} wants to talk`, `"${hit.subject}". Open Gmail to answer. Follow-ups for this job are stopped.`);
        news++;
      } else await patchJob(j.id, { mailCheckedAt: now });
    }
  } catch (e) {
    return (e as Error).message;
  }
  return `Inbox checked: ${answered} new answer(s) from people you wrote to, ${news} email(s) about your applications.`;
}
