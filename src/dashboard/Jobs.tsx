import { useMemo, useState } from 'react';
import { db, patchJob } from '../shared/db';
import type { Job, JobStatus } from '../shared/types';
import { formatMoney } from '../shared/salary';
import { InterviewCard, InterviewForm } from './History';
import { JobInsight } from './JobInsight';
import { ago, useAction, when, type Data } from './hooks';

const STATUSES: JobStatus[] = ['new', 'queued', 'applying', 'needs_review', 'applied', 'interview', 'offer', 'rejected', 'skipped', 'failed'];
export const label = (s: string) => s.replace('_', ' ');

export function Jobs({ data, reload }: { data: Data; reload: () => void }) {
  const [filter, setFilter] = useState<JobStatus | 'all'>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string>();
  const [url, setUrl] = useState('');
  const { busy, error, run } = useAction(reload);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const j of data.jobs) c[j.status] = (c[j.status] ?? 0) + 1;
    return c;
  }, [data.jobs]);

  const rows = useMemo(
    () =>
      data.jobs
        .filter((j) => (filter === 'all' || j.status === filter) && (!q || `${j.company} ${j.title} ${j.location ?? ''}`.toLowerCase().includes(q.toLowerCase())))
        .sort((a, b) => b.statusAt - a.statusAt),
    [data.jobs, filter, q],
  );

  const set = (j: Job, status: JobStatus) =>
    run(j.id, async () => {
      await patchJob(j.id, { status, ...(status === 'applied' && !j.appliedAt ? { appliedAt: Date.now(), appliedVia: 'manual' as const } : {}) });
    });

  const queueAllGood = () =>
    run('bulk', async () => {
      for (const j of data.jobs) if (j.status === 'new' && j.applyUrl && (j.score ?? 0) >= minScore) await patchJob(j.id, { status: 'queued' });
    });
  const [minScore, setMinScore] = useState(70);

  return (
    <section>
      <div className="bar">
        <div className="chips">
          <button className={filter === 'all' ? 'chip on' : 'chip'} onClick={() => setFilter('all')}>
            all {data.jobs.length}
          </button>
          {STATUSES.filter((s) => counts[s]).map((s) => (
            <button key={s} className={filter === s ? 'chip on' : 'chip'} onClick={() => setFilter(s)}>
              {label(s)} {counts[s]}
            </button>
          ))}
        </div>
        <input placeholder="Search company or title" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <div className="bar">
        <form
          className="inline"
          onSubmit={(e) => {
            e.preventDefault();
            void run('add', { type: 'job.addUrl', url }).then((r) => r && setUrl(''));
          }}
        >
          <input className="wide" placeholder="Paste a Greenhouse / Lever / Ashby / Workable job URL" value={url} onChange={(e) => setUrl(e.target.value)} />
          <button disabled={!url || busy === 'add'}>{busy === 'add' ? 'Adding…' : 'Add job'}</button>
        </form>
        <span className="inline">
          <button onClick={queueAllGood} disabled={busy === 'bulk'}>
            Queue all new with score ≥
          </button>
          <input type="number" className="num" value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} />
        </span>
      </div>
      {error && <p className="err">{error}</p>}

      <table>
        <thead>
          <tr>
            <th>Company</th>
            <th>Role</th>
            <th>Fit</th>
            <th>Status</th>
            <th>Updated</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((j) => (
            <JobRow key={j.id} j={j} data={data} open={open === j.id} toggle={() => setOpen(open === j.id ? undefined : j.id)} set={set} run={run} busy={busy} />
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={6} className="muted">
                No jobs here yet. Add companies to the Watchlist, run Jobright, or paste a job URL above.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

function JobRow({ j, data, open, toggle, set, run, busy }: { j: Job; data: Data; open: boolean; toggle: () => void; set: (j: Job, s: JobStatus) => void; run: ReturnType<typeof useAction>['run']; busy: string }) {
  const contacts = data.contacts.filter((c) => c.jobIds.includes(j.id));
  const interviews = data.interviews.filter((i) => i.jobId === j.id).sort((a, b) => a.at - b.at);
  const [adding, setAdding] = useState(false);
  const reload = () => void run('reload', async () => {});
  return (
    <>
      <tr className={open ? 'open' : ''}>
        <td onClick={toggle} className="click">
          <b>{j.company}</b>
          <div className="muted">{j.source}{j.appliedVia ? ` · via ${j.appliedVia}` : ''}{interviews.length ? ` · ${interviews.length} interview${interviews.length > 1 ? 's' : ''}` : ''}</div>
        </td>
        <td onClick={toggle} className="click">
          {j.title}
          <div className="muted">{[j.location, j.salary, j.analysis?.level, j.analysis?.companyStage, j.analysis?.salaryAsk ? `ask ${formatMoney(j.analysis.salaryAsk)}` : '', j.resume ? 'resume ready' : ''].filter(Boolean).join(' · ')}</div>
        </td>
        <td title={j.scoreReason}>{j.score ?? '–'}</td>
        <td>
          <select className={`st st-${j.status}`} value={j.status} onChange={(e) => set(j, e.target.value as JobStatus)}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </select>
        </td>
        <td className="muted">{ago(j.statusAt)}</td>
        <td className="actions">
          {j.status === 'new' && j.applyUrl && <button onClick={() => set(j, 'queued')}>Queue</button>}
          <a href={j.applyUrl || j.url} target="_blank" rel="noreferrer">
            Open
          </a>
        </td>
      </tr>
      {open && (
        <tr className="detail">
          <td colSpan={6}>
            {j.error && <p className="err">{j.error}</p>}
            {j.scoreReason && <p>Fit: {j.scoreReason}</p>}
            <p className="inline">
              <label>
                Company domain{' '}
                <input
                  defaultValue={j.companyDomain ?? ''}
                  placeholder="acme.com"
                  onBlur={(e) => e.target.value !== (j.companyDomain ?? '') && void patchJob(j.id, { companyDomain: e.target.value.trim() || undefined })}
                />
              </label>
              <button disabled={busy === `c${j.id}`} onClick={() => run(`c${j.id}`, { type: 'contacts.find', jobId: j.id })}>
                {busy === `c${j.id}` ? 'Searching…' : contacts.length ? `Contacts (${contacts.length}) · search again` : 'Find contacts'}
              </button>
              <button disabled={busy === `s${j.id}`} onClick={() => run(`s${j.id}`, { type: 'job.score', id: j.id })}>
                Re-score
              </button>
              <button
                className="danger"
                onClick={() =>
                  confirm(`Delete ${j.company} / ${j.title}? It can be rediscovered later.`) &&
                  run('del', async () => {
                    const d = await db();
                    for (const i of interviews) await d.delete('interviews', i.id);
                    await d.delete('jobs', j.id);
                  })
                }
              >
                Delete
              </button>
            </p>
            <JobInsight j={j} run={run} busy={busy} />
            <textarea rows={2} placeholder="Your notes on this application" defaultValue={j.notes ?? ''} onBlur={(e) => e.target.value !== (j.notes ?? '') && void patchJob(j.id, { notes: e.target.value })} />
            <details open={interviews.length > 0}>
              <summary>Interviews ({interviews.length})</summary>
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
                <button onClick={() => setAdding(true)}>Add interview</button>
              )}
            </details>
            {(j.history?.length ?? 0) > 0 && (
              <details>
                <summary>History ({j.history!.length})</summary>
                <ul className="plain">
                  {j.history!.map((h, i) => (
                    <li key={i}>
                      <span className="muted">{when(h.at)}</span> <span className={`st st-${h.status}`}>{label(h.status)}</span> {h.note && <span className="muted">{h.note}</span>}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {contacts.length > 0 && (
              <ul>
                {contacts.map((c) => (
                  <li key={c.id}>
                    {c.name}, {c.title} · {c.email} <span className="muted">({c.emailStatus})</span>
                  </li>
                ))}
              </ul>
            )}
            {j.answers && j.answers.length > 0 && (
              <details>
                <summary>What was submitted ({j.answers.filter((a) => a.value).length} answers)</summary>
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
              </details>
            )}
            {j.description && (
              <details>
                <summary>Job description</summary>
                <pre>{j.description}</pre>
              </details>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
