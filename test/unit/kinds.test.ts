import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { autoSite, fillable, formSiteName } from '../../src/shared/ats';
import { FEED, gapFor, siteOf } from '../../src/shared/feed';
import { BOARDS, BOARD_SITES, FORM_SITES, boardSiteOf, formSiteOf, isBoardSite, siteName, type FormKind } from '../../src/shared/kinds';
import { WAY_CHOICE, WAY_TAG, applyWay, leftToPerson, whyNotAuto } from '../../src/shared/startup';

const manifest = JSON.parse(readFileSync('static/manifest.json', 'utf8')) as { host_permissions: string[]; content_scripts: { matches: string[]; js: string[] }[] };
const filler = manifest.content_scripts.find((c) => c.js.includes('content-autofill.js'))!;
const formHosts = (Object.keys(FORM_SITES) as FormKind[]).flatMap((k) => FORM_SITES[k].forms);

describe('the table of job systems and what has to stay in step with it', () => {
  it('Chrome lets the feed ask every host a board system is read from', () => {
    for (const ats of BOARD_SITES) for (const host of BOARDS[ats].api) expect(manifest.host_permissions, `${ats}: ${host}`).toContain(`https://${host}/*`);
  });

  it('the form filler is loaded on every form host of the table, and on no other', () => {
    for (const host of formHosts) expect(filler.matches.some((m) => m.startsWith(`https://${host}/`)), host).toBe(true);
    for (const m of filler.matches) expect(formHosts, m).toContain(new URL(m.replace('*.', 'x.')).host.replace(/^x\./, '*.'));
  });

  it('the test browsers answer every board host themselves, so no test reaches a real site', () => {
    const standins = readFileSync('test/browser/standins.mjs', 'utf8');
    for (const ats of BOARD_SITES) for (const host of BOARDS[ats].api) expect(standins, host).toContain(`'${host}'`);
  });

  it('every board system has a form entry, a pace for each speed and a first pause', () => {
    for (const ats of BOARD_SITES) {
      expect(FORM_SITES[ats].name, ats).toBeTruthy();
      for (const pace of ['gentle', 'normal', 'fast'] as const) {
        expect(gapFor(ats, pace), `${ats} ${pace}`).toBeGreaterThanOrEqual(1000);
        expect(gapFor(ats, pace), `${ats} ${pace}`).toBeGreaterThanOrEqual(BOARDS[ats].minGapMs ?? 0);
      }
      expect(gapFor(ats, 'gentle')).toBeGreaterThanOrEqual(gapFor(ats, 'fast'));
      expect(FEED.pauseMs[ats]).toBeGreaterThanOrEqual(15 * 60_000);
      expect(FEED.minEvery[ats]).toBe(BOARDS[ats].minEvery);
    }
  });

  it('knows the system of a form and of a page from the host alone', () => {
    expect(formSiteOf('job-boards.eu.greenhouse.io')).toBe('greenhouse');
    expect(formSiteOf('JOBS.LEVER.CO')).toBe('lever');
    expect(formSiteOf('acme.bamboohr.com')).toBe('bamboohr');
    expect(formSiteOf('bamboohr.com')).toBeUndefined();
    expect(formSiteOf('notbamboohr.com')).toBeUndefined();
    expect(formSiteOf('api.lever.co')).toBeUndefined();
    expect(formSiteOf('acme.wd5.myworkdayjobs.com')).toBeUndefined();
    expect(boardSiteOf('boards-api.greenhouse.io')).toBe('greenhouse');
    expect(boardSiteOf('ashbyhq.com')).toBe('ashby');
    expect(boardSiteOf('evilashbyhq.com')).toBeUndefined();
    expect(siteOf('https://apply.workable.com/acme/j/1')).toBe('workable');
    expect(siteOf('not a link')).toBeUndefined();
    expect(isBoardSite('lever')).toBe(true);
    expect(isBoardSite('workday')).toBe(true);
    expect(isBoardSite('bamboohr')).toBe(false);
    expect(isBoardSite('toString')).toBe(false);
    expect(siteName('smartrecruiters')).toBe('SmartRecruiters');
    expect(siteName('something')).toBe('something');
  });
});

describe('which forms Sobot may submit by itself', () => {
  it('only the four systems whose form a test goes through to the end', () => {
    expect((Object.keys(FORM_SITES) as FormKind[]).filter((k) => FORM_SITES[k].auto).sort()).toEqual(['ashby', 'greenhouse', 'lever', 'workable']);
  });

  it('a form Sobot fills is not always one it may submit', () => {
    for (const url of ['https://job-boards.greenhouse.io/acme/jobs/1', 'https://jobs.eu.lever.co/acme/1/apply', 'https://jobs.ashbyhq.com/acme/1/application', 'https://apply.workable.com/acme/j/1/apply/']) {
      expect(fillable(url), url).toBe(true);
      expect(autoSite(url), url).toBe(true);
      expect(leftToPerson(url), url).toBeUndefined();
    }
    for (const [url, name] of [
      ['https://jobs.smartrecruiters.com/Acme/743999999-engineer', 'SmartRecruiters'],
      ['https://ats.rippling.com/acme/jobs/1', 'Rippling'],
      ['https://acme.bamboohr.com/careers/12', 'BambooHR'],
    ]) {
      expect(fillable(url), url).toBe(true);
      expect(autoSite(url), url).toBe(false);
      expect(formSiteName(url)).toBe(name);
      expect(leftToPerson(url)).toBe(`Sobot does not submit ${name} forms by itself yet. Check the answers and press Submit on the page.`);
    }
    for (const url of ['https://acme.wd5.myworkdayjobs.com/en-US/careers/job/1', 'https://careers.example.com/jobs/1', undefined, 'not a link']) {
      expect(fillable(url), String(url)).toBe(false);
      expect(autoSite(url), String(url)).toBe(false);
      expect(leftToPerson(url), String(url)).toBe('Sobot does not submit forms on this site by itself. Check the answers and press Submit on the page.');
    }
  });

  it('autopilot does not queue a job whose form is on a system that is not proven, and says why', () => {
    const now = Date.UTC(2026, 11, 9, 12);
    const rules = { autoApplyUnknown: true, minScore: 60, autoApplyBoardsUnder: 0, feedMaxAgeDays: 14 };
    const yes = { kind: 'yes' as const, why: '11-50 people, founded 2023' };
    const job = { status: 'new' as const, applyUrl: 'https://jobs.smartrecruiters.com/Acme/743999999', score: 95 };
    expect(whyNotAuto(job, yes, rules, now)).toBe('the form is on SmartRecruiters, where Sobot fills the form and leaves Submit to you');
    expect(whyNotAuto({ ...job, applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/1' }, yes, rules, now)).toBeUndefined();
  });
});

describe('who does what on a form', () => {
  it('Sobot submits on a proven system, fills on one it knows, and leaves every other site to the person', () => {
    expect(applyWay({ applyUrl: 'https://jobs.lever.co/acme/1/apply' })).toBe('auto');
    expect(applyWay({ applyUrl: 'https://jobs.smartrecruiters.com/Acme/743999999' })).toBe('help');
    expect(applyWay({ applyUrl: 'https://acme.recruitee.com/o/engineer/c/new' })).toBe('self');
    expect(applyWay({ applyUrl: 'https://jobs.gem.com/acme/abc' })).toBe('self');
    expect(applyWay({ applyUrl: 'https://acme.wd5.myworkdayjobs.com/en-US/careers/job/1' })).toBe('self');
    expect(applyWay({ applyUrl: undefined })).toBe('self');
    expect(applyWay({ applyUrl: 'https://acme.teamtailor.com/jobs/8848061-engineer' })).toBe('self');
    expect(applyWay({ applyUrl: 'https://acme.jobs.personio.com/job/2919711?language=en' })).toBe('self');
    // The filter on the Jobs page offers the three ways in the tags' own words.
    expect(WAY_CHOICE).toEqual({ auto: 'Sobot applies', help: 'You press Submit', self: 'Apply yourself' });
    expect(WAY_TAG.self.label).toBe('Apply yourself');
  });
});
