/**
 * Reading the inbox: what an email is, and what it means for a follow-up.
 * Everything here is a decision on plain data, so each case has a unit test.
 * The rule behind all of it: when in doubt, do not send.
 */

/** One email, as far as Sobot looks at it: who, when, the subject and Gmail's short preview. Never the full text. */
export interface Mail {
  id: string;
  threadId?: string;
  at: number;
  /** The raw From header, e.g. `Grace Hopper <grace@example.com>`. */
  from: string;
  subject: string;
  snippet: string;
  /** Sent from this mailbox. */
  mine: boolean;
  /** Header names in lower case. */
  headers: Record<string, string>;
}

export type MailKind = 'mine' | 'bounce' | 'auto' | 'person';

export const address = (from: string) => (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
const local = (from: string) => address(from).split('@')[0] ?? '';
const domainOf = (from: string) => address(from).split('@')[1] ?? '';

const BOUNCE_FROM = /^(mailer-daemon|postmaster)\b/;
const BOUNCE_SUBJECT = /delivery status notification|undeliver|delivery (has )?fail|returned mail|failure notice|address not found|message not delivered|could ?n[o']t be delivered/i;
const AUTO_SUBJECT = /^\s*(re:\s*)?(auto(matic)?[- ]?(reply|response)|out of (the )?office|ooo\b|away from|on (vacation|leave|holiday)|i am (away|out)|currently (away|out))/i;
const AUTO_TEXT = /\b(out of (the )?office|on (annual|parental|maternity|paternity|medical) leave|limited access to (my )?e?mail|will (be back|return) on|automatic reply|auto-?reply)\b/i;

/** The sender's own mail service refused to pass the email on: it found the message suspicious, or too many went out. Nothing is wrong with the address. */
const BLOCKED = /appears suspicious|message blocked|(has been|was) blocked|blocked (by|as) |sending limit|limit for sending|too many (messages|recipients)|unsolicited mail|likely spam/i;
export const blockedBySender = (m: Mail) => mailKind(m) === 'bounce' && BLOCKED.test(`${m.subject} ${m.snippet}`);

/** Who or what wrote this email: you, a mail server reporting a failure, an automatic reply, or a person. */
export function mailKind(m: Mail): MailKind {
  if (m.mine) return 'mine';
  const h = m.headers;
  if (BOUNCE_FROM.test(local(m.from)) || BOUNCE_SUBJECT.test(m.subject) || h['x-failed-recipients'] || /report-type=["']?delivery-status/i.test(h['content-type'] ?? '')) return 'bounce';
  const auto = (h['auto-submitted'] ?? '').toLowerCase();
  if ((auto && auto !== 'no') || h['x-autoreply'] || h['x-autorespond'] || /auto[_-]?reply/i.test(h['precedence'] ?? '') || AUTO_SUBJECT.test(m.subject) || AUTO_TEXT.test(m.snippet)) return 'auto';
  return 'person';
}

/** "Please stop writing to me", in the words people use. Such a person is never emailed again. */
const OPT_OUT = /\b(unsubscribe|remove me|take me off|stop (emailing|contacting|writing|sending|messaging)|please stop|do ?n[o']t (contact|email|write|message)|not interested|no thanks|no thank you)\b/i;

const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'ymail.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net', 'zoho.com', 'hey.com', 'fastmail.com']);

/** The company's own mail domain, or '' for a personal address: everybody shares gmail.com. */
export const companyDomain = (email: string) => {
  const d = domainOf(email);
  return d && !FREE_MAIL.has(d) ? d : '';
};

/** Senders that are machines: newsletters, receipts, "we received your application". */
const MACHINE = /^(no-?reply|do-?not-?reply|notifications?|notify|mailer|bounces?|news(letter)?|marketing|updates?|billing|invoices?|receipts?|support|help|info|hello|team|security|alerts?)\b/;

export type Verdict =
  /** Nobody answered: a follow-up is fine. */
  | { state: 'quiet' }
  /** A person answered. No follow-up, ever. */
  | { state: 'replied'; at: number; from: string; subject: string; optOut: boolean }
  /**
   * The email came back. No follow-up. Usually the address does not exist and is never used again;
   * with `blocked` it was the sender's own mail service that held the email back, and the address may be fine.
   */
  | { state: 'bounced'; at: number; blocked?: true }
  /** You wrote in this conversation yourself: it is yours now. */
  | { state: 'yours'; at: number }
  /** Somebody else at the company wrote to you. A follow-up needs your approval. */
  | { state: 'company'; at: number; from: string; subject: string }
  /** Only an automatic "I am away" answer. The follow-up waits and counts its days from then. */
  | { state: 'away'; at: number };

export interface Seen {
  /** Every message in the conversation Sobot started. */
  thread: Mail[];
  /** Other mail from the same address since the first email, in any conversation. */
  fromContact: Mail[];
  /** Other mail from the company's domain since the first email. */
  fromCompany: Mail[];
  /** Gmail ids of the messages Sobot itself sent to this person. */
  sentIds: string[];
  contactEmail: string;
  firstSentAt: number;
}

/**
 * What the inbox says about one outreach conversation. The order is the order
 * of how sure each sign is: a bounce, then a person's answer, then your own
 * hand in the conversation, then someone else at the company, then an
 * automatic reply.
 */
export function verdict(s: Seen): Verdict {
  const since = (m: Mail) => m.at >= s.firstSentAt - 60_000;
  const others = [...s.thread, ...s.fromContact].filter(since);
  const latest = (list: Mail[]) => list.reduce((a, b) => (b.at > a.at ? b : a));

  const bounces = others.filter((m) => mailKind(m) === 'bounce');
  if (bounces.length) return { state: 'bounced', at: latest(bounces).at, ...(bounces.every(blockedBySender) && { blocked: true as const }) };

  const people = others.filter((m) => mailKind(m) === 'person');
  if (people.length) {
    const m = latest(people);
    return { state: 'replied', at: m.at, from: address(m.from), subject: m.subject, optOut: people.some((p) => OPT_OUT.test(`${p.subject} ${p.snippet}`)) };
  }

  const own = s.thread.filter((m) => m.mine && !s.sentIds.includes(m.id) && since(m));
  if (own.length) return { state: 'yours', at: latest(own).at };

  const me = s.contactEmail.toLowerCase();
  const colleagues = s.fromCompany.filter((m) => since(m) && mailKind(m) === 'person' && address(m.from) !== me && !MACHINE.test(local(m.from)));
  if (colleagues.length) {
    const m = latest(colleagues);
    return { state: 'company', at: m.at, from: address(m.from), subject: m.subject };
  }

  const autos = others.filter((m) => mailKind(m) === 'auto');
  if (autos.length) return { state: 'away', at: latest(autos).at };
  return { state: 'quiet' };
}

const DAY = 86_400_000;
/** After this many extra days a "following up on my email" reads as odd, so none is sent. */
export const FOLLOW_UP_TOO_LATE_DAYS = 21;

/**
 * Whether the one follow-up is due. The days count from the first email, or
 * from an automatic "away" reply when there was one. A first email that is
 * weeks old (the computer was off, outreach was switched off) gets none.
 */
export function followUpDue(sentAt: number | undefined, days: number, now: number, awayAt?: number): 'off' | 'wait' | 'due' | 'late' {
  if (!days || !sentAt) return 'off';
  if (now > sentAt + (days + FOLLOW_UP_TOO_LATE_DAYS) * DAY) return 'late';
  return now >= Math.max(sentAt, awayAt ?? 0) + days * DAY ? 'due' : 'wait';
}

const REJECTED =
  /\b(not (be )?(moving|proceeding|going) forward|will not be (moving|proceeding)|won'?t be (moving|proceeding)|decided (not to|to (move forward|proceed|go|continue) with (other|another))|pursue other (candidates|applicants)|(other|another) candidates? (whose|who|that)|not (been )?selected|unable to offer you|position has (been|now been) filled|no longer (hiring|under consideration)|regret to inform)\b/i;
const INTERVIEW = /\b(schedule (a|an|your|some) (call|interview|time|chat|conversation)|your availability|calendly\.com|book a time|phone screen|would (like|love) to (speak|chat|talk|meet)|invite you to (a|an|the)? ?(interview|call|chat)|interview (invitation|request)|next steps? (in|of) (the|our) (process|interview))\b/i;
const RECEIPT = /\b(received your application|thank(s| you) for (applying|your (application|interest))|application (was |has been )?(received|submitted))\b/i;

/** An email about an application: a clear "no", a clear invitation to talk, or neither. Only clear wording counts. */
export function jobMailKind(m: Mail): 'rejected' | 'interview' | undefined {
  if (mailKind(m) !== 'person' && mailKind(m) !== 'auto') return undefined;
  const text = `${m.subject} ${m.snippet}`;
  if (REJECTED.test(text)) return 'rejected';
  if (INTERVIEW.test(text) && !RECEIPT.test(text)) return 'interview';
  return undefined;
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(inc|llc|ltd|corp|co|gmbh|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Whether an email is about this company: its name is in the sender's name or the subject, or it comes from its domain. */
export function aboutCompany(m: Mail, company: string, domain = ''): boolean {
  const c = plain(company);
  if (domain && domainOf(m.from) === domain.toLowerCase()) return true;
  if (c.length < 3) return false;
  const name = m.from.replace(/<[^>]*>/, '');
  return ` ${plain(name)} `.includes(` ${c} `) || ` ${plain(m.subject)} `.includes(` ${c} `);
}
