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
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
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

// Bundles `contents` with code splitting, as Vite, Rollup and webpack do by default: `upFront` is the code an app
// loads before it runs (its entry chunk and every chunk that one imports statically), `lazy` the code loaded on demand.
// `source` is an entry file, or `{ contents }` for a virtual one.
const splitBuild = (source, sourcefile = source) => {
	const result = buildSync({
		...(typeof source === 'string' ? { entryPoints: [path.join(root, source)] } : { stdin: { contents: source.contents, resolveDir: root, loader: 'ts', sourcefile } }),
		bundle: true,
		minify: true,
		splitting: true,
		format: 'esm',
		target: 'es2022',
		outdir: path.join(root, 'dist/isolation-split'),
		write: false,
		metafile: true,
		platform: 'browser',
		tsconfig: path.join(root, 'packages/tsconfig.json'),
		logLevel: 'silent',
	});
	const outputs = result.metafile.outputs;
	const textOf = (rel) => result.outputFiles.find((f) => path.relative(root, f.path) === rel)?.text ?? '';
	const entry = Object.keys(outputs).find((k) => outputs[k].entryPoint === sourcefile || outputs[k].entryPoint === `<${sourcefile}>`);
	if (!entry) throw new Error(`${sourcefile}: entry chunk not found`);
	const seen = new Set();
	const visit = (k) => {
		if (seen.has(k)) return;
		seen.add(k);
		for (const imp of outputs[k].imports) if (imp.kind === 'import-statement') visit(imp.path);
	};
	visit(entry);
	// On demand: what the app's code can import(), and theirs (esbuild also writes chunks for import() calls that
	// tree-shaking removed, which nothing loads).
	const reachable = new Set();
	const reach = (k) => {
		if (reachable.has(k)) return;
		reachable.add(k);
		for (const imp of outputs[k].imports) reach(imp.path);
	};
	for (const k of seen) reach(k);
	const join = (keys) => keys.map(textOf).join('\n');
	return {
		upFront: join([...seen]),
		lazy: join([...reachable].filter((k) => !seen.has(k))),
		upFrontBytes: [...seen].reduce((n, k) => n + outputs[k].bytes, 0),
	};
};

const cubeBuild = splitBuild('examples/minimal-pbr-cube.ts');
const cube = cubeBuild.upFront;
if (cubeBuild.upFrontBytes < 30 * 1024) errors.push(`core example bundle is suspiciously small (${cubeBuild.upFrontBytes} bytes): did the bundler drop it?`);
if (leaks(cube).length) errors.push(`core example bundle contains devtools code: ${leaks(cube).join(', ')}`);
ok.push(`core example bundle: ${(cubeBuild.upFrontBytes / 1024).toFixed(1)} KiB up front, devtools markers: none`);
// Shading models other than PBR must tree-shake out of an app that never creates them.
// 'slot:"iridescenceThickness"' is the physical model's texture slot table; '.clearcoatRoughness??' its uniform packing.
const unusedModelMarkers = ['band = floor', 'pow(ndh, shininess)', 'ccSpec', 'albedo.rgb + emissive', 'slot:"iridescenceThickness"', '.clearcoatRoughness??', 'albedo.rgb * mcColor', 'slot:"gradient"', 'slot:"matcap"', 'smoothstep(-0.1, 0.35, sg)'].filter((m) => cube.includes(m));
if (unusedModelMarkers.length) errors.push(`PBR-only example bundle contains unused shading models: ${unusedModelMarkers.join(', ')}`);
else ok.push('PBR-only example bundle: unused shading models (unlit, lambert, phong, toon, matcap, physical, skin) tree-shaken out');
// Variance shadow maps (shaders, moment atlases, blur passes) must tree-shake out of an app that never calls useVSMShadows().
const vsmMarkers = ['VSMMomentPipeline', 'VSMBlurH', 'VSMMoments', 'v / (v + e * e)', 'exp(-f32(i * i) * 0.125)'].filter((m) => cube.includes(m));
if (vsmMarkers.length) errors.push(`example bundle without useVSMShadows() contains VSM code: ${vsmMarkers.join(', ')}`);
else ok.push('example bundle without useVSMShadows(): VSM shaders and passes tree-shaken out');
// Bump, displacement, light and environment map shader code loads on demand: an app loads none of it up front, and
// it sits in a chunk of its own that the renderer imports the first time a material uses one of those maps.
const MAP_MARKERS = ['perturbBump', 'sampleEnv', 'envBRDF', 'u_lightMapIntensity`', 'bumpUV', 'onm.', 'refract(', 'N.z * N.z - 1.0)', 'reflAt('];
const mapMarkers = MAP_MARKERS.filter((m) => cube.includes(m));
const lazyMaps = MAP_MARKERS.filter((m) => cubeBuild.lazy.includes(m));
if (mapMarkers.length) errors.push(`example app loads extra-map code up front: ${mapMarkers.join(', ')}`);
else if (lazyMaps.length !== MAP_MARKERS.length) errors.push(`extra-map chunk is missing: ${MAP_MARKERS.filter((m) => !lazyMaps.includes(m)).join(', ')}`);
else ok.push('example app: bump, displacement, light, environment and object-space normal map and light-probe code loads on demand, none of it up front');
// The Three.js importer installs that code at once, so imported scenes draw their maps from the first frame.
const importerMaps = MAP_MARKERS.filter((m) => !splitBuild({ contents: "export { importThreeScene } from './src/interop-three/index.ts';" }, 'importer-app.ts').upFront.includes(m));
if (importerMaps.length) errors.push(`Three.js importer app doesn't load the extra-map code up front: ${importerMaps.join(', ')}`);
else ok.push('Three.js importer app: extra-map code loaded up front (installed at once)');
// ...and installs it synchronously: in a fresh process, a bump-mapped shader compiled right after importThreeMaterial()
// (with no await in between) already perturbs the normal, while one compiled before it does not (the control).
{
	const out = path.join(root, 'dist/isolation-importer.mjs');
	buildSync({
		stdin: {
			contents: `import { importThreeMaterial } from './src/interop-three/index.ts';
import { compileToWGSL, createStandardPBRMaterial } from './src/shading/index.ts';
const bumped = () => compileToWGSL(createStandardPBRMaterial({ textures: [{ slot: 'bump' }] })).includes('perturbBump');
const before = bumped();
importThreeMaterial({ type: 'MeshStandardMaterial' });
console.log(JSON.stringify({ before, after: bumped() }));`,
			resolveDir: root,
			loader: 'ts',
			sourcefile: 'importer-sync.ts',
		},
		bundle: true,
		format: 'esm',
		platform: 'node',
		outfile: out,
		logLevel: 'silent',
	});
	const r = JSON.parse(execFileSync(process.execPath, [out], { encoding: 'utf8' }).trim().split('\n').pop());
	if (r.before !== false || r.after !== true) errors.push(`Three.js importer doesn't install the extra-map code synchronously: ${JSON.stringify(r)}`);
	else ok.push('Three.js importer: extra-map code installed synchronously (control: absent before the import)');
}
// Background textures: their shaders and pass must tree-shake out of an app that never calls useBackgroundTextures().
const bgMarkers = ['Background:', 'backgroundTri', 'ra.xyz / ra.w', 'bgSky'].filter((m) => cube.includes(m));
if (bgMarkers.length) errors.push(`example bundle without useBackgroundTextures() contains background code: ${bgMarkers.join(', ')}`);
else ok.push('example bundle without useBackgroundTextures(): background shaders and pass tree-shaken out');
// Environment prefiltering, its shaders and the .hdr decoder must tree-shake out of an app that never prefilters.
const pmremMarkers = ['ather3d:prefilter', 'reverseBits', 'radicalInverse', 'FORMAT=32-bit_rle_rgbe', 'envDiffuse', 'envDir('].filter((m) => cube.includes(m));
if (pmremMarkers.length) errors.push(`example bundle contains environment prefiltering or .hdr code: ${pmremMarkers.join(', ')}`);
else ok.push('example bundle without prefilterEnvironment() or decodeRGBE(): prefiltering, its shaders and the .hdr decoder tree-shaken out');
// The OpenEXR decoder (its zlib inflater, Huffman, wavelet and DCT code) must tree-shake out of an app that never calls it.
const exrMarkers = ['decodeEXR', 'OpenEXR', 'zlib data', 'PIZ Huffman'].filter((m) => cube.includes(m));
if (exrMarkers.length) errors.push(`example bundle without decodeEXR() contains OpenEXR code: ${exrMarkers.join(', ')}`);
else ok.push('example bundle without decodeEXR(): the OpenEXR decoder tree-shaken out');
// OpenEXR's newest compressions are opt-in: an app that decodes EXR without useEXRZstd() / useEXRHTJ2K() carries
// neither decoder (and one that opts in carries it: the control).
{
	const ZSTD = ['bad Zstandard bitstream', 'Zstandard table ends early'], HT = ['bad HTJ2K codestream', 'HTJ2K packet ends early'];
	const app = (names) => splitBuild({ contents: `export { ${names} } from './src/renderer/index.ts';` }, 'exr-app.ts').upFront;
	const plain = app('decodeEXR'), zstd = app('decodeEXR, useEXRZstd'), ht = app('decodeEXR, useEXRHTJ2K');
	const has = (text, markers) => markers.filter((m) => text.includes(m));
	if (has(plain, [...ZSTD, ...HT]).length) errors.push(`decodeEXR-only app contains Zstandard / HTJ2K code: ${has(plain, [...ZSTD, ...HT]).join(', ')}`);
	else if (has(zstd, ZSTD).length !== ZSTD.length || has(zstd, HT).length || has(ht, HT).length !== HT.length || has(ht, ZSTD).length) errors.push('control failed: useEXRZstd() / useEXRHTJ2K() apps should carry their own decoder and only it');
	else ok.push(`decodeEXR-only app: Zstandard and HTJ2K decoders tree-shaken out (useEXRZstd() +${((zstd.length - plain.length) / 1024).toFixed(1)} KiB, useEXRHTJ2K() +${((ht.length - plain.length) / 1024).toFixed(1)} KiB minified)`);
}
// Reflection-probe baking (captures, mip chain, atlas filtering) must tree-shake out of an app that never bakes.
const bakeMarkers = ['ather3d:reflectionCapture', 'ather3d:reflectionMips', 'ReflectionCapture', 'bakeReflectionProbes', 'updateReflectionProbes', 'ather3d:reflectionDepth'].filter((m) => cube.includes(m));
if (bakeMarkers.length) errors.push(`example bundle contains reflection-probe baking: ${bakeMarkers.join(', ')}`);
else ok.push('example bundle without bakeReflectionProbes(): reflection-probe capture and filtering tree-shaken out');
// Fog, clipping planes, custom tone mapping, render targets, post-processing and WebXR must all tree-shake out of apps that never use them.
{
	const app = (src) => splitBuild({ contents: src }, 'fx-app.ts').upFront;
	const has = (text, markers) => markers.filter((m) => text.includes(m));
	const GROUPS = {
		fog: ['frame.fx[0].w < 1.5', 'u_fx[0].w < 1.5'],
		clipping: ['frame.fx[2u + ', 'mat.u_localClipPlanes['],
		toneMapping: ['0.8566272', '12.47393', '0.0245786'],
		renderTarget: ['"RenderTarget"', '}:color`'],
		postprocessing: ['ather3d:postTri', 'bloom:down', 'lNW + lNE'],
		xr: ['XRController:', 'xrProjectionToClipSpace', 'isSessionSupported'],
	};
	const strayCube = Object.entries(GROUPS).flatMap(([k, m]) => has(cube, m).map((hit) => `${k}:${hit}`));
	if (strayCube.length) errors.push(`PBR-only example bundle contains opt-in rendering features: ${strayCube.join(', ')}`);
	else {
		const base = app("export { Renderer } from './src/renderer/index.ts';");
		const withFog = app("import { useFog } from './src/shading/index.ts'; export { useFog }; export { Renderer } from './src/renderer/index.ts';");
		const withClip = app("import { useClippingPlanes } from './src/shading/index.ts'; export { useClippingPlanes }; export { Renderer } from './src/renderer/index.ts';");
		const withTone = app("import { useToneMapping } from './src/shading/index.ts'; export { useToneMapping }; export { Renderer } from './src/renderer/index.ts';");
		const withTarget = app("export { Renderer, createRenderTarget, renderToTarget } from './src/renderer/index.ts';");
		const withPost = app("export { PostProcessor, bloomPass, fxaaPass } from './src/postprocessing/index.ts';");
		const withXR = app("export { WebXRManager, xrProjectionToClipSpace } from './src/xr/index.ts';");
		const full = (text, k) => has(text, GROUPS[k]).length === GROUPS[k].length;
		if (!full(withTarget, 'renderTarget') || has(withTarget, [...GROUPS.fog, ...GROUPS.clipping, ...GROUPS.toneMapping]).length) {
			errors.push('control failed: render target apps should carry their code, and no fog / clipping / tone mapping');
		} else if (has(withFog, GROUPS.fog).length !== GROUPS.fog.length || has(withClip, GROUPS.clipping).length !== GROUPS.clipping.length || has(withTone, GROUPS.toneMapping).length !== GROUPS.toneMapping.length || has(withPost, GROUPS.postprocessing).length !== GROUPS.postprocessing.length || has(withXR, GROUPS.xr).length !== GROUPS.xr.length) {
			errors.push('control failed: apps importing fog / clipping / toneMapping / postprocessing / xr should carry their code');
		} else {
			ok.push(`opt-in rendering features tree-shaken out of minimal cube (useFog +${((withFog.length - base.length) / 1024).toFixed(1)}, useClippingPlanes +${((withClip.length - base.length) / 1024).toFixed(1)}, useToneMapping +${((withTone.length - base.length) / 1024).toFixed(1)}, render targets +${((withTarget.length - base.length) / 1024).toFixed(1)} KiB; postprocessing ${(withPost.length / 1024).toFixed(1)} KiB; xr ${(withXR.length / 1024).toFixed(1)} KiB minified)`);
		}
	}
}
// Each post-processing pass is a module of its own: an app carries the ones it imports, with the shared parts they need, and no others.
{
	const PASSES = {
		bloomPass: ['bloom:down'],
		fxaaPass: ['lNW'],
		smaaPass: ['smaa:edges'],
		ssaoPass: ['ssaoRaw', 'viewPos'],
		depthOfFieldPass: ['blurOf', 'viewPos'],
		ssrPass: ['ssr:surfaces', 'viewPos', 'behind('],
		outlinePass: ['outline:seen', 'viewPos', 'behind('],
		motionBlurPass: ['motionBlur:', 'viewPos', 'behind(', 'velocityAt'],
		taaPass: ['taa', 'viewPos', 'behind(', 'velocityAt'],
	};
	const all = [...new Set(Object.values(PASSES).flat())];
	const sizes = [];
	// What only some meshes need loads on demand, with the passes that draw meshes.
	const LAZY = { 'moved(': ['ssrPass', 'outlinePass', 'motionBlurPass', 'taaPass'], ':vertices': ['motionBlurPass', 'taaPass'], 'ssr:environment': ['ssrPass'] };
	for (const [name, own] of [['PostProcessor', []], ...Object.entries(PASSES)]) {
		const { upFront: text, lazy } = splitBuild({ contents: `export { PostProcessor, ${name === 'PostProcessor' ? '' : name} } from './src/postprocessing/index.ts';` }, 'pass-app.ts');
		for (const [m, users] of Object.entries(LAZY)) if (text.includes(m) || lazy.includes(m) !== users.includes(name)) errors.push(`an app with only ${name}: ${m} should ${users.includes(name) ? 'load on demand' : 'not be there'}`);
		const wrong = all.filter((m) => text.includes(m) !== own.includes(m));
		if (wrong.length) errors.push(`an app with only ${name}: ${wrong.map((m) => `${own.includes(m) ? 'lacks' : 'contains'} ${m}`).join(', ')}`);
		sizes.push(`${name} ${(text.length / 1024).toFixed(1)}`);
	}
	ok.push(`each post-processing pass alone, without the others' code, texture, vertex motion and environment code on demand (KiB minified, with the renderer: ${sizes.join(', ')})`);
}
// Physics (with rays, cars and cloth, and both ends of a worker's), the editor's server, crowds, solids, live light, the editor's tools, sound, inverse kinematics, navigation, baking, compute shaders, the editor, order-independent transparency and
// occlusion culling: none of their code in an app that doesn't import it, nor in one another; and the ones that need no
// renderer don't bring it along.
{
	const PARTS = {
		physics: ["export { createPhysics, box } from './src/physics/index.ts';", ['moved by others'], true, ['servePhysics']],
		audio: ["export { createListener } from './src/audio/index.ts';", ['createPanner', 'createBiquadFilter'], true],
		ik: ["export { createIK } from './src/ik/index.ts';", ['nodes above it'], true],
		nav: ["export { buildNavMesh } from './src/nav/index.ts';", ['navigation mesh is empty'], true],
		castRay: ["export { castRay } from './src/physics/index.ts';", ['5e-5'], true, ['createCar', 'servePhysics']],
		createRemotePhysics: ["export { createRemotePhysics } from './src/physics/index.ts';", ['do:"ray"'], true],
		servePhysics: ["export { servePhysics } from './src/physics/index.ts';", ['==="ray"'], true],
		createCar: ["export { createCar } from './src/physics/index.ts';", ['steers', 'drives'], true],
		createCloth: ["export { createCloth } from './src/physics/index.ts';", ['"Cloth"']],
		createCrowd: ["export { createCrowd } from './src/nav/index.ts';", ['movers'], true],
		solids: ["export { cutSolid } from './src/solids/index.ts';", ['only meshes of triangles'], true],
		liveLight: ["export { createLiveLight } from './src/bake/index.ts';", ['ather3d:liveLight']],
		runScripts: ["export { runScripts } from './src/scripts/index.ts';", ['has a script'], true, ['playTool']],
		playTool: ["export { playTool } from './src/editor/index.ts';", ['Run the scripts'], true],
		keyTool: ["export { keyTool } from './src/editor/index.ts';", ['Play the timeline'], true],
		textureTool: ["export { textureTool } from './src/editor/index.ts';", ['Pick a picture']],
		shareTool: ["export { shareTool } from './src/editor/index.ts';", ['Nobody else is here']],
		roomChannel: ["export { roomChannel } from './src/editor/index.ts';", ['than the server takes'], true],
		publishTool: ["export { publishTool } from './src/editor/index.ts';", ['Put the scene online'], true],
		serveRooms: ["export { serveRooms } from './src/host/index.ts';", ['Switching Protocols'], true],
		bake: ["export { bakeLight } from './src/bake/index.ts';", ['ather3d:lightMapped']],
		compute: ["export { createCompute, storage } from './src/compute/index.ts';", ['compute shaders need WebGPU']],
		editor: ["export { createEditor } from './src/editor/index.ts';", ['attachShadow']],
		useOIT: ["export { useOIT } from './src/renderer/index.ts';", ['ather3d:oit', 'oitTex']],
		useOcclusionCulling: ["export { useOcclusionCulling } from './src/renderer/index.ts';", ['beginOcclusionQuery', 'ANY_SAMPLES_PASSED_CONSERVATIVE']],
	};
	const sizes = [], built = Object.fromEntries(Object.entries(PARTS).map(([k, [contents]]) => [k, splitBuild({ contents }, `${k}-app.ts`)]));
	for (const [name, [, marks, alone]] of Object.entries(PARTS)) {
		const own = marks.filter((m) => built[name].upFront.includes(m));
		if (!own.length) errors.push(`control failed: an app with ${name} should carry its code`);
		const strays = [['the minimal cube', cubeBuild], ...Object.entries(built).filter(([k]) => k !== name && !PARTS[name][3]?.includes(k))].filter(([, b]) => own.some((m) => (b.upFront + b.lazy).includes(m))).map(([k]) => k);
		if (strays.length) errors.push(`${name}: its code (${own.join(', ')}) is also in ${strays.join(', ')}`);
		if (alone && built[name].upFront.includes('MainPBRPass')) errors.push(`${name}: brings the renderer along`);
		sizes.push(`${name} ${(gzipSync(built[name].upFront).length / 1024).toFixed(1)}`);
	}
	ok.push(`physics (rays, cars, cloth and a worker's two ends apart), the editor's server, crowds, solids, live light, scripts, the editor and each of its tools, sound, IK, navigation, baking, compute, OIT and occlusion culling each only in apps that use them (KiB gzipped with all they need: ${sizes.join(', ')})`);
}
// Rect area lights and their shadows: two modules that load on demand, each only in an app that calls it. The light
// cutoff and shadow culling: only in an app that calls them. None is in one with clustered lighting alone.
{
	const table = /'([A-Za-z0-9+/=]{24})/.exec(readFileSync('src/shading/ltc-table.ts', 'utf8'))[1];
	const app = (names) => splitBuild({ contents: `import { ${names} } from './src/shading/index.ts'; export { ${names} }; export { Renderer } from './src/renderer/index.ts';` }, 'parts-app.ts');
	const without = app('useClusteredLighting');
	const flat = (code) => code.replace(/\s+/g, '');
	for (const [name, lazy, marks] of [
		['useRectAreaLights', true, ['ltcEval(', '0.8543985', 'raT2.y', table]],
		['useRectAreaLightShadows', true, ['fn rectSpan(', 'RectShadowPass']],
		['useLightCutoff', false, ['/Math.PI;']],
		['useShadowCulling', false, ['displacementTexture||']],
	]) {
		const own = app(name), others = name === 'useRectAreaLightShadows' ? [cubeBuild, without, app('useRectAreaLights')] : name === 'useRectAreaLights' ? [cubeBuild, without, app('useRectAreaLightShadows')] : [cubeBuild, without];
		if (marks.some((m) => others.some((b) => flat(b.upFront + b.lazy).includes(flat(m))))) errors.push(`${name}: its code is in an app that never calls it`);
		else if (!marks.every((m) => flat(lazy ? own.lazy : own.upFront).includes(flat(m)))) errors.push(`control failed: an app that calls ${name}() should carry its code`);
		else if (lazy && marks.some((m) => flat(own.upFront).includes(flat(m)))) errors.push(`${name}: its code loads up front`);
		else ok.push(`${name}() tree-shaken out of apps that don't call it${lazy ? '; its code loads on demand' : ''}`);
	}
}
// Light cookies: none of their code in an app that never calls useLightCookies().
{
	const code = ['textureSampleGrad(cookie', 'cookie(li, ', 'cookieCopy'];
	const stray = code.filter((m) => cube.includes(m) || cubeBuild.lazy.includes(m));
	const app = splitBuild({ contents: "import { useLightCookies } from './src/shading/index.ts'; export { useLightCookies }; export { Renderer } from './src/renderer/index.ts';" }, 'cookie-app.ts');
	if (stray.length) errors.push(`PBR-only example bundle contains light cookie code: ${stray.join(', ')}`);
	else if (!code.every((m) => app.upFront.includes(m))) errors.push('control failed: a cookie app should carry their code');
	else ok.push('light cookies tree-shaken out of minimal cube');
}
// Cube textures in built-in materials: none of their code in an app that never calls useCubeMaps().
{
	const code = 'fn cubeGrad(';
	const app = splitBuild({ contents: "import { useCubeMaps } from './src/shading/index.ts'; export { useCubeMaps }; export { Renderer } from './src/renderer/index.ts';" }, 'cubemaps-app.ts');
	if (cube.includes(code) || cubeBuild.lazy.includes(code)) errors.push('PBR-only example bundle contains cube map code');
	else if (!app.upFront.includes(code)) errors.push('control failed: a useCubeMaps() app should carry its code');
	else ok.push('cube textures in built-in materials tree-shaken out of minimal cube');
}
// Clustered lighting: none of its code in an app that never calls useClusteredLighting().
{
	const code = ['clusterOf(', 'clusterLight(', 'cl.z == 1u'];
	const compute = 'countTrailingZeros(';
	const stray = [...code, compute].filter((m) => cube.includes(m) || cubeBuild.lazy.includes(m));
	const app = splitBuild({ contents: "import { useClusteredLighting } from './src/shading/index.ts'; export { useClusteredLighting }; export { Renderer } from './src/renderer/index.ts';" }, 'cluster-app.ts');
	if (stray.length) errors.push(`PBR-only example bundle contains clustered lighting code: ${stray.join(', ')}`);
	else if (!code.every((m) => app.upFront.includes(m))) errors.push('control failed: a clustered-lighting app should carry its code');
	else if (app.upFront.includes(compute) || !app.lazy.includes(compute)) errors.push('the light cluster compute pass should load on demand');
	else ok.push('clustered lighting tree-shaken out of minimal cube; its compute pass loads on demand');
}
// Deferred lighting: none of its code in an app that never calls useDeferredLighting().
{
	const code = ['gPack(', 'gDir(', 'usampler2D'];
	const stray = code.filter((m) => cube.includes(m) || cubeBuild.lazy.includes(m));
	const app = splitBuild({ contents: "import { useDeferredLighting } from './src/renderer/index.ts'; export { useDeferredLighting }; export { Renderer } from './src/renderer/index.ts';" }, 'deferred-app.ts');
	if (stray.length) errors.push(`PBR-only example bundle contains deferred lighting code: ${stray.join(', ')}`);
	else if (!code.every((m) => app.upFront.includes(m))) errors.push('control failed: a deferred-lighting app should carry its code');
	else ok.push('deferred lighting tree-shaken out of minimal cube');
}
// Cascaded shadows: none of their code in an app that never calls useCascadedShadows(), and on demand in one that does.
{
	const code = ['tileShadow(', ' part = rest * clamp('];
	const app = splitBuild({ contents: "import { useCascadedShadows } from './src/renderer/index.ts'; export { useCascadedShadows }; export { Renderer } from './src/renderer/index.ts';" }, 'cascade-app.ts');
	const stray = code.filter((m) => cube.includes(m) || cubeBuild.lazy.includes(m));
	if (stray.length) errors.push(`PBR-only example bundle contains cascaded shadow code: ${stray.join(', ')}`);
	else if (!code.every((m) => app.lazy.includes(m))) errors.push('control failed: a cascaded-shadow app should carry its code');
	else if (code.some((m) => app.upFront.includes(m))) errors.push('cascaded shadows: their code loads up front');
	else ok.push('cascaded shadows tree-shaken out of minimal cube; their code loads on demand');
}
// Per-light shadow map sizes: the atlas packer only in an app that calls useShadowMapSizes().
{
	const marker = 'Math.log2(';
	const app = splitBuild({ contents: "import { useShadowMapSizes } from './src/renderer/index.ts'; export { useShadowMapSizes }; export { Renderer } from './src/renderer/index.ts';" }, 'mapsize-app.ts');
	if (cube.includes(marker)) errors.push('example bundle without useShadowMapSizes() contains the shadow tile packer');
	else if (!app.upFront.includes(marker)) errors.push('control failed: a useShadowMapSizes() app should carry the shadow tile packer');
	else ok.push('shadow tile packer tree-shaken out of minimal cube');
}
// Refraction and live textures: none of their code in an app that uses neither; on demand in one that does, and in
// apps that load glTF files or Three.js scenes.
{
	const GLASS = ['ather3d:refractionBlur', 'RefractionPass'], LIVE = ['ather3d:live', 'requestVideoFrameCallback'];
	const app = (names) => splitBuild({ contents: `export { Renderer, ${names} } from './src/renderer/index.ts';` }, 'glass-app.ts');
	const stray = [...GLASS, ...LIVE].filter((m) => cube.includes(m) || cubeBuild.lazy.includes(m));
	const users = [
		['useRefraction()', app('useRefraction'), GLASS],
		['createLiveTexture()', app('createLiveTexture'), LIVE],
		['loadGLB()', splitBuild({ contents: "export { loadGLB } from './src/gltf/index.ts';" }, 'glass-gltf-app.ts'), GLASS],
		['importThreeScene()', splitBuild({ contents: "export { importThreeScene } from './src/interop-three/index.ts';" }, 'glass-three-app.ts'), [...GLASS, ...LIVE]],
	];
	const wrong = users.filter(([, b, markers]) => markers.some((m) => b.upFront.includes(m) || !b.lazy.includes(m))).map(([name]) => name);
	if (stray.length) errors.push(`minimal cube bundle contains refraction or live texture code: ${stray.join(', ')}`);
	else if (wrong.length) errors.push(`refraction and live texture code should load on demand with ${wrong.join(', ')}`);
	else ok.push('refraction and live textures: none of their code in minimal cube, on demand in apps that use them');
}
// Animated AVIF: none of its code without createAnimatedAVIF(), and with it both decoders' code on demand. The code for
// inter frames and for color conversion loads only for files that need it, so it must be in files of their own.
{
	const marker = 'animated-avif', LAZY = ['the AVIF file has no picture', 'the AVIF image is cut short', 'ather3d:live'];
	const app = splitBuild({ contents: "export { Renderer, createAnimatedAVIF } from './src/renderer/index.ts';" }, 'avif-app.ts');
	const parts = buildSync({ entryPoints: [path.join(root, 'src/renderer/avif.ts')], bundle: true, splitting: true, minify: true, format: 'esm', write: false, outdir: path.join(root, 'dist/avif-parts'), logLevel: 'silent' }).outputFiles.map((f) => path.basename(f.path));
	const missing = ['av1-inter', 'av1-qm', 'av1-grain', 'avif-track', 'avif-color'].filter((n) => !parts.some((f) => f.startsWith(n)));
	if ([marker, ...LAZY].some((m) => cube.includes(m) || cubeBuild.lazy.includes(m))) errors.push('minimal cube bundle contains AVIF code');
	else if (!app.upFront.includes(marker) || LAZY.some((m) => app.upFront.includes(m) || !app.lazy.includes(m))) errors.push('createAnimatedAVIF() should load its decoders on demand');
	else if (missing.length) errors.push(`AVIF decoder parts that should load on demand: ${missing.join(', ')}`);
	else ok.push('animated AVIF: none of its code in minimal cube, decoders on demand in apps that use it');
}
// Brotli: unpackFont() loads a decoder where the browser has none, and the dictionary, far bigger, only for data that uses it.
{
	const DECODER = 'Brotli data is cut short', WORDS = 'deflate-raw';
	const app = splitBuild({ contents: "export { unpackFont } from './src/text/index.ts';" }, 'brotli-app.ts');
	const parts = buildSync({ entryPoints: [path.join(root, 'src/text/unpack.ts')], bundle: true, splitting: true, minify: true, format: 'esm', write: false, outdir: path.join(root, 'dist/brotli-parts'), logLevel: 'silent' }).outputFiles.filter((f) => /brotli-/.test(path.basename(f.path)));
	const text = parts.map((f) => f.text), holds = (m) => text.filter((t) => t.includes(m));
	if ([DECODER, WORDS].some((m) => app.upFront.includes(m) || !app.lazy.includes(m))) errors.push('unpackFont() should load its Brotli decoder on demand');
	else if (holds(DECODER).length !== 1 || holds(WORDS).length !== 1 || holds(DECODER)[0] === holds(WORDS)[0]) errors.push('the Brotli dictionary should load on its own');
	else ok.push('Brotli: decoder and dictionary each load on demand, on their own');
}
// The texture packer (materials past the device's texture units) loads on demand, never up front.
{
	const marker = 'sheenRoughness:8';
	if (cube.includes(marker)) errors.push('minimal cube bundle loads the texture packer up front');
	else if (!cubeBuild.lazy.includes(marker)) errors.push('control failed: the texture packer should be an on-demand chunk of the minimal cube');
	else ok.push('texture packer loads on demand, only when a material has more textures than fit');
}
// Animation and mesh deformation (CPU and GPU) must tree-shake out of an app that never animates.
const animationMarkers = ['inverseBindMatrices', 'CUBICSPLINE', 'pingpong', 'MeshDeformPass', 'transformFeedbackVaryings', 'ather3d:morphedColors'].filter((m) => cube.includes(m));
if (animationMarkers.length) errors.push(`PBR-only example bundle contains animation / deformation code: ${animationMarkers.join(', ')}`);
else ok.push('PBR-only example bundle: animation and mesh deformation tree-shaken out');
// Three.js import carries no animation code unless the app imports its clips; the clip tools and skeleton helper
// stay out of an app that animates without them (and apps that use them carry them: the controls).
{
	const app = (src) => splitBuild({ contents: src }, 'anim-app.ts').upFront;
	const ANIM = ['CUBICSPLINE', 'pingpong', 'transformFeedbackVaryings', 'MeshDeformPass'];
	const IMPORT_ANIM = ['Three.js cannot parse this track name', 'has no ather3d counterpart'];
	const TOOLS = ['subclip: end', 'ather3d:skeleton-helper', 'bone:'];
	const JSON_CLIPS = ['a property track needs a name from nameProperty', 'needs importThreeAnimations() and the scene it imported'];
	const BEZIER = ['numbers in each handle array'];
	// Timing (shiftClip / scaleClip), morph sequences, and the old JSON format: each only in apps that use it.
	const EXTRA = { timing: ['scaleTrack: factor'], sequences: ['createMorphSequenceClip: fps'], legacy: ['"scl"'], embody: ['embody: the legs'] };
	const has = (text, markers) => markers.filter((m) => text.includes(m));
	const sceneOnly = app("export { importThreeScene } from './src/interop-three/index.ts';");
	const withClips = app("export { importThreeScene, importThreeAnimations } from './src/interop-three/index.ts';");
	const mixerOnly = app("export { AnimationMixer } from './src/animation/index.ts';");
	const withTools = app("export { AnimationMixer, subclip, createSkeletonHelper } from './src/animation/index.ts';");
	const withJSON = app("export { AnimationMixer, clipToJSON, clipFromJSON } from './src/animation/index.ts';");
	const withBezier = app("export { AnimationMixer, bezierInterpolant } from './src/animation/index.ts';");
	const extraApps = { timing: app("export { AnimationMixer, scaleClip } from './src/animation/index.ts';"), sequences: app("export { AnimationMixer, createMorphSequenceClips } from './src/animation/index.ts';"), legacy: app("export { AnimationMixer, clipFromJSON, clipJSONFromLegacy } from './src/animation/index.ts';"), embody: app("export { AnimationMixer, embody } from './src/animation/index.ts';") };
	const extraAll = Object.values(EXTRA).flat();
	const strays = Object.entries(EXTRA).flatMap(([k, m]) => [...has(mixerOnly, m), ...has(withJSON, m), ...has(withTools, m), ...Object.entries(extraApps).filter(([o]) => o !== k).flatMap(([, text]) => has(text, m))]);
	if (strays.length) errors.push(`apps carry shiftClip/scaleClip, morph sequence, old-JSON or embody code they don't use: ${[...new Set(strays)].join(', ')}`);
	else if (Object.entries(EXTRA).some(([k, m]) => has(extraApps[k], m).length !== m.length)) errors.push('control failed: scaleClip / createMorphSequenceClips / clipJSONFromLegacy / embody apps should carry their code');
	else ok.push(`shiftClip/scaleClip, createMorphSequenceClips, clipJSONFromLegacy and embody: only in apps that use them (+${Object.values(extraApps).map((t) => ((t.length - mixerOnly.length) / 1024).toFixed(1)).join(' / +')} KiB minified, ${extraAll.length} markers)`);
	if (has(sceneOnly, [...ANIM, ...IMPORT_ANIM]).length) errors.push(`importThreeScene-only app contains animation code: ${has(sceneOnly, [...ANIM, ...IMPORT_ANIM]).join(', ')}`);
	else if (has(mixerOnly, [...TOOLS, ...JSON_CLIPS, ...BEZIER]).length) errors.push(`AnimationMixer-only app contains clip tools / skeleton helper / clip JSON / Bezier curves: ${has(mixerOnly, [...TOOLS, ...JSON_CLIPS, ...BEZIER]).join(', ')}`);
	else if (has(withClips, JSON_CLIPS).length) errors.push(`importThreeAnimations app contains clip JSON: ${has(withClips, JSON_CLIPS).join(', ')}`);
	else if (has(withClips, IMPORT_ANIM).length !== IMPORT_ANIM.length || has(withTools, TOOLS).length !== TOOLS.length || has(withJSON, JSON_CLIPS).length !== JSON_CLIPS.length || has(withBezier, BEZIER).length !== BEZIER.length) errors.push('control failed: importThreeAnimations / subclip / createSkeletonHelper / clipToJSON / bezierInterpolant apps should carry their code');
	else ok.push(`Three.js import without importThreeAnimations(): no animation code (importThreeAnimations() +${((withClips.length - sceneOnly.length) / 1024).toFixed(1)} KiB); AnimationMixer without subclip / createSkeletonHelper / clipToJSON / bezierInterpolant: none of them (+${((withTools.length - mixerOnly.length) / 1024).toFixed(1)} KiB, +${((withJSON.length - mixerOnly.length) / 1024).toFixed(1)} KiB, +${((withBezier.length - mixerOnly.length) / 1024).toFixed(1)} KiB minified)`);
}

// The meshopt decoder and KTX2 reader load on demand: nothing a glTF app loads up front may contain them.
const gltfBuild = splitBuild({ contents: "export { loadGLB } from './src/gltf/index.ts';" }, 'gltf-app.ts');
// Point and sprite vertex code, and points' shadow casters'.
const POINT_CODE = ['frame.viewport.y * 0.5 / c.w', 'u_cameraUp.xyz * a.y', 'let c = vec4f(c0.xy + q * r * ax'];
// Wide lines' vertex code (round ends), shadow casters' and segment buffers.
const WIDE_CODE = ['lq.y - lq.z', 'dd - tot * floor(dd / tot)', 'let h = mix(', '@location(14) dist: vec2f'];
const lazyMarkers = ['malformed EXT_meshopt_compression', 'not a KTX2 file', 'k-d trees of bitstream version', 'global codebooks are not supported', 'the PNG image is cut short', 'the WebP image is cut short', 'the AVIF image is cut short', 'the AVIF file has no picture', 'bad Zstandard bitstream', ...POINT_CODE];
const eager = lazyMarkers.filter((m) => gltfBuild.upFront.includes(m));
// glTF lines are 1 pixel wide: no wide-line code at all.
const gltfWide = WIDE_CODE.filter((m) => gltfBuild.upFront.includes(m) || gltfBuild.lazy.includes(m));
if (gltfWide.length) errors.push(`glTF app carries wide-line code: ${gltfWide.join(', ')}`);
const lazy = lazyMarkers.filter((m) => gltfBuild.lazy.includes(m));
if (eager.length || lazy.length !== lazyMarkers.length) errors.push(`glTF app loads on-demand decoders up front: ${eager.join(', ') || 'none'}; on demand: ${lazy.join(', ') || 'none'}`);
else ok.push(`glTF app: meshopt, Draco, Basis, Zstandard, PNG, JPEG, WebP and AVIF decoders, KTX2 reader and point vertex code load on demand (${(gltfBuild.upFrontBytes / 1024).toFixed(1)} KiB up front)`);

// KTX2 videos: their code ships only with apps that play one, and the transcoder still loads on demand.
{
	const app = splitBuild({ contents: "export { loadGLB, createKTX2Video } from './src/gltf/index.ts';" }, 'ktx2-video-app.ts');
	if (gltfBuild.upFront.includes('ktx2-video') || gltfBuild.lazy.includes('ktx2-video')) errors.push('glTF app without createKTX2Video() carries its code');
	else if (!app.upFront.includes('ktx2-video') || app.upFront.includes('global codebooks are not supported')) errors.push('control failed: a createKTX2Video() app should carry it, and the transcoder on demand');
	else ok.push(`glTF app without createKTX2Video(): none of its code (+${((app.upFrontBytes - gltfBuild.upFrontBytes) / 1024).toFixed(1)} KiB with it)`);
}

// The decoder helpers ship only with apps that call createDracoDecoder / createBasisTranscoder.
{
	const HELPERS = ['DracoDecoderModule', 'basis_transcoder.wasm'];
	const without = HELPERS.filter((m) => gltfBuild.upFront.includes(m) || gltfBuild.lazy.includes(m));
	const withHelpers = splitBuild({ contents: "export { loadGLB, createDracoDecoder, createBasisTranscoder } from './src/gltf/index.ts';" }, 'gltf-decoders-app.ts');
	const missing = HELPERS.filter((m) => !withHelpers.upFront.includes(m));
	if (without.length) errors.push(`glTF app without the decoder helpers carries them: ${without.join(', ')}`);
	else if (missing.length) errors.push(`control failed: the decoder helpers' app lacks ${missing.join(', ')}`);
	else ok.push(`glTF app without createDracoDecoder / createBasisTranscoder: none of their code (+${((withHelpers.upFrontBytes - gltfBuild.upFrontBytes) / 1024).toFixed(1)} KiB with them)`);
}

// Point and sprite code ships only with ather3d/primitives' points and sprites, and wide-line code only with wide
// lines (1-pixel lines need neither).
{
	const app = (src) => splitBuild({ contents: src }, 'primitives-app.ts').upFront;
	const has = (text, markers) => markers.filter((m) => text.includes(m));
	const all = [...POINT_CODE, ...WIDE_CODE];
	const meshes = app("export { Renderer, uploadGeometry, createBoxGeometry } from './src/renderer/index.ts';\nexport { Raycaster } from './src/spatial/index.ts';");
	const lines = app("export { Renderer } from './src/renderer/index.ts';\nexport { unlitMaterial } from './src/core/index.ts';\nexport { lineGeometry } from './src/primitives/index.ts';");
	const points = app("export { Renderer } from './src/renderer/index.ts';\nexport { pointsGeometry, pointsMaterial } from './src/primitives/index.ts';");
	const wide = app("export { Renderer } from './src/renderer/index.ts';\nexport { lineGeometry, lineMaterial } from './src/primitives/index.ts';");
	const thin = [...has(meshes, all), ...has(lines, all)];
	if (thin.length) errors.push(`apps without points, sprites or wide lines carry their code: ${thin.join(', ')}`);
	else if (has(points, POINT_CODE).length !== POINT_CODE.length || has(wide, WIDE_CODE).length !== WIDE_CODE.length) errors.push('control failed: points and wide-line apps should carry their code');
	else if (has(points, WIDE_CODE).length || has(wide, POINT_CODE).length) errors.push(`points apps carry wide-line code, or wide-line apps point code: ${[...has(points, WIDE_CODE), ...has(wide, POINT_CODE)].join(', ')}`);
	else ok.push(`points and sprites, and wide lines: each one's code only in apps that draw them (+${((points.length - lines.length) / 1024).toFixed(1)} and +${((wide.length - lines.length) / 1024).toFixed(1)} KiB minified over lineGeometry() and unlitMaterial())`);
}

// Each basic shape, control, loader and big-scene helper ships only with apps that use it: the core example orbits a box and carries none.
{
	const app = (names, module) => splitBuild({ contents: `export { ${names} } from './src/${module}/index.ts';` }, 'parts-app.ts').upFront;
	const FORMATS = { PLY: ['ply', 'not a PLY file'], PCD: ['pcd', 'not a PCD file'], XYZ: ['xyz', 'the XYZ file'], BVH: ['bvh', 'HIERARCHY'], VOX: ['vox', 'not a VOX file'], '3DS': ['tds', 'not a 3DS file'], '3MF': ['threemf', '3dmodel'], AMF: ['amf', 'constellation'], FBX: ['fbx', 'Kaydara'], Collada: ['collada', 'library_visual_scenes'], USD: ['usd', 'skel:skeleton'], MaterialX: ['materialx', 'not a MaterialX file'], VRML: ['vrml', 'not a VRML 2 file'], LDraw: ['ldraw', 'LDConfig'], MD2: ['md2', 'not an MD2 file'], 'G-code': ['gcode', '"G92"'], PDB: ['pdb', 'PDB file has no atoms'], OFF: ['off', 'not an OFF file'], VTK: ['vtk', 'has no PolyData'], Rhino: ['rhino', 'not a Rhino file'], LightWave: ['lwo', 'not a LightWave'], MDD: ['applyMDD', 'not an MDD file'], SVG: ['svg', 'not an SVG file'], STEP: ['step', 'NEXTASSEMBLYUSAGEOCCURRENCE'], IGES: ['iges', 'not an IGES file'], IFC: ['ifc', 'RELVOIDSELEMENT'], NRRD: ['nrrd', 'not an NRRD file'], 'OBJ writing': ['exportOBJ', 'MTL has no picture'], 'STL writing': ['exportSTL', 'STL has no'], 'PLY writing': ['exportPLY', 'PLY has no lines'], 'USDZ writing': ['exportUSDZ', 'AR Quick Look'] };
	const PARTS = { ...Object.fromEntries(Object.entries(FORMATS).map(([k, [, mark]]) => [k, [mark]])), 'the pan and zoom control': ['contextmenu'], 'the fly control': ['requestPointerLock'], 'the drag control': ['raycastNodeFirst'], 'the gizmo': ['turnStep'], batching: ['mergeBelow'], particles: ['copyWithin'], 'GPU particles': ['fract(INST'], 'particle collisions': ['friction'], 'particle bumping': ['83492791'], 'bounces ahead': ['precision:'], 'moving colliders': ['sweep:(({'], 'letter shaping': ['abvm blwm curs'], 'Khmer letters': ['cfar'], 'Burmese letters': ['mym2'], 'Sinhala letters': ['Sinh'], 'Tibetan letters': ['Tibt'], 'scripts in syllables': ['Cpmn'], 'joined scripts': ['Rohg'], 'Syriac letters': ['Syrc'], 'Thai letters': ['Laoo'], 'old Korean letters': ['ljmo'], 'lines that run down': ['u{10F00}'], 'letters that stand upright': ['1986359924'], "Apple's letter rules": ['ankr'], 'marks placed by shape': ['u1DCE'], 'font styles': ['nudge:'], 'Arabic letters': ['u08D3'], 'Indic letters': ['?init pres'], fonts: ['parseFont() needs'], 'PostScript outlines': ['readCFF is for'], 'web font unpacking': ['takes one font'], kerning: ['1801810542'], 'right-to-left order': ['u{10D40}'], 'letter tracing': ['127.5'], 'posed copies': [':posed'], tubes: ['a tube needs a path'], 'edge drawing': ['sharp'], text: ['measureText'], labels: ['clientWidth'], 'the GLB exporter': ['glTF has no sprites'], 'levels of detail': ['hysteresis'], 'mesh simplification': ['only triangles can be simplified'], 'the OBJ loader': ['the OBJ model draws without'], 'the STL loader': ['facet'] };
	const apps = { ...Object.fromEntries(Object.entries(FORMATS).map(([k, [name]]) => [k, app(name, 'formats')])), 'the pan and zoom control': app('OrbitController, panZoom', 'controls'), 'the fly control': app('FlyController', 'controls'), 'the drag control': app('dragNodes', 'controls'), 'the gizmo': app('TransformGizmo', 'controls'), batching: app('batchMeshes', 'optimize'), particles: app('createParticles', 'particles'), 'GPU particles': app('createGPUParticles', 'particles'), 'particle collisions': app('bounceOff, planeCollider, sphereCollider', 'particles'), fonts: app('parseFont, createTextGeometry', 'text'), 'particle bumping': app('bumpEachOther', 'particles'), 'bounces ahead': app('bounceAhead, planeCollider', 'particles'), 'moving colliders': app('movingCollider, planeCollider', 'particles'), 'letter shaping': app('shaperOf', 'text'), 'Khmer letters': app('khmer', 'text'), 'Burmese letters': app('myanmar', 'text'), 'Sinhala letters': app('sinhala', 'text'), 'Tibetan letters': app('tibetan', 'text'), 'scripts in syllables': app('otherScripts', 'text'), 'joined scripts': app('joinedScripts', 'text'), 'Syriac letters': app('syriac', 'text'), 'Thai letters': app('thai', 'text'), 'old Korean letters': app('hangul', 'text'), 'lines that run down': app('createColumnGeometry', 'text'), 'letters that stand upright': app('upright', 'text'), "Apple's letter rules": app('appleRules', 'text'), 'marks placed by shape': app('placeMarks', 'text'), 'font styles': app('atStyle', 'text'), 'Arabic letters': app('arabic', 'text'), 'Indic letters': app('indic', 'text'), 'PostScript outlines': app('readCFF', 'text'), 'web font unpacking': app('unpackFont', 'text'), kerning: app('kerningOf', 'text'), 'right-to-left order': app('visualOrder', 'text'), 'letter tracing': app('traceTextGeometry', 'text'), 'posed copies': app('posedCopy', 'animation'), tubes: app('createTubeGeometry', 'shapes'), 'edge drawing': app('edgesGeometry', 'primitives'), text: app('createText', 'text'), labels: app('createLabels', 'text'), 'the GLB exporter': app('exportGLB', 'gltf'), 'levels of detail': app('LODs', 'optimize'), 'mesh simplification': app('simplifyGeometry', 'optimize'), 'the OBJ loader': app('loadOBJ', 'obj'), 'the STL loader': app('loadSTL', 'stl') };
	const orbit = app('OrbitController', 'controls');
	const wrong = [];
	for (const [name, markers] of Object.entries(PARTS)) {
		if (markers.some((m) => cube.includes(m) || orbit.includes(m))) wrong.push(`an app with only OrbitController carries ${name}`);
		// All kinds of bounces have friction, both kinds of words are drawn on a canvas, and shaping sees to right-to-left words.
		const shared = { 'particle collisions': ['bounces ahead', 'moving colliders'], text: ['letter tracing'], 'right-to-left order': ['letter shaping'] };
		for (const [other, text] of Object.entries(apps)) if (!shared[name]?.includes(other) && markers.some((m) => text.includes(m) !== (other === name))) wrong.push(other === name ? `control failed: ${name} is missing from its own app` : `an app with ${other} carries ${name}`);
	}
	// The loader has no format in it, and USD's two forms wait until a file is in one of them.
	const loader = app('loadModel', 'formats'), known = Object.entries(FORMATS).filter(([, [, mark]]) => loader.includes(mark));
	if (known.length) wrong.push(`loadModel() alone carries ${known.map(([k]) => k).join(', ')}`);
	if (apps.USD.includes('is of the old version') || !splitBuild({ contents: "export { usd } from './src/formats/index.ts';" }, 'parts-app.ts').lazy.includes('is of the old version')) wrong.push('USD: the readers of its forms are not loaded on demand');
	// So does what few files of a format have: rare shapes, old versions, node graphs, rigs to write.
	const RARE = { 'FBX 6': ['fbx', 'LayerElementTexture'], 'MaterialX graphs in USD files': ['usd', 'iridescence_thickness'], 'USD lights': ['usd', 'DistantLight'], 'USD curves': ['usd', 'curveVertexCounts'], 'NURBS surfaces': ['fbx, usd, rhino', ' as alongCurve'], subdivision: ['fbx, usd, lwo', ' as subdivide'], 'Rhino solids without meshes': ['rhino', ' as solidOf'], 'cutting IFC solids': ['ifc', ' as carve'], 'curved faces in IFC files': ['ifc', ' as addFaces'], 'STEP notes': ['step', ' as notesOf'], 'IGES notes': ['iges', ' as drawNote'], 'IGES solids of blocks': ['iges', ' as solidsOf'], 'Rhino SubDs': ['rhino', ' as subdOf'], bzip2: ['nrrd', ' as bunzip'], 'what the browser paints of SVG files': ['svg', ' as pictureOf'], 'painting SVG files without a browser': ['svg', ' as painterOf'], 'filters of SVG files': ['svg', ' as applyFilter'], 'names of colors': ['svg', ' as namedColor'], 'IGES drawing sheets': ['iges', ' as putSheets'], 'which lines of IGES sheets are hidden': ['iges', ' as hider'], 'fonts of the computer': ['svg, step, iges', ' as systemFonts'], 'plain letters': ['svg, step, iges', ' as plainLetters'], 'nodes of LightWave materials': ['lwo', ' as mixLooks'], 'patterns of LightWave': ['lwo', ' as textureOf'], 'LightWave surfaces laid flat': ['lwo', ' as unfold'], 'pictures LightWave throws from the camera': ['lwo', ' as throwUVs'], 'pictures thrown onto LightWave surfaces': ['lwo', ' as placeUVs'], 'SVG gradients': ['svg', ' as paintGradient'], 'SVG text': ['svg', ' as writeText'], '3DS motion': ['tds', ' as moveAll'], 'LightWave 2018 surfaces': ['lwo', ' as nodeLooks'], 'skeletons in USDZ writing': ['exportUSDZ', 'SkelRoot'] };
	for (const [what, [name, mark]] of Object.entries(RARE)) {
		const { upFront, lazy } = splitBuild({ contents: `export { ${name} } from './src/formats/index.ts';` }, 'parts-app.ts');
		if (upFront.includes(mark) || !lazy.includes(mark)) wrong.push(`${what}: not loaded on demand`);
	}
	const splats = splitBuild({ contents: "export { createSplats } from './src/splats/index.ts';" }, 'parts-app.ts'), captures = splitBuild({ contents: "export { loadSplats, spz } from './src/splats/index.ts';" }, 'parts-app.ts');
	if (splats.upFront.includes('not an SPZ file') || !captures.upFront.includes('not an SPZ file') || cube.includes('splatSides') || !splats.upFront.includes('splatSides')) wrong.push('splats, or their readers, are carried by apps without them');
	if (/zstd frame|ather3d: zstd/i.test(captures.upFront)) wrong.push('SPZ: its unpacker is not loaded on demand');
	const sizes = Object.fromEntries(['createPlaneGeometry', 'createDiscGeometry', 'createTorusGeometry', 'createCapsuleGeometry', 'createLatheGeometry'].map((n) => [n, app(n, 'shapes').length]));
	const all = splitBuild({ contents: "export * from './src/shapes/index.ts';" }, 'parts-app.ts').upFront.length;
	for (const [n, size] of Object.entries(sizes)) if (size > all * 0.75) wrong.push(`${n}() alone is ${size} bytes of all the shapes' ${all}`);
	// Bevels: only with bevelEdges(), and nothing of them in solid letters without it.
	const flat = app('createExtrudeGeometry', 'shapes'), beveled = app('createExtrudeGeometry, bevelEdges', 'shapes');
	if (flat.includes('Math.PI/4') || apps.fonts.includes('Math.PI/4') || !beveled.includes('Math.PI/4')) wrong.push('extrusions without bevelEdges() carry its code, or the marker is gone');
	if (wrong.length) errors.push(...wrong);
	else ok.push(`basic shapes, controls, gizmo, batching, levels of detail, mesh simplification, OBJ, STL and every other file format: each only in apps that use it (${(sizes.createPlaneGeometry / 1024).toFixed(1)} KiB minified for a plane, ${(all / 1024).toFixed(1)} for every shape)`);
}

// Volumetric lighting, lens flares, 3D textures, stencil buffer, ready-made polyhedra, soft bodies and in-scene UI:
// none of their code ships in apps that don't use them.
{
	const app = (src) => splitBuild({ contents: src }, 'extras-app.ts').upFront;
	const ITEMS = {
		volumetricPass: ["export { PostProcessor, volumetricPass } from './src/postprocessing/index.ts';", 'volumetric:'],
		lensFlarePass: ["export { PostProcessor, lensFlarePass } from './src/postprocessing/index.ts';", 'flare:'],
		createVolumeTexture: ["export { createVolumeTexture } from './src/renderer/index.ts';", 'highp sampler3D'],
		useStencil: ["export { useStencil } from './src/renderer/index.ts';", 'stencilOp'],
		polyhedra: ["export { createIcosahedronGeometry, createPolyhedronGeometry } from './src/shapes/index.ts';", 'createPolyhedronGeometry'],
		createSoftBody: ["export { createSoftBody } from './src/physics/index.ts';", 'closed mesh'],
		ui: ["export { createPanel, createButton, createTextBox } from './src/ui/index.ts';", 'selectionchange'],
	};
	const stray = [];
	const sizes = [];
	for (const [name, [src, marker]] of Object.entries(ITEMS)) {
		if (cube.includes(marker)) stray.push(`minimal cube carries ${name} (${marker})`);
		const built = app(src);
		if (!built.includes(marker)) stray.push(`control failed: ${name} missing marker ${marker}`);
		sizes.push(`${name} ${(gzipSync(built).length / 1024).toFixed(1)}`);
	}
	// And none of it in apps that use another of them: a button has no typing, haze no flares, cloth no soft bodies.
	for (const [name, src, marker] of [
		['a button, a text box', "export { createButton } from './src/ui/index.ts';", 'selectionchange'],
		['a text box, a button', "export { createTextBox } from './src/ui/index.ts';", 'activeBackground'],
		['haze, flares', "export { PostProcessor, volumetricPass } from './src/postprocessing/index.ts';", 'flare:'],
		['bloom, haze', "export { PostProcessor, bloomPass } from './src/postprocessing/index.ts';", 'volumetric:'],
		['cloth, soft bodies', "export { createCloth } from './src/physics/index.ts';", 'closed mesh'],
		['3D textures, stencils', "export { createVolumeTexture } from './src/renderer/index.ts';", 'stencilOp'],
	]) if (app(src).includes(marker)) stray.push(`carried along: ${name}`);
	if (stray.length) errors.push(...stray);
	else ok.push(`volumetric, lens flares, 3D textures, stencil, polyhedra, soft bodies and in-scene UI tree-shaken out of minimal cube (KiB gzipped with deps: ${sizes.join(', ')})`);
}

const prod = bundle('examples/devtools-dev-only.ts', { 'import.meta.env.DEV': 'false' });
const dev = bundle('examples/devtools-dev-only.ts', { 'import.meta.env.DEV': 'true' });
if (leaks(prod).length) errors.push(`DEV=false bundle still contains devtools code: ${leaks(prod).join(', ')}`);
if (!leaks(dev).length) errors.push('control failed: DEV=true bundle should contain the bridge (marker check is not working)');
ok.push(`guarded app: DEV=false ${(prod.length / 1024).toFixed(1)} KiB (no bridge) vs DEV=true ${(dev.length / 1024).toFixed(1)} KiB (bridge +${((dev.length - prod.length) / 1024).toFixed(1)} KiB)`);

if (existsSync(path.join(root, 'dist/mcp-cli.mjs'))) {
	const cli = read('dist/mcp-cli.mjs');
	if (!cli.startsWith('#!/usr/bin/env node')) errors.push('dist/mcp-cli.mjs lost its shebang');
}

if (errors.length) {
	console.error('ather3d isolation check FAILED:\n  ' + errors.join('\n  '));
	process.exit(1);
}
console.log('ather3d isolation check passed:\n  ' + ok.join('\n  '));
