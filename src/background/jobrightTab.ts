const LIST = 'https://jobright.ai/jobs/recommend';
const isList = (url = '') => /^https:\/\/([\w-]+\.)?jobright\.ai\/jobs\/(?!info\b)\w/.test(url);
/** The tab autopilot opened for its own check; closed again when the check is done. */
export const AUTO_TAB = 'autopilotTab';

/** True when Sobot's script in that tab answered and started reading the list. */
const start = (tabId: number, quiet: boolean) => chrome.tabs.sendMessage(tabId, { type: 'jobright.start', quiet }).then((r) => r === true, () => false);

/**
 * Read the Jobright list that is open, or open one. A tab that was open before
 * Sobot was installed or updated has no working script in it, so it is
 * refreshed first.
 *
 * A quiet run (autopilot) never touches the person's own tabs: it opens a
 * fresh list in a background tab, so Jobright shows today's jobs, and that tab
 * is closed when the run is done.
 */
export async function importFromJobright(quiet = false): Promise<number> {
  let id: number | undefined;
  if (quiet) {
    const old = (await chrome.storage.session.get(AUTO_TAB))[AUTO_TAB] as number | undefined;
    if (old !== undefined) await chrome.tabs.remove(old).catch(() => {});
    id = (await chrome.tabs.create({ url: LIST, active: false })).id!;
    await chrome.storage.session.set({ [AUTO_TAB]: id });
  } else {
    const lists = (await chrome.tabs.query({ url: '*://*.jobright.ai/*' })).filter((t) => isList(t.url));
    // The list the person is looking at, else the one used last.
    const open = lists.sort((a, b) => Number(b.active) - Number(a.active) || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
    if (open?.id) {
      await chrome.tabs.update(open.id, { active: true });
      if (await start(open.id, false)) return open.id;
      await chrome.tabs.reload(open.id);
    }
    id = open?.id ?? (await chrome.tabs.create({ url: LIST, active: true })).id!;
  }
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const tab = await chrome.tabs.get(id).catch(() => undefined);
    if (!tab) throw new Error('The Jobright tab was closed before the import could start.');
    if (tab.status === 'complete' && (await start(id, quiet))) return id;
  }
  if (quiet) {
    await chrome.storage.session.remove(AUTO_TAB);
    await chrome.tabs.remove(id).catch(() => {});
  }
  throw new Error('Jobright did not finish loading. Open your Jobright jobs list, check that you are signed in, then try again.');
}
