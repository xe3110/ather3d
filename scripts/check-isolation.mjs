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
	const entry = Object.keys(outputs).find((k) => outputs[k].entryPoint);
	if (!entry) throw new Error(`${sourcefile}: entry chunk not found`);
	const seen = new Set();
	const visit = (k) => {
		if (seen.has(k)) return;
		seen.add(k);
		for (const imp of outputs[k].imports) if (imp.kind === 'import-statement') visit(imp.path);
	};
	visit(entry);
	const join = (keys) => keys.map(textOf).join('\n');
	return {
		upFront: join([...seen]),
		lazy: join(Object.keys(outputs).filter((k) => !seen.has(k))),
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
const unusedModelMarkers = ['band = floor', 'pow(ndh, shininess)', 'ccSpec', 'albedo.rgb + emissive', 'slot:"iridescenceThickness"', '.clearcoatRoughness??', 'albedo.rgb * mcColor', 'slot:"gradient"', 'slot:"matcap"'].filter((m) => cube.includes(m));
if (unusedModelMarkers.length) errors.push(`PBR-only example bundle contains unused shading models: ${unusedModelMarkers.join(', ')}`);
else ok.push('PBR-only example bundle: unused shading models (unlit, lambert, phong, toon, matcap, physical) tree-shaken out');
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
	const EXTRA = { timing: ['scaleTrack: factor'], sequences: ['createMorphSequenceClip: fps'], legacy: ['"scl"'] };
	const has = (text, markers) => markers.filter((m) => text.includes(m));
	const sceneOnly = app("export { importThreeScene } from './src/interop-three/index.ts';");
	const withClips = app("export { importThreeScene, importThreeAnimations } from './src/interop-three/index.ts';");
	const mixerOnly = app("export { AnimationMixer } from './src/animation/index.ts';");
	const withTools = app("export { AnimationMixer, subclip, createSkeletonHelper } from './src/animation/index.ts';");
	const withJSON = app("export { AnimationMixer, clipToJSON, clipFromJSON } from './src/animation/index.ts';");
	const withBezier = app("export { AnimationMixer, bezierInterpolant } from './src/animation/index.ts';");
	const extraApps = { timing: app("export { AnimationMixer, scaleClip } from './src/animation/index.ts';"), sequences: app("export { AnimationMixer, createMorphSequenceClips } from './src/animation/index.ts';"), legacy: app("export { AnimationMixer, clipFromJSON, clipJSONFromLegacy } from './src/animation/index.ts';") };
	const extraAll = Object.values(EXTRA).flat();
	const strays = Object.entries(EXTRA).flatMap(([k, m]) => [...has(mixerOnly, m), ...has(withJSON, m), ...has(withTools, m), ...Object.entries(extraApps).filter(([o]) => o !== k).flatMap(([, text]) => has(text, m))]);
	if (strays.length) errors.push(`apps carry shiftClip/scaleClip, morph sequence or old-JSON code they don't use: ${[...new Set(strays)].join(', ')}`);
	else if (Object.entries(EXTRA).some(([k, m]) => has(extraApps[k], m).length !== m.length)) errors.push('control failed: scaleClip / createMorphSequenceClips / clipJSONFromLegacy apps should carry their code');
	else ok.push(`shiftClip/scaleClip, createMorphSequenceClips and clipJSONFromLegacy: only in apps that use them (+${Object.values(extraApps).map((t) => ((t.length - mixerOnly.length) / 1024).toFixed(1)).join(' / +')} KiB minified, ${extraAll.length} markers)`);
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
const lazyMarkers = ['malformed EXT_meshopt_compression', 'not a KTX2 file', ...POINT_CODE];
const eager = lazyMarkers.filter((m) => gltfBuild.upFront.includes(m));
// glTF lines are 1 pixel wide: no wide-line code at all.
const gltfWide = WIDE_CODE.filter((m) => gltfBuild.upFront.includes(m) || gltfBuild.lazy.includes(m));
if (gltfWide.length) errors.push(`glTF app carries wide-line code: ${gltfWide.join(', ')}`);
const lazy = lazyMarkers.filter((m) => gltfBuild.lazy.includes(m));
if (eager.length || lazy.length !== lazyMarkers.length) errors.push(`glTF app loads on-demand decoders up front: ${eager.join(', ') || 'none'}; on demand: ${lazy.join(', ') || 'none'}`);
else ok.push(`glTF app: meshopt decoder, KTX2 reader and point vertex code load on demand (${(gltfBuild.upFrontBytes / 1024).toFixed(1)} KiB up front)`);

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
