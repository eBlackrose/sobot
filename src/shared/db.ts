import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { DEFAULT_PROFILE_ID } from './settings';
import type { AnswerMemory, Contact, Interview, Job, JobStatus, LogEvent, Outreach, WatchCompany } from './types';

interface Schema extends DBSchema {
  jobs: { key: string; value: Job; indexes: { status: JobStatus; company: string } };
  contacts: { key: string; value: Contact; indexes: { domain: string } };
  outreach: { key: string; value: Outreach; indexes: { status: string; jobId: string; contactId: string } };
  answers: { key: string; value: AnswerMemory };
  watch: { key: string; value: WatchCompany };
  interviews: { key: string; value: Interview; indexes: { jobId: string } };
  log: { key: number; value: LogEvent; indexes: { at: number } };
}

/** Stores whose rows belong to one profile. */
const STORES = ['jobs', 'contacts', 'outreach', 'answers', 'watch', 'interviews'] as const;

let dbp: Promise<IDBPDatabase<Schema>> | undefined;

export function db() {
  dbp ??= openDB<Schema>('sobot', 2, {
    upgrade(d, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        const jobs = d.createObjectStore('jobs', { keyPath: 'id' });
        jobs.createIndex('status', 'status');
        jobs.createIndex('company', 'company');
        d.createObjectStore('contacts', { keyPath: 'id' }).createIndex('domain', 'domain');
        const o = d.createObjectStore('outreach', { keyPath: 'id' });
        o.createIndex('status', 'status');
        o.createIndex('jobId', 'jobId');
        o.createIndex('contactId', 'contactId');
        d.createObjectStore('answers', { keyPath: 'key' });
        d.createObjectStore('watch', { keyPath: 'id' });
        d.createObjectStore('log', { keyPath: 'id', autoIncrement: true }).createIndex('at', 'at');
      }
      if (oldVersion < 2) {
        d.createObjectStore('interviews', { keyPath: 'id' }).createIndex('jobId', 'jobId');
        // Rows written before profiles existed belong to the first profile.
        if (oldVersion >= 1) {
          for (const s of ['jobs', 'contacts', 'outreach', 'answers', 'watch'] as const) {
            void (async () => {
              let c = await tx.objectStore(s).openCursor();
              while (c) {
                const v = c.value as { profileId?: string };
                if (!v.profileId) await c.update({ ...c.value, profileId: DEFAULT_PROFILE_ID } as never);
                c = await c.continue();
              }
            })();
          }
        }
      }
    },
  });
  return dbp;
}

export async function logEvent(level: LogEvent['level'], message: string, jobId?: string) {
  const d = await db();
  await d.add('log', { at: Date.now(), level, message, jobId });
  // Keep the log bounded.
  if (Math.random() < 0.02) {
    const keys = await d.getAllKeys('log');
    if (keys.length > 3000) await d.delete('log', IDBKeyRange.upperBound(keys[keys.length - 2000]));
  }
  if (level === 'error') console.error('[sobot]', message);
}

export async function getJob(id: string) {
  return (await db()).get('jobs', id);
}

/** Update a job. A status change is stamped and added to the job's history. */
export async function patchJob(id: string, patch: Partial<Job>, note?: string) {
  const d = await db();
  const tx = d.transaction('jobs', 'readwrite');
  const cur = await tx.store.get(id);
  if (!cur) return undefined;
  const next: Job = { ...cur, ...patch };
  if (patch.status && patch.status !== cur.status) {
    next.statusAt = Date.now();
    next.history = [...(cur.history ?? []), { at: next.statusAt, status: patch.status, note: note ?? patch.error }].slice(-100);
  }
  await tx.store.put(next);
  await tx.done;
  return next;
}

export async function jobsOf(profileId: string) {
  return (await (await db()).getAll('jobs')).filter((j) => j.profileId === profileId);
}

/** Jobs of one profile marked applied since local midnight: used for the daily cap. */
export async function appliedToday(profileId: string) {
  const start = new Date().setHours(0, 0, 0, 0);
  return (await jobsOf(profileId)).filter((j) => !j.appliedEarlier && (j.appliedAt ?? 0) >= start).length;
}

export async function sentToday(profileId: string) {
  const start = new Date().setHours(0, 0, 0, 0);
  const all = await (await db()).getAll('outreach');
  return all.filter((o) => o.profileId === profileId && (o.sentAt ?? 0) >= start).length;
}

/** Save an interview. A new one moves an applied job to "interview". */
export async function saveInterview(iv: Interview) {
  const d = await db();
  const isNew = !(await d.get('interviews', iv.id));
  await d.put('interviews', iv);
  if (!isNew) return;
  const job = await d.get('jobs', iv.jobId);
  if (job && ['new', 'queued', 'needs_review', 'applied', 'failed', 'skipped'].includes(job.status)) await patchJob(job.id, { status: 'interview' }, `${iv.stage} scheduled`);
}

/** Delete everything that belongs to a profile. */
export async function deleteProfileData(profileId: string) {
  const d = await db();
  for (const s of STORES) {
    const tx = d.transaction(s, 'readwrite');
    let c = await tx.store.openCursor();
    while (c) {
      if ((c.value as { profileId?: string }).profileId === profileId) await c.delete();
      c = await c.continue();
    }
    await tx.done;
  }
}

export async function exportAll() {
  const d = await db();
  const out: Record<string, unknown[]> = {};
  for (const s of STORES) out[s] = await d.getAll(s);
  return out;
}

export async function importAll(data: Record<string, unknown[]>) {
  const d = await db();
  for (const s of STORES) {
    const rows = data[s];
    if (!Array.isArray(rows)) continue;
    const tx = d.transaction(s, 'readwrite');
    for (const r of rows) await tx.store.put({ profileId: DEFAULT_PROFILE_ID, ...(r as object) } as never);
    await tx.done;
  }
}
