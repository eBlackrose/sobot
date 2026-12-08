import { PDFDocument, PDFString, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Profile, TailoredResume } from './types';

/**
 * A plain one-column resume as real text: standard headings, no tables,
 * columns, icons or images, so applicant tracking systems read it in order
 * and a recruiter can skim it. Tightens itself until it fits two pages.
 */
const W = 612;
const H = 792;
const M = 50;
const INK = rgb(0.1, 0.11, 0.13);
const SOFT = rgb(0.33, 0.36, 0.4);

/** The built-in fonts only cover Windows-1252. */
const clean = (s: string | undefined) =>
  (s ?? '')
    .replace(/[‘’′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/…/g, '...')
    .replace(/[   \t]/g, ' ')
    .replace(/[^\x20-\x7e\xa1-\xff•]/g, '')
    .trim();
const short = (u: string) => clean(u).replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
/** Where a click on a contact detail goes. */
const href = (text: string) => (/^[^@\s]+@[^@\s]+$/.test(text) ? `mailto:${text}` : `https://${text}`);

interface Tight {
  size: number;
  /** Max bullets for the two most recent roles, and for older ones. */
  recent: number;
  older: number;
  projects: boolean;
}
const LEVELS: Tight[] = [
  { size: 10.5, recent: 6, older: 4, projects: true },
  { size: 10, recent: 6, older: 3, projects: true },
  { size: 10, recent: 5, older: 2, projects: true },
  { size: 9.5, recent: 5, older: 2, projects: false },
  { size: 9.5, recent: 4, older: 1, projects: false },
  { size: 9, recent: 4, older: 0, projects: false },
];

async function draw(p: Profile, r: TailoredResume, t: Tight) {
  const doc = await PDFDocument.create();
  doc.setTitle(clean(`${p.firstName} ${p.lastName} - Resume`));
  doc.setAuthor(clean(`${p.firstName} ${p.lastName}`));
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage([W, H]);
  let y = H - M;
  const lh = (size: number) => size * 1.32;
  const need = (h: number) => {
    if (y - h < M) {
      page = doc.addPage([W, H]);
      y = H - M;
    }
  };
  const wrap = (text: string, font: PDFFont, size: number, width: number) => {
    const out: string[] = [];
    let line = '';
    for (const word of clean(text).split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(next, size) > width) {
        out.push(line);
        line = word;
      } else line = next;
    }
    if (line) out.push(line);
    return out;
  };
  const para = (text: string, o: { font?: PDFFont; size?: number; x?: number; color?: typeof INK; center?: boolean } = {}) => {
    const font = o.font ?? reg;
    const size = o.size ?? t.size;
    const x = o.x ?? M;
    for (const l of wrap(text, font, size, W - M - x)) {
      need(lh(size));
      y -= lh(size);
      page.drawText(l, { x: o.center ? (W - font.widthOfTextAtSize(l, size)) / 2 : x, y, size, font, color: o.color ?? INK });
    }
  };
  const heading = (title: string) => {
    need(lh(t.size) * 3);
    y -= 9;
    y -= lh(t.size);
    page.drawText(title.toUpperCase(), { x: M, y, size: t.size, font: bold, color: INK });
    y -= 3;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: SOFT });
    y -= 2;
  };
  const bullet = (text: string) => {
    const ls = wrap(text, reg, t.size, W - M - (M + 12));
    ls.forEach((l, i) => {
      need(lh(t.size));
      y -= lh(t.size);
      if (i === 0) page.drawText('•', { x: M + 2, y, size: t.size, font: reg, color: INK });
      page.drawText(l, { x: M + 12, y, size: t.size, font: reg, color: INK });
    });
  };
  const split = (left: string, right: string, font: PDFFont) => {
    const r2 = clean(right);
    const rw = reg.widthOfTextAtSize(r2, t.size);
    // A long title runs on to a second line; it is never cut.
    const ls = wrap(left, font, t.size, W - 2 * M - rw - 10);
    need(lh(t.size) * (ls.length + 1));
    const top = y - lh(t.size);
    for (const l of ls.length ? ls : ['']) {
      y -= lh(t.size);
      page.drawText(l, { x: M, y, size: t.size, font, color: INK });
    }
    if (r2) page.drawText(r2, { x: W - M - rw, y: top, size: t.size, font: reg, color: SOFT });
  };
  /** One centred line of contact details; the email and the links can be clicked. */
  const contact = (parts: { text: string; link?: boolean }[], size: number) => {
    const gap = '  |  ';
    const lines: (typeof parts)[] = [[]];
    const width = (l: typeof parts) => reg.widthOfTextAtSize(l.map((x) => x.text).join(gap), size);
    for (const part of parts) {
      if (lines.at(-1)!.length && width([...lines.at(-1)!, part]) > W - 2 * M) lines.push([]);
      lines.at(-1)!.push(part);
    }
    for (const l of lines) {
      if (!l.length) continue;
      need(lh(size));
      y -= lh(size);
      let x = (W - width(l)) / 2;
      page.drawText(l.map((p) => p.text).join(gap), { x, y, size, font: reg, color: INK });
      for (const p of l) {
        const w = reg.widthOfTextAtSize(p.text, size);
        if (p.link) {
          const annot = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x, y - 2, x + w, y + size], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(href(p.text)) } }));
          page.node.addAnnot(annot);
        }
        x += w + reg.widthOfTextAtSize(gap, size);
      }
    }
  };

  para(`${p.firstName} ${p.lastName}`, { font: bold, size: 20, center: true });
  if (r.headline) para(r.headline, { size: t.size + 1, center: true, color: SOFT });
  y -= 2;
  contact(
    [
      { text: clean(p.email), link: true },
      { text: clean(p.phone) },
      { text: clean([p.city, p.state].filter(Boolean).join(', ')) },
      { text: short(p.linkedin), link: true },
      { text: short(p.github), link: true },
      { text: short(p.portfolio), link: true },
    ].filter((x) => x.text),
    t.size - 0.5,
  );

  if (r.summary) {
    heading('Summary');
    para(r.summary);
  }
  if (r.skills.length) {
    heading('Skills');
    for (const g of r.skills) {
      need(lh(t.size));
      const label = `${clean(g.group)}: `;
      const lw = bold.widthOfTextAtSize(label, t.size);
      const ls = wrap(g.items.join(', '), reg, t.size, W - 2 * M - lw);
      ls.forEach((l, i) => {
        need(lh(t.size));
        y -= lh(t.size);
        if (i === 0) page.drawText(label, { x: M, y, size: t.size, font: bold, color: INK });
        page.drawText(l, { x: M + lw, y, size: t.size, font: reg, color: INK });
      });
    }
  }
  const roles = r.roles.map((x) => ({ w: p.work.find((w) => w.id === x.roleId), bullets: x.bullets })).filter((x) => x.w);
  if (roles.length) {
    heading('Experience');
    roles.forEach(({ w, bullets }, i) => {
      if (i) y -= 5;
      split(w!.title, `${w!.start} - ${w!.end || 'Present'}`, bold);
      para([w!.company, w!.location].filter(Boolean).join(', '), { color: SOFT });
      for (const b of bullets.slice(0, i < 2 ? t.recent : t.older)) bullet(b);
    });
  }
  if (t.projects && r.projects.length) {
    heading('Projects');
    for (const x of r.projects) {
      const src = p.projects.find((q) => q.name === x.name);
      split(x.name, short(src?.url ?? ''), bold);
      for (const b of x.bullets) bullet(b);
    }
  }
  const edu = p.education.filter((e) => e.school);
  if (edu.length) {
    heading('Education');
    for (const e of edu) {
      split([e.degree, e.field].filter(Boolean).join(', ') || e.school, [e.startYear, e.endYear].filter(Boolean).join(' - '), bold);
      if (e.degree || e.field) para(e.school, { color: SOFT });
    }
  }
  if (p.certifications.trim()) {
    heading('Certifications');
    for (const c of p.certifications.split(/\r?\n/).filter((x) => x.trim())) bullet(c);
  }
  if (p.spokenLanguages.trim()) {
    heading('Languages');
    para(p.spokenLanguages.replace(/\r?\n/g, ', '));
  }
  return doc;
}

/** Render the resume, tightening until it fits two pages. */
export async function renderResumePdf(p: Profile, r: TailoredResume): Promise<{ bytes: Uint8Array; pages: number }> {
  let doc = await draw(p, r, LEVELS[0]);
  for (let i = 1; i < LEVELS.length && doc.getPageCount() > 2; i++) doc = await draw(p, r, LEVELS[i]);
  return { bytes: await doc.save(), pages: doc.getPageCount() };
}

export function toBase64(bytes: Uint8Array) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
