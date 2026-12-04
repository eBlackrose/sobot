export type AtsKind =
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'workable'
  | 'workday'
  | 'smartrecruiters'
  | 'bamboohr'
  | 'rippling'
  | 'other';

export type JobSource = 'jobright' | 'watchlist' | 'manual';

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

export interface Job {
  id: string; // scopedId(profileId, jobKey(url))
  profileId: string;
  /** Every status change, oldest first. */
  history?: JobEvent[];
  source: JobSource;
  ats: AtsKind;
  title: string;
  company: string;
  companyDomain?: string;
  location?: string;
  remote?: boolean;
  url: string;
  applyUrl?: string;
  description?: string;
  salary?: string;
  postedAt?: number;
  discoveredAt: number;
  score?: number; // 0-100 fit score from the LLM
  scoreReason?: string;
  status: JobStatus;
  statusAt: number;
  appliedAt?: number;
  appliedVia?: 'jobright' | 'sobot' | 'manual';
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
  error?: string;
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
  ats: 'greenhouse' | 'lever' | 'ashby' | 'workable';
  token: string; // board slug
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
export type ProfilePrefs = Partial<Pick<Settings, 'titleInclude' | 'titleExclude' | 'locationInclude' | 'remoteOnly' | 'minScore' | 'senderSignature'>>;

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
  /** Roles this person is going for, comma separated. */
  targetTitles: string;
  /** Intern, Junior, Mid, Senior, Staff, Principal, Manager. */
  seniority: string;
  /** Yearly, in salaryCurrency. The bot never answers below the floor. */
  salaryFloor: string;
  salaryTarget: string;
  salaryCurrency: string;
  /** Remote, Hybrid, On-site: comma separated. */
  workModes: string;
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
  titleInclude: string; // comma separated keywords
  titleExclude: string;
  locationInclude: string;
  remoteOnly: boolean;
  contactTitles: string; // comma separated, in priority order
  contactsPerCompany: number;
  autoFindContacts: boolean;
  autoDraftOutreach: boolean;
  followUpDays: number; // 0 = off
  outreachTone: string;
  senderSignature: string;
  watchIntervalMin: number;
  /** Regex (case-insensitive) matching the text of Jobright's auto-apply button. */
  jobrightApplyPattern: string;
  /** Optional CSS selector for a job card on Jobright, if the built-in detection misses. */
  jobrightCardSelector: string;
  /** Max Jobright auto-apply clicks per run. */
  jobrightPerRun: number;
}
