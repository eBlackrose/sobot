import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { PACES, SITE, boardLine, hostLine, hostPaused, keptLine, lagLine, namedLine, paceLine, sentence, skipGroups, tierLine, type BoardRow } from '../shared/feedText';
import { BOARD_SITES } from '../shared/kinds';
import { send } from '../shared/messages';
import { getActiveProfileId, getSettings, saveSettings } from '../shared/settings';
import type { BoardAts, FeedPace, FeedRun, FeedSkip, FeedStatus, Settings } from '../shared/types';
import { Field, Pick } from './Inputs';
import { ago, useAction } from './hooks';

const SITES = BOARD_SITES;
/** Said instead of an error while the background does not answer about the feed. */
const QUIET = 'The job feed has not answered yet. Reload the extension if this stays.';
const whole = (v: string) => Math.max(0, Math.floor(Number(v)) || 0);
const n = (v: number | undefined) => (v ?? 0).toLocaleString('en-US');
/** A posting link comes from a job site's answer: only a web address becomes a link. */
const web = (url: string) => /^https?:\/\//i.test(url);

const Tiles = ({ rows }: { rows: [string, ReactNode][] }) => (
  <div className="facts">
    {rows.map(([k, v]) => (
      <div key={k}>
        <span>{k}</span>
        <b>{v}</b>
      </div>
    ))}
  </div>
);

/** The "Job boards" card: what the feed reads, whether each site is fine, how fresh it is and what it left out. */
export function FeedCard() {
  const [s, setS] = useState<Settings>();
  const [status, setStatus] = useState<FeedStatus>();
  const [quiet, setQuiet] = useState(false);
  const [problems, setProblems] = useState<BoardRow[]>([]);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ q: string; rows: BoardRow[] }>();
  const [skips, setSkips] = useState<FeedSkip[] | 'quiet'>();
  const [allSkips, setAllSkips] = useState(false);
  const [note, setNote] = useState('');

  // The page asks the background; it never reads the boards itself.
  const refresh = useCallback(async () => {
    try {
      const st = await send<FeedStatus>({ type: 'feed.status' });
      // The card reads these two without asking: an answer that lacks them counts as no answer, so the page never breaks on it.
      if (!st?.tiers || !st.hosts) return setQuiet(true);
      setStatus(st);
      setQuiet(false);
    } catch {
      return setQuiet(true);
    }
    // The list of problems is extra: without an answer the last one stays.
    await send<BoardRow[]>({ type: 'feed.boards', filter: 'problems' }).then((rows) => Array.isArray(rows) && setProblems(rows), () => {});
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => document.visibilityState === 'visible' && void refresh(), 10_000);
    return () => clearInterval(t);
  }, [refresh]);
  useEffect(() => void getSettings().then(setS), []);

  // Each of the two keeps one busy state, so its buttons wait for each other: a second press while the first still runs would start the same work twice.
  const top = useAction(refresh);
  const boards = useAction(refresh);
  const up = (patch: Partial<Settings>) => {
    setS((cur) => cur && { ...cur, ...patch });
    void saveSettings(patch).then(refresh);
  };
  const check = () => {
    setNote('');
    void top.run<FeedRun | null>('tick', { type: 'feed.tick' }).then((r) => r !== undefined && setNote(r ? 'Checked just now.' : 'No check was started, because one is already running. Try again in a minute.'));
  };
  const download = () => {
    setNote('');
    void top.run<{ added: number; rows: number }>('dir', { type: 'feed.directory' }).then((r) => r && setNote(`The public list has ${n(r.rows)} boards. ${r.added ? `${n(r.added)} of them are new to Sobot.` : 'None of them is new to Sobot.'}`));
  };
  const act = (b: BoardRow, action: 'retry' | 'stop' | 'start') =>
    void boards.run<BoardRow>(`${action}:${b.id}`, { type: 'feed.board', id: b.id, action }).then((row) => row && setFound((cur) => cur && { ...cur, rows: cur.rows.map((x) => (x.id === row.id ? row : x)) }));
  const find = () => void boards.run<BoardRow[]>('find', { type: 'feed.boards', filter: 'search', q: q.trim() }).then((rows) => Array.isArray(rows) && setFound({ q: q.trim(), rows }));
  const loadSkips = async () => {
    try {
      const [all, me] = await Promise.all([send<FeedSkip[]>({ type: 'feed.skips' }), getActiveProfileId()]);
      setSkips(all.filter((k) => k.profileId === me));
    } catch {
      setSkips('quiet');
    }
  };

  const now = Date.now();
  const on = s?.feedOn ?? status?.on ?? true;
  const paused = status ? SITES.filter((a) => hostPaused(status.hosts[a], now)) : [];
  const today = status?.run;
  const row = (b: BoardRow, problem: boolean) => (
    <li key={b.id} data-board={b.id} className="inline">
      <div className="grow">
        <b>{b.name}</b>{' '}
        <span className="muted">
          {SITE[b.ats]} · {b.token}
          {b.pinned ? ' · you follow it' : ''}
        </span>
        <div className={problem ? 'warn' : 'muted'}>{boardLine(b, now)}</div>
      </div>
      {problem && (
        <button className="sm" disabled={!!boards.busy} onClick={() => act(b, 'retry')}>
          {boards.busy === `retry:${b.id}` ? 'Trying…' : 'Try again'}
        </button>
      )}
      {!problem && b.tier === 'off' ? (
        <button className="sm" disabled={!!boards.busy} onClick={() => act(b, 'start')}>
          Start reading
        </button>
      ) : (
        <button className="sm" disabled={!!boards.busy} onClick={() => act(b, 'stop')}>
          Stop reading
        </button>
      )}
    </li>
  );

  return (
    <div className="card" id="feed">
      <div className="bar">
        <div className="grow">
          <b>Job boards</b> {status && <span className={on && !paused.length ? 'pill ok' : 'pill'}>{!on ? 'Off' : paused.length ? `${paused.map((a) => SITE[a]).join(', ')} paused` : 'Reading'}</span>}
          <div className="muted">{status ? tierLine(status.tiers) : quiet ? '' : 'Asking the job feed…'}</div>
          {status && keptLine(status.postings, status.sweep) && (
            <div className="muted" data-feed="kept">
              {keptLine(status.postings, status.sweep)}
            </div>
          )}
          {status && namedLine(status.sources, status.nudges, Date.now()) && (
            <div className="muted" data-feed="named">
              {namedLine(status.sources, status.nudges, Date.now())}
            </div>
          )}
        </div>
        <span className="inline">
          {s && (
            <button data-feed="on" className={on ? 'switch on' : 'switch'} role="switch" aria-checked={on} onClick={() => up({ feedOn: !on })} title="On: Sobot asks each company's own job board for new postings every few minutes, while Chrome is open">
              <i />
              Reading boards {on ? 'on' : 'off'}
            </button>
          )}
          <button data-feed="tick" disabled={!status || !on || !!top.busy} onClick={check}>
            {top.busy === 'tick' ? 'Checking…' : 'Check now'}
          </button>
        </span>
      </div>
      {quiet && <p className="muted">{QUIET}</p>}
      {top.error && <p className="err">{top.error}</p>}
      {note && !top.error && <p className="ok">{note}</p>}
      {s && !on && <p className="muted">Reading is switched off: no company board is asked until you switch it on. Jobright and job links you add yourself work as before.</p>}

      {status && (
        <>
          {/* A paused system is shown at once; the line of every system waits behind one summary. */}
          {paused.length > 0 && (
            <ul className="plain" id="feed-paused">
              {paused.map((a) => (
                <li key={a} data-site={a} className="warn">
                  {hostLine(a, status.hosts[a], now)}
                </li>
              ))}
            </ul>
          )}
          <details id="feed-sites-box">
            <summary>{paused.length ? `${SITES.length - paused.length} job systems fine, ${paused.length} paused` : `All ${SITES.length} job systems fine`}</summary>
            <ul className="plain" id="feed-sites">
              {SITES.map((a) => (
                <li key={a} data-site={a} className={paused.includes(a) ? 'warn' : undefined}>
                  {hostLine(a, status.hosts[a], now)}
                </li>
              ))}
            </ul>
          </details>
          <p>{lagLine(status.lag)}</p>
          <h4>Today</h4>
          <Tiles
            rows={[
              ['New postings', n(today?.fresh)],
              ['Kept as jobs', n(today?.kept)],
              ['Taken down', n(today?.closed)],
              ['Fit scores given', s ? `${n(today?.scored)} of ${n(s.feedScoresPerDay)}` : n(today?.scored)],
              ['Waiting for a fit score', n(status.unscored)],
            ]}
          />
          <h4>Left out today</h4>
          <Tiles
            rows={[
              ['Other role', n(today?.role)],
              ['Not remote', n(today?.place)],
              ['Other country', n(today?.abroad)],
              ['Large company', n(today?.large)],
              ['Too old', n(today?.old)],
            ]}
          />
          {/* Counters without a finished round carry the time they were asked for, not the time of a check. */}
          {today?.tookMs ? <p className="muted">Last check {ago(today.at)}.</p> : null}
        </>
      )}

      {s && (
        <>
          <details id="feed-settings">
          <summary>Reading settings: {PACES.find((p) => p.value === s.feedPace)?.label ?? s.feedPace} pace, {n(s.feedScoresPerDay)} fit scores a day</summary>
          <div className="grid">
            <Field label="Pace" hint={paceLine(s.feedPace)}>
              <Pick value={s.feedPace} choices={PACES} empty={null} onChange={(v) => up({ feedPace: v as FeedPace })} />
            </Field>
            <Field label="Fit scores a day" hint="At most this many AI requests a day go to scoring the jobs the boards bring, newest first.">
              <input type="number" min={0} value={s.feedScoresPerDay} onChange={(e) => up({ feedScoresPerDay: whole(e.target.value) })} />
            </Field>
            <Field label="Open jobs a list company may have" hint="Apply by itself to list companies of unknown size with at most this many open jobs. 0 = never.">
              <input type="number" min={0} value={s.autoApplyBoardsUnder} onChange={(e) => up({ autoApplyBoardsUnder: whole(e.target.value) })} />
            </Field>
          </div>
          </details>
          <p className="inline">
            <button data-feed="directory" className={s.feedDirectory ? 'switch on' : 'switch'} role="switch" aria-checked={s.feedDirectory} onClick={() => up({ feedDirectory: !s.feedDirectory })}>
              <i />
              Also read the public list of about 43,000 company boards
            </button>
            {s.feedDirectory && (
              <button data-feed="download" disabled={!status || !!top.busy} onClick={download}>
                {top.busy === 'dir' ? 'Downloading…' : 'Download the list again'}
              </button>
            )}
          </p>
          <p className="muted">
            The first pass through the list takes about a day of Chrome being open. After that Sobot keeps reading the boards that have jobs for you and looks at the others once a day. Jobs from a list company whose size is not known wait for you under New.
            {s.feedDirectory && status?.dir ? ` The list was downloaded ${ago(status.dir.at)} and has ${n(status.dir.rows)} boards.` : ''}
          </p>
        </>
      )}

      {problems.length > 0 && (
        <>
          <h4>Boards with a problem</h4>
          <ul className="plain" id="feed-problems">
            {problems.map((b) => row(b, true))}
          </ul>
        </>
      )}
      {boards.error && <p className="err">{boards.error}</p>}

      <h4>Find a board</h4>
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault();
          find();
        }}
      >
        <input
          className="wide"
          type="search"
          aria-label="Find a board"
          placeholder="Company or board name"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (!e.target.value.trim()) setFound(undefined);
          }}
        />
        <button disabled={!q.trim() || !status || !!boards.busy}>{boards.busy === 'find' ? 'Looking…' : 'Find'}</button>
      </form>
      {found &&
        (found.rows.length ? (
          <>
            <ul className="plain" id="feed-found">
              {found.rows.map((b) => row(b, false))}
            </ul>
            {found.rows.length >= 100 && <p className="muted">These are the first 100. Type more of the name to see fewer.</p>}
          </>
        ) : (
          <p className="muted">No board matches "{found.q}". To follow a company Sobot does not know yet, add its job board link below.</p>
        ))}

      <details id="feed-skips" onToggle={(e) => e.currentTarget.open && void loadSkips()}>
        <summary>Left out lately</summary>
        <p className="muted">Postings whose title fits your target role but that were not kept, newest first, so you can see what the filters do. To apply to one anyway, open it and add its link on the Jobs page.</p>
        {skips === undefined ? (
          <p className="muted">Asking…</p>
        ) : skips === 'quiet' ? (
          <p className="muted">{QUIET}</p>
        ) : !skips.length ? (
          <p className="muted">Nothing was left out lately.</p>
        ) : (
          <>
            <ul className="plain">
              {skipGroups(skips).slice(0, allSkips ? undefined : 30).map(({ skip: k, more }) => (
                <li key={`${k.url}|${k.at}`}>
                  <b>{k.company}</b> / {k.title} <span className="muted">{[k.location, more ? `and ${more} more like it` : '', ago(k.at)].filter(Boolean).join(' · ')}</span>
                  <div className="muted">
                    <span className="tag soft">{k.tag}</span> {sentence(k.why)}{' '}
                    {web(k.url) && (
                      <a href={k.url} target="_blank" rel="noreferrer">
                        Open posting ↗
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {!allSkips && skipGroups(skips).length > 30 && (
              <button className="ghost sm" onClick={() => setAllSkips(true)}>
                Show all {skipGroups(skips).length}
              </button>
            )}
          </>
        )}
      </details>
    </div>
  );
}
