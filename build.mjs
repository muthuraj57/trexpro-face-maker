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

if (!testOnly) {
  const res = await esbuild.build({
    entryPoints: [path.join(here, 'src/app.mjs')], bundle: true, platform: 'browser', format: 'iife',
    target: ['safari15', 'chrome100', 'firefox100'], minify: true, write: false, alias, logLevel: 'warning',
    legalComments: 'none',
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
