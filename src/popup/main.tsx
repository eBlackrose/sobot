import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { parseAtsUrl } from '../shared/ats';
import { isBoardSite } from '../shared/kinds';
import { send } from '../shared/messages';
import { applyTheme } from '../dashboard/theme';
import { getActiveProfileId, listProfiles } from '../shared/settings';

interface Status {
  running: boolean;
  note?: string;
  appliedToday: number;
}

function Popup() {
  const [st, setSt] = useState<Status>();
  const [tab, setTab] = useState<chrome.tabs.Tab>();
  const [msg, setMsg] = useState('');
  const [who, setWho] = useState<{ list: { id: string; label: string }[]; active: string }>({ list: [], active: '' });
  const loadWho = async () => setWho({ list: (await listProfiles()).map((p) => ({ id: p.id, label: p.label })), active: await getActiveProfileId() });
  const refresh = () => void send<Status>({ type: 'queue.status' }).then(setSt);
  useEffect(() => {
    refresh();
    void loadWho();
    void chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => setTab(t));
  }, []);
  const act = async (fn: () => Promise<unknown>, done: string) => {
    setMsg('One moment…');
    try {
      await fn();
      setMsg(done);
    } catch (e) {
      setMsg((e as Error).message);
    }
    refresh();
  };
  const ref = tab?.url ? parseAtsUrl(tab.url) : undefined;
  const onJobright = /^https:\/\/([\w-]+\.)?jobright\.ai\//.test(tab?.url ?? '');
  const board = ref?.token && isBoardSite(ref.ats);

  return (
    <div className="popup">
      <div className="brand">
        <img src="icons/icon.svg" alt="" width="28" height="28" />
        <span>sobot</span>
      </div>
      {who.list.length > 1 && (
        <select value={who.active} onChange={(e) => void act(() => send({ type: 'profile.switch', id: e.target.value }).then(loadWho), 'Profile switched')}>
          {who.list.map((p) => (
            <option key={p.id} value={p.id}>
              Applying as {p.label}
            </option>
          ))}
        </select>
      )}
      <p>
        Applied today: <b>{st?.appliedToday ?? 0}</b> · Queue {st?.running ? 'running' : 'stopped'}
      </p>
      {st?.running ? (
        <button onClick={() => act(() => send({ type: 'queue.stop' }), 'Stopped')}>Stop queue</button>
      ) : (
        <button className="primary" onClick={() => act(async () => {
          const q = await send<Status>({ type: 'queue.start' });
          if (!q.running) throw new Error(q.note ?? 'The queue did not start.');
        }, 'Started')}>
          Start applying
        </button>
      )}
      <button onClick={() => act(() => send({ type: 'jobright.run' }), 'Reading your Jobright list. Progress is shown at the bottom left of that page.')}>Import jobs from Jobright</button>
      {ref?.jobId && tab?.url && <button onClick={() => act(() => send({ type: 'job.addUrl', url: tab.url! }), 'Job saved')}>Save this job</button>}
      {board && tab?.url && <button onClick={() => act(() => send({ type: 'watch.add', input: tab.url! }), 'Company added to watchlist')}>Watch this company</button>}
      {tab?.id && (!ref || ref.ats === 'workday') && !onJobright && (
        <button
          onClick={() =>
            act(async () => {
              await chrome.scripting.executeScript({ target: { tabId: tab.id!, allFrames: true }, files: ['content-autofill.js'] });
              window.close();
            }, 'Started')
          }
        >
          Fill the form on this page
        </button>
      )}
      <button onClick={() => chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') })}>Open dashboard</button>
      {msg && <p className="muted">{msg}</p>}
    </div>
  );
}

applyTheme();
createRoot(document.getElementById('root')!).render(<Popup />);
