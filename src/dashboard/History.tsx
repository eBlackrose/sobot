import { useMemo, useState } from 'react';
import { db, saveInterview } from '../shared/db';
import type { Interview, InterviewOutcome, Job } from '../shared/types';
import { label } from './Jobs';
import { day, when, type Data } from './hooks';

const OUTCOMES: InterviewOutcome[] = ['scheduled', 'done', 'passed', 'failed', 'cancelled'];
const STAGES = ['Recruiter screen', 'Hiring manager', 'Technical', 'Take-home', 'System design', 'Onsite', 'Founder chat', 'Final', 'Offer call'];

const toInput = (ms: number) => {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};
const nextHour = () => {
  const d = new Date(Date.now() + 86_400_000);
  d.setMinutes(0, 0, 0);
  return d.getTime();
};

/** Add or edit one interview. With `jobId` the job is fixed; otherwise it is picked from the list. */
export function InterviewForm({ data, jobId, iv, onDone }: { data: Data; jobId?: string; iv?: Interview; onDone: () => void }) {
  const [f, setF] = useState<Interview>(
    () => iv ?? { id: crypto.randomUUID(), profileId: '', jobId: jobId ?? '', at: nextHour(), stage: STAGES[0], with: '', where: '', notes: '', outcome: 'scheduled', createdAt: Date.now() },
  );
  const [error, setError] = useState('');
  const jobs = useMemo(() => [...data.jobs].filter((j) => j.appliedAt || j.status === 'interview' || j.status === 'offer' || j.id === f.jobId).sort((a, b) => a.company.localeCompare(b.company)), [data.jobs, f.jobId]);
  const up = (patch: Partial<Interview>) => setF({ ...f, ...patch });
  const save = async () => {
    const job = data.jobs.find((j) => j.id === f.jobId);
    if (!job) return setError('Pick the job this interview is for.');
    if (!Number.isFinite(f.at)) return setError('Set the date and time.');
    await saveInterview({ ...f, profileId: job.profileId, stage: f.stage.trim() || 'Interview' });
    onDone();
  };
  return (
    <div className="ivform">
      {!jobId && (
        <select value={f.jobId} onChange={(e) => up({ jobId: e.target.value })}>
          <option value="">Job…</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.company} / {j.title}
            </option>
          ))}
        </select>
      )}
      <input type="datetime-local" value={Number.isFinite(f.at) ? toInput(f.at) : ''} onChange={(e) => up({ at: new Date(e.target.value).getTime() })} />
      <input list="iv-stages" placeholder="Stage" value={f.stage} onChange={(e) => up({ stage: e.target.value })} />
      <datalist id="iv-stages">
        {STAGES.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <input placeholder="With (names)" value={f.with ?? ''} onChange={(e) => up({ with: e.target.value })} />
      <input placeholder="Link or place" value={f.where ?? ''} onChange={(e) => up({ where: e.target.value })} />
      <select value={f.outcome} onChange={(e) => up({ outcome: e.target.value as InterviewOutcome })}>
        {OUTCOMES.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
      <textarea rows={2} placeholder="Notes: what they asked, what to prepare, how it went" value={f.notes ?? ''} onChange={(e) => up({ notes: e.target.value })} />
      <span className="inline">
        <button className="primary" onClick={() => void save()}>
          {iv ? 'Save' : 'Add interview'}
        </button>
        {iv && <button onClick={onDone}>Cancel</button>}
        {error && <span className="err">{error}</span>}
      </span>
    </div>
  );
}

export function InterviewCard({ iv, job, data, reload, showJob = true }: { iv: Interview; job?: Job; data: Data; reload: () => void; showJob?: boolean }) {
  const [edit, setEdit] = useState(false);
  if (edit)
    return (
      <article className="mail">
        <InterviewForm
          data={data}
          iv={iv}
          jobId={iv.jobId}
          onDone={() => {
            setEdit(false);
            reload();
          }}
        />
      </article>
    );
  const setOutcome = async (outcome: InterviewOutcome) => {
    await saveInterview({ ...iv, outcome });
    reload();
  };
  return (
    <article className="mail">
      <header>
        <div>
          <b>{when(iv.at)}</b> · {iv.stage}
          {showJob && <div>{job ? `${job.company} / ${job.title}` : 'Job deleted'}</div>}
          <div className="muted">
            {[iv.with && `with ${iv.with}`, iv.where].filter(Boolean).join(' · ')}
            {iv.where && /^https?:\/\//.test(iv.where) && (
              <>
                {' '}
                <a href={iv.where} target="_blank" rel="noreferrer">
                  open
                </a>
              </>
            )}
          </div>
        </div>
        <span className="inline">
          <select className={`st st-iv-${iv.outcome}`} value={iv.outcome} onChange={(e) => void setOutcome(e.target.value as InterviewOutcome)}>
            {OUTCOMES.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
          <button onClick={() => setEdit(true)}>Edit</button>
          <button
            className="danger"
            onClick={async () => {
              if (!confirm('Delete this interview?')) return;
              await (await db()).delete('interviews', iv.id);
              reload();
            }}
          >
            Delete
          </button>
        </span>
      </header>
      {iv.notes && <pre>{iv.notes}</pre>}
    </article>
  );
}

export function InterviewsTab({ data, reload }: { data: Data; reload: () => void }) {
  const jobs = new Map(data.jobs.map((j) => [j.id, j]));
  const now = Date.now();
  const upcoming = data.interviews.filter((i) => i.at >= now - 3_600_000 && i.outcome === 'scheduled').sort((a, b) => a.at - b.at);
  const past = data.interviews.filter((i) => !upcoming.includes(i)).sort((a, b) => b.at - a.at);
  const [formKey, setFormKey] = useState(0);
  return (
    <section>
      <div className="card">
        <b>Add an interview</b>
        <InterviewForm
          key={formKey}
          data={data}
          onDone={() => {
            setFormKey(formKey + 1);
            reload();
          }}
        />
      </div>
      <h3>Upcoming ({upcoming.length})</h3>
      {!upcoming.length && <p className="muted">Nothing scheduled.</p>}
      {upcoming.map((i) => (
        <InterviewCard key={i.id} iv={i} job={jobs.get(i.jobId)} data={data} reload={reload} />
      ))}
      <h3>Past ({past.length})</h3>
      {!past.length && <p className="muted">No past interviews yet.</p>}
      {past.map((i) => (
        <InterviewCard key={i.id} iv={i} job={jobs.get(i.jobId)} data={data} reload={reload} />
      ))}
    </section>
  );
}

type Kind = 'application' | 'interview' | 'email';
interface Entry {
  at: number;
  kind: Kind;
  job?: Job;
  text: string;
  note?: string;
}

const cell = (v: unknown) => {
  const s = String(v ?? '');
  // Stop spreadsheet apps from running a value as a formula.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function applicationsCsv(data: Pick<Data, 'jobs' | 'interviews' | 'outreach'>) {
  const head = ['Company', 'Role', 'Location', 'Status', 'Applied on', 'Applied via', 'Source', 'Fit score', 'Interviews', 'Emails sent', 'Last update', 'URL', 'Notes'];
  const rows = data.jobs
    .filter((j) => j.appliedAt || ['interview', 'offer', 'rejected'].includes(j.status))
    .sort((a, b) => (b.appliedAt ?? b.statusAt) - (a.appliedAt ?? a.statusAt))
    .map((j) => [
      j.company,
      j.title,
      j.location,
      label(j.status),
      j.appliedAt ? new Date(j.appliedAt).toISOString().slice(0, 10) : '',
      j.appliedVia,
      j.source,
      j.score,
      data.interviews.filter((i) => i.jobId === j.id).length,
      data.outreach.filter((o) => o.jobId === j.id && (o.status === 'sent' || o.status === 'replied')).length,
      new Date(j.statusAt).toISOString().slice(0, 10),
      j.applyUrl || j.url,
      j.notes,
    ]);
  return [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

/** Everything that happened, newest first: status changes, interviews and emails. */
export function HistoryTab({ data }: { data: Data }) {
  const [kind, setKind] = useState<Kind | 'all'>('all');
  const [q, setQ] = useState('');
  const entries = useMemo(() => {
    const jobs = new Map(data.jobs.map((j) => [j.id, j]));
    const out: Entry[] = [];
    for (const j of data.jobs) {
      const hist = j.history?.length ? j.history : [{ at: j.appliedAt ?? j.statusAt, status: j.status, note: undefined }];
      for (const h of hist) {
        if (h.status === 'new' || h.status === 'applying') continue;
        out.push({ at: h.at, kind: 'application', job: j, text: h.status === 'applied' ? `Applied${j.appliedVia ? ` via ${j.appliedVia}` : ''}` : `Status: ${label(h.status)}`, note: h.note });
      }
    }
    for (const i of data.interviews) out.push({ at: i.at, kind: 'interview', job: jobs.get(i.jobId), text: `${i.stage} (${i.outcome})`, note: [i.with && `with ${i.with}`, i.notes].filter(Boolean).join(' · ') });
    for (const o of data.outreach) {
      if (!o.sentAt) continue;
      out.push({ at: o.sentAt, kind: 'email', job: jobs.get(o.jobId), text: `${o.step > 0 ? 'Follow-up' : 'Email'} sent to ${o.to}${o.status === 'replied' ? ' (replied)' : ''}`, note: o.subject });
    }
    return out.sort((a, b) => b.at - a.at);
  }, [data]);
  const shown = entries.filter((e) => (kind === 'all' || e.kind === kind) && (!q || `${e.job?.company} ${e.job?.title} ${e.text}`.toLowerCase().includes(q.toLowerCase()))).slice(0, 500);
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿', applicationsCsv(data)], { type: 'text/csv' }));
    a.download = `applications-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };
  let lastDay = '';
  return (
    <section>
      <div className="bar">
        <div className="chips">
          {(['all', 'application', 'interview', 'email'] as const).map((k) => (
            <button key={k} className={kind === k ? 'chip on' : 'chip'} onClick={() => setKind(k)}>
              {k === 'all' ? 'everything' : `${k}s`}
            </button>
          ))}
        </div>
        <span className="inline">
          <input placeholder="Search company or role" value={q} onChange={(e) => setQ(e.target.value)} />
          <button onClick={download}>Export applications (CSV)</button>
        </span>
      </div>
      {!shown.length && <p className="muted">Nothing yet. Applications, interviews and sent emails show up here as they happen.</p>}
      <div className="timeline">
        {shown.map((e, i) => {
          const d = day(e.at);
          const head = d !== lastDay;
          lastDay = d;
          return (
            <div key={i}>
              {head && <h3>{d}</h3>}
              <div className={`tl tl-${e.kind}`}>
                <span className="muted nowrap">{new Date(e.at).toLocaleTimeString([], { timeStyle: 'short' })}</span>
                <div>
                  <b>{e.job ? `${e.job.company} / ${e.job.title}` : 'Deleted job'}</b>
                  <div>{e.text}</div>
                  {e.note && <div className="muted">{e.note}</div>}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
