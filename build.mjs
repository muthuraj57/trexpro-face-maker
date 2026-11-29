// Builds dist/trexpro-face-maker.html (one self-contained file) and the Node test bundle.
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
  const out = html.replace('<script>/*APP*/</script>', () => `<script>\n${js}\n</script>`);
  fs.mkdirSync(path.join(here, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(here, 'dist/trexpro-face-maker.html'), out);
  console.log(`dist/trexpro-face-maker.html ${(out.length / 1024).toFixed(0)} KB`);
}
