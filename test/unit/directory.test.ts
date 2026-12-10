import { describe, expect, it } from 'vitest';
import { applyUrlFor } from '../../src/shared/ats';
import { listUrl } from '../../src/shared/boards';
import { DIRECTORY, REPOSTERS, betterName, boardsFromCsv, directoryBoard, directoryDue, directoryError, isReposter, parseCsv, switchBoard, tokenOk } from '../../src/shared/directory';
import type { Board } from '../../src/shared/types';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 8, 15);
const tokens = (rows: { token: string }[]) => rows.map((r) => r.token);
const board = (p: Partial<Board>): Board => ({ id: 'ashby:acme', ats: 'ashby', token: 'acme', name: 'Acme', origin: 'directory', tier: 'cold', ids: ['1', '2'], gone1: [], todo: [], fails: 0, ...p });

describe('reading CSV text', () => {
  it('splits lines and fields', () => {
    expect(parseCsv('name,slug,url\nAcme,acme,https://jobs.ashbyhq.com/acme\n')).toEqual([
      ['name', 'slug', 'url'],
      ['Acme', 'acme', 'https://jobs.ashbyhq.com/acme'],
    ]);
  });
  it('keeps a comma inside a quoted name', () => {
    expect(parseCsv('"Acme, Inc.",acme,https://jobs.ashbyhq.com/acme\n"80,000 Days",80000days,x\n')).toEqual([
      ['Acme, Inc.', 'acme', 'https://jobs.ashbyhq.com/acme'],
      ['80,000 Days', '80000days', 'x'],
    ]);
  });
  it('reads a doubled quote as one quote', () => {
    expect(parseCsv('"The ""Young"" Co",youngco,x\n')).toEqual([['The "Young" Co', 'youngco', 'x']]);
    expect(parseCsv('"""Acme""",acme\n')).toEqual([['"Acme"', 'acme']]);
  });
  it('keeps a line break inside quotes in the field', () => {
    expect(parseCsv('"Young\nCo",youngco\r\n"Ada\r\nLabs",adalabs\r\n')).toEqual([
      ['Young\nCo', 'youngco'],
      ['Ada\r\nLabs', 'adalabs'],
    ]);
  });
  it('reads CRLF line ends without leaving a stray character', () => {
    expect(parseCsv('name,slug\r\nAcme,acme\r\nYoung Co,youngco\r\n')).toEqual([
      ['name', 'slug'],
      ['Acme', 'acme'],
      ['Young Co', 'youngco'],
    ]);
  });
  it('does not make a row of an empty line, at the end or in the middle', () => {
    expect(parseCsv('a,b\n\n')).toEqual([['a', 'b']]);
    expect(parseCsv('a,b\r\n\r\n\r\n')).toEqual([['a', 'b']]);
    expect(parseCsv('a,b\n\nc,d\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(parseCsv('')).toEqual([]);
  });
  it('keeps the last line when the file does not end with a line break', () => {
    expect(parseCsv('a,b\nc,d')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });
  it('keeps empty fields in their place', () => {
    expect(parseCsv('a,,c\n,b,\n"",x\n')).toEqual([
      ['a', '', 'c'],
      ['', 'b', ''],
      ['', 'x'],
    ]);
  });
  it('drops a byte order mark at the start', () => {
    expect(parseCsv('\ufeffname,slug\n')).toEqual([['name', 'slug']]);
  });
});

describe('which board names may go into an address', () => {
  it('takes the names the sites use', () => {
    for (const t of ['acme', 'acme2', '80000days', 'young-co', 'young_co', 'YoungCo', 'young.example']) {
      expect(tokenOk('greenhouse', t), t).toBe(true);
      expect(tokenOk('lever', t), t).toBe(true);
      expect(tokenOk('ashby', t), t).toBe(true);
    }
  });
  it('lets an Ashby name hold spaces and signs, because Ashby uses the company name as typed', () => {
    for (const t of ['young co', 'Young Co', 'ada labs pty ltd', 'p-1 ai', 'Ada & Grace', "Grace's Works", 'Café Ada']) {
      expect(tokenOk('ashby', t), t).toBe(true);
      // The other sites put the name into apply addresses as it is.
      expect(tokenOk('greenhouse', t), t).toBe(false);
      expect(tokenOk('lever', t), t).toBe(false);
    }
  });
  it('refuses a name that would change the address', () => {
    for (const t of ['', 'acme/jobs', '/acme', 'acme?x=1', 'acme#top', 'acme\\jobs', ' acme', 'acme ', '\tacme', 'acme\n', 'young\nco', 'young%20co', 'acme%2Fjobs', '.', '..', '../v1', '-acme', 'a'.repeat(101), 'acme\u202eco']) {
      expect(tokenOk('ashby', t), JSON.stringify(t)).toBe(false);
      expect(tokenOk('greenhouse', t), JSON.stringify(t)).toBe(false);
      expect(tokenOk('lever', t), JSON.stringify(t)).toBe(false);
    }
    expect(tokenOk('ashby', 'a'.repeat(100))).toBe(true);
  });
  it('takes a Lever name with an ampersand, and no other sign that means something in an address', () => {
    expect(tokenOk('lever', 'ada&grace')).toBe(true);
    for (const t of ['ada+grace', 'ada@grace', 'ada:grace', 'ada=grace', 'ada;grace', 'ada,grace', '&ada']) expect(tokenOk('lever', t), t).toBe(false);
  });
  it('refuses a name that cannot be written into an address, or that hides a line break', () => {
    // Half of a character pair: building the address would throw.
    expect(() => encodeURIComponent('acme\ud83d')).toThrow();
    for (const t of ['acme\ud83d', '\ude80acme', 'young\ud83dco', 'young\u2028co', 'young\u2029co', 'young\u200bco']) {
      for (const ats of ['ashby', 'greenhouse', 'lever'] as const) expect(tokenOk(ats, t), `${ats} ${JSON.stringify(t)}`).toBe(false);
    }
  });
  it('takes only names that stay one part of the address they are put into', () => {
    for (const token of ['acme', 'Young Co', 'young.example', 'a..b', 'Ada & Grace', "Grace's Works", 'Café Ada', 'ada@grace', 'ada;grace=1', 'ada+grace', 'Ada 🚀 Labs']) {
      expect(tokenOk('ashby', token), token).toBe(true);
      const u = new URL(listUrl({ ats: 'ashby', token }));
      expect(u.host).toBe('api.ashbyhq.com');
      expect(u.pathname.split('/').map(decodeURIComponent)).toEqual(['', 'posting-api', 'job-board', token]);
      expect(u.search).toBe('?includeCompensation=true');
    }
    // Lever apply addresses get the name as it is.
    for (const token of ['acme', 'YoungCo', 'young-co', 'young_co', 'young.example', 'a..b', 'ada&grace']) {
      expect(tokenOk('lever', token), token).toBe(true);
      const u = new URL(applyUrlFor('lever', token, '77'));
      expect(u.host).toBe('jobs.lever.co');
      expect(u.pathname).toBe(`/${token}/77/apply`);
      expect(u.search + u.hash).toBe('');
    }
  });
});

describe('boards named in a public list', () => {
  it('reads the company name and the board name under the header', () => {
    const csv = 'name,slug,url\nAcme,acme,https://jobs.ashbyhq.com/acme\n"Young Co, Inc.",youngco,https://jobs.ashbyhq.com/youngco\n';
    expect(boardsFromCsv('ashby', csv)).toEqual([
      { ats: 'ashby', token: 'acme', name: 'Acme' },
      { ats: 'ashby', token: 'youngco', name: 'Young Co, Inc.' },
    ]);
  });
  it('reads a file with CRLF line ends, a doubled quote and empty lines at the end', () => {
    const csv = 'name,slug,url\r\n"The ""Young"" Co",youngco,https://boards.greenhouse.io/youngco\r\nAcme,acme,https://boards.greenhouse.io/acme\r\n\r\n';
    expect(boardsFromCsv('greenhouse', csv)).toEqual([
      { ats: 'greenhouse', token: 'youngco', name: 'The "Young" Co' },
      { ats: 'greenhouse', token: 'acme', name: 'Acme' },
    ]);
  });
  it('finds the columns by their names, whatever their order', () => {
    expect(boardsFromCsv('greenhouse', '\ufeffSlug,URL,Name\nacme,https://boards.greenhouse.io/acme,Acme\n')).toEqual([{ ats: 'greenhouse', token: 'acme', name: 'Acme' }]);
  });
  it('reads nothing from a file without the header: the board name column cannot be guessed', () => {
    expect(boardsFromCsv('ashby', 'Acme,acme,https://jobs.ashbyhq.com/acme\nYoung Co,youngco,https://jobs.ashbyhq.com/youngco\n')).toEqual([]);
    expect(boardsFromCsv('ashby', 'company,website\nAcme,acme\n')).toEqual([]);
    expect(boardsFromCsv('ashby', '<!DOCTYPE html>\n<html><head><title>503 Service Unavailable</title></head></html>\n')).toEqual([]);
    expect(boardsFromCsv('ashby', '')).toEqual([]);
  });
  it('keeps capitals and dots in an Ashby name and decodes escapes', () => {
    const csv = 'name,slug,url\nYoung Co,young%20co,https://jobs.ashbyhq.com/young%20co\nAda Labs,ada labs,https://jobs.ashbyhq.com/Ada%20Labs\nGraceWorks,GraceWorks,x\nYoung,young.example,x\n';
    expect(tokens(boardsFromCsv('ashby', csv))).toEqual(['young co', 'ada labs', 'GraceWorks', 'young.example']);
    // Greenhouse has no such names: the same rows are not boards there.
    expect(tokens(boardsFromCsv('greenhouse', csv))).toEqual(['GraceWorks', 'young.example']);
  });
  it('keeps the spelling of a Lever name', () => {
    const [b] = boardsFromCsv('lever', 'name,slug,url\nYoung Co,YoungCo,https://jobs.lever.co/YoungCo\n');
    expect(b).toEqual({ ats: 'lever', token: 'YoungCo', name: 'Young Co' });
    expect('eu' in b).toBe(false);
  });
  it('keeps a Lever name with an ampersand', () => {
    expect(boardsFromCsv('lever', 'name,slug,url\nAda & Grace,ada&grace,https://jobs.lever.co/ada&grace\n')).toEqual([{ ats: 'lever', token: 'ada&grace', name: 'Ada & Grace' }]);
  });
  it('reads a Lever row whose board name is a whole EU address', () => {
    const csv = 'name,slug,url\nAcme,https://jobs.eu.lever.co/AcmeEU,https://jobs.eu.lever.co/AcmeEU\nYoung Co,https://jobs.lever.co/youngco/,x\n';
    expect(boardsFromCsv('lever', csv)).toEqual([
      { ats: 'lever', token: 'AcmeEU', name: 'Acme', eu: true },
      { ats: 'lever', token: 'youngco', name: 'Young Co' },
    ]);
  });
  it('takes a whole address only from Lever and only for Lever', () => {
    const csv = 'name,slug,url\nAcme,https://jobs.eu.lever.co/acme,x\nYoung Co,https://example.com/youngco,x\nAda,https://jobs.eu.lever.co/ada/jobs,x\nGrace,http://jobs.eu.lever.co/grace,x\n';
    expect(tokens(boardsFromCsv('lever', csv))).toEqual(['acme']);
    expect(boardsFromCsv('ashby', csv)).toEqual([]);
    expect(boardsFromCsv('greenhouse', csv)).toEqual([]);
  });
  it('drops rows whose board name has the wrong shape', () => {
    const csv = ['name,slug,url', 'Good,acme,x', 'Slash,acme/jobs,x', 'Encoded slash,acme%2Fjobs,x', 'Question,acme?x=1,x', 'Hash,acme#top,x', 'Space first,%20acme,x', 'Space last,"acme ",x', 'Up,..,x', 'Broken escape,100%,x', 'Twice encoded,young%2520co,x', `Long,${'a'.repeat(101)},x`, 'Empty,,x', 'Short row', 'Also good,young co,x'].join('\n');
    expect(tokens(boardsFromCsv('ashby', csv))).toEqual(['acme', 'young co']);
  });
  it('drops a repeat of a board, also under another spelling', () => {
    const csv = 'name,slug,url\nAcme,acme,x\nAcme again,acme,x\nACME,Acme,x\nYoung Co,young%20co,x\nYoung,Young Co,x\nAda,ada,x\n';
    expect(boardsFromCsv('ashby', csv)).toEqual([
      { ats: 'ashby', token: 'acme', name: 'Acme' },
      { ats: 'ashby', token: 'young co', name: 'Young Co' },
      { ats: 'ashby', token: 'ada', name: 'Ada' },
    ]);
    // A Lever board listed once on each host is one board: the first row wins.
    expect(boardsFromCsv('lever', 'name,slug,url\nAcme,acme,x\nAcme EU,https://jobs.eu.lever.co/Acme,x\n')).toEqual([{ ats: 'lever', token: 'acme', name: 'Acme' }]);
  });
  it('calls a board by its board name when the list has no company name, and tidies the name', () => {
    const csv = 'name,slug,url\n,acme,x\n"  Young\n  Co  ",youngco,x\n';
    expect(boardsFromCsv('greenhouse', csv)).toEqual([
      { ats: 'greenhouse', token: 'acme', name: 'acme' },
      { ats: 'greenhouse', token: 'youngco', name: 'Young Co' },
    ]);
    expect(boardsFromCsv('greenhouse', `name,slug\n${'Acme '.repeat(100)},acme\n`)[0].name.length).toBeLessThanOrEqual(120);
  });
  it('takes a Teamtailor or Personio board by the name its host starts with, and drops a company listed by its own address', () => {
    const csv = 'name,slug,url\nAcme Bikes,acmebikes,https://acmebikes.teamtailor.com\nOwn Site Co,https://jobs.example.com,https://jobs.example.com\nDotted,acme.bikes,x\n';
    expect(boardsFromCsv('teamtailor', csv)).toEqual([{ ats: 'teamtailor', token: 'acmebikes', name: 'Acme Bikes' }]);
    expect(boardsFromCsv('personio', 'name,slug,url\nYoung Co,young-co,https://young-co.jobs.personio.com\nBad,young_co,x\n')).toEqual([{ ats: 'personio', token: 'young-co', name: 'Young Co' }]);
  });
  it('asks for the lists by site', () => {
    expect(DIRECTORY.sites.map(DIRECTORY.csv)).toEqual(['https://storage.stapply.ai/jobs/v1/greenhouse/companies.csv', 'https://storage.stapply.ai/jobs/v1/ashby/companies.csv', 'https://storage.stapply.ai/jobs/v1/lever/companies.csv', 'https://storage.stapply.ai/jobs/v1/smartrecruiters/companies.csv', 'https://storage.stapply.ai/jobs/v1/recruitee/companies.csv', 'https://storage.stapply.ai/jobs/v1/gem/companies.csv', 'https://storage.stapply.ai/jobs/v1/rippling/companies.csv', 'https://storage.stapply.ai/jobs/v1/teamtailor/companies.csv', 'https://storage.stapply.ai/jobs/v1/personio/companies.csv']);
  });
});

describe('boards that repost other employers\' jobs', () => {
  it('knows them by site and name, in any spelling', () => {
    expect(isReposter('lever', 'jobgether')).toBe(true);
    expect(isReposter('lever', 'Jobgether')).toBe(true);
    for (const t of ['clera', 'bjakcareer', 'doit', 'actcareers', 'DoIt']) expect(isReposter('ashby', t), t).toBe(true);
    for (const [ats, names] of Object.entries(REPOSTERS)) for (const t of names) expect(isReposter(ats as Board['ats'], t), t).toBe(true);
  });
  it('does not take another board for one', () => {
    expect(isReposter('greenhouse', 'jobgether')).toBe(false);
    expect(isReposter('ashby', 'jobgether')).toBe(false);
    expect(isReposter('lever', 'clera')).toBe(false);
    expect(isReposter('lever', 'jobgether2')).toBe(false);
    expect(isReposter('ashby', 'acme')).toBe(false);
    expect(isReposter('workable', 'acme')).toBe(false);
  });
});

describe('what a row of the list becomes', () => {
  it('starts a board as never read and due now', () => {
    expect(directoryBoard({ ats: 'lever', token: 'YoungCo', name: 'Young Co' }, NOW)).toEqual({ id: 'lever:youngco', ats: 'lever', token: 'YoungCo', name: 'Young Co', origin: 'directory', tier: 'new', dueAt: NOW, ids: [], gone1: [], todo: [], fails: 0 });
    expect(directoryBoard({ ats: 'lever', token: 'AcmeEU', name: 'Acme', eu: true }, NOW)).toMatchObject({ id: 'lever:acmeeu', eu: true, tier: 'new', dueAt: NOW });
    expect(directoryBoard({ ats: 'ashby', token: 'Young Co', name: 'Young Co' }, NOW).id).toBe('ashby:young co');
  });
  it('parks a reposter without a time to read it', () => {
    const b = directoryBoard({ ats: 'lever', token: 'jobgether', name: 'Jobgether' }, NOW);
    expect(b).toMatchObject({ id: 'lever:jobgether', origin: 'directory', tier: 'parked', why: 'reposts' });
    // The schedule only holds boards with a time, so the key itself must be missing.
    expect('dueAt' in b).toBe(false);
    expect(directoryBoard({ ats: 'ashby', token: 'Clera', name: 'Clera' }, NOW)).toMatchObject({ tier: 'parked', why: 'reposts' });
    expect(directoryBoard({ ats: 'greenhouse', token: 'jobgether', name: 'Jobgether' }, NOW)).toMatchObject({ tier: 'new', dueAt: NOW });
  });
  it('gives a board added while the list switch is off no time, until the switch is turned on', () => {
    const b = directoryBoard({ ats: 'greenhouse', token: 'acme', name: 'Acme' }, NOW, false);
    expect(b).toMatchObject({ id: 'greenhouse:acme', origin: 'directory', tier: 'new' });
    // With a time it would be read although the person switched the list off.
    expect('dueAt' in b).toBe(false);
    expect(switchBoard(b, true, NOW + HOUR)).toEqual({ ...b, dueAt: NOW + HOUR });
    expect('dueAt' in directoryBoard({ ats: 'lever', token: 'jobgether', name: 'Jobgether' }, NOW, false)).toBe(false);
  });
  it('gives a known board the company name only while it is still called by its board name', () => {
    const learned = board({ origin: 'learned', name: 'acme', tier: 'hot', dueAt: NOW + HOUR, matchAt: NOW - DAY });
    expect(betterName(learned, 'Acme, Inc.')).toEqual({ ...learned, name: 'Acme, Inc.' });
    expect(betterName(board({ name: 'Acme Robotics' }), 'Acme, Inc.')).toBeUndefined();
    expect(betterName(learned, 'acme')).toBeUndefined();
    expect(betterName(undefined, 'Acme')).toBeUndefined();
  });
});

describe('the list switch', () => {
  it('on: gives a list board without a time one, and leaves a board that has one', () => {
    expect(switchBoard(board({ tier: 'cold' }), true, NOW)).toEqual(board({ tier: 'cold', dueAt: NOW }));
    expect(switchBoard(board({ tier: 'new' }), true, NOW)).toMatchObject({ tier: 'new', dueAt: NOW });
    expect(switchBoard(board({ tier: 'parked', why: 'large' }), true, NOW)).toMatchObject({ dueAt: NOW });
    expect(switchBoard(board({ tier: 'warm', dueAt: NOW + HOUR }), true, NOW)).toBeUndefined();
  });
  it('on: does not wake a board that is switched off or parked for reposting', () => {
    expect(switchBoard(board({ tier: 'off', why: 'gone' }), true, NOW)).toBeUndefined();
    expect(switchBoard(board({ tier: 'off', why: 'stopped' }), true, NOW)).toBeUndefined();
    expect(switchBoard(board({ tier: 'parked', why: 'reposts' }), true, NOW)).toBeUndefined();
  });
  it('off: takes the time away, so the board is not read', () => {
    const next = switchBoard(board({ tier: 'warm', dueAt: NOW + HOUR, fit: 2 }), false, NOW);
    expect(next).toEqual(board({ tier: 'warm', fit: 2 }));
    expect('dueAt' in next!).toBe(false);
    expect(switchBoard(board({ tier: 'cold' }), false, NOW)).toBeUndefined();
  });
  it('off: keeps reading a list board that a profile follows', () => {
    expect(switchBoard(board({ tier: 'hot', pinned: true, dueAt: NOW + HOUR }), false, NOW)).toBeUndefined();
  });
  it('never touches a board that did not come from the list', () => {
    for (const origin of ['pin', 'learned'] as const) {
      expect(switchBoard(board({ origin, tier: 'warm', dueAt: NOW + HOUR }), false, NOW)).toBeUndefined();
      expect(switchBoard(board({ origin, tier: 'cold' }), true, NOW)).toBeUndefined();
    }
  });
});

describe('when the lists are downloaded', () => {
  it('at once when they never were, then once a week', () => {
    expect(directoryDue(undefined, undefined, NOW)).toBe(true);
    expect(directoryDue(NOW - 6 * DAY, NOW - 6 * DAY, NOW)).toBe(false);
    expect(directoryDue(NOW - 7 * DAY, NOW - 7 * DAY, NOW)).toBe(true);
  });
  it('a day after a try that failed, not sooner', () => {
    expect(directoryDue(undefined, NOW - HOUR, NOW)).toBe(false);
    expect(directoryDue(undefined, NOW - DAY, NOW)).toBe(true);
    expect(directoryDue(NOW - 30 * DAY, NOW - 23 * HOUR, NOW)).toBe(false);
    expect(directoryDue(NOW - 30 * DAY, NOW - 25 * HOUR, NOW)).toBe(true);
  });
  it('says what went wrong and what happens next', () => {
    expect(directoryError(503)).toBe('Could not download the list of company boards (storage.stapply.ai answered 503). Sobot tries again tomorrow; your followed companies are not affected.');
    expect(directoryError()).toContain('storage.stapply.ai did not answer');
    expect(directoryError(200)).toContain('not the list');
    expect(directoryError(200)).toContain('Sobot tries again tomorrow');
  });
});
