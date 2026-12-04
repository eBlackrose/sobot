import { useEffect, useRef, useState, type ReactNode } from 'react';
import { db } from '../shared/db';
import { send, type ResumeFile } from '../shared/messages';
import { EMPTY_PROFILE, createProfile, getActiveProfileId, getProfile, listProfiles, profileCompleteness, profileGaps, saveProfile } from '../shared/settings';
import type { Education, Profile, Project, WorkRole } from '../shared/types';
import { useAction } from './hooks';
import { pdfText } from './pdfText';

const uid = () => Math.random().toString(36).slice(2, 10);
const newRole = (): WorkRole => ({ id: uid(), company: '', title: '', location: '', start: '', end: '', bullets: '', extra: '', tech: '' });
const newProject = (): Project => ({ name: '', url: '', description: '', tech: '' });
const newEdu = (): Education => ({ school: '', degree: '', field: '', startYear: '', endYear: '' });

export function downloadFile(f: ResumeFile) {
  const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: f.type }));
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function F({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) {
  return (
    <label className={wide ? 'field wide' : 'field'}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

function Section({ id, title, hint, children, action }: { id: string; title: string; hint?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="card sec" id={id}>
      <header>
        <div>
          <h2>{title}</h2>
          {hint && <p className="muted">{hint}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** A list of cards that can be added to, removed from and reordered. */
function Rows<T>({ items, onChange, make, addLabel, title, children }: { items: T[]; onChange: (v: T[]) => void; make: () => T; addLabel: string; title: (x: T, i: number) => string; children: (x: T, set: (patch: Partial<T>) => void) => ReactNode }) {
  const move = (i: number, d: number) => {
    const next = [...items];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x);
    onChange(next);
  };
  return (
    <>
      {items.map((x, i) => (
        <div className="row-card" key={(x as { id?: string }).id ?? i}>
          <div className="row-head">
            <b>{title(x, i)}</b>
            <span className="inline">
              <button className="ghost sm" disabled={i === 0} onClick={() => move(i, -1)} title="Move up">
                ↑
              </button>
              <button className="ghost sm" disabled={i === items.length - 1} onClick={() => move(i, 1)} title="Move down">
                ↓
              </button>
              <button className="ghost sm danger" onClick={() => confirm('Remove this entry?') && onChange(items.filter((_, k) => k !== i))}>
                Remove
              </button>
            </span>
          </div>
          {children(x, (patch) => onChange(items.map((y, k) => (k === i ? { ...y, ...patch } : y))))}
        </div>
      ))}
      <button onClick={() => onChange([...items, make()])}>+ {addLabel}</button>
    </>
  );
}

const YN = ({ value, onChange }: { value: string; onChange: (v: '' | 'yes' | 'no') => void }) => (
  <select value={value} onChange={(e) => onChange(e.target.value as '' | 'yes' | 'no')}>
    <option value="">Ask me each time</option>
    <option value="yes">Yes</option>
    <option value="no">No</option>
  </select>
);

const NAV: [string, string][] = [
  ['resume', 'Upload resume'],
  ['basics', 'Basics'],
  ['target', 'Target and salary'],
  ['summary', 'Summary'],
  ['experience', 'Experience'],
  ['skills', 'Skills'],
  ['projects', 'Projects'],
  ['education', 'Education'],
  ['more', 'Certifications, languages'],
  ['auth', 'Work authorization'],
  ['selfid', 'Self-identification'],
  ['notes', 'Notes'],
];

export function ProfileTab() {
  const [p, setP] = useState<Profile>();
  const [state, setState] = useState<'saved' | 'saving'>('saved');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef<Profile>(undefined);
  const { busy, error, run } = useAction();
  const [note, setNote] = useState('');
  useEffect(() => void getProfile().then(setP), []);
  // Save shortly after the last change, and at once when leaving the page.
  const flush = () => {
    clearTimeout(timer.current);
    const cur = latest.current;
    if (!cur) return Promise.resolve();
    return saveProfile(cur, cur.id).then(() => setState('saved'));
  };
  useEffect(() => () => void flush(), []);
  if (!p) return <p className="muted">Loading…</p>;

  const up = (patch: Partial<Profile>, onLatest = false) => {
    const next = { ...(onLatest ? (latest.current ?? p) : p), ...patch };
    setP(next);
    latest.current = next;
    setState('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 500);
  };
  const text = (k: keyof Profile, label: string, hint?: string, placeholder?: string) => (
    <F label={label} hint={hint}>
      <input value={p[k] as string} placeholder={placeholder} onChange={(e) => up({ [k]: e.target.value } as Partial<Profile>)} />
    </F>
  );
  const area = (k: keyof Profile, label: string, rows: number, hint?: string, placeholder?: string) => (
    <F label={label} hint={hint} wide>
      <textarea rows={rows} value={p[k] as string} placeholder={placeholder} onChange={(e) => up({ [k]: e.target.value } as Partial<Profile>)} />
    </F>
  );
  /** Fill the empty parts of the profile from its resume text. The background saves the result itself. */
  const fill = async () => {
    // The background reads the stored profile, so store the newest edits first.
    await flush();
    const patch = await run('parse', { type: 'profile.fill', id: p.id } as const) as Partial<Profile> | undefined;
    if (!patch) return;
    // Show it here too, keeping whatever was typed while the resume was being read.
    const cur = latest.current ?? p;
    up(Object.fromEntries(Object.entries(patch).filter(([k]) => k === 'label' || !(cur[k as keyof Profile] as unknown[] | string)?.length)) as Partial<Profile>, true);
    const n = Object.keys(patch).length;
    setNote(n ? `Filled ${n} fields from the resume. Check them below${patch.authorizedToWork ? ', especially Work authorization (taken from "U.S. citizen" on the resume)' : ''}, then add salary and target roles.` : 'Nothing new to fill: those sections already have content.');
  };
  const onFile = async (f?: File) => {
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) return alert('Resume file must be under 4 MB.');
    setNote('');
    const buf = await f.arrayBuffer();
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const file = { resumeFileName: f.name, resumeFileType: f.type || 'application/pdf', resumeFileData: btoa(bin) };
    if (!/\.pdf$/i.test(f.name)) {
      up(file, true);
      return setNote('File saved. Word files cannot be read automatically: paste the resume text below, then press the button.');
    }
    let text = '';
    try {
      text = await pdfText(buf.slice(0));
    } catch (e) {
      console.warn(e);
    }
    if (text.length < 200) {
      up(file, true);
      return setNote('File saved, but no text could be read from it (it may be a scan). Paste the resume text below, then press the button.');
    }
    // Build on the newest state: the user may have typed while the file was being read.
    const now = latest.current ?? p;
    up({ ...file, resumeText: now.resumeText.trim() ? now.resumeText : text }, true);
    await fill();
  };
  const gaps = profileGaps(p);
  const pct = profileCompleteness(p);

  return (
    <div className="profile">
      <aside className="subnav">
        {NAV.map(([id, label]) => (
          <a key={id} onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
            {label}
          </a>
        ))}
      </aside>
      <div className="profile-main">
        <div className="card sticky">
          <div className="bar">
            <div className="grow">
              <input className="title-input" value={p.label} onChange={(e) => up({ label: e.target.value })} aria-label="Profile name" />
              <div className="meter" title={gaps.length ? `Missing: ${gaps.join(', ')}` : 'Complete'}>
                <i style={{ width: `${pct}%` }} className={pct >= 85 ? 'good' : ''} />
              </div>
              <div className="muted">
                {pct}% complete{gaps.length > 0 && ` · still missing: ${gaps.slice(0, 4).join(', ')}${gaps.length > 4 ? '…' : ''}`}
              </div>
            </div>
            <span className="inline">
              <span className={state === 'saved' ? 'pill ok' : 'pill'}>{state === 'saved' ? 'Saved' : 'Saving…'}</span>
              <button
                disabled={busy === 'pdf' || !p.work.some((w) => w.company && w.title)}
                title="The standard resume built from this profile, before any per-job tailoring"
                onClick={() => {
                  flush();
                  void run('pdf', async () => {
                    const f = await send<ResumeFile | null>({ type: 'profile.resumePdf', id: p.id });
                    if (f) downloadFile(f);
                  });
                }}
              >
                {busy === 'pdf' ? 'Building…' : 'Download resume PDF'}
              </button>
            </span>
          </div>
          {error && <p className="err">{error}</p>}
        </div>

        <Section id="resume" title="Start here: upload your resume" hint="Upload the PDF and the profile fills itself in: contact details, experience, skills, projects and education. Then check each section and add detail.">
          <F label="Resume file" hint={p.resumeFileName ? `Current: ${p.resumeFileName}` : 'PDF works best'}>
            <input type="file" accept=".pdf,.doc,.docx" onChange={(e) => void onFile(e.target.files?.[0])} />
          </F>
          {((note && !error) || busy === 'parse') && <p className={busy === 'parse' ? 'notice' : 'notice ok'}>{busy === 'parse' ? 'Reading the resume and filling in the profile. With ChatGPT this takes a minute or two; its tab may come to the front for a moment…' : note}</p>}
          <details open={!p.resumeFileName && !p.resumeText}>
            <summary>Or paste the resume as text</summary>
            {area('resumeText', 'Resume text', 8)}
            <p className="inline">
              <button className="primary" disabled={!p.resumeText.trim() || busy === 'parse'} onClick={() => void fill()}>
                {busy === 'parse' ? 'Reading the resume…' : 'Fill empty sections from this text'}
              </button>
              <span className="muted">{p.resumeText.trim() ? 'Fills only what is still empty.' : 'Upload a PDF above or paste the text first.'}</span>
            </p>
          </details>
          {area('extraFacts', 'Extra facts for the AI', 3, 'Anything else true and useful: why startups, what you want, constraints, achievements that fit no role below.')}
        </Section>

        <Section id="basics" title="Basics" hint="Used to fill contact fields on every application.">
          <div className="grid">
            {text('firstName', 'First name')}
            {text('lastName', 'Last name')}
            {text('preferredName', 'Preferred name')}
            {text('pronouns', 'Pronouns')}
            {text('email', 'Email', 'Outreach emails are sent from this Gmail account')}
            {text('phone', 'Phone', 'Include the country code', '+1 512 555 0100')}
            {text('address', 'Street address')}
            {text('city', 'City')}
            {text('state', 'State / province')}
            {text('postalCode', 'Postal code')}
            {text('country', 'Country')}
            {text('timezone', 'Time zone', undefined, 'US Central (UTC-6)')}
            {text('linkedin', 'LinkedIn URL')}
            {text('github', 'GitHub URL')}
            {text('portfolio', 'Website / portfolio')}
            {text('twitter', 'X / Twitter')}
          </div>
        </Section>

        <Section id="target" title="Target and salary" hint="What this person is going for. The salary figure sent with each application is worked out per job from these two numbers and the job itself, and is never below the floor.">
          <div className="grid">
            {text('targetTitles', 'Target roles', 'Comma separated', 'Senior Backend Engineer, Staff Engineer')}
            <F label="Level">
              <select value={p.seniority} onChange={(e) => up({ seniority: e.target.value })}>
                {['', 'Intern', 'Junior', 'Mid', 'Senior', 'Staff', 'Principal', 'Manager'].map((x) => (
                  <option key={x} value={x}>
                    {x || 'Select…'}
                  </option>
                ))}
              </select>
            </F>
            {text('yearsOfExperience', 'Years of experience')}
            {text('currentTitle', 'Current title')}
            {text('currentCompany', 'Current company')}
            {text('salaryFloor', 'Salary floor (per year)', 'The lowest figure the bot will ever answer', '140000')}
            {text('salaryTarget', 'Salary target (per year)', 'What you want at a typical company', '170000')}
            {text('salaryCurrency', 'Currency', undefined, 'USD')}
            {text('salaryExpectation', 'Fixed salary answer (fallback)', 'Used word for word only when no floor and target are set')}
            {text('workModes', 'Work modes', 'Comma separated', 'Remote, Hybrid')}
            {text('employmentTypes', 'Employment types', undefined, 'Full-time, Contract')}
            {text('noticePeriod', 'Notice period')}
            {text('earliestStartDate', 'Earliest start date')}
          </div>
        </Section>

        <Section id="summary" title="Headline and summary" hint="The base version. For each job the AI rewrites these toward the role, using only what is in this profile.">
          {text('headline', 'Headline', 'One line under the name', 'Senior Backend Engineer · distributed systems')}
          {area('summary', 'Summary', 4, '2-4 plain sentences: years and focus, what you are strongest at, what you want next.')}
        </Section>

        <Section id="experience" title="Experience" hint="Most recent first. Company, title and dates are printed exactly as written here and are never changed by the AI.">
          <Rows items={p.work} onChange={(work) => up({ work })} make={newRole} addLabel="Add a role" title={(w) => (w.title || w.company ? `${w.title || 'Title'} · ${w.company || 'Company'}` : 'New role')}>
            {(w, set) => (
              <>
                <div className="grid">
                  <F label="Title">
                    <input value={w.title} onChange={(e) => set({ title: e.target.value })} />
                  </F>
                  <F label="Company">
                    <input value={w.company} onChange={(e) => set({ company: e.target.value })} />
                  </F>
                  <F label="Location">
                    <input value={w.location} placeholder="Remote / Austin, TX" onChange={(e) => set({ location: e.target.value })} />
                  </F>
                  <F label="Start">
                    <input value={w.start} placeholder="Mar 2021" onChange={(e) => set({ start: e.target.value })} />
                  </F>
                  <F label="End" hint="Empty = present">
                    <input value={w.end} placeholder="Present" onChange={(e) => set({ end: e.target.value })} />
                  </F>
                  <F label="Tech used here">
                    <input value={w.tech} placeholder="Go, PostgreSQL, Kafka, AWS" onChange={(e) => set({ tech: e.target.value })} />
                  </F>
                </div>
                <F label="Resume bullets" hint="One per line. What you built or changed, how, and the result. Real numbers only." wide>
                  <textarea rows={5} value={w.bullets} onChange={(e) => set({ bullets: e.target.value })} />
                </F>
                <F
                  label="More true details (not on the resume)"
                  hint="One per line. Other projects, tools, scale, team size, numbers, things you owned. The AI writes job-specific bullets from this, so the more real detail here, the better each tailored resume. It cannot use anything that is not written in this profile."
                  wide
                >
                  <textarea rows={4} value={w.extra} onChange={(e) => set({ extra: e.target.value })} />
                </F>
              </>
            )}
          </Rows>
        </Section>

        <Section id="skills" title="Skills" hint="Only skills listed here or mentioned in your experience can appear on a resume. One group per line.">
          {area('skills', 'Skills by group', 6, undefined, 'Languages: Go, TypeScript, Python\nBackend: gRPC, PostgreSQL, Redis, Kafka\nCloud: AWS, Terraform, Kubernetes')}
        </Section>

        <Section id="projects" title="Projects" hint="Side projects, open source, notable work. Shown on a resume only when relevant to the job.">
          <Rows items={p.projects} onChange={(projects) => up({ projects })} make={newProject} addLabel="Add a project" title={(x) => x.name || 'New project'}>
            {(x, set) => (
              <>
                <div className="grid">
                  <F label="Name">
                    <input value={x.name} onChange={(e) => set({ name: e.target.value })} />
                  </F>
                  <F label="Link">
                    <input value={x.url} onChange={(e) => set({ url: e.target.value })} />
                  </F>
                  <F label="Tech">
                    <input value={x.tech} onChange={(e) => set({ tech: e.target.value })} />
                  </F>
                </div>
                <F label="What it is and what you did" hint="One point per line" wide>
                  <textarea rows={3} value={x.description} onChange={(e) => set({ description: e.target.value })} />
                </F>
              </>
            )}
          </Rows>
        </Section>

        <Section id="education" title="Education">
          <Rows items={p.education} onChange={(education) => up({ education })} make={newEdu} addLabel="Add education" title={(e) => e.school || 'New entry'}>
            {(e, set) => (
              <div className="grid">
                <F label="School">
                  <input value={e.school} onChange={(ev) => set({ school: ev.target.value })} />
                </F>
                <F label="Degree">
                  <input value={e.degree} placeholder="Bachelor of Science" onChange={(ev) => set({ degree: ev.target.value })} />
                </F>
                <F label="Field of study">
                  <input value={e.field} onChange={(ev) => set({ field: ev.target.value })} />
                </F>
                <F label="Start year">
                  <input value={e.startYear} onChange={(ev) => set({ startYear: ev.target.value })} />
                </F>
                <F label="End year">
                  <input value={e.endYear} onChange={(ev) => set({ endYear: ev.target.value })} />
                </F>
              </div>
            )}
          </Rows>
        </Section>

        <Section id="more" title="Certifications and languages">
          {area('certifications', 'Certifications', 3, 'One per line')}
          {area('spokenLanguages', 'Spoken languages', 2, 'One per line, with level', 'English (native)\nSpanish (professional)')}
        </Section>

        <Section id="auth" title="Work authorization" hint='These are never answered by the AI. Leave one on "Ask me each time" and the bot stops for you whenever a form asks it.'>
          <div className="grid">
            <F label="Legally authorized to work (in the job's country)?">
              <YN value={p.authorizedToWork} onChange={(v) => up({ authorizedToWork: v })} />
            </F>
            <F label="Require visa sponsorship now or in future?">
              <YN value={p.requiresSponsorship} onChange={(v) => up({ requiresSponsorship: v })} />
            </F>
            <F label="Willing to relocate?">
              <YN value={p.willingToRelocate} onChange={(v) => up({ willingToRelocate: v })} />
            </F>
            {text('workAuthorization', 'Citizenship / visa status', undefined, 'US citizen, H-1B, OPT…')}
          </div>
        </Section>

        <Section id="selfid" title="Voluntary self-identification" hint='Empty means the bot picks "decline to answer". Use the wording forms use, e.g. "Male", "I am not a protected veteran".'>
          <div className="grid">
            {text('gender', 'Gender')}
            {text('race', 'Race / ethnicity')}
            {text('hispanicLatino', 'Hispanic / Latino')}
            {text('veteranStatus', 'Veteran status')}
            {text('disabilityStatus', 'Disability status')}
          </div>
        </Section>

        <Section id="notes" title="Private notes" hint="For you only. Never sent to the AI or to any site.">
          {area('privateNotes', 'Notes', 3)}
        </Section>
      </div>
    </div>
  );
}

interface Stat {
  jobs: number;
  applied: number;
  interviews: number;
}

/** All profiles at a glance: switch, create, copy, export, import, delete. */
export function ProfilesTab({ onEdit }: { onEdit: () => void }) {
  const [list, setList] = useState<Profile[]>([]);
  const [active, setActive] = useState('');
  const [stats, setStats] = useState<Record<string, Stat>>({});
  const [name, setName] = useState('');
  const { busy, error, run, setError } = useAction();
  const load = async () => {
    setList(await listProfiles());
    setActive(await getActiveProfileId());
    const d = await db();
    const st: Record<string, Stat> = {};
    const at = (id: string) => (st[id] ??= { jobs: 0, applied: 0, interviews: 0 });
    for (const j of await d.getAll('jobs')) {
      at(j.profileId).jobs++;
      if (j.appliedAt) at(j.profileId).applied++;
    }
    for (const i of await d.getAll('interviews')) at(i.profileId).interviews++;
    setStats(st);
  };
  useEffect(() => void load(), []);
  const act = (key: string, fn: () => Promise<unknown>) => run(key, fn).then(load);
  const exportOne = (p: Profile) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ sobotProfile: 1, profile: p }, null, 1)], { type: 'application/json' }));
    a.download = `profile-${p.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.json`;
    a.click();
  };
  const importOne = async (f?: File) => {
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const src = (data?.profile ?? data) as Partial<Profile>;
      if (!src || typeof src !== 'object' || !('firstName' in src)) throw new Error('That file is not a Sobot profile.');
      const made = await createProfile(src.label || 'Imported profile');
      await saveProfile({ ...EMPTY_PROFILE, ...src, id: made.id, label: made.label }, made.id);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section>
      <div className="card">
        <b>New profile</b>
        <p className="muted">One profile per person you apply for. Each has its own resume, answers, filters, Gmail sign-in, jobs, contacts, emails and interviews.</p>
        <form
          className="inline"
          onSubmit={(e) => {
            e.preventDefault();
            void act('new', async () => {
              await createProfile(name);
              setName('');
              onEdit();
            });
          }}
        >
          <input className="wide" placeholder="Person's name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="primary" disabled={!name.trim() || busy === 'new'}>
            Create and fill in
          </button>
          <label className="filebtn">
            Import profile file
            <input type="file" accept=".json" hidden onChange={(e) => void importOne(e.target.files?.[0])} />
          </label>
        </form>
        {error && <p className="err">{error}</p>}
      </div>
      <div className="pgrid">
        {list.map((p) => {
          const st = stats[p.id] ?? { jobs: 0, applied: 0, interviews: 0 };
          const pct = profileCompleteness(p);
          const gaps = profileGaps(p);
          const on = p.id === active;
          return (
            <article key={p.id} className={on ? 'card pcard on' : 'card pcard'}>
              <header>
                <div className="avatar">{(p.firstName[0] ?? p.label[0] ?? '?').toUpperCase()}</div>
                <div className="grow">
                  <b>{p.label}</b>
                  <div className="muted">{p.headline || p.currentTitle || 'No headline yet'}</div>
                  <div className="muted">{[p.email, [p.city, p.country].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</div>
                </div>
                {on && <span className="pill ok">Active</span>}
              </header>
              <div className="meter" title={gaps.length ? `Missing: ${gaps.join(', ')}` : 'Complete'}>
                <i style={{ width: `${pct}%` }} className={pct >= 85 ? 'good' : ''} />
              </div>
              <div className="muted">
                {pct}% complete{gaps.length > 0 && ` · missing ${gaps.slice(0, 3).join(', ')}${gaps.length > 3 ? '…' : ''}`}
              </div>
              <div className="pstats">
                <span>
                  <b>{st.jobs}</b> jobs
                </span>
                <span>
                  <b>{st.applied}</b> applied
                </span>
                <span>
                  <b>{st.interviews}</b> interviews
                </span>
                <span>
                  <b>{p.work.length}</b> roles
                </span>
              </div>
              <div className="inline">
                {!on && (
                  <button className="primary" onClick={() => void act('sw', () => send({ type: 'profile.switch', id: p.id }))}>
                    Switch to
                  </button>
                )}
                <button
                  onClick={() =>
                    void act('edit', async () => {
                      if (!on) await send({ type: 'profile.switch', id: p.id });
                      onEdit();
                    })
                  }
                >
                  Edit
                </button>
                <button className="ghost" onClick={() => void act('dup', () => createProfile(`${p.label} copy`, p.id))}>
                  Duplicate
                </button>
                <button className="ghost" onClick={() => exportOne(p)}>
                  Export
                </button>
                <button
                  className="ghost danger"
                  disabled={list.length < 2}
                  title={list.length < 2 ? 'The only profile cannot be deleted' : ''}
                  onClick={() => confirm(`Delete "${p.label}" with all of its jobs, contacts, emails, interviews and saved answers? This cannot be undone.`) && void act('del', () => send({ type: 'profile.delete', id: p.id }))}
                >
                  Delete
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
