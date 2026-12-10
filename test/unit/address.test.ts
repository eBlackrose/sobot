import { describe, expect, it } from 'vitest';
import { addressProblem, mailDomain, receives } from '../../src/shared/address';

describe('an address before anything is sent to it', () => {
  it('lets an ordinary address through', () => {
    expect(addressProblem('grace@young.io')).toBeUndefined();
    expect(addressProblem(' Grace.Hopper+jobs@mail.young-labs.co.uk ')).toBeUndefined();
    expect(mailDomain(' Grace@Young.IO ')).toBe('young.io');
  });
  it('says what is wrong with one that is not an address', () => {
    expect(addressProblem('')).toMatch(/no address/);
    expect(addressProblem('grace at young.io')).toMatch(/not written like/);
    expect(addressProblem('grace@young')).toMatch(/not written like/);
    expect(addressProblem('grace..hopper@young.io')).toMatch(/not written like/);
    expect(addressProblem('.grace@young.io')).toMatch(/not written like/);
    expect(addressProblem('grace@young.io, ada@young.io')).toMatch(/not written like/);
  });
  it('stops placeholders, misspelt mailboxes and addresses nobody reads', () => {
    expect(addressProblem('grace@example.com')).toMatch(/placeholder/);
    expect(addressProblem('grace@young.example')).toMatch(/placeholder/);
    expect(addressProblem('grace@gmial.com')).toMatch(/gmail\.com/);
    expect(addressProblem('no-reply@young.io')).toMatch(/nobody reads/);
    expect(addressProblem('donotreply@young.io')).toMatch(/nobody reads/);
    // A person whose name starts the same way is a person.
    expect(addressProblem('noreen@young.io')).toBeUndefined();
  });
});

describe('whether a domain takes email', () => {
  const mx = (...data: string[]) => ({ Status: 0, Answer: data.map((d) => ({ type: 15, data: d })) });
  it('says yes when it names a mail server', () => {
    expect(receives(mx('10 aspmx.l.google.com.', '20 alt1.aspmx.l.google.com.'))).toBe('yes');
  });
  it('says no when the domain does not exist or says it takes no email', () => {
    expect(receives({ Status: 3 })).toBe('no');
    expect(receives(mx('0 .'))).toBe('no');
  });
  it('without a mail server it depends on whether the domain exists at all', () => {
    expect(receives({ Status: 0 })).toBe('unknown'); // not asked yet
    expect(receives({ Status: 0 }, { Status: 0 })).toBe('no');
    expect(receives({ Status: 0 }, { Status: 3 })).toBe('no');
    // Email may still go to the domain's own address: not certain, so not stopped.
    expect(receives({ Status: 0 }, { Status: 0, Answer: [{ type: 1, data: '203.0.113.7' }] })).toBe('unknown');
  });
  it('never says no to an answer it cannot read', () => {
    expect(receives(null)).toBe('unknown');
    expect(receives('<html>')).toBe('unknown');
    expect(receives({ Status: 2 })).toBe('unknown'); // the DNS service itself failed
    expect(receives({ Status: 0 }, { Status: 2 })).toBe('unknown');
    // Other records in the answer (an alias) are not mail servers.
    expect(receives({ Status: 0, Answer: [{ type: 5, data: 'young.io.' }] }, null)).toBe('unknown');
  });
});
