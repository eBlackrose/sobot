import { BUILD } from '../shared/build';

/**
 * The page is read from disk each time it opens, but Chrome can keep an older
 * background worker running. The two then do not understand each other, so
 * reload the extension when they differ.
 * Returns true when everything matches or a reload has been started.
 */
export async function ensureFreshBackground(): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    const r = await chrome.runtime.sendMessage({ type: 'build' }).catch(() => undefined);
    if (r?.ok && r.data === BUILD) return true;
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  // One automatic try per build, so a worker that stays old cannot cause a reload loop.
  if ((await chrome.storage.local.get('pageReloadedFor')).pageReloadedFor === BUILD) return false;
  await chrome.storage.local.set({ pageReloadedFor: BUILD });
  await reloadExtension();
  return true;
}

export async function reloadExtension() {
  await chrome.storage.local.set({ reopen: [{ url: location.href, active: true }] });
  chrome.runtime.reload();
}
