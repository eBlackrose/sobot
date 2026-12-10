import { useEffect, useState } from 'react';
import { db } from '../shared/db';
import { send } from '../shared/messages';
import { waitingWhy } from '../shared/email';
import { DEFAULT_SETTINGS, getSettings, saveSettings } from '../shared/settings';
import type { Contact, Outreach, OutreachStatus, Settings } from '../shared/types';
import { ago, useAction, useProfiles, useSession, type Data } from './hooks';

const CLIENT_ID = /^[\w-]+\.apps\.googleusercontent\.com$/;

/** Google lets an app send email only with a "client ID" from a Google account. Getting one takes a few minutes, once. */
function GmailSetup({ onSaved }: { onSaved: () => void }) {
  const [id, setId] = useState('');
  const [copied, setCopied] = useState(false);
  const back = chrome.identity.getRedirectURL();
  const ok = CLIENT_ID.test(id.trim());
  const link = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noreferrer">
      {text} ↗
    </a>
  );
  return (
    <div className="card" id="gmail-setup">
      <b>Connect Gmail: one-time setup, about 5 minutes</b>
      <p className="muted">Google only lets an app send email with a "client ID" that belongs to a Google account. You make one for yourself, once. Sobot never sees your password. It is allowed two things: send email, and read your inbox to see who answered, so nobody gets a follow-up after replying. It never changes or deletes anything in your mailbox.</p>
      <ol className="steps">
        <li>
          {link('https://console.cloud.google.com/projectcreate', 'Create a Google Cloud project')}. Any name will do, for example "Sobot". Use the Google account you will send from.
        </li>
        <li>{link('https://console.cloud.google.com/apis/library/gmail.googleapis.com', 'Open the Gmail API page')} and press <b>Enable</b>.</li>
        <li>
          {link('https://console.cloud.google.com/auth/overview', 'Open Google Auth Platform')} and press <b>Get started</b>. App name: Sobot. Audience: <b>External</b>.
        </li>
        <li>
          {link('https://console.cloud.google.com/auth/audience', 'Open the Audience page')}, press <b>Add users</b> under <b>Test users</b> and add the Gmail address you will send from. Without this Google answers "Access blocked" (Error 403: access_denied) when you connect.
        </li>
        <li>
          {link('https://console.cloud.google.com/auth/clients/create', 'Create a client')}. Application type: <b>Web application</b>. Under <b>Authorised redirect URIs</b> add this address:
          <div className="copy">
            <code>{back}</code>
            <button className="sm" onClick={() => void navigator.clipboard.writeText(back).then(() => setCopied(true))}>
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </li>
        <li>
          Google now shows a <b>Client ID</b> ending in ".apps.googleusercontent.com". Paste it here:
          <div className="copy">
            <input className="wide" placeholder="e.g. 1234567890-abc123.apps.googleusercontent.com" value={id} onChange={(e) => setId(e.target.value)} />
            <button className="primary" disabled={!ok} onClick={() => void saveSettings({ googleClientId: id.trim() }).then(onSaved)}>
              Save
            </button>
          </div>
          {id.trim() && !ok && <p className="err">That does not look like a client ID. It ends in ".apps.googleusercontent.com". The "client secret" is not needed.</p>}
        </li>
      </ol>
      <p className="muted">
        When you connect, Google warns that it "hasn't verified this app". That is expected for an app you made yourself: press <b>Continue</b>, and tick both boxes (send email, read email) if Google shows them. If Google asks you to connect again every week, press <b>Publish app</b> on the Audience page.
      </p>
    </div>
  );
}

/** Chrome's own prompt for reading company websites, which the emails are written from. */
function SiteAccess() {
  const [ok, setOk] = useState<boolean>();
  useEffect(() => void chrome.permissions.contains({ origins: ['https://*/*'] }).then(setOk), []);
  if (ok === undefined) return null;
  return ok ? (
    <p className="muted" id="site-access">
      Before writing to someone, Sobot reads their company's own website (front page and about page, once per company), so the email is about their business.
    </p>
  ) : (
    <p className="notice warn" id="site-access">
      Emails are better when Sobot may read each company's own website first (front page and about page, once per company). Chrome asks you once.{' '}
      <button className="sm" onClick={() => void chrome.permissions.request({ origins: ['https://*/*'] }).then(setOk)}>
        Allow reading company websites
      </button>
    </p>
  );
}

const MODES: [Settings['outreach'], string, string][] = [
  ['off', 'Off', 'No contact search, no emails, no follow-ups. No RocketReach or ContactOut credits are used.'],
  ['draft', 'Write drafts', 'After each application Sobot finds the people who hire and writes to them. Nothing is sent until you approve it.'],
  ['send', 'Send by itself', 'While autopilot is on, emails go out without your approval, within the daily limit and hours in Settings, including drafts written earlier. With autopilot off they wait for you.'],
];

/** The one switch for outreach, on the Emails page and in Settings. */
export function OutreachMode({ s, onChange }: { s: Settings; onChange: (m: Settings['outreach']) => void }) {
  return (
    <div id="outreach-mode">
      <div className="chips" role="radiogroup" aria-label="Outreach">
        {MODES.map(([id, name]) => (
          <button key={id} type="button" role="radio" aria-checked={s.outreach === id} data-mode={id} className={s.outreach === id ? 'chip on' : 'chip'} onClick={() => onChange(id)}>
            {name}
          </button>
        ))}
      </div>
      <p className="muted">{MODES.find(([id]) => id === s.outreach)?.[2]}</p>
    </div>
  );
}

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
  // Drafts that were held back for a reason (an unverified address) are left for a decision one by one.
  const drafts = data.outreach.filter((o) => o.status === 'draft' && !o.error);
  const [note, setNote] = useState('');
  const [s, setS] = useState(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);
  const loadSettings = () =>
    void getSettings().then((x) => {
      setS(x);
      setReady(true);
    });
  useEffect(loadSettings, []);
  const { activeId } = useProfiles();
  const token = useSession<{ exp: number; read?: boolean }>(activeId ? `gmailToken:${activeId}` : '');
  const connected = !!token && token.exp > Date.now();
  const [inbox, setInbox] = useState('');

  return (
    <section>
      <div className="card">
        <b>Outreach to contacts</b>
        {ready && <OutreachMode s={s} onChange={(outreach) => void saveSettings({ outreach }).then(setS)} />}
        {ready && drafts.length + approved > 0 && waitingWhy(s, connected) && (
          <p className="notice warn" id="waiting-why">
            {drafts.length + approved} written, not sent. {waitingWhy(s, connected)}
          </p>
        )}
        {ready && s.outreach !== 'off' && <SiteAccess />}
      </div>
      <div className="bar">
        <div className="chips">
          {(['queue', 'sent', 'all'] as const).map((s) => (
            <button key={s} className={show === s ? 'chip on' : 'chip'} onClick={() => setShow(s)}>
              {s === 'queue' ? 'review queue' : s}
            </button>
          ))}
        </div>
        <span className="inline">
          {connected && <span className="ok">Gmail connected</span>}
          <button onClick={() => run('gmail', { type: 'gmail.connect' })} disabled={busy === 'gmail' || !s.googleClientId} title={s.googleClientId ? undefined : 'Follow the steps below first'}>
            {busy === 'gmail' ? 'Waiting for Google…' : connected ? 'Connect again' : 'Connect Gmail'}
          </button>
          {connected && token.read && (
            <button disabled={busy === 'inbox'} title="Looks for answers to the emails Sobot sent and to your applications. Sobot also does this by itself every half hour." onClick={() => run<string>('inbox', { type: 'inbox.check' }).then((r) => r && setInbox(r))}>
              {busy === 'inbox' ? 'Reading…' : 'Check inbox now'}
            </button>
          )}
          {drafts.length > 1 && (
            <button
              id="approve-all"
              disabled={busy === 'all'}
              title="Approves every draft as it is written now. Drafts held back for a reason, such as an unverified address, stay drafts."
              onClick={() =>
                void run('all', async () => {
                  for (const o of drafts) await put({ ...o, status: 'approved' });
                })
              }
            >
              Approve all {drafts.length} drafts
            </button>
          )}
          <button className="primary" disabled={!approved || busy === 'send'} onClick={() => run<string>('send', { type: 'outreach.sendApproved' }).then((r) => r && setNote(r))}>
            {busy === 'send' ? 'Sending…' : `Send ${approved} approved`}
          </button>
        </span>
      </div>
      {error && <p className="err">{error}</p>}
      {ready && !s.googleClientId && s.outreach !== 'off' && <GmailSetup onSaved={loadSettings} />}
      {ready && !!s.googleClientId && !connected && s.outreach !== 'off' && <p className="muted">Setup is done. Press Connect Gmail and choose the account to send from.</p>}
      {connected && !token.read && s.outreach !== 'off' && (
        <p className="err" id="no-read">
          Sobot can send email but may not read your inbox, so it cannot see who answered and no follow-up is sent. Press Connect again and tick the box that lets Sobot read email.
        </p>
      )}
      {inbox && <p className="muted">{inbox}</p>}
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
                {o.step === 0 && <FollowUpNote o={o} />}
                {o.error && <p className="muted">{o.error}</p>}
                {o.status === 'sent' && !o.stop && <button onClick={() => void put({ ...o, status: 'replied' }).then(reload)}>Mark replied (stops follow-ups)</button>}
              </>
            )}
          </article>
        );
      })}
    </section>
  );
}

/** Edits are held locally and written with every action, so a save can never race a button press. */
/** What Sobot knows about answers to a first email, in one line. */
function FollowUpNote({ o }: { o: Outreach }) {
  const text =
    o.status === 'replied'
      ? `Answered${o.repliedAt ? ` ${ago(o.repliedAt)}` : ''}. No follow-up.`
      : o.stop
        ? o.stop
        : o.awayAt
          ? `An automatic "away" reply came in ${ago(o.awayAt)}. The follow-up waits.`
          : o.checkedAt
            ? `No answer yet. Inbox checked ${ago(o.checkedAt)}.`
            : '';
  return text ? <p className="muted followup-note">{text}</p> : null;
}

function Editor({ o, busy, run, reload }: { o: Outreach; busy: string; run: ReturnType<typeof useAction>['run']; reload: () => void }) {
  const [subject, setSubject] = useState(o.subject);
  const [body, setBody] = useState(o.body);
  const cur = (patch: Partial<Outreach> = {}): Outreach => ({ ...o, subject, body, ...patch });
  const save = (patch: Partial<Outreach> = {}) => put(cur(patch)).then(reload);
  // Held back by the sender for an unverified address: approving it now is the person's decision to send it anyway.
  const held = /could not be verified|^Held:/.test(o.error ?? '');
  return (
    <>
      <input className="wide" value={subject} onChange={(e) => setSubject(e.target.value)} onBlur={() => void save()} />
      <textarea rows={Math.min(20, Math.max(6, body.split('\n').length + 2))} value={body} onChange={(e) => setBody(e.target.value)} onBlur={() => void save()} />
      {o.error && <p className="err">{o.error}</p>}
      <div className="inline">
        {o.status !== 'approved' ? (
          <button className="primary" onClick={() => void save({ status: 'approved', error: undefined, anyway: held || o.anyway })}>
            {held ? 'Approve anyway' : 'Approve'}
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
