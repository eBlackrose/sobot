/**
 * When the extension is loaded unpacked (developer mode), reload it by itself
 * whenever a new build lands in the folder, and put the dashboard back.
 * Does nothing for a packed or store install.
 */

/** Stamped into this file by build.mjs, so a restarted worker still knows which build it is. */
declare const __BUILD__: number;

const onDisk = async (): Promise<number> => {
  try {
    return (await (await fetch(chrome.runtime.getURL('stamp.json'), { cache: 'no-store' })).json()).built ?? 0;
  } catch {
    return 0; // mid-build: the file is briefly missing
  }
};

export async function startAutoReload() {
  const self = await chrome.management.getSelf();
  if (self.installType !== 'development') return;
  let seen = 0;
  const check = async () => {
    const now = await onDisk();
    if (!now || now === __BUILD__) return void (seen = 0);
    // Wait until the same new build is seen twice, so a build in progress is never loaded half-written.
    if (now !== seen) return void (seen = now);
    // One try per build: if Chrome still runs old code afterwards, do not reload forever.
    if ((await chrome.storage.local.get('reloadedFor')).reloadedFor === now) return;
    const tabs = (await chrome.tabs.query({})).filter((t) => t.url?.startsWith(chrome.runtime.getURL('dashboard.html')));
    await chrome.storage.local.set({ reloadedFor: now, reopen: tabs.map((t) => ({ url: t.url, active: t.active })).slice(0, 3) });
    chrome.runtime.reload();
  };
  setInterval(() => {
    // Any extension API call keeps the worker awake so the check keeps running.
    void chrome.runtime.getPlatformInfo();
    void check();
  }, 1500);
}

/** After a self-reload, reopen the dashboard tabs that Chrome closed. */
export async function reopenAfterReload() {
  const { reopen } = await chrome.storage.local.get('reopen');
  if (!Array.isArray(reopen) || !reopen.length) return;
  await chrome.storage.local.remove('reopen');
  for (const t of reopen as { url: string; active: boolean }[]) await chrome.tabs.create({ url: t.url, active: t.active });
}
