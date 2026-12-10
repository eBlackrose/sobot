import { build } from 'esbuild';
import { watch } from 'node:fs';
import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';

const dev = process.argv.includes('--watch');
// SOBOT_OUT: build somewhere else, so the extension loaded from dist/ in your own Chrome does not reload itself.
const out = process.env.SOBOT_OUT || 'dist';

async function buildAll() {
  const built = Date.now();
  // Empty the folder in place: Chrome keeps watching the same loaded folder.
  await mkdir(out, { recursive: true });
  for (const f of await readdir(out)) await rm(`${out}/${f}`, { recursive: true, force: true });
  await cp('static', out, { recursive: true });
  await cp('node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2', `${out}/font.woff2`);
  // Reads the text out of an uploaded resume PDF (runs as a worker of the dashboard page).
  await cp('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', `${out}/pdf.worker.mjs`);

  const common = {
    bundle: true,
    sourcemap: dev ? 'inline' : false,
    minify: false, // keep readable: easier to debug in the page and friendlier to store review
    target: 'chrome120',
    logLevel: 'info',
    outdir: out,
    define: { 'process.env.NODE_ENV': dev ? '"development"' : '"production"', __BUILD__: String(built) },
  };
  await Promise.all([
    // Service worker is an ES module.
    build({ ...common, entryPoints: { background: 'src/background/index.ts' }, format: 'esm' }),
    // Content scripts must be classic scripts.
    build({
      ...common,
      entryPoints: { 'content-autofill': 'src/content/autofill/index.ts', 'content-jobright': 'src/content/jobright.ts', 'content-chatgpt': 'src/content/chatgpt.ts', 'content-sites': 'src/content/sites/index.ts' },
      format: 'iife',
    }),
    // Extension pages.
    build({ ...common, entryPoints: { dashboard: 'src/dashboard/main.tsx', popup: 'src/popup/main.tsx' }, format: 'esm', jsx: 'automatic' }),
  ]);
  // Written last: the loaded extension compares this with its own __BUILD__ and reloads itself.
  await writeFile(`${out}/stamp.json`, JSON.stringify({ built }));
}

if (!dev) await buildAll();
else {
  let timer;
  let running = Promise.resolve();
  const queue = () => {
    clearTimeout(timer);
    timer = setTimeout(() => (running = running.then(buildAll).catch((e) => console.error(e.message))), 150);
  };
  for (const dir of ['src', 'static']) watch(dir, { recursive: true }, queue);
  queue();
  console.log('watching…');
}
