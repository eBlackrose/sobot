import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { countPostings, postingsPage } from '../shared/db';
import { seenFits } from '../shared/feed';
import { DEFAULT_SETTINGS, getSettings, scopedId } from '../shared/settings';
import { agencyReason } from '../shared/startup';
import { abroadPlace, titleMisfit } from '../shared/target';
import type { Seen, Settings } from '../shared/types';
import { ago, useAction, type Data } from './hooks';

const PAGE = 100;
/** A posting link comes from a job site's answer: only a web address becomes a link. */
const web = (url: string) => /^https?:\/\//i.test(url);
const n = (v: number) => v.toLocaleString('en-US');

/** Where a posting stands for the person looking at the page. */
function standing(r: Seen, isJob: boolean, rules: Settings): { text: string; fits: boolean } {
  if (isJob) return { text: 'In your Jobs', fits: true };
  if (agencyReason({ company: r.company })) return { text: 'Left out: a staffing agency', fits: false };
  if (titleMisfit(r.title, rules)) return { text: 'Left out: another kind of role', fits: false };
  if (abroadPlace(r.location, rules.country)) return { text: 'Left out: for people in another country', fits: false };
  if (!seenFits(r, [rules])) return { text: 'Left out: not remote, or tied to an office', fits: false };
  return { text: 'Title and place fit', fits: true };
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
  const [fit, setFit] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const { busy, error, run } = useAction();
  /** A search that was overtaken by a newer one must not put its rows on the page. */
  const turn = useRef(0);

  useEffect(() => void getSettings(profileId).then(setRules), [profileId]);
  useEffect(() => {
    void countPostings().then(setTotal);
    void navigator.storage?.estimate?.().then((e) => setUsed(e.usage));
  }, []);

  const mine = useMemo(() => new Set(data.jobs.flatMap((j) => [j.id, ...(j.keys ?? [])])), [data.jobs]);
  const isJob = useCallback((r: Seen) => mine.has(scopedId(profileId, r.id)), [mine, profileId]);

  const load = useCallback(
    async (from?: [number, string]) => {
      const me = ++turn.current;
      setLoading(true);
      const text = q.trim().toLowerCase();
      const keep = (r: Seen) => (!open || r.closedAt === undefined) && (!fit || (seenFits(r, [rules]) && !agencyReason({ company: r.company }))) && (!text || `${r.company} ${r.title} ${r.location ?? ''}`.toLowerCase().includes(text));
      const page = await postingsPage(from, PAGE, keep);
      if (me !== turn.current) return;
      setRows((cur) => (from ? [...cur, ...page.rows] : page.rows));
      setScanned((cur) => (from ? cur : 0) + page.scanned);
      setNext(page.next);
      setLoading(false);
    },
    [q, open, fit, rules],
  );
  // A new search starts a moment after the last key, so typing does not walk the store once per letter.
  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  const save = (r: Seen) =>
    void run(r.id, async () => {
      await chrome.runtime.sendMessage({ type: 'job.addUrl', url: r.url }).then((res) => {
        if (!res?.ok) throw new Error(res?.error ?? 'Sobot could not save this job. Open the posting and use "Save this job" in the Sobot popup instead.');
      });
      setSaved((cur) => new Set(cur).add(r.id));
    });

  return (
    <section>
      <p className="muted">
        Every posting Sobot read on a company job board, whether or not it became one of your jobs. Your filters decide which ones go to Jobs. This page shows the ones whose title and place fit; switch off "Fits my filters" to see the rest too (other countries, other roles, offices, staffing agencies).
        {total !== undefined && ` ${n(total)} postings are kept`}
        {used !== undefined && total !== undefined && `, and Sobot uses about ${n(Math.round(used / 1_048_576))} MB of this computer's storage in all`}
        {total !== undefined && '.'}
      </p>
      <div className="chips">
        <input type="search" value={q} placeholder="Search company, title or place" onChange={(e) => setQ(e.target.value)} aria-label="Search postings" />
        <button className={open ? 'chip on' : 'chip'} onClick={() => setOpen(!open)} title="Leave out postings the company took down">
          Open only
        </button>
        <button className={fit ? 'chip on' : 'chip'} onClick={() => setFit(!fit)} title="Only postings whose title and place pass your filters: remote, open to people in your country, your kind of role, not a staffing agency">
          Fits my filters
        </button>
      </div>
      {error && <p className="err">{error}</p>}
      {!rows.length && !loading && (
        <p className="muted">
          {total === 0
            ? 'Nothing yet. Postings appear here as company boards are read: follow a company on the Companies page, or switch on the public list there.'
            : next
              ? `Nothing found in the newest ${n(scanned)} postings. Press "Look further" to search older ones.`
              : 'No posting matches. Change the search or switch off a filter.'}
        </p>
      )}
      {!!rows.length && (
        <table data-postings>
          <thead>
            <tr>
              <th>Company</th>
              <th>Posting</th>
              <th>Posted</th>
              <th>For you</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const st = standing(r, isJob(r) || saved.has(r.id), rules);
              return (
                <tr key={r.id} data-posting={r.id}>
                  <td>
                    <b>{r.company}</b>
                  </td>
                  <td>
                    {web(r.url) ? (
                      <a href={r.url} target="_blank" rel="noreferrer">
                        {r.title}
                      </a>
                    ) : (
                      r.title
                    )}
                    <div className="muted">{[r.location, r.remote === true ? 'remote' : undefined, r.salary].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td className="nowrap">
                    {r.postedAt ? ago(r.postedAt) : r.base ? 'already open' : `seen ${ago(r.seenAt)}`}
                    {r.closedAt !== undefined && <div className="muted">taken down {ago(r.closedAt)}</div>}
                  </td>
                  <td className={st.fits ? '' : 'muted'}>{st.text}</td>
                  <td>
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
