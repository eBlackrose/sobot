import { logEvent, patchJob } from '../shared/db';
import type { ResumeFile } from '../shared/messages';
import { baseResume, guardResume, resumeFileName, unused } from '../shared/resume';
import { renderResumePdf, toBase64 } from '../shared/resumePdf';
import { formatMoney, salaryAsk } from '../shared/salary';
import { aiReady, getSettings } from '../shared/settings';
import { placeOf } from '../shared/target';
import type { Job, Profile } from '../shared/types';
import { analyzeJob, tailorResume } from './ai';

const list = (v: unknown, n: number) => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, n) : []);
const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);

/** Analyse the posting and work out the salary figure for it. */
export async function analyze(job: Job, profile: Profile): Promise<Job> {
  const f = await analyzeJob(job, profile);
  let [min, max] = [num(f.salaryMin), num(f.salaryMax)];
  if (min && max && min > max) [min, max] = [max, min];
  // A "range" under 1000 is hourly or in thousands that the model failed to convert: not trustworthy.
  if (max && max < 1000) [min, max] = [0, 0];
  const facts = { ...f, salaryMin: min, salaryMax: max || min, level: String(f.level ?? ''), companyStage: String(f.companyStage ?? ''), salaryCurrency: String(f.salaryCurrency ?? '') };
  const { ask, reason } = salaryAsk(profile, facts);
  const analysis = {
    ...facts,
    analyzedAt: Date.now(),
    yearsRequired: num(f.yearsRequired),
    mustHave: list(f.mustHave, 8),
    niceToHave: list(f.niceToHave, 8),
    keywords: list(f.keywords, 20),
    strengths: list(f.strengths, 6),
    gaps: list(f.gaps, 6),
    redFlags: list(f.redFlags, 4),
    companySize: String(f.companySize ?? ''),
    // A year is kept only when it can be one.
    companyFounded: num(f.companyFounded) > 1800 && num(f.companyFounded) <= new Date().getFullYear() ? num(f.companyFounded) : 0,
    workModel: String(f.workModel ?? ''),
    summary: String(f.summary ?? ''),
    salaryAsk: ask,
    salaryReason: reason,
  };
  return (await patchJob(job.id, { analysis })) ?? job;
}

/** Analysis if the job has none yet and the AI can be used. Never throws: applying goes on without it. */
export async function ensureAnalysis(job: Job, profile: Profile): Promise<Job> {
  if (job.analysis || !job.description) return job;
  if (!aiReady(await getSettings(job.profileId))) return job;
  try {
    return await analyze(job, profile);
  } catch (e) {
    await logEvent('warn', `Job analysis failed: ${(e as Error).message}`, job.id);
    return job;
  }
}

/**
 * The profile as it answers one job's form. The salary is this job's figure.
 * "Authorized to work" is answered for the person's own country only: for a
 * job in another one those questions go to the person.
 */
export function profileForJobAnswers(profile: Profile, job?: Job): Profile {
  const a = job?.analysis ?? { salaryMin: 0, salaryMax: 0, salaryCurrency: '', companyStage: '', level: '' };
  const ask = job?.analysis?.salaryAsk || salaryAsk(profile, a).ask;
  const abroad = !!job && placeOf({ ...job, remote: true }, profile.country) === 'abroad';
  return { ...profile, ...(ask ? { salaryExpectation: formatMoney(ask, profile.salaryCurrency) } : {}), ...(abroad ? { authorizedToWork: '' as const, requiresSponsorship: '' as const } : {}) };
}

/** The resume written for this job (written now if missing or `fresh`), checked against the profile. */
export async function ensureResume(job: Job, profile: Profile, fresh = false): Promise<Job> {
  if (job.resume && !fresh) return job;
  if (!profile.work.some((w) => w.company && w.title)) throw new Error('Add the work history to the profile first: the resume is written from it.');
  const analysed = await ensureAnalysis(job, profile);
  const terms = analysed.analysis?.keywords ?? [];
  const check = { title: job.title, terms, target: profile.prefs.target };
  let data = guardResume(await tailorResume(analysed, profile), profile, check);
  // One more try when the experience leaves out things the person really did and this job asks for.
  const missed = unused(profile, data, terms);
  if (missed.length > 1) {
    try {
      const second = guardResume(await tailorResume(analysed, profile, missed), profile, check);
      if (unused(profile, second, terms).length < missed.length) data = second;
    } catch (e) {
      await logEvent('warn', `The resume was not improved a second time: ${(e as Error).message}`, job.id);
    }
  }
  return (await patchJob(job.id, { resume: { data, generatedAt: Date.now() } })) ?? job;
}

/**
 * The file to attach to an application. With tailoring on and a job with a
 * description: a resume written for that job. Otherwise the uploaded file,
 * or a PDF made straight from the profile when no file was uploaded.
 */
export async function resumeFile(profile: Profile, job?: Job, preferGenerated = false): Promise<ResumeFile | null> {
  const canWrite = profile.work.some((w) => w.company && w.title);
  const s = await getSettings(profile.id);
  let content = job?.resume?.data;
  if (job && canWrite && !content && job.description && (s.tailorResume || preferGenerated) && aiReady(s)) {
    try {
      content = (await ensureResume(job, profile)).resume?.data;
    } catch (e) {
      await logEvent('warn', `Could not write a resume for this job, using the standard one: ${(e as Error).message}`, job.id);
    }
  }
  if (content && canWrite && (s.tailorResume || preferGenerated)) {
    const { bytes } = await renderResumePdf(profile, content);
    return { name: resumeFileName(profile, job?.company), type: 'application/pdf', data: toBase64(bytes) };
  }
  if (profile.resumeFileData && !preferGenerated) return { name: profile.resumeFileName, type: profile.resumeFileType, data: profile.resumeFileData };
  if (!canWrite) return profile.resumeFileData ? { name: profile.resumeFileName, type: profile.resumeFileType, data: profile.resumeFileData } : null;
  const { bytes } = await renderResumePdf(profile, baseResume(profile));
  return { name: resumeFileName(profile), type: 'application/pdf', data: toBase64(bytes) };
}
