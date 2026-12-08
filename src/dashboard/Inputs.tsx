import { useRef, useState, type ReactNode } from 'react';
import type { Choice } from '../shared/options';
import { skillGroups } from '../shared/resume';

/** A titled input. `group` is for inputs made of several controls: a click on the title must not press the first of them. */
export function Field({ label, hint, wide, group, children }: { label: string; hint?: ReactNode; wide?: boolean; group?: boolean; children: ReactNode }) {
  const Tag = group ? 'div' : 'label';
  return (
    <Tag className={wide ? 'field wide' : 'field'}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </Tag>
  );
}

/** A select box. A value typed in an older version stays as a choice of its own, so nothing is lost. */
export function Pick({ value, choices, onChange, empty = 'Select…' }: { value: string; choices: readonly Choice[]; onChange: (v: string) => void; empty?: string | null }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {empty !== null && <option value="">{empty}</option>}
      {value && !choices.some((c) => c.value === value) && <option value={value}>{value}</option>}
      {choices.map((c) => (
        <option key={c.value} value={c.value}>
          {c.label ?? c.value}
        </option>
      ))}
    </select>
  );
}

/** Short texts added and removed one by one, kept as one string. */
export function Tags({ value, onChange, placeholder, sep = ',', label }: { value: string; onChange: (v: string) => void; placeholder?: string; sep?: ',' | '\n'; label: string }) {
  const [text, setText] = useState('');
  const items = value.split(sep).map((x) => x.trim()).filter(Boolean);
  const save = (next: string[]) => onChange(next.join(sep === ',' ? ', ' : '\n'));
  const add = (raw: string) => {
    const fresh = raw.split(sep).map((x) => x.trim()).filter((x, i, all) => x && all.indexOf(x) === i && !items.some((y) => y.toLowerCase() === x.toLowerCase()));
    if (fresh.length) save([...items, ...fresh]);
    setText('');
  };
  return (
    <div className="tagbox">
      {items.map((x, i) => (
        <span className="tag" key={x}>
          {x}
          <button type="button" aria-label={`Remove ${x}`} title="Remove" onClick={() => save(items.filter((_, k) => k !== i))}>
            ✕
          </button>
        </span>
      ))}
      <input
        value={text}
        aria-label={label}
        placeholder={items.length ? 'Add…' : placeholder}
        onChange={(e) => (e.target.value.endsWith(sep) ? add(e.target.value) : setText(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add(text);
          } else if (e.key === 'Backspace' && !text && items.length) save(items.slice(0, -1));
        }}
        onPaste={(e) => {
          const t = e.clipboardData.getData('text');
          if (!t.includes(sep)) return;
          e.preventDefault();
          add(text + t);
        }}
        onBlur={() => text.trim() && add(text)}
      />
    </div>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const THIS_YEAR = new Date().getFullYear();
export const years = (from: number, to: number): Choice[] => Array.from({ length: from - to + 1 }, (_, i) => ({ value: String(from - i) }));

/** "Mar 2021", "March 2021", "03/2021" or "2021" as a month and a year. Nothing when it is written another way. */
export function readMonth(v: string): { m: string; y: string } | undefined {
  const t = v.trim();
  if (!t) return { m: '', y: '' };
  const word = t.match(/^([A-Za-z]{3})[a-z]*\.?,?(?: (\d{4}))?$/);
  const month = word && MONTHS.find((m) => m.toLowerCase() === word[1].toLowerCase());
  if (month) return { m: month, y: word[2] ?? '' };
  const num = t.match(/^(?:(\d{1,2})[/-])?(\d{4})$/);
  return num && (!num[1] || MONTHS[Number(num[1]) - 1]) ? { m: num[1] ? MONTHS[Number(num[1]) - 1] : '', y: num[2] } : undefined;
}

export function MonthYear({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const at = readMonth(value);
  if (!at) return <input value={value} aria-label={label} onChange={(e) => onChange(e.target.value)} />;
  const set = (m: string, y: string) => onChange([m, y].filter(Boolean).join(' '));
  return (
    <span className="pair">
      <select value={at.m} aria-label={`${label}, month`} onChange={(e) => set(e.target.value, at.y)}>
        <option value="">Month</option>
        {MONTHS.map((m) => (
          <option key={m}>{m}</option>
        ))}
      </select>
      <select value={at.y} aria-label={`${label}, year`} onChange={(e) => set(at.m, e.target.value)}>
        <option value="">Year</option>
        {years(THIS_YEAR, THIS_YEAR - 55).map((y) => (
          <option key={y.value}>{y.value}</option>
        ))}
      </select>
    </span>
  );
}

export const thisMonth = () => `${MONTHS[new Date().getMonth()]} ${THIS_YEAR}`;

/** A choice from the list, or a day picked from a calendar. */
export function PickOrDate({ value, choices, onChange }: { value: string; choices: readonly Choice[]; onChange: (v: string) => void }) {
  const isDate = /^\d{4}-\d\d-\d\d$/.test(value);
  return (
    <>
      <select value={isDate ? 'date' : value} onChange={(e) => onChange(e.target.value === 'date' ? new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10) : e.target.value)}>
        <option value="">Ask me each time</option>
        {value && !isDate && !choices.some((c) => c.value === value) && <option value={value}>{value}</option>}
        {choices.map((c) => (
          <option key={c.value}>{c.value}</option>
        ))}
        <option value="date">On a date…</option>
      </select>
      {isDate && <input type="date" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />}
    </>
  );
}

type Group = { group: string; items: string[] };
const write = (gs: Group[]) => gs.filter((g) => g.items.length).map((g) => `${g.group.replace(/:/g, '').trim() || 'Skills'}: ${g.items.join(', ')}`).join('\n');

/** Skills in named groups. Kept as text, one group per line; a group still without skills lives only here. */
export function SkillGroups({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [groups, setGroups] = useState<Group[]>(() => skillGroups(value));
  const last = useRef(value);
  // Changed from outside, for example by reading a resume.
  if (value !== last.current) {
    last.current = value;
    setGroups(skillGroups(value));
  }
  const save = (next: Group[]) => {
    setGroups(next);
    last.current = write(next);
    onChange(last.current);
  };
  return (
    <>
      {groups.map((g, i) => (
        <div className="skillrow" key={i}>
          <input value={g.group} aria-label="Group name" placeholder="Group, e.g. Languages" onChange={(e) => save(groups.map((x, k) => (k === i ? { ...x, group: e.target.value } : x)))} />
          <Tags label={`Skills in ${g.group || 'this group'}`} value={g.items.join(', ')} placeholder="Type a skill and press Enter" onChange={(v) => save(groups.map((x, k) => (k === i ? { ...x, items: v.split(',').map((y) => y.trim()).filter(Boolean) } : x)))} />
          <button type="button" className="ghost sm danger" onClick={() => (!g.items.length || confirm(`Remove "${g.group}" and its ${g.items.length} skill(s)?`)) && save(groups.filter((_, k) => k !== i))}>
            Remove
          </button>
        </div>
      ))}
      <button type="button" onClick={() => setGroups([...groups, { group: groups.length ? '' : 'Languages', items: [] }])}>
        + Add a group
      </button>
    </>
  );
}
