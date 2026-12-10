export type AtsKind =
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'workable'
  | 'recruitee'
  | 'gem'
  | 'workday'
  | 'smartrecruiters'
  | 'bamboohr'
  | 'rippling'
  | 'teamtailor'
  | 'personio'
  | 'other';

/** `watchlist`: a board this profile follows. `board`: a board from the public list or one Sobot learned by itself. */
/** `site`: a job site's public feed; the job's page there is its link, and `via` names the site. */
export type JobSource = 'jobright' | 'watchlist' | 'board' | 'manual' | 'site';

export type JobStatus =
  | 'new' // discovered, not yet decided
  | 'queued' // approved for applying
  | 'applying' // a tab is working on it
  | 'needs_review' // filled but something needs a human (captcha, unknown required field, low confidence)
  | 'applied'
  | 'skipped'
  | 'failed'
  | 'interview'
  | 'rejected'
  | 'offer';

export interface JobEvent {
  at: number;
  status: JobStatus;
  note?: string;
}

/** What is known about the company behind a job. Every field is optional: unknown stays unknown. */
export interface CompanyInfo {
  /** e.g. "Seed", "Series A", "Early Stage". */
  stage?: string;
  /** Head count as a range, e.g. "11-50". */
  size?: string;
  /** Year founded. */
  founded?: number;
  /** Total raised, e.g. "$2.2M". */
  funding?: string;
  sponsorsVisa?: boolean;
  /** True when the job source marks the company as a staffing or recruiting agency. */
  agency?: boolean;
  /** One or two sentences about what the company does. */
  about?: string;
  /** e.g. "Fintech, Payments". */
  industry?: string;
  /** Where the company is based. */
  hq?: string;
  investors?: string;
  linkedin?: string;
  crunchbase?: string;
  /** How many postings the company's own board listed when the job was found: a rough sign of company size. */
  openJobs?: number;
}

/** How far a posting date can be trusted. `first`: first published (Greenhouse). `last`: last published (Ashby). `created`: when the posting was created (Lever). `day`: a day without a time (Workable). `released`: when the posting was put on the board, again after every re-release (SmartRecruiters). `feed`: the date a job site showed, not the employer's. */
export type PostedKind = 'first' | 'last' | 'created' | 'day' | 'released' | 'feed';

export interface Job {
  id: string; // scopedId(profileId, jobKey(url)); the posting's other names are in `keys`
  profileId: string;
  /** Every status change, oldest first. */
  history?: JobEvent[];
  source: JobSource;
  /** The job site a `site` job was read from (`SiteId` or `ReaderId`): shown as "via Remote OK", as those sites ask. */
  via?: string;
  ats: AtsKind;
  title: string;
  company: string;
  companyDomain?: string;
  /** Address of the company's logo picture, when the job source has one. */
  logo?: string;
  /** What the company's own website says about it, and when it was read. Empty text: the site gave nothing. */
  research?: { at: number; text: string };
  /** Size, founding year and stage, from the job source or typed in by the person. */
  companyInfo?: CompanyInfo;
  location?: string;
  remote?: boolean;
  url: string;
  applyUrl?: string;
  /** The tab the bot left open with this job's form filled in, when it needs the person. Gone after a browser restart. */
  formTab?: number;
  /** When the inbox was last searched for an answer to this application. */
  mailCheckedAt?: number;
  description?: string;
  salary?: string;
  postedAt?: number;
  /** What kind of date `postedAt` is. Missing on older rows: unknown. */
  postedKind?: PostedKind;
  /** When Sobot first saw the posting. */
  discoveredAt: number;
  /** The posting was already open when Sobot first read its board, or is dated more than a week before it was found: `discoveredAt` says nothing about its age. */
  backlog?: boolean;
  /** The company took the posting down (missing from its board on two reads in a row). */
  closedAt?: number;
  /** The feed moved it to skipped when it closed; undone if the posting is listed again. */
  autoClosed?: boolean;
  /** Profile, company and title in one normalised key: finds the same opening under another link. */
  dupKey?: string;
  /** Every other key (scoped to the profile) this posting is known under. */
  keys?: string[];
  /** Failed or interrupted tries to score it; no more after 3. */
  scoreTries?: number;
  score?: number; // 0-100 fit score from the LLM
  scoreReason?: string;
  status: JobStatus;
  statusAt: number;
  appliedAt?: number;
  appliedVia?: 'jobright' | 'sobot' | 'manual';
  /** Read from Jobright's Applied list, not applied by Sobot: never counts toward today's limit. */
  appliedEarlier?: boolean;
  /** Autopilot put it in the queue; the person did not choose it. */
  queuedBy?: 'auto';
  error?: string;
  notes?: string;
  /** What was submitted, kept so you can prepare for interviews. */
  answers?: FilledAnswer[];
  coverLetter?: string;
  contactsFetchedAt?: number;
  /** Jobright's id for the job, when it came from Jobright. */
  jobrightId?: string;
  /** What the job asks for and what to ask for in return. */
  analysis?: JobAnalysis;
  /** The resume written for this job. */
  resume?: { data: TailoredResume; generatedAt: number };
}

export interface JobAnalysis {
  analyzedAt: number;
  /** e.g. "Senior", "Staff", "Mid". */
  level: string;
  yearsRequired: number;
  mustHave: string[];
  niceToHave: string[];
  /** Terms the posting itself uses for skills and tools. */
  keywords: string[];
  /** Posted pay, yearly, 0 when not stated. */
  salaryMin: number;
  salaryMax: number;
  salaryCurrency: string;
  /** e.g. "Seed", "Series B", "Public", "" when unknown. */
  companyStage: string;
  companySize: string;
  /** Year founded, only when the posting states it; 0 or missing otherwise. */
  companyFounded?: number;
  workModel: string;
  /** Requirements the profile clearly meets. */
  strengths: string[];
  /** Requirements with no evidence in the profile. */
  gaps: string[];
  redFlags: string[];
  summary: string;
  /** The figure to answer when asked for salary expectation; 0 = none. */
  salaryAsk: number;
  salaryReason: string;
}

/** Resume content for one job. Company, title and dates always come from the profile, never from the model. */
export interface TailoredResume {
  headline: string;
  summary: string;
  skills: { group: string; items: string[] }[];
  roles: { roleId: string; bullets: string[] }[];
  projects: { name: string; bullets: string[] }[];
  /** Job requirements the writer found no evidence for. */
  gaps: string[];
}

export interface WorkRole {
  id: string;
  company: string;
  title: string;
  location: string;
  /** Free text as it should print, e.g. "Mar 2021". */
  start: string;
  /** Empty = present. */
  end: string;
  /** Resume bullets, one per line. */
  bullets: string;
  /** More true details the AI may draw on: projects, numbers, tools, scope. One per line. */
  extra: string;
  tech: string;
}

export interface Project {
  name: string;
  url: string;
  description: string;
  tech: string;
}

export interface FilledAnswer {
  label: string;
  value: string;
  source: 'profile' | 'memory' | 'ai' | 'skipped';
  confidence: number; // 0-1
}

export interface Contact {
  id: string;
  profileId: string;
  jobIds: string[];
  company: string;
  domain: string;
  name: string;
  firstName?: string;
  title?: string;
  email?: string;
  emailStatus?: 'verified' | 'risky' | 'invalid' | 'unknown';
  linkedin?: string;
  source: 'rocketreach' | 'contactout' | 'apollo' | 'hunter' | 'manual';
  /** Higher = more likely to influence hiring for this role. */
  rank: number;
  createdAt: number;
  doNotContact?: boolean;
}

export type OutreachStatus = 'draft' | 'approved' | 'sending' | 'sent' | 'failed' | 'skipped' | 'replied';

export interface Outreach {
  id: string;
  profileId: string;
  contactId: string;
  jobId: string;
  to: string;
  subject: string;
  body: string;
  status: OutreachStatus;
  createdAt: number;
  sentAt?: number;
  gmailMessageId?: string;
  gmailThreadId?: string;
  /** 0 = first email, 1+ = follow-ups. */
  step: number;
  /** Which way of building a first email was used (`SHAPES` in email.ts), so colleagues get different ones. */
  shape?: string;
  error?: string;
  /** The person approved this one after it was held back for an unverified address: send it as it is. */
  anyway?: boolean;
  /** On the first email: when the inbox was last looked at for an answer. */
  checkedAt?: number;
  /** On the first email: when a person answered. */
  repliedAt?: number;
  /** On the first email: an automatic "I am away" reply came in then; the follow-up counts its days from here. */
  awayAt?: number;
  /** On the first email: why no follow-up will be sent (bounced, you took over, too late). Shown as it is. */
  stop?: string;
}

/** A remembered answer to an application question. User-confirmed answers always beat AI ones. */
export interface AnswerMemory {
  key: string; // scopedId(profileId, normalized question text)
  profileId: string;
  question: string;
  answer: string;
  source: 'user' | 'ai';
  uses: number;
  updatedAt: number;
}

export interface WatchCompany {
  id: string; // scopedId(profileId, `${ats}:${token}`)
  profileId: string;
  ats: BoardAts;
  token: string; // board slug
  /** Lever's EU site. */
  eu?: boolean;
  name: string;
  domain?: string;
  addedAt: number;
  lastCheckedAt?: number;
  lastError?: string;
}

export type InterviewOutcome = 'scheduled' | 'done' | 'passed' | 'failed' | 'cancelled';

export interface Interview {
  id: string;
  profileId: string;
  jobId: string;
  /** Scheduled time (ms). */
  at: number;
  /** e.g. "Recruiter screen", "Technical", "Onsite". */
  stage: string;
  /** Interviewer names. */
  with?: string;
  /** Meeting link or place. */
  where?: string;
  notes?: string;
  outcome: InterviewOutcome;
  createdAt: number;
}

export interface LogEvent {
  id?: number;
  at: number;
  level: 'info' | 'warn' | 'error';
  jobId?: string;
  message: string;
}

export interface Education {
  school: string;
  degree: string;
  field: string;
  startYear: string;
  endYear: string;
}

/** Settings that belong to one profile instead of the whole extension. */
export type ProfilePrefs = Partial<Pick<Settings, 'target' | 'titleInclude' | 'titleExclude' | 'minScore' | 'senderSignature' | 'startupMaxSize' | 'startupMaxAge' | 'outreach'>>;

export interface Profile {
  id: string;
  /** Name shown in the profile switcher. */
  label: string;
  prefs: ProfilePrefs;
  firstName: string;
  lastName: string;
  preferredName: string;
  email: string;
  phone: string;
  city: string;
  state: string;
  country: string;
  postalCode: string;
  address: string;
  linkedin: string;
  github: string;
  portfolio: string;
  twitter: string;
  currentCompany: string;
  currentTitle: string;
  yearsOfExperience: string;
  education: Education[];
  /** One line under the name, e.g. "Senior Backend Engineer". */
  headline: string;
  /** 2-4 sentence professional summary. */
  summary: string;
  work: WorkRole[];
  projects: Project[];
  /** One group per line: "Languages: Go, TypeScript". */
  skills: string;
  certifications: string;
  spokenLanguages: string;
  /** Skills jobs asked for that this person says they have not used, comma separated. */
  skillsNo: string;
  /** Intern, Junior, Mid, Senior, Staff, Principal, Manager. */
  seniority: string;
  /** Yearly, in salaryCurrency. The bot never answers below the floor. */
  salaryFloor: string;
  salaryTarget: string;
  salaryCurrency: string;
  /** Comma separated, e.g. "Full-time, Contract". */
  employmentTypes: string;
  timezone: string;
  /** Free text notes about the person, never sent anywhere. */
  privateNotes: string;
  // Knockout questions: answered only from here, never guessed by the model.
  workAuthorization: string; // e.g. "Authorized to work in the US without restriction"
  authorizedToWork: '' | 'yes' | 'no';
  requiresSponsorship: '' | 'yes' | 'no';
  willingToRelocate: '' | 'yes' | 'no';
  salaryExpectation: string;
  noticePeriod: string;
  earliestStartDate: string;
  // Voluntary self-identification. Empty = "decline to answer".
  gender: string;
  race: string;
  hispanicLatino: string;
  veteranStatus: string;
  disabilityStatus: string;
  pronouns: string;
  /** Plain-text resume: the only source of truth the model may use about your experience. */
  resumeText: string;
  /** Extra facts worth knowing ("led migration of X", "open to contract"). */
  extraFacts: string;
  resumeFileName: string;
  resumeFileType: string;
  /** base64 of the resume file, attached to upload fields. */
  resumeFileData: string;
}

export type ApplyMode = 'review' | 'auto';

export type AiProvider = 'chatgpt' | 'openai';

export interface Settings {
  /** chatgpt = drive the ChatGPT website in a tab using your subscription; openai = the paid API. */
  aiProvider: AiProvider;
  /** Use ChatGPT temporary chats so answers do not fill your chat history. */
  chatgptTemporary: boolean;
  /** Optional model slug appended to the ChatGPT URL; empty = your ChatGPT default. */
  chatgptModel: string;
  /** A company with more people than this is not a startup for this person. */
  startupMaxSize: number;
  /** Nor is one founded more than this many years ago. */
  startupMaxAge: number;
  /** Find jobs, queue the ones that pass the rules, apply and send emails without being asked. */
  autopilot: boolean;
  /** Minutes between two automatic checks of Jobright. */
  jobrightIntervalMin: number;
  /** Autopilot also applies when company size or founding year is unknown (never when one is over a limit). */
  autoApplyUnknown: boolean;
  /**
   * Emails to people at companies applied to. off = no contact search and no emails;
   * draft = written for approval; send = sent without approval while autopilot is on.
   */
  outreach: 'off' | 'draft' | 'send';
  /** Write a resume for each job and upload that instead of the profile's file. */
  tailorResume: boolean;
  openaiKey: string;
  openaiModel: string;
  openaiBaseUrl: string;
  apolloKey: string;
  hunterKey: string;
  rocketreachKey: string;
  contactoutKey: string;
  googleClientId: string;
  applyMode: ApplyMode;
  /** In auto mode, submit only when every required field was filled at or above this confidence. */
  autoSubmitMinConfidence: number;
  dailyApplyCap: number;
  dailyEmailCap: number;
  /** Start a new sending address slowly: 5 a day in week one, 10 in week two, then the full cap. */
  emailWarmup: boolean;
  /** Send only on weekdays between 8:00 and 18:00 (this computer's time). */
  emailBusinessHours: boolean;
  /** Minutes between two emails: a random wait between these two values. */
  emailGapMinMin: number;
  emailGapMaxMin: number;
  /** Also send to addresses that could not be verified. Bounces hurt the sending address. */
  emailSendRisky: boolean;
  /** Seconds between two automatic applications. */
  applyDelaySec: number;
  minScore: number;
  /** The kind of role this person is going for. Not chosen yet counts as both. */
  target: '' | 'fullstack' | 'ai' | 'both';
  /** Comma separated title words to accept besides the target role's own titles. */
  titleInclude: string;
  titleExclude: string;
  /** Where the person lives. Read from the profile by getSettings, never saved as a setting. */
  country: string;
  contactTitles: string; // comma separated, in priority order
  contactsPerCompany: number;
  followUpDays: number; // 0 = off
  outreachTone: string;
  senderSignature: string;
  /** Regex (case-insensitive) matching the text of Jobright's auto-apply button. */
  jobrightApplyPattern: string;
  /** Optional CSS selector for a job card on Jobright, if the built-in detection misses. */
  jobrightCardSelector: string;
  /** Max Jobright auto-apply clicks per run. */
  jobrightPerRun: number;
  /** Read company job boards every minute or so (the feed). Off: nothing is asked. */
  feedOn: boolean;
  /** How fast one site may be asked. Raise it only after days without a refusal. */
  feedPace: FeedPace;
  /** Also read the public list of company boards, not only the companies the person follows. */
  feedDirectory: boolean;
  /** AI requests a day spent on scoring jobs the feed found. */
  feedScoresPerDay: number;
  /** A posting older than this when first found is kept out of automatic applying. Days. */
  feedMaxAgeDays: number;
  /** Apply automatically to a public-list company whose size is unknown when its board lists at most this many jobs. 0 = never, ask me. */
  autoApplyBoardsUnder: number;
  /** Autopilot applies to one job per company in this many days. 0 = no limit. */
  applyPerCompanyDays: number;
  /** A posting the company took down is kept in the list of all postings for this many days. */
  postingsKeepDays: number;
  /** The job sites whose public feeds are read (`SiteId`). None until the person switches one on. */
  sites: string[];
  /** The job sites Sobot reads in the person's own tabs (`ReaderId`). None until the person switches one on and allows it in Chrome. */
  readers: string[];
  /** The job sites whose saved searches Sobot opens by itself (`ReaderId`); a site is only opened when its reader is on too. */
  patrolSites: string[];
  /** The saved searches per site: full addresses, as the person pasted them. */
  patrolUrls: Record<string, string[]>;
}

/**
 * One press of Submit, written before the button is pressed and kept when the job row is deleted or changed:
 * the record that an opening already has this person's application. A press counts toward the day's limit whether or not a confirmation followed.
 */
export interface Applied {
  /** The job's id at the press. */
  id: string;
  profileId: string;
  at: number;
  /** Every key the job was known under (its id and its other keys). */
  keys: string[];
  /** Profile, company and title: finds the same opening under another link. */
  dupKey: string;
  /** Profile and company: for one application per company in a while. */
  firm: string;
  company: string;
  title: string;
  url: string;
  via: 'sobot' | 'jobright' | 'manual';
  /** Who pressed: Sobot, or the person on the page. */
  by: 'bot' | 'person';
  /** Read from a job site's Applied list: happened before, never counts toward a day. */
  earlier?: true;
  /** A confirmation was seen. */
  confirmedAt?: number;
}

export type FeedPace = 'gentle' | 'normal' | 'fast';

/** The sites whose public job boards the feed reads. */
export type BoardAts = 'greenhouse' | 'lever' | 'ashby' | 'workable' | 'smartrecruiters' | 'recruitee' | 'gem' | 'rippling' | 'teamtailor' | 'personio' | 'workday';

/**
 * How often a board is read. `hot`: followed, or posted a matching job lately. `warm`: has, or lately had, a job that could match.
 * `cold`: alive, nothing for this person. `parked`: too many postings to be a startup. `new`: never read. `off`: gone or stopped.
 */
export type Tier = 'hot' | 'warm' | 'cold' | 'parked' | 'new' | 'off';

/** One company's public job board and what the feed knows about it. Shared by all profiles: it holds nothing personal. */
export interface Board {
  id: string; // `${ats}:${token.toLowerCase()}`
  ats: BoardAts;
  /** The board's name in the site's own spelling. Lever names are case-sensitive. */
  token: string;
  /** Company name: from the public list, the site's answer, else the token. */
  name: string;
  /** `pin`: a profile follows it. `learned`: seen in a job link. `directory`: from the public list. */
  origin: 'pin' | 'learned' | 'directory';
  /** Some profile follows it now. */
  pinned?: boolean;
  /** Lever's EU site. */
  eu?: boolean;
  domain?: string;
  info?: CompanyInfo;
  /** Its company is a small, living company in the public list of YC companies: read as often as a board with a fitting job. */
  startup?: true;
  tier: Tier;
  /** When to read it next. Missing: not read at all. */
  dueAt?: number;
  /** Why it is off or parked. */
  why?: 'gone' | 'large' | 'stopped' | 'reposts';
  etag?: string;
  /** First successful read: the baseline. */
  readAt?: number;
  /** Last successful read, changed or not. */
  okAt?: number;
  /** Last time the list of postings changed. */
  changedAt?: number;
  /** Last time a posting passed some profile's rules. */
  matchAt?: number;
  /** Posting ids in the last successful read. */
  ids: string[];
  /** Ids missing from exactly one successful read. Missing twice means closed. */
  gone1: string[];
  /** Ids waiting for their single-posting read (sites whose list has no description). */
  todo: string[];
  /** The ids in `todo` come from the board's first read: what they bring was already open then. */
  todoBase?: boolean;
  /** Postings listed. */
  open?: number;
  /** Postings whose title and place could fit some profile. */
  fit?: number;
  /** Failed reads in a row. */
  fails: number;
  /** The site first said this board does not exist. A second such answer a day later switches the board off; a good read clears it. */
  goneAt?: number;
  /** The last failure, in plain words. */
  error?: string;
  /** Its unsent jobs were set aside when the site said the board is gone. The next good read brings back the ones still listed. */
  shelved?: boolean;
  /** The filters (`rulesKey`) its postings were last checked against. When the filters change, its next read checks every listed posting again. */
  sifted?: string;
  /** The company's name and its board name reduced to keys (`boardNames`), so a company a job site names is found. Written with every save. */
  names?: string[];
  /** A job site named this company: from this time on the board is read ahead of its turn. Taken away when that read comes up. */
  nudge?: number;
  /** When it was last moved ahead like that. */
  nudgedAt?: number;
}

/**
 * A job card Sobot saw on a job site in the person's own browser (Jobright today), kept so the same card does not count twice.
 * Per profile: what a site shows a signed-in person is theirs, not public.
 */
export interface Sighting {
  /** `scopedId(profileId, site + ':' + key)`. */
  id: string;
  profileId: string;
  /** The site it was seen on, such as "jobright". */
  site: string;
  /** The site's own id for the card, else company and title reduced to a key. */
  key: string;
  company: string;
  title: string;
  url?: string;
  location?: string;
  /** When Sobot first saw it. */
  at: number;
  /** What came of it: a board Sobot did not know, a known board read early, or nothing. */
  did: 'learned' | 'nudged' | 'none';
  /** The boards it named. */
  boards?: string[];
}

/** What one source of sightings brought: today and since the beginning. */
export interface SourceStat {
  /** The last time it showed anything new. */
  at: number;
  day: string;
  /** Cards not seen before, boards learned from their links, boards read early because of them, jobs kept for the person to apply to on the site. */
  today: SourceTally;
  all: SourceTally;
}

export interface SourceTally {
  cards: number;
  learned: number;
  nudged: number;
  kept?: number;
  /**
   * How late the source is: of the cards that carried a date no older than a week, how many there were and the sum of their ages
   * at the moment Sobot saw them. Cards of a first read are left out: they are the backlog, not news.
   */
  dated?: number;
  lateMs?: number;
}

/**
 * One posting as a board listed it: a light record of every posting read, whether or not it became a job for anybody.
 * Shared by all profiles, like the boards: it holds only what the company published.
 */
export interface Seen {
  /** The board's id and the posting's id: `greenhouse:acme:77`. */
  id: string;
  board: string;
  company: string;
  title: string;
  location?: string;
  remote?: boolean;
  url: string;
  applyUrl?: string;
  salary?: string;
  postedAt?: number;
  postedKind?: PostedKind;
  /** When Sobot first saw it listed. */
  seenAt: number;
  /** What the list is ordered by: the employer's date, else when Sobot saw it; 0 for a posting without a date that was already open at the board's first read. */
  at: number;
  /** Already open when its board was first read. */
  base?: true;
  closedAt?: number;
}

/** One posting as a board lists it, before it becomes a job row. */
export interface Posting {
  id: string;
  title: string;
  /** The posting's own page. */
  url: string;
  /** The application form, when the site gives one. */
  applyUrl?: string;
  /** Every place the posting names, joined with "; ". */
  location?: string;
  /** True or false when the site says so; missing when it does not say. */
  remote?: boolean;
  description?: string;
  postedAt?: number;
  postedKind?: PostedKind;
  salary?: string;
  department?: string;
}

/** What one site allows right now. Kept in chrome.storage.local under `feed:<ats>` so every worker life shares it. */
export interface HostState {
  /** No request to this site before this time. */
  nextAt: number;
  /** The site refused or showed a bot check: nothing until then. */
  pausedUntil?: number;
  /** Refusals in a row; each doubles the pause. */
  strikes: number;
  /** Why it is paused, in plain words. */
  reason?: string;
  lastAt?: number;
  lastStatus?: number;
  /** Counters for the local day `day` (YYYY-MM-DD). */
  day: string;
  ok: number;
  same: number;
  failed: number;
  details: number;
  /** Start of the current run without a refusal. */
  cleanSince: number;
}

/** What the Companies page shows about the feed. */
export interface FeedStatus {
  on: boolean;
  directory: boolean;
  pace: FeedPace;
  /** Boards per tier. */
  tiers: Record<Tier, number>;
  hosts: Record<BoardAts, HostState | undefined>;
  /** Minutes from posted to seen over the last jobs with a trustworthy date. */
  lag?: { median: number; p90: number; n: number };
  /** Counters of the current day. */
  run?: FeedRun;
  /** Jobs still waiting for a fit score. */
  unscored: number;
  /** Public list: when it was last downloaded and how many boards it gave. */
  dir?: { at: number; rows: number };
  /** Postings kept in the list of all postings. */
  postings?: number;
  /** The filters changed and stored postings are being checked against them: how many of the stored postings were looked at. */
  sweep?: { done: number; total: number };
  /** What each job site told Sobot, by site. */
  sources?: Record<string, SourceStat>;
  /** Boards waiting to be read ahead of their turn. */
  nudges?: number;
}

export interface FeedRun {
  at: number;
  tookMs: number;
  day: string;
  /** New postings seen. */
  fresh: number;
  /** Of those, saved as jobs. */
  kept: number;
  /** Left out, by reason. */
  role: number;
  place: number;
  abroad: number;
  large: number;
  old: number;
  closed: number;
  scored: number;
}

/** A posting the feed left out although its title fits: shown so the person can check the filter. */
export interface FeedSkip {
  at: number;
  profileId: string;
  company: string;
  title: string;
  location?: string;
  tag: string;
  why: string;
  url: string;
}
