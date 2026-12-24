// Proves the companion packages (@ather3d/devtools-bridge, /codemode, /mcp) cannot leak
// into the core engine or into production bundles:
//   1. core sources never import a companion package, packages/, or Node built-ins;
//   2. core's manifest never depends on a companion package;
//   3. companion packages reference ather3d / @ather3d/* only as peerDependencies;
//   4. the browser bridge stays browser-safe (no node: imports);
//   5. the core example bundle contains no devtools code;
//   6. an app that guards the bridge with `import.meta.env.DEV` ships zero bridge bytes
//      when DEV=false (and the same bundle with DEV=true does include it — the control).
import { buildSync } from 'esbuild';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const ok = [];
const read = (p) => readFileSync(path.join(root, p), 'utf8');
const walk = (dir) => readdirSync(dir).flatMap((f) => {
	const p = path.join(dir, f);
	return statSync(p).isDirectory() ? walk(p) : [p];
});
const specifiers = (text) => [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s*)['"]([^'"]+)['"]/gm)].map((m) => m[1]);
const COMPANIONS = ['@ather3d/devtools-bridge', '@ather3d/codemode', '@ather3d/mcp'];

// 1. core sources
for (const file of walk(path.join(root, 'src')).filter((f) => f.endsWith('.ts'))) {
	for (const s of specifiers(readFileSync(file, 'utf8'))) {
		if (s.startsWith('@ather3d/') || s.includes('packages/') || s.startsWith('node:')) errors.push(`${path.relative(root, file)} imports "${s}" (core must stay companion-free and browser-safe)`);
	}
}
ok.push('core src/ imports no companion package and no Node built-in');

// 2. core manifest
const core = JSON.parse(read('package.json'));
for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
	for (const name of Object.keys(core[field] ?? {})) if (name.startsWith('@ather3d/')) errors.push(`package.json ${field} lists "${name}"`);
}
if (Object.keys(core.dependencies ?? {}).length) errors.push(`core has runtime dependencies: ${Object.keys(core.dependencies).join(', ')}`);
ok.push('core package.json has zero runtime dependencies');

// 3. companion manifests
for (const dir of ['devtools-bridge', 'codemode', 'mcp']) {
	const pkg = JSON.parse(read(`packages/${dir}/package.json`));
	for (const field of ['dependencies', 'optionalDependencies', 'bundleDependencies']) {
		for (const name of Object.keys(pkg[field] ?? {})) if (name === 'ather3d' || name.startsWith('@ather3d/')) errors.push(`${pkg.name} lists "${name}" in ${field} (must be a peerDependency)`);
	}
	if (pkg.sideEffects !== false) errors.push(`${pkg.name} must declare "sideEffects": false`);
}
ok.push('companion packages consume ather3d / @ather3d/* only as peerDependencies');

// 4. bridge is browser-safe
for (const file of walk(path.join(root, 'packages/devtools-bridge/src'))) {
	for (const s of specifiers(readFileSync(file, 'utf8'))) if (s.startsWith('node:') || COMPANIONS.slice(1).includes(s)) errors.push(`${path.relative(root, file)} imports "${s}" (bridge must run in browsers)`);
}
ok.push('devtools-bridge imports no Node built-ins and no server package');

// 5 + 6. bundles
const MARKERS = ['DevtoolsSession', 'connectDevtools', 'scene.snapshot', 'execute_codemode', 'ather3d-devtools', 'BridgeRequestError'];
const bundle = (entry, define = {}) =>
	buildSync({
		entryPoints: [path.join(root, entry)],
		bundle: true,
		minify: true,
		format: 'esm',
		target: 'es2022',
		write: false,
		platform: 'browser',
		tsconfig: path.join(root, 'packages/tsconfig.json'),
		define,
		splitting: false,
		logLevel: 'silent',
	}).outputFiles.map((f) => f.text).join('\n');
const leaks = (text) => MARKERS.filter((m) => text.includes(m));

const cube = bundle('examples/minimal-pbr-cube.ts');
if (leaks(cube).length) errors.push(`core example bundle contains devtools code: ${leaks(cube).join(', ')}`);
ok.push(`core example bundle: ${(cube.length / 1024).toFixed(1)} KiB, devtools markers: none`);
// Shading models other than PBR must tree-shake out of an app that never creates them.
// 'slot:"iridescenceThickness"' is the physical model's texture slot table; '.clearcoatRoughness??' its uniform packing.
const unusedModelMarkers = ['band = floor', 'pow(ndh, shininess)', 'ccSpec', 'albedo.rgb + emissive', 'slot:"iridescenceThickness"', '.clearcoatRoughness??', 'albedo.rgb * mcColor', 'slot:"gradient"', 'slot:"matcap"'].filter((m) => cube.includes(m));
if (unusedModelMarkers.length) errors.push(`PBR-only example bundle contains unused shading models: ${unusedModelMarkers.join(', ')}`);
else ok.push('PBR-only example bundle: unused shading models (unlit, lambert, phong, toon, matcap, physical) tree-shaken out');
// Variance shadow maps (shaders, moment atlases, blur passes) must tree-shake out of an app that never calls useVSMShadows().
const vsmMarkers = ['VSMMomentPipeline', 'VSMBlurH', 'VSMMoments', 'v / (v + e * e)', 'exp(-f32(i * i) * 0.125)'].filter((m) => cube.includes(m));
if (vsmMarkers.length) errors.push(`example bundle without useVSMShadows() contains VSM code: ${vsmMarkers.join(', ')}`);
else ok.push('example bundle without useVSMShadows(): VSM shaders and passes tree-shaken out');
// Bump, displacement, light and environment map shader code must tree-shake out of an app that never calls useExtraMaps().
const mapMarkers = ['perturbBump', 'sampleEnv', 'envBRDF', 'u_lightMapIntensity`', 'bumpUV', 'onm.', 'refract('].filter((m) => cube.includes(m));
if (mapMarkers.length) errors.push(`example bundle without useExtraMaps() contains extra-map code: ${mapMarkers.join(', ')}`);
else ok.push('example bundle without useExtraMaps(): bump, displacement, light, environment and object-space normal map code tree-shaken out');
// Background textures: their shaders and pass must tree-shake out of an app that never calls useBackgroundTextures().
const bgMarkers = ['Background:', 'backgroundTri', 'ra.xyz / ra.w', 'bgSky'].filter((m) => cube.includes(m));
if (bgMarkers.length) errors.push(`example bundle without useBackgroundTextures() contains background code: ${bgMarkers.join(', ')}`);
else ok.push('example bundle without useBackgroundTextures(): background shaders and pass tree-shaken out');
// Environment prefiltering, its shaders and the .hdr decoder must tree-shake out of an app that never prefilters.
const pmremMarkers = ['ather3d:prefilter', 'reverseBits', 'radicalInverse', 'FORMAT=32-bit_rle_rgbe', 'envDiffuse', 'envDir('].filter((m) => cube.includes(m));
if (pmremMarkers.length) errors.push(`example bundle contains environment prefiltering or .hdr code: ${pmremMarkers.join(', ')}`);
else ok.push('example bundle without prefilterEnvironment() or decodeRGBE(): prefiltering, its shaders and the .hdr decoder tree-shaken out');
// Animation and mesh deformation (CPU and GPU) must tree-shake out of an app that never animates.
const animationMarkers = ['inverseBindMatrices', 'CUBICSPLINE', 'pingpong', 'MeshDeformPass', 'transformFeedbackVaryings'].filter((m) => cube.includes(m));
if (animationMarkers.length) errors.push(`PBR-only example bundle contains animation / deformation code: ${animationMarkers.join(', ')}`);
else ok.push('PBR-only example bundle: animation and mesh deformation tree-shaken out');

// The meshopt decoder and KTX2 reader load on demand: nothing a glTF app loads up front (its entry
// chunk and every chunk that one imports statically) may contain them.
const gltfBuild = buildSync({
	stdin: { contents: "export { loadGLB } from './src/gltf/index.ts';", resolveDir: root, loader: 'ts', sourcefile: 'gltf-app.ts' },
	bundle: true,
	minify: true,
	splitting: true,
	format: 'esm',
	target: 'es2022',
	outdir: path.join(root, 'dist/isolation-gltf'),
	write: false,
	metafile: true,
	logLevel: 'silent',
});
const outputs = gltfBuild.metafile.outputs;
const textOf = (rel) => gltfBuild.outputFiles.find((f) => path.relative(root, f.path) === rel)?.text ?? '';
const entry = Object.keys(outputs).find((k) => outputs[k].entryPoint);
const upFront = new Set();
const visit = (k) => {
	if (upFront.has(k)) return;
	upFront.add(k);
	for (const imp of outputs[k].imports) if (imp.kind === 'import-statement') visit(imp.path);
};
if (entry) visit(entry);
const lazyMarkers = ['malformed EXT_meshopt_compression', 'not a KTX2 file'];
const eager = lazyMarkers.filter((m) => [...upFront].some((k) => textOf(k).includes(m)));
const lazy = lazyMarkers.filter((m) => Object.keys(outputs).some((k) => !upFront.has(k) && textOf(k).includes(m)));
const upFrontKiB = [...upFront].reduce((n, k) => n + outputs[k].bytes, 0) / 1024;
if (!entry) errors.push('glTF isolation bundle: entry chunk not found');
else if (eager.length || lazy.length !== lazyMarkers.length) errors.push(`glTF app loads on-demand decoders up front: ${eager.join(', ') || 'none'}; on demand: ${lazy.join(', ') || 'none'}`);
else ok.push(`glTF app: meshopt decoder and KTX2 reader load on demand (${upFrontKiB.toFixed(1)} KiB up front)`);

const prod = bundle('examples/devtools-dev-only.ts', { 'import.meta.env.DEV': 'false' });
const dev = bundle('examples/devtools-dev-only.ts', { 'import.meta.env.DEV': 'true' });
if (leaks(prod).length) errors.push(`DEV=false bundle still contains devtools code: ${leaks(prod).join(', ')}`);
if (!leaks(dev).length) errors.push('control failed: DEV=true bundle should contain the bridge (marker check is not working)');
ok.push(`guarded app: DEV=false ${(prod.length / 1024).toFixed(1)} KiB (no bridge) vs DEV=true ${(dev.length / 1024).toFixed(1)} KiB (bridge +${((dev.length - prod.length) / 1024).toFixed(1)} KiB)`);

if (existsSync(path.join(root, 'packages/mcp/dist/cli.mjs'))) {
	const cli = read('packages/mcp/dist/cli.mjs');
	if (!cli.startsWith('#!/usr/bin/env node')) errors.push('packages/mcp/dist/cli.mjs lost its shebang');
}

if (errors.length) {
	console.error('ather3d isolation check FAILED:\n  ' + errors.join('\n  '));
	process.exit(1);
}
console.log('ather3d isolation check passed:\n  ' + ok.join('\n  '));
