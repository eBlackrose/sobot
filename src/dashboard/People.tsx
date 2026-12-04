import { useState } from 'react';
import { db } from '../shared/db';
import { send } from '../shared/messages';
import type { Contact, Outreach, OutreachStatus } from '../shared/types';
import { ago, useAction, type Data } from './hooks';

const put = async (o: Outreach) => void (await (await db()).put('outreach', o));

export function OutreachTab({ data, reload }: { data: Data; reload: () => void }) {
  const { busy, error, run } = useAction(reload);
  const [show, setShow] = useState<'queue' | 'sent' | 'all'>('queue');
  const jobs = new Map(data.jobs.map((j) => [j.id, j]));
  const contacts = new Map(data.contacts.map((c) => [c.id, c]));
  const queueStates: OutreachStatus[] = ['draft', 'approved', 'failed', 'sending'];
  const rows = data.outreach
    .filter((o) => (show === 'all' ? true : show === 'sent' ? o.status === 'sent' || o.status === 'replied' : queueStates.includes(o.status)))
    .sort((a, b) => (b.sentAt ?? b.createdAt) - (a.sentAt ?? a.createdAt));
  const approved = data.outreach.filter((o) => o.status === 'approved').length;
  const [note, setNote] = useState('');

  return (
    <section>
      <div className="bar">
        <div className="chips">
          {(['queue', 'sent', 'all'] as const).map((s) => (
            <button key={s} className={show === s ? 'chip on' : 'chip'} onClick={() => setShow(s)}>
              {s === 'queue' ? 'review queue' : s}
            </button>
          ))}
        </div>
        <span className="inline">
          <button onClick={() => run('gmail', { type: 'gmail.connect' })} disabled={busy === 'gmail'}>
            Connect Gmail
          </button>
          <button className="primary" disabled={!approved || busy === 'send'} onClick={() => run<string>('send', { type: 'outreach.sendApproved' }).then((r) => r && setNote(r))}>
            {busy === 'send' ? 'Sending…' : `Send ${approved} approved`}
          </button>
        </span>
      </div>
      {error && <p className="err">{error}</p>}
      {note && <p className="muted">{note} Emails go out one at a time with a few minutes between them; you can close this page.</p>}
      {!rows.length && <p className="muted">Nothing here. Drafts appear after an application is recorded and contacts are found.</p>}
      {rows.map((o) => {
        const c = contacts.get(o.contactId);
        const j = jobs.get(o.jobId);
        const editable = o.status === 'draft' || o.status === 'approved' || o.status === 'failed';
        return (
          <article key={o.id} className="mail">
            <header>
              <div>
                <b>{c?.name ?? o.to}</b> <span className="muted">{c?.title}</span>
                <div className="muted">
                  {o.to} · {j ? `${j.company} / ${j.title}` : ''} {o.step > 0 && '· follow-up'}
                </div>
              </div>
              <span className={`st st-${o.status}`}>{o.status}</span>
            </header>
            {editable ? (
              <Editor key={o.id} o={o} busy={busy} run={run} reload={reload} />
            ) : (
              <>
                <p>
                  <b>{o.subject}</b> <span className="muted">{ago(o.sentAt)}</span>
                </p>
                <pre>{o.body}</pre>
                {o.status === 'sent' && <button onClick={() => void put({ ...o, status: 'replied' }).then(reload)}>Mark replied (stops follow-ups)</button>}
              </>
            )}
          </article>
        );
      })}
    </section>
  );
}

/** Edits are held locally and written with every action, so a save can never race a button press. */
function Editor({ o, busy, run, reload }: { o: Outreach; busy: string; run: ReturnType<typeof useAction>['run']; reload: () => void }) {
  const [subject, setSubject] = useState(o.subject);
  const [body, setBody] = useState(o.body);
  const cur = (patch: Partial<Outreach> = {}): Outreach => ({ ...o, subject, body, ...patch });
  const save = (patch: Partial<Outreach> = {}) => put(cur(patch)).then(reload);
  return (
    <>
      <input className="wide" value={subject} onChange={(e) => setSubject(e.target.value)} onBlur={() => void save()} />
      <textarea rows={8} value={body} onChange={(e) => setBody(e.target.value)} onBlur={() => void save()} />
      {o.error && <p className="err">{o.error}</p>}
      <div className="inline">
        {o.status !== 'approved' ? (
          <button className="primary" onClick={() => void save({ status: 'approved', error: undefined })}>
            Approve
          </button>
        ) : (
          <button onClick={() => void save({ status: 'draft' })}>Unapprove</button>
        )}
        <button
          disabled={busy === o.id}
          onClick={() =>
            run(o.id, async () => {
              await put(cur());
              await send({ type: 'outreach.send', id: o.id });
            })
          }
        >
          {busy === o.id ? 'Sending…' : 'Send now'}
        </button>
        <button
          disabled={busy === `r${o.id}`}
          onClick={() =>
            run(`r${o.id}`, async () => {
              await send({ type: 'outreach.draft', jobId: o.jobId, contactId: o.contactId });
              await (await db()).delete('outreach', o.id);
            })
          }
        >
          {busy === `r${o.id}` ? 'Rewriting…' : 'Rewrite'}
        </button>
        <button onClick={() => void save({ status: 'skipped' })}>Skip</button>
      </div>
    </>
  );
}

export function ContactsTab({ data, reload }: { data: Data; reload: () => void }) {
  const { busy, error, run } = useAction(reload);
  const [q, setQ] = useState('');
  const jobs = new Map(data.jobs.map((j) => [j.id, j]));
  const rows = data.contacts.filter((c) => !q || `${c.name} ${c.company} ${c.title} ${c.email}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.createdAt - a.createdAt);
  const save = async (c: Contact) => {
    await (await db()).put('contacts', c);
    reload();
  };
  const exportCsv = () => {
    const esc = (s: unknown) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const lines = [['name', 'title', 'company', 'email', 'email_status', 'linkedin', 'source'].join(','), ...rows.map((c) => [c.name, c.title, c.company, c.email, c.emailStatus, c.linkedin, c.source].map(esc).join(','))];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    a.download = 'sobot-contacts.csv';
    a.click();
  };
  return (
    <section>
      <div className="bar">
        <input placeholder="Search contacts" value={q} onChange={(e) => setQ(e.target.value)} />
        <button onClick={exportCsv}>Export CSV</button>
      </div>
      {error && <p className="err">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Company</th>
            <th>Email</th>
            <th>Emails</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const mails = data.outreach.filter((o) => o.contactId === c.id);
            const job = c.jobIds.map((id) => jobs.get(id)).find(Boolean);
            return (
              <tr key={c.id} className={c.doNotContact ? 'dim' : ''}>
                <td>
                  <b>{c.name}</b>
                  <div className="muted">{c.title}</div>
                </td>
                <td>
                  {c.company}
                  <div className="muted">{c.domain}</div>
                </td>
                <td>
                  {c.email} <span className={`st st-${c.emailStatus}`}>{c.emailStatus}</span>
                  <div className="muted">
                    {c.source}
                    {c.linkedin && (
                      <>
                        {' · '}
                        <a href={c.linkedin.startsWith('http') ? c.linkedin : `https://${c.linkedin}`} target="_blank" rel="noreferrer">
                          LinkedIn
                        </a>
                      </>
                    )}
                  </div>
                </td>
                <td className="muted">{mails.length ? mails.map((m) => m.status).join(', ') : 'none'}</td>
                <td className="actions">
                  {job && c.email && !c.doNotContact && (
                    <button disabled={busy === c.id} onClick={() => run(c.id, { type: 'outreach.draft', jobId: job.id, contactId: c.id })}>
                      {busy === c.id ? 'Drafting…' : 'Draft email'}
                    </button>
                  )}
                  <button onClick={() => void save({ ...c, doNotContact: !c.doNotContact })}>{c.doNotContact ? 'Allow contact' : 'Do not contact'}</button>
                </td>
              </tr>
            );
          })}
          {!rows.length && (
            <tr>
              <td colSpan={5} className="muted">
                No contacts yet. They are found automatically after each application, or from a job's detail row.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
