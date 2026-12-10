/**
 * Runs on a job site the person switched on and allowed in Chrome, in pages they open themselves.
 * It looks at the job cards on the page and tells the background which ones it sees. That is all it does:
 * it presses nothing, moves nothing, types nothing, asks the site for nothing and leaves the page as it is.
 * `test/unit/readers.test.ts` fails when this script, or anything it pulls in, could do one of those.
 */
import { CARDS_MAX, pageWall, readCards, readerFor } from '../../shared/readers';

/** How long after the page changed it is looked at again. A list that loads in pieces is read once, not per piece. */
const QUIET_MS = 1500;

/** Cards already handed over from this page. */
const sent = new Set<string>();
/** The background has heard from this page at least once. */
let reported = false;
let told = '';
let timer: ReturnType<typeof setTimeout> | undefined;

/** False once the extension was reloaded or removed under this page: then the script goes quiet for good. */
const connected = () => !!chrome.runtime?.id;

function look(): void {
  timer = undefined;
  if (!connected()) return watcher.disconnect();
  const url = location.href;
  // Asked again on every look: a site that swaps pages without loading may have left the part this reader is for.
  const site = readerFor(url);
  if (!site) return;
  const wall = pageWall(document, url, site);
  if (wall) {
    // Said once per page, and nothing on it is read.
    if (told !== wall + url) {
      told = wall + url;
      chrome.runtime.sendMessage({ type: 'site.wall', site, wall }).catch(() => {});
    }
    return;
  }
  const cards = readCards(document, site, url)
    .filter((c) => !sent.has(c.key))
    .slice(0, CARDS_MAX);
  // The first look is always told, cards or none: "a page of the site without a list" is something the background must know.
  if (!cards.length && reported) return;
  reported = true;
  for (const c of cards) sent.add(c.key);
  chrome.runtime.sendMessage({ type: 'site.cards', site, cards }).catch(() => {
    // Not taken: they count as unseen, for the next look.
    for (const c of cards) sent.delete(c.key);
  });
}

const watcher = new MutationObserver(() => {
  if (timer === undefined) timer = setTimeout(look, QUIET_MS);
});

// The page itself only, never a frame inside it.
if (window.top === window && readerFor(location.href)) {
  watcher.observe(document.documentElement, { childList: true, subtree: true });
  look();
}
