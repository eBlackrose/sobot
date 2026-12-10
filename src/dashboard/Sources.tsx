import { useCallback, useEffect, useState } from 'react';
import { readerLine, siteLine, sourceRows } from '../shared/feedText';
import { send } from '../shared/messages';
import { patrolLine, patrolList, type PatrolState } from '../shared/patrol';
import { READERS, READER_IDS, type ReaderId, type ReaderState } from '../shared/readers';
import { getSettings, saveSettings } from '../shared/settings';
import { SITES, SITE_IDS, type SiteId, type SiteState } from '../shared/sites';
import type { FeedStatus } from '../shared/types';
import { useAction } from './hooks';

interface SiteRow {
  id: SiteId;
  on: boolean;
  state: Pick<SiteState, 'at' | 'nextAt' | 'pausedUntil' | 'error'>;
}

/**
 * The "Job sites" card: the public feeds of job sites, each with its own switch. A site's feed is slower than a company's own board,
 * so what it shows is used to read that board early; a fitting job of a company without a known board is kept to apply to on the site.
 */
export function SourcesCard() {
  const [rows, setRows] = useState<SiteRow[]>();
  const [feedOn, setFeedOn] = useState(true);
  const [sources, setSources] = useState<FeedStatus['sources']>();
  const [open, setOpen] = useState<SiteId>();

  const refresh = useCallback(async () => {
    await send<SiteRow[]>({ type: 'sites.status' }).then((r) => Array.isArray(r) && setRows(r), () => {});
    await send<FeedStatus>({ type: 'feed.status' }).then((st) => st && setSources(st.sources), () => {});
    await getSettings().then((s) => setFeedOn(s.feedOn), () => {});
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => document.visibilityState === 'visible' && void refresh(), 15_000);
    return () => clearInterval(t);
  }, [refresh]);
  const act = useAction(refresh);

  const flip = (id: SiteId, on: boolean) => {
    setRows((cur) => cur?.map((r) => (r.id === id ? { ...r, on } : r)));
    const want = SITE_IDS.filter((x) => (x === id ? on : rows?.find((r) => r.id === x)?.on));
    void saveSettings({ sites: want })
      // Switched on: its first read now, not at the next full minute.
      .then(() => (on && feedOn ? act.run('read:' + id, { type: 'sites.read', id }) : undefined))
      .then(refresh);
  };

  const now = Date.now();
  return (
    <div className="card" id="sources">
      <div className="bar">
        <div className="grow">
          <b>Job sites</b>
          <div className="muted">
            Public feeds of job sites. They are slower than a company's own board, so Sobot uses them to learn which company just posted and reads that company's board at once. A fitting job of a company without a board Sobot knows is kept under Jobs, to apply to on the site. Each is off
            until you switch it on.
          </div>
          {!feedOn && <div className="warn">Reading company boards is switched off on the Companies page, so no job site is read either.</div>}
        </div>
      </div>
      <ul className="plain" id="source-list">
        {(rows ?? []).map((r) => {
          const f = SITES[r.id];
          return (
            <li key={r.id} data-source={r.id} className={r.state.error ? 'warn' : undefined}>
              <span className="inline">
                <button className={r.on ? 'switch on' : 'switch'} role="switch" aria-checked={r.on} data-source-switch={r.id} onClick={() => flip(r.id, !r.on)}>
                  <i />
                  {f.name}
                </button>
                <span className="grow">{siteLine(f.name, r.on, r.state, sources?.[r.id], now)}</span>
                {r.on && (
                  <button className="ghost sm" disabled={!!act.busy || (r.state.pausedUntil ?? 0) > now} onClick={() => void act.run('read:' + r.id, { type: 'sites.read', id: r.id })}>
                    {act.busy === 'read:' + r.id ? 'Reading…' : 'Read now'}
                  </button>
                )}
                <button className="ghost sm" onClick={() => setOpen(open === r.id ? undefined : r.id)}>
                  {open === r.id ? 'Less' : 'About'}
                </button>
              </span>
              {open === r.id && (
                <div className="muted">
                  How late it is: {f.late} What the site asks: {f.asks}{' '}
                  <a href={f.home} target="_blank" rel="noreferrer">
                    {f.name}
                  </a>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {act.error && <p className="err">{act.error}</p>}
    </div>
  );
}

interface ReaderRow {
  id: ReaderId;
  on: boolean;
  allowed: boolean;
  state: ReaderState;
  patrol: { on: boolean; urls: string[]; state: PatrolState };
}

/**
 * Under a site that is switched on: the searches the person saved there, and the switch that lets Sobot open them by itself.
 * It is off until switched on, needs a saved search first, and says beside it how often a page is opened and why it stopped.
 */
function PatrolBox({ r, act, refresh, now }: { r: ReaderRow; act: ReturnType<typeof useAction>; refresh: () => Promise<void>; now: number }) {
  const f = READERS[r.id];
  const p = r.patrol;
  /** The box of addresses while it is open. */
  const [text, setText] = useState<string>();
  const [errors, setErrors] = useState<string[]>([]);
  const stopped = (p.state.pausedUntil ?? 0) > now;

  const saveList = async () => {
    const got = patrolList(r.id, text ?? '');
    setErrors(got.errors);
    const s = await getSettings();
    // Without a search there is nothing to open: the switch goes off with the last address.
    await saveSettings({ patrolUrls: { ...(s.patrolUrls ?? {}), [r.id]: got.urls }, ...(got.urls.length ? {} : { patrolSites: (s.patrolSites ?? []).filter((x) => x !== r.id) }) });
    if (!got.errors.length) setText(undefined);
    await refresh();
  };
  const flip = async () => {
    const s = await getSettings();
    const rest = (s.patrolSites ?? []).filter((x) => x !== r.id);
    await saveSettings({ patrolSites: p.on ? rest : [...rest, r.id] });
    await refresh();
  };

  return (
    <div data-patrol={r.id}>
      <span className="inline">
        <button className={p.on ? 'switch on' : 'switch'} role="switch" aria-checked={p.on} data-patrol-switch={r.id} disabled={!p.urls.length} onClick={() => void flip()}>
          <i />
          Open my searches by itself
        </button>
        <span className={p.on && (stopped || p.state.error) ? 'grow warn' : 'grow muted'} data-patrol-line={r.id}>
          {patrolLine(r.id, p.on, p.urls.length, p.state, now)}
        </span>
        {p.on && stopped && (
          <button className="ghost sm" data-patrol-again={r.id} onClick={() => void act.run('again:' + r.id, { type: 'patrol.resume', id: r.id })}>
            Try again
          </button>
        )}
        {p.on && !stopped && (
          <button className="ghost sm" data-patrol-now={r.id} disabled={!!act.busy} onClick={() => void act.run('now:' + r.id, { type: 'patrol.now', id: r.id })}>
            {act.busy === 'now:' + r.id ? 'Opening…' : 'Open one now'}
          </button>
        )}
        <button className="ghost sm" data-patrol-edit={r.id} onClick={() => (setErrors([]), setText(text === undefined ? p.urls.join('\n') : undefined))}>
          {text !== undefined ? 'Close' : p.urls.length ? `Searches (${p.urls.length})` : 'Add a search'}
        </button>
      </span>
      {f.patrolWarning && (p.on || text !== undefined) && <div className="warn">{f.patrolWarning}</div>}
      {text !== undefined && (
        <div>
          <div className="muted">
            One address per line. Open your search on {f.name}, with the filters you want and newest first, copy the address from the top of the browser and paste it here. Sobot opens these pages and nothing else on {f.name}.
          </div>
          <textarea rows={3} data-patrol-urls={r.id} value={text} placeholder={`${f.matches[0].replace(/\*$/, '')}…`} onChange={(e) => setText(e.target.value)} />
          {errors.map((e) => (
            <p key={e} className="err">
              {e}
            </p>
          ))}
          <button className="primary sm" data-patrol-save={r.id} onClick={() => void saveList()}>
            Save
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * The "Job sites you browse" card: sites Sobot reads only in pages the person opens. Switching one on asks Chrome for that site,
 * through Chrome's own question; switching it off gives the site back, so "off" does not rest on Sobot's word alone.
 */
export function ReadersCard() {
  const [rows, setRows] = useState<ReaderRow[]>();
  const [sources, setSources] = useState<FeedStatus['sources']>();
  const [open, setOpen] = useState<ReaderId>();
  /** The site whose warning is shown, waiting for a second click. */
  const [asking, setAsking] = useState<ReaderId>();
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    await send<ReaderRow[]>({ type: 'readers.status' }).then((r) => Array.isArray(r) && setRows(r), () => {});
    await send<FeedStatus>({ type: 'feed.status' }).then((st) => st && setSources(st.sources), () => {});
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => document.visibilityState === 'visible' && void refresh(), 15_000);
    return () => clearInterval(t);
  }, [refresh]);
  const act = useAction(refresh);

  const others = (id: ReaderId) => READER_IDS.filter((x) => x !== id && rows?.find((r) => r.id === x)?.on);
  const turnOn = (id: ReaderId) => {
    setAsking(undefined);
    setNote('');
    // Chrome only shows its question when it is asked straight from the click.
    void chrome.permissions
      .request({ origins: READERS[id].origins })
      .catch(() => false)
      .then(async (ok) => {
        if (!ok) return setNote(`Chrome was not allowed to read ${READERS[id].name}, so it stays off.`);
        await saveSettings({ readers: [...others(id), id] });
        await act.run('sync', { type: 'readers.sync' });
      });
  };
  const turnOff = (id: ReaderId) => {
    setNote('');
    void saveSettings({ readers: others(id) })
      .then(() => chrome.permissions.remove({ origins: READERS[id].origins }).catch(() => false))
      .then(() => act.run('sync', { type: 'readers.sync' }));
  };

  const now = Date.now();
  return (
    <div className="card" id="readers">
      <div className="bar">
        <div className="grow">
          <b>Job sites you browse</b>
          <div className="muted">
            When you look at a list of jobs on one of these sites, Sobot reads the job cards on your screen and nothing else. It never clicks, scrolls, signs in or asks the site for anything. Under a site that is on you can save searches for Sobot to open by itself, in a background tab, a few times an hour in the daytime. A card of a company whose own board Sobot knows gets that board read at once; other fitting
            jobs are kept under Jobs, to apply to on the site. Each is off until you switch it on, and Chrome then asks you to allow that site.
          </div>
        </div>
      </div>
      <ul className="plain" id="reader-list">
        {(rows ?? []).map((r) => {
          const f = READERS[r.id];
          const bad = r.on && (!r.allowed || (!!r.state.wall && (r.state.wallAt ?? 0) >= (r.state.at ?? 0)));
          return (
            <li key={r.id} data-reader={r.id} className={bad ? 'warn' : undefined}>
              <span className="inline">
                <button
                  className={r.on ? 'switch on' : 'switch'}
                  role="switch"
                  aria-checked={r.on}
                  data-reader-switch={r.id}
                  disabled={!!act.busy}
                  onClick={() => (r.on ? turnOff(r.id) : f.warning && asking !== r.id ? setAsking(r.id) : turnOn(r.id))}
                >
                  <i />
                  {f.name}
                </button>
                {!f.proven && <span className="tag warn">not yet tried on the real site</span>}
                <span className="grow">{readerLine(f.name, r.on, r.allowed, r.state, sources?.[r.id], now)}</span>
                <button className="ghost sm" onClick={() => setOpen(open === r.id ? undefined : r.id)}>
                  {open === r.id ? 'Less' : 'About'}
                </button>
              </span>
              {asking === r.id && (
                <div className="notice bad" data-reader-warning={r.id}>
                  {f.warning}{' '}
                  <span className="inline">
                    <button className="ghost sm" onClick={() => turnOn(r.id)}>
                      Switch it on anyway
                    </button>
                    <button className="primary sm" onClick={() => setAsking(undefined)}>
                      Leave it off
                    </button>
                  </span>
                </div>
              )}
              {r.on && r.allowed && <PatrolBox r={r} act={act} refresh={refresh} now={now} />}
              {open === r.id && (
                <div className="muted">
                  Read on: {f.matches.map((m) => m.replace(/^https:\/\//, '').replace(/\*$/, '')).join(', ')}. Compared with the real site: {f.checked}.{!f.proven && ' Until then it may miss cards there; it still only looks.'}
                  {f.warning && asking !== r.id && <> {f.warning}</>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {note && <p className="warn">{note}</p>}
      {act.error && <p className="err">{act.error}</p>}
    </div>
  );
}

/**
 * The Sources page: every way jobs reach Sobot in one table (what each brought today and so far, and how late it is),
 * then the switches of the job sites. It is the place to see which source earns its keep.
 */
export function SourcesTab() {
  const [status, setStatus] = useState<FeedStatus>();
  const [on, setOn] = useState({ sites: [] as string[], readers: [] as string[], patrol: [] as string[] });
  const refresh = useCallback(async () => {
    await send<FeedStatus>({ type: 'feed.status' }).then((st) => st && setStatus(st), () => {});
    await getSettings().then((s) => setOn({ sites: s.sites ?? [], readers: s.readers ?? [], patrol: s.patrolSites ?? [] }), () => {});
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => document.visibilityState === 'visible' && void refresh(), 15_000);
    return () => clearInterval(t);
  }, [refresh]);
  const rows = sourceRows(status, on, Date.now());
  return (
    <section>
      <p className="muted">
        Every way jobs reach Sobot. A company's own job board is the fastest: Sobot asks it directly. Job sites are slower, so Sobot uses them to learn which company just posted and then reads that company's board at once. "How late" is how old a job was, on average, when the
        source first showed it to Sobot.
      </p>
      <table id="source-table">
        <thead>
          <tr>
            <th>Source</th>
            <th>How Sobot reads it</th>
            <th>Today</th>
            <th>So far</th>
            <th>How late</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} data-source-row={r.id}>
              <td>
                <b>{r.name}</b>
              </td>
              <td>{r.how}</td>
              <td>{r.today}</td>
              <td>{r.all}</td>
              <td>{r.late}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 1 && <p className="muted">No job site is switched on yet. Each one below is off until you switch it on.</p>}
      <SourcesCard />
      <ReadersCard />
    </section>
  );
}
