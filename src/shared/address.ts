/**
 * Is this an address an email can reach? Checked before anything is written
 * or sent: an email that bounces counts against the sender's own address.
 * Everything here is a decision on plain data.
 */

const SHAPE = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]{1,64}@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i;
const PLACEHOLDER = /(^|\.)(example\.(com|org|net)|test\.com|domain\.com|email\.com|company\.com|yourcompany\.com|localhost)$|\.(example|test|invalid|local|localhost)$/i;
const NOBODY = /^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?|abuse|unsubscribe)([._+-]|$)/i;
/** Misspelt mailbox providers: the letter would go to a stranger or nowhere. */
const TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'gnail.com': 'gmail.com', 'gmaill.com': 'gmail.com',
  'hotmial.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmail.con': 'hotmail.com', 'outlok.com': 'outlook.com', 'outloo.com': 'outlook.com', 'outlook.con': 'outlook.com',
  'yahooo.com': 'yahoo.com', 'yaho.com': 'yahoo.com', 'yahoo.con': 'yahoo.com', 'icloud.con': 'icloud.com', 'iclod.com': 'icloud.com',
};

export const mailDomain = (email: string) => email.trim().toLowerCase().split('@')[1] ?? '';

/** What is wrong with this address, in words for the person, or nothing when it looks like one that can get email. */
export function addressProblem(email: string): string | undefined {
  const e = email.trim();
  if (!e) return 'there is no address';
  const [local, domain] = [e.slice(0, e.lastIndexOf('@')), mailDomain(e)];
  if (!SHAPE.test(e) || local.startsWith('.') || local.endsWith('.') || e.includes('..')) return `"${e}" is not written like an email address`;
  if (PLACEHOLDER.test(domain)) return `${e} is a placeholder, not a real address`;
  if (TYPOS[domain]) return `${domain} looks like a typing mistake for ${TYPOS[domain]}`;
  if (NOBODY.test(local)) return `nobody reads ${e}`;
  return undefined;
}

export type Receives = 'yes' | 'no' | 'unknown';

interface DnsAnswer {
  Status?: number;
  Answer?: { type?: number; data?: string }[];
}

/**
 * Does the domain take email? Read from the public answer of a DNS service
 * to "which mail servers does this domain have" (`mx`) and, when it names
 * none, to "does the domain exist at all" (`a`). "no" only when that is
 * certain: an answer that cannot be read is "unknown", and unknown never
 * stops an email.
 */
export function receives(mx: unknown, a?: unknown): Receives {
  const m = mx as DnsAnswer | null;
  if (!m || typeof m !== 'object' || typeof m.Status !== 'number') return 'unknown';
  if (m.Status === 3) return 'no'; // the domain does not exist
  if (m.Status !== 0) return 'unknown';
  const servers = (m.Answer ?? []).filter((x) => x?.type === 15 && typeof x.data === 'string').map((x) => x.data!.trim().split(/\s+/).pop() ?? '');
  if (servers.length) return servers.every((h) => h === '.' || h === '') ? 'no' : 'yes'; // "." alone: the domain says it takes no email
  // No mail server named: email then goes to the domain's own address, if it has one.
  const d = a as DnsAnswer | null;
  if (!d || typeof d !== 'object' || typeof d.Status !== 'number') return 'unknown';
  if (d.Status === 3) return 'no';
  if (d.Status !== 0) return 'unknown';
  return (d.Answer ?? []).some((x) => x?.type === 1 || x?.type === 28) ? 'unknown' : 'no';
}
