import type { Profile, ProfilePrefs, Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  aiProvider: 'chatgpt',
  chatgptTemporary: true,
  chatgptModel: '',
  tailorResume: true,
  autopilot: false,
  jobrightIntervalMin: 30,
  autoApplyUnknown: true,
  outreach: 'send',
  startupMaxSize: 50,
  startupMaxAge: 5,
  openaiKey: '',
  openaiModel: 'gpt-4o',
  openaiBaseUrl: 'https://api.openai.com/v1',
  apolloKey: '',
  hunterKey: '',
  rocketreachKey: '',
  contactoutKey: '',
  googleClientId: '',
  applyMode: 'review',
  autoSubmitMinConfidence: 0.8,
  dailyApplyCap: 40,
  dailyEmailCap: 15,
  emailWarmup: true,
  emailBusinessHours: true,
  emailGapMinMin: 3,
  emailGapMaxMin: 9,
  emailSendRisky: false,
  applyDelaySec: 45,
  minScore: 60,
  target: '',
  country: '',
  titleInclude: '',
  titleExclude: 'intern, internship, director, vp, principal',
  contactTitles: 'CTO, Co-Founder, Founder, CEO, VP Engineering, Head of Engineering, Engineering Manager, Technical Recruiter',
  contactsPerCompany: 3,
  followUpDays: 5,
  outreachTone: 'direct, warm, specific, under 110 words, no buzzwords, no flattery',
  senderSignature: '',
  jobrightApplyPattern: 'auto[\\s-]?apply',
  jobrightCardSelector: '',
  jobrightPerRun: 15,
  feedOn: true,
  feedPace: 'gentle',
  feedDirectory: false,
  feedScoresPerDay: 40,
  feedMaxAgeDays: 14,
  autoApplyBoardsUnder: 0,
  applyPerCompanyDays: 30,
  postingsKeepDays: 30,
  sites: [],
  readers: [],
  patrolSites: [],
  patrolUrls: {},
};

export const DEFAULT_PROFILE_ID = 'default';

export const EMPTY_PROFILE: Profile = {
  id: DEFAULT_PROFILE_ID,
  label: 'Profile 1',
  prefs: {},
  firstName: '',
  lastName: '',
  preferredName: '',
  email: '',
  phone: '',
  city: '',
  state: '',
  country: '',
  postalCode: '',
  address: '',
  linkedin: '',
  github: '',
  portfolio: '',
  twitter: '',
  currentCompany: '',
  currentTitle: '',
  yearsOfExperience: '',
  education: [],
  headline: '',
  summary: '',
  work: [],
  projects: [],
  skills: '',
  certifications: '',
  spokenLanguages: '',
  skillsNo: '',
  seniority: '',
  salaryFloor: '',
  salaryTarget: '',
  salaryCurrency: 'USD',
  employmentTypes: '',
  timezone: '',
  privateNotes: '',
  workAuthorization: '',
  authorizedToWork: '',
  requiresSponsorship: '',
  willingToRelocate: '',
  salaryExpectation: '',
  noticePeriod: '',
  earliestStartDate: '',
  gender: '',
  race: '',
  hispanicLatino: '',
  veteranStatus: '',
  disabilityStatus: '',
  pronouns: '',
  resumeText: '',
  extraFacts: '',
  resumeFileName: '',
  resumeFileType: '',
  resumeFileData: '',
};

export const PREF_KEYS = ['target', 'titleInclude', 'titleExclude', 'minScore', 'senderSignature', 'startupMaxSize', 'startupMaxAge', 'outreach'] as const satisfies readonly (keyof ProfilePrefs)[];

/** Row ids are scoped per profile; the first profile keeps bare ids so old data stays valid. */
export const scopedId = (profileId: string, key: string) => (profileId === DEFAULT_PROFILE_ID ? key : `${profileId}~${key}`);

const store = () => chrome.storage.local;
const pkey = (id: string) => `profile:${id}`;

/** Profile ids in display order. Converts the single pre-profiles record on first use. */
async function profileIds(): Promise<string[]> {
  const g = await store().get(['profileIds', 'profile', 'settings']);
  const legacy = (g.profile ?? {}) as Partial<Profile>;
  if (Array.isArray(g.profileIds) && g.profileIds.length) {
    if (g.profile) {
      // An old-format profile turned up after the first profile was created (restored backup, older page still open).
      const cur = (await store().get(pkey(DEFAULT_PROFILE_ID)))[pkey(DEFAULT_PROFILE_ID)] as Partial<Profile> | undefined;
      if (cur && !cur.firstName && !cur.resumeText) {
        const label = cur.label && cur.label !== EMPTY_PROFILE.label ? cur.label : [legacy.firstName, legacy.lastName].filter(Boolean).join(' ') || EMPTY_PROFILE.label;
        await store().set({ [pkey(DEFAULT_PROFILE_ID)]: { ...cur, ...legacy, id: DEFAULT_PROFILE_ID, label, prefs: cur.prefs ?? {} } });
      }
      await store().remove('profile');
    }
    return g.profileIds as string[];
  }
  const prefs: Record<string, unknown> = {};
  const old = (g.settings ?? {}) as Record<string, unknown>;
  for (const k of PREF_KEYS) if (old[k] !== undefined) prefs[k] = old[k];
  const first: Profile = { ...EMPTY_PROFILE, ...legacy, id: DEFAULT_PROFILE_ID, label: [legacy.firstName, legacy.lastName].filter(Boolean).join(' ') || 'Profile 1', prefs };
  await store().set({ [pkey(DEFAULT_PROFILE_ID)]: first, profileIds: [DEFAULT_PROFILE_ID], activeProfile: DEFAULT_PROFILE_ID });
  await store().remove('profile');
  return [DEFAULT_PROFILE_ID];
}

export async function getActiveProfileId(): Promise<string> {
  const ids = await profileIds();
  const active = (await store().get('activeProfile')).activeProfile as string | undefined;
  return active && ids.includes(active) ? active : ids[0];
}

export async function setActiveProfile(id: string) {
  if (!(await profileIds()).includes(id)) throw new Error('Profile not found');
  await store().set({ activeProfile: id });
}

/** One profile; the active one when no id is given (or the id no longer exists). */
export async function getProfile(id?: string): Promise<Profile> {
  const ids = await profileIds();
  const use = id && ids.includes(id) ? id : await getActiveProfileId();
  const p = (await store().get(pkey(use)))[pkey(use)] as Partial<Profile> | undefined;
  return { ...EMPTY_PROFILE, ...(p ?? {}), id: use, prefs: p?.prefs ?? {} };
}

export async function listProfiles(): Promise<Profile[]> {
  return Promise.all((await profileIds()).map((id) => getProfile(id)));
}

export async function saveProfile(patch: Partial<Profile>, id?: string) {
  const cur = await getProfile(id);
  const next: Profile = { ...cur, ...patch, id: cur.id };
  await store().set({ [pkey(cur.id)]: next });
  return next;
}

/** New profile, optionally starting as a copy of another. Becomes the active one. */
export async function createProfile(label: string, copyFrom?: string): Promise<Profile> {
  const ids = await profileIds();
  const id = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const base = copyFrom ? await getProfile(copyFrom) : EMPTY_PROFILE;
  const p: Profile = { ...base, id, label: label.trim() || `Profile ${ids.length + 1}`, prefs: { ...base.prefs } };
  await store().set({ [pkey(id)]: p, profileIds: [...ids, id], activeProfile: id });
  return p;
}

/** Removes the profile record only; the caller clears its rows from the database. */
export async function removeProfile(id: string) {
  const ids = await profileIds();
  if (!ids.includes(id)) return;
  if (ids.length < 2) throw new Error('This is the only profile. Create another one before deleting it.');
  const left = ids.filter((x) => x !== id);
  const active = await getActiveProfileId();
  await store().set({ profileIds: left, activeProfile: active === id ? left[0] : active });
  await store().remove(pkey(id));
}

const SECRETS = ['openaiKey', 'apolloKey', 'hunterKey', 'rocketreachKey', 'contactoutKey'] as const satisfies readonly (keyof Settings)[];

export interface SetupBackup {
  profileIds: string[];
  activeProfile: string;
  profiles: Profile[];
  settings: Record<string, unknown>;
}

/**
 * The profiles and settings for a backup file, so a restore on another
 * computer brings back the people and not only their jobs. API keys are left
 * out: a backup file gets copied around, a key should not travel with it.
 */
export async function exportSetup(): Promise<SetupBackup> {
  const profiles = await listProfiles();
  const settings = { ...(((await store().get('settings')).settings ?? {}) as Record<string, unknown>) };
  for (const k of SECRETS) delete settings[k];
  delete settings.autopilot; // never starts applying by itself on the computer it is restored to
  return { profileIds: profiles.map((p) => p.id), activeProfile: await getActiveProfileId(), profiles, settings };
}

/**
 * Put profiles and settings from a backup back. A profile that already holds
 * something here is kept as it is; settings typed here win over the backup's.
 * Returns how many profiles were restored.
 */
export async function importSetup(b: Partial<SetupBackup> | undefined): Promise<number> {
  if (!b || !Array.isArray(b.profiles)) return 0;
  const ids = await profileIds();
  let n = 0;
  for (const p of b.profiles) {
    if (!p?.id) continue;
    const cur = ids.includes(p.id) ? await getProfile(p.id) : undefined;
    if (cur && (cur.firstName || cur.resumeText || cur.work.length)) continue;
    await store().set({ [pkey(p.id)]: { ...EMPTY_PROFILE, ...p, prefs: p.prefs ?? {} } });
    if (!ids.includes(p.id)) ids.push(p.id);
    n++;
  }
  const mine = ((await store().get('settings')).settings ?? {}) as Record<string, unknown>;
  const theirs = { ...(b.settings ?? {}) };
  delete theirs.autopilot;
  await store().set({ profileIds: ids, settings: { ...theirs, ...mine } });
  return n;
}

/** Older versions had three tick boxes for outreach: keep what the person had chosen there. */
function oldOutreach(old: Record<string, unknown>): Settings['outreach'] {
  if (old.autoFindContacts === false || old.autoDraftOutreach === false) return 'off';
  return old.autoSendOutreach === false ? 'draft' : DEFAULT_SETTINGS.outreach;
}

/** Global settings with the profile's own preferences (job filters, signature) laid on top. */
export async function getSettings(profileId?: string): Promise<Settings> {
  const [{ settings }, profile] = await Promise.all([store().get('settings'), getProfile(profileId)]);
  const stored = (settings ?? {}) as Record<string, unknown>;
  const s: Settings = { ...DEFAULT_SETTINGS, outreach: oldOutreach(stored), ...stored, ...profile.prefs, country: profile.country };
  // Autopilot works unattended, so it always submits by itself.
  return s.autopilot ? { ...s, applyMode: 'auto' } : s;
}

/** Saves a change where it belongs: per-profile preferences on the active profile, the rest globally. */
export async function saveSettings(patch: Partial<Settings>) {
  const prefs: Record<string, unknown> = {};
  const global: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) ((PREF_KEYS as readonly string[]).includes(k) ? prefs : global)[k] = v;
  if (Object.keys(prefs).length) {
    const p = await getProfile();
    await saveProfile({ prefs: { ...p.prefs, ...prefs } });
  }
  if (Object.keys(global).length) {
    const { settings } = await store().get('settings');
    await store().set({ settings: { ...(settings ?? {}), ...global } });
  }
  return getSettings();
}

/** True when the AI engine can be used: ChatGPT needs no key, the API does. */
export const aiReady = (s: Settings) => s.aiProvider === 'chatgpt' || !!s.openaiKey;

export const hasContactKey = (s: Settings) => !!(s.rocketreachKey || s.contactoutKey || s.apolloKey || s.hunterKey);

export const csv =(s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/** A resume can be attached when there is an uploaded file or enough history to write one. */
export const hasResume = (p: Profile) => !!p.resumeFileData || p.work.some((w) => w.company && w.title);

/**
 * What autopilot needs before it may apply by itself. Nearly every form asks
 * about work authorization, sponsorship and pay, and those are answered from
 * the profile only: without them every application would stop and wait.
 */
export function autopilotGaps(p: Profile): string[] {
  return [
    !p.firstName && 'your name',
    !p.email && 'your email',
    !p.prefs.target && 'a target role',
    !hasResume(p) && 'a resume or work history',
    (!p.authorizedToWork || !p.requiresSponsorship) && 'the two work authorization answers',
    !p.salaryFloor && !p.salaryTarget && 'a salary floor or target',
  ].filter((x): x is string => !!x);
}

/** What is still missing from a profile, most important first. */
export function profileGaps(p: Profile): string[] {
  const g: string[] = [];
  if (!p.firstName || !p.lastName) g.push('Name');
  if (!p.email) g.push('Email');
  if (!p.phone) g.push('Phone');
  if (!p.city || !p.country) g.push('Location');
  if (!p.work.some((w) => w.company && w.title && w.bullets.trim())) g.push('Work history with bullets');
  if (!p.skills.trim()) g.push('Skills');
  if (!p.education.some((e) => e.school)) g.push('Education');
  if (!p.summary.trim()) g.push('Summary');
  if (!p.authorizedToWork || !p.requiresSponsorship) g.push('Work authorization answers');
  if (!p.salaryFloor || !p.salaryTarget) g.push('Salary floor and target');
  if (!p.linkedin) g.push('LinkedIn');
  if (!p.prefs.target) g.push('Target role');
  return g;
}
export const profileCompleteness = (p: Profile) => Math.round(((12 - profileGaps(p).length) / 12) * 100);
