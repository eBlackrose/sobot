import type { FieldKind } from './classify';
import type { JobrightJob } from './jobright';
import type { ApplyMode, FilledAnswer, Job } from './types';

export interface FieldIn {
  id: string;
  label: string;
  kind: FieldKind;
  options: string[];
  required: boolean;
  multi?: boolean;
  current: string;
}

export type FieldPlan = {
  id: string;
  label: string;
  required: boolean;
  source: FilledAnswer['source'];
  confidence: number;
} & (
  | { action: 'fill'; value: string }
  | { action: 'resume' }
  | { action: 'textFile'; value: string; fileName: string }
  | { action: 'block'; reason: string }
  | { action: 'skip'; reason: string }
);

export interface PageContext {
  job?: Job;
  /** True when this tab was opened by the apply queue. */
  queued: boolean;
  mode: ApplyMode;
  minConfidence: number;
  ready: boolean; // profile + API key present
  alreadyApplied: boolean;
}

export interface ResumeFile {
  name: string;
  type: string;
  data: string;
}

export interface JobrightCard {
  /** Jobright's job id. */
  key: string;
  /** Jobright's match score shown on the card. */
  score?: number;
  title: string;
  company: string;
  location?: string;
  url: string;
  canAutoApply: boolean;
  alreadyApplied: boolean;
  /** From the Applied list: when, and what came of it. */
  appliedOn?: number;
  outcome?: 'interview' | 'offer' | 'rejected';
}

export type Msg =
  | { type: 'page.context'; url: string; title?: string; company?: string }
  | { type: 'page.plan'; url: string; fields: FieldIn[] }
  | { type: 'page.resume' }
  | { type: 'page.report'; url: string; outcome: 'applied' | 'needs_review' | 'failed'; reason?: string; answers?: FilledAnswer[]; learned?: { label: string; value: string; edited: boolean }[] }
  | { type: 'jobright.cards'; cards: JobrightCard[] }
  | { type: 'jobright.detail'; job: JobrightJob }
  | { type: 'jobright.clicked'; key: string }
  | { type: 'jobright.done'; clicked: number; note?: string }
  | { type: 'queue.start' }
  | { type: 'queue.stop' }
  | { type: 'queue.status' }
  | { type: 'jobright.run' }
  /** Turn autopilot on or off; turning it on checks for jobs at once. */
  | { type: 'autopilot.set'; on: boolean }
  /** A page in a background tab asks the background to do its waiting: timers there are slowed down. */
  | { type: 'wait'; ms: number }
  | { type: 'watch.add'; input: string; domain?: string }
  | { type: 'watch.check' }
  | { type: 'job.addUrl'; url: string }
  | { type: 'job.score'; id: string }
  | { type: 'job.analyze'; id: string }
  | { type: 'job.resume'; id: string; fresh?: boolean }
  | { type: 'job.resumePdf'; id: string }
  /** Bring the person to this job's form: the tab the bot left open if it is still there, else a new one. */
  | { type: 'job.open'; id: string }
  | { type: 'profile.resumePdf'; id: string }
  | { type: 'contacts.find'; jobId: string }
  | { type: 'outreach.draft'; jobId: string; contactId: string }
  | { type: 'outreach.send'; id: string }
  | { type: 'outreach.sendApproved' }
  | { type: 'gmail.connect' }
  | { type: 'inbox.check' }
  | { type: 'profile.fill'; id: string }
  | { type: 'profile.switch'; id: string }
  | { type: 'profile.delete'; id: string }
  /** Which build the background is running. */
  | { type: 'build' }
  | { type: 'llm.test' };

/** Progress of reading a resume into a profile, kept in storage.session under fillKey(id). */
export type FillStatus = { at: number } & ({ state: 'running' } | { state: 'done'; filled: string[] } | { state: 'error'; message: string });
export const fillKey = (profileId: string) => `fill:${profileId}`;

export type Reply<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

export async function send<T = unknown>(msg: Msg): Promise<T> {
  const r = (await chrome.runtime.sendMessage(msg)) as Reply<T> | undefined;
  if (!r) throw new Error('No response from the extension background');
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
