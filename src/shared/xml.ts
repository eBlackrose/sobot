// A small reader for the XML that job feeds and two job systems answer with (RSS, Teamtailor, Personio). Not a full parser:
// it finds the blocks of a tag by name and gives their text. Enough for answers whose shape is known and checked by the caller.

/** The text of one tag: CDATA taken as it is, entities undone once. */
export function xmlValue(raw: string): string {
  const inner = raw.trim();
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(inner);
  if (cdata) return cdata[1].trim();
  return inner
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;|&#039;/g, "'")
    .replace(/&#x([0-9a-f]{1,6});/gi, (all, h: string) => point(parseInt(h, 16), all))
    .replace(/&#(\d{1,7});/g, (all, d: string) => point(Number(d), all))
    .replace(/&amp;/g, '&')
    .trim();
}

// A number that is no sign stays as written.
const point = (code: number, all: string) => (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all);

const named = (tag: string) => tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What is inside each `<tag>…</tag>` of this name, in order, as written (other tags and all). A tag does not hold another of its own name here. */
export function xmlAll(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<${named(tag)}(?:\\s[^>]*)?>([\\s\\S]*?)</${named(tag)}>`, 'g'))].map((m) => m[1]);
}

/** The text of the first tag of this name; nothing when there is none or it is empty. */
export function xmlOne(xml: string, tag: string): string | undefined {
  const [first] = xmlAll(xml, tag);
  return first === undefined ? undefined : xmlValue(first) || undefined;
}
