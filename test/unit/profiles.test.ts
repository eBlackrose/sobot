// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { applicationsCsv } from '../../src/dashboard/History';
import { resumePatch } from '../../src/shared/profileFill';
import { DEFAULT_PROFILE_ID, EMPTY_PROFILE, createProfile, getActiveProfileId, getProfile, getSettings, listProfiles, removeProfile, saveProfile, saveSettings, scopedId } from '../../src/shared/settings';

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
  it('does not guess work authorization', () => {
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
    expect((await getProfile(first.id)).firstName).toBe('Ada');
    expect((await listProfiles()).map((x) => x.firstName)).toEqual(['Ada', 'Grace']);

    expect(scopedId(first.id, 'k')).toBe('k');
    expect(scopedId(second.id, 'k')).toBe(`${second.id}~k`);
    await removeProfile(second.id);
    expect(await getActiveProfileId()).toBe(first.id);
    await expect(removeProfile(first.id)).rejects.toThrow(/only profile/);
  });
  it('exports applications as CSV that spreadsheets cannot run as formulas', () => {
    const job = { id: 'j', profileId: 'default', company: '=Acme, Inc', title: 'Engineer "II"', status: 'interview', appliedAt: Date.UTC(2026, 0, 5), statusAt: Date.UTC(2026, 0, 9), url: 'https://x.y/1', source: 'manual' } as any;
    const csvText = applicationsCsv({ jobs: [job, { ...job, id: 'n', status: 'new', appliedAt: undefined }], interviews: [{ jobId: 'j' } as any], outreach: [] });
    const lines = csvText.split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`"'=Acme, Inc","Engineer ""II""",,interview,2026-01-05`);
  });
});
