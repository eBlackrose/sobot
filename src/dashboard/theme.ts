/** The look of the dashboard and the popup: dark unless the person chose light. Kept in this browser, shared by both pages. */
const KEY = 'sobot-theme';
export type Theme = 'dark' | 'light';

export const getTheme = (): Theme => (localStorage.getItem(KEY) === 'light' ? 'light' : 'dark');

export function applyTheme(t: Theme = getTheme()): void {
  if (t === 'light') document.documentElement.dataset.theme = 'light';
  else delete document.documentElement.dataset.theme;
}

export function setTheme(t: Theme): void {
  localStorage.setItem(KEY, t);
  applyTheme(t);
}
