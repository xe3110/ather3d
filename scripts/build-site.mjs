// Builds the static demo site for GitHub Pages into dist/site/:
//   index.html                  the showcase: examples/browser-demo.html, with its script and logo paths rewritten
//   primitives/index.html       lines, points and sprites (examples/primitives-demo.ts)
//   rendering/index.html        fog, clipping, tone mapping, render targets, post-processing, WebXR (examples/rendering-demo.ts)
//   device-test/index.html      the GPU check in any browser (examples/device-test.html), with its own device-test.js
//   animation/<id>/index.html   one page per animation route (the ids in examples/animation-demos.ts)
//   404.html                    any other path: finds the site's base itself, so /animation/<unknown>/ says so
//   browser-demo.js             minified bundle of examples/demo-site.ts
//   logo.svg                    assets/logo.svg
//   .nojekyll                   serve files as-is (no Jekyll processing)
// Every page but device-test/ loads the same script, which reads the route from the path.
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
	['browser-demo=examples/demo-site.ts', 'device-test/device-test=examples/device-test.ts', '--bundle', '--minify', '--format=esm', '--target=es2022', `--outdir=${out}`, '--log-level=warning'],
	{ cwd: root, stdio: 'inherit' },
);

const routes = [...readFileSync(path.join(root, 'examples/animation-demos.ts'), 'utf8').matchAll(/\{ id: '([a-z-]+)', title: '([^']+)'/g)].map((m) => ({ id: m[1], title: m[2] }));
if (routes.length === 0) throw new Error('build-site: found no routes in examples/animation-demos.ts; did ANIMATION_DEMOS change shape?');

const html = readFileSync(path.join(root, 'examples/browser-demo.html'), 'utf8');
const expect = (text, needle) => {
	if (!text.includes(needle)) throw new Error(`build-site: expected ${needle} in the demo page; did examples/browser-demo.html change?`);
	return text;
};
/** The page with its paths `prefix`-relative, and the path routing turned on. */
const page = (prefix) =>
	expect(expect(expect(html, "'../dist/browser-demo.js'"), 'href="../assets/logo.svg"'), '<html lang="en">')
		.replace("'../dist/browser-demo.js'", `'${prefix}browser-demo.js'`)
		.replace('href="../assets/logo.svg"', `href="${prefix}logo.svg"`)
		.replace('src="../assets/logo.svg"', `src="${prefix}logo.svg"`)
		.replace('<html lang="en">', '<html lang="en" data-routes="path">');

writeFileSync(path.join(out, 'index.html'), page('./'));
const primitives = readFileSync(path.join(root, 'examples/primitives-demo.ts'), 'utf8').match(/id: '(primitives)',\s*title: '([^']+)'/);
if (!primitives) throw new Error('build-site: found no PRIMITIVES_DEMO in examples/primitives-demo.ts; did it change shape?');
mkdirSync(path.join(out, 'primitives'), { recursive: true });
writeFileSync(path.join(out, 'primitives', 'index.html'), page('../').replace(/<title>[^<]*<\/title>/, `<title>ather3d — ${primitives[2].replace("&", "&amp;")}</title>`));
const rendering = readFileSync(path.join(root, 'examples/rendering-demo.ts'), 'utf8').match(/id: '(rendering)',\s*title: '([^']+)'/);
if (!rendering) throw new Error('build-site: found no RENDERING_DEMO in examples/rendering-demo.ts; did it change shape?');
mkdirSync(path.join(out, 'rendering'), { recursive: true });
writeFileSync(path.join(out, 'rendering', 'index.html'), page('../').replace(/<title>[^<]*<\/title>/, `<title>ather3d — ${rendering[2].replace("&", "&amp;")}</title>`));
for (const { id, title } of routes) {
	mkdirSync(path.join(out, 'animation', id), { recursive: true });
	writeFileSync(path.join(out, 'animation', id, 'index.html'), page('../../').replace(/<title>[^<]*<\/title>/, `<title>ather3d — ${title}</title>`));
}
const deviceTest = readFileSync(path.join(root, 'examples/device-test.html'), 'utf8');
writeFileSync(
	path.join(out, 'device-test', 'index.html'),
	[['"../dist/device-test.js"', '"./device-test.js"'], ['href="../assets/logo.svg"', 'href="../logo.svg"'], ['src="../assets/logo.svg"', 'src="../logo.svg"'], ['href="./browser-demo.html"', 'href="../"']].reduce((s, [a, b]) => {
		if (!s.includes(a)) throw new Error(`build-site: expected ${a} in examples/device-test.html; did it change?`);
		return s.replace(a, b);
	}, deviceTest),
);
// GitHub Pages answers any other path with 404.html, at that path, so its relative links would break: it finds
// the base (everything before /animation/, /primitives/ or /rendering/, or the site's first folder) and loads the script and logo from there.
const notFound = page('./')
	.replace("import { startDemo } from './browser-demo.js';", "const parts = location.pathname.split('/'); const at = Math.max(parts.lastIndexOf('animation'), parts.lastIndexOf('primitives'), parts.lastIndexOf('rendering')); const base = (at > 0 ? parts.slice(0, at) : parts.slice(0, 2)).join('/') + '/';\n    for (const el of document.querySelectorAll('[data-logo]')) el.setAttribute(el.tagName === 'LINK' ? 'href' : 'src', base + 'logo.svg');\n    const { startDemo } = await import(base + 'browser-demo.js');")
	.replace('href="./logo.svg"', 'href="./logo.svg" data-logo')
	.replace('src="./logo.svg"', 'src="./logo.svg" data-logo');
expect(notFound, 'await import(base');
writeFileSync(path.join(out, '404.html'), notFound);
copyFileSync(path.join(root, 'assets/logo.svg'), path.join(out, 'logo.svg'));
writeFileSync(path.join(out, '.nojekyll'), '');

const size = (f) => `${(readFileSync(path.join(out, f)).length / 1024).toFixed(1)} KB`;
console.log(`built dist/site: index.html (${size('index.html')}), primitives/, rendering/, device-test/ (${size('device-test/device-test.js')}), ${routes.length} animation routes (${routes.map((r) => `animation/${r.id}/`).join(', ')}), 404.html, browser-demo.js (${size('browser-demo.js')}), logo.svg (${size('logo.svg')})`);
