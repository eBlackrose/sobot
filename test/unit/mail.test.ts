import { describe, expect, it } from 'vitest';
import { aboutCompany, companyDomain, followUpDue, jobMailKind, mailKind, verdict, type Mail, type Seen } from '../../src/shared/mail';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 5, 15); // the first email went out here
let n = 0;
const mail = (p: Partial<Mail>): Mail => ({ id: `x${++n}`, at: T0 + DAY, from: 'Grace Hopper <grace@young.example>', subject: 'Re: Full Stack Engineer', snippet: '', mine: false, headers: {}, ...p });
const sent = mail({ id: 'm1', at: T0, mine: true, from: 'Ada <ada@example.com>' });
const seen = (p: Partial<Seen>): Seen => ({ thread: [sent], fromContact: [], fromCompany: [], sentIds: ['m1'], contactEmail: 'grace@young.example', firstSentAt: T0, ...p });

describe('what an email is', () => {
  it('tells a person from a bounce and from an automatic reply', () => {
    expect(mailKind(mail({ snippet: 'Thanks, happy to chat.' }))).toBe('person');
    expect(mailKind(sent)).toBe('mine');
    expect(mailKind(mail({ from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', subject: 'Delivery Status Notification (Failure)' }))).toBe('bounce');
    expect(mailKind(mail({ subject: 'Undeliverable: Full Stack Engineer' }))).toBe('bounce');
    expect(mailKind(mail({ headers: { 'x-failed-recipients': 'grace@young.example' } }))).toBe('bounce');
    expect(mailKind(mail({ headers: { 'auto-submitted': 'auto-replied' } }))).toBe('auto');
    expect(mailKind(mail({ subject: 'Automatic reply: Full Stack Engineer' }))).toBe('auto');
    expect(mailKind(mail({ subject: 'Out of office' }))).toBe('auto');
    expect(mailKind(mail({ snippet: 'I am on parental leave until March and have limited access to email.' }))).toBe('auto');
    // "Auto-Submitted: no" is how some servers mark ordinary mail.
    expect(mailKind(mail({ headers: { 'auto-submitted': 'no' } }))).toBe('person');
  });
  it('knows a company domain from a personal mailbox', () => {
    expect(companyDomain('grace@young.example')).toBe('young.example');
    expect(companyDomain('grace@gmail.com')).toBe('');
  });
});

describe('what the inbox means for a follow-up', () => {
  it('follows up only when nobody answered', () => {
    expect(verdict(seen({}))).toEqual({ state: 'quiet' });
  });
  it('never follows up after a person answered, in the conversation or outside it', () => {
    expect(verdict(seen({ thread: [sent, mail({ snippet: 'Sure, send times.' })] })).state).toBe('replied');
    expect(verdict(seen({ fromContact: [mail({ subject: 'Your application', threadId: 'other' })] })).state).toBe('replied');
    // Forwarded inside the company and answered by someone else, in the same conversation.
    expect(verdict(seen({ thread: [sent, mail({ from: 'Sam <sam@young.example>' })] })).state).toBe('replied');
  });
  it('remembers "please stop" so the person is never written to again', () => {
    const v = verdict(seen({ thread: [sent, mail({ snippet: 'Not interested, please remove me from your list.' })] }));
    expect(v).toMatchObject({ state: 'replied', optOut: true });
    expect(verdict(seen({ thread: [sent, mail({ snippet: 'Happy to talk next week.' })] }))).toMatchObject({ optOut: false });
  });
  it('stops for good when the address bounced, even if an auto-reply is there too', () => {
    const v = verdict(seen({ thread: [sent, mail({ from: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification (Failure)' }), mail({ subject: 'Out of office' })] }));
    expect(v.state).toBe('bounced');
  });
  it('tells an email the mail service held back as suspicious from an address that does not exist', () => {
    const daemon = 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>';
    const held = mail({ from: daemon, subject: 'Delivery Status Notification (Failure)', snippet: "Message not delivered Your message to grace@young.example appears suspicious and wasn't delivered. Message blocked" });
    const gone = mail({ from: daemon, subject: 'Delivery Status Notification (Failure)', snippet: "Address not found Your message wasn't delivered to grace@young.example because the address couldn't be found." });
    expect(verdict(seen({ thread: [sent, held] }))).toEqual({ state: 'bounced', at: held.at, blocked: true });
    expect(verdict(seen({ thread: [sent, gone] }))).toEqual({ state: 'bounced', at: gone.at });
    // Both: the address is the surer sign.
    expect(verdict(seen({ thread: [sent, held, gone] }))).not.toHaveProperty('blocked');
    // A person who writes "blocked" is a person.
    expect(verdict(seen({ thread: [sent, mail({ snippet: 'Sorry, my calendar was blocked last week.' })] })).state).toBe('replied');
  });
  it('waits when the only answer is an automatic one, and counts the days from it', () => {
    const v = verdict(seen({ thread: [sent, mail({ subject: 'Automatic reply: away until Monday', at: T0 + 2 * DAY })] }));
    expect(v).toEqual({ state: 'away', at: T0 + 2 * DAY });
    expect(followUpDue(T0, 5, T0 + 6 * DAY, T0 + 2 * DAY)).toBe('wait');
    expect(followUpDue(T0, 5, T0 + 7 * DAY, T0 + 2 * DAY)).toBe('due');
  });
  it('leaves the conversation alone once you wrote in it yourself', () => {
    const v = verdict(seen({ thread: [sent, mail({ id: 'by-hand', mine: true, at: T0 + DAY })] }));
    expect(v.state).toBe('yours');
    // Sobot's own follow-up in the thread is not "you".
    expect(verdict(seen({ thread: [sent, mail({ id: 'm2', mine: true })], sentIds: ['m1', 'm2'] })).state).toBe('quiet');
  });
  it('asks first when somebody else at the company wrote, but ignores machines', () => {
    expect(verdict(seen({ fromCompany: [mail({ from: 'Sam Recruiter <sam@young.example>', subject: 'Intro call?' })] }))).toMatchObject({ state: 'company', from: 'sam@young.example' });
    expect(verdict(seen({ fromCompany: [mail({ from: 'Young Co <no-reply@young.example>', subject: 'We received your application' })] })).state).toBe('quiet');
    expect(verdict(seen({ fromCompany: [mail({ from: 'Young Co <newsletter@young.example>' })] })).state).toBe('quiet');
  });
  it('ignores mail from before the first email', () => {
    expect(verdict(seen({ fromContact: [mail({ at: T0 - 3 * DAY })] })).state).toBe('quiet');
  });
  it('is due after the waiting days, and never weeks late', () => {
    expect(followUpDue(T0, 5, T0 + 4 * DAY)).toBe('wait');
    expect(followUpDue(T0, 5, T0 + 5 * DAY)).toBe('due');
    expect(followUpDue(T0, 5, T0 + 27 * DAY)).toBe('late');
    expect(followUpDue(T0, 0, T0 + 9 * DAY)).toBe('off');
    expect(followUpDue(undefined, 5, T0)).toBe('off');
  });
});

describe('emails about an application', () => {
  it('reads only clear wording as a no or as an invitation', () => {
    expect(jobMailKind(mail({ subject: 'Your application to Young Co', snippet: 'Unfortunately we have decided to move forward with other candidates.' }))).toBe('rejected');
    expect(jobMailKind(mail({ snippet: 'We will not be moving forward with your application at this time.' }))).toBe('rejected');
    expect(jobMailKind(mail({ snippet: 'We would love to chat. Could you share your availability this week?' }))).toBe('interview');
    expect(jobMailKind(mail({ snippet: 'Book a time here: https://calendly.com/sam/30min' }))).toBe('interview');
    // A receipt that mentions interviews in passing is neither.
    expect(jobMailKind(mail({ snippet: 'Thank you for applying. If your profile fits we will schedule a call.' }))).toBeUndefined();
    expect(jobMailKind(mail({ snippet: 'Thanks for your interest in Young Co!' }))).toBeUndefined();
    expect(jobMailKind(mail({ from: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification (Failure)', snippet: 'not selected' }))).toBeUndefined();
  });
  it('matches an email to a company by sender name, subject or domain, as whole words', () => {
    expect(aboutCompany(mail({ from: 'Young Co Hiring <no-reply@ats.example>' }), 'Young Co')).toBe(true);
    expect(aboutCompany(mail({ from: 'ATS <no-reply@ats.example>', subject: 'Update on your application to Young, Inc.' }), 'Young Inc')).toBe(true);
    expect(aboutCompany(mail({ from: 'x <x@young.example>', subject: 'hi' }), 'Other', 'young.example')).toBe(true);
    expect(aboutCompany(mail({ from: 'Youngster Weekly <news@ats.example>', subject: 'Top stories' }), 'Young Co')).toBe(false);
  });
});
