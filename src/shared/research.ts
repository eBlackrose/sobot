/**
 * What a company says about itself on its own website, as plain text for the person writing to it.
 * Only what the page says is kept; nothing is added or guessed.
 */
import { strip } from './boards';

/** The pages read for one company: the front page, and the about page when the front page says little. */
export const researchPages = (domain: string): string[] => [`https://${domain}/`, `https://${domain}/about`];

/** A page that is a check for robots or a sign-in wall, not the company's own words. */
export const notThePage = (html: string): boolean => /just a moment\.\.\.|cf-chl-|verify (that )?you are (a )?human|captcha|access denied|enable javascript and cookies/i.test(html.slice(0, 20_000));

const attr = (html: string, re: RegExp): string => strip(re.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim();

/**
 * The words of a company page that say what the company does: its title, the description it gives search engines,
 * its headings and its first paragraphs. Menus, scripts and footers are left out. At most `max` characters.
 */
export function siteText(html: string, max = 1800): string {
  if (!html || notThePage(html)) return '';
  const body = html.replace(/<(script|style|noscript|svg|nav|footer|header|form|template)\b[\s\S]*?<\/\1>/gi, ' ');
  const parts: string[] = [];
  const add = (s: string) => {
    const t = s.replace(/\s+/g, ' ').trim();
    if (t.length >= 12 && t.length <= 600 && !parts.some((p) => p.includes(t) || t.includes(p))) parts.push(t);
  };
  add(attr(html, /<title[^>]*>([\s\S]*?)<\/title>/i));
  add(attr(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) || attr(html, /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i));
  add(attr(html, /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i));
  for (const m of body.matchAll(/<(h1|h2|h3|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    add(strip(m[2]));
    if (parts.join(' ').length > max) break;
  }
  return parts.join('\n').slice(0, max).trim();
}
