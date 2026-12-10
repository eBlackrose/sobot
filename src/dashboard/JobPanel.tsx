import { useRef, useState } from 'react';
import { db, patchJob } from '../shared/db';
import { closedLine, foundLine, postedLine } from '../shared/feedText';
import { formatMoney } from '../shared/salary';
import { siteFeedName } from '../shared/sites';
import { applyWay, type Verdict } from '../shared/startup';
import type { CompanyInfo, Job, JobStatus } from '../shared/types';
import { InterviewCard, InterviewForm } from './History';
import { JobAnalysis, JobResume } from './JobInsight';
import { Logo } from './Logo';
import { when, type Data, type useAction } from './hooks';

export const STATUSES: JobStatus[] = ['new', 'queued', 'applying', 'needs_review', 'applied', 'interview', 'offer', 'rejected', 'skipped', 'failed'];
/** A status in the words the rest of the page uses. */
export const label = (s: string) => (s === 'needs_review' ? 'needs you' : s.replace('_', ' '));

const TABS = [
  ['overview', 'Overview'],
  ['resume', 'Resume'],
  ['people', 'Contacts'],
  ['activity', 'Activity'],
  ['posting', 'Posting'],
] as const;
type PanelTab = (typeof TABS)[number][0];

const VERDICT = { yes: ['ok', 'A startup by your limits'], no: ['bad', 'Not a startup by your limits'], unknown: ['', 'Not sure yet if this is a startup'] } as const;
const OUT = { Agency: 'Posted by a staffing agency', 'Other role': 'Not the kind of role in the profile', 'Not remote': 'Not a remote job', 'Other country': 'Remote, but for another country' } as const;
const site = (domain: string) => `https://${domain.replace(/^https?:\/\//, '')}`;

interface Props {
  j: Job;
  info: CompanyInfo;
  verdict: Verdict;
  data: Data;
  run: ReturnType<typeof useAction>['run'];
  busy: string;
  error: string;
  set: (j: Job, s: JobStatus) => void;
  close: () => void;
  reload: () => void;
}

/** Everything about one job, beside the list. */
export function JobPanel({ j, info, verdict, data, run, busy, error, set, close, reload }: Props) {
  const [tab, setTab] = useState<PanelTab>('overview');
  const [adding, setAdding] = useState(false);
  const [fixing, setFixing] = useState(false);
  const contacts = data.contacts.filter((c) => c.jobIds.includes(j.id));
  const interviews = data.interviews.filter((i) => i.jobId === j.id).sort((a, b) => a.at - b.at);
  const link = j.applyUrl || j.url;
  const way = applyWay(j);
  const now = Date.now();
  const posted = postedLine(j, now);
  const [tone, verdictText] = verdict.tag ? (['bad', OUT[verdict.tag]] as const) : VERDICT[verdict.kind];
  const facts: [string, React.ReactNode][] = [
    ['People', info.size],
    ['Founded', info.founded],
    ['Stage', info.stage],
    ['Money raised', info.funding],
    ['Investors', info.investors],
    ['Industry', info.industry],
    ['Based in', info.hq],
    ['Sponsors visas', info.sponsorsVisa ? 'Yes (H-1B)' : undefined],
  ];
  // One save at a time, each on top of what is stored: tabbing quickly through two fields must not lose the first.
  const saving = useRef(Promise.resolve());
  const saveInfo = (patch: CompanyInfo) =>
    void (saving.current = saving.current.then(async () => {
      const stored = await (await db()).get('jobs', j.id);
      await patchJob(j.id, { companyInfo: { ...stored?.companyInfo, ...patch } });
      reload();
    }));
  const fact = (k: 'stage' | 'size' | 'funding', name: string, example: string) => (
    <label className="field">
      <span>{name}</span>
      <input defaultValue={info[k] ?? ''} placeholder={`e.g. ${example}`} onBlur={(e) => e.target.value.trim() !== (info[k] ?? '') && saveInfo({ [k]: e.target.value.trim() || undefined })} />
    </label>
  );

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
    <aside className="jobpanel" role="dialog" aria-modal="true" aria-label={`${j.company}, ${j.title}`}>
      <div className="jp-head">
        <div className="jp-top">
          <div className="jp-name">
            <Logo j={j} big />
            <div>
              <div className="jp-company">
                {j.companyDomain ? (
                  <a href={site(j.companyDomain)} target="_blank" rel="noreferrer" title={`Open ${j.companyDomain}`}>
                    {j.company} ↗
                  </a>
                ) : (
                  j.company
                )}
              </div>
              <h2>{j.title}</h2>
            </div>
          </div>
          <span className="inline n">
            <select className={`st st-${j.status}`} value={j.status} onChange={(e) => set(j, e.target.value as JobStatus)} aria-label="Status" title="Change the status by hand">
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ))}
            </select>
            <button className="ghost sm" onClick={close} aria-label="Close" title="Close (Esc)">
              ✕
            </button>
          </span>
        </div>
        <div className="tags">
          {j.score !== undefined && <span className={`tag ${j.score >= 85 ? 'good' : j.score >= 70 ? 'warn' : ''}`}>Fit {j.score}</span>}
          <span className={`tag ${verdict.kind === 'yes' ? 'good' : verdict.kind === 'no' ? 'bad' : 'soft'}`} title={verdict.why}>
            {verdict.tag ? verdict.tag : verdict.kind === 'yes' ? 'Startup' : verdict.kind === 'no' ? 'Not a startup' : 'Startup?'}
          </span>
          {info.size && <span className="tag">{info.size} people</span>}
          {info.founded && <span className="tag">Founded {info.founded}</span>}
          {info.stage && <span className="tag">{info.stage}</span>}
          {j.location && <span className="tag soft">{j.location}</span>}
          {(j.salary || j.analysis?.salaryAsk) && <span className="tag soft">{j.salary || `ask ${formatMoney(j.analysis!.salaryAsk)}`}</span>}
          {posted && <span className="tag soft">{posted}</span>}
        </div>
        <div className="jp-actions">
          {j.status === 'new' && way !== 'self' && (
            <>
              <button className="primary" disabled={!j.applyUrl} onClick={() => set(j, 'queued')}>
                Queue to apply
              </button>
              <button onClick={() => set(j, 'skipped')}>Skip</button>
            </>
          )}
          {j.status === 'new' && way === 'self' && (
            <>
              <button className="primary" data-way="self" onClick={() => window.open(link, '_blank', 'noopener')}>
                Open the posting
              </button>
              <button onClick={() => set(j, 'applied')}>Mark as applied</button>
              <button onClick={() => set(j, 'skipped')}>Skip</button>
            </>
          )}
          {j.status === 'queued' && <button onClick={() => set(j, 'new')}>Remove from queue</button>}
          {(j.status === 'needs_review' || j.status === 'failed') && (
            <>
              <button className="primary" onClick={() => void run('open', { type: 'job.open', id: j.id })} title="Goes to the tab Sobot left open with the form filled in. If that tab is gone, the form opens again.">
                Open the form
              </button>
              <button onClick={() => set(j, 'applied')}>Mark as applied</button>
              <button onClick={() => set(j, 'skipped')}>Skip</button>
            </>
          )}
          {j.status === 'skipped' && <button onClick={() => set(j, 'new')}>Move back to New</button>}
          {(j.status === 'applied' || j.status === 'interview') && (
            <button
              onClick={() => {
                setTab('activity');
                setAdding(true);
              }}
            >
              Add interview
            </button>
          )}
          <a href={link} target="_blank" rel="noreferrer">
            Open posting ↗
          </a>
        </div>
        {j.status === 'new' && j.applyUrl && way === 'self' && <p className="muted">Sobot cannot fill the form on this site. Open the posting, apply there, then press Mark as applied.</p>}
        {j.status === 'new' && way === 'help' && <p className="muted">Sobot fills this form and leaves the Submit button to you: it does not submit on this site by itself yet.</p>}
        {j.status === 'new' && !j.applyUrl && <p className="muted">This job has no link to an application form, so Sobot cannot apply by itself. Open the posting, apply by hand, then set the status to applied.</p>}
        {j.status === 'applying' && <p className="muted">Sobot is working on this job now.</p>}
        {j.closedAt && <p className="warn">{closedLine(j, now)}.{!j.appliedAt && ' Sobot does not apply to it by itself.'}</p>}
        {(j.status === 'needs_review' || j.status === 'failed') && <p className="warn">{j.error || 'This application needs you.'} Open the form, finish it and press Submit there; Sobot records it. It will not try this job again by itself.</p>}
        {error && <p className="err">{error}</p>}
        <div className="jp-tabs" role="tablist">
          {TABS.map(([id, name]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
              {name}
              {id === 'people' && contacts.length > 0 ? ` ${contacts.length}` : ''}
              {id === 'activity' && interviews.length > 0 ? ` ${interviews.length}` : ''}
            </button>
          ))}
        </div>
      </div>

      <div className="jp-body">
        {tab === 'overview' && (
          <>
            <h4>Company</h4>
            <div className={`notice ${tone}`}>
              <b>{verdictText}.</b> {verdict.why.charAt(0).toUpperCase() + verdict.why.slice(1)}.{verdict.kind === 'unknown' && ' Press Fix if you know it.'}
            </div>
            {info.about && <p>{info.about}</p>}
            <div className="facts">
              {facts
                .filter(([k, v]) => v || k === 'People' || k === 'Founded')
                .map(([k, v]) => (
                <div key={k}>
                  <span>{k}</span>
                  <b className={v ? '' : 'none'}>{v || 'Not known'}</b>
                </div>
              ))}
            </div>
            <p className="inline links">
              {j.companyDomain && (
                <a href={site(j.companyDomain)} target="_blank" rel="noreferrer">
                  {j.companyDomain} ↗
                </a>
              )}
              {info.linkedin && (
                <a href={info.linkedin} target="_blank" rel="noreferrer">
                  LinkedIn ↗
                </a>
              )}
              {info.crunchbase && (
                <a href={info.crunchbase} target="_blank" rel="noreferrer">
                  Crunchbase ↗
                </a>
              )}
              <button className="ghost sm" onClick={() => setFixing(!fixing)} title="Correct or add the company facts by hand">
                {fixing ? 'Done' : 'Fix'}
              </button>
            </p>
            {fixing && (
            <div className="grid">
              {fact('size', 'People', '11-50')}
              <label className="field">
                <span>Founded (year)</span>
                <input
                  type="number"
                  defaultValue={info.founded ?? ''}
                  placeholder="e.g. 2023"
                  onBlur={(e) => {
                    const y = Number(e.target.value);
                    if ((y || undefined) !== info.founded) saveInfo({ founded: y >= 1800 && y <= new Date().getFullYear() ? y : undefined });
                  }}
                />
              </label>
              {fact('stage', 'Stage', 'Seed')}
              {fact('funding', 'Money raised', '$4M')}
              <label className="field">
                <span>Website</span>
                <input defaultValue={j.companyDomain ?? ''} placeholder="e.g. acme.com" onBlur={(e) => e.target.value.trim() !== (j.companyDomain ?? '') && void patchJob(j.id, { companyDomain: e.target.value.trim() || undefined }).then(reload)} />
              </label>
            </div>
            )}

            <h4>Fit</h4>
            <p>
              {j.scoreReason || (j.score === undefined ? 'Not scored yet.' : `Scored ${j.score} out of 100.`)}{' '}
              <button className="ghost sm" disabled={!!busy} onClick={() => run(`s${j.id}`, { type: 'job.score', id: j.id })}>
                {busy === `s${j.id}` ? 'Scoring…' : 'Score again'}
              </button>
            </p>

            <h4>What the job asks for</h4>
            <JobAnalysis j={j} run={run} busy={busy} />

            <h4>Your notes</h4>
            <textarea rows={3} placeholder="Only you see these" defaultValue={j.notes ?? ''} onBlur={(e) => e.target.value !== (j.notes ?? '') && void patchJob(j.id, { notes: e.target.value }).then(reload)} />
            <p>
              <button
                className="ghost sm danger"
                onClick={() =>
                  confirm(`Delete ${j.company} / ${j.title}? It can be found again later.`) &&
                  run('del', async () => {
                    const d = await db();
                    for (const i of interviews) await d.delete('interviews', i.id);
                    await d.delete('jobs', j.id);
                    close();
                  })
                }
              >
                Delete this job
              </button>
            </p>
          </>
        )}

        {tab === 'resume' && <JobResume j={j} run={run} busy={busy} />}

        {tab === 'people' && (
          <>
            <p className="inline">
              <button className={contacts.length ? 'sm' : 'primary'} disabled={!!busy} onClick={() => run(`c${j.id}`, { type: 'contacts.find', jobId: j.id })}>
                {busy === `c${j.id}` ? 'Searching…' : contacts.length ? 'Search again' : 'Find contacts'}
              </button>
              {!j.companyDomain && <span className="muted">Add the company website first (Overview, Fix): contacts are looked up by it.</span>}
            </p>
            {contacts.length === 0 && <p className="muted">No contacts yet. Sobot looks for the people who decide on hiring at {j.company}.</p>}
            <ul className="plain">
              {contacts.map((c) => (
                <li key={c.id}>
                  <b>{c.name}</b>, {c.title}
                  <div className="muted">
                    {c.email} ({c.emailStatus})
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        {tab === 'activity' && (
          <>
            <h4>Interviews</h4>
            {interviews.map((i) => (
              <InterviewCard key={i.id} iv={i} job={j} data={data} reload={reload} showJob={false} />
            ))}
            {adding ? (
              <InterviewForm
                data={data}
                jobId={j.id}
                onDone={() => {
                  setAdding(false);
                  reload();
                }}
              />
            ) : (
              <button className="sm" onClick={() => setAdding(true)}>
                Add interview
              </button>
            )}
            <h4>What happened</h4>
            <ul className="plain">
              {(j.history ?? []).map((h, i) => (
                <li key={i}>
                  <span className="muted">{when(h.at)}</span> <span className={`st st-${h.status}`}>{label(h.status)}</span> {h.note && <span className="muted">{h.note}</span>}
                </li>
              ))}
            </ul>
            {j.answers && j.answers.some((a) => a.value) && (
              <>
                <h4>What was submitted</h4>
                <dl>
                  {j.answers
                    .filter((a) => a.value)
                    .map((a, i) => (
                      <div key={i}>
                        <dt>
                          {a.label} <span className="muted">· {a.source}</span>
                        </dt>
                        <dd>{a.value}</dd>
                      </div>
                    ))}
                </dl>
              </>
            )}
          </>
        )}

        {tab === 'posting' && (
          <>
            <p className="muted">
              {/* A date without a time of day has no exact time to show. */}
              {posted && `${posted}${j.postedKind === 'day' ? '' : ` (${when(j.postedAt)})`} · `}
              {foundLine(j, now)} ({when(j.discoveredAt)}) · {j.source === 'jobright' ? 'Jobright' : j.source === 'watchlist' ? 'Companies list' : j.source === 'board' ? 'company board' : j.source === 'site' ? `via ${siteFeedName(j.via)}` : 'added by hand'}
              {j.ats !== 'other' ? ` · ${j.ats} form` : ''}
            </p>
            {j.description ? <pre className="posting">{j.description}</pre> : <p className="muted">No description was saved for this job. Open the posting to read it.</p>}
          </>
        )}
      </div>
    </aside>
    </div>
  );
}
