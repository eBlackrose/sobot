import { useEffect, useState } from 'react';
import { jobsOf } from '../shared/db';
import { addSkill, skillGaps } from '../shared/resume';
import type { Job, Profile } from '../shared/types';

const SHOWN = 12;

/**
 * Skills that jobs ask for and the profile does not mention. The resume writer
 * may not claim them, so the person says here which ones they have really used
 * and what they did; after that every new resume can.
 */
export function SkillGaps({ p, up }: { p: Profile; up: (patch: Partial<Profile>) => void }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [term, setTerm] = useState('');
  const [role, setRole] = useState('');
  const [what, setWhat] = useState('');
  useEffect(() => void jobsOf(p.id).then(setJobs), [p.id]);
  const gaps = skillGaps(jobs, p).slice(0, SHOWN);
  if (!gaps.length) return null;
  const roles = p.work.filter((w) => w.company && w.title);
  const open = (t: string) => {
    setTerm(t === term ? '' : t);
    setRole(roles[0]?.id ?? '');
    setWhat('');
  };
  return (
    <div className="gaps" id="skillgaps">
      <h4>Skills jobs keep asking for</h4>
      <p className="muted">These are not in the profile, so no resume will claim them. If you have used one, click it and say where and how. New resumes can then use it.</p>
      <div className="tags">
        {gaps.map((g) => (
          <button type="button" key={g.term} className={term === g.term ? 'chip on' : 'chip'} onClick={() => open(g.term)}>
            {g.term} <b>{g.jobs}</b>
          </button>
        ))}
      </div>
      {term && gaps.some((g) => g.term === term) && (
        <div className="row-card">
          <label className="field">
            <span>Where did you use {term}?</span>
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              {roles.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.title} · {w.company}
                </option>
              ))}
              <option value="">Outside a job (side project, course)</option>
            </select>
          </label>
          <label className="field">
            <span>What did you do with it?</span>
            <textarea rows={2} value={what} placeholder="One or two true sentences. This is what the resume lines are written from." onChange={(e) => setWhat(e.target.value)} />
          </label>
          <p className="inline">
            <button
              type="button"
              className="primary"
              disabled={what.trim().length < 15}
              onClick={() => {
                up(addSkill(p, term, what, role));
                setTerm('');
              }}
            >
              Add to my profile
            </button>
            <button
              type="button"
              onClick={() => {
                up({ skillsNo: [p.skillsNo, term].filter(Boolean).join(', ') });
                setTerm('');
              }}
            >
              I have not used it
            </button>
            {what.trim().length < 15 && <span className="muted">Write what you did to add it.</span>}
          </p>
        </div>
      )}
    </div>
  );
}
