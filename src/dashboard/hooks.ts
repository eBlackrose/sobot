import { useCallback, useEffect, useRef, useState } from 'react';
import { db, onDbChange } from '../shared/db';
import { send, type Msg } from '../shared/messages';
import { getActiveProfileId, listProfiles } from '../shared/settings';
import type { AnswerMemory, Applied, Contact, Interview, Job, LogEvent, Outreach, WatchCompany } from '../shared/types';

export interface Data {
  jobs: Job[];
  contacts: Contact[];
  outreach: Outreach[];
  answers: AnswerMemory[];
  watch: WatchCompany[];
  interviews: Interview[];
  log: LogEvent[];
  /** The applied ledger: every press of Submit. */
  applied: Applied[];
}

const EMPTY: Data = { jobs: [], contacts: [], outreach: [], answers: [], watch: [], interviews: [], log: [], applied: [] };

type Key = keyof Data;
const KEYS = Object.keys(EMPTY) as Key[];
const LOG_SHOWN = 300;

/** The named stores, for one profile. */
async function read(profileId: string, keys: Key[]): Promise<Partial<Data>> {
  const d = await db();
  const mine = async <T extends { profileId: string }>(rows: Promise<T[]>) => (await rows).filter((r) => r.profileId === profileId);
  const one: { [K in Key]: () => Promise<Data[K]> } = {
    // Through the profile index: the store holds every profile's jobs.
    jobs: () => d.getAllFromIndex('jobs', 'profile', profileId),
    contacts: () => mine(d.getAll('contacts')),
    outreach: () => mine(d.getAll('outreach')),
    answers: () => mine(d.getAll('answers')),
    watch: () => mine(d.getAll('watch')),
    interviews: () => mine(d.getAll('interviews')),
    // Only the lines that are shown, newest first.
    log: async () => {
      const last = (await d.transaction('log').store.openKeyCursor(null, 'prev'))?.key;
      return last === undefined ? [] : (await d.getAll('log', IDBKeyRange.lowerBound(last - LOG_SHOWN + 1))).reverse();
    },
    applied: () => mine(d.getAll('applied')),
  };
  const out: Partial<Data> = {};
  await Promise.all(
    keys.map(async (k) => {
      (out as Record<Key, unknown>)[k] = await one[k]();
    }),
  );
  return out;
}

/**
 * The dashboard reads IndexedDB directly and shows one profile's rows at a time. Every write in the extension is announced (`onDbChange`),
 * so every 3 seconds only the stores that changed are read again; everything is read again every 30 seconds in case an announcement was lost.
 */
export function useData(profileId: string): [Data, () => Promise<void>] {
  const [data, setData] = useState<Data>(EMPTY);
  const dirty = useRef(new Set<Key>());
  const load = useCallback(async () => {
    if (!profileId) return;
    dirty.current.clear();
    const all = await read(profileId, KEYS);
    setData((d) => ({ ...d, ...all }));
  }, [profileId]);
  useEffect(() => {
    let live = true;
    let busy = false;
    let ticks = 0;
    void load();
    const stop = onDbChange((stores) => {
      for (const s of stores) if (s in EMPTY) dirty.current.add(s as Key);
    });
    const t = setInterval(async () => {
      if (document.visibilityState !== 'visible' || busy || !profileId) return;
      busy = true;
      try {
        if (++ticks % 10 === 0) return await load();
        if (!dirty.current.size) return;
        const keys = [...dirty.current];
        dirty.current.clear();
        const part = await read(profileId, keys);
        if (live) setData((d) => ({ ...d, ...part }));
      } finally {
        busy = false;
      }
    }, 3000);
    return () => {
      live = false;
      clearInterval(t);
      stop();
    };
  }, [load, profileId]);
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
