import type { JobCard } from './card';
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
  /** What the sidebar shows about the job: fit, facts, main technologies. */
  card?: JobCard;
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
  /** Asked before Submit is pressed. The answer is why Sobot must not press (a string), or null when the press is written down and may go ahead. */
  | { type: 'page.submitting'; url: string; by: 'bot' | 'person' }
  | { type: 'page.report'; url: string; outcome: 'applied' | 'needs_review' | 'failed'; reason?: string; answers?: FilledAnswer[]; learned?: { label: string; value: string; edited: boolean }[] }
  | { type: 'jobright.cards'; cards: JobrightCard[] }
  | { type: 'jobright.detail'; job: JobrightJob }
  /** Job cards a reader saw on a job site the person has open (see `shared/readers.ts`). */
  | { type: 'site.cards'; site: string; cards: unknown }
  /** The page a reader looked at is a sign-in wall or a check for robots: it read nothing there. */
  | { type: 'site.wall'; site: string; wall: 'sign-in' | 'check' }
  /** Asked right before a press: the job may have been queued or applied to since the plan was made. */
  | { type: 'jobright.mayClick'; card: { key: string; company: string; title: string } }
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
  /** What the feed is doing: boards per pace, each site's state, how fresh it is. Reads only, never starts a round. */
  | { type: 'feed.status' }
  /** Run one round of board reads now. */
  | { type: 'feed.tick' }
  | { type: 'logos.want'; pages: string[] }
  /** Boards for the Companies page: at most 100 rows, without their id lists. */
  | { type: 'feed.boards'; filter: 'problems' | 'pinned' | 'hot' | 'search'; q?: string }
  /** `retry`: read it now. `stop` / `start`: leave it alone / read it again. `reset`: forget what was seen and take a new baseline. */
  | { type: 'feed.board'; id: string; action: 'retry' | 'stop' | 'start' | 'reset' }
  /** Download the public list of company boards now. */
  | { type: 'feed.directory' }
  /** Postings the feed left out lately although their title fits. */
  | { type: 'feed.skips' }
  /** The public feeds of job sites: each with its switch and its last read. */
  | { type: 'sites.status' }
  /** Read one job site's feed now. */
  | { type: 'sites.read'; id: string }
  /** The job sites read in the person's own tabs: each with its switch, whether Chrome allows it, and what it last saw. */
  | { type: 'readers.status' }
  /** A switch or Chrome's permission changed: start or stop the readers to fit. */
  | { type: 'readers.sync' }
  /** Open one saved search of a site now, whatever the hour, unless the site is stopped or a form is being filled. */
  | { type: 'patrol.now'; id: string }
  /** The person's "Try again": end a site's stop. */
  | { type: 'patrol.resume'; id: string }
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
