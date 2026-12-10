import { siteFeedName } from '../shared/sites';
import { useEffect, useMemo, useState } from 'react';
import { patchJob } from '../shared/db';
import { ledgerOf } from '../shared/ledger';
import { ageText, boardSites, closedLine, newestAt } from '../shared/feedText';
import { DEFAULT_SETTINGS, getSettings } from '../shared/settings';
import { VIEWS, VIEW_LABEL, WAY_CHOICE, WAY_TAG, applyWay, companyInfo, jobVerdict, sizeMax, viewOf, whyNotAuto, type View } from '../shared/startup';
import type { Job, JobStatus, Settings } from '../shared/types';
import { JobPanel, label } from './JobPanel';
import { Logo } from './Logo';
import { ago, useAction, type Data } from './hooks';

export { label } from './JobPanel';

type SortKey = 'company' | 'fit' | 'size' | 'founded' | 'updated' | 'newest';
const COLUMN = { company: 'Company', fit: 'Fit', size: 'People', founded: 'Founded', updated: 'Updated' } as const;
const SOURCE = { jobright: 'Jobright', watchlist: 'Companies list', board: 'Company board', manual: 'Added by hand', site: 'Job site' } as const;
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);

export function Jobs({ data, reload }: { data: Data; reload: () => void }) {
  const [view, setView] = useState<View>();
  const [q, setQ] = useState('');
  const [minFit, setMinFit] = useState(0);
  const [source, setSource] = useState('');
  const [way, setWay] = useState('');
  const [kind, setKind] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>();
  const [openId, setOpenId] = useState<string>();
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState('');
  const [limits, setLimits] = useState<Settings>(DEFAULT_SETTINGS);
  const { busy, error, run } = useAction(reload);
  useEffect(() => void getSettings().then(setLimits), []);

  const items = useMemo(
    () =>
      data.jobs.map((j) => {
        const info = companyInfo(j);
        const verdict = jobVerdict(j, limits);
        return { j, info, verdict, view: viewOf(j, verdict) };
      }),
    [data.jobs, limits],
  );
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length };
    for (const it of items) c[it.view] = (c[it.view] ?? 0) + 1;
    return c;
  }, [items]);

  // Start on the jobs waiting for a decision; stay where the person went after that.
  const shown: View = view ?? (counts.new ? 'new' : 'all');
  useEffect(() => {
    if (!view && items.length) setView(counts.new ? 'new' : 'all');
  }, [items.length]);
  // The order people have without choosing one: newest first for jobs to decide on (being early is the point), best fit first for the ones left out, last change first elsewhere.
  const usual = shown === 'new' ? ('newest' as const) : shown === 'other' ? ('fit' as const) : ('updated' as const);
  const order = sort ?? { key: usual, down: true };

  const rows = useMemo(() => {
    const text = q.trim().toLowerCase();
    const value = (it: (typeof items)[number]): string | number | undefined =>
      order.key === 'company' ? it.j.company.toLowerCase() : order.key === 'fit' ? it.j.score : order.key === 'size' ? sizeMax(it.info.size) : order.key === 'founded' ? it.info.founded : order.key === 'newest' ? newestAt(it.j) : it.j.statusAt;
    return items
      .filter((it) => shown === 'all' || it.view === shown)
      .filter((it) => !text || `${it.j.company} ${it.j.title} ${it.j.location ?? ''}`.toLowerCase().includes(text))
      .filter((it) => !minFit || (it.j.score ?? 0) >= minFit)
      .filter((it) => !source || it.j.source === source)
      .filter((it) => !way || applyWay(it.j) === way)
      .filter((it) => !kind || it.verdict.kind === kind)
      .sort((a, b) => {
        // New jobs, in the usual order: companies known to be startups come before the ones nothing is known about.
        if (!sort && shown === 'new' && (a.verdict.kind === 'yes') !== (b.verdict.kind === 'yes')) return a.verdict.kind === 'yes' ? -1 : 1;
        const [x, y] = [value(a), value(b)];
        // Unknown always goes last, whichever way the column is sorted.
        if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
        return (x < y ? -1 : x > y ? 1 : 0) * (order.down ? -1 : 1);
      });
  }, [items, shown, q, minFit, source, way, kind, sort, order.key, order.down]);

  const led = useMemo(() => ledgerOf(data.applied), [data.applied]);
  const open = items.find((it) => it.j.id === openId);
  const picked = rows.filter((it) => checked.has(it.j.id));
  const canQueue = picked.filter((it) => it.j.status === 'new' && it.j.applyUrl);
  const canSkip = picked.filter((it) => it.j.status === 'new' || it.j.status === 'queued');

  const set = (j: Job, status: JobStatus) =>
    void run(j.id, async () => {
      // Queued by hand is the person's choice from here on, whoever queued it before.
      await patchJob(j.id, { status, ...(status === 'queued' ? { queuedBy: undefined } : {}), ...(status === 'applied' && !j.appliedAt ? { appliedAt: Date.now(), appliedVia: 'manual' as const } : {}) });
    });
  const setMany = (list: typeof picked, status: JobStatus) =>
    void run('bulk', async () => {
      for (const it of list) await patchJob(it.j.id, { status, ...(status === 'queued' ? { queuedBy: undefined } : {}) });
      setChecked(new Set());
    });
  const go = (v: View) => {
    setView(v);
    // A column order belongs to one list; "newest first" is a choice like the filters beside it and stays.
    setSort((cur) => (cur?.key === 'newest' ? cur : undefined));
    setChecked(new Set());
  };
  const sortBy = (key: SortKey) => setSort({ key, down: order.key === key ? !order.down : key !== 'company' });
  const tick = (id: string) => {
    const next = new Set(checked);
    if (!next.delete(id)) next.add(id);
    setChecked(next);
  };

  // Arrow keys walk the list while a job is open; Esc closes it.
  useEffect(() => {
    if (!openId) return;
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      if (e.key === 'Escape') return setOpenId(undefined);
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const at = rows.findIndex((it) => it.j.id === openId);
      const next = rows[at + (e.key === 'ArrowDown' ? 1 : -1)];
      if (!next) return;
      e.preventDefault();
      setOpenId(next.j.id);
      document.querySelector(`tr[data-job="${CSS.escape(next.j.id)}"]`)?.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openId, rows]);

  const head = (key: SortKey, name: string, cls = '') => (
    <th className={`sort ${cls}`} onClick={() => sortBy(key)} aria-sort={order.key === key ? (order.down ? 'descending' : 'ascending') : undefined} title="Sort">
      {name}
      {order.key === key ? (order.down ? ' ↓' : ' ↑') : ''}
    </th>
  );
  const filtered = !!(q.trim() || minFit || source || way);
  // Company facts are known for few jobs: a column shows only when one of the rows in view has something in it.
  const hasSize = rows.some((it) => it.info.size);
  const hasFounded = rows.some((it) => it.info.founded);
  const hasStage = rows.some((it) => it.info.stage);
  const cols = 6 + Number(hasSize) + Number(hasFounded) + Number(hasStage);
  const now = Date.now();

  return (
    <section className={open ? 'jobs split' : 'jobs'}>
      <div className="jobs-list">
        <div className="views">
          <div className="chips">
          {VIEWS.filter((v) => v === 'new' || v === 'all' || counts[v]).map((v) => (
            <button key={v} data-view={v} className={shown === v ? 'chip on' : 'chip'} onClick={() => go(v)} title={v === 'other' ? 'New jobs that are not remote, have another kind of title, come from a staffing agency or from a company over your startup limits. Kept apart so they are never queued with the rest.' : undefined}>
              {VIEW_LABEL[v]} <b>{counts[v] ?? 0}</b>
            </button>
          ))}
          </div>
          <button onClick={() => setAdding(!adding)}>+ Add a job</button>
        </div>

        <div className="filters">
          <input className="search" type="search" placeholder="Search company, role or place" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={minFit} onChange={(e) => setMinFit(Number(e.target.value))} aria-label="Fit score">
            <option value={0}>Any fit</option>
            {[60, 70, 80, 90].map((n) => (
              <option key={n} value={n}>
                Fit {n} or more
              </option>
            ))}
          </select>
          <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Where the job came from">
            <option value="">From anywhere</option>
            {Object.entries(SOURCE).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
          <select value={way} onChange={(e) => setWay(e.target.value)} aria-label="How you apply" title="Sobot applies: it fills and submits the form. You press Submit: it fills the form and you submit. Apply yourself: you apply on the site.">
            <option value="">Any way to apply</option>
            {Object.entries(WAY_CHOICE).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind of company" title="A startup is a company inside your limits for people and age (Settings), or one known to be at an early stage. Size not known: Sobot could not tell yet.">
            <option value="">Any company</option>
            <option value="yes">Startups only</option>
            <option value="unknown">Size not known</option>
          </select>
          <select value={!sort ? '' : sort.key === 'newest' ? 'newest' : sort.key === 'fit' && usual === 'newest' ? 'fit' : 'column'} onChange={(e) => setSort(e.target.value === 'newest' ? { key: 'newest', down: true } : e.target.value === 'fit' ? { key: 'fit', down: true } : undefined)} aria-label="Order of the list">
            <option value="">{usual === 'newest' ? 'Newest first, startups on top' : usual === 'fit' ? 'Best fit first' : 'Last change first'}</option>
            {usual === 'newest' ? <option value="fit">Best fit first</option> : <option value="newest">Newest first</option>}
            {sort && sort.key !== 'newest' && !(sort.key === 'fit' && usual === 'newest') && (
              <option value="column">
                By column: {COLUMN[sort.key]} {sort.down ? '↓' : '↑'}
              </option>
            )}
          </select>
        </div>

        {adding && (
          <form
            className="filters"
            onSubmit={(e) => {
              e.preventDefault();
              void run('add', { type: 'job.addUrl', url }).then((r) => {
                if (!r) return;
                setUrl('');
                setAdding(false);
              });
            }}
          >
            <input className="wide" autoFocus placeholder={`Paste a job link from ${boardSites()}`} value={url} onChange={(e) => setUrl(e.target.value)} />
            <button className="primary" disabled={!url || busy === 'add'}>
              {busy === 'add' ? 'Adding…' : 'Add'}
            </button>
          </form>
        )}

        {picked.length > 0 && (
          <div className="bulk">
            <span>{picked.length} selected</span>
            <button className="primary sm" disabled={!canQueue.length || busy === 'bulk'} onClick={() => setMany(canQueue, 'queued')}>
              Queue {canQueue.length} to apply
            </button>
            <button className="sm" disabled={!canSkip.length || busy === 'bulk'} onClick={() => setMany(canSkip, 'skipped')}>
              Skip {canSkip.length}
            </button>
            <button className="ghost sm" onClick={() => setChecked(new Set())}>
              Clear
            </button>
            {canQueue.length < picked.length && <span className="muted">Only new jobs with an application link can be queued.</span>}
          </div>
        )}
        {error && !open && <p className="err">{error}</p>}

        <table>
          <thead>
            <tr>
              <th className="ck">
                <input type="checkbox" aria-label="Select all shown" checked={rows.length > 0 && picked.length === rows.length} onChange={() => setChecked(picked.length === rows.length ? new Set() : new Set(rows.map((it) => it.j.id)))} />
              </th>
              <th>Job</th>
              {head('fit', 'Fit', 'n')}
              {hasSize && head('size', 'People', 'n')}
              {hasFounded && head('founded', 'Founded', 'n')}
              {hasStage && <th className="hs">Stage</th>}
              <th>Status</th>
              {head('updated', 'Updated', 'n hs')}
              <th className="hs"></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ j, info, verdict }) => {
              const tooBig = (sizeMax(info.size) ?? 0) > limits.startupMaxSize;
              const way = applyWay(j);
              const tooOld = !!info.founded && new Date().getFullYear() - info.founded > limits.startupMaxAge;
              const n = data.interviews.filter((i) => i.jobId === j.id).length;
              return (
                <tr key={j.id} data-job={j.id} className={openId === j.id ? 'on' : ''} onClick={() => setOpenId(j.id)}>
                  <td className="ck" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label={`Select ${j.company}, ${j.title}`} checked={checked.has(j.id)} onChange={() => tick(j.id)} />
                  </td>
                  <td className="co">
                    <Logo j={j} />
                    <b className="role">{j.title}</b>
                    {verdict.kind === 'yes' && j.status === 'new' && (
                      <span className="tag good" title={verdict.why}>
                        Startup
                      </span>
                    )}
                    {verdict.tag && j.status === 'new' && (
                      <span className="tag bad" title={verdict.why}>
                        {verdict.tag}
                      </span>
                    )}
                    {j.closedAt && (
                      <span className="tag warn" title={`${closedLine(j, now)}.`}>
                        Taken down
                      </span>
                    )}
                    {way !== 'auto' && (j.status === 'new' || j.status === 'queued') && (
                      <span className="tag soft" data-way={way} title={WAY_TAG[way].title}>
                        {WAY_TAG[way].label}
                      </span>
                    )}
                    <div className="meta">
                      <span className="who">{j.company}</span>
                      {[j.location, ageText(j, now), j.salary, j.resume ? 'resume ready' : '', n > 0 && `${n} interview${n > 1 ? 's' : ''}`].filter(Boolean).map((x) => ` · ${x}`)}
                      <span className="src">{[j.source === 'site' && j.via ? `via ${siteFeedName(j.via)}` : SOURCE[j.source], j.appliedVia && j.appliedVia !== j.source && `applied via ${j.appliedVia}`].filter(Boolean).map((x) => ` · ${x}`)}</span>
                    </div>
                    {/* Only where Sobot could have applied: an "Apply yourself" job says so in its tag already. */}
                    {j.status === 'new' && way === 'auto' && verdict.kind !== 'no' && whyNotAuto(j, verdict, limits, now, led) && <div className="muted why">Not auto-applied: {whyNotAuto(j, verdict, limits, now, led)}</div>}
                  </td>
                  <td className="n" title={j.scoreReason}>
                    <span className={`fit ${(j.score ?? 0) >= 85 ? 'hi' : (j.score ?? 0) >= 70 ? 'mid' : ''}`}>{j.score ?? '–'}</span>
                  </td>
                  {hasSize && (
                    <td className={tooBig ? 'n over' : 'n'} title={tooBig ? `Over your limit of ${limits.startupMaxSize} people` : undefined}>
                      {info.size ?? '–'}
                    </td>
                  )}
                  {hasFounded && (
                    <td className={tooOld ? 'n over' : 'n'} title={tooOld ? `Older than your limit of ${limits.startupMaxAge} years` : undefined}>
                      {info.founded ?? '–'}
                    </td>
                  )}
                  {hasStage && <td className="hs">{info.stage ?? '–'}</td>}
                  <td className="n">
                    <span className={`st st-${j.status}`}>{label(j.status)}</span>
                  </td>
                  <td className="muted n hs">{ago(j.statusAt)}</td>
                  <td className="actions hs" onClick={(e) => e.stopPropagation()}>
                    {j.status === 'new' && j.applyUrl && (
                      <button className="sm" onClick={() => set(j, 'queued')}>
                        Queue
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr className="empty">
                <td colSpan={cols} className="muted">
                  {!items.length
                    ? 'No jobs here yet. Press Import from Jobright at the top, add startups under Companies, or add a job link.'
                    : filtered
                      ? 'No job matches the search and filters above.'
                      : shown === 'new'
                        ? `Nothing new to decide on.${counts.other ? ` ${counts.other} new job(s) are under "Filtered out".` : ''} Import from Jobright to get more.`
                        : 'Nothing in this list.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {open && <JobPanel key={open.j.id} j={open.j} info={open.info} verdict={open.verdict} data={data} run={run} busy={busy} error={error} set={set} close={() => setOpenId(undefined)} reload={reload} />}
    </section>
  );
}
