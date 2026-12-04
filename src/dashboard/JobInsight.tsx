import { useEffect, useState } from 'react';
import { send, type ResumeFile } from '../shared/messages';
import { formatMoney } from '../shared/salary';
import { getProfile } from '../shared/settings';
import type { Job, Profile } from '../shared/types';
import { downloadFile } from './Profile';
import { ago, type useAction } from './hooks';

const Chips = ({ items, kind = '' }: { items: string[]; kind?: string }) => (
  <div className="tags">
    {items.map((x, i) => (
      <span key={i} className={`tag ${kind}`}>
        {x}
      </span>
    ))}
  </div>
);

/** What the job asks for, what to ask for in return, and the resume written for it. */
export function JobInsight({ j, run, busy }: { j: Job; run: ReturnType<typeof useAction>['run']; busy: string }) {
  const [profile, setProfile] = useState<Profile>();
  useEffect(() => void getProfile(j.profileId).then(setProfile), [j.profileId]);
  const a = j.analysis;
  const r = j.resume?.data;
  const cur = profile?.salaryCurrency || 'USD';
  const working = busy === `a${j.id}` || busy === `r${j.id}` || busy === `p${j.id}`;
  return (
    <div className="insight">
      <p className="inline">
        <button disabled={working || !j.description} title={j.description ? '' : 'This job has no description to read'} onClick={() => run(`a${j.id}`, { type: 'job.analyze', id: j.id })}>
          {busy === `a${j.id}` ? 'Reading the job…' : a ? 'Analyse again' : 'Analyse job'}
        </button>
        <button className={r ? '' : 'primary'} disabled={working || !j.description} onClick={() => run(`r${j.id}`, { type: 'job.resume', id: j.id, fresh: !!r })}>
          {busy === `r${j.id}` ? 'Writing the resume…' : r ? 'Rewrite resume' : 'Write resume for this job'}
        </button>
        <button
          disabled={working}
          onClick={() =>
            run(`p${j.id}`, async () => {
              const f = await send<ResumeFile | null>({ type: 'job.resumePdf', id: j.id });
              if (!f) throw new Error('Add the work history to the profile first: the resume is written from it.');
              downloadFile(f);
            })
          }
        >
          {busy === `p${j.id}` ? 'Building PDF…' : 'Download resume PDF'}
        </button>
        {working && <span className="muted">This can take a minute with ChatGPT.</span>}
      </p>

      {a && (
        <div className="panel">
          <div className="facts">
            {[
              ['Level', [a.level, a.yearsRequired ? `${a.yearsRequired}+ years` : ''].filter(Boolean).join(' · ')],
              ['Company', [a.companyStage, a.companySize && `${a.companySize} people`].filter(Boolean).join(' · ')],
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

      {r && profile && (
        <details className="panel resume" open>
          <summary>Resume for this job · written {ago(j.resume!.generatedAt)}</summary>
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
          {r.gaps.length > 0 && (
            <>
              <h4>Left out because the profile has no evidence</h4>
              <Chips items={r.gaps} kind="warn" />
            </>
          )}
        </details>
      )}
    </div>
  );
}
