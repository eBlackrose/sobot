import { getProfile, getSettings } from '../shared/settings';

const SCOPE = 'https://www.googleapis.com/auth/gmail.send';

/**
 * OAuth via launchWebAuthFlow so the client ID is a setting, not baked into
 * the manifest. Needs a Google OAuth client of type "Web application" whose
 * authorised redirect URI is chrome.identity.getRedirectURL().
 */
const tokenKey = (profileId: string) => `gmailToken:${profileId}`;

/** Each profile signs in to its own Gmail account, so mail always leaves from the right person. */
async function getToken(interactive: boolean, profileId?: string): Promise<string> {
  const profile = await getProfile(profileId);
  const key = tokenKey(profile.id);
  const cached = (await chrome.storage.session.get(key))[key] as { token: string; exp: number } | undefined;
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const { googleClientId } = await getSettings(profile.id);
  if (!googleClientId) throw new Error('Add your Google OAuth client ID in Settings to send email.');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: googleClientId,
    response_type: 'token',
    redirect_uri: chrome.identity.getRedirectURL(),
    scope: SCOPE,
    ...(profile.email ? { login_hint: profile.email } : {}),
    ...(interactive ? {} : { prompt: 'none' }),
  }).toString();
  const redirect = await chrome.identity.launchWebAuthFlow({ url: url.toString(), interactive });
  const frag = new URLSearchParams(new URL(redirect ?? '').hash.slice(1));
  const token = frag.get('access_token');
  if (!token) throw new Error(`Google sign-in failed: ${frag.get('error') ?? 'no token returned'}`);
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
  let token: string;
  try {
    token = await getToken(false, profileId);
  } catch {
    token = await getToken(true, profileId);
  }
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: b64url(buildMime(to, subject, body)), ...(threadId ? { threadId } : {}) }),
  });
  if (res.status === 401) await chrome.storage.session.remove(tokenKey((await getProfile(profileId)).id));
  if (!res.ok) throw new Error(`Gmail send failed ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}
