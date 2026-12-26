// Fails if the ather3d engine or its companion packages (manifests, src, examples, tests, packages/, built bundles)
// depends on Three.js in any way. Comparative audit tooling in benchmarks/ is exempt.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];

for (const manifest of ['package.json', 'packages/devtools-bridge/package.json', 'packages/codemode/package.json', 'packages/mcp/package.json']) {
	if (!existsSync(path.join(root, manifest))) continue;
	const pkg = JSON.parse(readFileSync(path.join(root, manifest), 'utf8'));
	for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'bundleDependencies']) {
		for (const name of Object.keys(pkg[field] ?? {})) {
			if (/(^|\/)three($|[-/])|@types\/three|three-stdlib|@react-three\//.test(name)) errors.push(`${manifest} ${field}: "${name}"`);
		}
	}
}

const specifier = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s*)['"]([^'"]+)['"]/gm;
const forbidden = (s) => s === 'three' || s.startsWith('three/') || s.startsWith('@types/three') || s.startsWith('@react-three/') || s === 'three-stdlib' || /(^|\/)upstream\/three\.js(\/|$)/.test(s);

const walk = (dir) => readdirSync(dir).flatMap((f) => {
	const p = path.join(dir, f);
	return statSync(p).isDirectory() ? walk(p) : [p];
});
for (const dir of ['src', 'examples', 'tests', 'packages']) {
	const abs = path.join(root, dir);
	if (!existsSync(abs)) continue;
	for (const file of walk(abs).filter((f) => /\.(m?[jt]s|d\.ts)$/.test(f) && !f.includes(`${path.sep}dist${path.sep}`) && !f.includes(`${path.sep}node_modules${path.sep}`))) {
		const text = readFileSync(file, 'utf8');
		for (const m of text.matchAll(specifier)) if (forbidden(m[1])) errors.push(`${path.relative(root, file)} imports "${m[1]}"`);
		if (/declare\s+module\s+['"][^'"]*three/.test(text)) errors.push(`${path.relative(root, file)} declares a Three.js ambient module`);
	}
}

// Built artifacts must not contain Three.js code (its bundles always carry REVISION / THREE.* markers).
const dist = path.join(root, 'dist');
if (existsSync(dist)) {
	const cubeChunks = existsSync(path.join(dist, 'cube')) ? readdirSync(path.join(dist, 'cube')).filter((f) => f.endsWith('.js')).map((f) => `cube/${f}`) : [];
	for (const file of [...cubeChunks, 'ather3d.test.mjs', 'companions.test.mjs', 'agent-codemode-grid.mjs']) {
		const p = path.join(dist, file);
		if (existsSync(p) && /\bTHREE\.|__THREE__|REVISION\s*=\s*['"]\d+/.test(readFileSync(p, 'utf8'))) errors.push(`dist/${file} contains bundled Three.js code`);
	}
}

if (errors.length) {
	console.error('ather3d independence check FAILED — Three.js dependency found:\n  ' + errors.join('\n  '));
	process.exit(1);
}
console.log('ather3d independence check passed: no Three.js dependency in manifests, src, examples, tests, packages or bundles.');
