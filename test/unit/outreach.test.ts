// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { contactoutEmail, liSlug, rocketreachEmail, titleRank } from '../../src/background/contacts';
import { buildMime } from '../../src/background/gmail';
import { capFor, inSendWindow } from '../../src/background/outreach';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

describe('misc', () => {
  it('ranks contact titles by the configured priority', () => {
    const wanted = ['CTO', 'Founder', 'Engineering Manager'];
    expect(titleRank('CTO & Co-founder', wanted)).toBe(0);
    expect(titleRank('Director of Customer Success', wanted)).toBeGreaterThan(titleRank('Engineering Manager, Platform', wanted));
    expect(titleRank('Doctor', wanted)).toBe(500);
  });
  it('picks a work email from a RocketReach profile, never a personal or invalid one', () => {
    const emails = [
      { email: 'me@gmail.com', type: 'personal', smtp_valid: 'valid' },
      { email: 'old@acme.com', type: 'professional', smtp_valid: 'invalid' },
      { email: 'jo@acme.com', type: 'professional', smtp_valid: 'accept-all' },
      { email: 'jo.d@acme.com', type: 'professional', smtp_valid: 'valid' },
    ];
    expect(rocketreachEmail({ emails })).toEqual({ email: 'jo.d@acme.com', status: 'verified' });
    expect(rocketreachEmail({ emails, recommended_professional_email: 'jo@acme.com' })).toEqual({ email: 'jo@acme.com', status: 'risky' });
    expect(rocketreachEmail({ emails: emails.slice(0, 2) })).toBeUndefined();
    expect(rocketreachEmail({ emails: [], current_work_email: 'x@acme.com' })).toEqual({ email: 'x@acme.com', status: 'unknown' });
  });
  it('reads ContactOut work emails and matches LinkedIn profiles across providers', () => {
    expect(contactoutEmail({ work_email: ['a@acme.com', 'b@acme.com'], work_email_status: { 'b@acme.com': 'Verified' } })).toEqual({ email: 'b@acme.com', status: 'verified' });
    expect(contactoutEmail({ work_emails: ['a@acme.com'], personal_emails: ['x@gmail.com'] })).toEqual({ email: 'a@acme.com', status: 'unknown' });
    expect(contactoutEmail({ personal_email: ['x@gmail.com'] })).toBeUndefined();
    expect(contactoutEmail([])).toBeUndefined();
    expect(liSlug('https://www.linkedin.com/in/Jo-Doe/')).toBe(liSlug('linkedin.com/in/jo-doe?trk=x'));
  });
  it('builds a mime message and rejects header injection', () => {
    const m = buildMime('a@b.co', 'héllo', 'line1\nline2');
    expect(m).toContain('Subject: =?UTF-8?B?');
    expect(() => buildMime('a@b.co\r\nBcc: x@y.z', 's', 'b')).toThrow();
  });
});

describe('careful email sending', () => {
  const s = { ...DEFAULT_SETTINGS, dailyEmailCap: 15 };
  const day = 86_400_000;
  it('ramps a new address up slowly', () => {
    const now = Date.UTC(2026, 5, 1);
    expect(capFor(s, undefined, now)).toBe(5);
    expect(capFor(s, now - 3 * day, now)).toBe(5);
    expect(capFor(s, now - 8 * day, now)).toBe(10);
    expect(capFor(s, now - 20 * day, now)).toBe(15);
    expect(capFor({ ...s, dailyEmailCap: 4 }, now - 20 * day, now)).toBe(4);
    expect(capFor({ ...s, emailWarmup: false }, undefined, now)).toBe(15);
  });
  it('sends only in weekday business hours unless switched off', () => {
    expect(inSendWindow(s, new Date(2026, 5, 3, 10, 0))).toBe(true); // Wednesday morning
    expect(inSendWindow(s, new Date(2026, 5, 3, 19, 0))).toBe(false);
    expect(inSendWindow(s, new Date(2026, 5, 6, 10, 0))).toBe(false); // Saturday
    expect(inSendWindow({ ...s, emailBusinessHours: false }, new Date(2026, 5, 6, 23, 0))).toBe(true);
  });
});
