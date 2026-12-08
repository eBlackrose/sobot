import { getProfile, getSettings } from '../shared/settings';

const SCOPE = 'https://www.googleapis.com/auth/gmail.send';

/**
 * OAuth via launchWebAuthFlow so the client ID is a setting, not baked into
 * the manifest. Needs a Google OAuth client of type "Web application" whose
 * authorised redirect URI is chrome.identity.getRedirectURL().
 */
const tokenKey = (profileId: string) => `gmailToken:${profileId}`;

/**
 * What to do after a failed sign-in. Google explains a refusal ("Error 403:
 * access_denied", "redirect_uri_mismatch") only inside its own window; all
 * Chrome reports afterwards is that the window was closed.
 */
export function signInHelp(error: string): string {
  if (/did not approve|access_denied|could not be loaded|redirect_uri|interaction required|closed/i.test(error))
    return 'Google did not finish the sign-in. If its window said "Access blocked" or "Error 403: access_denied", your Gmail address is not yet on the list of people allowed to use your Google app: open https://console.cloud.google.com/auth/audience, press Add users under Test users, add the Gmail address you send from and save. If it said "redirect_uri_mismatch", the redirect address from step 5 of the setup was not copied exactly into the Google client. Then press Connect Gmail again.';
  if (/only one web auth flow/i.test(error))
    return 'A Google sign-in window from an earlier try is still open. Close it (it is a separate small window, titled "Sign in" or showing the Google error), then press Connect Gmail again. If you cannot find it, close and reopen the browser.';
  return `Google sign-in failed: ${error}`;
}

/** Each profile signs in to its own Gmail account, so mail always leaves from the right person. */
async function getToken(interactive: boolean, profileId?: string): Promise<string> {
  const profile = await getProfile(profileId);
  const key = tokenKey(profile.id);
  const cached = (await chrome.storage.session.get(key))[key] as { token: string; exp: number } | undefined;
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const { googleClientId } = await getSettings(profile.id);
  if (!googleClientId) throw new Error('Gmail is not set up yet: there is no Google client ID. Open Emails in the dashboard and follow the steps there.');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: googleClientId,
    response_type: 'token',
    redirect_uri: chrome.identity.getRedirectURL(),
    scope: SCOPE,
    ...(profile.email ? { login_hint: profile.email } : {}),
    ...(interactive ? {} : { prompt: 'none' }),
  }).toString();
  const redirect = await chrome.identity.launchWebAuthFlow({ url: url.toString(), interactive }).catch((e: Error) => {
    throw new Error(signInHelp(e.message));
  });
  const frag = new URLSearchParams(new URL(redirect ?? '').hash.slice(1));
  const token = frag.get('access_token');
  if (!token) throw new Error(signInHelp(frag.get('error') ?? 'no token returned'));
  await chrome.storage.session.set({ [key]: { token, exp: Date.now() + Number(frag.get('expires_in') ?? 3600) * 1000 } });
  return token;
}

/** Interactive connect, called from a button click in the dashboard. */
export async function connectGmail() {
  const { id } = await getProfile();
  await chrome.storage.session.remove(tokenKey(id));
  await getToken(true, id);
  return true;
}

const b64url = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const b64 = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};

/** RFC 2047 encoded-word for non-ASCII header values. */
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

export function buildMime(to: string, subject: string, body: string): string {
  if (/[\r\n]/.test(to + subject)) throw new Error('Invalid characters in recipient or subject');
  return [
    `To: ${to}`,
    `Subject: ${header(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64(body.replace(/\r?\n/g, '\r\n')).replace(/(.{76})/g, '$1\r\n'),
  ].join('\r\n');
}

export async function sendMail(to: string, subject: string, body: string, threadId?: string, profileId?: string): Promise<{ id: string; threadId: string }> {
  // Sending happens in the background, often with nobody at the screen: a sign-in window is only ever opened by the Connect Gmail button.
  const token = await getToken(false, profileId).catch((e: Error) => {
    if (/client ID/.test(e.message)) throw e;
    throw new Error('Google sign-in is needed again. Open Emails in the dashboard and press Connect Gmail; the waiting emails go out after that.');
  });
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: b64url(buildMime(to, subject, body)), ...(threadId ? { threadId } : {}) }),
  });
  if (res.status === 401) await chrome.storage.session.remove(tokenKey((await getProfile(profileId)).id));
  if (!res.ok) throw new Error(`Gmail send failed ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}
