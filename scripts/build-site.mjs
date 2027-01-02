// Builds the static demo site for GitHub Pages into dist/site/:
//   index.html                  the showcase: examples/browser-demo.html, with its script and logo paths rewritten
//   nature/index.html           a photographed meadow with plants and animals (examples/nature-demo.ts)
//   shapes/index.html           basic shapes and controls (examples/shapes-demo.ts)
//   large-scenes/index.html     batching and levels of detail (examples/large-demo.ts)
//   primitives/index.html       lines, points and sprites (examples/primitives-demo.ts)
//   rendering/index.html        fog, clipping, tone mapping, render targets, post-processing, WebXR (examples/rendering-demo.ts)
//   file-formats/index.html     files of other programs, the visitor's own too, opened and saved (examples/formats-demo.ts)
//   particles/index.html        fire, snow on the GPU, piles and bounces (examples/particles-demo.ts)
//   letters/index.html          solid letters, extrusions and tubes (examples/letters-demo.ts)
//   splats/index.html           Gaussian splats (examples/splats-demo.ts)
//   world/index.html            physics, sound, paths, inverse kinematics, baked light, compute shaders (examples/world-demo.ts)
//   effects/index.html          haze, lens flares, a 3D texture, stencils and a panel in the scene (examples/effects-demo.ts)
//   editor/index.html           the visual editor (examples/editor-demo.ts)
//   device-test/index.html      the GPU check in any browser (examples/device-test.html), with its own device-test.js
//   animation/<id>/index.html   one page per animation route (the ids in examples/routes.ts)
//   404.html                    any other path: finds the site's base itself, so /animation/<unknown>/ says so
//   browser-demo.js             minified bundle of examples/demo-site.ts
//   physics-worker.js           the worker of the world route's heap (examples/physics-worker.ts)
//   chunk-….js                  the code of each route, loaded when it is opened
//   assets/                     the photographs, people, plants and animals of assets/, each loaded by the routes that show it
//   logo.svg                    assets/logo.svg
//   llms.txt, llms-full.txt, *.md  the guides for coding agents, and the documents they link to
//   .nojekyll                   serve files as-is (no Jekyll processing)
// Every page but device-test/ loads the same script, which reads the route from the path.
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist/site');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

execFileSync(
	path.join(root, 'node_modules/.bin/esbuild'),
	['browser-demo=examples/demo-site.ts', 'device-test/device-test=examples/device-test.ts', 'physics-worker=examples/physics-worker.ts', '--bundle', '--minify', '--splitting', '--format=esm', '--target=es2022', `--outdir=${out}`, '--log-level=warning'],
	{ cwd: root, stdio: 'inherit' },
);

const table = readFileSync(path.join(root, 'examples/routes.ts'), 'utf8');
const routes = [...table.matchAll(/\{ id: '([a-z-]+)', title: '([^']+)'/g)].map((m) => ({ id: m[1], title: m[2] }));
if (routes.length === 0) throw new Error('build-site: found no routes in examples/routes.ts; did ANIMATION_DEMOS change shape?');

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
		.replace('</title>', `</title>\n  <link rel="describedby" type="text/markdown" href="${prefix}llms.txt">`)
		.replace('<html lang="en">', '<html lang="en" data-routes="path">');

writeFileSync(path.join(out, 'index.html'), page('./'));
const TOP = ['nature', 'primitives', 'shapes', 'large-scenes', 'rendering', 'file-formats', 'particles', 'letters', 'splats', 'world', 'effects', 'editor'];
for (const id of TOP) {
	const title = table.match(new RegExp(`id: '${id}',\\s*title: '([^']+)'`))?.[1];
	if (!title) throw new Error(`build-site: found no route ${id} in examples/routes.ts; did it change shape?`);
	mkdirSync(path.join(out, id), { recursive: true });
	writeFileSync(path.join(out, id, 'index.html'), page('../').replace(/<title>[^<]*<\/title>/, `<title>ather3d — ${title.replace('&', '&amp;')}</title>`));
}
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
// the base (everything before /animation/ or one of TOP, or the site's first folder) and loads the script and logo from there.
const notFound = page('./')
	.replace("import { startDemo } from './browser-demo.js';", "const parts = location.pathname.split('/'); const at = Math.max(...[" + ['animation', ...TOP].map((d) => `'${d}'`).join() + "].map((d) => parts.lastIndexOf(d))); const base = (at > 0 ? parts.slice(0, at) : parts.slice(0, 2)).join('/') + '/';\n    for (const el of document.querySelectorAll('[data-logo]')) el.setAttribute(el.tagName === 'LINK' ? 'href' : 'src', base + 'logo.svg');\n    const { startDemo } = await import(base + 'browser-demo.js');")
	.replace('href="./logo.svg"', 'href="./logo.svg" data-logo')
	.replace('src="./logo.svg"', 'src="./logo.svg" data-logo');
expect(notFound, 'await import(base');
writeFileSync(path.join(out, '404.html'), notFound);
copyFileSync(path.join(root, 'assets/logo.svg'), path.join(out, 'logo.svg'));
for (const dir of ['people', 'places', 'nature']) cpSync(path.join(root, 'assets', dir), path.join(out, 'assets', dir), { recursive: true });
for (const f of ['llms.txt', 'llms-full.txt', ...new Set([...readFileSync(path.join(root, 'llms.txt'), 'utf8').matchAll(/\]\((?!https?:)([^)#]+)\)/g)].map((m) => m[1]))]) {
	mkdirSync(path.dirname(path.join(out, f)), { recursive: true });
	copyFileSync(path.join(root, f), path.join(out, f));
}
writeFileSync(path.join(out, '.nojekyll'), '');

const size = (f) => `${(readFileSync(path.join(out, f)).length / 1024).toFixed(1)} KB`;
const chunks = readdirSync(out).filter((f) => /^(?!browser-demo|physics-worker).*\.js$/.test(f));
console.log(`built dist/site: index.html (${size('index.html')}), ${TOP.map((d) => `${d}/`).join(', ')}, device-test/ (${size('device-test/device-test.js')}), ${routes.length} animation routes (${routes.map((r) => `animation/${r.id}/`).join(', ')}), 404.html, browser-demo.js (${size('browser-demo.js')}) and ${chunks.length} chunks (${(chunks.reduce((n, f) => n + readFileSync(path.join(out, f)).length, 0) / 1024).toFixed(1)} KB), logo.svg (${size('logo.svg')})`);
