import { levelRank } from './salary';
import { isAiTitle, titleFits } from './target';
import { isTech, mentions, techIn, techShown, uniqueTerms } from './tech';
import type { Job, Profile, Settings, TailoredResume, WorkRole } from './types';

export const lines = (s: string | undefined) =>
  (s ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-*•·–]\s*/, '').trim())
    .filter(Boolean);

/** The job line the AI sees. Someone between jobs gets their last job with its end date, never a blank or a made-up "current". */
export function jobLine(p: Profile): string {
  if (p.currentTitle || p.currentCompany) return `Current: ${[p.currentTitle, p.currentCompany].filter(Boolean).join(' at ')}`;
  const last = p.work[0];
  if (!last) return '';
  return last.end ? `Most recent job: ${last.title} at ${last.company} (ended ${last.end})` : `Current: ${last.title} at ${last.company}`;
}

/** "Languages: Go, TypeScript" per line -> groups. Lines without a colon go under "Skills". */
export function skillGroups(skills: string): { group: string; items: string[] }[] {
  const out = new Map<string, string[]>();
  for (const l of lines(skills)) {
    const m = l.match(/^([^:]{1,40}):\s*(.+)$/);
    const group = m ? m[1].trim() : 'Skills';
    const items = (m ? m[2] : l).split(/[,;]/).map((x) => x.trim()).filter(Boolean);
    out.set(group, [...(out.get(group) ?? []), ...items]);
  }
  return [...out].map(([group, items]) => ({ group, items: [...new Set(items)] }));
}

/** The resume straight from the profile, with nothing rewritten. */
export function baseResume(p: Profile): TailoredResume {
  return {
    headline: p.headline || p.currentTitle,
    summary: p.summary,
    skills: skillGroups(p.skills),
    roles: p.work.filter((w) => w.company && w.title).map((w) => ({ roleId: w.id, bullets: lines(w.bullets) })),
    projects: p.projects.filter((x) => x.name).map((x) => ({ name: x.name, bullets: lines(x.description) })),
    gaps: [],
  };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9+#.]+/g, ' ').trim();
const roleText = (w: WorkRole) => [w.title, w.company, w.bullets, w.extra, w.tech].join('\n');
/** Everything the person has told us about themselves. */
export const corpus = (p: Profile) => [p.headline, p.summary, p.skills, p.certifications, p.extraFacts, p.resumeText, ...p.work.map(roleText), ...p.projects.map((x) => [x.name, x.description, x.tech].join('\n'))].join('\n');

/** Every figure in the text must already exist in the source: the model may not make up metrics. */
export function numbersBacked(text: string, source: string): boolean {
  const src = source.replace(/,/g, '');
  return (text.replace(/,/g, '').match(/\d+(?:\.\d+)?/g) ?? []).every((n) => src.includes(n));
}
/** A line may only name tools its source names too, or that those always include. */
export function techBacked(text: string, source: string): boolean {
  const shown = techShown(source);
  return techIn(text).every((t) => shown.includes(t));
}
const tidy = (b: string) => b.replace(/^\s*[-*•·–—]\s*/, '').replace(/\s+/g, ' ').replace(/\s*—\s*/g, ', ').trim();

const AI_WORK = ['LLM', 'machine learning', 'deep learning', 'computer vision', 'NLP', 'AI agents', 'PyTorch', 'TensorFlow'];
const LEVEL_WORDS = /\b(senior|sr\.?|staff|lead|principal|distinguished|architect)\s+/gi;

/**
 * The line under the name: the job's own title when the person's work supports
 * it, because recruiters search and skim by title. Otherwise the person's own
 * headline. It never claims a higher level than the profile holds.
 */
export function headlineFor(title: string, p: Profile, target: Settings['target'] = ''): string {
  const own = (p.headline || p.currentTitle || p.work[0]?.title || '').trim();
  const parts = title.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').split(/\s+[-–—|@/]+\s+|[,;:|]/).map((x) => x.trim());
  // "Senior Engineer, Full Stack" needs its second part to say what the job is.
  let t = (titleFits(parts[0], target) || !parts[1] ? parts[0] : `${parts[0]}, ${parts[1]}`)
    .replace(/\b(remote|contract)\b|\s(I{1,3}|IV|V|L\d)\s*$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // "Founding Engineer" and "Member of Technical Staff" describe that company's seat, not a person.
  if (!titleFits(t, target) || /\b(founding|member of technical staff)\b/i.test(t)) return own;
  const said = [p.headline, p.summary, p.currentTitle, ...p.work.map((w) => w.title)].join('\n');
  if (!/\b(engineer|developer|programmer)\b/i.test(said)) return own;
  if (isAiTitle(t) && !p.work.some((w) => isAiTitle(w.title) || techShown(roleText(w)).some((x) => AI_WORK.includes(x)))) return own;
  if (/full[- ]?stack/i.test(t) && !/full[- ]?stack/i.test(corpus(p))) return own;
  const held = Math.max(2, levelRank(p.seniority), ...p.work.map((w) => levelRank(w.title)));
  if (levelRank(t) > held) t = t.replace(LEVEL_WORDS, '').trim();
  return (t || own).slice(0, 90);
}

/** Everything a finished resume says, as one text. */
export const resumeWords = (p: Profile, r: TailoredResume) =>
  [r.headline, r.summary, ...r.skills.map((g) => g.items.join(', ')), ...r.roles.flatMap((x) => [p.work.find((w) => w.id === x.roleId)?.title ?? '', ...x.bullets]), ...r.projects.flatMap((x) => [x.name, ...x.bullets]), p.certifications].join('\n');

/** The job's own terms, sorted by what this person can show. */
export function evidence(p: Profile, terms: string[]) {
  const all = corpus(p);
  return uniqueTerms(terms).map((term) => ({ term, known: mentions(all, term), roles: p.work.filter((w) => mentions(roleText(w), term)).map((w) => w.id) }));
}

/** How much of what the job asks for a finished resume shows, and which terms the profile has nothing for. */
export function jobMatch(p: Profile, r: TailoredResume, terms: string[]): { shown: string[]; missing: string[] } {
  const text = resumeWords(p, r);
  const all = uniqueTerms(terms);
  return { shown: all.filter((t) => mentions(text, t)), missing: all.filter((t) => !mentions(text, t)) };
}

/** Terms a job in the profile really used but no line of this resume's experience says. Worth one rewrite. */
export function unused(p: Profile, r: TailoredResume, terms: string[]): string[] {
  const lines = r.roles.flatMap((x) => x.bullets).join('\n');
  return evidence(p, terms).filter((e) => isTech(e.term) && e.roles.length && !mentions(lines, e.term)).map((e) => e.term);
}

/** Skills that analysed jobs ask for and the profile never mentions, most asked first. */
export function skillGaps(jobs: Pick<Job, 'analysis' | 'status'>[], p: Profile): { term: string; jobs: number }[] {
  const known = `${corpus(p)}\n${p.skillsNo}`;
  const count = new Map<string, number>();
  for (const j of jobs) {
    if (!j.analysis || j.status === 'skipped') continue;
    for (const t of new Set(uniqueTerms(j.analysis.keywords).map((k) => (isTech(k) ? techIn(k)[0] ?? k : k)))) if (!mentions(known, t)) count.set(t, (count.get(t) ?? 0) + 1);
  }
  return [...count].map(([term, n]) => ({ term, jobs: n })).sort((a, b) => b.jobs - a.jobs || a.term.localeCompare(b.term));
}

/** Add a skill the person says they have used, with what they did, where it happened. No role = outside a job. */
export function addSkill(p: Profile, term: string, what: string, roleId: string): Partial<Profile> {
  const note = `${term}: ${what.trim()}`;
  const add = (s: string) => [s.trim(), note].filter(Boolean).join('\n');
  if (!p.work.some((w) => w.id === roleId)) return { extraFacts: add(p.extraFacts) };
  return { work: p.work.map((w) => (w.id === roleId ? { ...w, tech: [w.tech.trim(), term].filter(Boolean).join(', '), extra: add(w.extra) } : w)) };
}

/**
 * Check a model-written resume against the profile and repair it:
 * unknown roles are dropped, skills the person never mentioned are removed,
 * bullets with invented numbers or with tools that job never used are thrown
 * out, and a role left empty gets its own bullets back. Company, title, dates
 * and the headline are never taken from the model. Skills the job asks for and
 * the person has are added when the model forgot them.
 */
export function guardResume(ai: Partial<TailoredResume> | undefined, p: Profile, job?: { title: string; terms?: string[]; target?: Settings['target'] }): TailoredResume {
  const base = baseResume(p);
  const full = corpus(p);
  const byId = new Map(p.work.map((w) => [w.id, w]));
  const aiRoles = new Map((ai?.roles ?? []).filter((r) => byId.has(r.roleId)).map((r) => [r.roleId, r.bullets ?? []]));
  // Every real role stays on the resume, in the profile's order: dropping one would leave a gap in the dates.
  const roles = base.roles.map((r, i) => {
    const w = byId.get(r.roleId)!;
    const own = roleText(w);
    const src = `${own}\n${p.extraFacts}`;
    const good = (aiRoles.get(r.roleId) ?? []).map(tidy).filter((b) => b.length > 15 && b.length < 400 && numbersBacked(b, src) && techBacked(b, own));
    const bullets = (good.length ? good : r.bullets).slice(0, i < 2 ? 6 : 4);
    return { roleId: r.roleId, bullets };
  });
  const skills = (ai?.skills?.length ? ai.skills : base.skills)
    .map((g) => ({ group: String(g.group ?? 'Skills').slice(0, 40), items: [...new Set((g.items ?? []).map((x) => String(x).trim()).filter((x) => x && mentions(full, x)))].slice(0, 14) }))
    .filter((g) => g.items.length);
  const listed = skills.flatMap((g) => g.items).join('\n');
  const forgotten = uniqueTerms(job?.terms ?? []).filter((t) => isTech(t) && mentions(full, t) && !mentions(listed, t));
  if (forgotten.length && skills.length) {
    const other = skills.find((g) => /tool|other/i.test(g.group));
    if (other) other.items = [...other.items, ...forgotten];
    else skills.push({ group: 'Other', items: forgotten });
  }
  const projectNames = new Map(p.projects.map((x) => [norm(x.name), x]));
  const projects = (ai?.projects ?? base.projects)
    .filter((x) => projectNames.has(norm(x.name ?? '')))
    .map((x) => {
      const src = projectNames.get(norm(x.name))!;
      const good = (x.bullets ?? []).map(tidy).filter((b) => b.length > 15 && numbersBacked(b, `${src.description}\n${src.tech}`) && techBacked(b, `${src.name}\n${src.description}\n${src.tech}`));
      return { name: src.name, bullets: (good.length ? good : lines(src.description)).slice(0, 3) };
    })
    .slice(0, 3);
  const summary = ai?.summary && numbersBacked(ai.summary, full) && techBacked(ai.summary, full) ? ai.summary.replace(/\s+/g, ' ').replace(/\s*—\s*/g, ', ').trim() : base.summary;
  return {
    headline: job ? headlineFor(job.title, p, job.target) : base.headline,
    summary,
    skills: skills.length ? skills : base.skills,
    roles,
    projects,
    gaps: (ai?.gaps ?? []).map(String).slice(0, 8),
  };
}

export const resumeFileName = (p: Profile, company?: string) => `${[p.firstName, p.lastName, company?.replace(/[^a-z0-9]+/gi, '') || 'Resume'].filter(Boolean).join('_')}.pdf`;
