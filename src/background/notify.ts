/** A desktop notification, so nobody has to watch the bot work. */
export function notify(title: string, message: string) {
  chrome.notifications?.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message: message.slice(0, 240) }, () => void chrome.runtime.lastError);
}
