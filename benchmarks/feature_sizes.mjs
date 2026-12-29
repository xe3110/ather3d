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
	visit(Object.keys(outs).find((k) => outs[k].entryPoint === 'app.ts'));
	// What the app can load on demand: chunks its code imports with import(), and theirs. (esbuild also writes chunks
	// for import() calls that tree-shaking removed; nothing loads those.)
	const reachable = new Set();
	const reach = (k) => {
		if (reachable.has(k)) return;
		reachable.add(k);
		for (const i of outs[k].imports) reach(i.path);
	};
	for (const k of upFront) reach(k);
	const gz = (k) => gzipSync(files.get(k), { level: 9 }).length;
	return {
		up: [...upFront].reduce((n, k) => n + gz(k), 0),
		lazy: [...reachable].filter((k) => !upFront.has(k) && k.endsWith('.js')).map((k) => `${path.basename(k).replace(/-[A-Z0-9]+\.js$/, '')} ${KB(gz(k))} KB`),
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
	['Skin shading', from('skinMaterial', 'core')],
	['Custom shader graphs', from('customMaterial', 'core')],
	['VSM shadows', from('useVSMShadows', 'renderer')],
	['Per-light shadow map sizes (useShadowMapSizes())', from('useShadowMapSizes', 'renderer')],
	['Cascaded shadows (useCascadedShadows())', from('useCascadedShadows', 'renderer')],
	['Refraction (useRefraction())', from('useRefraction', 'renderer')],
	['Live textures (createLiveTexture())', from('createLiveTexture', 'renderer')],
	['Animated AVIF (createAnimatedAVIF())', from('createAnimatedAVIF', 'renderer')],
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
	['Rect area lights (useRectAreaLights())', from('useRectAreaLights', 'shading')],
	['Rect area light shadows (useRectAreaLightShadows()), next to rect area lights', from('useRectAreaLights, useRectAreaLightShadows', 'shading'), 'Rect area lights (useRectAreaLights())'],
	['Shadow culling (useShadowCulling())', from('useShadowCulling', 'shading')],
	['Light cutoff (useLightCutoff())', from('useLightCutoff', 'shading')],
	['Light cookies (useLightCookies())', from('useLightCookies', 'shading')],
	['Cube textures in built-in materials (useCubeMaps())', from('useCubeMaps', 'shading')],
	['Clustered lighting (useClusteredLighting())', from('useClusteredLighting', 'shading')],
	['Deferred lighting (useDeferredLighting())', from('useDeferredLighting', 'renderer')],
	['Tone mapping (useToneMapping())', from('useToneMapping', 'shading')],
	['All three effects', from('useFog, useClippingPlanes, useToneMapping', 'shading')],
	['Render targets', from('createRenderTarget, renderToTarget', 'renderer')],
	['Post-processing, PostProcessor alone', from('PostProcessor', 'postprocessing')],
	['Post-processing: toneMapPass()', from('PostProcessor, toneMapPass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: bloomPass()', from('PostProcessor, bloomPass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: fxaaPass()', from('PostProcessor, fxaaPass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: smaaPass()', from('PostProcessor, smaaPass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: taaPass()', from('PostProcessor, taaPass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: ssaoPass()', from('PostProcessor, ssaoPass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: depthOfFieldPass()', from('PostProcessor, depthOfFieldPass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: motionBlurPass()', from('PostProcessor, motionBlurPass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: ssrPass()', from('PostProcessor, ssrPass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: outlinePass()', from('PostProcessor, outlinePass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: vignettePass()', from('PostProcessor, vignettePass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: colorGradePass()', from('PostProcessor, colorGradePass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing, all passes', from('PostProcessor, bloomPass, fxaaPass, smaaPass, taaPass, ssaoPass, depthOfFieldPass, motionBlurPass, ssrPass, outlinePass, vignettePass, colorGradePass, toneMapPass, shaderPass', 'postprocessing')],
	['Post-processing, the passes of 0.9.0', from('PostProcessor, bloomPass, fxaaPass, vignettePass, colorGradePass, toneMapPass, shaderPass', 'postprocessing')],
	['Post-processing, FXAA only', from('PostProcessor, fxaaPass', 'postprocessing')],
	['WebXR', from('WebXRManager', 'xr')],
	['Raycasting', from('MeshBVH, Raycaster', 'spatial')],
	['One basic shape (createPlaneGeometry())', from('createPlaneGeometry', 'shapes')],
	['One basic shape (createCylinderGeometry())', from('createCylinderGeometry', 'shapes')],
	['One basic shape (createTorusGeometry())', from('createTorusGeometry', 'shapes')],
	['Turned profiles (createLatheGeometry())', from('createLatheGeometry', 'shapes')],
	['All basic shapes', "export * from './src/shapes/index.ts';"],
	['Pan, pinch and zoom (panZoom())', from('panZoom', 'controls')],
	['Flying and walking (FlyController)', from('FlyController', 'controls')],
	['Dragging objects (dragNodes())', from('dragNodes', 'controls')],
	['Dragging objects (dragNodes()), next to raycasting', from('dragNodes', 'controls').concat(from('MeshBVH, Raycaster', 'spatial')), 'Raycasting'],
	['Move, turn and scale handles (TransformGizmo)', from('TransformGizmo', 'controls')],
	['Batching (batchMeshes())', from('batchMeshes', 'optimize')],
	['Levels of detail (LODs)', from('LODs', 'optimize')],
	['Mesh simplification (simplifyGeometry())', from('simplifyGeometry', 'optimize')],
	['Automatic levels of detail (addAutoLOD()), next to LODs', from('LODs, addAutoLOD', 'optimize'), 'Levels of detail (LODs)'],
	['OBJ and MTL loading (loadOBJ())', from('loadOBJ', 'obj')],
	['OBJ geometry only (parseOBJ())', from('parseOBJ', 'obj')],
	['STL loading (loadSTL())', from('loadSTL', 'stl')],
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
	['embody(), next to animation', from('AnimationMixer, useMeshDeformation, embody', 'animation'), 'Animation and mesh deformation'],
	['createSkeletonHelper(), next to animation', from('AnimationMixer, useMeshDeformation, createSkeletonHelper', 'animation'), 'Animation and mesh deformation'],
	['glTF loading', from('loadGLB, loadGLTF', 'gltf')],
	['createKTX2Video(), next to glTF loading', from('loadGLB, loadGLTF, createKTX2Video', 'gltf'), 'glTF loading'],
	['createDracoDecoder, createBasisTranscoder, next to glTF loading', from('loadGLB, loadGLTF, createDracoDecoder, createBasisTranscoder', 'gltf'), 'glTF loading'],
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
