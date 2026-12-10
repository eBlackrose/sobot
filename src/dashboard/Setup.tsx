import { useEffect, useMemo, useState } from 'react';
import { reusableAnswer } from '../shared/classify';
import { db, exportAll, importAll } from '../shared/db';
import { boardOfJob } from '../shared/feedText';
import { send } from '../shared/messages';
import { DEFAULT_SETTINGS, exportSetup, getProfile, getSettings, importSetup, saveSettings } from '../shared/settings';
import { TONE } from '../shared/options';
import type { Settings } from '../shared/types';
import { FeedCard } from './Feed';
import { Field, Pick, Tags } from './Inputs';
import { OutreachMode } from './People';
import { ago, useAction, type Data } from './hooks';

export function SettingsTab() {
  const [s, setS] = useState<Settings>(DEFAULT_SETTINGS);
  const [msg, setMsg] = useState('');
  const { busy, error, run } = useAction();
  const [who, setWho] = useState('');
  useEffect(() => void getSettings().then(setS), []);
  useEffect(() => void getProfile().then((p) => setWho(p.label)), []);
  const up = (patch: Partial<Settings>) => {
    setS({ ...s, ...patch });
    void saveSettings(patch);
  };
  const text = (k: keyof Settings, label: string, hint?: string, type = 'text') => (
    <Field label={label} hint={hint}>
      <input type={type} value={s[k] as string | number} onChange={(e) => up({ [k]: type === 'number' ? Number(e.target.value) : e.target.value } as Partial<Settings>)} />
    </Field>
  );
  const tags = (k: 'titleInclude' | 'titleExclude' | 'contactTitles', label: string, hint: string, placeholder: string) => (
    <Field label={label} hint={hint} wide group>
      <Tags label={label} value={s[k]} placeholder={placeholder} onChange={(v) => up({ [k]: v })} />
    </Field>
  );
  const check = (k: keyof Settings, label: string) => (
    <label className="check">
      <input type="checkbox" checked={s[k] as boolean} onChange={(e) => up({ [k]: e.target.checked } as Partial<Settings>)} /> {label}
    </label>
  );
  const exportData = async () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...(await exportAll()), setup: await exportSetup() }, null, 1)], { type: 'application/json' }));
    a.download = `sobot-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  const importData = async (f?: File) => {
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const people = await importSetup(data.setup);
      await importAll(data);
      setMsg(`Backup imported${people ? `, with ${people} profile(s)` : ''}. API keys are not part of a backup: add them again above if this is a new computer.`);
    } catch {
      setMsg('That file could not be read as a Sobot backup. Choose the .json file that "Export all data" saved.');
    }
  };

  return (
    <section className="form settings">
      <h3>AI engine</h3>
      <div className="grid">
        <Field label="Where answers come from" hint="ChatGPT uses your subscription through a pinned chatgpt.com tab. The API is faster and steadier but billed per use.">
          <select value={s.aiProvider} onChange={(e) => up({ aiProvider: e.target.value as Settings['aiProvider'] })}>
            <option value="chatgpt">ChatGPT in a browser tab (your subscription)</option>
            <option value="openai">OpenAI API key</option>
          </select>
        </Field>
        {s.aiProvider === 'chatgpt' ? (
          <>
            {text('chatgptModel', 'ChatGPT model (optional)', 'Model name as it appears in the ChatGPT address bar; empty = your default')}
          </>
        ) : (
          <>
            {text('openaiKey', 'OpenAI API key', undefined, 'password')}
            {text('openaiModel', 'OpenAI model', 'Any chat model your key can use')}
          </>
        )}
      </div>
      {s.aiProvider === 'chatgpt' && (
        <>
          {check('chatgptTemporary', 'Use temporary chats, so the bot does not fill your ChatGPT history')}
          <p className="muted">Stay signed in to chatgpt.com in this browser and leave the pinned ChatGPT tab open. If ChatGPT stalls in the background, the bot brings that tab to the front for a moment.</p>
        </>
      )}

      <h3>API keys</h3>
      <p className="muted">Keys are stored in this browser profile only and sent only to their own service.</p>
      <div className="grid">
        {text('rocketreachKey', 'RocketReach API key', 'Used first when set; each revealed contact uses one export', 'password')}
        {text('contactoutKey', 'ContactOut API key', 'Fills in when RocketReach has no usable work email', 'password')}
        {text('apolloKey', 'Apollo API key (optional)', 'People search needs a master key', 'password')}
        {text('hunterKey', 'Hunter API key (optional)', undefined, 'password')}
        {text('googleClientId', 'Google client ID (for Gmail)', 'The Emails page shows how to get one, step by step')}
      </div>
      <p className="inline">
        <button disabled={busy === 'llm'} onClick={() => run('llm', { type: 'llm.test' }).then((r) => r && setMsg(`AI engine works (replied "${String(r).slice(0, 20)}")`))}>
          {busy === 'llm' ? 'Testing…' : s.aiProvider === 'chatgpt' ? 'Test ChatGPT' : 'Test OpenAI'}
        </button>
        <button disabled={busy === 'gmail'} onClick={() => run('gmail', { type: 'gmail.connect' }).then((r) => r && setMsg('Gmail connected'))}>
          Connect Gmail
        </button>
        <span className="ok">{msg}</span>
      </p>
      {error && <p className="err">{error}</p>}

      <h3>Autopilot</h3>
      <p className="muted">With autopilot on, Sobot checks Jobright and the job boards of your companies by itself, queues the new jobs that pass your rules, applies and submits. A job is queued only when it is remote, its title fits the target role, its form is one Sobot fills by itself, its fit is at or above your minimum fit score, and it is not from a staffing agency or a company over your startup limits. Chrome has to stay open.</p>
      <p className="muted">
        Autopilot is <b>{s.autopilot ? 'on' : 'off'}</b>. Turn it on and off with the switch at the top of every page.
      </p>
      <div className="grid">{text('jobrightIntervalMin', 'Look for new jobs every (minutes, at least 10)', 'New postings get the most attention in their first day, so a short wait pays off', 'number')}</div>
      {check('autoApplyUnknown', 'Also apply when the company size or founding year is unknown (never when one is over your limit)')}

      <h3>Applying</h3>
      <div className="grid">
        <Field label="Mode" hint={s.autopilot ? 'Autopilot is on, so Sobot submits by itself whatever is chosen here.' : 'Review: the bot fills, you press Submit. Auto: the bot submits when nothing needs you.'}>
          <select value={s.applyMode} onChange={(e) => up({ applyMode: e.target.value as Settings['applyMode'] })}>
            <option value="review">Review before submit</option>
            <option value="auto">Fully automatic</option>
          </select>
        </Field>
        <Field label="How sure the AI must be to submit" hint="Below this, the form waits for you">
          <Pick
            value={String(s.autoSubmitMinConfidence)}
            empty={null}
            choices={[
              { value: '0.7', label: 'Relaxed: fewer forms wait for you' },
              { value: '0.8', label: 'Normal' },
              { value: '0.9', label: 'Strict: more forms wait for you' },
            ]}
            onChange={(v) => up({ autoSubmitMinConfidence: Number(v) })}
          />
        </Field>
        {text('dailyApplyCap', 'Max applications per day', undefined, 'number')}
        {text('applyPerCompanyDays', 'Days before autopilot applies to another job at the same company (0 = no limit)', undefined, 'number')}
        {text('applyDelaySec', 'Seconds between applications (min 30)', undefined, 'number')}
      </div>
      {check('tailorResume', 'Write a resume for each job and upload that (needs the work history in the profile). Off = always upload the uploaded resume file.')}

      <h3>Job filters for {who}</h3>
      <p className="muted">Only remote jobs whose title fits the target role are collected. The target role is in My profile. These filters, the outreach switch and the email signature are saved per profile.</p>
      {tags('titleExclude', 'Skip titles containing', 'These win over everything else', 'e.g. intern, director')}
      {tags('titleInclude', 'Also accept titles containing', 'Besides the titles that belong to the target role', 'e.g. solutions engineer')}
      <div className="grid">
        {text('minScore', 'Minimum fit score to suggest (0-100)', undefined, 'number')}
      </div>

      <h3>What counts as a startup for {who}</h3>
      <p className="muted">New jobs at companies over these limits, and jobs posted by staffing agencies, are kept apart under "Filtered out" on the Jobs page and are never queued with the rest.</p>
      <div className="grid">
        {text('startupMaxSize', 'At most this many people', undefined, 'number')}
        {text('startupMaxAge', 'Founded at most this many years ago', undefined, 'number')}
      </div>

      <h3>Contacts and outreach for {who}</h3>
      <Field label="Outreach" group>
        <OutreachMode s={s} onChange={(outreach) => up({ outreach })} />
      </Field>
      {s.outreach !== 'off' && (
      <>
      {tags('contactTitles', 'Who to contact', 'The first one is looked for first', 'e.g. CTO')}
      <div className="grid">
        {text('contactsPerCompany', 'Contacts per company', 'Each costs one RocketReach export or Apollo credit', 'number')}
        {text('dailyEmailCap', 'Max emails per day, per person', 'Keep it low: 10-20 personal emails a day looks like a person, 100 looks like a campaign', 'number')}
        {text('emailGapMinMin', 'Shortest wait between emails (minutes)', undefined, 'number')}
        {text('emailGapMaxMin', 'Longest wait between emails (minutes)', undefined, 'number')}
        {text('followUpDays', 'Draft a follow-up after (days, 0 = never)', undefined, 'number')}
        <Field label="Email tone">
          <Pick value={s.outreachTone} choices={TONE} empty={null} onChange={(v) => up({ outreachTone: v })} />
        </Field>
      </div>
      <Field label="Email signature" hint="Empty = name, LinkedIn and portfolio from your profile. No phone number.">
        <textarea rows={3} value={s.senderSignature} onChange={(e) => up({ senderSignature: e.target.value })} />
      </Field>
      {check('emailWarmup', 'Start new addresses slowly: 5 a day in the first week, 10 in the second, then the full limit')}
      {check('emailBusinessHours', 'Send only on weekdays between 8:00 and 18:00')}
      {check('emailSendRisky', 'Also send to addresses that could not be verified (bounces hurt your sending address)')}
      </>
      )}

      <details>
        <summary>Advanced: Jobright page</summary>
        <p className="muted">Leave these alone unless an import misses jobs.</p>
        <div className="grid">
          {text('jobrightPerRun', 'Max auto-apply clicks per run', undefined, 'number')}
          {text('jobrightApplyPattern', 'Auto-apply button text (pattern)', 'Only a button matching this is ever clicked. "Apply with Autofill" is never clicked: it just opens the employer page.')}
          {text('jobrightCardSelector', 'Job card selector (optional)', 'Only if the built-in detection misses jobs')}
        </div>
      </details>

      <h3>Backup</h3>
      <p className="muted">Everything is kept in this browser's own database on this computer; nothing is stored on a server. The backup file holds the profiles, settings, jobs, contacts, emails and saved answers, without the API keys. Save one now and then, and before moving to another computer.</p>
      <p className="inline">
        <button onClick={exportData}>Export all data</button>
        <label className="filebtn">
          Import backup
          <input type="file" accept=".json" hidden onChange={(e) => void importData(e.target.files?.[0])} />
        </label>
      </p>
    </section>
  );
}

export function WatchTab({ data, reload }: { data: Data; reload: () => void }) {
  const [input, setInput] = useState('');
  const [domain, setDomain] = useState('');
  const { busy, error, run } = useAction(reload);
  // Counted by the board a job's link is on: the company name on a job may be spelled another way than the one here.
  const found = useMemo(() => {
    const per = new Map<string, number>();
    for (const j of data.jobs) {
      const b = boardOfJob(j);
      if (b) per.set(b, (per.get(b) ?? 0) + 1);
    }
    return per;
  }, [data.jobs]);
  return (
    <section>
      <FeedCard />
      <p className="muted">Companies you follow. Their job boards are read every few minutes while Chrome is open. New roles that pass your filters are added to Jobs and get a fit score a few at a time, newest first.</p>
      <form
        className="bar"
        onSubmit={(e) => {
          e.preventDefault();
          void run('add', { type: 'watch.add', input, domain: domain || undefined }).then((r) => {
            if (r) {
              setInput('');
              setDomain('');
            }
          });
        }}
      >
        <input className="wide" placeholder="Job board URL, e.g. https://jobs.ashbyhq.com/acme or greenhouse:acme" value={input} onChange={(e) => setInput(e.target.value)} />
        <input placeholder="Company domain (optional)" value={domain} onChange={(e) => setDomain(e.target.value)} />
        <button disabled={!input || busy === 'add'}>{busy === 'add' ? 'Adding…' : 'Add company'}</button>
        <button type="button" disabled={busy === 'check'} onClick={() => run('check', { type: 'watch.check' })}>
          {busy === 'check' ? 'Checking…' : 'Check all now'}
        </button>
      </form>
      {error && <p className="err">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Company</th>
            <th>Board</th>
            <th>Jobs found</th>
            <th>Last checked</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {data.watch.map((c) => (
            <tr key={c.id}>
              <td>
                <b>{c.name}</b>
                <div className="muted">{c.domain}</div>
              </td>
              <td>
                {c.ats}:{c.token}
              </td>
              <td>{found.get(`${c.ats}:${c.token.toLowerCase()}`) ?? 0}</td>
              <td className="muted">
                {ago(c.lastCheckedAt)} {c.lastError && <span className="err">{c.lastError}</span>}
              </td>
              <td className="actions">
                <button
                  onClick={() =>
                    run('rm', async () => {
                      await (await db()).delete('watch', c.id);
                    })
                  }
                >
                  Remove
                </button>
              </td>
            </tr>
          ))}
          {!data.watch.length && (
            <tr>
              <td colSpan={5} className="muted">
                You follow no company yet. Paste the link of a company's job board above and press Add company.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

export function AnswersTab({ data, reload }: { data: Data; reload: () => void }) {
  const save = async (key: string, answer: string) => {
    const d = await db();
    const cur = await d.get('answers', key);
    if (cur) await d.put('answers', { ...cur, answer, source: 'user', updatedAt: Date.now() });
    reload();
  };
  return (
    <section>
      <p className="muted">Short answers the bot reuses on the next form, such as years of experience or how you heard about the job. Edit an answer and it becomes yours: it is reused word for word and the AI never overrides it. Answers written for one company ("why do you want to work here") are written again for each job, and questions about work authorization, sponsorship and salary are answered only from My profile, so neither is kept here.</p>
      <table>
        <thead>
          <tr>
            <th>Question</th>
            <th>Answer</th>
            <th>From</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {data.answers
            .filter((a) => reusableAnswer(a.question, a.answer))
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .map((a) => (
              <tr key={a.key}>
                <td>{a.question}</td>
                <td>
                  <textarea rows={2} defaultValue={a.answer} onBlur={(e) => e.target.value !== a.answer && void save(a.key, e.target.value)} />
                </td>
                <td className="muted">
                  {a.source} · used {a.uses}×
                </td>
                <td className="actions">
                  <button onClick={async () => void (await (await db()).delete('answers', a.key), reload())}>Forget</button>
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </section>
  );
}

export function LogTab({ data }: { data: Data }) {
  return (
    <section>
      <table>
        <tbody>
          {data.log.map((l) => (
            <tr key={l.id}>
              <td className="muted nowrap">{new Date(l.at).toLocaleString()}</td>
              <td className={l.level === 'error' ? 'err' : l.level === 'warn' ? 'warn' : ''}>{l.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export { send };
