// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { applicationsCsv } from '../../src/dashboard/History';
import { quickFacts, resumePatch } from '../../src/shared/profileFill';
import { DEFAULT_PROFILE_ID, EMPTY_PROFILE, createProfile, exportSetup, getActiveProfileId, getProfile, getSettings, importSetup, listProfiles, removeProfile, saveProfile, saveSettings, scopedId } from '../../src/shared/settings';

describe('filling a profile from a resume', () => {
  const got = { firstName: 'ADA', lastName: 'McLovelace', state: 'CA', country: '', linkedin: 'linkedin.com/in/ada', summary: 'From resume', work: [{ company: 'X', title: 'Dev', location: '', start: '', end: '', bullets: 'Did it', tech: '' }], projects: [], education: [] } as any;
  it('fills what is empty, tidies it, and never replaces what was typed', () => {
    const patch = resumePatch({ ...EMPTY_PROFILE, summary: 'Mine' }, got, 'Ada | U.S. Citizen');
    expect(patch).toMatchObject({ firstName: 'Ada', lastName: 'McLovelace', country: 'United States', linkedin: 'https://linkedin.com/in/ada', label: 'Ada McLovelace', authorizedToWork: 'yes', requiresSponsorship: 'no' });
    expect(patch.work![0]).toMatchObject({ company: 'X', extra: '' });
    expect(patch.work![0].id).toBeTruthy();
    expect(patch).not.toHaveProperty('summary');
    expect(patch).not.toHaveProperty('projects');
  });
  it('reads contact details from the top of a resume without AI', () => {
    const cv = `ADA KING
Senior Software Engineer | Full-Stack Systems
Long Beach, CA | U.S. Citizen
ada@example.com | adaking.io | (512) 555-0100 | linkedin.com/in/adaking | github.com/ada-k
SUMMARY
Used Node.js, 2015 - 2018`;
    expect(quickFacts(cv)).toEqual({ firstName: 'ADA', lastName: 'KING', email: 'ada@example.com', phone: '(512) 555-0100', linkedin: 'linkedin.com/in/adaking', github: 'github.com/ada-k', portfolio: 'adaking.io', city: 'Long Beach', state: 'CA' });
    expect(quickFacts(`Senior Software Engineer
Active 2015 - 2018 2019`)).toEqual({});
  });
  it('does not guess work authorization', () => {
    expect(resumePatch(EMPTY_PROFILE, got, 'Non-US citizen, H-1B')).not.toHaveProperty('authorizedToWork');
    expect(resumePatch(EMPTY_PROFILE, got, 'Lives in the United States')).not.toHaveProperty('authorizedToWork');
    expect(resumePatch({ ...EMPTY_PROFILE, requiresSponsorship: 'yes' }, got, 'US citizen')).not.toHaveProperty('authorizedToWork');
  });
});

describe('profiles', () => {
  it('keeps each profile separate and converts the old single profile', async () => {
    const mem: Record<string, unknown> = { profile: { firstName: 'Ada', lastName: 'Lovelace', resumeText: 'cv' }, settings: { titleInclude: 'engineer', dailyApplyCap: 7 } };
    (globalThis as any).chrome = {
      storage: {
        local: {
          get: async (k: string | string[]) => Object.fromEntries([k].flat().filter((x) => x in mem).map((x) => [x, structuredClone(mem[x])])),
          set: async (o: Record<string, unknown>) => void Object.assign(mem, structuredClone(o)),
          remove: async (k: string) => void delete mem[k],
        },
      },
    };
    const first = await getProfile();
    expect(first).toMatchObject({ id: DEFAULT_PROFILE_ID, label: 'Ada Lovelace', firstName: 'Ada', prefs: { titleInclude: 'engineer' } });
    expect(mem.profile).toBeUndefined();

    const second = await createProfile('Grace', first.id);
    expect(await getActiveProfileId()).toBe(second.id);
    await saveProfile({ firstName: 'Grace' });
    await saveSettings({ titleInclude: 'designer', dailyApplyCap: 9 });
    // Job filters are per profile, caps are shared.
    expect(await getSettings(second.id)).toMatchObject({ titleInclude: 'designer', dailyApplyCap: 9 });
    expect(await getSettings(first.id)).toMatchObject({ titleInclude: 'engineer', dailyApplyCap: 9 });
    // Outreach is one choice per profile; the three tick boxes of older versions decide where it starts.
    expect((await getSettings(first.id)).outreach).toBe('send');
    await saveSettings({ autoSendOutreach: false } as never);
    expect((await getSettings(first.id)).outreach).toBe('draft');
    await saveSettings({ autoFindContacts: false } as never);
    expect((await getSettings(first.id)).outreach).toBe('off');
    await saveSettings({ outreach: 'send' });
    expect([(await getSettings(second.id)).outreach, (await getSettings(first.id)).outreach]).toEqual(['send', 'off']);
    expect((await getProfile(first.id)).firstName).toBe('Ada');
    expect((await listProfiles()).map((x) => x.firstName)).toEqual(['Ada', 'Grace']);

    expect(scopedId(first.id, 'k')).toBe('k');
    expect(scopedId(second.id, 'k')).toBe(`${second.id}~k`);
    await removeProfile(second.id);
    expect(await getActiveProfileId()).toBe(first.id);
    await expect(removeProfile(first.id)).rejects.toThrow(/only profile/);
  });
  it('backs up the profiles and settings without the API keys, and restores them on an empty install', async () => {
    const fake = (mem: Record<string, unknown>) => {
      (globalThis as any).chrome = {
        storage: {
          local: {
            get: async (k: string | string[]) => Object.fromEntries([k].flat().filter((x) => x in mem).map((x) => [x, structuredClone(mem[x])])),
            set: async (o: Record<string, unknown>) => void Object.assign(mem, structuredClone(o)),
            remove: async (k: string) => void delete mem[k],
          },
        },
      };
      return mem;
    };
    fake({ profile: { firstName: 'Ada', lastName: 'Lovelace', resumeText: 'cv' }, settings: { dailyApplyCap: 7, openaiKey: 'sk-secret', hunterKey: 'h-secret', autopilot: true } });
    const grace = await createProfile('Grace');
    await saveProfile({ firstName: 'Grace', prefs: { target: 'ai' } }, grace.id);
    const backup = JSON.parse(JSON.stringify(await exportSetup()));
    expect(JSON.stringify(backup)).not.toMatch(/secret/);
    expect(backup.profiles.map((p: { firstName: string }) => p.firstName)).toEqual(['Ada', 'Grace']);

    // A new computer: one empty profile, and a key typed there already.
    const fresh = fake({ settings: { openaiKey: 'sk-new' } });
    await getProfile();
    expect(await importSetup(backup)).toBe(2);
    expect((await listProfiles()).map((p) => p.firstName)).toEqual(['Ada', 'Grace']);
    expect((await getProfile(grace.id)).prefs.target).toBe('ai');
    expect(fresh.settings).toEqual({ dailyApplyCap: 7, openaiKey: 'sk-new' });
    // Restoring again changes nothing: profiles that hold something are kept as they are.
    await saveProfile({ firstName: 'Ada B.' }, DEFAULT_PROFILE_ID);
    expect(await importSetup(backup)).toBe(0);
    expect((await getProfile(DEFAULT_PROFILE_ID)).firstName).toBe('Ada B.');
    expect(await importSetup(undefined)).toBe(0);
  });
  it('exports applications as CSV that spreadsheets cannot run as formulas', () => {
    const job = { id: 'j', profileId: 'default', company: '=Acme, Inc', title: 'Engineer "II"', status: 'interview', appliedAt: Date.UTC(2026, 0, 5), statusAt: Date.UTC(2026, 0, 9), url: 'https://x.y/1', source: 'manual' } as any;
    const csvText = applicationsCsv({ jobs: [job, { ...job, id: 'n', status: 'new', appliedAt: undefined }], interviews: [{ jobId: 'j' } as any], outreach: [] });
    const lines = csvText.split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`"'=Acme, Inc","Engineer ""II""",,interview,2026-01-05`);
  });
});
