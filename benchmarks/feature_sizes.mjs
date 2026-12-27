// What each opt-in feature adds to an app, as the Tree-shaking table in FEATURES.md gives it: the gzipped (level 9)
// bytes an app loads up front, bundled with esbuild code splitting (as Vite, Rollup and webpack split by
// default), for the minimal PBR cube app with the feature, minus the cube app alone. On-demand chunks are
// listed by name. Run: npm run audit:sizes
import { buildSync } from 'esbuild';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KB = (b) => (b / 1024).toFixed(2);

function measure(extra) {
	const r = buildSync({
		stdin: { contents: `export * from './examples/minimal-pbr-cube.ts';\n${extra}`, resolveDir: root, loader: 'ts', sourcefile: 'app.ts' },
		bundle: true,
		minify: true,
		splitting: true,
		format: 'esm',
		target: 'es2022',
		write: false,
		outdir: path.join(root, 'dist/feature-sizes'),
		metafile: true,
		logLevel: 'silent',
	});
	const files = new Map(r.outputFiles.map((f) => [path.relative(root, f.path), f.contents]));
	const outs = r.metafile.outputs;
	const upFront = new Set();
	const visit = (k) => {
		if (upFront.has(k)) return;
		upFront.add(k);
		for (const i of outs[k].imports) if (i.kind === 'import-statement') visit(i.path);
	};
	visit(Object.keys(outs).find((k) => outs[k].entryPoint));
	const gz = (k) => gzipSync(files.get(k), { level: 9 }).length;
	return {
		up: [...upFront].reduce((n, k) => n + gz(k), 0),
		lazy: Object.keys(outs).filter((k) => !upFront.has(k) && k.endsWith('.js')).map((k) => `${path.basename(k).replace(/-[A-Z0-9]+\.js$/, '')} ${KB(gz(k))} KB`),
	};
}

const from = (names, module) => `export { ${names} } from './src/${module}/index.ts';`;
const features = [
	['Unlit shading', from('unlitMaterial', 'core')],
	['Lambert shading', from('lambertMaterial', 'core')],
	['Phong shading', from('phongMaterial', 'core')],
	['Toon shading', from('toonMaterial', 'core')],
	['Matcap shading', from('matcapMaterial', 'core')],
	['Physical shading', from('physicalMaterial', 'core')],
	['Custom shader graphs', from('customMaterial', 'core')],
	['VSM shadows', from('useVSMShadows', 'renderer')],
	['Background textures', from('useBackgroundTextures', 'renderer')],
	['prefilterEnvironment()', from('prefilterEnvironment', 'renderer')],
	['decodeRGBE()', from('decodeRGBE', 'renderer')],
	['decodeEXR()', from('decodeEXR', 'renderer')],
	['useEXRZstd(), next to decodeEXR()', from('decodeEXR, useEXRZstd', 'renderer'), 'decodeEXR()'],
	['useEXRHTJ2K(), next to decodeEXR()', from('decodeEXR, useEXRHTJ2K', 'renderer'), 'decodeEXR()'],
	['lightProbeFromEnvironment()', from('lightProbeFromEnvironment', 'renderer')],
	['lightProbeFromEnvironment(), next to prefilterEnvironment()', from('prefilterEnvironment, lightProbeFromEnvironment', 'renderer'), 'prefilterEnvironment()'],
	['Reflection-probe baking', from('bakeReflectionProbes, updateReflectionProbes', 'renderer')],
	['Reflection-probe baking, next to prefilterEnvironment()', from('prefilterEnvironment, bakeReflectionProbes, updateReflectionProbes', 'renderer'), 'prefilterEnvironment()'],
	['Fog (useFog())', from('useFog', 'shading')],
	['Clipping planes (useClippingPlanes())', from('useClippingPlanes', 'shading')],
	['Tone mapping (useToneMapping())', from('useToneMapping', 'shading')],
	['All three effects', from('useFog, useClippingPlanes, useToneMapping', 'shading')],
	['Render targets', from('createRenderTarget, renderToTarget', 'renderer')],
	['Post-processing, all passes', from('PostProcessor, bloomPass, fxaaPass, vignettePass, colorGradePass, toneMapPass, shaderPass', 'postprocessing')],
	['Post-processing, FXAA only', from('PostProcessor, fxaaPass', 'postprocessing')],
	['WebXR', from('WebXRManager', 'xr')],
	['Raycasting', from('MeshBVH, Raycaster', 'spatial')],
	['Lines (lineGeometry())', from('lineGeometry', 'primitives')],
	['Points and sprites', from('pointsGeometry, pointsMaterial, spriteGeometry, spriteMaterial', 'primitives')],
	['Wide lines (lineMaterial({ lineWidth }))', from('lineGeometry, lineMaterial', 'primitives')],
	['Animation and mesh deformation', from('AnimationMixer, useMeshDeformation', 'animation')],
	['subclip, smoothTrack, retargetClip, groupClip, next to animation', from('AnimationMixer, useMeshDeformation, subclip, smoothTrack, retargetClip, groupClip', 'animation'), 'Animation and mesh deformation'],
	['optimizeClip, trimClip, validateClip, resetDuration, findClip, createMorphSequenceClip, next to animation', from('AnimationMixer, useMeshDeformation, optimizeClip, trimClip, validateClip, resetDuration, findClip, createMorphSequenceClip', 'animation'), 'Animation and mesh deformation'],
	['clipToJSON, clipFromJSON, next to animation', from('AnimationMixer, useMeshDeformation, clipToJSON, clipFromJSON', 'animation'), 'Animation and mesh deformation'],
	['shiftClip, scaleClip, next to animation', from('AnimationMixer, useMeshDeformation, shiftClip, scaleClip', 'animation'), 'Animation and mesh deformation'],
	['createMorphSequenceClips, next to animation', from('AnimationMixer, useMeshDeformation, createMorphSequenceClips', 'animation'), 'Animation and mesh deformation'],
	['clipJSONFromLegacy, next to clipToJSON and clipFromJSON', from('AnimationMixer, useMeshDeformation, clipToJSON, clipFromJSON, clipJSONFromLegacy', 'animation'), 'clipToJSON, clipFromJSON, next to animation'],
	['booleanProperty, textProperty, textTrack, bezierInterpolant, next to animation', from('AnimationMixer, useMeshDeformation, booleanProperty, textProperty, textTrack, bezierInterpolant', 'animation'), 'Animation and mesh deformation'],
	['createSkeletonHelper(), next to animation', from('AnimationMixer, useMeshDeformation, createSkeletonHelper', 'animation'), 'Animation and mesh deformation'],
	['glTF loading', from('loadGLB, loadGLTF', 'gltf')],
	['Three.js scene import', from('importThreeScene', 'interop-three')],
	['Three.js scene import + animation', `${from('importThreeScene', 'interop-three')}\n${from('AnimationMixer', 'animation')}`],
	['importThreeAnimations(), next to scene import and animation', `${from('importThreeScene, importThreeAnimations', 'interop-three')}\n${from('AnimationMixer', 'animation')}`, 'Three.js scene import + animation'],
];

const core = measure('');
console.log(`Core (minimal PBR cube): ${KB(core.up)} KB up front; on demand: ${core.lazy.join(', ')}`);
const up = new Map();
for (const [name, code, over] of features) {
	const m = measure(code);
	up.set(name, m.up);
	console.log(`${name.padEnd(60)} +${KB(m.up - (over ? up.get(over) : core.up))} KB${m.lazy.length ? `; on demand: ${m.lazy.join(', ')}` : ''}`);
}
