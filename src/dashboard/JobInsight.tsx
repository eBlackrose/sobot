import { useEffect, useState } from 'react';
import { send, type ResumeFile } from '../shared/messages';
import { formatMoney } from '../shared/salary';
import { jobMatch } from '../shared/resume';
import { getProfile } from '../shared/settings';
import type { Job, Profile } from '../shared/types';
import { downloadFile } from './Profile';
import { ago, type useAction } from './hooks';

type Run = ReturnType<typeof useAction>['run'];

const Chips = ({ items, kind = '' }: { items: string[]; kind?: string }) => (
  <div className="tags">
    {items.map((x, i) => (
      <span key={i} className={`tag ${kind}`}>
        {x}
      </span>
    ))}
  </div>
);

function useProfile(id: string) {
  const [profile, setProfile] = useState<Profile>();
  useEffect(() => void getProfile(id).then(setProfile), [id]);
  return profile;
}

/** What the job asks for and what to ask for in return. */
export function JobAnalysis({ j, run, busy }: { j: Job; run: Run; busy: string }) {
  const profile = useProfile(j.profileId);
  const a = j.analysis;
  const cur = profile?.salaryCurrency || 'USD';
  const working = busy === `a${j.id}`;
  return (
    <div className="insight">
      <p className="inline">
        <button className={a ? 'sm' : ''} disabled={!!busy || !j.description} onClick={() => run(`a${j.id}`, { type: 'job.analyze', id: j.id })}>
          {working ? 'Reading the job…' : a ? 'Analyse again' : 'Analyse this job'}
        </button>
        {!j.description && <span className="muted">This job has no description saved, so there is nothing to read.</span>}
        {working && <span className="muted">This can take a minute with ChatGPT.</span>}
      </p>
      {a && (
        <div className="panel">
          <div className="facts">
            {[
              ['Level', [a.level, a.yearsRequired ? `${a.yearsRequired}+ years` : ''].filter(Boolean).join(' · ')],
              ['Work model', a.workModel],
              ['Posted pay', a.salaryMax ? `${a.salaryMin ? `${formatMoney(a.salaryMin, a.salaryCurrency || cur)} to ` : 'up to '}${formatMoney(a.salaryMax, a.salaryCurrency || cur)}` : 'Not stated'],
            ]
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k}>
                  <span>{k}</span>
                  <b>{v}</b>
                </div>
              ))}
            <div className="ask">
              <span>Salary to ask</span>
              <b>{a.salaryAsk ? formatMoney(a.salaryAsk, cur) : 'Not set'}</b>
            </div>
          </div>
          <p className="muted">{a.salaryReason}</p>
          {a.summary && <p>{a.summary}</p>}
          {a.redFlags.length > 0 && (
            <>
              <h4>Check before applying</h4>
              <Chips items={a.redFlags} kind="bad" />
            </>
          )}
          {a.mustHave.length > 0 && (
            <>
              <h4>Must have</h4>
              <Chips items={a.mustHave} />
            </>
          )}
          {a.strengths.length > 0 && (
            <>
              <h4>Where the profile matches</h4>
              <Chips items={a.strengths} kind="good" />
            </>
          )}
          {a.gaps.length > 0 && (
            <>
              <h4>No evidence in the profile</h4>
              <Chips items={a.gaps} kind="warn" />
              <p className="muted">If you do have one of these, add it under "More true details" on the matching role in the profile, then rewrite the resume.</p>
            </>
          )}
          {a.keywords.length > 0 && (
            <>
              <h4>The posting's own terms</h4>
              <Chips items={a.keywords} kind="soft" />
            </>
          )}
          <p className="muted">Analysed {ago(a.analyzedAt)}</p>
        </div>
      )}
    </div>
  );
}

/** The resume written for this job. */
export function JobResume({ j, run, busy }: { j: Job; run: Run; busy: string }) {
  const profile = useProfile(j.profileId);
  const r = j.resume?.data;
  const m = r && profile && j.analysis?.keywords.length ? jobMatch(profile, r, j.analysis.keywords) : undefined;
  return (
    <div className="insight">
      <p className="inline">
        <button className={r ? 'sm' : 'primary'} disabled={!!busy || !j.description} onClick={() => run(`r${j.id}`, { type: 'job.resume', id: j.id, fresh: !!r })}>
          {busy === `r${j.id}` ? 'Writing the resume…' : r ? 'Rewrite resume' : 'Write resume for this job'}
        </button>
        <button
          className="sm"
          disabled={!!busy}
          onClick={() =>
            run(`p${j.id}`, async () => {
              const f = await send<ResumeFile | null>({ type: 'job.resumePdf', id: j.id });
              if (!f) throw new Error('Add the work history to the profile first: the resume is written from it.');
              downloadFile(f);
            })
          }
        >
          {busy === `p${j.id}` ? 'Building PDF…' : 'Download PDF'}
        </button>
      </p>
      {busy === `r${j.id}` && <p className="muted">This can take a minute or two with ChatGPT.</p>}
      {!r && (
        <p className="muted">
          {j.description
            ? 'Nothing is written yet. Sobot writes it when it applies, or you can write it now and read it first. It only uses what is in your profile.'
            : 'This job has no description saved, so a resume cannot be written for it. Your standard resume is used instead.'}
        </p>
      )}
      {r && profile && (
        <div className="resume">
          <p className="muted">Written {ago(j.resume!.generatedAt)}</p>
          {m && (
            <div className="match">
              <b>
                Shows {m.shown.length} of the {m.shown.length + m.missing.length} skills this job names
              </b>
              <Chips items={m.shown} kind="good" />
              {m.missing.length > 0 && (
                <>
                  <p className="muted">Not shown, because the profile has nothing about them. Have you used one? Add it under My profile, Skills, then rewrite the resume.</p>
                  <Chips items={m.missing} kind="warn" />
                </>
              )}
            </div>
          )}
          <h3>
            {profile.firstName} {profile.lastName}
          </h3>
          <p className="muted">{r.headline}</p>
          {r.summary && <p>{r.summary}</p>}
          {r.skills.map((g) => (
            <p key={g.group} className="tight">
              <b>{g.group}:</b> {g.items.join(', ')}
            </p>
          ))}
          {r.roles.map((x) => {
            const w = profile.work.find((y) => y.id === x.roleId);
            if (!w) return null;
            return (
              <div key={x.roleId}>
                <h4>
                  {w.title} · {w.company}{' '}
                  <span className="muted">
                    {w.start} - {w.end || 'Present'}
                  </span>
                </h4>
                <ul>
                  {x.bullets.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </div>
            );
          })}
          {r.projects.map((x) => (
            <div key={x.name}>
              <h4>{x.name}</h4>
              <ul>
                {x.bullets.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </div>
          ))}
          {!m && r.gaps.length > 0 && (
            <>
              <h4>Left out because the profile has no evidence</h4>
              <Chips items={r.gaps} kind="warn" />
            </>
          )}
        </div>
      )}
    </div>
  );
}
