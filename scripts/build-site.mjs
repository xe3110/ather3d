// Builds the static demo site for GitHub Pages into dist/site/:
//   index.html        examples/browser-demo.html, with its script and favicon paths rewritten
//   browser-demo.js   minified bundle of examples/browser-demo.ts
//   logo.svg          assets/logo.svg
//   .nojekyll         serve files as-is (no Jekyll processing)
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist/site');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

execFileSync(
	path.join(root, 'node_modules/.bin/esbuild'),
	['examples/browser-demo.ts', '--bundle', '--minify', '--format=esm', '--target=es2022', `--outfile=${path.join(out, 'browser-demo.js')}`, '--log-level=warning'],
	{ cwd: root, stdio: 'inherit' },
);

const html = readFileSync(path.join(root, 'examples/browser-demo.html'), 'utf8');
const rewritten = html
	.replace("'../dist/browser-demo.js'", "'./browser-demo.js'")
	.replace('href="../assets/logo.svg"', 'href="./logo.svg"')
	.replace('src="../assets/logo.svg"', 'src="./logo.svg"');
for (const expected of ["'./browser-demo.js'", 'href="./logo.svg"']) {
	if (!rewritten.includes(expected)) throw new Error(`build-site: expected ${expected} in the demo page; did examples/browser-demo.html change?`);
}
writeFileSync(path.join(out, 'index.html'), rewritten);
copyFileSync(path.join(root, 'assets/logo.svg'), path.join(out, 'logo.svg'));
writeFileSync(path.join(out, '.nojekyll'), '');

const size = (f) => `${(readFileSync(path.join(out, f)).length / 1024).toFixed(1)} KB`;
console.log(`built dist/site: index.html (${size('index.html')}), browser-demo.js (${size('browser-demo.js')}), logo.svg (${size('logo.svg')})`);
