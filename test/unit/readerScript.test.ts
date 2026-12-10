import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * The script that runs on job sites may only look. This builds it the way `build.mjs` does, with everything it pulls in,
 * and fails when the result holds anything that presses, moves, types, asks the site for something or changes the page.
 * It reads the built code, so a helper imported from somewhere else is covered too.
 */
const FORBIDDEN: [string, RegExp][] = [
  ['presses or types', /\.click\s*\(|\.submit\s*\(|requestSubmit|dispatchEvent|\b(Mouse|Keyboard|Pointer|Input|Touch)Event\b|new\s+Event\b|\.focus\s*\(|\.blur\s*\(|\.select\s*\(|execCommand/],
  ['moves the page', /scroll/i],
  ['asks for something', /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|\bimport\s*\(|new\s+Image\b|\.src\s*=(?!=)|\.href\s*=(?!=)/],
  ['changes the page', /(inner|outer)HTML\s*=(?!=)|insertAdjacent|appendChild|insertBefore|replaceChild|removeChild|replaceChildren|replaceWith|\.(remove|append|prepend|before|after)\s*\(|(set|remove|toggle)Attribute|classList|className\s*=(?!=)|\.style\b|\.(value|checked|textContent|innerText|title)\s*=(?!=)|createElement|document\.write|attachShadow/],
  ['goes somewhere', /(?<![.\w])location\s*=(?!=)|location\.(assign|replace|reload)\b|window\.open|\bhistory\b/],
  ['keeps something in the page', /localStorage|sessionStorage|\.cookie\b|indexedDB/],
  ['runs text as code', /\beval\s*\(|new\s+Function\b/],
];

let code = '';
beforeAll(async () => {
  const out = await build({ entryPoints: ['src/content/sites/index.ts'], bundle: true, write: false, format: 'iife', target: 'chrome120', minify: false, logLevel: 'silent' });
  code = out.outputFiles[0].text;
});

describe('the script that reads job sites', () => {
  it('is built into the extension', () => {
    expect(readFileSync('build.mjs', 'utf8')).toContain("'content-sites': 'src/content/sites/index.ts'");
    expect(code.length).toBeGreaterThan(2000);
  });
  for (const [what, re] of FORBIDDEN) {
    it(`never ${what}`, () => {
      const hit = re.exec(code);
      expect(hit && code.slice(Math.max(0, hit.index - 80), hit.index + 80)).toBeNull();
    });
  }
  it('would be caught doing any of it (the check itself is checked)', () => {
    const caught = (line: string) => FORBIDDEN.some(([, re]) => re.test(line));
    for (const line of ['a.click();', 'form.submit()', 'el.dispatchEvent(new Event("input"))', 'window.scrollBy(0, 400)', 'card.scrollIntoView()', 'await fetch(url)', 'new XMLHttpRequest()', 'img.src = url', 'input.value = "x"', 'el.setAttribute("data-seen", "1")', 'el.classList.add("seen")', 'document.body.appendChild(box)', 'node.remove()', 'location.href = next', 'location = next', 'window.open(url)', 'localStorage.setItem("k", "v")']) {
      expect(caught(line), line).toBe(true);
    }
    // What the reader does do is not caught.
    for (const line of ['const url = location.href;', 'c.location = place.slice(0, 160);', 'a.getAttribute("href")', 'doc.querySelectorAll("a[href]")', 'if (x.title === y) return;', 'sent.delete(c.key)']) expect(caught(line), line).toBe(false);
  });
  it('tells only the extension, and only two things: the cards it sees, or that a wall stood in the way', () => {
    expect(code.match(/sendMessage\s*\(/g)).toHaveLength(2);
    expect(code.match(/type:\s*"site\.[a-z]+"/g)?.sort()).toEqual(['type: "site.cards"', 'type: "site.wall"']);
    // Nothing but chrome.runtime of the extension's own interfaces.
    expect([...new Set(code.match(/chrome\.[a-zA-Z]+/g))]).toEqual(['chrome.runtime']);
  });
  it('is not listed in the manifest: it runs only where the person allowed a site', () => {
    const manifest = JSON.parse(readFileSync('static/manifest.json', 'utf8')) as { content_scripts?: { js?: string[] }[]; host_permissions?: string[]; optional_host_permissions?: string[] };
    expect((manifest.content_scripts ?? []).flatMap((c) => c.js ?? [])).not.toContain('content-sites.js');
    for (const host of ['builtin.com', 'hiring.cafe', 'indeed.com', 'glassdoor.com', 'linkedin.com']) expect((manifest.host_permissions ?? []).join(' ')).not.toContain(host);
    expect(manifest.optional_host_permissions).toContain('https://*/*');
  });
});
