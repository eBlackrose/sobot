import type { Profile, TailoredResume, WorkRole } from './types';

export const lines = (s: string | undefined) =>
  (s ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-*•·–]\s*/, '').trim())
    .filter(Boolean);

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

const has = (hay: string, needle: string) => {
  const n = norm(needle);
  return !!n && ` ${hay} `.includes(` ${n} `);
};
/** Every figure in the text must already exist in the source: the model may not make up metrics. */
export function numbersBacked(text: string, source: string): boolean {
  const src = source.replace(/,/g, '');
  return (text.replace(/,/g, '').match(/\d+(?:\.\d+)?/g) ?? []).every((n) => src.includes(n));
}
const tidy = (b: string) => b.replace(/^\s*[-*•·–—]\s*/, '').replace(/\s+/g, ' ').replace(/\s*—\s*/g, ', ').trim();

/**
 * Check a model-written resume against the profile and repair it:
 * unknown roles are dropped, skills the person never mentioned are removed,
 * bullets with invented numbers are thrown out, and a role left empty gets its
 * own bullets back. Company, title and dates are never taken from the model.
 */
export function guardResume(ai: Partial<TailoredResume> | undefined, p: Profile): TailoredResume {
  const base = baseResume(p);
  const all = norm(corpus(p));
  const full = corpus(p);
  const byId = new Map(p.work.map((w) => [w.id, w]));
  const aiRoles = new Map((ai?.roles ?? []).filter((r) => byId.has(r.roleId)).map((r) => [r.roleId, r.bullets ?? []]));
  // Every real role stays on the resume, in the profile's order: dropping one would leave a gap in the dates.
  const roles = base.roles.map((r, i) => {
    const w = byId.get(r.roleId)!;
    const src = `${roleText(w)}\n${p.extraFacts}`;
    const good = (aiRoles.get(r.roleId) ?? []).map(tidy).filter((b) => b.length > 15 && b.length < 400 && numbersBacked(b, src));
    const bullets = (good.length ? good : r.bullets).slice(0, i < 2 ? 6 : 4);
    return { roleId: r.roleId, bullets };
  });
  const skills = (ai?.skills?.length ? ai.skills : base.skills)
    .map((g) => ({ group: String(g.group ?? 'Skills').slice(0, 40), items: [...new Set((g.items ?? []).map((x) => String(x).trim()).filter((x) => x && has(all, x)))].slice(0, 14) }))
    .filter((g) => g.items.length);
  const projectNames = new Map(p.projects.map((x) => [norm(x.name), x]));
  const projects = (ai?.projects ?? base.projects)
    .filter((x) => projectNames.has(norm(x.name ?? '')))
    .map((x) => {
      const src = projectNames.get(norm(x.name))!;
      const good = (x.bullets ?? []).map(tidy).filter((b) => b.length > 15 && numbersBacked(b, `${src.description}\n${src.tech}`));
      return { name: src.name, bullets: (good.length ? good : lines(src.description)).slice(0, 3) };
    })
    .slice(0, 3);
  const summary = ai?.summary && numbersBacked(ai.summary, full) ? ai.summary.replace(/\s+/g, ' ').replace(/\s*—\s*/g, ', ').trim() : base.summary;
  return {
    headline: (ai?.headline || base.headline).trim().slice(0, 90),
    summary,
    skills: skills.length ? skills : base.skills,
    roles,
    projects,
    gaps: (ai?.gaps ?? []).map(String).slice(0, 8),
  };
}

export const resumeFileName = (p: Profile, company?: string) => `${[p.firstName, p.lastName, company?.replace(/[^a-z0-9]+/gi, '') || 'Resume'].filter(Boolean).join('_')}.pdf`;
