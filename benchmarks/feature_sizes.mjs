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
	['3D textures (createVolumeTexture())', from('createVolumeTexture', 'renderer')],
	['Stencil buffer (useStencil())', from('useStencil', 'renderer')],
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
	['Blend modes (additiveBlend)', from('additiveBlend', 'renderer')],
	['Blend modes, all six', from('additiveBlend, maxBlend, multiplyBlend, premultipliedBlend, screenBlend, subtractiveBlend', 'renderer')],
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
	['Post-processing: volumetricPass()', from('PostProcessor, volumetricPass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: lensFlarePass()', from('PostProcessor, lensFlarePass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: vignettePass()', from('PostProcessor, vignettePass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing: colorGradePass()', from('PostProcessor, colorGradePass', 'postprocessing'), 'Post-processing, PostProcessor alone'],
	['Post-processing, all passes', from('PostProcessor, volumetricPass, lensFlarePass, bloomPass, fxaaPass, smaaPass, taaPass, ssaoPass, depthOfFieldPass, motionBlurPass, ssrPass, outlinePass, vignettePass, colorGradePass, toneMapPass, shaderPass', 'postprocessing')],
	['Post-processing, the passes of 0.9.0', from('PostProcessor, bloomPass, fxaaPass, vignettePass, colorGradePass, toneMapPass, shaderPass', 'postprocessing')],
	['Post-processing, FXAA only', from('PostProcessor, fxaaPass', 'postprocessing')],
	['WebXR', from('WebXRManager', 'xr')],
	['Raycasting', from('MeshBVH, Raycaster', 'spatial')],
	['One basic shape (createPlaneGeometry())', from('createPlaneGeometry', 'shapes')],
	['One basic shape (createCylinderGeometry())', from('createCylinderGeometry', 'shapes')],
	['One basic shape (createTorusGeometry())', from('createTorusGeometry', 'shapes')],
	['One polyhedron (createIcosahedronGeometry())', from('createIcosahedronGeometry', 'shapes')],
	['All polyhedra', from('createPolyhedronGeometry, createTetrahedronGeometry, createOctahedronGeometry, createDodecahedronGeometry, createIcosahedronGeometry', 'shapes')],
	['Turned profiles (createLatheGeometry())', from('createLatheGeometry', 'shapes')],
	['Extrusions (createExtrudeGeometry())', from('createExtrudeGeometry', 'shapes')],
	['bevelEdges(), next to extrusions', from('createExtrudeGeometry, bevelEdges', 'shapes'), 'Extrusions (createExtrudeGeometry())'],
	['Tubes (createTubeGeometry())', from('createTubeGeometry', 'shapes')],
	['Tubes with smoothPath()', from('createTubeGeometry, smoothPath', 'shapes')],
	['Grid, axes and box edges', from('gridGeometry, axesGeometry, boxEdgesGeometry', 'primitives')],
	['edgesGeometry()', from('edgesGeometry', 'primitives')],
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
	['The model loader (loadModel()), without a format', from('loadModel', 'formats')],
	['PLY, next to loadModel()', from('loadModel, ply', 'formats'), 'The model loader (loadModel()), without a format'],
	['PCD, next to loadModel()', from('loadModel, pcd', 'formats'), 'The model loader (loadModel()), without a format'],
	['XYZ, next to loadModel()', from('loadModel, xyz', 'formats'), 'The model loader (loadModel()), without a format'],
	['BVH motion, next to loadModel()', from('loadModel, bvh', 'formats'), 'The model loader (loadModel()), without a format'],
	['VOX, next to loadModel()', from('loadModel, vox', 'formats'), 'The model loader (loadModel()), without a format'],
	['3DS, next to loadModel()', from('loadModel, tds', 'formats'), 'The model loader (loadModel()), without a format'],
	['3MF, next to loadModel()', from('loadModel, threemf', 'formats'), 'The model loader (loadModel()), without a format'],
	['AMF, next to loadModel()', from('loadModel, amf', 'formats'), 'The model loader (loadModel()), without a format'],
	['FBX, next to loadModel()', from('loadModel, fbx', 'formats'), 'The model loader (loadModel()), without a format'],
	['Collada, next to loadModel()', from('loadModel, collada', 'formats'), 'The model loader (loadModel()), without a format'],
	['KMZ (with Collada), next to loadModel()', from('loadModel, kmz', 'formats'), 'The model loader (loadModel()), without a format'],
	['USD and USDZ, next to loadModel()', from('loadModel, usd', 'formats'), 'The model loader (loadModel()), without a format'],
	['MaterialX, next to loadModel()', from('loadModel, materialx', 'formats'), 'The model loader (loadModel()), without a format'],
	['VRML 2, next to loadModel()', from('loadModel, vrml', 'formats'), 'The model loader (loadModel()), without a format'],
	['X3D (with VRML 2), next to loadModel()', from('loadModel, x3d', 'formats'), 'The model loader (loadModel()), without a format'],
	['LDraw, next to loadModel()', from('loadModel, ldraw', 'formats'), 'The model loader (loadModel()), without a format'],
	['MD2, next to loadModel()', from('loadModel, md2', 'formats'), 'The model loader (loadModel()), without a format'],
	['G-code, next to loadModel()', from('loadModel, gcode', 'formats'), 'The model loader (loadModel()), without a format'],
	['PDB, next to loadModel()', from('loadModel, pdb', 'formats'), 'The model loader (loadModel()), without a format'],
	['OFF, next to loadModel()', from('loadModel, off', 'formats'), 'The model loader (loadModel()), without a format'],
	['VTK, next to loadModel()', from('loadModel, vtk', 'formats'), 'The model loader (loadModel()), without a format'],
	['Rhino (3DM), next to loadModel()', from('loadModel, rhino', 'formats'), 'The model loader (loadModel()), without a format'],
	['LightWave (LWO), next to loadModel()', from('loadModel, lwo', 'formats'), 'The model loader (loadModel()), without a format'],
	['SVG, next to loadModel()', from('loadModel, svg', 'formats'), 'The model loader (loadModel()), without a format'],
	['STEP, next to loadModel()', from('loadModel, step', 'formats'), 'The model loader (loadModel()), without a format'],
	['IGES, next to loadModel()', from('loadModel, iges', 'formats'), 'The model loader (loadModel()), without a format'],
	['IFC, next to loadModel()', from('loadModel, ifc', 'formats'), 'The model loader (loadModel()), without a format'],
	['NRRD, next to loadModel()', from('loadModel, nrrd', 'formats'), 'The model loader (loadModel()), without a format'],
	['MDD (applyMDD())', from('applyMDD', 'formats')],
	['SVG shapes only (parseSVG())', from('parseSVG', 'formats')],
	['All those formats, next to loadModel()', from('loadModel, ply, pcd, xyz, bvh, vox, tds, threemf, amf, fbx, collada, kmz, usd, materialx, vrml, x3d, ldraw, md2, gcode, pdb, off, vtk, rhino, lwo, svg, step, iges, ifc, nrrd', 'formats'), 'The model loader (loadModel()), without a format'],
	['NRRD volumes, their surfaces and slices only', from('parseNRRD, volumeSurface, volumeSlice', 'formats')],
	['PLY geometry only (parsePLY())', from('parsePLY', 'formats')],
	['Writing OBJ (exportOBJ())', from('exportOBJ', 'formats')],
	['Writing STL (exportSTL())', from('exportSTL', 'formats')],
	['Writing PLY (exportPLY())', from('exportPLY', 'formats')],
	['Writing USDZ (exportUSDZ())', from('exportUSDZ', 'formats')],
	['Gaussian splats (createSplats())', from('createSplats', 'splats')],
	...['splat', 'splatPLY', 'spz', 'ksplat'].map((n) => [`loadSplats() with ${n}, next to splats`, from(`createSplats, loadSplats, ${n}`, 'splats'), 'Gaussian splats (createSplats())']),
	['A panel with words (createPanel(), label())', from('createPanel, label', 'ui')],
	['A button in the scene (createButton())', from('createButton', 'ui')],
	['A text box in the scene (createTextBox())', from('createTextBox', 'ui')],
	['Everything of ather3d/ui', "export * from './src/ui/index.ts';"],
	['Physics (createPhysics())', from('createPhysics', 'physics')],
	['Cloth, next to physics', from('createPhysics, createCloth', 'physics'), 'Physics (createPhysics())'],
	['Soft bodies, next to physics', from('createPhysics, createSoftBody', 'physics'), 'Physics (createPhysics())'],
	['Soft bodies, next to cloth', from('createPhysics, createCloth, createSoftBody', 'physics'), 'Cloth, next to physics'],
	['Lines (lineGeometry())', from('lineGeometry', 'primitives')],
	['Points and sprites', from('pointsGeometry, pointsMaterial, spriteGeometry, spriteMaterial', 'primitives')],
	['Wide lines (lineMaterial({ lineWidth }))', from('lineGeometry, lineMaterial', 'primitives')],
	['Particles (createParticles())', from('createParticles', 'particles')],
	['Particles, next to points and sprites', `${from('createParticles', 'particles')}\n${from('spriteGeometry, spriteMaterial', 'primitives')}`, 'Points and sprites'],
	['farthestFirst(), glowTexture(), next to particles', from('createParticles, farthestFirst, glowTexture', 'particles'), 'Particles (createParticles())'],
	['Bounces off planes and balls, next to particles', from('createParticles, bounceOff, planeCollider, sphereCollider', 'particles'), 'Particles (createParticles())'],
	['meshCollider(), next to bounces', from('createParticles, bounceOff, planeCollider, sphereCollider, meshCollider', 'particles'), 'Bounces off planes and balls, next to particles'],
	['GPU particles (createGPUParticles())', from('createGPUParticles', 'particles')],
	['GPU particles, next to particles', from('createParticles, createGPUParticles', 'particles'), 'Particles (createParticles())'],
	['bounceAhead(), next to GPU particles', from('createGPUParticles, bounceAhead, planeCollider, sphereCollider', 'particles'), 'GPU particles (createGPUParticles())'],
	['movingCollider(), next to bounces', from('createParticles, bounceOff, planeCollider, sphereCollider, movingCollider', 'particles'), 'Bounces off planes and balls, next to particles'],
	['movingCollider(), next to bounceAhead()', from('createGPUParticles, bounceAhead, planeCollider, sphereCollider, movingCollider', 'particles'), 'bounceAhead(), next to GPU particles'],
	['bumpEachOther(), next to GPU particles', from('createGPUParticles, bumpEachOther', 'particles'), 'GPU particles (createGPUParticles())'],
	['bumpEachOther(), next to particles', from('createParticles, bumpEachOther', 'particles'), 'Particles (createParticles())'],
	['Letters traced from the browser (traceTextGeometry())', from('traceTextGeometry', 'text')],
	['Solid letters (parseFont(), createTextGeometry())', from('parseFont, createTextGeometry', 'text')],
	['Solid letters, next to extrusions', `${from('parseFont, createTextGeometry', 'text')}\n${from('createExtrudeGeometry', 'shapes')}`, 'Extrusions (createExtrudeGeometry())'],
	...['kerningOf', 'readCFF', 'unpackFont', 'visualOrder', 'shaperOf', 'atStyle', 'createColumnGeometry', 'createColumnGeometry, upright'].map((n) => [`${n}(), next to solid letters`, from(`parseFont, createTextGeometry, ${n}`, 'text'), 'Solid letters (parseFont(), createTextGeometry())']),
	...['arabic', 'indic', 'khmer', 'myanmar', 'sinhala', 'tibetan', 'indic, khmer', 'indic, khmer, myanmar, sinhala, tibetan', 'otherScripts', 'joinedScripts', 'syriac', 'thai', 'hangul', 'arabic, hangul, indic, joinedScripts, khmer, myanmar, otherScripts, sinhala, syriac, thai, tibetan', 'placeMarks', 'appleRules'].map((n) => [`${n}, next to shaperOf()`, from(`parseFont, createTextGeometry, shaperOf, ${n}`, 'text'), 'shaperOf(), next to solid letters']),
	['Text (createText())', from('createText', 'text')],
	['HTML labels (createLabels())', from('createLabels', 'text')],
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
	['posedCopy(), next to animation', from('AnimationMixer, useMeshDeformation, posedCopy', 'animation'), 'Animation and mesh deformation'],
	['glTF loading', from('loadGLB, loadGLTF', 'gltf')],
	['GLB export (exportGLB())', from('exportGLB', 'gltf')],
	['exportGLB(), next to glTF loading', from('loadGLB, loadGLTF, exportGLB', 'gltf'), 'glTF loading'],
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
