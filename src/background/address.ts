import { addressProblem, mailDomain, receives, type Receives } from '../shared/address';

const KEY = 'mx:seen';
const KEEP = 7 * 86_400_000;
const DNS = 'https://dns.google/resolve';

type Seen = Record<string, { at: number; v: Receives }>;

async function dns(name: string, type: 'MX' | 'A'): Promise<unknown> {
  const r = await fetch(`${DNS}?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(8000) });
  return r.ok ? r.json() : null;
}

/** Does this domain take email? Asked once a week per domain; only the domain's name is sent, never an address. */
export async function domainReceives(domain: string): Promise<Receives> {
  const seen = ((await chrome.storage.local.get(KEY))[KEY] ?? {}) as Seen;
  const now = Date.now();
  const hit = seen[domain];
  if (hit && now - hit.at < KEEP) return hit.v;
  let v: Receives = 'unknown';
  try {
    const mx = await dns(domain, 'MX');
    v = receives(mx);
    if (v === 'unknown' && mx) v = receives(mx, await dns(domain, 'A'));
  } catch {
    // No answer is not a "no": the email is not stopped by it.
  }
  // Only a clear answer is remembered, so a failed lookup is tried again next time.
  if (v !== 'unknown') {
    const fresh = Object.fromEntries(Object.entries({ ...seen, [domain]: { at: now, v } }).filter(([, x]) => now - x.at < KEEP).slice(-800));
    await chrome.storage.local.set({ [KEY]: fresh });
  }
  return v;
}

/** Why no email can reach this address, or nothing when one can as far as Sobot can tell without sending. */
export async function unreachable(email: string): Promise<string | undefined> {
  const bad = addressProblem(email);
  if (bad) return bad;
  const domain = mailDomain(email);
  return (await domainReceives(domain)) === 'no' ? `${domain} has no mail server, so nothing sent there can arrive` : undefined;
}
