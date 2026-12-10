import { describe, expect, it } from 'vitest';
import { xmlAll, xmlOne, xmlValue } from '../../src/shared/xml';

describe('the small XML reader', () => {
  it('gives the text of a tag: CDATA as it is, entities undone once', () => {
    expect(xmlValue('  Ada &amp; Grace  ')).toBe('Ada & Grace');
    expect(xmlValue('<![CDATA[ <p>5 &amp; 6</p> ]]>')).toBe('<p>5 &amp; 6</p>');
    expect(xmlValue('&lt;p&gt;What you&#039;ll do &#8211; &#x2713;&lt;/p&gt;')).toBe("<p>What you'll do – ✓</p>");
    // Undone once: text that spoke about an entity keeps it.
    expect(xmlValue('&amp;lt;b&amp;gt;')).toBe('&lt;b&gt;');
    // A number that is no sign stays as written, and nothing throws.
    expect(xmlValue('a &#9999999; b &#xD800; c')).toBe('a &#9999999; b &#xD800; c');
  });

  it('finds every block of a name, and not a tag whose name only starts the same', () => {
    const xml = '<jobs><office>Berlin</office><offices><office>Munich &amp; more</office></offices><office lang="en"> Remote </office><office/></jobs>';
    expect(xmlAll(xml, 'office')).toEqual(['Berlin', 'Munich &amp; more', ' Remote ']);
    expect(xmlAll(xml, 'offices')).toEqual(['<office>Munich &amp; more</office>']);
    expect(xmlAll(xml, 'desk')).toEqual([]);
    // A name with a colon or a dot is a name, not a pattern.
    expect(xmlAll('<tt:name>Austin</tt:name><ttxname>no</ttxname><a.b>x</a.b><aXb>y</aXb>', 'tt:name')).toEqual(['Austin']);
    expect(xmlAll('<a.b>x</a.b><aXb>y</aXb>', 'a.b')).toEqual(['x']);
  });

  it('gives the first tag of a name as text, and nothing for none or an empty one', () => {
    expect(xmlOne('<a><title>First &amp; best</title><title>Second</title></a>', 'title')).toBe('First & best');
    expect(xmlOne('<a><title>  </title></a>', 'title')).toBeUndefined();
    expect(xmlOne('<a><title/></a>', 'title')).toBeUndefined();
    expect(xmlOne('<a></a>', 'title')).toBeUndefined();
  });
});
