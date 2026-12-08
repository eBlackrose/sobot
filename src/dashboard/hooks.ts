import { useCallback, useEffect, useState } from 'react';
import { db } from '../shared/db';
import { send, type Msg } from '../shared/messages';
import { getActiveProfileId, listProfiles } from '../shared/settings';
import type { AnswerMemory, Contact, Interview, Job, LogEvent, Outreach, WatchCompany } from '../shared/types';

export interface Data {
  jobs: Job[];
  contacts: Contact[];
  outreach: Outreach[];
  answers: AnswerMemory[];
  watch: WatchCompany[];
  interviews: Interview[];
  log: LogEvent[];
}

const EMPTY: Data = { jobs: [], contacts: [], outreach: [], answers: [], watch: [], interviews: [], log: [] };

/** The dashboard reads IndexedDB directly and re-reads on a short timer; it shows one profile's rows at a time. */
export function useData(profileId: string): [Data, () => Promise<void>] {
  const [data, setData] = useState<Data>(EMPTY);
  const load = useCallback(async () => {
    const d = await db();
    if (!profileId) return;
    const mine = <T extends { profileId: string }>(rows: T[]) => rows.filter((r) => r.profileId === profileId);
    const [jobs, contacts, outreach, answers, watch, interviews, log] = await Promise.all([
      d.getAll('jobs'),
      d.getAll('contacts'),
      d.getAll('outreach'),
      d.getAll('answers'),
      d.getAll('watch'),
      d.getAll('interviews'),
      d.getAll('log'),
    ]);
    setData({ jobs: mine(jobs), contacts: mine(contacts), outreach: mine(outreach), answers: mine(answers), watch: mine(watch), interviews: mine(interviews), log: log.slice(-300).reverse() });
  }, [profileId]);
  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 3000);
    return () => clearInterval(t);
  }, [load]);
  return [data, load];
}

export interface ProfileRef {
  id: string;
  label: string;
}

/** The profile list and which one is active; follows changes made in any extension page. */
export function useProfiles(): { profiles: ProfileRef[]; activeId: string } {
  const [st, setSt] = useState<{ profiles: ProfileRef[]; activeId: string }>({ profiles: [], activeId: '' });
  useEffect(() => {
    const load = async () => setSt({ profiles: (await listProfiles()).map((p) => ({ id: p.id, label: p.label })), activeId: await getActiveProfileId() });
    void load();
    const onChange = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local') return;
      // Profiles hold a resume file, so only re-read when the list, the active one or a name changed.
      const relevant = Object.entries(c).some(([k, v]) => k === 'activeProfile' || k === 'profileIds' || (k.startsWith('profile:') && (v.newValue as ProfileRef | undefined)?.label !== (v.oldValue as ProfileRef | undefined)?.label));
      if (relevant) void load();
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);
  return st;
}

/** A value the background keeps in storage.session, followed live. */
export function useSession<T>(key: string): T | undefined {
  const [v, setV] = useState<T>();
  useEffect(() => {
    setV(undefined);
    if (!key) return;
    void chrome.storage.session.get(key).then((r) => setV(r[key] as T | undefined));
    const on = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && key in c) setV(c[key].newValue as T | undefined);
    };
    chrome.storage.onChanged.addListener(on);
    return () => chrome.storage.onChanged.removeListener(on);
  }, [key]);
  return v;
}

export interface QueueInfo {
  running: boolean;
  jobId?: string;
  note?: string;
  appliedToday: number;
  /** The daily limit from Settings. */
  cap?: number;
  autopilot?: boolean;
  /** When autopilot looks for jobs next. */
  nextCheck?: number;
  /** What autopilot did last, in a sentence. */
  autoNote?: string;
}

/** What the apply queue is doing, asked every few seconds. */
export function useQueue(): QueueInfo {
  const [q, setQ] = useState<QueueInfo>({ running: false, appliedToday: 0 });
  useEffect(() => {
    const tick = () => void chrome.runtime.sendMessage({ type: 'queue.status' }).then((res) => res?.ok && setQ(res.data), () => {});
    tick();
    const t = setInterval(tick, 2500);
    return () => clearInterval(t);
  }, []);
  return q;
}

/** Run a background action with busy and error state. */
export function useAction(after?: () => void) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const run = useCallback(
    async <T,>(key: string, fn: Msg | (() => Promise<T>)): Promise<T | undefined> => {
      setBusy(key);
      setError('');
      try {
        return typeof fn === 'function' ? await fn() : await send<T>(fn);
      } catch (e) {
        setError((e as Error).message);
        return undefined;
      } finally {
        setBusy('');
        after?.();
      }
    },
    [after],
  );
  return { busy, error, run, setError };
}

export const when = (t?: number) => (t ? new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
export const day = (t?: number) => (t ? new Date(t).toLocaleDateString([], { dateStyle: 'medium' }) : '');

export const ago = (t?: number) => {
  if (!t) return '';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
};
