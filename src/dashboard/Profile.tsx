import { useEffect, useRef, useState, type ReactNode } from 'react';
import { db } from '../shared/db';
import { fillKey, send, type FillStatus, type ResumeFile } from '../shared/messages';
import { EMPTY_PROFILE, createProfile, getActiveProfileId, getProfile, listProfiles, profileCompleteness, profileGaps, saveProfile } from '../shared/settings';
import type { Education, Profile, Project, WorkRole } from '../shared/types';
import { quickFacts, resumePatch } from '../shared/profileFill';
import { AUTHORIZATION, COUNTRY, CURRENCY, DEGREE, DISABILITY, EMPLOYMENT, GENDER, HISPANIC, NOTICE, PRONOUNS, RACE, SENIORITY, START, STATE, TIMEZONE, VETERAN, type Choice } from '../shared/options';
import { money } from '../shared/salary';
import { TARGETS } from '../shared/target';
import { Field as F, MonthYear, Pick, PickOrDate, SkillGroups, Tags, thisMonth, years } from './Inputs';
import { SkillGaps } from './SkillGaps';
import { useAction, useSession } from './hooks';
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

const YEARS = years(new Date().getFullYear() + 6, 1965);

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
  const reading = useAction();
  const [note, setNote] = useState('');
  const stored = useSession<FillStatus>(p ? fillKey(p.id) : '');
  // A worker that was stopped half-way never reports back; do not show it as running forever.
  const status = stored?.state === 'running' && Date.now() - stored.at > 20 * 60_000 ? undefined : stored;
  const gptStep = useSession<string>('gptStep');
  const mounted = useRef(Date.now());
  useEffect(() => void getProfile().then(setP), []);
  // Save shortly after the last change, and at once when leaving the page.
  const flush = () => {
    clearTimeout(timer.current);
    const cur = latest.current;
    if (!cur) return Promise.resolve();
    return saveProfile(cur, cur.id).then(() => setState('saved'));
  };
  useEffect(() => () => void flush(), []);
  // The background finished reading the resume: take over what it filled in, keeping anything typed meanwhile.
  const doneAt = status?.state === 'done' ? status.at : 0;
  useEffect(() => {
    if (!doneAt || doneAt < mounted.current || status?.state !== 'done' || !p) return;
    void getProfile(p.id).then((saved) => {
      const cur = latest.current ?? p;
      const keep = status.filled.filter((k) => k === 'label' || !(cur[k as keyof Profile] as unknown[] | string)?.length);
      up(Object.fromEntries(keep.map((k) => [k, saved[k as keyof Profile]])) as Partial<Profile>, true);
    });
  }, [doneAt]);
  if (!p) return <p className="muted">Loading…</p>;

  function up(patch: Partial<Profile>, onLatest = false) {
    const next = { ...((onLatest && latest.current) || p), ...patch } as Profile;
    setP(next);
    latest.current = next;
    setState('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 500);
  }
  const text = (k: keyof Profile, label: string, hint?: string, placeholder?: string, type = 'text') => (
    <F label={label} hint={hint}>
      <input type={type} value={p[k] as string} placeholder={placeholder && `e.g. ${placeholder}`} onChange={(e) => up({ [k]: e.target.value } as Partial<Profile>)} />
    </F>
  );
  const pick = (k: keyof Profile, label: string, choices: readonly Choice[], empty?: string, hint?: string) => (
    <F label={label} hint={hint}>
      <Pick value={p[k] as string} choices={choices} empty={empty} onChange={(v) => up({ [k]: v } as Partial<Profile>)} />
    </F>
  );
  /** Amounts are kept as typed long ago ("170k") until changed here. */
  const amount = (k: 'salaryFloor' | 'salaryTarget', label: string, hint: string, example: number) => (
    <F label={label} hint={hint}>
      <input type="number" min={0} step={1000} value={money(p[k]) || ''} placeholder={`e.g. ${example}`} onChange={(e) => up({ [k]: e.target.value })} />
    </F>
  );
  const decline = 'Decline to answer';
  const inUs = !p.country || p.country === 'United States';
  const area = (k: keyof Profile, label: string, rows: number, hint?: string, placeholder?: string) => (
    <F label={label} hint={hint} wide>
      <textarea rows={rows} value={p[k] as string} placeholder={placeholder && `e.g. ${placeholder}`} onChange={(e) => up({ [k]: e.target.value } as Partial<Profile>)} />
    </F>
  );
  /** Fill the empty parts of the profile from its resume: contact details at once, the rest by the AI in the background. */
  const fill = async () => {
    setNote('');
    const cur = latest.current ?? p;
    up(resumePatch(cur, quickFacts(cur.resumeText), cur.resumeText), true);
    // The background reads the stored profile, so store the newest edits first.
    await flush();
    await reading.run('fill', { type: 'profile.fill', id: p.id });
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
    up({ ...file, resumeText: text }, true);
    await fill();
  };
  const isReading = reading.busy === 'fill' || status?.state === 'running';
  const readError = isReading ? '' : reading.error || (status?.state === 'error' ? status.message : '');
  const unread = !!p.resumeText.trim() && !p.work.length;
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
          {isReading ? (
            <div className="notice">
              <b>Reading your resume…</b> {gptStep ? `${gptStep}. ` : ''}This takes one to three minutes. You can leave this page; the result is saved by itself.
            </div>
          ) : readError ? (
            <div className="notice bad">
              <b>The resume could not be read completely.</b> {readError}
            </div>
          ) : note ? (
            <div className="notice">{note}</div>
          ) : status?.state === 'done' ? (
            <div className="notice ok">
              <b>Your profile is filled in from the resume.</b> Check the sections below{status.filled.includes('authorizedToWork') || p.workAuthorization ? ', especially Work authorization' : ''}, then choose the target role and add the salary.
            </div>
          ) : unread ? (
            <div className="notice">Your resume is uploaded, but the profile has not been filled in from it yet.</div>
          ) : null}
          {!!p.resumeText.trim() && (
            <p>
              <button className={unread || readError ? 'primary' : ''} disabled={isReading} onClick={() => void fill()}>
                {isReading ? 'Reading…' : readError ? 'Try again' : unread ? 'Fill in my profile from this resume' : 'Read the resume again (fills empty sections only)'}
              </button>
            </p>
          )}
          <details open={!p.resumeFileName && !p.resumeText}>
            <summary>{p.resumeText ? 'See or edit the resume text' : 'Or paste the resume as text'}</summary>
            {area('resumeText', 'Resume text', 8)}
          </details>
          {area('extraFacts', 'Extra facts for the AI', 3, 'Anything else true and useful: why startups, what you want, constraints, achievements that fit no role below.')}
        </Section>

        <Section id="basics" title="Basics" hint="Used to fill contact fields on every application.">
          <div className="grid">
            {text('firstName', 'First name')}
            {text('lastName', 'Last name')}
            {text('preferredName', 'Preferred name')}
            {pick('pronouns', 'Pronouns', PRONOUNS, 'Leave out')}
            {text('email', 'Email', 'Outreach emails are sent from this Gmail account', undefined, 'email')}
            {text('phone', 'Phone', 'Include the country code', '+1 512 555 0100', 'tel')}
            {pick('country', 'Country', COUNTRY)}
            {inUs ? pick('state', 'State', STATE) : text('state', 'State / province')}
            {text('city', 'City')}
            {text('address', 'Street address')}
            {text('postalCode', 'Postal code')}
            {pick('timezone', 'Time zone', TIMEZONE)}
            {text('linkedin', 'LinkedIn URL', undefined, 'https://linkedin.com/in/ada', 'url')}
            {text('github', 'GitHub URL', undefined, 'https://github.com/ada', 'url')}
            {text('portfolio', 'Website / portfolio', undefined, undefined, 'url')}
            {text('twitter', 'X / Twitter')}
          </div>
        </Section>

        <Section id="target" title="Target and salary" hint="What this person is going for. Only remote jobs are collected. The salary figure sent with each application is worked out per job from these two numbers and the job itself, and is never below the floor.">
          <div className="grid">
            <F label="Target role" hint="Decides which jobs are collected and what each resume puts first">
              <Pick value={p.prefs.target ?? ''} choices={Object.entries(TARGETS).map(([value, t]) => ({ value, label: t.label }))} onChange={(v) => up({ prefs: { ...p.prefs, target: v as keyof typeof TARGETS | '' } })} />
            </F>
            {pick('seniority', 'Level', SENIORITY)}
            <F label="Years of experience">
              <input type="number" min={0} max={60} value={p.yearsOfExperience.match(/\d+/)?.[0] ?? ''} onChange={(e) => up({ yearsOfExperience: e.target.value })} />
            </F>
            {text('currentTitle', 'Current title')}
            {text('currentCompany', 'Current company')}
            {amount('salaryFloor', 'Salary floor (per year)', 'The lowest figure the bot will ever answer', 140000)}
            {amount('salaryTarget', 'Salary target (per year)', 'What you want at a typical company', 170000)}
            <F label="Currency">
              <Pick value={p.salaryCurrency || 'USD'} choices={CURRENCY} empty={null} onChange={(v) => up({ salaryCurrency: v })} />
            </F>
            {!!p.salaryExpectation && text('salaryExpectation', 'Fixed salary answer (from an older version)', 'Used only when no floor and target are set. Clear it to remove this box.')}
            {pick('noticePeriod', 'Notice period', NOTICE, 'Ask me each time')}
            <F label="Earliest start" group>
              <PickOrDate value={p.earliestStartDate} choices={START} onChange={(v) => up({ earliestStartDate: v })} />
            </F>
          </div>
          <F label="Open to" group>
            <span className="inline">
              {EMPLOYMENT.map((x) => {
                const on = p.employmentTypes.split(',').map((y) => y.trim()).filter(Boolean);
                return (
                  <label className="check" key={x}>
                    <input type="checkbox" checked={on.includes(x)} onChange={(e) => up({ employmentTypes: (e.target.checked ? [...on, x] : on.filter((y) => y !== x)).join(', ') })} /> {x}
                  </label>
                );
              })}
            </span>
          </F>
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
                    <input value={w.location} placeholder="e.g. Remote / Austin, TX" onChange={(e) => set({ location: e.target.value })} />
                  </F>
                  <F label="Start" group>
                    <MonthYear label="Start" value={w.start} onChange={(start) => set({ start })} />
                  </F>
                  <F label="End" group>
                    {w.end && <MonthYear label="End" value={w.end} onChange={(end) => set({ end })} />}
                    <label className="check">
                      <input type="checkbox" checked={!w.end} onChange={(e) => set({ end: e.target.checked ? '' : thisMonth() })} /> I work here now
                    </label>
                  </F>
                </div>
                <F label="Tech used here" hint="A resume line for this job can only name tools listed here or in the text below." wide group>
                  <Tags label="Tech used here" value={w.tech} placeholder="e.g. Go, PostgreSQL, Kafka, AWS" onChange={(tech) => set({ tech })} />
                </F>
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

        <Section id="skills" title="Skills" hint="Only skills listed here or mentioned in your experience can appear on a resume.">
          <SkillGroups value={p.skills} onChange={(skills) => up({ skills })} />
          <SkillGaps p={p} up={up} />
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
                  <F label="Tech" group>
                    <Tags label="Tech" value={x.tech} placeholder="e.g. Python, React" onChange={(tech) => set({ tech })} />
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
                  <Pick value={e.degree} choices={DEGREE} onChange={(degree) => set({ degree })} />
                </F>
                <F label="Field of study">
                  <input value={e.field} onChange={(ev) => set({ field: ev.target.value })} />
                </F>
                <F label="Start year">
                  <Pick value={e.startYear} choices={YEARS} onChange={(startYear) => set({ startYear })} />
                </F>
                <F label="End year">
                  <Pick value={e.endYear} choices={YEARS} onChange={(endYear) => set({ endYear })} />
                </F>
              </div>
            )}
          </Rows>
        </Section>

        <Section id="more" title="Certifications and languages">
          <F label="Certifications" wide group>
            <Tags label="Certifications" sep={'\n'} value={p.certifications} placeholder="Type one and press Enter" onChange={(certifications) => up({ certifications })} />
          </F>
          <F label="Spoken languages, with level" wide group>
            <Tags label="Spoken languages" sep={'\n'} value={p.spokenLanguages} placeholder="e.g. English (native), then Enter" onChange={(spokenLanguages) => up({ spokenLanguages })} />
          </F>
        </Section>

        <Section id="auth" title="Work authorization" hint='These are never answered by the AI. Leave one on "Ask me each time" and the bot stops for you whenever a form asks it.'>
          <div className="grid">
            <F label={`Legally authorized to work in ${p.country === 'United States' || !p.country ? 'the United States' : p.country}?`} hint="For a job in another country the bot asks you instead">
              <YN value={p.authorizedToWork} onChange={(v) => up({ authorizedToWork: v })} />
            </F>
            <F label="Require visa sponsorship now or in future?">
              <YN value={p.requiresSponsorship} onChange={(v) => up({ requiresSponsorship: v })} />
            </F>
            <F label="Willing to relocate?">
              <YN value={p.willingToRelocate} onChange={(v) => up({ willingToRelocate: v })} />
            </F>
            {pick('workAuthorization', 'Citizenship / visa status', AUTHORIZATION, 'Ask me each time')}
          </div>
        </Section>

        <Section id="selfid" title="Voluntary self-identification" hint="Sobot finds the same answer on each form, however the form words it. Where a form has no way to decline, an optional question is left empty and a required one waits for you.">
          <div className="grid">
            {pick('gender', 'Gender', GENDER, decline)}
            {pick('race', 'Race / ethnicity', RACE, decline)}
            {pick('hispanicLatino', 'Hispanic / Latino', HISPANIC, decline)}
            {pick('veteranStatus', 'Veteran status', VETERAN, decline)}
            {pick('disabilityStatus', 'Disability status', DISABILITY, decline)}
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
