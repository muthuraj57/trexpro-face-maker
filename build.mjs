// Builds docs/index.html (one self-contained file, served by GitHub Pages) and the Node test bundle.
import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const alias = { 'watchface-js-src': path.join(here, 'node_modules/watchface-js/src') };
const testOnly = process.argv.includes('--test-only');

await esbuild.build({
  entryPoints: [path.join(here, 'test/test.mjs'), path.join(here, 'test/check-file.mjs')], bundle: true, platform: 'node', format: 'esm',
  outdir: path.join(here, 'dist-test'), outExtension: { '.js': '.mjs' }, alias, logLevel: 'warning',
  external: ['pngjs'],
});

// Fonts embedded in the page (fonts/, SIL OFL 1.1, see fonts/NOTICE.txt). weight = range the file covers.
const FONT_FILES = [
  ['Montserrat', 'Montserrat.woff2', '100 900'],
  ['Poppins', 'Poppins-Regular.woff2', '400'],
  ['Poppins', 'Poppins-Bold.woff2', '700'],
  ['Oswald', 'Oswald.woff2', '200 700'],
  ['Bebas Neue', 'BebasNeue-Regular.woff2', '400'],
  ['Orbitron', 'Orbitron.woff2', '400 900'],
  ['Comfortaa', 'Comfortaa.woff2', '300 700'],
  ['Playfair Display', 'PlayfairDisplay.woff2', '400 900'],
  ['Space Mono', 'SpaceMono-Bold.woff2', '700'],
  ['Pacifico', 'Pacifico-Regular.woff2', '400'],
  ['Lobster', 'Lobster-Regular.woff2', '400'],
  ['Dancing Script', 'DancingScript.woff2', '400 700'],
];

if (!testOnly) {
  const embeddedFonts = FONT_FILES.map(([family, file, weight]) => ({
    family, weight, data: fs.readFileSync(path.join(here, 'fonts', file)).toString('base64'),
  }));
  const res = await esbuild.build({
    entryPoints: [path.join(here, 'src/app.mjs')], bundle: true, platform: 'browser', format: 'iife',
    target: ['safari15', 'chrome100', 'firefox100'], minify: true, write: false, alias, logLevel: 'warning',
    legalComments: 'none',
    define: { __EMBEDDED_FONTS__: JSON.stringify(embeddedFonts) },
  });
  const js = res.outputFiles[0].text.replace(/<\/(script)/gi, '<\\/$1');
  const html = fs.readFileSync(path.join(here, 'src/index.html'), 'utf8');
  if (!html.includes('<script>/*APP*/</script>')) throw new Error('placeholder missing');
  // HEIC decoder (heic-to: libheif compiled to wasm, LGPL-3.0). Embedded as inert text so normal page
  // loads don't parse 3 MB of JS; app.mjs starts it only when a HEIC photo is chosen.
  const heic = fs.readFileSync(path.join(here, 'node_modules/heic-to/dist/iife/heic-to.js'), 'utf8')
    .replace(/<\/(script)/gi, '<\\/$1');
  const heicBlock = `<script type="text/plain" id="heicLib">\n${heic}\n</script>`;
  const out = html.replace('<script>/*APP*/</script>', () => `${heicBlock}\n<script>\n${js}\n</script>`);
  // docs/ is what GitHub Pages serves (Settings → Pages → main branch, /docs folder)
  fs.mkdirSync(path.join(here, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(here, 'docs/index.html'), out);
  fs.writeFileSync(path.join(here, 'docs/.nojekyll'), '');
  console.log(`docs/index.html ${(out.length / 1024).toFixed(0)} KB`);
}
