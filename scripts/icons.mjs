// Draws the Sobot logo (the sobsob.ai smile inside a circle outline) and writes static/icons.
// Run `npm run icons` after changing the drawing, then commit the files.
import { chromium } from 'playwright';
import { writeFile } from 'node:fs/promises';

/** Small sizes get a thicker ring, smile and eyes, or they blur away in the toolbar. */
function svg(size) {
  const [ring, smile, eye, scale] = size <= 16 ? [13, 25, 17, 0.98] : size <= 32 ? [14, 29, 18, 0.82] : [10, 26, 16, 0.84];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192" width="${size}" height="${size}">
  <defs>
    <linearGradient id="g" gradientUnits="userSpaceOnUse" x1="20" y1="30" x2="172" y2="162">
      <stop offset="0" stop-color="#b184ff"/><stop offset=".55" stop-color="#7c2dfa"/><stop offset="1" stop-color="#5a0df0"/>
    </linearGradient>
  </defs>
  <circle cx="96" cy="96" r="${94 - ring / 2}" fill="#fff" stroke="url(#g)" stroke-width="${ring}"/>
  <g transform="translate(96 97) scale(${scale}) translate(-93 -96)" fill="url(#g)">
    <circle cx="60" cy="70" r="${eye}"/><circle cx="137" cy="60" r="${eye}"/>
    <path d="M47 109C58 142 117 142 138 97" fill="none" stroke="url(#g)" stroke-width="${smile}" stroke-linecap="round"/>
  </g>
</svg>
`;
}

const browser = await chromium.launch({ channel: 'chromium' });
const page = await browser.newPage();
for (const size of [16, 32, 48, 128, 192]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block}</style>${svg(size)}`);
  await page.screenshot({ path: `static/icons/icon${size}.png`, omitBackground: true });
}
await browser.close();
await writeFile('static/icons/icon.svg', svg(192));
