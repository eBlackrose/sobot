/**
 * Company logos. A job source that gives a picture is taken at its word; for the rest, the company's own website is
 * looked for in the text of its posting, and the dashboard shows that site's icon. Nothing is asked of anybody here.
 */

import { parseAtsUrl } from './ats';
import type { Job } from './types';

/** A picture address a job source gave: kept only when it is a plain https address. */
export function logoUrl(v: unknown): string | undefined {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!/^https:\/\/[^\s"'<>]+$/i.test(s) || s.length > 500) return undefined;
  return s;
}

const LEGAL = /[,.]?\s+(inc|llc|ltd|limited|gmbh|corp|corporation|co|plc|ag|sa|bv|pty|pbc)\.?$/i;
/** A name as one word: "Acme Labs, Inc." -> "acmelabs". */
export const nameKey = (name: string) => name.trim().replace(LEGAL, '').toLowerCase().replace(/[^a-z0-9]/g, '');
// What companies put around their name in a web address, and after it in their own name.
const FRONT = /^(get|try|use|join|go|with|hello|hey|meet|team|we|my|the)(?=[a-z0-9]{3})/;
const BACK = /(hq|app|labs?|ai|io|tech|technologies|software|systems|health|team|inc|co|group|global|works)$/;
// Endings that look like a web address in a posting but are files and languages.
const NOT_TLD = /^(js|ts|tsx|jsx|py|rs|rb|sh|md|pdf|doc|docx|json|yml|yaml|png|jpg|jpeg|gif|svg|html|htm|css|txt|csv|zip|exe|sql|xml|php|asp|aspx|cpp|kt|swift)$/;
const TWO_PART = /^(co|com|org|net|ac|gov|edu)$/;
const HOST = /(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,12}(?![a-z0-9-])/gi;

/**
 * The company's website, when its own posting names it: a web or mail address in the text whose name is the company's
 * name ("Acme" and acme.com, getacme.com, careers@acme.io; "Acme AI" and acme.ai). Any other address in a posting
 * belongs to somebody else (a tool, a customer, the job site), so nothing is guessed from it.
 */
export function siteGuess(company: string, text: string | undefined): string | undefined {
  const key = nameKey(company);
  if (key.length < 3 || !text) return undefined;
  const keys = new Set([key, key.replace(BACK, '')].filter((k) => k.length >= 3));
  for (const m of text.slice(0, 30_000).matchAll(HOST)) {
    const parts = m[0].toLowerCase().split('.');
    const tld = parts[parts.length - 1];
    if (NOT_TLD.test(tld)) continue;
    // "acme.co.uk": the name is one step further left.
    const at = parts.length >= 3 && tld.length === 2 && TWO_PART.test(parts[parts.length - 2]) ? parts.length - 3 : parts.length - 2;
    const label = parts[at].replace(/-/g, '');
    const names = [label, label + parts.slice(at + 1).join(''), label.replace(FRONT, ''), label.replace(BACK, '')];
    if (names.some((n) => keys.has(n))) return parts.slice(at).join('.');
  }
  return undefined;
}

/** The company's own job board page, for the systems whose page shows the company's logo in a way a program can read. */
export function logoPage(j: Pick<Job, 'applyUrl' | 'url'>): string | undefined {
  for (const link of [j.applyUrl, j.url]) {
    const ref = link ? parseAtsUrl(link) : undefined;
    if (!ref?.token || !/^[\w.-]{1,80}$/.test(ref.token)) continue;
    if (ref.ats === 'greenhouse') return `https://job-boards.greenhouse.io/${ref.token}`;
    if (ref.ats === 'lever') return `https://jobs.${ref.eu ? 'eu.' : ''}lever.co/${ref.token}`;
    if (ref.ats === 'ashby') return `https://jobs.ashbyhq.com/${ref.token}`;
    if (ref.ats === 'smartrecruiters') return `https://careers.smartrecruiters.com/${ref.token}`;
  }
  return undefined;
}

const unescape = (s: string) => s.replace(/\\u002F/gi, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&');

/** The logo a job board page shows: the square logo Ashby names in its page data, else the picture the page gives for link previews. */
export function pageLogo(html: string): string | undefined {
  const square = /"logoSquareImageUrl":"([^"]+)"/.exec(html)?.[1];
  const meta = /<meta[^>]+property=["']og:image["'][^>]*>/i.exec(html)?.[0] ?? /<meta[^>]+content=["'][^"']+["'][^>]+property=["']og:image["'][^>]*>/i.exec(html)?.[0];
  const preview = meta ? /content=["']([^"']+)["']/i.exec(meta)?.[1] : undefined;
  return logoUrl(square ? unescape(square) : undefined) ?? logoUrl(preview ? unescape(preview) : undefined);
}

/** Is this one of the board pages a logo is read from? Asked before a page named by the dashboard is fetched. */
export const isLogoPage = (url: string): boolean => /^https:\/\/(job-boards\.greenhouse\.io|jobs\.(eu\.)?lever\.co|jobs\.ashbyhq\.com|careers\.smartrecruiters\.com)\/[\w.-]{1,80}$/.test(url);
