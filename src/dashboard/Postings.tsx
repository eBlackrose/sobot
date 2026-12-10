import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { countPostings, postingsPage } from '../shared/db';
import { seenFits } from '../shared/feed';
import { SITE } from '../shared/feedText';
import { BOARD_SITES } from '../shared/kinds';
import { logoPage, nameKey } from '../shared/logo';
import { DEFAULT_SETTINGS, getSettings, scopedId } from '../shared/settings';
import { agencyReason } from '../shared/startup';
import { abroadPlace, titleMisfit } from '../shared/target';
import type { BoardAts, Seen, Settings } from '../shared/types';
import { ycStartup, type YcRows } from '../shared/yc';
import { Logo } from './Logo';
import { ago, useAction, type Data } from './hooks';

const PAGE = 100;
const HOUR = 3_600_000;
/** A posting link comes from a job site's answer: only a web address becomes a link. */
const web = (url: string) => /^https?:\/\//i.test(url);
const n = (v: number) => v.toLocaleString('en-US');

type Which = 'fit' | 'out' | 'all';
const AGES: [number, string][] = [
  [0, 'Posted any time'],
  [1, 'Last hour'],
  [6, 'Last 6 hours'],
  [24, 'Last 24 hours'],
  [72, 'Last 3 days'],
  [168, 'Last 7 days'],
];

/** Where a posting stands for the person looking at the page. */
function standing(r: Seen, isJob: boolean, rules: Settings): { text: string; fits: boolean } {
  if (isJob) return { text: 'In your Jobs', fits: true };
  if (agencyReason({ company: r.company })) return { text: 'Left out: a staffing agency', fits: false };
  if (titleMisfit(r.title, rules)) return { text: 'Left out: another kind of role', fits: false };
  if (abroadPlace(r.location, rules.country)) return { text: 'Left out: for people in another country', fits: false };
  if (!seenFits(r, [rules])) return { text: 'Left out: not remote, or tied to an office', fits: false };
  return { text: 'Title and place fit', fits: true };
}

/** One value of chrome.storage.local, kept up to date while the page is open. */
function useStored<T>(key: string): T | undefined {
  const [v, setV] = useState<T>();
  useEffect(() => {
    void chrome.storage.local.get(key).then((r) => setV(r[key] as T | undefined));
    const on = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && key in c) setV(c[key].newValue as T | undefined);
    };
    chrome.storage.onChanged.addListener(on);
    return () => chrome.storage.onChanged.removeListener(on);
  }, [key]);
  return v;
}

/** Every posting the feed read, newest first: the place to see what the filters leave out, and to pick a job by hand. */
export function PostingsTab({ data, profileId }: { data: Data; profileId: string }) {
  const [rules, setRules] = useState<Settings>(DEFAULT_SETTINGS);
  const [rows, setRows] = useState<Seen[]>([]);
  const [next, setNext] = useState<[number, string]>();
  const [scanned, setScanned] = useState(0);
  const [total, setTotal] = useState<number>();
  const [used, setUsed] = useState<number>();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(true);
  // Only what passes the filters, until the person asks for the rest: the other postings are for another country, another role or an office.
  const [which, setWhich] = useState<Which>('fit');
  const [hours, setHours] = useState(0);
  const [system, setSystem] = useState('');
  const [startups, setStartups] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const { busy, error, run } = useAction();
  /** A search that was overtaken by a newer one must not put its rows on the page. */
  const turn = useRef(0);
  const yc = useStored<YcRows>('yc:rows');
  const pages = useStored<Record<string, { logo?: string }>>('logo:pages');

  useEffect(() => void getSettings(profileId).then(setRules), [profileId]);
  useEffect(() => {
    void countPostings().then(setTotal);
    void navigator.storage?.estimate?.().then((e) => setUsed(e.usage));
  }, []);

  const mine = useMemo(() => new Set(data.jobs.flatMap((j) => [j.id, ...(j.keys ?? [])])), [data.jobs]);
  const isJob = useCallback((r: Seen) => mine.has(scopedId(profileId, r.id)), [mine, profileId]);
  const listed = useCallback((r: Seen) => yc?.[nameKey(r.company)], [yc]);

  const load = useCallback(
    async (from?: [number, string]) => {
      const me = ++turn.current;
      setLoading(true);
      const text = q.trim().toLowerCase();
      const since = hours ? Date.now() - hours * HOUR : 0;
      const fits = (r: Seen) => seenFits(r, [rules]) && !agencyReason({ company: r.company });
      const keep = (r: Seen) =>
        (!open || r.closedAt === undefined) &&
        (which === 'all' || fits(r) === (which === 'fit')) &&
        (!since || (r.postedAt ?? r.seenAt) >= since) &&
        (!system || r.id.startsWith(`${system}:`)) &&
        (!startups || ycStartup(listed(r))) &&
        (!text || `${r.company} ${r.title} ${r.location ?? ''}`.toLowerCase().includes(text));
      const page = await postingsPage(from, PAGE, keep);
      if (me !== turn.current) return;
      setRows((cur) => (from ? [...cur, ...page.rows] : page.rows));
      setScanned((cur) => (from ? cur : 0) + page.scanned);
      setNext(page.next);
      setLoading(false);
    },
    [q, open, which, hours, system, startups, rules, listed],
  );
  // A new search starts a moment after the last key, so typing does not walk the store once per letter.
  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  // The companies on screen whose logo is not known yet: the background reads it from their own board page, once.
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const want = [...new Set(rows.map((r) => logoPage(r)).filter((p): p is string => !!p && !pages?.[p] && !asked.current.has(p)))];
    if (!want.length) return;
    for (const p of want) asked.current.add(p);
    void chrome.runtime.sendMessage({ type: 'logos.want', pages: want }).catch(() => {});
  }, [rows, pages]);

  const save = (r: Seen) =>
    void run(r.id, async () => {
      await chrome.runtime.sendMessage({ type: 'job.addUrl', url: r.url }).then((res) => {
        if (!res?.ok) throw new Error(res?.error ?? 'Sobot could not save this job. Open the posting and use "Save this job" in the Sobot popup instead.');
      });
      setSaved((cur) => new Set(cur).add(r.id));
    });

  const changed = which !== 'fit' || hours !== 0 || !!system || startups || !open || !!q;
  const reset = () => {
    setQ('');
    setWhich('fit');
    setHours(0);
    setSystem('');
    setStartups(false);
    setOpen(true);
  };

  return (
    <section className="postings">
      <p className="muted">
        Every posting Sobot read on a company job board, whether or not it became one of your jobs. Your filters decide which ones go to Jobs. This page opens on the ones whose title and place fit; choose "Everything" to see the rest too (other countries, other roles, offices,
        staffing agencies).
        {total !== undefined && ` ${n(total)} postings are kept`}
        {used !== undefined && total !== undefined && `, and Sobot uses about ${n(Math.round(used / 1_048_576))} MB of this computer's storage in all`}
        {total !== undefined && '.'}
      </p>
      <div className="filters">
        <input className="search" type="search" value={q} placeholder="Search company, title or place" onChange={(e) => setQ(e.target.value)} aria-label="Search postings" />
        <select value={which} onChange={(e) => setWhich(e.target.value as Which)} aria-label="Which postings" title="Fits my filters: remote, open to people in your country, your kind of role, not a staffing agency">
          <option value="fit">Fits my filters</option>
          <option value="out">Left out</option>
          <option value="all">Everything</option>
        </select>
        <select value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label="When it was posted">
          {AGES.map(([h, name]) => (
            <option key={h} value={h}>
              {name}
            </option>
          ))}
        </select>
        <select value={system} onChange={(e) => setSystem(e.target.value)} aria-label="Job system">
          <option value="">Any job system</option>
          {BOARD_SITES.map((ats: BoardAts) => (
            <option key={ats} value={ats}>
              {SITE[ats]}
            </option>
          ))}
        </select>
        <button className={startups ? 'chip on' : 'chip'} onClick={() => setStartups(!startups)} title="Only small companies from the public list of Y Combinator startups">
          Startups
        </button>
        <button className={open ? 'chip on' : 'chip'} onClick={() => setOpen(!open)} title="Leave out postings the company took down">
          Open only
        </button>
        {changed && (
          <button className="ghost sm" onClick={reset}>
            Reset
          </button>
        )}
        {!!rows.length && <span className="muted push">{`${n(rows.length)}${next ? '+' : ''} shown`}</span>}
      </div>
      {error && <p className="err">{error}</p>}
      {!rows.length && !loading && (
        <p className="muted">
          {total === 0
            ? 'Nothing yet. Postings appear here as company boards are read: follow a company on the Companies page, or switch on the public list there.'
            : next
              ? `Nothing found in the newest ${n(scanned)} postings. Press "Look further" to search older ones.`
              : 'No posting matches. Change the search or a filter, or press Reset.'}
        </p>
      )}
      {!!rows.length && (
        <table data-postings>
          <thead>
            <tr>
              <th>Posting</th>
              <th>Company</th>
              <th>Posted</th>
              <th>For you</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const st = standing(r, isJob(r) || saved.has(r.id), rules);
              const co = listed(r);
              const page = logoPage(r);
              return (
                <tr key={r.id} data-posting={r.id}>
                  <td className="co">
                    <Logo j={{ company: r.company, logo: (page && pages?.[page]?.logo) || co?.logo, companyDomain: co?.domain }} />
                    {web(r.url) ? (
                      <a className="role" href={r.url} target="_blank" rel="noreferrer">
                        {r.title}
                      </a>
                    ) : (
                      <b className="role">{r.title}</b>
                    )}
                    <div className="meta">{[r.location, r.remote === true && !/remote/i.test(r.location ?? '') ? 'remote' : undefined, r.salary].filter(Boolean).join(' · ') || '–'}</div>
                  </td>
                  <td>
                    <b>{r.company}</b>
                    {ycStartup(co) && (
                      <span className="tag good" title={[co?.batch && `Y Combinator, ${co.batch}`, co?.about].filter(Boolean).join('. ')}>
                        Startup
                      </span>
                    )}
                    <div className="muted">{[co?.size ? `${co.size} people` : undefined, SITE[r.id.split(':')[0] as BoardAts]].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td className="nowrap">
                    {r.postedAt ? ago(r.postedAt) : r.base ? 'already open' : `seen ${ago(r.seenAt)}`}
                    {r.closedAt !== undefined && <div className="muted">taken down {ago(r.closedAt)}</div>}
                  </td>
                  <td className={st.fits ? '' : 'muted'}>{st.text}</td>
                  <td className="actions">
                    {st.text === 'Title and place fit' && r.closedAt === undefined && (
                      <button className="sm" disabled={busy === r.id} onClick={() => save(r)}>
                        {busy === r.id ? 'Saving…' : 'Save as a job'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {loading && <p className="muted">Looking…</p>}
      {next && !loading && (
        <p>
          <button onClick={() => void load(next)}>{rows.length ? 'Show more' : 'Look further'}</button> <span className="muted">Looked at the newest {n(scanned)} postings so far.</span>
        </p>
      )}
    </section>
  );
}
