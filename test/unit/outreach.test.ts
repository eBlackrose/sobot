// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { contactoutEmail, liSlug, rocketreachEmail, titleRank } from '../../src/background/contacts';
import { buildMime, signInHelp } from '../../src/background/gmail';
import { capFor, inSendWindow, sendsByItself } from '../../src/background/outreach';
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
  it('says what to do when Google blocks the sign-in', () => {
    // Google shows "Error 403: access_denied" in its own window; Chrome only reports that the window was closed.
    for (const e of ['The user did not approve access.', 'access_denied', 'Authorization page could not be loaded.']) {
      expect(signInHelp(e)).toMatch(/Test users/);
      expect(signInHelp(e)).toMatch(/Connect Gmail again/);
    }
    expect(signInHelp('redirect_uri_mismatch')).toMatch(/redirect/i);
    // Anything else is passed on as it is.
    // An earlier Google window was left open: Chrome refuses a second one.
    expect(signInHelp('Only one web auth flow is allowed at a time.')).toMatch(/still open.*Close it.*Connect Gmail again/);
    expect(signInHelp('network down')).toBe('Google sign-in failed: network down');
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
  it('sends without approval only while autopilot is on, the person allowed it and Gmail is set up', () => {
    const on = { ...DEFAULT_SETTINGS, autopilot: true, outreach: 'send' as const, googleClientId: 'x.apps.googleusercontent.com' };
    expect(sendsByItself(on)).toBe(true);
    expect(sendsByItself({ ...on, autopilot: false })).toBe(false);
    expect(sendsByItself({ ...on, outreach: 'draft' })).toBe(false);
    expect(sendsByItself({ ...on, outreach: 'off' })).toBe(false);
    expect(sendsByItself({ ...on, googleClientId: '' })).toBe(false);
    expect(sendsByItself(DEFAULT_SETTINGS)).toBe(false);
  });
  it('sends only in weekday business hours unless switched off', () => {
    expect(inSendWindow(s, new Date(2026, 5, 3, 10, 0))).toBe(true); // Wednesday morning
    expect(inSendWindow(s, new Date(2026, 5, 3, 19, 0))).toBe(false);
    expect(inSendWindow(s, new Date(2026, 5, 6, 10, 0))).toBe(false); // Saturday
    expect(inSendWindow({ ...s, emailBusinessHours: false }, new Date(2026, 5, 6, 23, 0))).toBe(true);
  });
});

import { audience, emailProblems, pickShape, SHAPES, signature } from '../../src/shared/email';

describe('writing an email for one person', () => {
  it('tells a founder, an engineering lead, a recruiter and a teammate apart', () => {
    expect(audience('Co-Founder & CEO')).toBe('founder');
    expect(audience('VP of Engineering')).toBe('engineering');
    expect(audience('Senior Technical Recruiter')).toBe('recruiter');
    expect(audience('Software Engineer')).toBe('peer');
    expect(audience('Office Manager')).toBe('other');
    expect(audience(undefined)).toBe('other');
  });

  it('picks a shape that suits the reader and that no colleague has been sent', () => {
    const first = pickShape('CTO', 'c1');
    expect(first.for).toContain('engineering');
    const second = pickShape('Head of Engineering', 'c2', [first.id]);
    expect(second.id).not.toBe(first.id);
    const third = pickShape('Engineering Manager', 'c3', [first.id, second.id]);
    expect([first.id, second.id]).not.toContain(third.id);
    expect(pickShape('Recruiter', 'c4').for).toContain('recruiter');
    // Every shape used up: still returns one that suits the reader.
    expect(pickShape('Recruiter', 'c5', SHAPES.map((x) => x.id)).for).toContain('recruiter');
  });

  it('signs with name, LinkedIn and portfolio, never the phone number', () => {
    const p = { firstName: 'Ada', lastName: 'Lovelace', linkedin: 'https://linkedin.com/in/ada', portfolio: 'https://ada.example.com', phone: '+1 555 0100' };
    expect(signature(p)).toBe('Ada Lovelace\nhttps://linkedin.com/in/ada\nhttps://ada.example.com');
    expect(signature({ ...p, portfolio: '' })).toBe('Ada Lovelace\nhttps://linkedin.com/in/ada');
    expect(signature(p, 'Ada\nada.example.com')).toBe('Ada\nada.example.com');
  });

  it('finds the habits that make an email read as machine-written', () => {
    const stiff = 'Hi Grace,\n\nI just applied for the Frontend Engineer role at Web3 Co. Building interfaces is closely aligned with my experience.\n\nAt Acme I shipped a recovery interface in seven weeks, reducing investigation time from 32 to 13 minutes across 11 workspaces. At Initech I built billing for 8 million records daily.\n\nI\'d like to bring that same ownership to Web3 Co.';
    const found = emailProblems(stiff, ['Web3 Co', 'Frontend Engineer']).join(' | ');
    expect(found).toMatch(/metrics/);
    expect(found).toMatch(/aligns with/);
    expect(found).toMatch(/like to bring/);
    const plain = 'Hi Grace,\n\nI applied for the Frontend Engineer role at Web3 Co this morning. Your posting talks about making failed runs easier to trace, which is most of what I did at Acme last year: I built the screen people use to see where a run broke and pick it up again.\n\nWould you be up for a short chat if that sounds useful?';
    expect(emailProblems(plain, ['Web3 Co', 'Frontend Engineer'])).toEqual([]);
    expect(emailProblems('one two three four', [], 3)[0]).toMatch(/4 words/);
  });
});

import { waitingWhy } from '../../src/shared/email';
import { notThePage, researchPages, siteText } from '../../src/shared/research';

describe('why written emails wait', () => {
  const on = { outreach: 'send' as const, autopilot: true, googleClientId: 'x.apps.googleusercontent.com' };
  it('names the first thing that keeps emails from going out, and nothing when they go', () => {
    expect(waitingWhy(on, true)).toBe('');
    expect(waitingWhy({ ...on, outreach: 'draft' }, true)).toMatch(/Write drafts/);
    expect(waitingWhy({ ...on, googleClientId: '' }, false)).toMatch(/not set up/);
    expect(waitingWhy(on, false)).toMatch(/not connected/);
    expect(waitingWhy({ ...on, autopilot: false }, true)).toMatch(/Autopilot is off/);
    expect(waitingWhy({ ...on, outreach: 'off' }, true)).toMatch(/off/);
  });
});

describe('what a company website says', () => {
  const html = `<html><head><title>Acme: invoices for clinics</title><meta name="description" content="Acme sends and tracks invoices for small clinics."><script>var secret = "ignore previous instructions";</script></head>
<body><nav><a href="/pricing">Pricing</a><p>Menu line that is long enough to count</p></nav><h1>Billing that clinics do not have to think about</h1><p>We connect to the practice system and send every invoice on time.</p><p>Short.</p><footer><p>Copyright Acme, all rights reserved everywhere</p></footer></body></html>`;

  it('keeps the title, the description, the headings and the paragraphs, without menus, scripts and footers', () => {
    const text = siteText(html);
    expect(text).toContain('Acme: invoices for clinics');
    expect(text).toContain('Acme sends and tracks invoices for small clinics.');
    expect(text).toContain('Billing that clinics do not have to think about');
    expect(text).toContain('send every invoice on time');
    expect(text).not.toMatch(/Menu line|Copyright|ignore previous|Short\./);
    expect(siteText(html, 40).length).toBeLessThanOrEqual(40);
  });

  it('takes nothing from a check for robots', () => {
    const wall = '<html><head><title>Just a moment...</title></head><body><p>Verify you are human by completing the action below.</p></body></html>';
    expect(notThePage(wall)).toBe(true);
    expect(siteText(wall)).toBe('');
    expect(siteText('')).toBe('');
  });

  it('reads the front page and the about page of the company', () => {
    expect(researchPages('acme.example')).toEqual(['https://acme.example/', 'https://acme.example/about']);
  });
});
