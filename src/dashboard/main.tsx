import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { send } from '../shared/messages';
import { aiReady, getProfile, getSettings, hasContactKey, hasResume, profileGaps } from '../shared/settings';
import { HistoryTab, InterviewsTab } from './History';
import { Jobs, label } from './Jobs';
import { ContactsTab, OutreachTab } from './People';
import { ProfileTab, ProfilesTab } from './Profile';
import { PostingsTab } from './Postings';
import { AnswersTab, LogTab, SettingsTab, WatchTab } from './Setup';
import { SourcesTab } from './Sources';
import { ensureFreshBackground, reloadExtension } from './freshBuild';
import { applyTheme, getTheme, setTheme } from './theme';
import { useAction, useData, useProfiles, useQueue, when, type Data, type QueueInfo } from './hooks';

const TABS = ['overview', 'jobs', 'interviews', 'history', 'outreach', 'contacts', 'watchlist', 'sources', 'postings', 'answers', 'profile', 'profiles', 'settings', 'log'] as const;
type Tab = (typeof TABS)[number];

/** Menu entries in plain words, grouped the way people think about the work. */
const MENU: { group: string; items: { id: Tab; label: string; icon: string; about: string }[] }[] = [
  {
    group: '',
    items: [{ id: 'overview', label: 'Home', icon: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z', about: 'What is happening and what is waiting for you.' }],
  },
  {
    group: 'Applications',
    items: [
      { id: 'jobs', label: 'Jobs', icon: 'M4 7h16v12H4zM9 7V5h6v2M4 12h16', about: 'Click a job to see everything about it on the right.' },
      { id: 'interviews', label: 'Interviews', icon: 'M4 5h16v15H4zM8 3v4M16 3v4M4 10h16', about: 'Upcoming and past interviews, with your notes.' },
      { id: 'history', label: 'History', icon: 'M12 7v5l3 2M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5', about: 'Everything that happened, newest first.' },
    ],
  },
  {
    group: 'Outreach',
    items: [
      { id: 'outreach', label: 'Emails', icon: 'M3 6h18v12H3zM3 7l9 6 9-6', about: 'Emails to the people who decide on hiring.' },
      { id: 'contacts', label: 'Contacts', icon: 'M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 19v-1a4 4 0 0 0-3-3.8M16 3.2a3.5 3.5 0 0 1 0 6.6', about: 'People with hiring power at the companies you applied to.' },
    ],
  },
  {
    group: 'Finding jobs',
    items: [
      { id: 'watchlist', label: 'Companies', icon: 'M4 21V5l8-2v18M12 9l8 2v10M4 21h16M8 9v.01M8 13v.01M8 17v.01M16 14v.01M16 17v.01', about: 'Startups whose job boards are checked for you.' },
      { id: 'sources', label: 'Sources', icon: 'M12 3v6M12 9l-7 5v4M12 9l7 5v4M12 9v9M3 20h4M10 20h4M17 20h4', about: 'Every way jobs reach Sobot: what each brought, how late it is, and its switch.' },
      { id: 'postings', label: 'All postings', icon: 'M4 6h16M4 10h16M4 14h10M4 18h7M18 15l3 3-3 3', about: 'Every posting Sobot read on a company job board, kept or not.' },
      { id: 'answers', label: 'Saved answers', icon: 'M5 4h14v13H9l-4 3z M9 9h6M9 12h4', about: 'Answers the bot remembers and reuses on forms.' },
    ],
  },
  {
    group: 'Setup',
    items: [
      { id: 'profile', label: 'My profile', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1', about: 'Everything the bot knows about the person it applies for.' },
      { id: 'profiles', label: 'People', icon: 'M7 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M17 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M2 20v-1a4 4 0 0 1 4-4h2a4 4 0 0 1 4 4v1M12 20v-1a4 4 0 0 1 4-4h2a4 4 0 0 1 4 4v1', about: 'Each person you apply for has a separate profile.' },
      { id: 'settings', label: 'Settings', icon: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 0 0-2-1.2L14.2 3h-4l-.4 2.6a7 7 0 0 0-2 1.2l-2.3-.9-2 3.4 2 1.5a7 7 0 0 0 0 2.4l-2 1.5 2 3.4 2.3-.9a7 7 0 0 0 2 1.2l.4 2.6h4l.4-2.6a7 7 0 0 0 2-1.2l2.3.9 2-3.4-2-1.5c.1-.4.1-.8.1-1.2', about: 'AI engine, keys, limits and filters.' },
      { id: 'log', label: 'Activity log', icon: 'M5 6h14M5 12h14M5 18h9', about: 'A record of what the bot did.' },
    ],
  },
];
const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** On every page: where you are, today's count, and the two things done most. */
function TopBar({ title, about, q, data, reload }: { title: string; about: string; q: QueueInfo; data: Data; reload: () => void }) {
  const { busy, error, run } = useAction(reload);
  const queued = data.jobs.filter((j) => j.status === 'queued').length;
  const current = data.jobs.find((j) => j.id === q.jobId);
  const next = q.nextCheck ? new Date(q.nextCheck).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const flip = () => {
    if (!q.autopilot && !confirm(`Turn autopilot on?\n\nSobot will check Jobright by itself, queue the new jobs that pass your rules, fill and submit the applications, and email the contacts it finds, up to ${q.cap ?? 'your limit of'} applications a day. Forms it is not sure about are left for you under "Needs you".\n\nChrome has to stay open. You can turn it off here at any time.`)) return;
    void run('auto', { type: 'autopilot.set', on: !q.autopilot });
  };
  return (
    <header className="top">
      <div className="top-title">
        <h1>{title}</h1>
        <span>{about}</span>
      </div>
      <div className="top-side">
        <span className="today" title="Applications sent today, out of your daily limit (Settings)">
          <b>{q.appliedToday}</b>
          {q.cap ? ` of ${q.cap}` : ''} today
        </span>
        <span className={q.running ? 'qstate on' : 'qstate'} title={q.note}>
          {q.running ? (current ? `Applying to ${current.company}` : 'Applying…') : `${queued} queued${q.autopilot && next ? ` · next check ${next}` : ''}`}
        </span>
        <button className={q.autopilot ? 'switch on' : 'switch'} role="switch" aria-checked={!!q.autopilot} disabled={busy === 'auto'} onClick={flip} title={q.autoNote || 'Finds jobs, applies and sends emails without you'}>
          <i />
          Autopilot {q.autopilot ? 'on' : 'off'}
        </button>
        {q.running ? (
          <button onClick={() => run('q', { type: 'queue.stop' })}>Stop</button>
        ) : (
          <button className="primary" disabled={busy === 'q'} onClick={() => run('q', { type: 'queue.start' })}>
            Start applying
          </button>
        )}
        <button disabled={busy === 'jr'} onClick={() => run('jr', { type: 'jobright.run' })}>
          {busy === 'jr' ? 'Opening Jobright…' : 'Import from Jobright'}
        </button>
      </div>
      {error && <p className="top-msg err">{error}</p>}

    </header>
  );
}

function Overview({ data, reload, go, q }: { data: Data; reload: () => void; go: (t: Tab) => void; q: QueueInfo }) {
  const { busy, error, run } = useAction(reload);
  const [todo, setTodo] = useState<string[]>([]);
  useEffect(() => {
    void Promise.all([getProfile(), getSettings()]).then(([p, s]) => {
      const t: string[] = [];
      let chatgptHint = false;
      if (!aiReady(s)) t.push('Add your OpenAI API key, or switch the AI engine to ChatGPT (Settings)');
      else if (s.aiProvider === 'chatgpt') chatgptHint = true;
      const gaps = profileGaps(p);
      if (gaps.length) t.push(`Profile "${p.label}" is missing: ${gaps.join(', ')} (Profile)`);
      if (!hasResume(p)) t.push('Add work history or upload a resume file, or nothing can be attached to applications (Profile)');
      if (!hasContactKey(s)) t.push('Add a RocketReach or ContactOut key to find contacts (Settings)');
      if (!s.googleClientId) t.push('Connect Gmail to send email: open Emails and follow the steps there');
      if (chatgptHint && t.length) t.push('Stay signed in to chatgpt.com in this browser: the bot uses it to write answers');
      setTodo(t);
    });
  }, [data.jobs.length]);

  const n = (f: (j: Data['jobs'][number]) => boolean) => data.jobs.filter(f).length;
  const week = Date.now() - 7 * 86_400_000;
  const applied = n((j) => !!j.appliedAt);
  const stats: [string, number | string][] = [
    ['Applied today', q.appliedToday],
    ['Applied this week', n((j) => (j.appliedAt ?? 0) > week)],
    ['Applied in total', applied],
    ['Interviews', n((j) => j.status === 'interview' || j.status === 'offer' || data.interviews.some((i) => i.jobId === j.id))],
    ['Response rate', applied ? `${Math.round((n((j) => !!j.appliedAt && (['interview', 'offer', 'rejected'].includes(j.status) || data.interviews.some((i) => i.jobId === j.id))) / applied) * 100)}%` : '–'],
    ['Waiting in queue', n((j) => j.status === 'queued')],
    ['Need your review', n((j) => j.status === 'needs_review')],
    ['Emails sent', data.outreach.filter((o) => o.status === 'sent' || o.status === 'replied').length],
    ['Replies', data.outreach.filter((o) => o.status === 'replied').length],
  ];
  const current = data.jobs.find((j) => j.id === q.jobId);
  const drafts = data.outreach.filter((o) => o.status === 'draft').length;
  const review = data.jobs.filter((j) => j.status === 'needs_review');
  const upcoming = data.interviews.filter((i) => i.outcome === 'scheduled' && i.at > Date.now() - 3_600_000).sort((a, b) => a.at - b.at).slice(0, 5);

  return (
    <section>
      {todo.length > 0 && (
        <div className="card warnbox" id="setup">
          <b>Finish setup</b>
          <ul>
            {todo.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="stats">
        {stats.map(([k, v]) => (
          <div key={k} className="stat">
            <b>{v}</b>
            <span>{k}</span>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="bar">
          <div>
            <b>Apply queue: {q.running ? 'running' : 'stopped'}</b>
            <div className="muted">{current ? `Working on ${current.company} / ${current.title}` : q.note || 'Start and stop it with the button at the top of any page.'}</div>
            <div className="muted">
              <b>Autopilot: {q.autopilot ? 'on' : 'off'}.</b> {q.autopilot ? q.autoNote : 'Turn it on at the top and Sobot finds jobs, applies and sends emails without you.'}
            </div>
          </div>
          <button disabled={busy === 'w'} onClick={() => run('w', { type: 'watch.check' })}>
            {busy === 'w' ? 'Checking…' : 'Check my companies for new jobs'}
          </button>
        </div>
        {error && <p className="err">{error}</p>}
      </div>

      {(review.length > 0 || drafts > 0) && (
        <div className="card">
          <b>Waiting for you</b>
          <ul>
            {drafts > 0 && (
              <li>
                <a onClick={() => go('outreach')}>{drafts} outreach email(s) to review</a>
              </li>
            )}
            {review.map((j) => (
              <li key={j.id}>
                <a onClick={() => void run('open', { type: 'job.open', id: j.id })} title="Goes to the tab Sobot left open with the form filled in">
                  {j.company} / {j.title}
                </a>{' '}
                <span className="muted">{j.error}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {upcoming.length > 0 && (
        <div className="card">
          <b>Upcoming interviews</b>
          <ul>
            {upcoming.map((i) => {
              const j = data.jobs.find((x) => x.id === i.jobId);
              return (
                <li key={i.id}>
                  <a onClick={() => go('interviews')}>{when(i.at)}</a> · {i.stage} · {j ? `${j.company} / ${j.title}` : ''}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="card">
        <b>Pipeline</b>
        <div className="pipe">
          {(['new', 'queued', 'needs_review', 'applied', 'interview', 'offer', 'rejected'] as const).map((s) => (
            <div key={s}>
              <b>{n((j) => j.status === s)}</b>
              <span>{label(s)}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function App() {
  const [theme, setThemeNow] = useState(getTheme);
  const [tab, setTab] = useState<Tab>(() => {
    const h = location.hash.slice(1) as Tab;
    return TABS.includes(h) ? h : 'overview';
  });
  const { profiles, activeId } = useProfiles();
  const [stale, setStale] = useState(false);
  useEffect(() => void ensureFreshBackground().then((ok) => setStale(!ok)), []);
  const [data, reload] = useData(activeId);
  const q = useQueue();
  const switchTo = async (id: string) => {
    if (id === '+') go('profiles');
    else await send({ type: 'profile.switch', id });
  };
  const go = (t: Tab) => {
    setTab(t);
    history.replaceState(null, '', `#${t}`);
  };
  const current = MENU.flatMap((g) => g.items).find((t) => t.id === tab)!;
  const badge: Partial<Record<Tab, number>> = {
    jobs: data.jobs.filter((j) => j.status === 'needs_review').length,
    outreach: data.outreach.filter((o) => o.status === 'draft').length,
    interviews: data.interviews.filter((i) => i.outcome === 'scheduled' && i.at > Date.now()).length,
  };
  return (
    <>
      <nav>
        <div className="brand">
          <img src="icons/icon.svg" alt="" width="34" height="34" />
          <span>sobot</span>
        </div>
        <label className="who">
          <span>Applying as</span>
          <select value={activeId} onChange={(e) => void switchTo(e.target.value)}>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            <option value="+">Manage people…</option>
          </select>
        </label>
        {MENU.map((g) => (
          <div key={g.group} className="group">
            {g.group && <h6>{g.group}</h6>}
            {g.items.map((t) => (
              <button key={t.id} data-tab={t.id} className={tab === t.id ? 'on' : ''} onClick={() => go(t.id)}>
                <Icon d={t.icon} />
                <span>{t.label}</span>
                {badge[t.id] ? <i>{badge[t.id]}</i> : null}
              </button>
            ))}
          </div>
        ))}
        <button className="theme" onClick={() => { setTheme(theme === 'dark' ? 'light' : 'dark'); setThemeNow(getTheme()); }} title="Switch between the dark and the light look">
          <span>{theme === 'dark' ? 'Light look' : 'Dark look'}</span>
        </button>
      </nav>
      <main key={activeId}>
        <TopBar title={current.label} about={current.about} q={q} data={data} reload={reload} />
        <div className={tab === 'jobs' ? 'page wide' : 'page'}>
        {stale && (
          <div className="notice bad stale">
            <b>Sobot was updated, but Chrome is still running the old version.</b> Nothing will work properly until it is reloaded.{' '}
            <button onClick={() => void reloadExtension()}>Reload Sobot</button> If this message comes back, open chrome://extensions and turn Sobot off and on.
          </div>
        )}
        {tab === 'overview' && <Overview data={data} reload={reload} go={go} q={q} />}
        {tab === 'jobs' && <Jobs data={data} reload={reload} />}
        {tab === 'interviews' && <InterviewsTab data={data} reload={reload} />}
        {tab === 'history' && <HistoryTab data={data} />}
        {tab === 'outreach' && <OutreachTab data={data} reload={reload} />}
        {tab === 'contacts' && <ContactsTab data={data} reload={reload} />}
        {tab === 'watchlist' && <WatchTab data={data} reload={reload} />}
        {tab === 'sources' && <SourcesTab />}
        {tab === 'postings' && <PostingsTab data={data} profileId={activeId} />}
        {tab === 'answers' && <AnswersTab data={data} reload={reload} />}
        {tab === 'profile' && <ProfileTab />}
        {tab === 'profiles' && <ProfilesTab onEdit={() => go('profile')} />}
        {tab === 'settings' && <SettingsTab />}
        {tab === 'log' && <LogTab data={data} />}
        </div>
      </main>
    </>
  );
}

applyTheme();
createRoot(document.getElementById('root')!).render(<App />);
