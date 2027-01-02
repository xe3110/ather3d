import test from 'node:test';
import assert from 'node:assert/strict';

import {
	ResourceRegistry,
	SceneGraph,
	SceneNode,
	customMaterial,
	lambertMaterial,
	matcapMaterial,
	pbrMaterial,
	phongMaterial,
	physicalMaterial,
	skinMaterial,
	toonMaterial,
	unlitMaterial,
} from '../src/core/index.ts';
import type { CameraAttachment, GeometryData, MaterialData, MeshAttachment, ResourceHandle, SpotLightAttachment, TextureData, TextureTransform } from '../src/core/index.ts';
import {
	HeadlessMockBackend,
	WebGL2Backend,
	WebGPUBackend,
	type CompressedTextureFormat,
	type GPUCanvasContextLike,
	type GPUDeviceLike,
	type PipelineDescriptor,
	type ShaderDescriptor,
} from '../src/hal/index.ts';
import {
	clamp,
	compileShadowToGLSL300,
	compileShadowToWGSL,
	compileShadowCasterToGLSL300,
	compileShadowCasterToWGSL,
	compileToGLSL300,
	sampleTexture,
	compileToWGSL,
	createCustomMaterial,
	createLambertMaterial,
	createMatcapMaterial,
	createPhongMaterial,
	createPhysicalMaterial,
	createStandardPBRMaterial,
	createToonMaterial,
	createUnlitMaterial,
	customParams,
	physicalShading,
	skinShading,
	FRAME_LAYOUT,
	MATERIAL_TEXTURE_SLOTS,
	textureSlotsOf,
	materialTextureKey,
	MATERIAL_UNIFORM_FLOATS,
	LIGHT_TABLE_WIDTH,
	createVSMShaders,
	createBackgroundShaders,
	useClippingPlanes,
	useExtraMaps,
	useFog,
	useClusteredLighting,
	effects,
	useLightCookies,
	useLightCutoff,
	useRectAreaLights,
	useRectAreaLightShadows,
	useShadowCulling,
	useToneMapping,
	type ToneMapping,
	dot,
	f32,
	mix,
	pow,
	sub,
	swizzle1,
	swizzle3,
	uniform,
	uv,
	vec3f,
	vec4FromVec3,
	viewDir,
	worldNormal,
} from '../src/shading/index.ts';
import { createClusterBuilder } from '../src/shading/cluster-compute.ts';
import { brotliCompressSync, brotliDecompressSync, deflateSync, gzipSync, inflateSync } from 'node:zlib';
import { MeshBVH, Raycaster, type RaycastHit } from '../src/spatial/index.ts';
import { appleRules, arabic, atStyle, createColumnGeometry, createLabels, createTextGeometry, hangul, indic, joinedScripts, kerningOf, khmer, myanmar, otherScripts, parseFont, placeMarks, type Font, readCFF, shaperOf, sinhala, syriac, thai, tibetan, traceTextGeometry, unpackFont, upright, visualOrder } from '../src/text/index.ts';
import { unbrotli } from '../src/text/brotli.ts';
import { loadWords } from '../src/text/brotli-words.ts';
import { APPLE, APPLE_LINES, FOUR, FOUR_LINES, MARKS, MORE, MORE_LINES, SHAPED, TINY, VARIABLE, VARY, VARY_LINES } from './fixtures/fonts.ts';
import { bounceAhead, bounceOff, bumpEachOther, createGPUParticles, createParticles, farthestFirst, glowTexture, meshCollider, movingCollider, planeCollider, sphereCollider, type Particles } from '../src/particles/index.ts';
import { additiveBlend, multiplyBlend, subtractiveBlend, createAnimatedAVIF, 	Renderer,
	bakeReflectionProbes,
	updateReflectionProbes,
	createBoxGeometry,
	createCheckerTexture,
	createRenderTarget,
	renderToTarget,
	createSphereGeometry,
	decodeEXR,
	useEXRHTJ2K,
	useEXRZstd,
	decodeRGBE,
	lightProbeFromEnvironment,
	prefilterEnvironment,
	registerMaterial,
	registerMeshDeformer,
	useBackgroundTextures,
	useVSMShadows,
	uploadGeometry,
	uploadTexture,
	packShadowTiles,
	useCascadedShadows,
	useDeferredLighting,
	useShadowMapSizes,
	type GpuMeshDeformer,
	uploadedTexture,
} from '../src/renderer/index.ts';
import { LODs, addAutoLOD, batchMeshes, simplifyGeometry } from '../src/optimize/index.ts';
import { buildOBJ, parseMTL, parseOBJ } from '../src/obj/index.ts';
import { amf, applyMDD, buildModel, bvh, collada, exportOBJ, exportPLY, exportSTL, exportUSDZ, extrudeSVG, fbx, gcode, kmz, ldraw, loadModel, lwo, materialx, md2, off, parsePCD, parsePDB, parsePLY, parseSVG, parseXYZ, pcd, pdb, ply, rhino, svg, tds, threemf, usd, vox, vrml, vtk, x3d, type Model, type ModelMap, type ModelMesh, type ModelReader, type ModelSource, ifc, iges, nrrd, parseNRRD, step, volumeSlice, volumeSurface } from '../src/formats/index.ts';
import { ksplat, createSplats, splat, splatPLY, spz, type SplatData } from '../src/splats/index.ts';
import { FILES } from './fixtures/formats.ts';
import { unzip } from '../src/formats/zip.ts';
import { USDA, USDC } from './fixtures/usd.ts';
import { parseSTL } from '../src/stl/index.ts';
import { FlyController, OrbitController, TransformGizmo, dragNodes, panZoom, pointerRay, type FlyControllerOptions, type Placement } from '../src/controls/index.ts';
import { bevelEdges, createExtrudeGeometry, createTubeGeometry, smoothPath, createCapsuleGeometry, createConeGeometry, createCylinderGeometry, createDiscGeometry, createLatheGeometry, createPlaneGeometry, createTorusGeometry } from '../src/shapes/index.ts';
import { deformedBounds } from '../src/animation/gpu-deform.ts';
import { computeAABBFromPositions, createMat4, multiplyMat4, normalizeVec3, orthoZeroToOne, quatFromAxisAngle, type Vec3,
	normalMatrixFromMat4,
	transformPoint,
	transformDirection,
	composeInstanceMatrices,
} from '../src/math/index.ts';
import {
	AnimationMixer,
	bezierInterpolant,
	booleanProperty,
	textProperty,
	textTrack,
	valuesPerKey,
	type Interpolant,
	clipFromJSON,
	clipToJSON,
	computeSkinMatrices,
	createMorphSequenceClip,
	createMorphSequenceClips,
	clipJSONFromLegacy,
	morphColors,
	scaleClip,
	scaleTrack,
	shiftClip,
	shiftTrack,
	createSkeletonHelper,
	deformGeometry,
	evaluateTrack,
	findClip,
	groupClip,
	optimizeClip,
	resetDuration,
	trimClip,
	validateClip,
	jointInfluences,
	makeClipAdditive,
	retargetClip,
	smoothTrack,
	subclip,
	embody,
	type EmbodyOptions,
	scalarProperty,
	useMeshDeformation,
	vectorProperty,
	type AnimationClip,
	type AnimationFinishedEvent,
	type AnimationLoopEvent,
	type KeyframeTrack,
	posedCopy,
} from '../src/animation/index.ts';
import { createBasisTranscoder, createDracoDecoder, createKTX2Video, exportGLB, loadGLB, loadGLTF, parseGLB, type DracoAttributeRequest, type KTX2Info } from '../src/gltf/index.ts';
import { readFileSync } from 'node:fs';
import { decodeMeshopt } from '../src/gltf/meshopt.ts';
import { readKTX2 } from '../src/gltf/ktx2.ts';
import { khrMeshoptBin, khrMeshoptExpected, khrMeshoptGLTF, meshoptBin, meshoptExpected, meshoptGLTF } from './fixtures/meshopt.ts';
import { cloudDraco, edgebreakerDraco, kdTreeDraco, sequentialDraco, valenceDraco } from './fixtures/draco.ts';
import { baselineJPEG, progressiveJPEG } from './fixtures/jpeg.ts';
import { etc1sKTX2, opaqueKTX2, uastcKTX2, videoETC1S, videoMipmaps, videoUASTC } from './fixtures/ktx2.ts';
import { animatedAVIF, avifFiles, layeredAVIF, richAVIF, wideAVIF } from './fixtures/avif.ts';
import { losslessWebP, lossyWebP } from './fixtures/webp.ts';
import { B44, B44A, DWAA, DWAB, NONE, PIZ, PXR24, RLE, ZIP, ZIPS, ZSTD, halfBits, writeEXR, type WPart } from './exr-writer.ts';
import { ht256EXR, ht32EXR, htYCEXR, lj2kEXR, lj2kFloatEXR, lj2kLegacyEXR } from './fixtures/exr.ts';
import { axesGeometry, boxEdgesGeometry, edgesGeometry, gridGeometry, lineGeometry, lineIndices, lineMaterial, pointsGeometry, pointsMaterial, spriteGeometry, spriteMaterial, usePrimitives } from '../src/primitives/index.ts';
import { raycastSprite } from '../src/spatial/index.ts';
import { importThreeAnimations, importThreeGeometry, importThreeLight, importThreeMaterial, importThreeRendererSettings, importThreeScene, importThreeTexture, threeFovRad, whenThreeImagesReady } from '../src/interop-three/index.ts';
import { runMinimalPBRCube } from '../examples/minimal-pbr-cube.ts';
import { PostProcessor, bloomPass, colorGradePass, depthOfFieldPass, drawDepthQuad, fxaaPass, motionBlurPass, outlinePass, shaderPass, smaaPass, ssaoPass, ssrPass, taaPass, toneMapPass, vignettePass, type PostPassContext } from '../src/postprocessing/index.ts';
import { toWGSL } from '../src/shading/dual.ts';
import { WebXRManager, xrProjectionToClipSpace, type XRFrameLike, type XRSessionLike } from '../src/xr/index.ts';
import type { ThreeAnimationClipLike, ThreeGeometryLike, ThreeKeyframeTrackLike, ThreeMaterialLike, ThreeObject3DLike, ThreeTextureLike } from '../src/interop-three/index.ts';
import type { GPUPipelineRef, TextureDescriptor } from '../src/hal/index.ts';

/** The backend's last light table: light `i`'s 16 floats from `i * 16`. */
const lightsOf = (b: HeadlessMockBackend): Float32Array => b.lastLightData!;
/** Shadow tile `t`'s 24 floats in the backend's last light table: its view-projection, atlas rect and `[bias, normalBias, 1 / far, intensity]`. */
const tileOf = (b: HeadlessMockBackend, t: number): Float32Array => {
	const at = (b.lastFrameUniforms![FRAME_LAYOUT.lightTable]! + t * 6) * 4;
	return b.lastLightData!.subarray(at, at + 24);
};

// Plain-object fixtures that match the *shape* of a Three.js scene. The interop
// layer is structural, so the test suite needs no copy of Three.js at all.
const xform = () => ({ position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
const boxLikeGeometry = (size: number): ThreeGeometryLike => {
	const box = createBoxGeometry(size);
	return {
		attributes: { position: { array: box.positions, itemSize: 3 }, normal: { array: box.normals, itemSize: 3 } },
		index: { array: box.indices, itemSize: 1 },
	};
};
const stdLikeMaterial = (): ThreeMaterialLike => ({ color: { r: 0.2, g: 0.4, b: 1 }, roughness: 0.4, metalness: 0.2, opacity: 1 });

test('ResourceHandle ref-counting & Symbol.dispose protect shared assets and leak 0 bytes', async () => {
	const registry = new ResourceRegistry();
	const scene = new SceneGraph(registry);
	const backend = new HeadlessMockBackend();
	const renderer = new Renderer({ backend });
	await renderer.init();

	let geoDisposed = false;
	const rawGeo = createBoxGeometry(1);
	const geo = registry.create('SharedBox', rawGeo, 1024, () => {
		geoDisposed = true;
	});
	const mat = registerMaterial(scene, 'SharedMat', {
		baseColor: [1, 0.5, 0.2, 1],
		metallic: 0.1,
		roughness: 0.5,
		castsShadow: true,
	});

	const meshA = new SceneNode({
		name: 'A',
		attachment: { kind: 'mesh', geometry: geo, material: mat, castShadow: true, receiveShadow: true },
	});
	const meshB = new SceneNode({
		name: 'B',
		attachment: { kind: 'mesh', geometry: geo, material: mat, castShadow: true, receiveShadow: true },
	});
	scene.add(meshA);
	scene.add(meshB);

	// Creator + meshA + meshB = 3 refs
	assert.equal(geo.refCount, 3);
	geo.release(); // caller drops ownership
	mat.release();
	assert.equal(geo.refCount, 2);

	meshA.dispose();
	assert.equal(geoDisposed, false, 'shared geometry survives meshA disposal');
	assert.equal(geo.refCount, 1);

	meshB.dispose();
	assert.equal(geoDisposed, true, 'shared geometry freed once last owner disposes');
	assert.equal(registry.allocatedBytes, 0);
	assert.equal(registry.liveCount, 0);

	renderer.dispose();
});

test('MaterialGraph compiles identical PBR + shadow AST to WGSL and GLSL 300 es', () => {
	const mat = createStandardPBRMaterial({ baseColor: [0.3, 0.6, 0.9, 1], metallic: 0.5, roughness: 0.25 });
	const wgsl = compileToWGSL(mat);
	const glsl = compileToGLSL300(mat);

	assert.match(wgsl, /@vertex/);
	assert.match(wgsl, /@fragment/);
	assert.match(wgsl, /textureSampleCompare/);
	assert.match(wgsl, /u_baseColor: vec4f/);

	assert.match(glsl.vertex, /^#version 300 es/);
	assert.match(glsl.fragment, /^#version 300 es/);
	assert.match(glsl.fragment, /sampler2DShadow u_shadowMap/);
	assert.match(glsl.fragment, /uniform vec4 u_baseColor/);
});

test('Bump, displacement, light and environment map code loads on demand, the first time a material uses one, with no call and no warning', async () => {
	// Must run before any other test that uses these maps: once loaded, the code stays loaded.
	const backend = new HeadlessMockBackend();
	const shaders: ShaderDescriptor[] = [];
	const createShader = backend.createShader.bind(backend);
	backend.createShader = (d) => (shaders.push(d), createShader(d));
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const solid = (n: number): TextureData => ({ width: 2, height: 2, format: 'rgba8unorm', data: new Uint8Array(16).fill(n) });
	const t = (name: string) => uploadTexture(scene, renderer, name, solid(128));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const rich = registerMaterial(scene, 'Rich', pbrMaterial({
		alphaTexture: t('A'), roughnessTexture: t('R'), bumpTexture: t('B'), displacementTexture: t('D'), lightMapTexture: t('L'), envMapTexture: t('E'),
	}));
	const envOnly = registerMaterial(scene, 'SceneEnv', lambertMaterial({ baseColor: [1, 1, 1, 1] }));
	scene.environment = t('Sky');
	scene.add(new SceneNode({ name: 'M1', attachment: { kind: 'mesh', geometry: box, material: rich, castShadow: false, receiveShadow: false } }));
	scene.add(new SceneNode({ name: 'M2', attachment: { kind: 'mesh', geometry: box, material: envOnly, castShadow: false, receiveShadow: false } }));

	const warn = console.warn;
	const warnings: string[] = [];
	console.warn = (m: string) => warnings.push(m);
	try {
		// The first frame starts the load; frames drawn before it arrives leave the maps out.
		renderer.render(scene, cam, 1);
		renderer.render(scene, cam, 1);
		const before = shaders.map((d) => d.wgsl + d.glslVertex + d.glslFragment).join('\n');
		for (const gone of ['perturbBump', 'displacementTex', 'lightMapTex', 'envMapTex', 'sampleEnv'])
			assert.ok(!before.includes(gone), `${gone} is left out until its code has loaded`);
		assert.match(before, /alphaTex[\s\S]*roughnessTex/, 'alpha and roughness maps need no registration');
		// The compiler alone ignores them too.
		const g = createStandardPBRMaterial({ textures: [{ slot: 'bump' }, { slot: 'envMap' }, { slot: 'displacement' }] });
		assert.ok(!/perturbBump|sampleEnv|envMapTex|displacementTex/.test(compileToWGSL(g) + compileToGLSL300(g).vertex + compileToGLSL300(g).fragment));
		// Sky and cube backgrounds sample like environment maps, so their shaders wait for the same code; screen ones don't.
		assert.throws(() => createBackgroundShaders('sky'), /await useExtraMaps\(\) first/);
		assert.match(createBackgroundShaders('screen').wgsl, /uvXform/);

		// No call: the load the first frame started arrives, and the next frame draws the maps.
		await new Promise((r) => setTimeout(r, 0));
		shaders.length = 0;
		renderer.render(scene, cam, 1);
		const after = shaders.map((d) => d.wgsl + d.glslVertex + d.glslFragment).join('\n');
		for (const back of ['perturbBump', 'displacementTex', 'lightMapTex', 'envMapTex', 'fn sampleEnv', 'vec3 sampleEnv', 'fn envBRDF'])
			assert.ok(after.includes(back), `${back} compiles once its code has loaded`);
		assert.equal(shaders.length, 2, 'both materials get new pipelines (the lambert one samples scene.environment)');
		assert.match(shaders[1]!.wgsl, /envDiffuse\(N\) \* ao \* mat\.u_envMapIntensity/);
		assert.equal(warnings.length, 0, 'no warnings');
		await useExtraMaps(); // resolves at once now, and changes nothing
		shaders.length = 0;
		renderer.render(scene, cam, 1);
		assert.equal(shaders.length, 0, 'no new pipelines after useExtraMaps()');
	} finally {
		console.warn = warn;
	}
});

test('MeshBVH matches brute-force Möller–Trumbore across 100 random rays', () => {
	const sphere = createSphereGeometry(1.5, 24, 16);
	const bvh = new MeshBVH(sphere);
	const pos = sphere.positions;
	const idx = sphere.indices;

	const brute = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number => {
		let best = Infinity;
		for (let t = 0; t < idx.length; t += 3) {
			const i0 = idx[t]! * 3, i1 = idx[t + 1]! * 3, i2 = idx[t + 2]! * 3;
			const v0x = pos[i0]!, v0y = pos[i0 + 1]!, v0z = pos[i0 + 2]!;
			const e1x = pos[i1]! - v0x, e1y = pos[i1 + 1]! - v0y, e1z = pos[i1 + 2]! - v0z;
			const e2x = pos[i2]! - v0x, e2y = pos[i2 + 1]! - v0y, e2z = pos[i2 + 2]! - v0z;
			const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
			const a = e1x * hx + e1y * hy + e1z * hz;
			if (a > -1e-9 && a < 1e-9) continue;
			const f = 1 / a;
			const sx = ox - v0x, sy = oy - v0y, sz = oz - v0z;
			const u = f * (sx * hx + sy * hy + sz * hz);
			if (u < 0 || u > 1) continue;
			const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
			const v = f * (dx * qx + dy * qy + dz * qz);
			if (v < 0 || u + v > 1) continue;
			const dist = f * (e2x * qx + e2y * qy + e2z * qz);
			if (dist > 1e-6 && dist < best) best = dist;
		}
		return best;
	};

	const hit: RaycastHit = { node: null, triangleIndex: -1, distance: 0, point: [0, 0, 0], u: 0, v: 0 };
	let seed = 42;
	const rand = (): number => {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		return seed / 0xffffffff;
	};

	let matchedHits = 0;
	for (let r = 0; r < 100; r++) {
		const ox = (rand() - 0.5) * 4;
		const oy = (rand() - 0.5) * 4;
		const oz = 5;
		let dx = (rand() - 0.5) * 0.6;
		let dy = (rand() - 0.5) * 0.6;
		let dz = -1;
		const len = Math.hypot(dx, dy, dz);
		dx /= len; dy /= len; dz /= len;

		const refDist = brute(ox, oy, oz, dx, dy, dz);
		const bvhHit = bvh.raycastLocalFirst(ox, oy, oz, dx, dy, dz, Infinity, hit);
		assert.equal(bvhHit, refDist < Infinity, `ray ${r} hit mismatch`);
		if (bvhHit) {
			matchedHits++;
			assert.ok(Math.abs(hit.distance - refDist) < 1e-4, `ray ${r} distance mismatch`);
		}
	}
	assert.ok(matchedHits > 10, `expected >10 sphere hits, got ${matchedHits}`);
});

test('SceneNode dirty-epoch updates skip clean subtrees & 64-bit bigint layers do not wrap', () => {
	const scene = new SceneGraph();
	const groupA = new SceneNode({ name: 'A' });
	const groupB = new SceneNode({ name: 'B' });
	const leaves: SceneNode[] = [];
	for (let i = 0; i < 50; i++) {
		const n = new SceneNode({ name: `L${i}`, layerMask: 1n << 40n });
		(i < 25 ? groupA : groupB).add(n);
		leaves.push(n);
	}
	scene.add(groupA);
	scene.add(groupB);

	scene.update();
	assert.equal(scene.update(), 0, 'clean tree visits 0 nodes');

	leaves[0]!.setPosition(3, 0, 0);
	const visited = scene.update();
	assert.equal(visited, 3, 'only root -> groupA -> leaf0 visited');

	// Verify 64-bit layerMask bit 40 is distinct from bit 8 (which wraps in 32-bit int!)
	assert.equal((leaves[0]!.layerMask & (1n << 40n)) !== 0n, true);
	assert.equal((leaves[0]!.layerMask & (1n << 8n)) !== 0n, false);

	// Raycaster ignores node outside mask
	const rc = new Raycaster();
	rc.layerMask = 1n << 8n;
	assert.equal(rc.raycastNodeFirst(scene.root, { origin: [0, 0, 5], direction: [0, 0, -1] }, {
		node: null, triangleIndex: -1, distance: 0, point: [0, 0, 0], u: 0, v: 0,
	}), false);
});

test('HeadlessMockBackend replays retained descriptors on device.lost recovery', async () => {
	const backend = new HeadlessMockBackend();
	const renderer = new Renderer({ backend });
	await renderer.init();
	const scene = new SceneGraph();
	const geo = uploadGeometry(scene, renderer, 'Cube', createBoxGeometry(1));
	assert.ok(geo.byteLength > 0);

	let lossEvents = 0;
	backend.onDeviceLost(() => { lossEvents++; });
	backend.simulateDeviceLoss('driver reset');
	assert.equal(backend.isLost, true);
	assert.equal(lossEvents, 1);

	const replayed = await backend.recoverFromDeviceLoss();
	assert.equal(backend.isLost, false);
	assert.equal(backend.recoveryCount, 1);
	assert.ok(replayed >= 5, `expected buffers/textures/shaders/pipelines replayed, got ${replayed}`);

	geo.release();
	scene.dispose();
	renderer.dispose();
});

test('Zero-copy importThreeScene shares Float32Array buffer & minimal-pbr-cube leaks 0 bytes', async () => {
	const threeGeo = boxLikeGeometry(1);
	const threeMat = stdLikeMaterial();
	const threeMesh: ThreeObject3DLike = { ...xform(), name: 'ImportedCube', children: [], geometry: threeGeo, material: threeMat };
	const twinMesh: ThreeObject3DLike = { ...xform(), name: 'Twin', children: [], geometry: threeGeo, material: threeMat };
	const threeScene: ThreeObject3DLike = { ...xform(), name: 'Scene', children: [threeMesh, twinMesh] };

	const atherScene = new SceneGraph();
	const imported = importThreeScene(threeScene, atherScene);
	const meshNode = imported.children[0]!;
	assert.equal(meshNode.name, 'ImportedCube');
	assert.equal(meshNode.attachment?.kind, 'mesh');
	if (meshNode.attachment?.kind === 'mesh') {
		assert.equal(
			meshNode.attachment.geometry.value.positions.buffer,
			threeGeo.attributes.position!.array.buffer,
			'zero-copy Float32Array backing buffer shared directly',
		);
		const twin = imported.children[1]!;
		assert.ok(twin.attachment?.kind === 'mesh' && twin.attachment.geometry === meshNode.attachment.geometry, 'shared geometry deduplicated to one handle');
	}
	atherScene.dispose();

	// Also verify parseGLB decodes valid GLB header + JSON chunk
	const jsonBytes = new TextEncoder().encode('{"asset":{"version":"2.0"}} ');
	const totalLen = 12 + 8 + jsonBytes.byteLength;
	const glb = new ArrayBuffer(totalLen);
	const dv = new DataView(glb);
	dv.setUint32(0, 0x46546c67, true);
	dv.setUint32(4, 2, true);
	dv.setUint32(8, totalLen, true);
	dv.setUint32(12, jsonBytes.byteLength, true);
	dv.setUint32(16, 0x4e4f534a, true);
	new Uint8Array(glb, 20).set(jsonBytes);
	const parsed = parseGLB(glb);
	assert.equal(parsed.version, 2);
	assert.deepEqual(parsed.json, { asset: { version: '2.0' } });

	// Minimal PBR cube full run with `using` auto-disposal
	const backend = new HeadlessMockBackend();
	const { stats } = await runMinimalPBRCube(backend);
	assert.equal(stats.shadowDrawCalls, 1);
	assert.equal(stats.drawCalls, 1);
	assert.equal(stats.triangles, 12);
	assert.equal(backend.allocatedBytes, 0, 'all GPU memory freed deterministically on scope exit');
});

test('OrbitController persists look-at quaternion across scene.update() and renderer.render()', async () => {
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const camera = new SceneNode({
		name: 'OrbitCam',
		attachment: { kind: 'camera', fovRad: Math.PI / 3, near: 0.1, far: 100, reverseZ: true },
	});
	scene.add(camera);

	using orbit = new OrbitController(camera, null, { radius: 5, theta: Math.PI * 0.5, phi: Math.PI * 0.5, target: [0, 0, 0] });
	orbit.update();

	// Camera is at (+5, 0, 0) looking at (0, 0, 0) -> forward (-Z in camera space) must point along (-1, 0, 0)
	renderer.render(scene, camera, 1);
	const m = camera.worldMatrix;
	// Camera -Z axis in world space is (-m[8], -m[9], -m[10])
	assert.ok(Math.abs(-m[8]! - (-1)) < 1e-4, `expected camera forward X=-1, got ${-m[8]!}`);
	assert.ok(Math.abs(-m[9]!) < 1e-4, `expected camera forward Y=0, got ${-m[9]!}`);
	assert.ok(Math.abs(-m[10]!) < 1e-4, `expected camera forward Z=0, got ${-m[10]!}`);
});

test('Per-object modelMatrix, textures, per-material pipeline caching, and directional light transform', async () => {
	const matGraph = createStandardPBRMaterial({ hasBaseColorTexture: true, hasMetallicRoughnessTexture: true, alphaMode: 'mask' });
	const wgsl = compileToWGSL(matGraph);
	const glsl = compileToGLSL300(matGraph);
	assert.match(wgsl, /obj\.modelMatrix/);
	assert.match(wgsl, /obj\.normalMatrix/);
	assert.match(wgsl, /baseColorTex/);
	assert.match(wgsl, /discard/);
	assert.match(glsl.vertex, /u_modelMatrix/);
	assert.match(glsl.fragment, /u_baseColorTex/);
	assert.match(compileShadowToWGSL(), /vs_shadow/);
	assert.match(compileShadowToGLSL300().vertex, /u_lightViewProj/);

	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();

	const tex = uploadTexture(scene, renderer, 'Checker', createCheckerTexture(16, 4));
	const geo = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const opaqueMat = registerMaterial(scene, 'Opaque', {
		baseColor: [1, 1, 1, 1],
		metallic: 0.1,
		roughness: 0.5,
		castsShadow: true,
		baseColorTexture: tex,
	});
	const blendMat = registerMaterial(scene, 'Glass', {
		baseColor: [0.3, 0.7, 1, 0.4],
		metallic: 0,
		roughness: 0.1,
		castsShadow: false,
		alphaMode: 'blend',
	});

	// Release creator refs; materials retain tex, nodes retain geo & materials
	tex.release();
	const n1 = new SceneNode({ name: 'OpaqueBox', position: [0, 0, -2], attachment: { kind: 'mesh', geometry: geo, material: opaqueMat, castShadow: true, receiveShadow: true } });
	const n2 = new SceneNode({ name: 'GlassBox', position: [0, 0, -1], attachment: { kind: 'mesh', geometry: geo, material: blendMat, castShadow: false, receiveShadow: false } });
	const sun = new SceneNode({ name: 'Sun', position: [0, 10, 0], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: true } });
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: Math.PI / 3, near: 0.1, far: 100, reverseZ: true } });
	scene.add(n1).add(n2).add(sun).add(cam);
	geo.release();
	opaqueMat.release();
	blendMat.release();

	const stats = renderer.render(scene, cam, 16 / 9);
	assert.equal(stats.shadowDrawCalls, 1);
	assert.equal(stats.drawCalls, 2);
	assert.ok(renderer.cachedPipelineCount >= 2, 'distinct material permutations cache distinct pipelines');
	// Light at (0, 10, 0) -> lightDir = (0, -1, 0)
	assert.ok(backend.lastFrameUniforms !== null);
	assert.ok(Math.abs(lightsOf(backend)[5]! - (-1)) < 1e-4, 'light direction derived from light node transform');
	// Last drawn mesh is transparent GlassBox at z = -1 -> modelMatrix[14] === -1
	assert.equal(backend.lastObjectModelMatrix?.[14], -1);

	scene.dispose();
	assert.equal(scene.registry.allocatedBytes, 0, 'ref-counted geometry, materials, and texture all freed');
});

test('WebGPUBackend executes real command encoder passes and replays descriptors on device.lost', async () => {
	const log: string[] = [];
	const mockDevice: GPUDeviceLike = {
		queue: {
			writeBuffer() { log.push('writeBuffer'); },
			writeTexture() { log.push('writeTexture'); },
			submit() { log.push('submit'); },
		},
		createBuffer() { log.push('createBuffer'); return { destroy() { log.push('destroyBuffer'); } }; },
		createTexture() { log.push('createTexture'); return { createView() { return {}; }, destroy() { log.push('destroyTexture'); } }; },
		createSampler() { return {}; },
		createShaderModule() { log.push('createShaderModule'); return {}; },
		createRenderPipeline() { log.push('createRenderPipeline'); return { getBindGroupLayout() { return {}; } }; },
		createBindGroup() { return {}; },
		createCommandEncoder() {
			log.push('createCommandEncoder');
			return {
				beginRenderPass() {
					log.push('beginRenderPass');
					return {
						setPipeline() { log.push('setPipeline'); },
						setBindGroup() {},
						setVertexBuffer() {},
						setIndexBuffer() {},
						drawIndexed() { log.push('drawIndexed'); },
						end() { log.push('endPass'); },
					};
				},
				finish() { return {}; },
			};
		},
	};
	const mockContext: GPUCanvasContextLike = {
		configure() { log.push('configure'); },
		getCurrentTexture() { return { createView() { return {}; }, destroy() {} }; },
	};
	const fakeCanvas = { width: 640, height: 360 } as unknown as HTMLCanvasElement;
	const backend = new WebGPUBackend(fakeCanvas, { device: mockDevice, context: mockContext, format: 'bgra8unorm' });
	const { stats } = await runMinimalPBRCube(backend);

	assert.equal(stats.shadowDrawCalls, 1);
	assert.equal(stats.drawCalls, 1);
	assert.ok(log.includes('configure'));
	assert.ok(log.filter((x) => x === 'beginRenderPass').length === 2, 'shadow + main WebGPU render passes encoded');
	assert.ok(log.filter((x) => x === 'drawIndexed').length === 2, 'shadow + main drawIndexed issued');
	assert.ok(log.filter((x) => x === 'submit').length === 2, 'command buffers submitted to GPUQueue');
});

test('Draws share setup: each material is set once a frame, and geometry only when it changes', async () => {
	const calls = { material: 0, geometry: 0 };
	const drawn: Array<[number, number]> = [];
	class Counting extends HeadlessMockBackend {
		override setMaterialUniforms(...a: Parameters<HeadlessMockBackend['setMaterialUniforms']>): void { calls.material++; super.setMaterialUniforms(...a); }
		override bindGeometry(...a: Parameters<HeadlessMockBackend['bindGeometry']>): void { calls.geometry++; super.bindGeometry(...a); }
		override drawIndexed(...a: Parameters<HeadlessMockBackend['drawIndexed']>): void { drawn.push([this.lastObjectModelMatrix![12]!, this.lastMaterialUniforms?.[0] ?? -1]); super.drawIndexed(...a); }
	}
	const renderer = new Renderer({ backend: new Counting() });
	await renderer.init();
	const scene = new SceneGraph();
	const geo = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(0.1));
	const reds = [0.25, 0.5, 0.75];
	const mats = reds.map((r) => registerMaterial(scene, `R${r}`, { baseColor: [r, 0, 0, 1], metallic: 0, roughness: 0.5, castsShadow: false }));
	for (let i = 0; i < 30; i++) scene.add(new SceneNode({ position: [i / 32, 0, 0], attachment: { kind: 'mesh', geometry: geo, material: mats[i % 3]!, castShadow: false, receiveShadow: false } }));
	const cam = new SceneNode({ position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	assert.equal(renderer.render(scene, cam, 1).drawCalls, 30);
	assert.deepEqual(calls, { material: 3, geometry: 1 });
	assert.ok(drawn.every(([x, red]) => red === reds[Math.round(x * 32) % 3]), 'every mesh drew with its own material');

	// A material edited between frames takes effect in the next.
	(mats[0]!.value as { baseColor: number[] }).baseColor = [1, 0, 0, 1];
	drawn.length = 0;
	renderer.render(scene, cam, 1);
	assert.ok(drawn.every(([x, red]) => red === [1, 0.5, 0.75][Math.round(x * 32) % 3]));

	// Instanced meshes bind their own instances, and what draws next binds its geometry again.
	calls.geometry = 0;
	for (const m of [0, 1]) scene.add(new SceneNode({ attachment: { kind: 'mesh', geometry: geo, material: mats[m]!, instances: new Float32Array(32).fill(1), castShadow: false, receiveShadow: false } }));
	renderer.render(scene, cam, 1);
	assert.equal(calls.geometry, 5, 'first group, its instances, second group, its instances, third group');
	scene.dispose();
	renderer.dispose();
});

test('WebGPUBackend gives each draw its own uniforms despite queue.writeBuffer running before submit', async () => {
	// Models real GPUQueue ordering: writeBuffer lands immediately, draws only read buffers at submit().
	interface MockBuf { bytes: Uint8Array; destroyed: boolean; destroy(): void }
	type Res = { buffer?: MockBuf; offset?: number };
	interface MockDraw { groups: Map<number, { entries: Array<{ binding: number; resource: unknown }> }> }
	const executed: Array<{ modelZ: number; alpha: number | null }> = [];
	let sawDestroyedBuffer = false;
	const readF32 = (r: Res, idx: number): number => {
		if (r.buffer!.destroyed) sawDestroyedBuffer = true;
		return new Float32Array(r.buffer!.bytes.buffer, r.offset ?? 0)[idx]!;
	};
	const device: GPUDeviceLike = {
		queue: {
			writeBuffer(buffer, offset, data) {
				const b = buffer as MockBuf;
				b.bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), offset);
			},
			writeTexture() {},
			submit(cbs) {
				for (const cb of cbs as Array<{ draws: MockDraw[] }>) {
					for (const d of cb.draws) {
						const obj = d.groups.get(2)!.entries[0]!.resource as Res;
						const mat = d.groups.get(1)?.entries[0]?.resource as Res | undefined;
						executed.push({ modelZ: readF32(obj, 14), alpha: mat ? readF32(mat, 3) : null });
					}
				}
			},
		},
		createBuffer(desc) {
			const b: MockBuf = { bytes: new Uint8Array(desc.size), destroyed: false, destroy() { b.destroyed = true; } };
			return b;
		},
		createTexture() { return { createView() { return {}; }, destroy() {} }; },
		createSampler() { return {}; },
		createShaderModule() { return {}; },
		createRenderPipeline() { return { getBindGroupLayout() { return {}; } }; },
		createBindGroup(desc) { return { entries: desc.entries }; },
		createCommandEncoder() {
			const draws: MockDraw[] = [];
			return {
				beginRenderPass() {
					let groups = new Map<number, { entries: Array<{ binding: number; resource: unknown }> }>();
					return {
						setPipeline() {},
						setBindGroup(i, g) { groups = new Map(groups); groups.set(i, g as { entries: Array<{ binding: number; resource: unknown }> }); },
						setVertexBuffer() {},
						setIndexBuffer() {},
						drawIndexed() { draws.push({ groups }); },
						end() {},
					};
				},
				finish() { return { draws }; },
			};
		},
	};
	const context: GPUCanvasContextLike = {
		configure() {},
		getCurrentTexture() { return { createView() { return {}; }, destroy() {} }; },
	};
	const backend = new WebGPUBackend({ width: 320, height: 180 } as unknown as HTMLCanvasElement, { device, context });
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();

	const geo = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const matA = registerMaterial(scene, 'A', { baseColor: [1, 0, 0, 0.25], metallic: 0, roughness: 0.5, castsShadow: true });
	const matB = registerMaterial(scene, 'B', { baseColor: [0, 1, 0, 0.75], metallic: 0, roughness: 0.5, castsShadow: true });
	// 70 boxes forces the 64-slot uniform ring to grow mid-pass.
	const zs: number[] = [];
	for (let i = 0; i < 70; i++) {
		const z = -2 - i * 0.01;
		zs.push(z);
		scene.add(new SceneNode({
			name: `Box${i}`,
			position: [0, 0, z],
			attachment: { kind: 'mesh', geometry: geo, material: i % 2 === 0 ? matA : matB, castShadow: true, receiveShadow: true },
		}));
	}
	geo.release();
	matA.release();
	matB.release();
	scene.add(new SceneNode({ name: 'Sun', position: [0, 10, 0], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: true } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: Math.PI / 3, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	scene.update();

	const stats = renderer.render(scene, cam, 16 / 9);
	assert.equal(stats.shadowDrawCalls, 70);
	assert.equal(stats.drawCalls, 70);
	assert.equal(sawDestroyedBuffer, false, 'no draw read a uniform buffer destroyed before submit');

	const shadowDraws = executed.filter((d) => d.alpha === null);
	const mainDraws = executed.filter((d) => d.alpha !== null);
	assert.deepEqual(shadowDraws.map((d) => d.modelZ).sort(), [...zs].map((z) => Math.fround(z)).sort(), 'each shadow draw saw its own modelMatrix');
	assert.deepEqual(mainDraws.map((d) => d.modelZ).sort(), [...zs].map((z) => Math.fround(z)).sort(), 'each main draw saw its own modelMatrix');
	for (const d of mainDraws) {
		const i = zs.findIndex((z) => Math.fround(z) === d.modelZ);
		assert.equal(d.alpha, i % 2 === 0 ? 0.25 : 0.75, 'each main draw saw its own material uniforms');
	}
});

test('WebGL2Backend compiles GLSL 300 es, binds shadow FBO, draws instanced, and recovers on context loss', async () => {
	const log: string[] = [];
	const divisors = new Map<number, number>();
	const sources: string[] = [];
	const mockGL = new Proxy(
		{
			VERTEX_SHADER: 0x8b31,
			FRAGMENT_SHADER: 0x8b30,
			COMPILE_STATUS: 0x8b81,
			LINK_STATUS: 0x8b82,
			ARRAY_BUFFER: 0x8892,
			ELEMENT_ARRAY_BUFFER: 0x8893,
			STATIC_DRAW: 0x88e4,
			DYNAMIC_DRAW: 0x88e8,
			TEXTURE_2D: 0x0de1,
			TEXTURE0: 0x84c0,
			TEXTURE1: 0x84c1,
			TEXTURE2: 0x84c2,
			RGBA: 0x1908,
			RGBA8: 0x8058,
			SRGB8_ALPHA8: 0x8c43,
			RGBA16F: 0x881a,
			UNSIGNED_BYTE: 0x1401,
			UNSIGNED_SHORT: 0x1403,
			UNSIGNED_INT: 0x1405,
			FLOAT: 0x1406,
			HALF_FLOAT: 0x140b,
			DEPTH_COMPONENT: 0x1902,
			DEPTH_COMPONENT32F: 0x8cac,
			DEPTH_ATTACHMENT: 0x8d00,
			FRAMEBUFFER: 0x8d40,
			DEPTH_TEST: 0x0b71,
			CULL_FACE: 0x0b44,
			BLEND: 0x0be2,
			FRONT: 0x0404,
			BACK: 0x0405,
			LEQUAL: 0x0203,
			TRIANGLES: 0x0004,
			COLOR_BUFFER_BIT: 0x4000,
			DEPTH_BUFFER_BIT: 0x0100,
			SRC_ALPHA: 0x0302,
			ONE_MINUS_SRC_ALPHA: 0x0303,
			LINEAR: 0x2601,
			NEAREST: 0x2600,
			LINEAR_MIPMAP_LINEAR: 0x2703,
			REPEAT: 0x2901,
			CLAMP_TO_EDGE: 0x812f,
			MIRRORED_REPEAT: 0x8370,
			TEXTURE_MIN_FILTER: 0x2801,
			TEXTURE_MAG_FILTER: 0x2800,
			TEXTURE_WRAP_S: 0x2802,
			TEXTURE_WRAP_T: 0x2803,
			TEXTURE_COMPARE_MODE: 0x884c,
			TEXTURE_COMPARE_FUNC: 0x884d,
			COMPARE_REF_TO_TEXTURE: 0x884e,
			createBuffer: () => ({}),
			createTexture: () => ({}),
			createFramebuffer: () => ({}),
			createShader: () => ({}),
			createProgram: () => ({}),
			getShaderParameter: () => true,
			getProgramParameter: () => true,
			getUniformLocation: (_p: unknown, name: string) => ({ name }),
			drawElementsInstanced: () => { log.push('drawElementsInstanced'); },
			vertexAttribDivisor: (loc: number, divisor: number) => { divisors.set(loc, divisor); },
			compileShader: () => { log.push('compileShader'); },
			shaderSource: (_s: unknown, src: string) => { sources.push(src); },
			linkProgram: () => { log.push('linkProgram'); },
			generateMipmap: () => { log.push('generateMipmap'); },
		} as Record<string, unknown>,
		{
			get(target, prop: string) {
				if (prop in target) return target[prop];
				return () => {};
			},
		},
	) as unknown as WebGL2RenderingContext;

	const fakeCanvas = { width: 640, height: 360 } as unknown as HTMLCanvasElement;
	const backend = new WebGL2Backend(fakeCanvas, { gl: mockGL });
	const { stats } = await runMinimalPBRCube(backend);

	assert.equal(stats.shadowDrawCalls, 1);
	assert.equal(stats.drawCalls, 1);
	assert.ok(log.filter((x) => x === 'linkProgram').length >= 2, 'shadow + PBR GLSL 300 es programs linked');
	assert.ok(log.filter((x) => x === 'drawElementsInstanced').length === 2, 'shadow + main WebGL2 instanced draws executed');
	// Phones give integers 16 bits and sampled depths half precision in shaders that don't ask for more.
	assert.ok(sources.length >= 4 && sources.every((s) => s.startsWith('#version 300 es') && ['int', 'sampler2D', 'samplerCube'].every((k) => s.includes(`precision highp ${k};`))), 'full precision everywhere');
	// The non-instanced cube binds the 64-byte identity matrix buffer: it must advance per instance (divisor 1),
	// or GL reads 64 bytes per vertex and rejects the draw ("Vertex buffer is not big enough").
	assert.deepEqual([3, 4, 5, 6].map((l) => divisors.get(l)), [1, 1, 1, 1], 'instance matrix attributes are per-instance');
});

test('loadGLB builds full hierarchical textured PBR scene, supports BVH raycast, AbortSignal, and 0-byte disposal', async () => {
	// Synthesize a valid binary GLB with 1 triangle, UV, embedded 1x1 image, PBR material, and parent->child node
	const positions = new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]);
	const uvs = new Float32Array([0, 0, 1, 0, 0, 1]);
	const indices = new Uint16Array([0, 1, 2, 0]); // padded to 8 bytes
	const fakePng = new Uint8Array([137, 80, 78, 71]);

	const binLen = positions.byteLength + uvs.byteLength + indices.byteLength + fakePng.byteLength;
	const binBuf = new Uint8Array(binLen);
	let off = 0;
	binBuf.set(new Uint8Array(positions.buffer), off); const posOff = off; off += positions.byteLength;
	binBuf.set(new Uint8Array(uvs.buffer), off); const uvOff = off; off += uvs.byteLength;
	binBuf.set(new Uint8Array(indices.buffer), off); const idxOff = off; off += indices.byteLength;
	binBuf.set(fakePng, off); const imgOff = off;

	const gltfJson = {
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [
			{ name: 'Parent', translation: [0, 0, -3], children: [1] },
			{ name: 'TriChild', mesh: 0 },
		],
		meshes: [
			{
				name: 'TriMesh',
				primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }],
			},
		],
		materials: [
			{
				name: 'TexMat',
				doubleSided: true,
				pbrMetallicRoughness: {
					baseColorFactor: [1, 0.8, 0.6, 1],
					metallicFactor: 0.3,
					roughnessFactor: 0.4,
					baseColorTexture: { index: 0 },
					metallicRoughnessTexture: { index: 1 },
				},
			},
			{ name: 'SharedTexMat', pbrMetallicRoughness: { metallicRoughnessTexture: { index: 0 } } },
		],
		textures: [{ source: 0, sampler: 0 }, { source: 0 }],
		images: [{ bufferView: 3, mimeType: 'image/png' }],
		samplers: [{ magFilter: 9729, minFilter: 9729, wrapS: 10497, wrapT: 10497 }],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
			{ bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
			{ bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' },
		],
		bufferViews: [
			{ buffer: 0, byteOffset: posOff, byteLength: positions.byteLength },
			{ buffer: 0, byteOffset: uvOff, byteLength: uvs.byteLength },
			{ buffer: 0, byteOffset: idxOff, byteLength: 6 },
			{ buffer: 0, byteOffset: imgOff, byteLength: fakePng.byteLength },
		],
		buffers: [{ byteLength: binLen }],
	};

	const rawJsonBytes = new TextEncoder().encode(JSON.stringify(gltfJson));
	const paddedJsonLen = (rawJsonBytes.byteLength + 3) & ~3;
	const jsonChunk = new Uint8Array(paddedJsonLen);
	jsonChunk.fill(0x20);
	jsonChunk.set(rawJsonBytes);

	const paddedBinLen = (binBuf.byteLength + 3) & ~3;
	const binChunk = new Uint8Array(paddedBinLen);
	binChunk.set(binBuf);

	const totalLen = 12 + 8 + paddedJsonLen + 8 + paddedBinLen;
	const glb = new ArrayBuffer(totalLen);
	const dv = new DataView(glb);
	dv.setUint32(0, 0x46546c67, true);
	dv.setUint32(4, 2, true);
	dv.setUint32(8, totalLen, true);
	dv.setUint32(12, paddedJsonLen, true);
	dv.setUint32(16, 0x4e4f534a, true);
	new Uint8Array(glb, 20, paddedJsonLen).set(jsonChunk);
	const binHeaderOff = 20 + paddedJsonLen;
	dv.setUint32(binHeaderOff, paddedBinLen, true);
	dv.setUint32(binHeaderOff + 4, 0x004e4942, true);
	new Uint8Array(glb, binHeaderOff + 8, paddedBinLen).set(binChunk);

	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();

	const decodeImage = () => ({
		width: 1,
		height: 1,
		format: 'rgba8unorm-srgb' as const,
		data: new Uint8Array([255, 200, 100, 255]),
	});

	// Test AbortSignal cleanup
	const ac = new AbortController();
	ac.abort();
	await assert.rejects(() => loadGLB(glb, scene, renderer, { signal: ac.signal, decodeImage }), /AbortError|aborted/);
	assert.equal(scene.registry.allocatedBytes, 0, 'aborted loadGLB leaks 0 bytes');

	// Full load
	const loaded = await loadGLB(glb, scene, renderer, { decodeImage });
	assert.equal(loaded.geometries.length, 1);
	assert.equal(loaded.materials.length, 2);
	// tex0 as sRGB base color + tex0 as linear MR (shared), tex1 as linear MR
	assert.deepEqual(loaded.textures.map((t) => t.value.format), ['rgba8unorm-srgb', 'rgba8unorm', 'rgba8unorm']);
	const [texMat, sharedMat] = loaded.materials;
	assert.equal(texMat!.value.baseColorTexture?.value.format, 'rgba8unorm-srgb', 'base color sampled as sRGB');
	assert.equal(texMat!.value.metallicRoughnessTexture?.value.format, 'rgba8unorm', 'metallic-roughness sampled as linear');
	assert.equal(sharedMat!.value.metallicRoughnessTexture?.value.format, 'rgba8unorm', 'shared texture gets a linear copy for MR');
	assert.equal(loaded.root.children[0]?.name, 'Parent');
	assert.equal(loaded.root.children[0]?.children[0]?.name, 'TriChild');

	// Verify BVH raycast hits the loaded triangle at z = -3
	scene.update();
	const rc = new Raycaster();
	const hit: RaycastHit = { node: null, triangleIndex: -1, distance: Infinity, point: [0, 0, 0], u: 0, v: 0 };
	assert.equal(rc.raycastNodeFirst(scene.root, { origin: [0.25, 0.25, 5], direction: [0, 0, -1] }, hit), true);
	assert.equal(hit.node?.name, 'TriChild');
	assert.ok(Math.abs(hit.distance - 8) < 1e-4);

	loaded.dispose();
	assert.equal(scene.registry.allocatedBytes, 0, 'loaded.dispose() frees all glTF geometries, materials, and textures');
});

test('WebGPU device-loss recovery acquires fresh GPUDevice, rebuilds depth texture, honors samplers/mipmaps, and caches group 0', async () => {
	const makeMockDevice = (tag: string) => {
		let resolveLost!: (info: { reason: string; message: string }) => void;
		const lost = new Promise<{ reason: string; message: string }>((r) => { resolveLost = r; });
		const events: Array<{ tag: string; op: string; arg?: unknown }> = [];
		const device: GPUDeviceLike = {
			lost,
			queue: {
				writeBuffer(_b, _o, _d) { events.push({ tag, op: 'writeBuffer' }); },
				writeTexture(dest, _d, _l, size) { events.push({ tag, op: 'writeTexture', arg: { mipLevel: dest.mipLevel ?? 0, w: size.width } }); },
				submit() { events.push({ tag, op: 'submit' }); },
			},
			createBuffer(d) { events.push({ tag, op: 'createBuffer', arg: d.label }); return { destroy() {} }; },
			createTexture(d) { events.push({ tag, op: 'createTexture', arg: d }); return { createView() { return { tag, label: d['label'] }; }, destroy() {} }; },
			createSampler(d) { events.push({ tag, op: 'createSampler', arg: d }); return { tag, d }; },
			createShaderModule() { events.push({ tag, op: 'createShaderModule' }); return {}; },
			createRenderPipeline() { events.push({ tag, op: 'createRenderPipeline' }); return { getBindGroupLayout(i) { return { i }; } }; },
			createBindGroup(d) { events.push({ tag, op: 'createBindGroup', arg: (d.layout as { i: number }).i }); return {}; },
			createCommandEncoder() {
				return {
					beginRenderPass() {
						return {
							setPipeline() {},
							setBindGroup() {},
							setVertexBuffer() {},
							setIndexBuffer() {},
							drawIndexed() {},
							end() {},
						};
					},
					finish() { return {}; },
				};
			},
		};
		return { device, events, triggerLost: () => resolveLost({ reason: 'unknown', message: `${tag} lost` }) };
	};

	const dev1 = makeMockDevice('dev1');
	const dev2 = makeMockDevice('dev2');
	const configuredDevices: GPUDeviceLike[] = [];
	const mockContext: GPUCanvasContextLike = {
		configure(cfg) { configuredDevices.push(cfg.device); },
		getCurrentTexture() { return { createView() { return {}; }, destroy() {} }; },
	};
	const fakeCanvas = { width: 320, height: 180 } as unknown as HTMLCanvasElement;
	const backend = new WebGPUBackend(fakeCanvas, {
		device: dev1.device,
		context: mockContext,
		requestDevice: async () => dev2.device,
	});

	let lossCalls = 0;
	backend.onDeviceLost(() => { lossCalls++; });

	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();

	// Upload a 4x4 mipmapped texture with nearest + clamp-to-edge sampler
	const tex = uploadTexture(scene, renderer, 'MipTex', {
		width: 4,
		height: 4,
		format: 'rgba8unorm',
		data: new Uint8Array(4 * 4 * 4).fill(200),
		magFilter: 'nearest',
		minFilter: 'nearest',
		wrapS: 'clamp-to-edge',
		wrapT: 'clamp-to-edge',
		generateMipmaps: true,
	});
	// Verify mipLevelCount = 3 (4x4, 2x2, 1x1) and all 3 mip levels written
	const mipWrites = dev1.events.filter((e) => e.op === 'writeTexture' && (e.arg as { w: number }).w <= 4 && (e.arg as { mipLevel: number }).mipLevel >= 0);
	assert.ok(mipWrites.some((e) => (e.arg as { mipLevel: number }).mipLevel === 1), 'mip level 1 generated and uploaded');
	assert.ok(mipWrites.some((e) => (e.arg as { mipLevel: number }).mipLevel === 2), 'mip level 2 generated and uploaded');

	const geo = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const mat = registerMaterial(scene, 'NearestMat', {
		baseColor: [1, 1, 1, 1],
		metallic: 0,
		roughness: 0.5,
		castsShadow: false,
		baseColorTexture: tex,
	});
	const n1 = new SceneNode({ position: [-1, 0, -4], attachment: { kind: 'mesh', geometry: geo, material: mat, castShadow: false, receiveShadow: false } });
	const n2 = new SceneNode({ position: [1, 0, -4], attachment: { kind: 'mesh', geometry: geo, material: mat, castShadow: false, receiveShadow: false } });
	const cam = new SceneNode({ attachment: { kind: 'camera', fovRad: Math.PI / 3, near: 0.1, far: 100, reverseZ: true } });
	scene.add(n1).add(n2).add(cam);

	renderer.render(scene, cam, 16 / 9);
	// Verify custom sampler honoring nearest + clamp-to-edge was created
	assert.ok(
		dev1.events.some((e) => e.op === 'createSampler' && (e.arg as Record<string, unknown>)['magFilter'] === 'nearest' && (e.arg as Record<string, unknown>)['addressModeU'] === 'clamp-to-edge'),
		'WebGPU honors per-texture filter and wrap settings',
	);
	// Verify group 0 bind group was cached across the 2 draws sharing the same pipeline
	const g0Creations = dev1.events.filter((e) => e.op === 'createBindGroup' && e.arg === 0).length;
	assert.equal(g0Creations, 1, 'bind group 0 cached and reused across draws');

	// Trigger real device.lost -> recoverFromDeviceLoss() must acquire dev2 and rebuild depth texture + resources on dev2
	dev1.triggerLost();
	await Promise.resolve();
	assert.equal(lossCalls, 1);
	assert.equal(backend.isLost, true);

	await backend.recoverFromDeviceLoss();
	assert.equal(backend.isLost, false);
	assert.equal(configuredDevices[1], dev2.device, 'context reconfigured with newly acquired device');
	assert.ok(
		dev2.events.some((e) => e.op === 'createTexture' && (e.arg as Record<string, unknown>)['label'] === 'ather3d:mainDepth'),
		'fresh depth texture created on replacement device even at identical canvas size',
	);
	assert.ok(dev2.events.some((e) => e.op === 'createRenderPipeline'), 'pipelines replayed onto replacement device');

	tex.release();
	geo.release();
	mat.release();
});

test('Partial writeBuffer preserves full buffer for replay & WebGL2 writeTexture honors rgba16float type', async () => {
	// Partial writeBuffer merge test
	const headless = new HeadlessMockBackend();
	await headless.init();
	const init = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
	const buf = headless.createBuffer({ label: 'PartialBuf', byteLength: 8, usage: 'vertex', initialData: init });
	headless.writeBuffer(buf, new Uint8Array([99, 100]), 4);
	// Replay onto WebGPUBackend or inspect retained snapshot via WebGPU mock
	let replayedBytes: Uint8Array | null = null;
	const fakeCanvas = { width: 64, height: 64 } as unknown as HTMLCanvasElement;
	const mockDev: GPUDeviceLike = {
		queue: {
			writeBuffer(_b, _o, d) {
				if (d.byteLength === 8) replayedBytes = new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice();
			},
			writeTexture() {},
			submit() {},
		},
		createBuffer: () => ({ destroy() {} }),
		createTexture: () => ({ createView: () => ({}), destroy() {} }),
		createSampler: () => ({}),
		createShaderModule: () => ({}),
		createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
		createBindGroup: () => ({}),
		createCommandEncoder: () => ({ beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, drawIndexed() {}, end() {} }), finish: () => ({}) }),
	};
	const gpu = new WebGPUBackend(fakeCanvas, { device: mockDev, context: { configure() {}, getCurrentTexture: () => ({ createView: () => ({}), destroy() {} }) } });
	await gpu.init();
	const gBuf = gpu.createBuffer({ label: 'P', byteLength: 8, usage: 'vertex', initialData: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) });
	gpu.writeBuffer(gBuf, new Uint8Array([99, 100]), 4);
	replayedBytes = null;
	await gpu.recoverFromDeviceLoss();
	assert.deepEqual(Array.from(replayedBytes ?? []), [1, 2, 3, 4, 99, 100, 7, 8], 'partial writeBuffer merged at offset for replay');
	gpu.dispose();
	headless.dispose();

	// WebGL2 writeTexture rgba16float pixel type test
	const subImageTypes: number[] = [];
	const mockGL = new Proxy(
		{
			TEXTURE_2D: 0x0de1, RGBA: 0x1908, RGBA16F: 0x881a, RGBA8: 0x8058,
			FLOAT: 0x1406, HALF_FLOAT: 0x140b, UNSIGNED_BYTE: 0x1401,
			LINEAR: 0x2601, REPEAT: 0x2901, ARRAY_BUFFER: 0x8892, STATIC_DRAW: 0x88e4,
			createBuffer: () => ({}), createTexture: () => ({}), createFramebuffer: () => ({}),
			texSubImage2D: (_t: number, _l: number, _x: number, _y: number, _w: number, _h: number, _f: number, type: number) => {
				subImageTypes.push(type);
			},
		} as Record<string, unknown>,
		{ get(target, prop: string) { return prop in target ? target[prop] : () => {}; } },
	) as unknown as WebGL2RenderingContext;
	const glBackend = new WebGL2Backend(fakeCanvas, { gl: mockGL });
	await glBackend.init();
	const fTex = glBackend.createTexture({ label: 'HDR', width: 2, height: 2, format: 'rgba16float', usage: 'sampled' });
	glBackend.writeTexture(fTex, new Float32Array(2 * 2 * 4), 2, 2);
	glBackend.writeTexture(fTex, new Uint16Array(2 * 2 * 4), 2, 2);
	assert.deepEqual(subImageTypes, [0x1406, 0x140b], 'rgba16float uses FLOAT for Float32Array and HALF_FLOAT for Uint16Array');
	glBackend.dispose();
});

test('loadGLTF decodes data: URI images, imports POINTS/LINES primitives as points and lines, and triangulates TRIANGLE_STRIP', async () => {
	const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
	const bin = new Uint8Array(positions.buffer);
	const gltf = {
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ name: 'StripNode', mesh: 0 }],
		meshes: [
			{
				name: 'MixedMesh',
				primitives: [
					{ attributes: { POSITION: 0 }, mode: 0 }, // POINTS
					{ attributes: { POSITION: 0 }, mode: 1 }, // LINES
					{ attributes: { POSITION: 0 }, mode: 5, material: 0 }, // TRIANGLE_STRIP -> 2 triangles (6 indices)
				],
			},
		],
		materials: [{ name: 'UriMat', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
		textures: [{ source: 0 }],
		images: [{ uri: 'data:image/png;base64,iVBORw0KGgo=' }],
		accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: 'VEC3' }],
		bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.byteLength }],
	};

	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();

	let seenMime = '';
	const loaded = await loadGLTF(gltf, [bin], scene, renderer, {
		decodeImage: (_bytes, mime) => {
			seenMime = mime;
			return { width: 1, height: 1, format: 'rgba8unorm-srgb', data: new Uint8Array([255, 255, 255, 255]) };
		},
	});
	assert.equal(seenMime, 'image/png', 'data: URI decoded with MIME type');
	assert.equal(loaded.textures.length, 1);
	assert.deepEqual(loaded.geometries.map((g) => g.value.topology), ['points', 'lines', undefined], 'POINTS and LINES primitives imported as points and lines');
	assert.equal(loaded.geometries[2]!.value.indices.length, 6, '4-vertex TRIANGLE_STRIP triangulated into 6 indices');
	loaded.dispose();
	assert.equal(scene.registry.allocatedBytes, 0);
});

test('WebGPUBackend auto-recovers on device.lost, shares one in-flight recovery, and refuses to reuse a lost injected device', async () => {
	const makeDevice = () => {
		let triggerLost!: () => void;
		const lost = new Promise<{ reason?: string; message?: string }>((r) => { triggerLost = () => r({ reason: 'unknown', message: 'gpu reset' }); });
		const device: GPUDeviceLike = {
			lost,
			queue: { writeBuffer() {}, writeTexture() {}, submit() {} },
			createBuffer: () => ({ destroy() {} }),
			createTexture: () => ({ createView: () => ({}), destroy() {} }),
			createSampler: () => ({}),
			createShaderModule: () => ({}),
			createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
			createBindGroup: () => ({}),
			createCommandEncoder: () => ({ beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, drawIndexed() {}, end() {} }), finish: () => ({}) }),
		};
		return { device, triggerLost };
	};
	const configured: GPUDeviceLike[] = [];
	const context: GPUCanvasContextLike = {
		configure(c) { configured.push(c.device); },
		getCurrentTexture: () => ({ createView: () => ({}), destroy() {} }),
	};
	const canvas = { width: 64, height: 64 } as unknown as HTMLCanvasElement;

	// 1. Injected device + requestDevice: device.lost triggers recovery without any caller involvement.
	const d1 = makeDevice();
	const d2 = makeDevice();
	let requests = 0;
	const auto = new WebGPUBackend(canvas, { device: d1.device, context, requestDevice: async () => { requests += 1; return d2.device; } });
	await auto.init();
	auto.createBuffer({ label: 'B', byteLength: 16, usage: 'vertex' });
	let lostEvents = 0;
	auto.onDeviceLost(() => { lostEvents += 1; });
	d1.triggerLost();
	await new Promise((r) => setTimeout(r, 0));
	await auto.recovery;
	assert.equal(lostEvents, 1, 'loss reported to the handler');
	assert.equal(auto.isLost, false, 'recovered automatically');
	assert.equal(configured.at(-1), d2.device, 'context reconfigured with the replacement device');
	assert.equal(auto.lastRecoveryError, null);
	// Concurrent manual calls share one recovery (one device request each round).
	const [a, b] = [auto.recoverFromDeviceLoss(), auto.recoverFromDeviceLoss()];
	assert.equal(a, b, 'concurrent recoveries share one promise');
	await a;
	assert.equal(requests, 2, 'one device request for the auto recovery + one for the shared manual recovery');
	auto.dispose();

	// 2. Injected device without requestDevice: no auto recovery, and a manual one refuses the dead device.
	const d3 = makeDevice();
	const stuck = new WebGPUBackend(canvas, { device: d3.device, context });
	await stuck.init();
	d3.triggerLost();
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(stuck.isLost, true);
	assert.equal(stuck.recovery, null, 'no automatic recovery without a way to acquire a device');
	await assert.rejects(() => stuck.recoverFromDeviceLoss(), /no replacement can be acquired/);
	assert.equal(stuck.isLost, true, 'still lost after the refused recovery');
	stuck.dispose();

	// 3. autoRecover: false leaves recovery to the caller.
	const d4 = makeDevice();
	const manual = new WebGPUBackend(canvas, { device: d4.device, context, requestDevice: async () => makeDevice().device, autoRecover: false });
	await manual.init();
	d4.triggerLost();
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(manual.recovery, null);
	assert.equal(manual.isLost, true);
	await manual.recoverFromDeviceLoss();
	assert.equal(manual.isLost, false);
	manual.dispose();
});

test('loadGLTF keeps binary bytes in percent-encoded data URIs and resolves relative image URIs against baseUri', async () => {
	const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	const bin = new Uint8Array(positions.buffer);
	const gltf = {
		asset: { version: '2.0' },
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
		materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } } }],
		textures: [{ source: 0 }, { source: 1 }],
		images: [
			// %89PNG, then bytes 0xFF 0x00 and a literal "é" (UTF-8 C3 A9); decodeURIComponent would throw on %FF
			{ uri: 'data:image/png;charset=binary,%89PNG%FF%00%C3%A9é' },
			{ uri: 'textures/mr%20map.png', mimeType: 'image/png' },
		],
		accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
		bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.byteLength }],
	};
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();

	const decoded: Array<{ bytes: number[]; mime: string }> = [];
	const requested: string[] = [];
	const loaded = await loadGLTF(gltf, [bin], scene, renderer, {
		baseUri: 'https://cdn.example.test/models/helmet/scene.gltf',
		loadUri: async (uri) => { requested.push(uri); return new Uint8Array([1, 2, 3]); },
		decodeImage: (bytes, mime) => {
			decoded.push({ bytes: Array.from(bytes), mime });
			return { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array(4) };
		},
	});
	assert.deepEqual(decoded[0], { bytes: [0x89, 0x50, 0x4e, 0x47, 0xff, 0x00, 0xc3, 0xa9, 0xc3, 0xa9], mime: 'image/png' });
	assert.deepEqual(requested, ['https://cdn.example.test/models/helmet/textures/mr%20map.png'], 'relative URI resolved against the .gltf file');
	assert.deepEqual(decoded[1]?.bytes, [1, 2, 3]);
	loaded.dispose();
	assert.equal(scene.registry.allocatedBytes, 0);
});

test('WebGPU mipmaps average sRGB in linear space and regenerate all mip levels on writeTexture', async () => {
	const writes: Array<{ mipLevel: number; w: number; bytes: number[] }> = [];
	const mockDevice: GPUDeviceLike = {
		queue: {
			writeBuffer() {},
			writeTexture(dest, data, _layout, size) {
				const u8 = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
				writes.push({ mipLevel: dest.mipLevel ?? 0, w: size.width, bytes: Array.from(u8) });
			},
			submit() {},
		},
		createBuffer: () => ({ destroy() {} }),
		createTexture: () => ({ createView: () => ({}), destroy() {} }),
		createSampler: () => ({}),
		createShaderModule: () => ({}),
		createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
		createBindGroup: () => ({}),
		createCommandEncoder: () => ({ beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, drawIndexed() {}, end() {} }), finish: () => ({}) }),
	};
	const fakeCanvas = { width: 64, height: 64 } as unknown as HTMLCanvasElement;
	const backend = new WebGPUBackend(fakeCanvas, {
		device: mockDevice,
		context: { configure() {}, getCurrentTexture: () => ({ createView: () => ({}), destroy() {} }) },
	});
	await backend.init();
	writes.length = 0;

	// 2x2 sRGB checkerboard: two white pixels (255) + two black pixels (0)
	// Linear average is 0.5 -> sRGB ~188 (NOT naive gamma-space average 128!)
	const checker = new Uint8Array([
		255, 255, 255, 255,   0,   0,   0, 255,
		  0,   0,   0, 255, 255, 255, 255, 255,
	]);
	const tex = backend.createTexture({
		label: 'SrgbMip',
		width: 2,
		height: 2,
		format: 'rgba8unorm-srgb',
		usage: 'sampled',
		initialData: checker,
		generateMipmaps: true,
	});
	const mip1 = writes.find((w) => w.mipLevel === 1);
	assert.ok(mip1 !== undefined, 'mip level 1 uploaded on createTexture');
	assert.ok(mip1!.bytes[0]! >= 186 && mip1!.bytes[0]! <= 190, `expected linear-averaged sRGB ~188, got ${mip1!.bytes[0]}`);
	assert.equal(mip1!.bytes[3], 255, 'alpha channel averaged linearly');

	// Now update via writeTexture with solid 2x2 red -> mip level 1 must also be regenerated to red
	writes.length = 0;
	const red = new Uint8Array([
		255, 0, 0, 255, 255, 0, 0, 255,
		255, 0, 0, 255, 255, 0, 0, 255,
	]);
	backend.writeTexture(tex, red, 2, 2);
	const updatedMip1 = writes.find((w) => w.mipLevel === 1);
	assert.ok(updatedMip1 !== undefined, 'writeTexture regenerates mip level 1');
	assert.deepEqual(updatedMip1!.bytes, [255, 0, 0, 255], 'regenerated mip level 1 matches updated pixels');

	// Uint8ClampedArray (what canvas getImageData returns) gets its mip chain filled too, not just level 0.
	writes.length = 0;
	backend.createTexture({
		label: 'ClampedMip',
		width: 4,
		height: 4,
		format: 'rgba8unorm-srgb',
		usage: 'sampled',
		initialData: new Uint8ClampedArray(Array.from({ length: 16 }, (_, i) => ((i + (i >> 2)) & 1 ? [0, 0, 0, 255] : [255, 255, 255, 255])).flat()),
		generateMipmaps: true,
	});
	assert.deepEqual(writes.map((w) => w.mipLevel), [0, 1, 2], 'all 3 mip levels of a 4x4 Uint8ClampedArray texture uploaded');
	assert.deepEqual(writes[1]!.bytes.slice(0, 4), [188, 188, 188, 255], 'clamped data averaged in linear space like Uint8Array');
	assert.deepEqual(writes[2]!.bytes, [188, 188, 188, 255]);
	backend.dispose();
});

test('HeadlessMockBackend.writeBuffer enforces bounds and never mutates caller initialData in place', async () => {
	const backend = new HeadlessMockBackend();
	await backend.init();
	const callerArray = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80]);
	const buf = backend.createBuffer({ label: 'StrictBuf', byteLength: 8, usage: 'vertex', initialData: callerArray });

	// Valid partial write must NOT mutate callerArray
	backend.writeBuffer(buf, new Uint8Array([99, 100]), 2);
	assert.deepEqual(Array.from(callerArray), [10, 20, 30, 40, 50, 60, 70, 80], 'caller initialData left untouched');

	// Out-of-bounds and negative-offset writes must throw RangeError (matching WebGPU validation)
	assert.throws(() => backend.writeBuffer(buf, new Uint8Array([1, 2, 3, 4]), 6), /out of bounds/);
	assert.throws(() => backend.writeBuffer(buf, new Uint8Array([1]), -1), /out of bounds/);
	backend.dispose();
});

test('Unified material models (Unlit, Lambert, Phong, Toon, PBR, Physical, AST Custom) compile to both WGSL and GLSL 300 es', () => {
	const fresnel = pow(sub(f32(1), clamp(dot(worldNormal(), viewDir()), 0, 1)), f32(3));
	const customExpr = vec4FromVec3(
		mix(vec3f(0.1, 0.2, 0.6), vec3f(0.9, 0.4, 0.1), clamp(fresnel, 0, 1)),
		swizzle1(customParams(), 'w'),
	);

	const cases = [
		{ name: 'unlit', graph: createUnlitMaterial(), wgslRe: /albedo\.rgb \+ emissive/, glslRe: /albedo\.rgb \+ emissive/ },
		{ name: 'lambert', graph: createLambertMaterial(), wgslRe: /albedo\.rgb \/ 3\.14159265 \* radiance/, glslRe: /albedo\.rgb \/ 3\.14159265 \* radiance/ },
		{ name: 'phong', graph: createPhongMaterial(), wgslRe: /mat\.u_shininess/, glslRe: /u_shininess/ },
		{ name: 'toon', graph: createToonMaterial(), wgslRe: /mat\.u_toonSteps/, glslRe: /u_toonSteps/ },
		{ name: 'pbr', graph: createStandardPBRMaterial(), wgslRe: /let F0 = mix\(vec3f\(0\.04/, glslRe: /vec3 F0 = mix\(vec3\(0\.04/ },
		{ name: 'physical', graph: createPhysicalMaterial(), wgslRe: /mat\.u_clearcoat/, glslRe: /u_clearcoat/ },
		{ name: 'custom', graph: createCustomMaterial(customExpr), wgslRe: /mat\.u_custom0\)\.w/, glslRe: /u_custom0\)\.w/ },
	] as const;

	for (const c of cases) {
		const wgsl = compileToWGSL(c.graph);
		const glsl = compileToGLSL300(c.graph);
		assert.match(wgsl, c.wgslRe, `${c.name} WGSL body emitted`);
		assert.match(glsl.fragment, c.glslRe, `${c.name} GLSL 300 es body emitted`);
		assert.match(wgsl, /u_custom0: vec4f/, `${c.name} shares 128-byte MaterialUniforms`);
		assert.match(glsl.fragment, /uniform vec4 u_custom0;/, `${c.name} declares shared GLSL uniforms`);
	}
	// Verify Physical emits IOR, sheen, iridescence, and transmission math on both backends
	const physW = compileToWGSL(createPhysicalMaterial());
	const physG = compileToGLSL300(createPhysicalMaterial()).fragment;
	for (const token of ['u_ior', 'u_transmission', 'u_sheenColor', 'u_iridescenceIOR']) {
		assert.ok(physW.includes(token), `Physical WGSL includes ${token}`);
		assert.ok(physG.includes(token), `Physical GLSL includes ${token}`);
	}
});

test('Custom graphs may only reference MaterialUniforms fields (anything else would never be uploaded)', () => {
	const unknown = createCustomMaterial(vec4FromVec3(swizzle3(uniform('u_tint', 'vec4f', [1, 0, 0, 1]), 'rgb'), f32(1)));
	assert.throws(() => compileToWGSL(unknown), /uniform "u_tint".*customParams\(\)/);
	assert.throws(() => compileToGLSL300(unknown), /uniform "u_tint"/);
	const wrongType = createCustomMaterial(vec4FromVec3(uniform('u_emissive', 'vec3f', [0, 0, 0]), uniform('u_custom0', 'f32', [1])));
	assert.throws(() => compileToWGSL(wrongType), /"u_custom0" as f32, but MaterialUniforms defines it as vec4f/);
	const wgsl = compileToWGSL(createCustomMaterial(vec4FromVec3(uniform('u_emissive', 'vec3f', [0, 0, 0]), f32(1))));
	const struct = wgsl.slice(wgsl.indexOf('struct MaterialUniforms'), wgsl.indexOf('}', wgsl.indexOf('struct MaterialUniforms')));
	assert.match(
		struct,
		/u_refractionRatio: f32,\s*u_pointSize: f32,\s*u_rotation: f32,\s*u_dashSize: f32,\s*u_gapSize: f32,\s*u_dashScale: f32,\s*u_dashOffset: f32,\s*$/,
		'struct ends at 240 bytes: the points\' size, sprites\' rotation, then the dash pattern',
	);
	assert.equal(MATERIAL_UNIFORM_FLOATS, 60, 'the renderer uploads the padded 240 bytes');
});

test('Renderer executes all 7 shading models + raw custom shader, auto-blends transmissive physical, and packs 224-byte uniforms', async () => {
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	using geo = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));

	const uvStripe = vec4FromVec3(mix(vec3f(0.1, 0.8, 0.9), vec3f(1, 0.3, 0.2), swizzle1(uv(), 'x')), f32(1));
	const mats = [
		registerMaterial(scene, 'Unlit', unlitMaterial({ baseColor: [1, 1, 0, 1] })),
		registerMaterial(scene, 'Lambert', lambertMaterial({ baseColor: [0.8, 0.3, 0.2, 1] })),
		registerMaterial(scene, 'Phong', phongMaterial({ baseColor: [0.2, 0.6, 0.9, 1], specularColor: [1, 1, 1], shininess: 64 })),
		registerMaterial(scene, 'Toon', toonMaterial({ baseColor: [0.9, 0.5, 0.2, 1], toonSteps: 3, rimStrength: 0.4 })),
		registerMaterial(scene, 'PBR', pbrMaterial({ baseColor: [0.7, 0.7, 0.75, 1], metallic: 0.8, roughness: 0.2 })),
		registerMaterial(
			scene,
			'PhysicalGlass',
			physicalMaterial({
				baseColor: [0.9, 0.97, 1, 1],
				ior: 1.52,
				transmission: 0.85,
				clearcoat: 1.0,
				clearcoatRoughness: 0.06,
				sheen: 0.25,
				sheenColor: [0.8, 0.9, 1],
				iridescence: 0.4,
				iridescenceIOR: 1.35,
			}),
		),
		registerMaterial(
			scene,
			'CustomAST',
			customMaterial({ kind: 'graph', key: 'uv-stripe', color: uvStripe }, { customParams: [1, 2, 3, 4] }),
		),
		registerMaterial(
			scene,
			'CustomRaw',
			customMaterial(
				{
					kind: 'raw',
					key: 'solid-raw',
					wgsl: compileToWGSL(createUnlitMaterial()),
					glslVertex: compileToGLSL300(createUnlitMaterial()).vertex,
					glslFragment: compileToGLSL300(createUnlitMaterial()).fragment,
				},
				{ customParams: [9, 8, 7, 6] },
			),
		),
	];

	mats.forEach((material, i) => {
		scene.add(
			new SceneNode({
				name: `Mesh_${i}`,
				position: [(i - 3.5) * 1.6, 0, 0],
				attachment: { kind: 'mesh', geometry: geo, material, castShadow: material.value.castsShadow, receiveShadow: true },
			}),
		);
	});
	scene.add(new SceneNode({ name: 'Sun', position: [6, 10, 6], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 2, 14], attachment: { kind: 'camera', fovRad: Math.PI / 3, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);

	const stats = renderer.render(scene, cam, 16 / 9);
	assert.equal(stats.drawCalls, 8, 'all 8 material variants rendered');
	assert.equal(stats.shadowDrawCalls, 7, 'unlit castsShadow=false skipped in shadow pass');
	assert.equal(renderer.cachedPipelineCount, 8, 'distinct cached pipeline per shading model & custom shader key');

	// Verify the last drawn item was the transmissive PhysicalGlass (auto-routed to transparent pass after opaques!)
	const lastMat = backend.lastMaterialUniforms!;
	assert.equal(lastMat.length, MATERIAL_UNIFORM_FLOATS, '224-byte MaterialUniforms buffer uploaded');
	assert.ok(Math.abs(lastMat[6]! - 1.52) < 1e-5, 'u_ior packed at index 6');
	assert.ok(Math.abs(lastMat[7]! - 0.85) < 1e-5, 'u_transmission packed at index 7');
	assert.ok(Math.abs(lastMat[20]! - 1.0) < 1e-5, 'u_clearcoat packed at index 20');
	assert.ok(Math.abs(lastMat[23]! - 0.4) < 1e-5, 'u_iridescence packed at index 23');
	assert.ok(Math.abs(lastMat[26]! - 1.35) < 1e-5, 'u_iridescenceIOR packed at index 26');

	for (const m of mats) m.release();
});

test('Custom shaders are cached by source, not by their key label', async () => {
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	using geo = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const unlit = compileToGLSL300(createUnlitMaterial());
	const lambert = compileToGLSL300(createLambertMaterial());
	const raw = (key: string, wgsl: string, glsl: { vertex: string; fragment: string }) =>
		customMaterial({ kind: 'raw', key, wgsl, glslVertex: glsl.vertex, glslFragment: glsl.fragment });
	const mats = [
		registerMaterial(scene, 'A', raw('same-label', compileToWGSL(createUnlitMaterial()), unlit)),
		registerMaterial(scene, 'B', raw('same-label', compileToWGSL(createLambertMaterial()), lambert)),
		// Same source as A under another label and spec object: reuses A's pipeline.
		registerMaterial(scene, 'C', raw('other-label', compileToWGSL(createUnlitMaterial()), unlit)),
	];
	mats.forEach((material, i) =>
		scene.add(new SceneNode({ name: `M${i}`, position: [i * 2, 0, 0], attachment: { kind: 'mesh', geometry: geo, material, castShadow: false, receiveShadow: false } })),
	);
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 10], attachment: { kind: 'camera', fovRad: Math.PI / 3, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const before = renderer.cachedPipelineCount; // init() pre-warms the default PBR pipeline
	assert.equal(renderer.render(scene, cam, 1).drawCalls, 3);
	assert.equal(renderer.cachedPipelineCount - before, 2, 'different sources under one label get separate pipelines; identical sources share one');
	for (const m of mats) m.release();
});

test('Lights: directional, point, spot, ambient and hemisphere pack into the frame uniforms', async () => {
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend, ambientIntensity: 0.5 });
	await renderer.init();
	using scene = new SceneGraph();
	using geo = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const mat = registerMaterial(scene, 'M', pbrMaterial());
	scene.add(new SceneNode({ name: 'Box', attachment: { kind: 'mesh', geometry: geo, material: mat, castShadow: true, receiveShadow: true } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 2, 10], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);

	// No lights at all: the renderer's ambientIntensity is the fallback ambient.
	renderer.render(scene, cam, 1);
	let fu = backend.lastFrameUniforms!;
	assert.equal(fu[FRAME_LAYOUT.lightCount], 0);
	assert.deepEqual([...fu.subarray(FRAME_LAYOUT.ambientColor, FRAME_LAYOUT.ambientColor + 3)], [0.5, 0.5, 0.5]);
	assert.equal(fu[FRAME_LAYOUT.shadowLight], -1);

	scene.add(new SceneNode({ name: 'Bulb', position: [1, 2, 3], attachment: { kind: 'point-light', color: [1, 0.5, 0], intensity: 10, range: 20, decay: 1.5 } }));
	scene.add(
		new SceneNode({
			name: 'Spot',
			position: [0, 8, 0],
			attachment: { kind: 'spot-light', color: [0, 0, 1], intensity: 4, castShadow: true, target: [0, 0, 0], angle: Math.PI / 4, penumbra: 0.5 },
		}),
	);
	scene.add(new SceneNode({ name: 'Sun', position: [0, 10, 10], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: false } }));
	scene.add(new SceneNode({ name: 'Fill', attachment: { kind: 'ambient-light', color: [1, 0, 0], intensity: 0.2 } }));
	scene.add(new SceneNode({ name: 'Sky', attachment: { kind: 'hemisphere-light', skyColor: [0, 0, 1], groundColor: [0, 1, 0], intensity: 0.5 } }));
	const passesBefore = backend.recordedPasses.length;
	renderer.render(scene, cam, 1);
	fu = backend.lastFrameUniforms!;
	const light = (i: number, k: number) => lightsOf(backend)[i * 16 + k]!;
	const near = (a: number, b: number) => Math.abs(a - b) < 1e-5;

	assert.equal(fu[FRAME_LAYOUT.lightCount], 3);
	// Point light: position, type 1, range, color × intensity, decay.
	assert.deepEqual([light(0, 0), light(0, 1), light(0, 2), light(0, 3)], [1, 2, 3, 1]);
	assert.equal(light(0, 7), 20);
	assert.deepEqual([light(0, 8), light(0, 9), light(0, 10), light(0, 11)], [10, 5, 0, 1.5]);
	// Spot light: type 2, aimed straight down, cone cosines from angle and penumbra.
	assert.equal(light(1, 3), 2);
	assert.ok(near(light(1, 5), -1), 'spot direction points at target');
	assert.ok(near(light(1, 12), Math.cos(Math.PI / 4)), 'cosOuter');
	assert.ok(near(light(1, 13), Math.cos(Math.PI / 8)), 'cosInner = cos(angle × (1 − penumbra))');
	// Directional: type 0, direction from position toward the origin.
	assert.equal(light(2, 3), 0);
	assert.ok(near(light(2, 5), -Math.SQRT1_2) && near(light(2, 6), -Math.SQRT1_2));
	// Ambient lights replace the fallback; hemisphere colors are pre-multiplied by intensity.
	assert.ok(near(fu[FRAME_LAYOUT.ambientColor]!, 0.2) && fu[FRAME_LAYOUT.ambientColor + 1] === 0);
	assert.deepEqual([...fu.subarray(FRAME_LAYOUT.skyColor, FRAME_LAYOUT.skyColor + 3)], [0, 0, 0.5]);
	assert.deepEqual([...fu.subarray(FRAME_LAYOUT.groundColor, FRAME_LAYOUT.groundColor + 3)], [0, 0.5, 0]);
	// The spot light casts the shadow, with a perspective shadow camera.
	assert.equal(fu[FRAME_LAYOUT.shadowLight], 1);
	assert.equal(tileOf(backend, 0)[22], Math.fround(1 / 60), 'perspective shadow stores 1 / far (default far 60)');
	assert.ok(tileOf(backend, 0)[21]! > 0, 'normal bias set');
	assert.equal(backend.recordedPasses[passesBefore]!.label, 'SpotShadowPass');
	mat.release();
});

test('Lights: shadow types, the maxLights budget, and the shadow caster is always shaded', async () => {
	const backend = new HeadlessMockBackend();
	const MAX_LIGHTS = 8;
	using renderer = new Renderer({ backend, shadowType: 'pcf-soft', shadowMapSize: 2048, maxLights: MAX_LIGHTS });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 10], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	for (let i = 0; i < MAX_LIGHTS + 3; i++) {
		scene.add(new SceneNode({ name: `P${i}`, position: [i, 1, 0], attachment: { kind: 'point-light', color: [1, 1, 1], intensity: 1 } }));
	}
	scene.add(new SceneNode({ name: 'Sun', position: [0, 10, 0], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true, shadow: { extent: 20, intensity: 1 } } }));
	renderer.render(scene, cam, 1);
	let fu = backend.lastFrameUniforms!;
	assert.equal(fu[FRAME_LAYOUT.lightCount], MAX_LIGHTS);
	assert.equal(fu[FRAME_LAYOUT.shadowLight], 0, 'shadow caster past the cap moves into slot 0');
	assert.equal(lightsOf(backend)[3], 0, 'slot 0 holds the directional light');
	assert.equal(fu[FRAME_LAYOUT.shadowFilter], 2, 'pcf-soft');
	assert.equal(fu[FRAME_LAYOUT.shadowParams], 1 / 2048, 'texel size follows shadowMapSize');
	assert.ok(tileOf(backend, 0)[22]! < 0, 'orthographic shadow: -1 / far');
	assert.equal(tileOf(backend, 0)[23], 1, 'shadow intensity');
	assert.ok(Math.abs(tileOf(backend, 0)[21]! - 40 / 2048) < 1e-7, 'normal bias = 1 texel of a 40-unit box');
	assert.ok(fu.subarray(FRAME_LAYOUT.lightViewProj, FRAME_LAYOUT.lightViewProj + 16).every(Number.isFinite), 'straight-down light gives a valid shadow camera');
	renderer.shadowType = 'basic';
	renderer.render(scene, cam, 1);
	fu = backend.lastFrameUniforms!;
	assert.equal(fu[FRAME_LAYOUT.shadowFilter], 0, 'basic');
});

test('Lit shaders loop over lights and sample shadows in the fragment shader on both backends', () => {
	for (const make of [createStandardPBRMaterial, createLambertMaterial, createPhongMaterial, createToonMaterial, createPhysicalMaterial]) {
		const wgsl = compileToWGSL(make({}));
		const glsl = compileToGLSL300(make({})).fragment;
		assert.match(wgsl, /for \(var li = 0u; li < u32\(frame\.lightCount\)/);
		assert.match(glsl, /for \(int li = 0; li < int\(u_lightCount\); li\+\+\) \{/);
		assert.match(wgsl, /@group\(0\) @binding\(3\) var lightData: texture_2d<f32>;/);
		assert.match(glsl, /uniform highp sampler2D u_lightData;/);
		assert.match(wgsl, /shadowFactor\(li, in\.worldPos, Ng\)/);
		assert.match(glsl, /shadowFactor\(li, v_worldPos, Ng\)/);
		assert.match(wgsl, /ambientAt\(N\)/);
		assert.match(glsl, /ambientAt\(N\)/);
	}
	const noShadow = compileToWGSL(createLambertMaterial({ receiveShadows: false }));
	assert.ok(!/fn shadowFactor|shadowMap/.test(noShadow), 'no shadow code when shadows are off');
	assert.ok(!/array<vec4f, \d+>,\n {2}shadowMatrices|u_lights\[/.test(compileToWGSL(createStandardPBRMaterial()) + compileToGLSL300(createStandardPBRMaterial()).fragment), 'no fixed-size light arrays');
	const unlit = compileToWGSL(createUnlitMaterial());
	assert.ok(!unlit.includes('lightData'), 'unlit shaders read no light table');
	assert.equal(FRAME_LAYOUT.size * 4, 560, 'frame uniform block is 560 bytes, whatever the light count');
	assert.equal(LIGHT_TABLE_WIDTH, 1024);
});

test('Multi-shadow atlas and omnidirectional point-light shadows render 6 cube faces + extra casters with per-pass WebGPU frame slots', async () => {
	const frameOffsets: number[] = [];
	const viewports: Array<readonly [number, number, number, number]> = [];
	const loadOps: string[] = [];
	const mockDevice: GPUDeviceLike = {
		queue: { writeBuffer() {}, writeTexture() {}, submit() {} },
		createBuffer: () => ({ destroy() {} }),
		createTexture: () => ({ createView: () => ({}), destroy() {} }),
		createSampler: () => ({}),
		createShaderModule: () => ({}),
		createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
		createBindGroup: ({ entries }) => {
			const e0 = entries[0]?.resource as { offset?: number; size?: number } | undefined;
			if (e0 && e0.size === FRAME_LAYOUT.size * 4 && e0.offset !== undefined) frameOffsets.push(e0.offset);
			return {};
		},
		createCommandEncoder: () => ({
			beginRenderPass: (desc) => {
				const dsa = desc['depthStencilAttachment'] as { depthLoadOp?: string } | undefined;
				if (dsa?.depthLoadOp && (desc['colorAttachments'] as unknown[]).length === 0) {
					loadOps.push(dsa.depthLoadOp);
				}
				return {
					setPipeline() {},
					setBindGroup() {},
					setVertexBuffer() {},
					setIndexBuffer() {},
					setViewport(x: number, y: number, w: number, h: number) {
						viewports.push([x, y, w, h]);
					},
					drawIndexed() {},
					end() {},
				};
			},
			finish: () => ({}),
		}),
	};
	const fakeCanvas = { width: 128, height: 128 } as unknown as HTMLCanvasElement;
	const backend = new WebGPUBackend(fakeCanvas, {
		device: mockDevice,
		context: { configure() {}, getCurrentTexture: () => ({ createView: () => ({}), destroy() {} }) },
	});
	using renderer = new Renderer({ backend, shadowMapSize: 1024 });
	await renderer.init();
	using scene = new SceneGraph();
	using geo = uploadGeometry(scene, renderer, 'Cube', createBoxGeometry(1));
	const mat = registerMaterial(scene, 'PBR', pbrMaterial({ baseColor: [0.8, 0.8, 0.8, 1] }));
	scene.add(new SceneNode({ name: 'Cube', attachment: { kind: 'mesh', geometry: geo, material: mat, castShadow: true, receiveShadow: true } }));
	scene.add(new SceneNode({ name: 'Point', position: [0, 3, 0], attachment: { kind: 'point-light', color: [1, 0.9, 0.8], intensity: 10, range: 15, castShadow: true } }));
	scene.add(new SceneNode({ name: 'Sun', position: [5, 10, 5], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: true } }));
	scene.add(new SceneNode({ name: 'Spot', position: [-4, 6, 4], attachment: { kind: 'spot-light', color: [0.4, 0.8, 1], intensity: 8, castShadow: true, target: [0, 0, 0] } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 2, 8], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);

	const stats = renderer.render(scene, cam, 1);
	// 6 point faces + 1 directional + 1 spot = 8 shadow passes (1 mesh each)
	assert.equal(stats.shadowDrawCalls, 8, '6 point faces + directional + spot = 8 shadow draws');
	assert.equal(viewports.length, 8, '8 distinct atlas viewports set');
	assert.equal(new Set(viewports.map((v) => v.join(','))).size, 8, 'all 8 shadow atlas tiles are non-overlapping');
	assert.deepEqual(loadOps, ['clear', 'load', 'load', 'load', 'load', 'load', 'load', 'load'], 'only tile 0 clears the shadow atlas');
	assert.ok(new Set(frameOffsets).size >= 9, `each shadow pass + main pass uses its own FrameUniforms slot offset, got ${new Set(frameOffsets).size}`);

	const fu = backend.lastFrameUniforms!;
	const ld = lightsOf(backend);
	assert.equal(ld[14], 0, 'point light starts at tile 0');
	assert.equal(ld[15], 6, 'point light owns 6 cube-face tiles');
	assert.equal(ld[16 + 14], 6, 'directional light owns tile 6');
	assert.equal(ld[16 + 15], 1, 'directional light owns 1 tile');
	assert.equal(ld[32 + 14], 7, 'spot light owns tile 7');
	assert.equal(ld[32 + 15], 1, 'spot light owns 1 tile');
	assert.deepEqual([fu[FRAME_LAYOUT.lightTable], fu[FRAME_LAYOUT.lightTable + 1]], [12, 8], 'tiles from texel 12 (after the 3 lights), 8 of them');
	assert.ok([0, 1, 2, 3, 4, 5, 6, 7].every((t) => tileOf(backend, t).subarray(0, 16).every(Number.isFinite)), 'all 8 shadow matrices finite');

	// Culled: the faces that see no caster are left out, but for the first pass, which clears the atlas.
	const installed = effects.length;
	try {
		useShadowCulling();
		viewports.length = loadOps.length = 0;
		assert.equal(renderer.render(scene, cam, 1).shadowDrawCalls, 3, 'the cube in the point light\'s face that looks down, the sun\'s map and the spot\'s');
		assert.deepEqual([viewports.length, loadOps], [4, ['clear', 'load', 'load', 'load']], 'passes no caster is in are left out');
	} finally {
		effects.splice(installed);
	}
	mat.release();
});

test('Cascaded shadows: opt-in maps that follow the camera, in whole texels and one size, shared by a second view', async () => {
	using scene = new SceneGraph();
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend, shadowMapSize: 1024 });
	await renderer.init();
	using geo = uploadGeometry(scene, renderer, 'Cube', createBoxGeometry(1));
	const mat = registerMaterial(scene, 'PBR', pbrMaterial({ baseColor: [0.8, 0.8, 0.8, 1] }));
	const cube = (name: string, z: number) => scene.add(new SceneNode({ name, position: [0, 0, z], attachment: { kind: 'mesh', geometry: geo, material: mat, castShadow: true, receiveShadow: true } }));
	cube('Near', -3);
	cube('Far', -60);
	scene.add(new SceneNode({ name: 'Lamp', position: [0, 5, 0], attachment: { kind: 'spot-light', color: [1, 1, 1], intensity: 1, castShadow: true } }));
	scene.add(new SceneNode({ name: 'Sun', position: [4, 8, 3], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: true, target: [0, 0, 0], shadow: { cascades: 3 } } }));
	const cam = new SceneNode({ name: 'Cam', attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 500, reverseZ: true } });
	scene.add(cam);
	const light = (i: number): number[] => [...lightsOf(backend).subarray(i * 16 + 14, i * 16 + 16)];
	const warn = console.warn, seen: string[] = [];
	console.warn = (m: string) => void seen.push(m);
	const installed = effects.length;
	try {
		renderer.render(scene, cam, 1);
		renderer.render(scene, cam, 1);
		assert.deepEqual(light(1), [1, 1], 'one map until installed');
		assert.deepEqual(seen, ["ather3d: shadow.cascades needs useCascadedShadows() from 'ather3d/renderer'"]);
		await useCascadedShadows();
		await useCascadedShadows();
		assert.equal(effects.length, installed + 1, 'installed once');
		const stats = renderer.render(scene, cam, 1);
		assert.deepEqual([light(0), light(1)], [[0, 1], [1, -3]], 'the spot light keeps its one tile; the sun has three');
		assert.equal(stats.shadowDrawCalls, 1 + 4, 'the spot light\'s map and the near maps skip the far cube');
		const maps = (): Float32Array[] => [1, 2, 3].map((t) => Float32Array.from(tileOf(backend, t)));
		const width = (m: Float32Array): number => 2 / Math.hypot(m[0]!, m[4]!, m[8]!);
		const first = maps(), widths = first.map(width);
		assert.ok(widths[0]! < widths[1]! && widths[1]! < widths[2]! && widths[0]! < 30 && widths[2]! > 100, `each wider than the last: ${widths}`);
		// Every corner of the view up to 100 units is in the last map.
		const h = Math.tan(0.5) * 100;
		for (const p of [[0, 0, 0], [h, h, -100], [-h, h, -100], [h, -h, -100], [-h, -h, -100]]) {
			const [x, y, z] = [0, 1, 2].map((r) => first[2]![r]! * p[0]! + first[2]![4 + r]! * p[1]! + first[2]![8 + r]! * p[2]! + first[2]![12 + r]!);
			assert.ok(Math.abs(x!) < 1 && Math.abs(y!) < 1 && z! > 0 && z! < 1, `${p} is in the last map`);
		}
		const biases = first.map((m) => m[21]! / width(m));
		assert.ok(biases.every((b) => Math.abs(b - 1 / 512) < 1e-6), 'a normal bias of one texel of each map');
		// Turned and moved: the same size, and moved by whole texels.
		cam.setPosition(0.123, 0.456, -0.789);
		cam.setQuaternion(...quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], 0.7));
		renderer.render(scene, cam, 1);
		maps().forEach((m, k) => {
			assert.ok(Math.abs(width(m) - widths[k]!) < 1e-3, 'turning the camera keeps the size');
			for (const r of [12, 13]) {
				const texels = ((m[r]! - first[k]![r]!) * 512) / 2;
				assert.ok(Math.abs(texels - Math.round(texels)) < 2e-3 && (k > 0 || Math.abs(texels) > 1), `moved by whole texels: ${texels}`);
			}
		});
		// The second view of a frame draws with the first one's maps.
		const eye = maps();
		cam.setPosition(9, 0, 0);
		renderer._target = { pass: { label: 'View' }, flip: false, again: true };
		assert.equal(renderer.render(scene, cam, 1).shadowDrawCalls, 0);
		renderer._target = undefined;
		assert.deepEqual(maps(), eye);
		// A budget too small for all three: as many as it holds, still reaching as far.
		for (const [budget, want] of [[1, [-1, 0]], [2, [1, -1]], [3, [1, -2]], [9, [1, -3]]] as const) {
			const small = new HeadlessMockBackend();
			using tight = new Renderer({ backend: small, shadowMapSize: 1024, maxShadowTiles: budget });
			await tight.init();
			tight.render(scene, cam, 1);
			const at = [...lightsOf(small).subarray(16 + 14, 16 + 16)];
			assert.deepEqual(at, want, `a budget of ${budget}`);
			if (budget > 1) assert.ok(Math.abs(width(tileOf(small, -at[1]!)) - widths[2]!) < 0.01, 'the last map is as wide');
		}
		const graph = createStandardPBRMaterial();
		for (const vsm of [undefined, createVSMShaders()]) {
			const wgsl = compileToWGSL(graph, vsm), glsl = compileToGLSL300(graph, vsm).fragment;
			assert.ok(/fn tileShadow\(k: u32, li: u32/.test(wgsl) && wgsl.includes('u32(lc.z) + k;') && /fn shadowFactor\(li: u32/.test(wgsl));
			assert.ok(glsl.indexOf('float tileShadow(int k, int li') < glsl.indexOf('float shadowFactor(int li') && glsl.indexOf('float shadowFactor(int li') < glsl.indexOf('void main()'));
		}
	} finally {
		console.warn = warn;
		effects.splice(installed);
	}
	mat.release();
});

test('packShadowTiles: power-of-two tiles in Z order, largest first, without overlaps, halved to fit', () => {
	const overlap = (at: ReadonlyArray<readonly [number, number, number]>) =>
		at.some((a, i) => at.some((b, j) => i < j && a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[2] && b[1] < a[1] + a[2]));
	const eight = packShadowTiles(Array(8).fill(512), 8192);
	assert.deepEqual([eight.w, eight.h], [2048, 1024], '8 equal tiles: the old 4 × 2 grid');
	assert.deepEqual(eight.at.slice(0, 4), [[0, 0, 512], [512, 0, 512], [0, 512, 512], [512, 512, 512]]);
	const one = packShadowTiles([1024], 8192);
	assert.deepEqual([one.w, one.h, one.at[0]], [1024, 1024, [0, 0, 1024]]);
	const mixed = packShadowTiles([256, 1024, 512, 256, 512, 256, 256], 8192);
	assert.deepEqual(mixed.at.map((a) => a[2]), [256, 1024, 512, 256, 512, 256, 256], 'each keeps its size');
	assert.ok(!overlap(mixed.at), 'no overlaps');
	assert.deepEqual([mixed.w, mixed.h], [2048, 1024], '1024² + 2 × 512² + 4 × 256² fill a 2048 × 1024 atlas exactly');
	assert.deepEqual(mixed.at[1], [0, 0, 1024], 'the largest first');
	assert.deepEqual(packShadowTiles([1000, 2000, 700], 8192).at.map((a) => a[2]), [1400, 2800, 700], 'snapped to the smallest times a power of two');
	const big = packShadowTiles([4096, 4096, 1024], 4096);
	assert.ok(big.w <= 4096 && big.h <= 4096 && !overlap(big.at), 'halved to fit the biggest texture');
	assert.deepEqual(big.at.map((a) => a[2]), [2048, 2048, 1024], 'the largest are halved first');
	assert.deepEqual(packShadowTiles(Array(6).fill(2048), 2048).at.map((a) => a[2]), Array(6).fill(512), 'all halved when they are all the largest');
	assert.deepEqual([packShadowTiles([], 8192).w, packShadowTiles([], 8192).h], [0, 0]);
});

test('Per-light shadow.mapSize: each light its own tile size in one atlas, with normal bias in its own texels', async () => {
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 10], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const spot = (mapSize?: number) => ({ kind: 'spot-light' as const, color: [1, 1, 1] as Vec3, intensity: 1, castShadow: true, target: [0, 0, 0] as Vec3, angle: 0.5, ...(mapSize ? { shadow: { mapSize } } : {}) });
	scene.add(new SceneNode({ name: 'Big', position: [0, 5, 0], attachment: spot(2048) }));
	scene.add(new SceneNode({ name: 'Small', position: [2, 5, 0], attachment: spot(256) }));
	scene.add(new SceneNode({ name: 'Default', position: [-2, 5, 0], attachment: spot() }));
	const atlasOf = (b: HeadlessMockBackend) => [...(b as unknown as { _textures: Map<number, { label: string; width: number; height: number }> })._textures.values()].filter((t) => t.label === 'ShadowAtlas');
	// Without useShadowMapSizes(): mapSize is ignored (with one warning), and the tiles are equal, in a grid.
	{
		const backend = new HeadlessMockBackend();
		using renderer = new Renderer({ backend, shadowMapSize: 1024 });
		await renderer.init();
		const warn = console.warn, seen: string[] = [];
		console.warn = (m: string) => void seen.push(m);
		try {
			renderer.render(scene, cam, 1);
			renderer.render(scene, cam, 1);
		} finally {
			console.warn = warn;
		}
		assert.deepEqual(seen, ["ather3d: shadow.mapSize needs useShadowMapSizes() from 'ather3d/renderer'"]);
		const at = atlasOf(backend)[0]!;
		assert.deepEqual([at.width, at.height], [1024, 1024], 'three 512² tiles in a 2 × 2 grid');
		assert.deepEqual([0, 1, 2].map((t) => [...tileOf(backend, t).subarray(16, 20)]), [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5]]);
	}
	useShadowMapSizes();
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend, shadowMapSize: 1024 });
	await renderer.init();
	renderer.render(scene, cam, 1);
	const fu = backend.lastFrameUniforms!;
	const atlas = atlasOf(backend);
	assert.equal(atlas.length, 1, 'one atlas');
	const { width: W, height: H } = atlas[0]!;
	assert.deepEqual([W, H], [4096, 2048], '2048² + 512² + 256², grown from 1024²');
	assert.deepEqual([fu[FRAME_LAYOUT.shadowParams], fu[FRAME_LAYOUT.shadowParams + 1]], [1 / 4096, 1 / 2048]);
	const rect = (t: number) => [...tileOf(backend, t).subarray(16, 20)].map((v, i) => v * (i % 2 ? H : W));
	assert.deepEqual(rect(0), [0, 0, 2048, 2048], 'the 2048 light');
	assert.deepEqual(rect(1).slice(2), [256, 256], 'the 256 light');
	assert.deepEqual(rect(2).slice(2), [512, 512], 'a default one: half the renderer size, as there are several');
	const nb = (t: number) => tileOf(backend, t)[21]!;
	assert.ok(Math.abs(nb(1) / nb(0) - 8) < 1e-5, 'normal bias is 1 texel of its own tile');
	// Alone, a light takes the renderer's full shadowMapSize.
	for (const n of ['Big', 'Small']) scene.root.children.find((c) => c.name === n)!.visible = false;
	renderer.render(scene, cam, 1);
	assert.deepEqual([...tileOf(backend, 0).subarray(16, 20)].map((v, i) => v * (i % 2 ? H : W)), [0, 0, 1024, 1024]);
});

test('No cap on lights or shadow tiles: 40 shadowing spot lights in one frame; maxLights and maxShadowTiles are per-renderer budgets', async () => {
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 10], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	for (let i = 0; i < 40; i++)
		scene.add(new SceneNode({ name: `S${i}`, position: [i, 5, 0], attachment: { kind: 'spot-light', color: [1, 1, 1], intensity: 1, castShadow: true, target: [i, 0, 0] } }));
	scene.add(new SceneNode({ name: 'Bulb', position: [0, 3, 0], attachment: { kind: 'point-light', color: [1, 1, 1], intensity: 1, castShadow: true } }));
	renderer.render(scene, cam, 1);
	let fu = backend.lastFrameUniforms!;
	let ld = lightsOf(backend);
	assert.equal(fu[FRAME_LAYOUT.lightCount], 41, 'every light');
	assert.deepEqual([39, 40].map((i) => [ld[i * 16 + 14], ld[i * 16 + 15]]), [[39, 1], [40, 6]], 'every one shadowed: 40 spot tiles, then 6 point faces');
	assert.deepEqual([fu[FRAME_LAYOUT.lightTable], fu[FRAME_LAYOUT.lightTable + 1]], [41 * 4, 46]);
	assert.equal(ld.length % (LIGHT_TABLE_WIDTH * 4), 0, 'whole rows of the table');
	assert.ok(ld.length >= (41 * 4 + 46 * 6) * 4);
	// 46 tiles of 512 in a 4096 × 4096 atlas (8 × 8 tiles), each in its own place.
	assert.deepEqual([fu[FRAME_LAYOUT.shadowParams], fu[FRAME_LAYOUT.shadowParams + 1]], [1 / 4096, 1 / 4096]);
	const rects = Array.from({ length: 46 }, (_, t) => [...tileOf(backend, t).subarray(16, 20)].join());
	assert.equal(new Set(rects).size, 46);
	assert.ok(Array.from({ length: 46 }, (_, t) => tileOf(backend, t)).every((d) => d.every(Number.isFinite) && d[18]! > 0));

	// Budgets, on the same page as the uncapped renderer: no page-wide layout.
	const backend2 = new HeadlessMockBackend();
	using small = new Renderer({ backend: backend2, maxLights: 4, maxShadowTiles: 2 });
	await small.init();
	small.render(scene, cam, 1);
	fu = backend2.lastFrameUniforms!;
	ld = lightsOf(backend2);
	assert.equal(fu[FRAME_LAYOUT.lightCount], 4);
	assert.deepEqual([0, 1, 2].map((i) => ld[i * 16 + 14]), [0, 1, -1], '2 tiles: the third caster draws unshadowed');
	renderer.render(scene, cam, 1);
	assert.equal(backend.lastFrameUniforms![FRAME_LAYOUT.lightCount], 41, 'the first renderer is unaffected');
});

test('Deferred lighting: opaque lit meshes go through one G-buffer pass; PBR is lit by one draw, other models by their own shader, the rest forward', async () => {
	useDeferredLighting();
	try {
		const backend = new HeadlessMockBackend();
		const shaders: ShaderDescriptor[] = [];
		const createShader = backend.createShader.bind(backend);
		backend.createShader = (d) => (shaders.push(d), createShader(d));
		const passes: Array<{ label: string; draws: string[] }> = [];
		const beginPass = backend.beginPass.bind(backend), bindPipeline = backend.bindPipeline.bind(backend), drawIndexed = backend.drawIndexed.bind(backend);
		let bound = '';
		backend.beginPass = (d) => (passes.push({ label: d.label, draws: [] }), beginPass(d));
		backend.bindPipeline = (p) => ((bound = p.descriptor.label), bindPipeline(p));
		backend.drawIndexed = (...a) => (passes.at(-1)!.draws.push(bound), drawIndexed(...a));
		using renderer = new Renderer({ backend });
		await renderer.init();
		using scene = new SceneGraph();
		const cam = new SceneNode({ name: 'Cam', position: [0, 0, 12], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
		scene.add(cam);
		const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
		const add = (name: string, m: MaterialData): void => {
			scene.add(new SceneNode({ name, attachment: { kind: 'mesh', geometry: box, material: registerMaterial(scene, name, m), castShadow: false, receiveShadow: false } }));
		};
		add('Opaque', pbrMaterial({ baseColor: [1, 1, 1, 1] }));
		add('Masked', pbrMaterial({ baseColor: [1, 1, 1, 1], alphaMode: 'mask' }));
		renderer.render(scene, cam, 1);
		assert.deepEqual(passes.map((p) => [p.label, p.draws.length]), [['GBuffer', 2], ['MainPBRPass', 1]]);

		const g = shaders.find((d) => d.wgsl.includes('return gPack('))!;
		assert.ok(g.wgsl.includes('@location(0) vec4u') && !g.wgsl.includes('frame.lightCount); li') && !g.wgsl.includes('var lightData'), 'the G-buffer shader has no light loop');
		assert.ok(g.glslFragment.includes('fragColor = gPack(') && !g.glslFragment.includes('li < int(u_lightCount)'));
		const l = shaders.find((d) => d.wgsl.includes('fn lit('))!;
		assert.ok(l.wgsl.includes('li < u32(frame.lightCount)') && !/N = Ng;|albedo\.rgb \* indirect/.test(l.wgsl + l.glslFragment), 'the lighting shader reads its surface from the G-buffer');
		const main = l.glslFragment.slice(l.glslFragment.indexOf('void main() {'));
		assert.ok(main.includes('gX = dFdx(v_uv)') && !/dFd[xy]|fwidth/.test(main.slice(main.indexOf('discard;'))), 'no differences between pixels once some are discarded');
		assert.ok(l.glslFragment.includes('texelFetch(gT') && !l.glslFragment.includes('in vec3 v_worldPos'));

		// In the G-buffer, then drawn with their own shader: other models, no fog. Forward alone: blended, unlit, no depth write.
		for (const [name, m] of Object.entries({
			Blend: pbrMaterial({ baseColor: [1, 1, 1, 0.5], alphaMode: 'blend' }), Phong: phongMaterial({ baseColor: [1, 1, 1, 1] }),
			NoFog: pbrMaterial({ baseColor: [1, 1, 1, 1], fog: false }), Unlit: unlitMaterial({ baseColor: [1, 1, 1, 1] }), NoWrite: { ...pbrMaterial({ baseColor: [1, 1, 1, 1] }), depthWrite: false },
		})) add(name, m);
		passes.length = 0;
		renderer.render(scene, cam, 1);
		assert.deepEqual(passes.map((p) => [p.label, p.draws.length]), [['GBuffer', 4], ['MainPBRPass', 6]]);
		const marked = shaders.find((d) => d.wgsl.includes('return vec4u(0xFFFFFFFFu'))!;
		assert.ok(marked && !marked.wgsl.includes('frame.lightCount); li') && marked.glslFragment.includes('fragColor = uvec4(0xFFFFFFFFu'), 'their G-buffer shader stops before the shading model');

		// A view in part of the target, as an XR eye's: the G-buffer pass covers the same part.
		const views: unknown[] = [];
		const viewPass = backend.beginPass;
		backend.beginPass = (d) => (views.push(d.viewport), viewPass(d));
		renderer._target = { pass: { label: 'Eye', viewport: [32, 0, 32, 64] }, flip: false, keepBg: true };
		renderer.render(scene, cam, 1);
		renderer._target = undefined;
		backend.beginPass = viewPass;
		assert.deepEqual(views, [[32, 0, 32, 64], [32, 0, 32, 64]]);
		assert.ok(passes[1]!.draws[0]!.includes('gl0|'), 'the lighting draw comes first, so forward meshes test against its depth');

		// Views of several sizes share one G-buffer, which only grows.
		const textures = backend.liveTextureCount;
		const small = createRenderTarget(scene, renderer, { width: 64, height: 32 }), big = createRenderTarget(scene, renderer, { width: 2048, height: 1024 });
		const own = backend.liveTextureCount - textures;
		for (const t of [small, big, small, big]) renderToTarget(renderer, scene, cam, t);
		assert.equal(backend.liveTextureCount, textures + own);

		useDeferredLighting(false);
		passes.length = 0;
		renderer.render(scene, cam, 1);
		assert.deepEqual(passes.map((p) => [p.label, p.draws.length]), [['MainPBRPass', 7]]);
	} finally {
		useDeferredLighting(false);
	}
});

test('Spot light cookies compile into double-sided materials, whose fragment shader takes front_facing', () => {
	const installed = effects.length;
	useLightCookies();
	try {
		const wgsl = compileToWGSL({ ...createStandardPBRMaterial(), doubleSided: true, cookies: 1 });
		assert.ok(wgsl.includes('front_facing') && wgsl.includes('let cookieDx = dpdx('));
	} finally {
		effects.splice(installed);
	}
});

test('Light cutoff: gives lights without a range the one past which they are dimmer than it', async () => {
	const installed = effects.length;
	await useRectAreaLights();
	try {
		const backend = new HeadlessMockBackend();
		using renderer = new Renderer({ backend });
		await renderer.init();
		using scene = new SceneGraph();
		const cam = new SceneNode({ name: 'Cam', position: [0, 3, 12], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
		scene.add(cam);
		const add = (name: string, attachment: NonNullable<SceneNode['attachment']>) => scene.add(new SceneNode({ name, attachment }));
		add('Bulb', { kind: 'point-light', color: [0.5, 1, 0.2], intensity: 10, castShadow: false });
		add('Ranged', { kind: 'point-light', color: [1, 1, 1], intensity: 10, castShadow: false, range: 7 });
		add('Sun', { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: false });
		add('Panel', { kind: 'rect-area-light', color: [1, 1, 1], intensity: 4, width: 2, height: 1, castShadow: false });
		const ranges = () => {
			renderer.render(scene, cam, 1);
			const t = lightsOf(backend);
			return [t[7]!, t[16 + 7]!, t[32 + 7]!, t[48 + 15]!, t[48 + 3]!];
		};
		useClusteredLighting();
		assert.deepEqual(ranges(), [0, 7, 0, 0, 0], 'none until called');
		useLightCutoff();
		assert.ok(effects.findIndex((e) => e.lut) < effects.length - 2, 'between the rect lights and the clusters');
		const [bulb, ranged, sun, panel, reach] = ranges();
		assert.ok(Math.abs(10 / Math.PI / bulb! ** 2 - 0.002) < 1e-6, 'a white surface there gets the cutoff');
		assert.ok(Math.abs((4 * 2) / Math.PI / panel! ** 2 - 0.002) < 1e-6, 'luminance times area, for a rect light');
		assert.ok(Math.abs(reach! - panel! - Math.hypot(1, 0.5)) < 1e-4, 'reach: from its center, past its corners');
		assert.deepEqual([ranged, sun], [7, 0], 'a range of its own stays, and a sun has none');
	} finally {
		useLightCutoff(0);
		effects.splice(installed);
	}
});

test('Clustered lighting: each cell lists every light that reaches it, the shaders loop over their cell, and few lights loop over all', async () => {
	const installed = effects.length;
	useClusteredLighting();
	try {
		const backend = new HeadlessMockBackend();
		const shaders: ShaderDescriptor[] = [];
		const createShader = backend.createShader.bind(backend);
		backend.createShader = (d) => (shaders.push(d), createShader(d));
		using renderer = new Renderer({ backend });
		await renderer.init();
		using scene = new SceneGraph();
		const cam = new SceneNode({ name: 'Cam', position: [0, 3, 12], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
		scene.add(cam);
		const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
		scene.add(new SceneNode({ name: 'Floor', scale: [20, 0.1, 20], attachment: { kind: 'mesh', geometry: box, material: registerMaterial(scene, 'F', pbrMaterial({ baseColor: [1, 1, 1, 1] })), castShadow: false, receiveShadow: false } }));
		const point = (name: string, at: Vec3, range: number) => scene.add(new SceneNode({ name, position: at, attachment: { kind: 'point-light', color: [1, 1, 1], intensity: 1, castShadow: false, range } }));
		// Few lights: no grid, every pixel loops over all of them.
		for (let i = 0; i < 4; i++) point(`P${i}`, [i * 2 - 3, 0.5, 0], 2);
		renderer.render(scene, cam, 1);
		assert.equal(backend.lastFrameUniforms![FRAME_LAYOUT.lightTable + 2], 0, 'under minLights: no grid');
		const fs = shaders.find((d) => d.wgsl.includes('fn clusterOf('))!;
		assert.ok(fs, 'the lit shader reads its cluster');
		assert.ok(fs.wgsl.includes('let cl = clusterOf(in.worldPos);') && !fs.wgsl.includes('li < u32(frame.lightCount)'));
		assert.ok(fs.glslFragment.includes('ivec3 cl = clusterOf(v_worldPos);') && !fs.glslFragment.includes('li < int(u_lightCount)'));

		// 60 small point lights, a spot light, a point light with no range and a sun.
		for (let i = 0; i < 60; i++) point(`Q${i}`, [((i % 10) - 4.5) * 1.6, 0.4 + (i % 3) * 0.3, -Math.floor(i / 10) * 2.5 + 1], 1.2 + (i % 4) * 0.4);
		scene.add(new SceneNode({ name: 'Spot', position: [0, 4, -3], attachment: { kind: 'spot-light', color: [1, 1, 1], intensity: 1, castShadow: false, target: [0, 0, -3], angle: 0.5, range: 5 } }));
		point('Everywhere', [0, 5, 0], 0);
		scene.add(new SceneNode({ name: 'Sun', position: [0, 10, 0], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: false } }));
		renderer.render(scene, cam, 1);
		const fu = backend.lastFrameUniforms!, t = lightsOf(backend), n = fu[FRAME_LAYOUT.lightCount]!;
		assert.equal(n, 67);
		const c = fu[FRAME_LAYOUT.lightTable + 2]!;
		assert.ok(c > 0 && c % LIGHT_TABLE_WIDTH === 0, 'the grid starts a row of the light table, after the shadow tiles');
		// The shader's lookup, in JavaScript: the cell of p, and its lights.
		const tex = (i: number) => t.subarray((c + i) * 4, (c + i) * 4 + 4);
		const dot4 = (r: Float32Array, p: Vec3) => r[0]! * p[0] + r[1]! * p[1] + r[2]! * p[2] + r[3]!;
		const listAt = (p: Vec3): number[] | null => {
			const g = tex(4), s = tex(5);
			const w = g[3]! > 0.5 ? dot4(tex(3), p) : 1, d = g[3]! > 0.5 ? w : dot4(tex(2), p);
			const x = dot4(tex(0), p) / w, y = dot4(tex(1), p) / w;
			if (w <= 0 || Math.abs(x) > 1 || Math.abs(y) > 1) return null;
			let k = s[3]!;
			if (d < s[1]!) {
				const z = Math.floor(Math.min(Math.max((g[3]! > 0.5 ? Math.log(d / s[0]!) : d - s[0]!) * s[2]!, 0), g[2]! - 1));
				const tx = Math.min(Math.floor((x * 0.5 + 0.5) * g[0]!), g[0]! - 1), ty = Math.min(Math.floor((y * 0.5 + 0.5) * g[1]!), g[1]! - 1);
				k = (z * g[1]! + ty) * g[0]! + tx;
			}
			const h = tex(6 + Math.floor(k / 2)), o = k & 1 ? [h[2]!, h[3]!] : [h[0]!, h[1]!];
			return Array.from({ length: o[1]! }, (_, j) => t[c * 4 + o[0]! + j]!);
		};
		let seen = 0, listed = 0;
		for (let j = 0; j < 4000; j++) {
			const p: Vec3 = [Math.sin(j * 12.9898) * 9, Math.abs(Math.sin(j * 4.1414)) * 2, Math.sin(j * 78.233) * 9 - 5];
			const list = listAt(p);
			if (!list) continue;
			seen++;
			listed += list.length;
			for (let i = 0; i < n; i++) {
				const type = t[i * 16 + 3]!, r = t[i * 16 + 7]!;
				const reaches = type < 0.5 || !(r > 0) || Math.hypot(p[0] - t[i * 16]!, p[1] - t[i * 16 + 1]!, p[2] - t[i * 16 + 2]!) < r;
				if (reaches) assert.ok(list.includes(i), `light ${i} reaches ${p.join()} but its cell leaves it out`);
			}
			assert.deepEqual(list, [...list].sort((a, b) => a - b), 'in light order');
		}
		assert.ok(seen > 1500, `points on screen: ${seen}`);
		assert.ok(listed / seen < n / 4, `a cell holds a few of the ${n} lights (${(listed / seen).toFixed(1)} on average)`);
		assert.equal(listAt([0, 0, 40]), null, 'behind the camera: every light');
	} finally {
		effects.splice(installed);
	}
});

test('Clustered lighting on WebGPU: the compute pass fills rows after the uploaded table, its buffers grow with the lights, and what cannot fit stays on the CPU', async () => {
	const buffers: Array<{ label: string; size: number }> = [], dispatched: number[] = [], copies: unknown[] = [];
	const pass = { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups: (n: number) => dispatched.push(n), end() {} };
	const device = {
		queue: { writeBuffer() {}, submit() {} },
		createBuffer: (d: { label: string; size: number }) => (buffers.push(d), { destroy() {} }),
		createShaderModule: () => ({}),
		createComputePipelineAsync: async () => ({ getBindGroupLayout: () => ({}) }),
		createBindGroup: () => ({}),
		createCommandEncoder: () => ({ beginComputePass: () => pass, clearBuffer() {}, copyBufferToTexture: (...a: unknown[]) => copies.push(a[1], a[2]), finish: () => ({}) }),
	};
	const builder = await createClusterBuilder(device);
	const cells = 16 * 9 * 24 + 1;
	// Header (6 texels) and cells, 2 to a texel; every light once; then room for 128 a cell, in rows of 4096 floats.
	const rows = builder.plan(5, 1000, cells, 128);
	assert.equal(rows, Math.ceil(((6 + Math.ceil(cells / 2)) * 4 + 1000 + cells * 128) / 4096));
	const texture = { createView: () => ({}) };
	builder.build(texture, new Float32Array(24));
	assert.deepEqual(dispatched, [Math.ceil(1000 / 64), Math.ceil(cells / 64)], 'a pass over the lights, then one over the cells');
	assert.deepEqual(copies, [{ texture, origin: { x: 0, y: 5 } }, { width: 1024, height: rows }]);
	const made = buffers.length;
	builder.plan(5, 900, cells, 128);
	builder.build(texture, new Float32Array(24));
	assert.equal(buffers.length, made, 'the buffers are kept from frame to frame');
	assert.ok(builder.plan(5, 20, cells, 128) <= Math.ceil(((6 + Math.ceil(cells / 2)) * 4 + 20 + cells * 20) / 4096), 'no more room than every light in every cell');
	assert.ok(8000 + builder.plan(8000, 5000, cells, 5000) <= 8192, 'never past the largest texture');
	assert.equal(builder.plan(8191, 5000, cells, 128), 0, 'no room left: the CPU builds the lists');
});

test('importThreeLight maps Three.js lights; importThreeScene attaches them', () => {
	const c = (r: number, g: number, b: number) => ({ r, g, b });
	const at = (x: number, y: number, z: number) => ({ x, y, z });
	const base = { position: at(0, 5, 0), quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: at(1, 1, 1), children: [] };
	assert.deepEqual(importThreeLight({ ...base, type: 'PointLight', color: c(1, 0, 0), intensity: 30, distance: 10, decay: 2 }), {
		kind: 'point-light', color: [1, 0, 0], intensity: 30, range: 10, decay: 2,
	});
	assert.deepEqual(importThreeLight({ ...base, type: 'SpotLight', intensity: 5, angle: 0.4, penumbra: 0.2, castShadow: true, target: { position: at(1, 0, 0) } }), {
		kind: 'spot-light', color: [1, 1, 1], intensity: 5, castShadow: true, target: [1, 0, 0], angle: 0.4, penumbra: 0.2, range: 0, decay: 2,
	});
	const hemi = importThreeLight({ ...base, type: 'HemisphereLight', color: c(0, 0, 1), groundColor: c(0, 1, 0), intensity: Math.PI });
	assert.deepEqual(hemi, { kind: 'hemisphere-light', skyColor: [0, 0, 1], groundColor: [0, 1, 0], intensity: 1 }, 'ambient-type intensities drop the 1/π Three.js applies');
	assert.equal(importThreeLight({ ...base, type: 'Mesh' }), null);
	using scene = new SceneGraph();
	const root = importThreeScene({ ...base, children: [{ ...base, name: 'Sun', type: 'DirectionalLight', intensity: 2, castShadow: true }] }, scene);
	assert.equal(root.children[0]!.attachment?.kind, 'directional-light');
});

test('importThreeMaterial maps Basic/Lambert/Phong/Toon/Standard/Physical to matching ather3d shading models', () => {
	const basic = importThreeMaterial({ type: 'MeshBasicMaterial' });
	assert.equal(basic.shading, 'unlit');
	assert.equal(basic.castsShadow, true, 'shadow casting is per object in Three.js, so imported materials never block it');
	assert.equal(importThreeMaterial({ type: 'MeshLambertMaterial' }).shading, 'lambert');
	const phong = importThreeMaterial({ type: 'MeshPhongMaterial', shininess: 96, specular: { r: 0.5, g: 0.6, b: 0.7 } });
	assert.equal(phong.shading, 'phong');
	assert.equal(phong.shininess, 96);
	assert.deepEqual(phong.specularColor, [0.5, 0.6, 0.7]);
	assert.equal(importThreeMaterial({ type: 'MeshToonMaterial' }).shading, 'toon');
	assert.equal(importThreeMaterial({ type: 'MeshStandardMaterial', metalness: 0.7 }).shading, 'pbr');
	const phys = importThreeMaterial({
		type: 'MeshPhysicalMaterial',
		clearcoat: 0.9,
		sheen: 0.5,
		ior: 1.45,
		transmission: 0.7,
		iridescence: 0.3,
	});
	assert.equal(phys.shading, 'physical');
	assert.equal(phys.clearcoat, 0.9);
	assert.equal(phys.sheen, 0.5);
	assert.equal(phys.ior, 1.45);
	assert.equal(phys.transmission, 0.7);
	assert.equal(phys.iridescence, 0.3);
});

test('AnimationMixer evaluates STEP, LINEAR (with quaternion slerp), CUBICSPLINE, loop modes, and weighted blending', () => {
	const node = new SceneNode({ name: 'Rig' });
	const out = new Float32Array(4);

	// 1. STEP interpolation holds previous key until exact timestamp
	const stepTrack: KeyframeTrack = {
		target: node,
		path: 'translation',
		times: new Float32Array([0, 1]),
		values: new Float32Array([0, 0, 0, 10, 0, 0]),
		interpolation: 'STEP',
	};
	evaluateTrack(stepTrack, 0.9, out);
	assert.deepEqual([out[0], out[1], out[2]], [0, 0, 0]);
	evaluateTrack(stepTrack, 1.0, out);
	assert.deepEqual([out[0], out[1], out[2]], [10, 0, 0]);

	// 2. LINEAR rotation uses shortest-arc slerp (identity -> 90deg Y -> at t=0.5 is 45deg Y)
	const s45 = Math.sin(Math.PI / 4);
	const c45 = Math.cos(Math.PI / 4);
	const rotTrack: KeyframeTrack = {
		target: node,
		path: 'rotation',
		times: new Float32Array([0, 1]),
		// Negated target quaternion tests shortest-arc hemisphere flip
		values: new Float32Array([0, 0, 0, 1, 0, -s45, 0, -c45]),
		interpolation: 'LINEAR',
	};
	evaluateTrack(rotTrack, 0.5, out);
	const expectedSin = Math.sin(Math.PI / 8);
	const expectedCos = Math.cos(Math.PI / 8);
	assert.ok(Math.abs(Math.abs(out[1]!) - expectedSin) < 1e-5, `expected sin(22.5°), got ${out[1]}`);
	assert.ok(Math.abs(Math.abs(out[3]!) - expectedCos) < 1e-5, `expected cos(22.5°), got ${out[3]}`);

	// 3. CUBICSPLINE with zero tangents matches smoothstep (3s^2 - 2s^3) -> at s=0.5 is 0.5
	const cubicTrack: KeyframeTrack = {
		target: node,
		path: 'scale',
		times: new Float32Array([0, 2]),
		values: new Float32Array([
			0, 0, 0, 1, 1, 1, 0, 0, 0, // key 0: [in, val, out]
			0, 0, 0, 3, 3, 3, 0, 0, 0, // key 1: [in, val, out]
		]),
		interpolation: 'CUBICSPLINE',
	};
	evaluateTrack(cubicTrack, 1.0, out);
	assert.ok(Math.abs(out[0]! - 2.0) < 1e-5, `cubic midpoint should be 2.0, got ${out[0]}`);

	// 4. AnimationMixer weighted blend + pingpong + once loop
	const clipA: AnimationClip = {
		name: 'A',
		duration: 1,
		tracks: [{ target: node, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 10, 0, 0]), interpolation: 'LINEAR' }],
	};
	const clipB: AnimationClip = {
		name: 'B',
		duration: 1,
		tracks: [{ target: node, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 0, 10, 0]), interpolation: 'LINEAR' }],
	};
	const mixer = new AnimationMixer();
	const actA = mixer.clipAction(clipA).play();
	const actB = mixer.clipAction(clipB).play();
	actA.weight = 0.75;
	actB.weight = 0.25;
	actA.loop = 'once';
	actB.loop = 'pingpong';
	mixer.update(0.5);
	node.updateWorldMatrices();
	assert.ok(Math.abs(node.localMatrix[12]! - 3.75) < 1e-5, 'blended X = 0.75 * 5');
	assert.ok(Math.abs(node.localMatrix[13]! - 1.25) < 1e-5, 'blended Y = 0.25 * 5');
	mixer.update(1.0); // actA clamps at 1.0 (once), actB bounces to 0.5 (pingpong)
	assert.equal(actA.time, 1.0);
	assert.equal(actA.paused, true);
	assert.ok(Math.abs(actB.time - 0.5) < 1e-5);
});

test('Skinned meshes and morph targets deform vertices, cast deformed shadows, and load from glTF 2.0', async () => {
	// Build a minimal glTF 2.0 document with a 2-joint skin, 1 morph target, and 1 animation clip
	const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
	const indices = new Uint16Array([0, 1, 2]);
	// Vertex 0 & 1 bound 100% to joint 0; vertex 2 bound 100% to joint 1
	const joints0 = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0]);
	const weights0 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
	// Morph target 0 shifts vertex 1 by +2 on Y
	const morphPos = new Float32Array([0, 0, 0, 0, 2, 0, 0, 0, 0]);
	// 2 identity inverse bind matrices
	const ibms = new Float32Array([
		1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
		1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
	]);
	// Animation: joint 1 translates from (0,0,0) to (0,4,0) over 1s; morph weight 0 goes 0 -> 1 over 1s
	const times = new Float32Array([0, 1]);
	const jointTrans = new Float32Array([0, 0, 0, 0, 4, 0]);
	const morphAnim = new Float32Array([0, 1]);

	const chunks: Uint8Array[] = [
		new Uint8Array(positions.buffer),
		new Uint8Array(normals.buffer),
		new Uint8Array(indices.buffer),
		joints0,
		new Uint8Array(weights0.buffer),
		new Uint8Array(morphPos.buffer),
		new Uint8Array(ibms.buffer),
		new Uint8Array(times.buffer),
		new Uint8Array(jointTrans.buffer),
		new Uint8Array(morphAnim.buffer),
	];
	let totalBytes = 0;
	const offsets: number[] = [];
	for (const c of chunks) {
		const aligned = (totalBytes + 3) & ~3;
		offsets.push(aligned);
		totalBytes = aligned + c.byteLength;
	}
	const bin = new Uint8Array(totalBytes);
	chunks.forEach((c, i) => bin.set(c, offsets[i]!));

	const gltfJson: Record<string, unknown> = {
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0, 1] }],
		nodes: [
			{ name: 'SkinnedTri', mesh: 0, skin: 0 },
			{ name: 'Joint0', children: [2] },
			{ name: 'Joint1' },
		],
		skins: [{ name: 'Arm', joints: [1, 2], inverseBindMatrices: 6 }],
		meshes: [
			{
				name: 'Tri',
				weights: [0],
				primitives: [
					{
						attributes: { POSITION: 0, NORMAL: 1, JOINTS_0: 3, WEIGHTS_0: 4 },
						indices: 2,
						targets: [{ POSITION: 5 }],
					},
				],
			},
		],
		animations: [
			{
				name: 'Stretch',
				samplers: [
					{ input: 7, output: 8, interpolation: 'LINEAR' },
					{ input: 7, output: 9, interpolation: 'LINEAR' },
				],
				channels: [
					{ sampler: 0, target: { node: 2, path: 'translation' } },
					{ sampler: 1, target: { node: 0, path: 'weights' } },
				],
			},
		],
		bufferViews: chunks.map((c, i) => ({ buffer: 0, byteOffset: offsets[i]!, byteLength: c.byteLength })),
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
			{ bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
			{ bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' },
			{ bufferView: 3, componentType: 5121, count: 3, type: 'VEC4' },
			{ bufferView: 4, componentType: 5126, count: 3, type: 'VEC4' },
			{ bufferView: 5, componentType: 5126, count: 3, type: 'VEC3' },
			{ bufferView: 6, componentType: 5126, count: 2, type: 'MAT4' },
			{ bufferView: 7, componentType: 5126, count: 2, type: 'SCALAR' },
			{ bufferView: 8, componentType: 5126, count: 2, type: 'VEC3' },
			{ bufferView: 9, componentType: 5126, count: 2, type: 'SCALAR' },
		],
	};

	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const loaded = await loadGLTF(gltfJson, [bin], scene, renderer);

	assert.equal(loaded.skins.length, 1, '1 skin loaded');
	assert.equal(loaded.skins[0]!.joints.length, 2, '2 joints resolved');
	assert.equal(loaded.animations.length, 1, '1 animation clip loaded');
	assert.equal(loaded.animations[0]!.name, 'Stretch');
	assert.equal(loaded.animations[0]!.tracks.length, 2);

	const meshNode = loaded.root.children[0]!;
	assert.equal(meshNode.attachment?.kind, 'mesh');
	if (meshNode.attachment?.kind !== 'mesh') throw new Error('expected mesh');
	assert.ok(meshNode.attachment.skin !== undefined, 'skin attached');
	assert.ok(meshNode.attachment.morphWeights !== undefined, 'morphWeights attached');

	// Play animation halfway (t = 0.5): Joint1 moves to Y=2, morph weight becomes 0.5
	const mixer = new AnimationMixer();
	mixer.clipAction(loaded.animations[0]!).play();
	mixer.update(0.5);
	scene.update();

	const outPos = new Float32Array(9);
	const outNrm = new Float32Array(9);
	deformGeometry(
		meshNode.attachment.geometry.value,
		meshNode.attachment.morphWeights,
		meshNode.attachment.skin,
		meshNode.worldMatrix,
		outPos,
		outNrm,
	);
	// Vertex 0: unaffected -> (0, 0, 0)
	assert.deepEqual([outPos[0], outPos[1], outPos[2]], [0, 0, 0]);
	// Vertex 1: morphed by 0.5 * (0, 2, 0) -> (1, 1, 0)
	assert.ok(Math.abs(outPos[3]! - 1) < 1e-5 && Math.abs(outPos[4]! - 1) < 1e-5, `vertex 1 morphed to (1, 1, 0), got (${outPos[3]}, ${outPos[4]})`);
	// Vertex 2: skinned by Joint1 (+2 on Y) -> (0, 3, 0)
	assert.ok(Math.abs(outPos[6]! - 0) < 1e-5 && Math.abs(outPos[7]! - 3) < 1e-5, `vertex 2 skinned to (0, 3, 0), got (${outPos[6]}, ${outPos[7]})`);

	// Render with directional shadow + main pass and verify deformed buffer executes cleanly and leaks 0 bytes
	scene.add(new SceneNode({ name: 'Sun', position: [5, 10, 5], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: true } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 1, 8], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const stats = renderer.render(scene, cam, 1);
	assert.equal(stats.shadowDrawCalls, 1);
	assert.equal(stats.drawCalls, 1);

	loaded.dispose();
	scene.dispose();
	renderer.dispose();
	assert.equal(backend.allocatedBytes, 0, 'all deformed + static GPU buffers freed cleanly');
});

test('Deformed-mesh vertex buffers are freed when the mesh leaves the scene', async () => {
	useMeshDeformation();
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const base = createBoxGeometry(1);
	using geometry = uploadGeometry(scene, renderer, 'Morph', { ...base, morphTargets: [{ positions: new Float32Array(base.positions.length).fill(0.5) }] });
	using material = registerMaterial(scene, 'M', lambertMaterial());
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 6], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	renderer.render(scene, cam, 1);
	const baseline = { buffers: backend.liveBufferCount, bytes: backend.allocatedBytes };

	for (let i = 0; i < 5; i++) {
		const node = new SceneNode({ name: `Morph${i}`, attachment: { kind: 'mesh', geometry, material, castShadow: false, receiveShadow: false, morphWeights: new Float32Array([1]) } });
		scene.add(node);
		renderer.render(scene, cam, 1);
		assert.equal(backend.liveBufferCount, baseline.buffers + 1, 'one dynamic vertex buffer while the morphed mesh is in the scene');
		node.dispose();
		renderer.render(scene, cam, 1);
		assert.deepEqual({ buffers: backend.liveBufferCount, bytes: backend.allocatedBytes }, baseline, 'freed once the mesh is gone');
	}
});

test('GPU deformation bounds contain every deformed vertex (skin + morph, any pose)', () => {
	// 3 x 40 vertices on a strip; joints 0..3, some weights unnormalized, some zero (unskinned), one index past the skin.
	const vc = 120;
	const positions = new Float32Array(vc * 3);
	const joints = new Uint16Array(vc * 4);
	const weights = new Float32Array(vc * 4);
	const d0 = new Float32Array(vc * 3);
	const d1 = new Float32Array(vc * 3);
	let seed = 7;
	const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
	for (let v = 0; v < vc; v++) {
		positions.set([(v % 40) / 4 - 5, Math.floor(v / 40) - 1, rnd() * 0.3], v * 3);
		const j = Math.min(3, Math.floor((v % 40) / 10));
		if (v % 17 === 0) joints.set([0, 0, 0, 0], v * 4); // weights stay 0: not skinned
		else {
			joints.set([j, v % 23 === 0 ? 9 : Math.min(3, j + 1), 0, 0], v * 4);
			weights.set([0.5 + 0.4 * rnd(), 0.3, 0, 0], v * 4);
		}
		d0.set([rnd(), rnd(), rnd()], v * 3);
		d1.set([rnd() * 2, 0, rnd()], v * 3);
	}
	const geometry = {
		positions,
		normals: new Float32Array(vc * 3).fill(0.577),
		indices: new Uint16Array([0, 1, 2]),
		bounds: computeAABBFromPositions(positions),
		joints,
		weights,
		morphTargets: [{ positions: d0 }, { positions: d1 }],
	};
	const outPos = new Float32Array(vc * 3);
	const outNrm = new Float32Array(vc * 3);
	const bounds = { min: [0, 0, 0] as Vec3, max: [0, 0, 0] as Vec3 };
	for (let pose = 0; pose < 25; pose++) {
		const nodes = [0, 1, 2, 3].map((k) => new SceneNode({
			name: `J${k}`,
			position: [rnd() * 3, rnd() * 3, rnd() * 3],
			quaternion: quatFromAxisAngle([0, 0, 0, 1], normalizeVec3([0, 0, 0], [rnd(), rnd(), rnd()]), rnd() * Math.PI),
			scale: [1 + rnd() * 0.5, 1 + rnd() * 0.5, 1 + rnd() * 0.5],
		}));
		nodes.forEach((n) => n.updateWorldMatrices(false));
		const skin = { joints: nodes };
		const mesh = createMat4();
		const morphWeights = new Float32Array([rnd() * 1.5, pose % 3 === 0 ? 0 : rnd()]);
		deformGeometry(geometry, morphWeights, skin, mesh, outPos, outNrm);
		const jm = computeSkinMatrices(skin, mesh, new Float32Array(64));
		const active = [0, 1].filter((t) => Math.abs(morphWeights[t]!) >= 1e-6);
		deformedBounds(geometry, new Uint32Array(active), new Float32Array(active.map((t) => morphWeights[t]!)), active.length, jm, 4, bounds);
		for (let v = 0; v < vc; v++) {
			for (let c = 0; c < 3; c++) {
				const x = outPos[v * 3 + c]!;
				assert.ok(x >= bounds.min[c]! - 1e-4 && x <= bounds.max[c]! + 1e-4, `pose ${pose}: vertex ${v} axis ${c} = ${x} outside [${bounds.min[c]}, ${bounds.max[c]}]`);
			}
		}
	}
	// A joint index past the skin uses its last joint, as the CPU and GPU paths do.
	const pair = { positions: new Float32Array([0, 0, 0, 1, 0, 0]), normals: new Float32Array(6), indices: new Uint16Array([0, 1, 0]), bounds: { min: [0, 0, 0] as Vec3, max: [1, 0, 0] as Vec3 }, joints: new Uint16Array([0, 0, 0, 0, 5, 0, 0, 0]), weights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0]) };
	const far = new SceneNode({ name: 'Far', position: [100, 0, 0] });
	far.updateWorldMatrices(false);
	const pairSkin = { joints: [new SceneNode({ name: 'Near' }), far] };
	pairSkin.joints[0]!.updateWorldMatrices(false);
	deformGeometry(pair, undefined, pairSkin, createMat4(), outPos, outNrm);
	assert.equal(outPos[3], 101, 'joint 5 clamps to joint 1');
	deformedBounds(pair, new Uint32Array(0), new Float32Array(0), 0, computeSkinMatrices(pairSkin, createMat4(), new Float32Array(32)), 2, bounds);
	assert.ok(bounds.max[0] >= 101 && bounds.min[0] <= 0, `bounds [${bounds.min[0]}, ${bounds.max[0]}] cover both vertices`);
	// Morph only (no skin): the bounds are the base box widened by the weighted delta ranges.
	deformedBounds(geometry, new Uint32Array([1]), new Float32Array([-1]), 1, null, 0, bounds);
	deformGeometry(geometry, new Float32Array([0, -1]), undefined, createMat4(), outPos, outNrm);
	const exact = computeAABBFromPositions(outPos);
	for (let c = 0; c < 3; c++) assert.ok(bounds.min[c]! <= exact.min[c]! + 1e-5 && bounds.max[c]! >= exact.max[c]! - 1e-5);
});

test('Renderer deforms on the GPU deformer when it accepts a mesh, and on the CPU otherwise', async () => {
	const calls = { factory: 0, deform: 0, flush: 0, release: 0, dispose: 0 };
	let accept = true;
	let farAway = false;
	const stub: GpuMeshDeformer = {
		deform(_node, _geom, _base, _mw, _skin, _world, out, bounds) {
			calls.deform++;
			if (!accept) return false;
			assert.equal(out.descriptor.usage, 'vertex-storage', 'the output buffer can be written by a compute shader');
			const o = farAway ? 1000 : 0;
			bounds.min[0] = bounds.min[1] = bounds.min[2] = o - 1;
			bounds.max[0] = bounds.max[1] = bounds.max[2] = o + 1;
			return true;
		},
		flush: () => void calls.flush++,
		release: () => void calls.release++,
		dispose: () => void calls.dispose++,
	};
	registerMeshDeformer(deformGeometry, () => (calls.factory++, stub));
	try {
		const backend = new HeadlessMockBackend();
		let deformedWrites = 0;
		const write = backend.writeBuffer.bind(backend);
		backend.writeBuffer = (ref, data, offset) => {
			if (ref.descriptor.label.startsWith('ather3d:deformed')) deformedWrites++;
			write(ref, data, offset);
		};
		const renderer = new Renderer({ backend });
		await renderer.init();
		using scene = new SceneGraph();
		const base = createBoxGeometry(1);
		using geometry = uploadGeometry(scene, renderer, 'Morph', { ...base, morphTargets: [{ positions: new Float32Array(base.positions.length).fill(0.5) }] });
		using material = registerMaterial(scene, 'M', lambertMaterial());
		const cam = new SceneNode({ name: 'Cam', position: [0, 0, 6], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
		scene.add(cam);
		const node = new SceneNode({ name: 'Morph', attachment: { kind: 'mesh', geometry, material, castShadow: false, receiveShadow: false, morphWeights: new Float32Array([1]) } });
		scene.add(node);

		let stats = renderer.render(scene, cam, 1);
		assert.deepEqual([stats.gpuDeformedMeshes, stats.cpuDeformedMeshes, stats.drawCalls], [1, 0, 1]);
		assert.deepEqual([calls.factory, calls.flush, deformedWrites], [1, 1, 0], 'one deformer per renderer, flushed once, no CPU upload');

		farAway = true;
		stats = renderer.render(scene, cam, 1);
		assert.equal(stats.drawCalls, 0, 'culling uses the bounds the GPU deformer reports');
		farAway = false;

		accept = false;
		stats = renderer.render(scene, cam, 1);
		assert.deepEqual([stats.gpuDeformedMeshes, stats.cpuDeformedMeshes, stats.drawCalls], [0, 1, 1], 'a mesh the GPU deformer refuses is deformed on the CPU');
		assert.deepEqual([calls.flush, deformedWrites], [2, 1], 'nothing to flush when no mesh went to the GPU');

		accept = true;
		renderer.meshDeformation = 'cpu';
		const before = calls.deform;
		stats = renderer.render(scene, cam, 1);
		assert.deepEqual([stats.gpuDeformedMeshes, stats.cpuDeformedMeshes, calls.deform - before], [0, 1, 0], "meshDeformation: 'cpu' never asks the GPU deformer");
		renderer.meshDeformation = 'gpu';
		renderer.render(scene, cam, 1);

		node.dispose();
		renderer.render(scene, cam, 1);
		assert.equal(calls.release, 1, 'GPU state is released when the mesh leaves the scene');
		renderer.dispose();
		assert.deepEqual([calls.factory, calls.dispose], [1, 1]);
	} finally {
		useMeshDeformation();
	}

	// A deformer that throws (an exotic driver, a mock device without compute) never breaks a frame.
	let throws = 0;
	registerMeshDeformer(deformGeometry, () => ({ deform: () => { throws++; throw new Error('no compute'); }, flush() {}, release() {}, dispose() {} }));
	const warn = console.warn;
	let warned = 0;
	console.warn = () => void warned++;
	try {
		const backend = new HeadlessMockBackend();
		using renderer = new Renderer({ backend });
		await renderer.init();
		using scene = new SceneGraph();
		const base = createBoxGeometry(1);
		using geometry = uploadGeometry(scene, renderer, 'Morph', { ...base, morphTargets: [{ positions: new Float32Array(base.positions.length).fill(0.5) }] });
		using material = registerMaterial(scene, 'M', lambertMaterial());
		const cam = new SceneNode({ name: 'Cam', position: [0, 0, 6], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
		scene.add(cam);
		scene.add(new SceneNode({ name: 'Morph', attachment: { kind: 'mesh', geometry, material, castShadow: false, receiveShadow: false, morphWeights: new Float32Array([1]) } }));
		for (let i = 0; i < 3; i++) {
			const stats = renderer.render(scene, cam, 1);
			assert.deepEqual([stats.gpuDeformedMeshes, stats.cpuDeformedMeshes, stats.drawCalls], [0, 1, 1]);
		}
		assert.deepEqual([throws, warned], [1, 1], 'after one failure the renderer stays on the CPU, and says so once');
	} finally {
		console.warn = warn;
		useMeshDeformation();
	}

	// The headless backend has no GPU, so the real deformer leaves every mesh to the CPU.
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const base = createBoxGeometry(1);
	using geometry = uploadGeometry(scene, renderer, 'Morph', { ...base, morphTargets: [{ positions: new Float32Array(base.positions.length).fill(0.5) }] });
	using material = registerMaterial(scene, 'M', lambertMaterial());
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 6], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	scene.add(new SceneNode({ name: 'Morph', attachment: { kind: 'mesh', geometry, material, castShadow: false, receiveShadow: false, morphWeights: new Float32Array([1]) } }));
	const stats = renderer.render(scene, cam, 1);
	assert.deepEqual([stats.gpuDeformedMeshes, stats.cpuDeformedMeshes], [0, 1]);
});

test('AnimationMixer blends toward the rest pose below full weight, averages actions, and restores rest when stopped', () => {
	const node = new SceneNode({ name: 'T', position: [1, 0, 0] });
	const clipTo = (name: string, x: number): AnimationClip => ({
		name,
		duration: 1,
		tracks: [{ target: node, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([x, 0, 0, x, 0, 0]), interpolation: 'LINEAR' }],
	});
	const a = clipTo('A', 11);
	const b = clipTo('B', 21);
	const mixer = new AnimationMixer();

	const actionA = mixer.clipAction(a).play();
	actionA.weight = 0.5;
	mixer.update(0.1);
	assert.ok(Math.abs(node.position[0] - 6) < 1e-5, `weight 0.5 is halfway between rest (1) and the clip (11); got ${node.position[0]}`);

	actionA.weight = 1;
	mixer.clipAction(b).play();
	mixer.update(0.1);
	assert.ok(Math.abs(node.position[0] - 16) < 1e-5, `two full-weight actions average; got ${node.position[0]}`);

	mixer.stopAll();
	mixer.update(0.1);
	assert.deepEqual([...node.position], [1, 0, 0], 'the rest pose returns when no action drives the node');
});

test('glTF: sparse morph targets load, and a skin with a missing joint is rejected', async () => {
	// A triangle whose morph target is stored sparsely: only vertex 1 moves, by (0, 2, 0).
	const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	const indices = new Uint16Array([0, 1, 2]);
	const sparseIndices = new Uint16Array([1, 0]); // padded to 4 bytes
	const sparseValues = new Float32Array([0, 2, 0]);
	const chunks = [positions, indices, sparseIndices, sparseValues].map((a) => new Uint8Array(a.buffer));
	const offsets: number[] = [];
	let total = 0;
	for (const c of chunks) {
		offsets.push(total);
		total = (total + c.byteLength + 3) & ~3;
	}
	const bin = new Uint8Array(total);
	chunks.forEach((c, i) => bin.set(c, offsets[i]!));
	const doc = (skin: boolean): Record<string, unknown> => ({
		asset: { version: '2.0' },
		scenes: [{ nodes: [0] }],
		nodes: [{ name: 'Tri', mesh: 0, ...(skin ? { skin: 0 } : {}) }],
		...(skin ? { skins: [{ name: 'Broken', joints: [0, 99] }] } : {}),
		meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, targets: [{ POSITION: 2 }] }] }],
		bufferViews: chunks.map((c, i) => ({ buffer: 0, byteOffset: offsets[i]!, byteLength: c.byteLength })),
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
			{ bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
			{ componentType: 5126, count: 3, type: 'VEC3', sparse: { count: 1, indices: { bufferView: 2, componentType: 5123 }, values: { bufferView: 3 } } },
		],
	});

	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	using loaded = await loadGLTF(doc(false), [bin], scene, renderer);
	const target = loaded.geometries[0]!.value.morphTargets?.[0]?.positions;
	assert.deepEqual(target ? [...target] : null, [0, 0, 0, 0, 2, 0, 0, 0, 0], 'sparse values land on vertex 1; the rest stay zero');

	await assert.rejects(() => loadGLTF(doc(true), [bin], scene, renderer), /missing joint node 99/);
});

test('Normal, occlusion, and emissive maps compile to WGSL/GLSL, pack uniforms, and load from glTF 2.0 (sharing packed ORM)', async () => {
	// 1. Shader compilation for PBR and Physical with all 3 maps enabled
	for (const make of [createStandardPBRMaterial, createPhysicalMaterial]) {
		const g = make({ hasNormalTexture: true, hasOcclusionTexture: true, hasEmissiveTexture: true });
		const wgsl = compileToWGSL(g);
		const glsl = compileToGLSL300(g).fragment;
		assert.match(wgsl, /fn perturbNormal/);
		assert.match(wgsl, /@binding\(5\) var normalTex/);
		assert.match(wgsl, /@binding\(7\) var occlusionTex/);
		assert.match(wgsl, /@binding\(9\) var emissiveTex/);
		assert.match(glsl, /vec3 perturbNormal/);
		assert.match(glsl, /uniform sampler2D u_normalTex;/);
		assert.match(glsl, /uniform sampler2D u_occlusionTex;/);
		assert.match(glsl, /uniform sampler2D u_emissiveTex;/);
	}
	// Without normal map, perturbNormal is omitted cleanly
	assert.ok(!/perturbNormal/.test(compileToWGSL(createStandardPBRMaterial())));

	// 2. glTF 2.0 loading with packed ORM (shared metallicRoughness + occlusion), linear normal map, and sRGB emissive map
	const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	const uv0 = new Float32Array([0, 0, 1, 0, 0, 1]);
	const idx = new Uint16Array([0, 1, 2]);
	const fakeImg = new Uint8Array([1, 2, 3, 4]);
	const chunks = [new Uint8Array(pos.buffer), new Uint8Array(uv0.buffer), new Uint8Array(idx.buffer), fakeImg];
	let total = 0;
	const offs: number[] = [];
	for (const c of chunks) {
		const a = (total + 3) & ~3;
		offs.push(a);
		total = a + c.byteLength;
	}
	const bin = new Uint8Array(total);
	chunks.forEach((c, i) => bin.set(c, offs[i]!));

	const gltf: Record<string, unknown> = {
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ name: 'Mapped', mesh: 0 }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
		images: [
			{ bufferView: 3, mimeType: 'image/png' }, // 0: ORM (metallicRoughness + occlusion)
			{ bufferView: 3, mimeType: 'image/png' }, // 1: Normal
			{ bufferView: 3, mimeType: 'image/png' }, // 2: Emissive
		],
		textures: [{ source: 0 }, { source: 1 }, { source: 2 }],
		materials: [
			{
				name: 'FullMaps',
				pbrMetallicRoughness: { metallicRoughnessTexture: { index: 0 } },
				occlusionTexture: { index: 0, strength: 0.75 },
				normalTexture: { index: 1, scale: 1.5 },
				emissiveTexture: { index: 2 },
				emissiveFactor: [0.8, 0.4, 0.2],
			},
		],
		bufferViews: chunks.map((c, i) => ({ buffer: 0, byteOffset: offs[i]!, byteLength: c.byteLength })),
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
			{ bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
			{ bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' },
		],
	};

	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const loaded = await loadGLTF(gltf, [bin], scene, renderer, {
		decodeImage: () => ({ width: 1, height: 1, format: 'rgba8unorm-srgb', data: new Uint8Array([128, 128, 255, 255]) }),
	});
	// 3 textures total (packed ORM uploaded once linearly, normal linearly, emissive sRGB)
	assert.equal(loaded.textures.length, 3, 'packed ORM texture shared linearly without duplicate upload');
	const m = loaded.materials[0]!.value;
	assert.equal(m.metallicRoughnessTexture, m.occlusionTexture, 'ORM texture handle shared between MR and occlusion');
	assert.equal(m.metallicRoughnessTexture?.value.format, 'rgba8unorm', 'ORM/occlusion sampled linear');
	assert.equal(m.normalTexture?.value.format, 'rgba8unorm', 'normal map sampled linear');
	assert.equal(m.emissiveTexture?.value.format, 'rgba8unorm-srgb', 'emissive map sampled sRGB');
	assert.equal(m.normalScale, 1.5);
	assert.equal(m.normalSignY, undefined, 'glTF normal maps use the default (+Y up) convention');
	assert.equal(m.occlusionStrength, 0.75);

	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	renderer.render(scene, cam, 1);
	const mu = backend.lastMaterialUniforms!;
	assert.equal(mu.length, MATERIAL_UNIFORM_FLOATS);
	assert.ok(Math.abs(mu[27]! - 1.5) < 1e-6, 'u_normalScale at index 27');
	assert.ok(Math.abs(mu[32]! - 0.75) < 1e-6, 'u_occlusionStrength at index 32');
	assert.equal(mu[33], 1, 'u_normalSignY at index 33 defaults to 1');

	loaded.dispose();
	scene.dispose();
	renderer.dispose();
	assert.equal(backend.allocatedBytes, 0);
});

test('AnimationMixer transitions: fadeIn/fadeOut, crossFadeTo (with warp), additive blending + makeClipAdditive, startAt, and loop/finished events', () => {
	const node = new SceneNode({ name: 'Hero', position: [0, 0, 0] });
	const constClip = (name: string, x: number, duration = 1): AnimationClip => ({
		name,
		duration,
		tracks: [{ target: node, path: 'translation', times: new Float32Array([0, duration]), values: new Float32Array([x, 0, 0, x, 0, 0]), interpolation: 'LINEAR' }],
	});

	const mixer = new AnimationMixer();
	const walk = mixer.clipAction(constClip('Walk', 10, 2));
	const run = mixer.clipAction(constClip('Run', 20, 1));

	// 1. fadeIn ramps 0 -> 1 over 1s (blends toward rest pose at 0)
	walk.fadeIn(1);
	mixer.update(0.5);
	assert.ok(Math.abs(walk.weight - 0.5) < 1e-6);
	assert.ok(Math.abs(node.position[0] - 5) < 1e-5, 'fadeIn at 50% blends halfway from rest (0) to Walk (10)');
	mixer.update(0.5);
	assert.ok(Math.abs(walk.weight - 1) < 1e-6);
	assert.ok(Math.abs(node.position[0] - 10) < 1e-5);

	// 2. crossFadeTo with warp: Walk (dur 2) -> Run (dur 1) over 1s
	walk.crossFadeTo(run, 1, true);
	mixer.update(0.5);
	assert.ok(Math.abs(walk.weight - 0.5) < 1e-6 && Math.abs(run.weight - 0.5) < 1e-6);
	assert.ok(Math.abs(node.position[0] - 15) < 1e-5, 'midpoint of crossFade between 10 and 20 is 15');
	assert.ok(Math.abs(run.timeScale - 0.75) < 1e-5, 'warp ramps Run timeScale from 0.5 toward 1.0');
	mixer.update(0.5);
	assert.equal(walk.enabled, false, 'source action auto-stops when fadeOut finishes');
	assert.ok(Math.abs(run.weight - 1) < 1e-6 && Math.abs(run.timeScale - 1) < 1e-6);
	assert.ok(Math.abs(node.position[0] - 20) < 1e-5);

	// 3. fadeOut returns smoothly to rest pose and disables
	run.fadeOut(1);
	mixer.update(0.5);
	assert.ok(Math.abs(node.position[0] - 10) < 1e-5, 'fadeOut at 50% blends halfway back to rest (0)');
	mixer.update(0.5);
	assert.equal(run.enabled, false);
	assert.ok(Math.abs(node.position[0]) < 1e-5, 'rest pose restored after fadeOut completes');

	// 4. Additive blending (translation + rotation) via makeClipAdditive
	const q45: [number, number, number, number] = [0, Math.sin(Math.PI / 8), 0, Math.cos(Math.PI / 8)];
	const q90: [number, number, number, number] = [0, Math.sin(Math.PI / 4), 0, Math.cos(Math.PI / 4)];
	const baseClip: AnimationClip = {
		name: 'Base',
		duration: 1,
		tracks: [
			{ target: node, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([10, 0, 0, 10, 0, 0]), interpolation: 'LINEAR' },
			{ target: node, path: 'rotation', times: new Float32Array([0, 1]), values: new Float32Array([...q45, ...q45]), interpolation: 'LINEAR' },
		],
	};
	// Raw clip goes from (10, 45deg) at frame 0 to (14, 90deg) at frame 1 -> additive delta is (+4, +45deg)
	const rawExtra: AnimationClip = {
		name: 'Recoil',
		duration: 1,
		tracks: [
			{ target: node, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([10, 0, 0, 14, 0, 0]), interpolation: 'LINEAR' },
			{ target: node, path: 'rotation', times: new Float32Array([0, 1]), values: new Float32Array([...q45, ...q90]), interpolation: 'LINEAR' },
		],
	};
	const additiveClip = makeClipAdditive(rawExtra, 0);
	const baseAct = mixer.clipAction(baseClip).play();
	const addAct = mixer.clipAction(additiveClip);
	addAct.blendMode = 'additive';
	addAct.loop = 'once';
	addAct.play();
	mixer.update(1.0);
	assert.ok(Math.abs(node.position[0] - 14) < 1e-5, 'additive translation adds +4 onto base 10');
	// Base 45deg + additive 45deg = 90deg Y rotation
	assert.ok(Math.abs(Math.abs(node.quaternion[1]) - q90[1]) < 1e-4, `additive rotation composes to 90°, got y=${node.quaternion[1]}`);
	assert.ok(Math.abs(Math.abs(node.quaternion[3]) - q90[3]) < 1e-4);

	// Additive weight 0.5 adds +2 and +22.5deg
	addAct.weight = 0.5;
	mixer.update(0);
	assert.ok(Math.abs(node.position[0] - 12) < 1e-5, 'additive translation scales by weight');
	const q67_5_y = Math.sin((67.5 * Math.PI) / 360);
	assert.ok(Math.abs(Math.abs(node.quaternion[1]) - q67_5_y) < 1e-3, 'additive rotation scales by weight');

	// Additive alone (base stopped) layers on top of rest pose
	baseAct.stop();
	mixer.update(0);
	assert.ok(Math.abs(node.position[0] - 2) < 1e-5, 'additive alone layers onto rest pose');
	addAct.stop();
	mixer.update(0);
	assert.ok(Math.abs(node.position[0]) < 1e-5, 'stopping additive restores rest pose');

	// 5. Loop & finished events, startAt delay, clampWhenFinished=false, and unsubscribe
	const loops: AnimationLoopEvent[] = [];
	const finishes: AnimationFinishedEvent[] = [];
	const unsubLoop = mixer.on('loop', (e) => loops.push(e));
	const unsubFinish = mixer.on('finished', (e) => finishes.push(e));

	const loopAct = mixer.clipAction(constClip('LoopClip', 5, 1)).play();
	mixer.update(1.2);
	assert.equal(loops.length, 1);
	assert.equal(loops[0]!.action, loopAct);
	assert.equal(loops[0]!.loopDelta, 1);
	loopAct.stop();

	const onceAct = mixer.clipAction(constClip('OnceClip', 8, 0.5));
	onceAct.loop = 'once';
	onceAct.clampWhenFinished = false;
	onceAct.startAt(mixer.time + 0.5).play();
	mixer.update(0.25);
	assert.equal(onceAct.time, 0, 'startAt holds playback until mixer.time reaches threshold');
	assert.equal(finishes.length, 0);
	mixer.update(0.25); // reaches startAt time, begins
	mixer.update(0.6); // finishes 0.5s clip
	assert.equal(finishes.length, 1);
	assert.equal(finishes[0]!.action, onceAct);
	assert.equal(finishes[0]!.direction, 1);
	assert.equal(onceAct.enabled, false, 'clampWhenFinished=false disables action on finish');
	assert.ok(Math.abs(node.position[0]) < 1e-5, 'clampWhenFinished=false restores rest pose');

	// Unsubscribe works
	unsubLoop();
	unsubFinish();
	onceAct.reset().play();
	mixer.update(1.0);
	assert.equal(finishes.length, 1, 'unsubscribed listener receives no further events');
});

test('AnimationMixer repetitions, syncWith, halt, setTime, uncacheClip/uncacheRoot/dispose, and arbitrary property tracks', () => {
	// 1. Repetitions on repeat and pingpong
	const node = new SceneNode({ name: 'Actor', position: [0, 0, 0] });
	const clip: AnimationClip = {
		name: 'Move',
		duration: 1,
		tracks: [{ target: node, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 10, 0, 0]), interpolation: 'LINEAR' }],
	};
	const mixer = new AnimationMixer();
	let loopEvents = 0;
	let finishEvents = 0;
	mixer.on('loop', () => loopEvents++);
	mixer.on('finished', () => finishEvents++);

	const act = mixer.clipAction(clip).setLoop('repeat', 3).play();
	mixer.update(1.1); // loop 1
	assert.equal(loopEvents, 1);
	assert.equal(finishEvents, 0);
	mixer.update(1.1); // loop 2
	assert.equal(loopEvents, 2);
	assert.equal(finishEvents, 0);
	mixer.update(1.1); // 3rd pass finishes
	assert.equal(finishEvents, 1);
	assert.equal(act.time, 1);
	assert.equal(act.paused, true);

	// Pingpong with 2 repetitions: 0 -> 1 (bounce 1) -> 0 (finish at 0)
	loopEvents = 0;
	finishEvents = 0;
	act.reset().setLoop('pingpong', 2).play();
	mixer.update(1.2); // bounces at 1.0 -> now at 0.8 heading back
	assert.equal(loopEvents, 1);
	assert.equal(finishEvents, 0);
	assert.ok(Math.abs(act.time - 0.8) < 1e-5);
	mixer.update(1.0); // finishes at 0
	assert.equal(finishEvents, 1);
	assert.equal(act.time, 0);
	assert.equal(act.paused, true);

	// 2. syncWith, halt, and mixer.setTime
	const clip2: AnimationClip = {
		name: 'Move2',
		duration: 1,
		tracks: [{ target: node, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 20, 0, 0]), interpolation: 'LINEAR' }],
	};
	act.reset().setLoop('repeat', Infinity).play();
	act.timeScale = 2;
	mixer.update(0.2); // act.time = 0.4
	const act2 = mixer.clipAction(clip2).syncWith(act);
	assert.ok(Math.abs(act2.time - 0.4) < 1e-6);
	assert.equal(act2.timeScale, 2);

	act.halt(1.0);
	mixer.update(0.5);
	assert.ok(Math.abs(act.timeScale - 1.0) < 1e-6, 'halt ramps timeScale halfway to 0');
	mixer.update(0.5);
	assert.ok(Math.abs(act.timeScale) < 1e-6, 'halt reaches timeScale 0');
	assert.equal(act.paused, true, 'halt pauses at timeScale 0');

	act.timeScale = 1;
	act.play(); // resume after halting
	mixer.setTime(0.25);
	assert.ok(Math.abs(mixer.time - 0.25) < 1e-6);
	assert.ok(Math.abs(node.position[0] - 2.5) < 1e-5, 'mixer.setTime jumps whole mixer to 0.25s');

	// 3. uncacheClip, uncacheRoot, and dispose release references cleanly
	assert.equal(mixer.cachedClipCount, 2);
	assert.equal(mixer.bindingCount, 1);
	mixer.uncacheClip(clip);
	assert.equal(mixer.cachedClipCount, 1);
	assert.equal(mixer.bindingCount, 1, 'clip2 still references node binding');
	mixer.uncacheClip(clip2);
	assert.equal(mixer.cachedClipCount, 0);
	assert.equal(mixer.bindingCount, 0, 'orphaned binding pruned once last referencing clip is uncached');

	const charRoot = new SceneNode({ name: 'Character' });
	const hand = new SceneNode({ name: 'Hand' });
	charRoot.add(hand);
	const waveClip: AnimationClip = {
		name: 'Wave',
		duration: 1,
		tracks: [{ target: hand, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 1, 2, 3]), interpolation: 'LINEAR' }],
	};
	mixer.clipAction(waveClip).play();
	mixer.update(0.5);
	assert.equal(mixer.cachedClipCount, 1);
	assert.equal(mixer.bindingCount, 1);
	mixer.uncacheRoot(charRoot);
	assert.equal(mixer.cachedClipCount, 0, 'uncacheRoot drops clips referencing removed character subtree');
	assert.equal(mixer.bindingCount, 0, 'uncacheRoot releases all bindings in removed character subtree');

	// 4. Arbitrary property tracks: material baseColor, light intensity, camera fovRad (including blending + rest pose)
	const mat = { baseColor: [1, 0, 0, 1] as [number, number, number, number], roughness: 0.2 };
	const light = { intensity: 1.0 };
	const cam = { fovRad: 1.0 };
	const propClip: AnimationClip = {
		name: 'FadeScene',
		duration: 1,
		tracks: [
			{ target: vectorProperty(mat, 'baseColor', 4), path: 'property', times: new Float32Array([0, 1]), values: new Float32Array([1, 0, 0, 1, 0, 0, 1, 1]), interpolation: 'LINEAR' },
			{ target: scalarProperty(light, 'intensity'), path: 'property', times: new Float32Array([0, 1]), values: new Float32Array([1, 5]), interpolation: 'LINEAR' },
			{ target: scalarProperty(cam, 'fovRad'), path: 'property', times: new Float32Array([0, 1]), values: new Float32Array([1.0, 2.0]), interpolation: 'LINEAR' },
		],
	};
	const propAct = mixer.clipAction(propClip).setLoop('once', 1).play();
	mixer.update(0.5);
	assert.ok(Math.abs(mat.baseColor[0] - 0.5) < 1e-5 && Math.abs(mat.baseColor[2] - 0.5) < 1e-5, 'material baseColor animated');
	assert.ok(Math.abs(light.intensity - 3.0) < 1e-5, 'light intensity animated');
	assert.ok(Math.abs(cam.fovRad - 1.5) < 1e-5, 'camera fovRad animated');

	// Rest-pose blend works on arbitrary properties too
	propAct.weight = 0.5;
	mixer.update(0);
	assert.ok(Math.abs(light.intensity - 2.0) < 1e-5, 'half weight blends halfway from rest (1) to target (3)');
	propAct.stop();
	mixer.update(0);
	assert.ok(Math.abs(light.intensity - 1.0) < 1e-5, 'stopping restores rest intensity');
	assert.ok(Math.abs(mat.baseColor[0] - 1.0) < 1e-5 && Math.abs(mat.baseColor[2]) < 1e-5, 'stopping restores rest baseColor');

	mixer.dispose();
	assert.equal(mixer.cachedClipCount, 0);
	assert.equal(mixer.bindingCount, 0);
});

test('An emissive map glows without an emissiveFactor; glTF and Three.js materials keep their black default', async () => {
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const emissiveTexture = uploadTexture(scene, renderer, 'Glow', { width: 1, height: 1, format: 'rgba8unorm-srgb', data: new Uint8Array(4) });
	const glow = (m: MaterialData): number[] => {
		const node = new SceneNode({ name: 'Mesh', attachment: { kind: 'mesh', geometry: box, material: registerMaterial(scene, 'm', m), castShadow: false, receiveShadow: false } });
		scene.add(node);
		renderer.render(scene, cam, 1);
		scene.root.remove(node);
		return [...backend.lastMaterialUniforms!.subarray(8, 11)];
	};
	assert.deepEqual(glow(pbrMaterial({ emissiveTexture })), [1, 1, 1]);
	assert.deepEqual(glow(pbrMaterial({ emissiveTexture, emissiveFactor: [0, 0.5, 0] })), [0, 0.5, 0], 'a factor of its own wins, zeros too');
	assert.deepEqual(glow(pbrMaterial({})), [0, 0, 0], 'no map, no glow');

	const gltf = { asset: { version: '2.0' }, images: [{ bufferView: 0, mimeType: 'image/png' }], textures: [{ source: 0 }], materials: [{ emissiveTexture: { index: 0 } }], buffers: [{ byteLength: 84 }],
		bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0 };
	const loaded = await loadGLTF(gltf as never, [new Uint8Array(84)], scene, renderer, { decodeImage: () => ({ width: 1, height: 1, format: 'rgba8unorm-srgb', data: new Uint8Array(4) }) });
	assert.ok(loaded.materials[0]!.value.emissiveTexture);
	assert.deepEqual(loaded.materials[0]!.value.emissiveFactor, [0, 0, 0]);
	const three = importThreeMaterial({ type: 'MeshStandardMaterial', emissiveMap: {} } as never, { resolveTexture: () => emissiveTexture });
	assert.equal(three.emissiveTexture, emissiveTexture);
	assert.deepEqual(three.emissiveFactor, [0, 0, 0]);
});

test('A material keeps its normal, occlusion and emissive textures alive until it is released', () => {
	const backend = new HeadlessMockBackend();
	const renderer = new Renderer({ backend });
	const scene = new SceneGraph();
	const tex = (label: string) => uploadTexture(scene, renderer, label, { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array(4) });
	const normalTexture = tex('N');
	const occlusionTexture = tex('AO');
	const emissiveTexture = tex('E');
	const material = registerMaterial(scene, 'M', pbrMaterial({ normalTexture, occlusionTexture, emissiveTexture }));
	for (const t of [normalTexture, occlusionTexture, emissiveTexture]) t.release();
	for (const t of [normalTexture, occlusionTexture, emissiveTexture]) assert.equal(t.refCount, 1, 'the material still holds the texture');
	material.release();
	for (const t of [normalTexture, occlusionTexture, emissiveTexture]) assert.equal(t.refCount, 0, 'released with the material');
	scene.dispose();
	renderer.dispose();
	assert.equal(backend.allocatedBytes, 0);
});

test('AnimationMixer: a crossfade reversed midway settles at full weight, and additive clips use one reference moment', () => {
	const near = (a: number, b: number, msg: string) => assert.ok(Math.abs(a - b) < 1e-4, `${msg}: ${a} vs ${b}`);
	const n = new SceneNode({ name: 'n', position: [0, 0, 0] });
	const slide = (name: string, x: number): AnimationClip => ({
		name,
		duration: 1,
		tracks: [{ target: n, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([x, 0, 0, x, 0, 0]), interpolation: 'LINEAR' }],
	});
	const mixer = new AnimationMixer();
	const a = mixer.clipAction(slide('A', 10));
	const b = mixer.clipAction(slide('B', 20));
	a.play();
	mixer.update(0.25);
	a.crossFadeTo(b, 1);
	mixer.update(0.5);
	near(a.weight, 0.5, 'A halfway through fading out');
	const aTime = a.time;
	b.crossFadeTo(a, 1); // change of mind: back to A, from where it is
	near(a.weight, 0.5, 'A does not jump to 0');
	near(a.time, aTime, 'A keeps playing from where it was');
	for (let i = 0; i < 20; i++) mixer.update(0.1);
	near(a.weight, 1, 'A back to full weight');
	assert.equal(b.enabled, false, 'B stopped after fading out');
	near(n.position[0]!, 10, 'pose is all A, none of the rest pose');

	// startAt: on the frame the action starts, it advances only by the time after the start.
	const late = mixer.clipAction(slide('Late', 1));
	mixer.stopAll();
	late.reset().play().startAt(mixer.time + 0.3);
	mixer.update(0.2);
	near(late.time, 0, 'still waiting');
	mixer.update(0.2);
	near(late.time, 0.1, 'started 0.1 s into this frame');

	// makeClipAdditive: the reference pose is one moment across tracks with different key times.
	const m = new SceneNode({ name: 'm' });
	const clip: AnimationClip = {
		name: 'C',
		duration: 2,
		tracks: [
			{ target: m, path: 'translation', times: new Float32Array([0, 1, 2]), values: new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]), interpolation: 'LINEAR' },
			{ target: m, path: 'scale', times: new Float32Array([0, 2]), values: new Float32Array([1, 1, 1, 3, 3, 3]), interpolation: 'LINEAR' },
		],
	};
	const additive = makeClipAdditive(clip, 1);
	near(additive.tracks[0]!.values[3]!, 0, 'translation delta is 0 at t = 1');
	near(additive.tracks[1]!.values[0]!, -1, 'scale reference is its value at t = 1 (2), not at its second key (3)');

	// CUBICSPLINE rotations: the additive delta equals inv(ref) × original at any time, tangents included.
	const r = new SceneNode({ name: 'r' });
	const q = (deg: number) => [0, Math.sin((deg * Math.PI) / 360), 0, Math.cos((deg * Math.PI) / 360)];
	const cubic: KeyframeTrack = {
		target: r,
		path: 'rotation',
		times: new Float32Array([0, 1]),
		values: new Float32Array([0, 0.3, 0, 0, ...q(20), 0, 0.5, 0, 0, 0, 0.2, 0, 0, ...q(90), 0, 0.4, 0, 0]),
		interpolation: 'CUBICSPLINE',
	};
	const addCubic = makeClipAdditive({ name: 'R', duration: 1, tracks: [cubic] });
	const orig = new Float32Array(4), delta = new Float32Array(4);
	evaluateTrack(cubic, 0.4, orig);
	evaluateTrack(addCubic.tracks[0]!, 0.4, delta);
	const angle = (v: Float32Array) => (2 * Math.atan2(v[1]!, v[3]!) * 180) / Math.PI;
	near(angle(delta), angle(orig) - 20, 'delta rotation = original minus the 20° reference');

	// Additive weight 2 doubles a rotation's angle, as it doubles a translation.
	const s = new SceneNode({ name: 's' });
	const turn: AnimationClip = {
		name: 'Turn',
		duration: 1,
		tracks: [
			{ target: s, path: 'rotation', times: new Float32Array([0]), values: new Float32Array(q(30)), interpolation: 'LINEAR' },
			{ target: s, path: 'translation', times: new Float32Array([0]), values: new Float32Array([1, 0, 0]), interpolation: 'LINEAR' },
		],
	};
	const mixer2 = new AnimationMixer();
	const layer = mixer2.clipAction(turn);
	layer.blendMode = 'additive';
	layer.weight = 2;
	layer.play();
	mixer2.update(0.1);
	near((2 * Math.atan2(s.quaternion[1]!, s.quaternion[3]!) * 180) / Math.PI, 60, 'rotation angle doubled');
	near(s.position[0]!, 2, 'translation doubled');
});

test('AnimationMixer uncaching restores poses and releases shared clips; halt pauses; loop events on big steps; typed property helpers', () => {
	const near = (a: number, b: number, msg: string) => assert.ok(Math.abs(a - b) < 1e-4, `${msg}: ${a} vs ${b}`);
	const slide = (name: string, ...nodes: SceneNode[]): AnimationClip => ({
		name,
		duration: 1,
		tracks: nodes.map((target) => ({ target, path: 'translation' as const, times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 10, 0, 0]), interpolation: 'LINEAR' as const })),
	});

	// uncacheOwner on a node that shares a clip with another node: the clip goes, both return to rest, nothing re-binds.
	const a = new SceneNode({ name: 'a' });
	const b = new SceneNode({ name: 'b' });
	const mixer = new AnimationMixer();
	mixer.clipAction(slide('AB', a, b)).play();
	mixer.update(0.5);
	near(a.position[0]!, 5, 'a animated');
	mixer.uncacheOwner(a);
	assert.equal(mixer.cachedClipCount, 0, 'the clip that animates a is removed');
	assert.equal(mixer.bindingCount, 0, 'no binding left');
	near(a.position[0]!, 0, 'a back at rest');
	near(b.position[0]!, 0, 'b back at rest (its clip was removed too)');
	mixer.update(0.1);
	assert.equal(mixer.bindingCount, 0, 'a is not re-bound on the next update');

	// uncacheClip on a node that stays in the scene returns it to rest; a binding another clip uses stays.
	const c = new SceneNode({ name: 'c' });
	const walk = slide('Walk', c);
	const run = slide('Run', c);
	mixer.clipAction(walk).play();
	mixer.clipAction(run);
	mixer.update(0.5);
	mixer.uncacheClip(walk);
	assert.equal(mixer.bindingCount, 1, 'Run still uses c.translation');
	mixer.uncacheClip(run);
	near(c.position[0]!, 0, 'c back at rest once no clip drives it');

	// dispose() restores too.
	const d = new SceneNode({ name: 'd' });
	mixer.clipAction(slide('D', d)).play();
	mixer.update(0.5);
	mixer.dispose();
	near(d.position[0]!, 0, 'dispose restores rest');

	// halt() ramps the speed to 0 and then pauses, as in Three.js.
	const m2 = new AnimationMixer();
	const h = m2.clipAction(slide('H', new SceneNode({ name: 'h' }))).play();
	h.halt(0.5);
	for (let i = 0; i < 10; i++) m2.update(0.1);
	assert.equal(h.timeScale, 0);
	assert.equal(h.paused, true, 'paused after halting');

	// One big step through a finite repeat reports the intermediate loop boundaries and the finish.
	const m3 = new AnimationMixer();
	const r = m3.clipAction(slide('R', new SceneNode({ name: 'r' })));
	r.setLoop('repeat', 3).play();
	let loops = 0;
	let finished = 0;
	m3.on('loop', (e) => (loops += e.loopDelta));
	m3.on('finished', () => finished++);
	m3.update(5);
	assert.equal(loops, 2, 'two boundaries crossed before the third, final cycle ends');
	assert.equal(finished, 1);

	// Property helpers only accept number and number-array fields.
	const n = new SceneNode({ name: 'n' });
	const light = { intensity: 1, color: [1, 1, 1] as [number, number, number], name: 'L' };
	scalarProperty(light, 'intensity');
	vectorProperty(light, 'color', 3);
	// @ts-expect-error: a string field
	scalarProperty(light, 'name');
	// @ts-expect-error: an array of nodes
	vectorProperty(n, 'children', 3);
	// @ts-expect-error: a number field is not an array
	vectorProperty(light, 'intensity', 1);
});

test('Skinning takes 8 bones per vertex (JOINTS_1 / WEIGHTS_1) on the CPU and in the GPU bounds', () => {
	// Each vertex is pulled by 8 joints that translate by distinct offsets; the result is their weighted mean.
	const vc = 6;
	const positions = new Float32Array(vc * 3);
	const joints = new Uint16Array(vc * 8);
	const weights = new Float32Array(vc * 8);
	for (let v = 0; v < vc; v++) {
		positions.set([v, 0, 0], v * 3);
		for (let k = 0; k < 8; k++) {
			joints[v * 8 + k] = (v + k) % 8;
			weights[v * 8 + k] = k + 1 + v; // unnormalized on purpose
		}
	}
	const geometry = { positions, normals: new Float32Array(vc * 3).fill(0), indices: new Uint16Array([0, 1, 2]), bounds: computeAABBFromPositions(positions), joints, weights };
	assert.equal(jointInfluences(geometry), 8);
	assert.equal(jointInfluences({ ...geometry, joints: joints.subarray(0, vc * 4), weights: weights.subarray(0, vc * 4) }), 4);
	const offsets: Vec3[] = Array.from({ length: 8 }, (_, j) => [j * 10, j * j, -j]);
	const nodes = offsets.map((p, j) => new SceneNode({ name: `J${j}`, position: p }));
	nodes.forEach((n) => n.updateWorldMatrices(false));
	const skin = { joints: nodes };
	const outPos = new Float32Array(vc * 3);
	const outNrm = new Float32Array(vc * 3);
	deformGeometry(geometry, undefined, skin, createMat4(), outPos, outNrm);
	for (let v = 0; v < vc; v++) {
		let sum = 0;
		const expect = [v, 0, 0];
		for (let k = 0; k < 8; k++) sum += weights[v * 8 + k]!;
		for (let k = 0; k < 8; k++) {
			const w = weights[v * 8 + k]! / sum;
			const o = offsets[joints[v * 8 + k]!]!;
			for (let c = 0; c < 3; c++) expect[c]! += o[c]! * w;
		}
		for (let c = 0; c < 3; c++) assert.ok(Math.abs(outPos[v * 3 + c]! - expect[c]!) < 1e-4, `vertex ${v} axis ${c}: ${outPos[v * 3 + c]} vs ${expect[c]}`);
	}
	// A bone that only appears in the second set must still widen the conservative bounds.
	const lone = { ...geometry, joints: new Uint16Array(vc * 8), weights: new Float32Array(vc * 8) };
	for (let v = 0; v < vc; v++) {
		lone.joints[v * 8 + 6] = 7;
		lone.weights[v * 8 + 6] = 1;
	}
	deformGeometry(lone, undefined, skin, createMat4(), outPos, outNrm);
	const bounds = { min: [0, 0, 0] as Vec3, max: [0, 0, 0] as Vec3 };
	deformedBounds(lone, new Uint32Array(0), new Float32Array(0), 0, computeSkinMatrices(skin, createMat4(), new Float32Array(8 * 16)), 8, bounds);
	assert.equal(outPos[0], 70, 'joint 7 from the second set moves the vertex');
	assert.ok(bounds.min[0] <= 70 && bounds.max[0] >= 75, `bounds [${bounds.min[0]}, ${bounds.max[0]}] cover the moved vertices`);
});

test('glTF: JOINTS_1 and JOINTS_2 load as 8 and 12 bones per vertex, and unused sets are dropped', async () => {
	// One triangle with up to 3 sets of joints/weights (12 bones per vertex).
	const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	const indices = new Uint16Array([0, 1, 2, 0]);
	const sets = [0, 1, 2].map((s) => {
		const j = new Uint16Array(12);
		const w = new Float32Array(12);
		for (let v = 0; v < 3; v++) for (let k = 0; k < 4; k++) {
			j[v * 4 + k] = s * 4 + k;
			w[v * 4 + k] = s === 2 && k === 0 ? 0.5 : (s * 4 + k + 1) / 100; // bone 8 is the strongest of all
		}
		return { j, w };
	});
	const chunks: Uint8Array[] = [positions, indices, ...sets.flatMap((s) => [s.j, s.w]), new Float32Array(12)].map((a) => new Uint8Array(a.buffer));
	const offsets: number[] = [];
	let total = 0;
	for (const c of chunks) {
		offsets.push(total);
		total = (total + c.byteLength + 3) & ~3;
	}
	const bin = new Uint8Array(total);
	chunks.forEach((c, i) => bin.set(c, offsets[i]!));
	const doc = (attrs: Record<string, number>): Record<string, unknown> => ({
		asset: { version: '2.0' },
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0, skin: 0 }, ...Array.from({ length: 12 }, (_, i) => ({ name: `J${i}` }))],
		skins: [{ joints: Array.from({ length: 12 }, (_, i) => i + 1) }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0, ...attrs }, indices: 1 }] }],
		bufferViews: chunks.map((c, i) => ({ buffer: 0, byteOffset: offsets[i]!, byteLength: c.byteLength })),
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
			{ bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
			...[2, 3, 4, 5, 6, 7].map((bv) => ({ bufferView: bv, componentType: bv % 2 === 0 ? 5123 : 5126, count: 3, type: 'VEC4' })),
			{ bufferView: 8, componentType: 5126, count: 3, type: 'VEC4' }, // all-zero weights
		],
	});
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const seen: string[] = [];
	const onWarning = (m: string): void => void seen.push(m);

	using two = await loadGLTF(doc({ JOINTS_0: 2, WEIGHTS_0: 3, JOINTS_1: 4, WEIGHTS_1: 5 }), [bin], scene, renderer, { onWarning });
	const g2 = two.geometries[0]!.value;
	assert.equal(g2.joints?.length, 24, '8 bones a vertex');
	assert.deepEqual([...g2.joints!.subarray(0, 8)], [0, 1, 2, 3, 4, 5, 6, 7]);
	assert.equal(two.warnings.length, 0);

	using unused = await loadGLTF(doc({ JOINTS_0: 2, WEIGHTS_0: 3, JOINTS_1: 4, WEIGHTS_1: 8 }), [bin], scene, renderer, { onWarning });
	assert.equal(unused.geometries[0]!.value.joints?.length, 12, 'a second set with no weight stays at 4 bones a vertex');

	using three = await loadGLTF(doc({ JOINTS_0: 2, WEIGHTS_0: 3, JOINTS_1: 4, WEIGHTS_1: 5, JOINTS_2: 6, WEIGHTS_2: 7 }), [bin], scene, renderer, { onWarning });
	const g3 = three.geometries[0]!.value;
	assert.equal(g3.joints?.length, 36, '12 bones a vertex');
	assert.deepEqual([...g3.joints!.subarray(0, 12)], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
	assert.equal(g3.weights![8], 0.5);
	assert.deepEqual(seen, []);
});

// ---- glTF extensions ----

/** Packs typed arrays into one 4-byte-aligned binary buffer with a bufferView each. */
const packBin = (arrays: ArrayBufferView[]): { bin: Uint8Array; bufferViews: Array<{ buffer: number; byteOffset: number; byteLength: number }> } => {
	const bufferViews: Array<{ buffer: number; byteOffset: number; byteLength: number }> = [];
	let total = 0;
	for (const a of arrays) {
		bufferViews.push({ buffer: 0, byteOffset: total, byteLength: a.byteLength });
		total = (total + a.byteLength + 3) & ~3;
	}
	const bin = new Uint8Array(total);
	arrays.forEach((a, i) => bin.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), bufferViews[i]!.byteOffset));
	return { bin, bufferViews };
};
const physicalShadingSource = (target: 'wgsl' | 'glsl'): string => physicalShading[target](createPhysicalMaterial(), '');
const fromBase64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const triangle = packBin([new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])]);
const triangleDoc = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
	asset: { version: '2.0' },
	scenes: [{ nodes: [0] }],
	nodes: [{ mesh: 0 }],
	meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
	bufferViews: triangle.bufferViews,
	accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
	...extra,
});

test('glTF: KHR_lights_punctual lights load with their units, cones and range, and shine along the node -Z', async () => {
	const half = Math.SQRT1_2;
	const doc = triangleDoc({
		extensionsUsed: ['KHR_lights_punctual'],
		extensions: {
			KHR_lights_punctual: {
				lights: [
					{ name: 'Sun', type: 'directional', color: [1, 0.9, 0.8], intensity: 3 },
					{ name: 'Bulb', type: 'point', intensity: 40, range: 6 },
					{ name: 'Cone', type: 'spot', color: [0, 0, 1], intensity: 12, spot: { innerConeAngle: 0.2, outerConeAngle: 0.8 } },
				],
			},
		},
		scenes: [{ nodes: [0, 1, 2, 3] }],
		nodes: [
			{ mesh: 0, extensions: { KHR_lights_punctual: { light: 2 } } }, // a mesh node: the light becomes a child
			{ name: 'SunNode', rotation: [-half, 0, 0, half], extensions: { KHR_lights_punctual: { light: 0 } } }, // -Z turned to -Y
			{ name: 'BulbNode', translation: [1, 2, 3], extensions: { KHR_lights_punctual: { light: 1 } } },
			{ name: 'Broken', extensions: { KHR_lights_punctual: { light: 9 } } },
		],
	});
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const warnings: string[] = [];
	using loaded = await loadGLTF(doc, [triangle.bin], scene, renderer, { onWarning: (m) => void warnings.push(m) });
	assert.equal(loaded.lights.length, 3);
	const [spot, sun, bulb] = loaded.lights.map((n) => n.attachment);
	assert.deepEqual(sun, { kind: 'directional-light', color: [1, 0.9, 0.8], intensity: 3, castShadow: false, direction: [0, 0, -1] });
	assert.deepEqual(bulb, { kind: 'point-light', color: [1, 1, 1], intensity: 40, castShadow: false, decay: 2, range: 6 });
	assert.equal(spot?.kind, 'spot-light');
	if (spot?.kind === 'spot-light') {
		assert.equal(spot.angle, 0.8);
		assert.ok(Math.abs(spot.penumbra! - 0.75) < 1e-9, 'penumbra = 1 - inner / outer');
	}
	assert.equal(loaded.lights[0]!.parent?.attachment?.kind, 'mesh', 'a light on a mesh node is a child of it');
	assert.match(warnings.join('\n'), /node "Broken" references light 9/);

	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	renderer.render(scene, cam, 1);
	const fu = backend.lastFrameUniforms!;
	const lights = Array.from({ length: fu[FRAME_LAYOUT.lightCount]! }, (_, i) => lightsOf(backend).subarray(i * 16, i * 16 + 16));
	const sunU = lights.find((l) => l[3] === 0)!;
	assert.deepEqual([...sunU.subarray(4, 7)].map((x) => Math.round(x * 1e6) / 1e6), [0, -1, 0], 'the node rotation aims the sun straight down');
	assert.deepEqual([...sunU.subarray(8, 11)].map((x) => Math.round(x * 1e6) / 1e6), [3, 2.7, 2.4], 'lux used as the intensity');
	const spotU = lights.find((l) => l[3] === 2)!;
	assert.deepEqual([...spotU.subarray(4, 7)], [0, 0, -1], 'an unrotated spot points down -Z, not at the origin');

	using none = await loadGLTF(doc, [triangle.bin], new SceneGraph(), renderer, { lights: false, onWarning: () => {} });
	assert.equal(none.lights.length, 0);
});

test('glTF: KHR_materials_* map to the physical and unlit models and load extension textures', async () => {
	const png = new Uint8Array([137, 80, 78, 71]);
	const { bin: texBin, bufferViews: texViews } = packBin([png]);
	const doc = triangleDoc({
		extensionsUsed: ['KHR_materials_clearcoat', 'KHR_materials_sheen', 'KHR_materials_ior', 'KHR_materials_transmission', 'KHR_materials_specular', 'KHR_materials_iridescence', 'KHR_materials_unlit', 'KHR_materials_emissive_strength'],
		bufferViews: [...triangle.bufferViews, ...texViews.map((v) => ({ ...v, buffer: 1 }))],
		images: [{ bufferView: 1, mimeType: 'image/png' }],
		textures: [{ source: 0 }],
		materials: [
			{
				name: 'Car',
				pbrMetallicRoughness: { baseColorFactor: [0.5, 0, 0, 1], metallicFactor: 0.2, roughnessFactor: 0.4 },
				emissiveFactor: [0.1, 0.2, 0.3],
				extensions: {
					KHR_materials_clearcoat: { clearcoatFactor: 0.9, clearcoatRoughnessFactor: 0.05, clearcoatTexture: { index: 0 } },
					KHR_materials_sheen: { sheenColorFactor: [0.2, 0.1, 0], sheenRoughnessFactor: 0.6 },
					KHR_materials_ior: { ior: 1.8 },
					KHR_materials_transmission: { transmissionFactor: 0.3 },
					KHR_materials_specular: { specularFactor: 0.5, specularColorFactor: [1, 0.5, 0.25] },
					KHR_materials_iridescence: { iridescenceFactor: 0.7, iridescenceIor: 1.4 },
					KHR_materials_emissive_strength: { emissiveStrength: 5 },
				},
			},
			{ name: 'Flat', pbrMetallicRoughness: { baseColorFactor: [0, 1, 0, 1] }, extensions: { KHR_materials_unlit: {} } },
			{ name: 'Plain', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } },
		],
		meshes: [{ primitives: [0, 1, 2].map((material) => ({ attributes: { POSITION: 0 }, material })) }],
	});
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const warnings: string[] = [];
	using loaded = await loadGLTF(doc, [triangle.bin, texBin], scene, renderer, {
		onWarning: (m) => void warnings.push(m),
		decodeImage: () => ({ width: 1, height: 1, format: 'rgba8unorm-srgb', data: new Uint8Array([255, 255, 255, 255]) }),
	});
	const [car, flat, plain] = loaded.materials.map((m) => m.value);
	assert.equal(car!.shading, 'physical');
	assert.deepEqual(
		{ ior: car!.ior, clearcoat: car!.clearcoat, clearcoatRoughness: car!.clearcoatRoughness, sheen: car!.sheen, sheenColor: car!.sheenColor, sheenRoughness: car!.sheenRoughness, transmission: car!.transmission, specularFactor: car!.specularFactor, specularColor: car!.specularColor, iridescence: car!.iridescence, iridescenceIOR: car!.iridescenceIOR, metallic: car!.metallic, roughness: car!.roughness },
		{ ior: 1.8, clearcoat: 0.9, clearcoatRoughness: 0.05, sheen: 1, sheenColor: [0.2, 0.1, 0], sheenRoughness: 0.6, transmission: 0.3, specularFactor: 0.5, specularColor: [1, 0.5, 0.25], iridescence: 0.7, iridescenceIOR: 1.4, metallic: 0.2, roughness: 0.4 },
	);
	assert.ok(car!.clearcoatTexture, 'clearcoatTexture loaded onto physical material');
	assert.equal(car!.clearcoatTexture?.value.format, 'rgba8unorm', 'clearcoatTexture uploaded linearly');
	assert.deepEqual(car!.emissiveFactor!.map((x) => Math.round(x * 1e6) / 1e6), [0.5, 1, 1.5], 'emissive strength scales the emissive factor');
	assert.equal(flat!.shading, 'unlit');
	assert.deepEqual(flat!.baseColor, [0, 1, 0, 1]);
	assert.equal(plain!.shading, undefined, 'materials without extensions stay on the default PBR model');
	assert.deepEqual(warnings, []);

	// All three draw, and the physical shader tints dielectric reflectance by specularColor and scales by specularFactor.
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const stats = renderer.render(scene, cam, 1);
	assert.equal(stats.drawCalls, 5, 'the two opaque meshes draw once more, for the picture behind the transmissive one');
	assert.match(physicalShadingSource('wgsl'), /vec3f\(iorRatio \* iorRatio\) \* mat\.u_specularColor/);
	assert.match(physicalShadingSource('glsl'), /vec3\(iorRatio \* iorRatio\) \* u_specularColor/);
});

test('glTF: unsupported required extensions are refused, optional ones warned about, and KHR_mesh_quantization reads', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const load = (extra: Record<string, unknown>, opts = {}) => loadGLTF(triangleDoc(extra), [triangle.bin], scene, renderer, { onWarning: () => {}, ...opts });
	await assert.rejects(() => load({ extensionsUsed: ['EXT_future'], extensionsRequired: ['EXT_future'] }), /requires EXT_future, which ather3d doesn't support/);
	await assert.rejects(() => load({ extensionsUsed: ['EXT_made_up'], extensionsRequired: ['EXT_made_up'] }), /requires EXT_made_up/);
	const warned: string[] = [];
	using ok = await load({ extensionsUsed: ['KHR_materials_variants', 'KHR_draco_mesh_compression', 'KHR_lights_punctual', 'KHR_texture_transform', 'KHR_meshopt_compression'] }, { onWarning: (m: string) => void warned.push(m) });
	assert.deepEqual(warned, ['ather3d/gltf: KHR_materials_variants is not supported; ignoring it']);
	assert.deepEqual(ok.warnings, warned);

	// Quantized attributes: int16 positions, int8 normalized normals, uint16 normalized UVs, uint8 normalized weights.
	const q = packBin([
		new Int16Array([0, 0, 0, 0, 100, 0, 0, 0, 0, 200, 0, 0]),
		new Int8Array([0, 127, 0, 0, 0, 0, 127, 0, 0, -127, 0, 0]),
		new Uint16Array([0, 0, 65535, 0, 0, 65535]),
	]);
	using quant = await loadGLTF({
		asset: { version: '2.0' },
		extensionsUsed: ['KHR_mesh_quantization'],
		extensionsRequired: ['KHR_mesh_quantization'],
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 } }] }],
		bufferViews: q.bufferViews.map((v, i) => ({ ...v, byteStride: [8, 4, 4][i] })),
		accessors: [
			{ bufferView: 0, componentType: 5122, count: 3, type: 'VEC3' },
			{ bufferView: 1, componentType: 5120, normalized: true, count: 3, type: 'VEC3' },
			{ bufferView: 2, componentType: 5123, normalized: true, count: 3, type: 'VEC2' },
		],
	}, [q.bin], scene, renderer);
	const g = quant.geometries[0]!.value;
	assert.deepEqual([...g.positions], [0, 0, 0, 100, 0, 0, 0, 200, 0]);
	assert.deepEqual([...g.normals], [0, 1, 0, 0, 0, 1, 0, -1, 0]);
	assert.deepEqual([...g.uvs!], [0, 0, 1, 0, 0, 1]);
});

test('glTF: EXT_meshopt_compression decodes vertices, triangles and the octahedral, quaternion and exponential filters', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	using loaded = await loadGLTF(meshoptGLTF, [fromBase64(meshoptBin)], scene, renderer);
	const g = loaded.geometries[0]!.value;
	const near = (a: ArrayLike<number>, b: readonly number[], eps: number, what: string): void => {
		assert.equal(a.length, b.length, `${what} length`);
		for (let i = 0; i < b.length; i++) assert.ok(Math.abs(a[i]! - b[i]!) <= eps, `${what}[${i}]: ${a[i]} vs ${b[i]}`);
	};
	near(g.positions, meshoptExpected.positions, 0, 'positions');
	near(g.normals, meshoptExpected.normals, 1e-6, 'normals');
	near(g.indices, meshoptExpected.indices, 0, 'indices');
	const [rotation, translation] = loaded.animations[0]!.tracks;
	near(rotation!.values, meshoptExpected.rotations, 1e-6, 'rotations');
	near(translation!.values, meshoptExpected.translations, 0, 'translations');
	assert.ok(Math.abs(Math.hypot(...rotation!.values.subarray(4, 8)) - 1) < 1e-3, 'decoded quaternions are unit length');
	assert.ok(g.normals.every((x) => Number.isFinite(x)));
	// A corrupted stream is refused, not read as garbage.
	const bad = fromBase64(meshoptBin);
	bad[meshoptGLTF.bufferViews[0]!.extensions!.EXT_meshopt_compression.byteOffset] = 0x55;
	await assert.rejects(() => loadGLTF(meshoptGLTF, [bad], scene, renderer), /malformed EXT_meshopt_compression data \(vertex header\)/);
	assert.throws(() => decodeMeshopt(new Uint8Array([0xe1, 0, 0]), 3, 2, 'TRIANGLES'), /index data too short/);
});

test('glTF: KHR_draco_mesh_compression calls the app decoder with each attribute and reads its output', async () => {
	// The primitive's accessors have no bufferView: only the (fake) Draco decoder can fill them.
	const draco = packBin([new Uint8Array([1, 2, 3, 4])]);
	const doc = {
		asset: { version: '2.0' },
		extensionsUsed: ['KHR_draco_mesh_compression'],
		extensionsRequired: ['KHR_draco_mesh_compression'],
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 7, TEXCOORD_0: 9 } } } }] }],
		bufferViews: draco.bufferViews,
		accessors: [
			{ componentType: 5126, count: 3, type: 'VEC3' },
			{ componentType: 5123, normalized: true, count: 3, type: 'VEC2' },
			{ componentType: 5123, count: 3, type: 'SCALAR' },
		],
	};
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	let seen: { data: number[]; request: Record<string, DracoAttributeRequest> } | undefined;
	using loaded = await loadGLTF(doc, [draco.bin], scene, renderer, {
		decodeDraco: (data, request) => {
			seen = { data: [...data], request: { ...request } };
			return { indices: new Uint32Array([2, 1, 0]), attributes: { POSITION: new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]), TEXCOORD_0: new Uint16Array([0, 0, 65535, 0, 0, 65535]) } };
		},
	});
	assert.deepEqual(seen, {
		data: [1, 2, 3, 4],
		request: { POSITION: { id: 7, type: 'Float32Array', itemSize: 3 }, TEXCOORD_0: { id: 9, type: 'Uint16Array', itemSize: 2 } },
	});
	const g = loaded.geometries[0]!.value;
	assert.deepEqual([...g.positions], [0, 0, 0, 2, 0, 0, 0, 2, 0]);
	assert.deepEqual([...g.uvs!], [0, 0, 1, 0, 0, 1], 'normalized integer attributes stay normalized');
	assert.deepEqual([...g.indices], [2, 1, 0]);
	await assert.rejects(
		() => loadGLTF(doc, [draco.bin], scene, renderer, { decodeDraco: () => ({ indices: new Uint32Array(3), attributes: { POSITION: new Float32Array(6), TEXCOORD_0: new Uint16Array(6) } }) }),
		/returned 6 values for TEXCOORD_0, which isn't 2 vertices/,
	);
	await assert.rejects(
		() => loadGLTF(doc, [draco.bin], scene, renderer, { decodeDraco: () => ({ attributes: { POSITION: new Float32Array(9), TEXCOORD_0: new Uint16Array(6) } }) }),
		/returned no indices/,
	);
});

test('KTX2 headers are read; KHR_texture_basisu hands the app transcoder the device formats and uploads its output', async () => {
	assert.deepEqual(readKTX2(fromBase64(uastcKTX2)), { width: 16, height: 16, levels: 5, codec: 'uastc', srgb: true, hasAlpha: true, vkFormat: 0, supercompression: 2 });
	assert.deepEqual(readKTX2(fromBase64(etc1sKTX2)), { width: 16, height: 16, levels: 1, codec: 'etc1s', srgb: true, hasAlpha: true, vkFormat: 0, supercompression: 1 });
	assert.equal(readKTX2(fromBase64(opaqueKTX2)).hasAlpha, false);
	assert.throws(() => readKTX2(new Uint8Array(100)), /not a KTX2 file/);

	const ktx = fromBase64(uastcKTX2);
	const png = new Uint8Array([137, 80, 78, 71]);
	const { bin, bufferViews } = packBin([ktx, png]);
	const doc = (required: boolean): Record<string, unknown> => triangleDoc({
		extensionsUsed: ['KHR_texture_basisu'],
		...(required ? { extensionsRequired: ['KHR_texture_basisu'] } : {}),
		bufferViews: [...triangle.bufferViews, ...bufferViews.map((v) => ({ ...v, buffer: 1 }))],
		images: [{ bufferView: 1, mimeType: 'image/ktx2' }, { bufferView: 2, mimeType: 'image/png' }],
		textures: [{ ...(required ? {} : { source: 1 }), extensions: { KHR_texture_basisu: { source: 0 } } }],
		materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, normalTexture: { index: 0 } }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
	});
	const backend = new HeadlessMockBackend();
	backend.compressedTextureFormats = new Set<CompressedTextureFormat>(['etc2-rgba8unorm', 'etc2-rgba8unorm-srgb', 'bc7-rgba-unorm', 'bc7-rgba-unorm-srgb']);
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	let call: { bytes: number; info: KTX2Info; formats: readonly CompressedTextureFormat[] } | undefined;
	const level = (n: number): Uint8Array => new Uint8Array(Math.ceil(n / 4) ** 2 * 16);
	using loaded = await loadGLTF(doc(true), [triangle.bin, bin], scene, renderer, {
		transcodeBasis: (bytes, info, formats) => {
			call = { bytes: bytes.byteLength, info, formats };
			return { width: 16, height: 16, format: 'bc7-rgba-unorm-srgb', data: level(16), mipmaps: [level(8), level(4), level(2), level(1)], generateMipmaps: true };
		},
	});
	assert.deepEqual(call?.formats, ['bc7-rgba-unorm', 'etc2-rgba8unorm'], 'supported unorm formats, best first');
	assert.equal(call?.bytes, ktx.byteLength);
	assert.equal(call?.info.levels, 5);
	const [srgb, linear] = loaded.textures.map((t) => t.value);
	assert.equal(srgb!.format, 'bc7-rgba-unorm-srgb', 'base color reads the texels as sRGB');
	assert.equal(linear!.format, 'bc7-rgba-unorm', 'the normal map reads the same texels as linear');
	assert.equal(srgb!.generateMipmaps, false, 'compressed textures never generate mipmaps');
	assert.equal(srgb!.mipmaps?.length, 4);
	assert.equal(backend.allocatedBytes >= 2 * 256, true, 'a 16x16 BC7 level is 256 bytes');

	const fails = (format: string, width = 16) => assert.rejects(() => loadGLTF(doc(true), [triangle.bin, bin], scene, renderer, { transcodeBasis: () => ({ width, height: 16, format: format as 'bc7-rgba-unorm', data: level(16) }) }));
	await fails('astc-4x4-unorm');
	await fails('bc7-rgba-unorm', 18);

	// Without a hook, ather3d's own transcoder reads it, in place of the PNG beside it.
	using own = await loadGLTF(doc(false), [triangle.bin, bin], scene, renderer, { decodeImage: () => assert.fail('the PNG is not needed') });
	const t = own.textures[0]!.value;
	assert.deepEqual([t.format, t.data.byteLength, ...t.mipmaps!.map((m) => m.byteLength)], ['bc7-rgba-unorm-srgb', 256, 64, 16, 16, 16]);
});

test('createDracoDecoder / createBasisTranscoder: ready-made hooks on the Draco and Basis modules decode meshes, point clouds and every mip level', async () => {
	// The fake decoders (tests/fake-decoders.js) have the real ones' globals, factories and calls.
	const fake: Record<string, any> = {};
	new Function('self', readFileSync(new URL('../tests/fake-decoders.js', import.meta.url), 'utf8'))(fake);
	await assert.rejects(() => createDracoDecoder({ path: '/draco/' })(new Uint8Array(1), {}), /needs a browser; pass the decoder module as `module`/, 'Node has no Worker or <script>');
	// Draco's module has a `then` that never calls back: the hook must not await it.
	const draco = await new Promise((resolve) => fake.DracoDecoderModule({ onModuleLoaded: (m: { then?: unknown }) => resolve([m]) }));
	using decodeDraco = createDracoDecoder({ module: (draco as unknown[])[0] });
	const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
	const mesh = await decodeDraco(json({ mesh: true, points: 3, faces: [2, 1, 0], attributes: { 7: [0, 0, 0, 2, 0, 0, 0, 2, 0], 9: [0, 0, 65535, 0, 0, 65535] } }), {
		POSITION: { id: 7, type: 'Float32Array', itemSize: 3 },
		TEXCOORD_0: { id: 9, type: 'Uint16Array', itemSize: 2 },
		COLOR_0: { id: 4, type: 'Uint8Array', itemSize: 4 },
	});
	assert.deepEqual([...mesh.indices!], [2, 1, 0]);
	assert.ok(mesh.attributes.POSITION instanceof Float32Array && mesh.attributes.TEXCOORD_0 instanceof Uint16Array);
	assert.deepEqual([...mesh.attributes.POSITION!], [0, 0, 0, 2, 0, 0, 0, 2, 0]);
	assert.deepEqual([...mesh.attributes.TEXCOORD_0!], [0, 0, 65535, 0, 0, 65535]);
	assert.equal(mesh.attributes.COLOR_0, undefined, 'an attribute the data lacks is left out (the loader then names it)');
	const cloud = await decodeDraco(json({ mesh: false, points: 2, attributes: { 1: [1, 2, 3, 4, 5, 6] } }), { POSITION: { id: 1, type: 'Float32Array', itemSize: 3 } });
	assert.equal(cloud.indices, undefined, 'a point cloud has no indices');
	assert.deepEqual([...cloud.attributes.POSITION!], [1, 2, 3, 4, 5, 6]);

	// Through the loader: the same file as the hand-written hook's test, now with the ready-made one.
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const bin = packBin([json({ mesh: true, points: 3, faces: [0, 1, 2], attributes: { 7: [0, 0, 0, 1, 0, 0, 0, 1, 0] } })]);
	using loaded = await loadGLTF({
		asset: { version: '2.0' },
		extensionsUsed: ['KHR_draco_mesh_compression'],
		extensionsRequired: ['KHR_draco_mesh_compression'],
		scenes: [{ nodes: [0, 1] }],
		nodes: [{ mesh: 0 }, { mesh: 1 }],
		meshes: [0, 1].map((m) => ({ primitives: [{ attributes: { POSITION: m * 2 }, indices: m * 2 + 1, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 7 } } } }] })),
		bufferViews: bin.bufferViews,
		accessors: [0, 1].flatMap(() => [{ componentType: 5126, count: 3, type: 'VEC3' }, { componentType: 5125, count: 3, type: 'SCALAR' }]),
	}, [bin.bin], scene, renderer, { decodeDraco });
	assert.deepEqual(loaded.geometries.map((g) => [...g.value.positions]), [[0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 0, 0, 1, 0, 0, 0, 1, 0]]);

	const basis = await fake.BASIS({});
	using transcodeBasis = createBasisTranscoder({ module: basis });
	const ktx = fromBase64(uastcKTX2);
	const info = readKTX2(ktx);
	const bc7 = await transcodeBasis(ktx, info, ['bc7-rgba-unorm', 'etc2-rgba8unorm']);
	assert.ok(basis.initialized, 'initializeBasis() was called');
	assert.equal(bc7.format, 'bc7-rgba-unorm', 'the best format the device samples');
	assert.deepEqual([bc7.data.byteLength, ...bc7.mipmaps!.map((m) => m.byteLength)], [256, 64, 16, 16, 16], 'every mip level, in 4x4 blocks');
	assert.deepEqual([bc7.data[0], bc7.data[1], bc7.mipmaps![3]![0]], [1, 6, 5], 'BC7 is Basis format 6');
	const rgba = await transcodeBasis(ktx, info, []);
	assert.deepEqual([rgba.format, rgba.data.byteLength, rgba.data[1]], ['rgba8unorm', 16 * 16 * 4, 13], 'RGBA (Basis format 13) when the device samples no compressed format');
	assert.equal((await transcodeBasis(ktx, info, ['astc-4x4-unorm'])).data[1], 10, 'ASTC is format 10');
});

/** FNV-1a over the values in thousandths. */
const hashOf = (values: ArrayLike<number>): number => {
	let h = 0x811c9dc5;
	for (let i = 0; i < values.length; i++) h = Math.imul(h ^ (Math.round(values[i]! * 1000) | 0), 0x01000193) >>> 0;
	return h;
};

test('Draco without a hook: edgebreaker (standard and valence), sequential meshes and point clouds (sequential and k-d tree) match Google\'s decoder', async () => {
	const request: Record<string, DracoAttributeRequest> = {
		POSITION: { id: 0, type: 'Float32Array', itemSize: 3 },
		NORMAL: { id: 1, type: 'Float32Array', itemSize: 3 },
		TEXCOORD_0: { id: 2, type: 'Float32Array', itemSize: 2 },
		COLOR_0: { id: 3, type: 'Uint8Array', itemSize: 4 },
	};
	using decode = createDracoDecoder();
	for (const f of [edgebreakerDraco, valenceDraco, sequentialDraco, cloudDraco, kdTreeDraco]) {
		const r = await decode(fromBase64(f.data), request);
		assert.deepEqual([r.indices?.length ?? 0, hashOf(r.indices ?? []), ...Object.keys(request).map((k) => hashOf(r.attributes[k]!))], f.expected);
	}
	// Damaged data ends in an error or a wrong mesh, never in a hang.
	for (const good of [fromBase64(valenceDraco.data), fromBase64(kdTreeDraco.data)]) for (let i = 11; i < good.length; i += 3) {
		const bad = good.slice();
		bad[i]! ^= 0x5a;
		await Promise.resolve().then(() => decode(bad, request)).catch(() => {});
	}

	// The loader takes it from here by itself, whatever vertex count the accessors claim (63 in the data).
	const { bin, bufferViews } = packBin([fromBase64(edgebreakerDraco.data)]);
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	using loaded = await loadGLTF({
		asset: { version: '2.0' },
		extensionsUsed: ['KHR_draco_mesh_compression'],
		extensionsRequired: ['KHR_draco_mesh_compression'],
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0, NORMAL: 1 } } } }] }],
		bufferViews,
		accessors: [{ componentType: 5126, count: 60, type: 'VEC3' }, { componentType: 5126, count: 60, type: 'VEC3' }, { componentType: 5125, count: 267, type: 'SCALAR' }],
	}, [bin], scene, renderer);
	assert.deepEqual([hashOf(loaded.geometries[0]!.value.positions), hashOf(loaded.geometries[0]!.value.normals!)], edgebreakerDraco.expected.slice(2, 4));
});

test('KTX2 without a hook: UASTC and ETC1S match Binomial\'s transcoder on every mip level, and give block-compressed data', async () => {
	using transcode = createBasisTranscoder();
	for (const [file, expected] of [[uastcKTX2, [1258644933, 2041741829, 3175540421, 2034170445, 2538203709]], [etc1sKTX2, [92818885]], [opaqueKTX2, [3500460485]]] as const) {
		const ktx = fromBase64(file), info = readKTX2(ktx);
		const r = await transcode(ktx, info, []);
		assert.equal(r.format, 'rgba8unorm');
		assert.deepEqual([r.data, ...(r.mipmaps ?? [])].map(hashOf), expected);
		for (const format of [info.codec === 'uastc' ? 'astc-4x4-unorm' : 'etc2-rgba8unorm', 'bc7-rgba-unorm'] as const) {
			const c = await transcode(ktx, info, [format]);
			assert.deepEqual([c.format, c.data.byteLength], [format, info.width * info.height]);
		}
	}
});

test('Images outside the browser: PNG and JPEG textures decode in Node, for glTF files and Three.js scenes', async () => {
	const { decodeImage } = await import('../src/renderer/image.ts');
	const near = (d: Uint8Array, x: number, y: number, c: number[]): void => {
		const at = (y * 24 + x) * 4;
		assert.ok(c.every((v, i) => Math.abs(d[at + i]! - v) < 8), `(${x}, ${y}): ${d.subarray(at, at + 4)} for ${c}`);
	};
	for (const file of [baselineJPEG, progressiveJPEG]) {
		const r = await decodeImage(fromBase64(file));
		assert.deepEqual([r.width, r.height, r.format], [24, 16, 'rgba8unorm-srgb']);
		const d = r.data as Uint8Array;
		near(d, 3, 3, [200, 40, 40, 255]);
		near(d, 20, 3, [40, 180, 60, 255]);
		near(d, 3, 13, [50, 60, 210, 255]);
		near(d, 20, 13, [230, 220, 40, 255]);
	}
	// PNG: 2x3 pixels, 8-bit RGBA, with the "sub", "up" and "Paeth" filters.
	const chunk = (name: string, data: Uint8Array): Uint8Array => {
		const c = new Uint8Array(12 + data.length);
		new DataView(c.buffer).setUint32(0, data.length);
		c.set(new TextEncoder().encode(name), 4);
		c.set(data, 8);
		return c;
	};
	const rows = Uint8Array.of(1, 10, 20, 30, 255, 5, 5, 5, 0, 2, 1, 1, 1, 1, 0, 0, 0, 0, 4, 9, 0, 0, 0, 0, 7, 0, 0);
	const idat = new Uint8Array(await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
	const png = new Uint8Array(await new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', Uint8Array.of(0, 0, 0, 2, 0, 0, 0, 3, 8, 6, 0, 0, 0)), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))] as BlobPart[]).arrayBuffer());
	const pixels = [10, 20, 30, 255, 15, 25, 35, 255, 11, 21, 31, 0, 15, 25, 35, 255, 20, 21, 31, 0, 20, 32, 35, 255];
	assert.deepEqual([...((await decodeImage(png)).data as Uint8Array)], pixels);
	await assert.rejects(() => decodeImage(new TextEncoder().encode('RIFF')), /only PNG, JPEG, WebP and AVIF/);

	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const { bin, bufferViews } = packBin([png]);
	using loaded = await loadGLTF(triangleDoc({
		bufferViews: [...triangle.bufferViews, ...bufferViews.map((v) => ({ ...v, buffer: 1 }))],
		images: [{ bufferView: 1, mimeType: 'image/png' }],
		textures: [{ source: 0 }],
		materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
	}), [triangle.bin, bin], scene, renderer);
	assert.deepEqual([...(loaded.textures[0]!.value.data as Uint8Array)], pixels);

	const map = { image: { src: `data:image/jpeg;base64,${baselineJPEG}` } }, bytes = { image: { src: png } };
	const at = { position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };
	await whenThreeImagesReady({ ...at, name: 'M', type: 'Mesh', visible: true, castShadow: false, receiveShadow: false, material: { type: 'MeshStandardMaterial', map, alphaMap: bytes }, children: [] } as never);
	const t = importThreeTexture(map)!;
	assert.deepEqual([t.width, t.height], [24, 16]);
	assert.deepEqual([...(importThreeTexture(bytes)!.data as Uint8Array)], pixels);
});

test('WebP: lossy and lossless files decode as libwebp does; glTF files can require WebP, or fall back from WebP and AVIF', async () => {
	const { decodeImage } = await import('../src/renderer/image.ts');
	for (const f of [lossyWebP, losslessWebP]) {
		const r = await decodeImage(fromBase64(f.data));
		assert.deepEqual([r.width, r.height, r.format, hashOf(r.data as Uint8Array)], [24, 16, 'rgba8unorm-srgb', f.expected]);
		// Damaged or cut short: an error or a wrong picture, never a hang.
		const good = fromBase64(f.data);
		for (let i = 20; i < good.length; i++) {
			const bad = good.slice(0, i % 3 ? good.length : i);
			bad[i]! ^= 0x5a;
			await decodeImage(bad).catch(() => {});
		}
	}

	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const { bin, bufferViews } = packBin([fromBase64(losslessWebP.data), Uint8Array.of(1, 2, 3, 4), fromBase64(baselineJPEG)]);
	const warnings: string[] = [];
	using loaded = await loadGLTF(triangleDoc({
		extensionsUsed: ['EXT_texture_webp', 'EXT_texture_avif'],
		extensionsRequired: ['EXT_texture_webp'],
		bufferViews: [...triangle.bufferViews, ...bufferViews.map((v) => ({ ...v, buffer: 1 }))],
		images: [{ bufferView: 1, mimeType: 'image/webp' }, { bufferView: 2, mimeType: 'image/avif' }, { bufferView: 3, mimeType: 'image/jpeg' }],
		textures: [{ extensions: { EXT_texture_webp: { source: 0 } } }, { source: 2, extensions: { EXT_texture_avif: { source: 1 } } }],
		materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, emissiveTexture: { index: 1 } }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
	}), [triangle.bin, bin], scene, renderer, { onWarning: (m: string) => warnings.push(m) });
	assert.equal(hashOf(loaded.textures[0]!.value.data as Uint8Array), losslessWebP.expected);
	assert.equal(loaded.textures[1]!.value.width, 24, 'the JPEG in place of an AVIF that can\'t be decoded');
	assert.deepEqual(warnings, []);
	// AVIF alone: no other image to fall back on, so what can't be decoded is an error, unless a hook decodes it.
	const avif = (extra: object): Promise<unknown> => loadGLTF(triangleDoc({
		extensionsUsed: ['EXT_texture_avif'],
		extensionsRequired: ['EXT_texture_avif'],
		images: [{ uri: 'data:image/avif;base64,AAAA' }],
		textures: [{ extensions: { EXT_texture_avif: { source: 0 } } }],
	}), [triangle.bin], scene, renderer, extra);
	await assert.rejects(() => avif({}), /without a browser/);
	let mime = '';
	await avif({ decodeImage: (_b: Uint8Array, m: string) => ((mime = m), { width: 1, height: 1, format: 'rgba8unorm-srgb', data: new Uint8Array(4) }) });
	assert.equal(mime, 'image/avif');
});

test('AVIF: files decode without a browser, in glTF files too, and damaged ones fail without hanging', async () => {
	const { decodeImage } = await import('../src/renderer/image.ts');
	for (const f of avifFiles) {
		const good = fromBase64(f.data), r = await decodeImage(good);
		assert.deepEqual([r.width, r.height, r.format, hashOf(r.data as Uint8Array)], [...f.size, 'rgba8unorm-srgb', f.expected]);
		for (let i = 12; i < good.length; i += 5) {
			const bad = good.slice(0, i % 3 ? good.length : i);
			bad[i]! ^= 0x5a;
			await decodeImage(bad).catch((e: Error) => assert.match(e.message, /^ather3d: /));
		}
	}
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	using loaded = await loadGLTF(triangleDoc({
		extensionsUsed: ['EXT_texture_avif'],
		extensionsRequired: ['EXT_texture_avif'],
		images: [{ uri: `data:image/avif;base64,${avifFiles[0]!.data}` }],
		textures: [{ extensions: { EXT_texture_avif: { source: 0 } } }],
		materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
	}), [triangle.bin], scene, renderer);
	assert.equal(hashOf(loaded.textures[0]!.value.data as Uint8Array), avifFiles[0]!.expected);
});

// Hashes of what each of these files and frames looks like, compared with libavif, LittleCMS and Chrome.
const ANIM = [2470090181, 3954610197, 744583621, 3090806549], RICH = [1510407885, 1285889805, 845839125, 3730722045, 118775349, 3874058341, 3364669285, 1523053, 470001229, 1462685861, 1226718013, 654126013];
const LAYERS = 529453093, P3 = 1138163437, HDR = [1683689901, 2887254541, 712862925];
const latin = (b: Uint8Array): string => Array.from(b, (c) => String.fromCharCode(c)).join('');
test('AVIF: animated files, in any order, with or without a still picture, and damaged', async () => {
	const { decodeImage } = await import('../src/renderer/image.ts');
	const { playAVIF } = await import('../src/renderer/avif.ts');
	const { readTracks } = await import('../src/renderer/avif-track.ts');
	const expected = { [animatedAVIF]: ANIM, [richAVIF]: RICH };
	for (const [data, hashes] of Object.entries(expected)) {
		const file = fromBase64(data), tracks = readTracks(file)!, play = await playAVIF(file, tracks), n = hashes.length;
		assert.deepEqual([tracks.times.length - 1, tracks.plays, !!tracks.alpha], [n, Infinity, data === animatedAVIF]);
		for (const i of [...hashes.keys(), 0, n - 1, 1, 2, 2]) assert.equal(hashOf((await play(i)).data as Uint8Array), hashes[i], `frame ${i}`);
		// Without its still picture: the first frame.
		const bare = file.slice(), at = latin(bare).indexOf('meta');
		bare.set(new TextEncoder().encode('free'), at);
		assert.equal(hashOf((await decodeImage(bare)).data as Uint8Array), hashes[0]);
		for (let i = 12; i < file.length; i += 11) {
			const bad = file.slice(0, i % 3 ? file.length : i);
			bad[i]! ^= 0x5a;
			await (async () => {
				const t = readTracks(bad);
				if (t) await (await playAVIF(bad, t))(Math.min(2, t.times.length - 2));
			})().catch((e: Error) => assert.match(e.message, /^ather3d: /));
		}
	}
	assert.deepEqual(readTracks(fromBase64(animatedAVIF))!.times, [0, 0.1, 0.3, 0.4, 0.5]);

	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const shown: number[] = [], { backend } = renderer, write = backend.writeTexture.bind(backend);
	backend.writeTexture = (ref, data, w, h) => (shown.push(ANIM.indexOf(hashOf(data as Uint8Array))), write(ref, data, w, h));
	using animation = await createAnimatedAVIF(scene, renderer, fromBase64(animatedAVIF));
	assert.deepEqual([animation.frames, animation.duration, animation.texture.value.width], [4, 0.5, 32]);
	for (const t of [0, 0.05, 0.1, 0.25, 0.3, 0.6, 0.9]) await animation.update(t);
	assert.deepEqual(shown, [1, 2, 1, 3], 'a new frame is uploaded only when it changes');
	void animation.update(0), void animation.update(0.1), await animation.update(0.3);
	assert.equal(shown.at(-1), 2, 'the latest frame asked for');
	shown.length = 0;
	using once = await createAnimatedAVIF(scene, renderer, fromBase64(animatedAVIF), { loop: false });
	await once.update(9);
	assert.deepEqual(shown, [3], 'stays on the last frame');
	using still = await createAnimatedAVIF(scene, renderer, fromBase64(layeredAVIF));
	assert.deepEqual([still.frames, still.duration, still.texture.value.width], [1, 0, 48]);
});

test('AVIF: the best layer, and wide-gamut and HDR colors as sRGB', async () => {
	const { decodeImage } = await import('../src/renderer/image.ts');
	const layered = fromBase64(layeredAVIF), whole = await decodeImage(layered);
	assert.deepEqual([whole.width, whole.height, hashOf(whole.data as Uint8Array)], [48, 32, LAYERS]);
	assert.equal(hashOf((await decodeImage(fromBase64(wideAVIF))).data as Uint8Array), P3);
	// The same picture, said to be in other colors: primaries and curve (ITU-T H.273).
	const as = async (primaries: number, transfer: number): Promise<Uint8Array> => {
		const file = layered.slice(), at = latin(file).indexOf('nclx') + 4;
		file.set([0, primaries, 0, transfer], at);
		return (await decodeImage(file)).data as Uint8Array;
	};
	const plain = whole.data as Uint8Array;
	assert.deepEqual(await as(1, 1), plain, 'BT.709 is shown as sRGB');
	const p3 = await as(12, 13), pq = await as(9, 16), hlg = await as(9, 18);
	let stronger = 0;
	for (let i = 0; i < plain.length; i += 4) {
		const [lo, hi] = [Math.min(plain[i]!, plain[i + 1]!, plain[i + 2]!), Math.max(plain[i]!, plain[i + 1]!, plain[i + 2]!)];
		// Grays stay gray, and wide-gamut colors become no weaker.
		if (hi - lo > 60 && Math.max(p3[i]!, p3[i + 1]!, p3[i + 2]!) >= hi - 2) stronger++;
	}
	assert.ok(stronger > 100, `${stronger}`);
	assert.deepEqual([hashOf(p3), hashOf(pq), hashOf(hlg)], HDR);
	const { colorsToSRGB } = await import('../src/renderer/avif-color.ts');
	// HDR's plain white (203 cd/m²) is 58% in PQ and 75% in HLG (ITU-R BT.2408), and is shown at half of sRGB's light.
	for (const [transfer, signal] of [[16, 0.5807], [18, 0.75]] as const) {
		const out = new Uint8ClampedArray(8);
		colorsToSRGB(9, transfer)!(Float32Array.of(...[1, 1, 1].map((v) => v * signal * 255), 255, 255, 255, 255, 128), out);
		assert.ok([0, 1, 2].every((k) => Math.abs(out[k]! - 188) <= 1), `${transfer}: ${out}`);
		assert.deepEqual([...out.subarray(4)], [255, 255, 255, 128]);
	}
	assert.equal(colorsToSRGB(1, 13), undefined, 'sRGB needs no change');
});

test('KTX2 videos: every frame as Binomial\'s transcoder decodes it, in any order', async () => {
	const { transcodeBasis } = await import('../src/gltf/basis.ts');
	for (const f of [videoETC1S, videoUASTC]) {
		const ktx = fromBase64(f.data), info = readKTX2(ktx), n = f.expected.length;
		assert.deepEqual([info.layers, info.frameRate], [n, f === videoETC1S ? 10 : undefined]);
		const state = { frame: 0 };
		for (const frame of [...f.expected.keys(), 0, n - 1, 1, 2, 2]) {
			state.frame = frame;
			assert.equal(hashOf(transcodeBasis(ktx, info, [], state).data), f.expected[frame], `frame ${frame}`);
		}
		assert.equal(hashOf(transcodeBasis(ktx, info, []).data), f.expected[0], 'as a still: the first frame');
	}
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const writes: number[] = [];
	const { backend } = renderer, write = backend.writeTexture.bind(backend);
	backend.writeTexture = (ref, data, w, h) => (writes.push(data.byteLength), write(ref, data, w, h));
	using video = await createKTX2Video(scene, renderer, fromBase64(videoETC1S.data));
	assert.deepEqual([video.frames, video.duration, video.texture.value.format.endsWith('-srgb')], [4, 0.4, true]);
	for (const t of [0, 0.05, 0.1, 0.15, 0.3, 0.4]) video.update(t);
	assert.equal(writes.length, 3, 'a new frame is uploaded only when it changes');
});

test('KTX2 videos: mipmaps from the file, and made ones', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	using own = await createKTX2Video(scene, renderer, fromBase64(videoMipmaps));
	const levels = own.texture.value.mipmaps!;
	assert.deepEqual([own.frames, levels.length, own.texture.value.generateMipmaps], [3, 4, false]);
	using made = await createKTX2Video(scene, renderer, fromBase64(videoUASTC.data), { mipmaps: true });
	assert.deepEqual([made.texture.value.format, made.texture.value.generateMipmaps], ['rgba8unorm-srgb', true]);
});

test('useCubeMaps(): built-in materials look cube textures up from the mesh outward; without it they are left out', async () => {
	const { useCubeMaps } = await import('../src/shading/index.ts');
	const graph = { ...createCustomMaterial(sampleTexture('baseColor', worldNormal())), shadingModel: 'unlit', customColor: undefined, textures: [{ slot: 'baseColor', cube: true }] } as never;
	const before = effects.length;
	useCubeMaps();
	useCubeMaps();
	try {
		assert.equal(effects.length, before + 1);
		const wgsl = compileToWGSL(graph);
		assert.match(wgsl, /out\.pos = in\.pos;/);
		assert.match(wgsl, /textureSample\(baseColorTex, baseColorSampler, in\.pos\)/);
		assert.match(compileToGLSL300(graph).fragment, /texture\(u_baseColorTex, v_pos\)/);
	} finally {
		effects.splice(before);
	}
});

test('glTF: EXT_mesh_gpu_instancing makes one instanced mesh of a node, from whichever attributes it has', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const { bin, bufferViews } = packBin([new Float32Array([1, 2, 3, 4, 5, 6]), new Int8Array([0, 0, 0, 127, 0, 127, 0, 0]), new Float32Array([2, 2, 2, 1, 1, 3])]);
	const at = triangle.bufferViews.length;
	const accessors = [...triangleDoc({}).accessors as object[], { bufferView: at, componentType: 5126, count: 2, type: 'VEC3' }, { bufferView: at + 1, componentType: 5120, normalized: true, count: 2, type: 'VEC4' }, { bufferView: at + 2, componentType: 5126, count: 2, type: 'VEC3' }];
	const load = (attributes: Record<string, number>) => loadGLTF(triangleDoc({ extensionsUsed: ['EXT_mesh_gpu_instancing'], extensionsRequired: ['EXT_mesh_gpu_instancing'], nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes } } }], bufferViews: [...triangle.bufferViews, ...bufferViews.map((v) => ({ ...v, buffer: 1 }))], accessors }), [triangle.bin, bin], scene, renderer);
	const instancesOf = (l: Awaited<ReturnType<typeof load>>) => { const a = l.root.children[0]!.attachment; return a?.kind === 'mesh' ? [...a.instances!].map((v) => Math.round(v * 100) / 100 + 0) : []; };
	using all = await load({ TRANSLATION: 1, ROTATION: 2, SCALE: 3 });
	assert.deepEqual(instancesOf(all), [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 1, 2, 3, 1, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -3, 0, 4, 5, 6, 1]);
	using scaled = await load({ SCALE: 3 });
	assert.deepEqual(instancesOf(scaled).filter((_, i) => i % 5 === 0 && i < 16), [2, 2, 2, 1]);
	assert.deepEqual(all.warnings, []);
});

test('glTF materials read up to 12 UV sets, those past 3 from one interleaved buffer', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const sets = Array.from({ length: 8 }, (_, k) => new Float32Array(6).fill(k + 1));
	const { bin, bufferViews } = packBin(sets.map((a) => new Uint8Array(a.buffer)));
	const tex = (k: number) => ({ index: 0, texCoord: k });
	using loaded = await loadGLTF(triangleDoc({
		bufferViews: [...triangle.bufferViews, ...bufferViews.map((v) => ({ ...v, buffer: 1 }))],
		accessors: [...triangleDoc({}).accessors as object[], ...sets.map((_, k) => ({ bufferView: triangle.bufferViews.length + k, componentType: 5126, count: 3, type: 'VEC2' }))],
		images: [{ uri: 'data:image/png;base64,AAAA' }],
		textures: [{ source: 0 }],
		materials: [{ pbrMetallicRoughness: { baseColorTexture: tex(0), metallicRoughnessTexture: tex(1) }, normalTexture: tex(2), occlusionTexture: tex(3), emissiveTexture: tex(4), extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatTexture: tex(5), clearcoatRoughnessTexture: tex(7) } } }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0, ...Object.fromEntries(sets.map((_, k) => [`TEXCOORD_${k}`, (triangleDoc({}).accessors as object[]).length + k])) }, material: 0 }] }],
	}), [triangle.bin, bin], scene, renderer, { decodeImage: () => ({ width: 1, height: 1, format: 'rgba8unorm-srgb', data: new Uint8Array(4) }) });
	const g = loaded.geometries[0]!.value, xf = loaded.materials[0]!.value.textureTransforms!;
	assert.deepEqual([...g.moreUVs!.subarray(16, 24)], [5, 5, 6, 6, 8, 8, 0, 0], 'the second vertex: sets 4, 5 and 7');
	assert.deepEqual([xf.normal?.texCoord, xf.emissive?.texCoord, xf.clearcoat?.texCoord, xf.clearcoatRoughness?.texCoord], [2, 4, 5, 6]);
	// Every map glTF has, each on a set of its own: 17, in one array past the first.
	const many = Array.from({ length: 17 }, (_, k) => new Float32Array(6).fill(k + 1)), packed = packBin(many.map((a) => new Uint8Array(a.buffer)));
	using full = await loadGLTF(triangleDoc({
		bufferViews: [...triangle.bufferViews, ...packed.bufferViews.map((v) => ({ ...v, buffer: 1 }))],
		accessors: [...triangleDoc({}).accessors as object[], ...many.map((_, k) => ({ bufferView: triangle.bufferViews.length + k, componentType: 5126, count: 3, type: 'VEC2' }))],
		images: [{ uri: 'data:image/png;base64,AAAA' }],
		textures: [{ source: 0 }],
		materials: [{ pbrMetallicRoughness: { baseColorTexture: tex(0), metallicRoughnessTexture: tex(1) }, normalTexture: tex(2), occlusionTexture: tex(3), emissiveTexture: tex(4), extensions: {
			KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatTexture: tex(5), clearcoatRoughnessTexture: tex(6), clearcoatNormalTexture: tex(7) }, KHR_materials_sheen: { sheenColorTexture: tex(8), sheenRoughnessTexture: tex(9) }, KHR_materials_transmission: { transmissionTexture: tex(10) },
			KHR_materials_specular: { specularTexture: tex(11), specularColorTexture: tex(12) }, KHR_materials_iridescence: { iridescenceTexture: tex(13), iridescenceThicknessTexture: tex(14) }, KHR_materials_volume: { thicknessTexture: tex(15) }, KHR_materials_anisotropy: { anisotropyTexture: tex(16) },
		} }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0, ...Object.fromEntries(many.map((_, k) => [`TEXCOORD_${k}`, 1 + k])) }, material: 0 }] }],
	}), [triangle.bin, packed.bin], scene, renderer, { decodeImage: () => ({ width: 1, height: 1, format: 'rgba8unorm-srgb', data: new Uint8Array(4) }) });
	const all = full.geometries[0]!.value;
	assert.deepEqual([[...all.allUVs!.subarray(32, 64)], all.moreUVs, full.warnings], [Array.from({ length: 32 }, (_, i) => (i >> 1) + 2), undefined, []]);
	assert.equal(full.materials[0]!.value.textureTransforms!.anisotropy?.texCoord, 16);
});

test('Cube textures in custom materials: sampleTexture() reads a cube along a direction and a 2D texture at a UV', () => {
	const cube = createCustomMaterial(sampleTexture('baseColor', worldNormal()), { textures: [{ slot: 'baseColor', cube: true }] });
	assert.match(compileToWGSL(cube), /var baseColorTex: texture_cube<f32>;/);
	assert.match(compileToWGSL(cube), /textureSample\(baseColorTex, baseColorSampler, [^;]*normalize\(in\.normal\)/);
	const cubeGl = compileToGLSL300(cube).fragment;
	assert.match(cubeGl, /uniform samplerCube u_baseColorTex;/);
	assert.match(cubeGl, /texture\(u_baseColorTex, [^;]*normalize\(v_normal\)/);
	const flat = compileToWGSL(createCustomMaterial(sampleTexture('alpha', uv()), { textures: [{ slot: 'alpha' }] }));
	assert.match(flat, /var alphaTex: texture_2d<f32>;/);
	assert.match(flat, /textureSample\(alphaTex, alphaSampler, /);
});

test('Compressed textures upload block rows and given mip levels on WebGPU and WebGL 2, and only where the device supports them', async () => {
	const writes: Array<{ level: number; bytes: number; bytesPerRow: number; size: [number, number] }> = [];
	const created: Array<Record<string, unknown>> = [];
	const samplers: Array<Record<string, unknown>> = [];
	const device = {
		features: { has: (f: string) => f === 'texture-compression-bc' },
		queue: {
			writeBuffer() {},
			writeTexture(dst: { mipLevel?: number }, data: ArrayBufferView, layout: { bytesPerRow: number }, size: { width: number; height: number }) {
				writes.push({ level: dst.mipLevel ?? 0, bytes: data.byteLength, bytesPerRow: layout.bytesPerRow, size: [size.width, size.height] });
			},
			submit() {},
		},
		createBuffer: () => ({ destroy() {} }),
		createTexture: (d: Record<string, unknown>) => (created.push(d), { createView: () => ({}), destroy() {} }),
		createSampler: (d: Record<string, unknown>) => (samplers.push(d), {}),
		createShaderModule: () => ({}),
		createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
		createBindGroup: () => ({}),
		createCommandEncoder: () => ({ beginRenderPass: () => ({}), finish: () => ({}) }),
	} as unknown as GPUDeviceLike;
	const gpu = new WebGPUBackend({ width: 8, height: 8 } as unknown as HTMLCanvasElement, { device, context: { configure() {}, getCurrentTexture: () => ({ createView: () => ({}), destroy() {} }) }, format: 'bgra8unorm' });
	await gpu.init();
	assert.deepEqual([...gpu.compressedTextureFormats], ['bc7-rgba-unorm', 'bc7-rgba-unorm-srgb']);
	writes.length = 0;
	const block = (n: number): Uint8Array => new Uint8Array(n * 16);
	gpu.createTexture({ label: 'bc7', width: 8, height: 8, format: 'bc7-rgba-unorm-srgb', usage: 'sampled', initialData: block(4), mipLevels: [block(1), block(1), block(1)] });
	assert.equal(created.at(-1)!.mipLevelCount, 4);
	assert.equal(created.at(-1)!.format, 'bc7-rgba-unorm-srgb');
	assert.deepEqual(writes, [
		{ level: 0, bytes: 64, bytesPerRow: 32, size: [8, 8] },
		{ level: 1, bytes: 16, bytesPerRow: 16, size: [4, 4] },
		{ level: 2, bytes: 16, bytesPerRow: 16, size: [4, 4] }, // 2x2 copies its whole 4x4 block
		{ level: 3, bytes: 16, bytesPerRow: 16, size: [4, 4] },
	]);
	assert.equal(gpu.allocatedBytes >= 64, true);

	const calls: unknown[][] = [];
	const gl = new Proxy({
		TEXTURE_2D: 0x0de1,
		TEXTURE_MAX_LEVEL: 0x813d,
		TEXTURE_MIN_FILTER: 0x2801,
		LINEAR_MIPMAP_LINEAR: 0x2703,
		createTexture: () => ({}),
		createBuffer: () => ({}),
		createFramebuffer: () => ({}),
		getExtension: (name: string) => (name === 'WEBGL_compressed_texture_astc' ? {} : null),
		compressedTexImage2D: (...a: unknown[]) => void calls.push(['compressedTexImage2D', ...a.slice(1, 5)]),
		texParameteri: (_t: number, p: number, v: number) => void calls.push(['texParameteri', p, v]),
	} as Record<string, unknown>, { get: (t, p: string) => (p in t ? t[p] : () => {}) }) as unknown as WebGL2RenderingContext;
	const webgl = new WebGL2Backend({ width: 8, height: 8 } as unknown as HTMLCanvasElement, { gl });
	await webgl.init();
	assert.deepEqual([...webgl.compressedTextureFormats], ['astc-4x4-unorm', 'astc-4x4-unorm-srgb']);
	calls.length = 0;
	webgl.createTexture({ label: 'astc', width: 8, height: 4, format: 'astc-4x4-unorm-srgb', usage: 'sampled', initialData: block(2), mipLevels: [block(1)] });
	assert.deepEqual(calls.filter((c) => c[0] === 'compressedTexImage2D'), [
		['compressedTexImage2D', 0, 0x93d0, 8, 4],
		['compressedTexImage2D', 1, 0x93d0, 4, 2],
	]);
	assert.ok(calls.some((c) => c[0] === 'texParameteri' && c[1] === 0x813d && c[2] === 1), 'max level = given levels');
	assert.ok(calls.some((c) => c[0] === 'texParameteri' && c[1] === 0x2801 && c[2] === 0x2703), 'trilinear across the given levels');
});

test('glTF: all 12 physical extension textures, volume, anisotropy and dispersion load with packed texture deduplication and full lifecycle cleanup', async () => {
	// 8 distinct images covering packed textures (clearcoat R+G, sheen RGB+A, specular RGB+A, iridescence R+G)
	// and standalone maps (clearcoatNormal, transmission, thickness, anisotropy).
	const imgs = Array.from({ length: 8 }, (_, i) => new Uint8Array([137, 80, 78, i]));
	const { bin: texBin, bufferViews: texViews } = packBin(imgs);
	const doc = triangleDoc({
		extensionsUsed: [
			'KHR_materials_clearcoat',
			'KHR_materials_sheen',
			'KHR_materials_ior',
			'KHR_materials_transmission',
			'KHR_materials_specular',
			'KHR_materials_iridescence',
			'KHR_materials_volume',
			'KHR_materials_anisotropy',
			'KHR_materials_dispersion',
		],
		bufferViews: [...triangle.bufferViews, ...texViews.map((v) => ({ ...v, buffer: 1 }))],
		images: imgs.map((_, i) => ({ bufferView: i + 1, mimeType: 'image/png' })),
		textures: imgs.map((_, i) => ({ source: i })),
		materials: [
			{
				name: 'AllExtensions',
				pbrMetallicRoughness: { baseColorFactor: [0.9, 0.95, 1, 1], metallicFactor: 0, roughnessFactor: 0.12 },
				extensions: {
					KHR_materials_ior: { ior: 1.65 },
					KHR_materials_clearcoat: {
						clearcoatFactor: 0.85,
						clearcoatTexture: { index: 0 }, // shared R+G packed linear texture 0
						clearcoatRoughnessFactor: 0.15,
						clearcoatRoughnessTexture: { index: 0 },
						clearcoatNormalTexture: { index: 1, scale: 0.6 },
					},
					KHR_materials_sheen: {
						sheenColorFactor: [0.8, 0.4, 0.2],
						sheenColorTexture: { index: 2 }, // shared RGB (sRGB) + A (linear roughness) texture 2
						sheenRoughnessFactor: 0.35,
						sheenRoughnessTexture: { index: 2 },
					},
					KHR_materials_transmission: {
						transmissionFactor: 0.9,
						transmissionTexture: { index: 3 },
					},
					KHR_materials_specular: {
						specularFactor: 0.75,
						specularColorFactor: [0.9, 0.8, 1.0],
						specularTexture: { index: 4 }, // shared A (linear strength) + RGB (sRGB tint) texture 4
						specularColorTexture: { index: 4 },
					},
					KHR_materials_iridescence: {
						iridescenceFactor: 0.6,
						iridescenceIor: 1.45,
						iridescenceThicknessMinimum: 120,
						iridescenceThicknessMaximum: 480,
						iridescenceTexture: { index: 5 }, // shared R+G packed linear texture 5
						iridescenceThicknessTexture: { index: 5 },
					},
					KHR_materials_volume: {
						thicknessFactor: 2.5,
						thicknessTexture: { index: 6 },
						attenuationDistance: 4.0,
						attenuationColor: [0.2, 0.8, 0.9],
					},
					KHR_materials_anisotropy: {
						anisotropyStrength: 0.7,
						anisotropyRotation: 1.25,
						anisotropyTexture: { index: 7 },
					},
					KHR_materials_dispersion: {
						dispersion: 0.45,
					},
				},
			},
		],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
	});

	const backend = new HeadlessMockBackend();
	const renderer = new Renderer({ backend });
	await renderer.init();
	const scene = new SceneGraph();
	const warnings: string[] = [];
	const loaded = await loadGLTF(doc, [triangle.bin, texBin], scene, renderer, {
		onWarning: (m) => void warnings.push(m),
		decodeImage: () => ({ width: 2, height: 2, format: 'rgba8unorm-srgb', data: new Uint8Array(16).fill(200) }),
	});
	assert.deepEqual(warnings, []);
	// 8 distinct textures uploaded: packed RGB+A sheen (2) and specular (4) share their single sRGB upload!
	assert.equal(loaded.textures.length, 8, 'packed RGB+A sheen and specular maps share a single GPU texture upload');
	const m = loaded.materials[0]!.value;
	assert.equal(m.shading, 'physical');
	assert.equal(m.clearcoatTexture, m.clearcoatRoughnessTexture, 'packed clearcoat R+G shares handle');
	assert.equal(m.clearcoatTexture?.value.format, 'rgba8unorm');
	assert.equal(m.clearcoatNormalTexture?.value.format, 'rgba8unorm');
	assert.equal(m.clearcoatNormalScale, 0.6);
	assert.equal(m.sheenColorTexture, m.sheenRoughnessTexture, 'packed sheen RGB+A shares sRGB handle');
	assert.equal(m.sheenColorTexture?.value.format, 'rgba8unorm-srgb');
	assert.equal(m.transmissionTexture?.value.format, 'rgba8unorm');
	assert.equal(m.specularColorTexture, m.specularTexture, 'packed specular RGB+A shares sRGB handle');
	assert.equal(m.specularColorTexture?.value.format, 'rgba8unorm-srgb');
	assert.equal(m.iridescenceTexture, m.iridescenceThicknessTexture, 'packed iridescence R+G shares handle');
	assert.deepEqual(m.iridescenceThicknessRange, [120, 480]);
	assert.equal(m.thickness, 2.5);
	assert.equal(m.thicknessTexture?.value.format, 'rgba8unorm');
	assert.equal(m.attenuationDistance, 4.0);
	assert.deepEqual(m.attenuationColor, [0.2, 0.8, 0.9]);
	assert.equal(m.anisotropy, 0.7);
	assert.equal(m.anisotropyRotation, 1.25);
	assert.equal(m.anisotropyTexture?.value.format, 'rgba8unorm');
	assert.equal(m.dispersion, 0.45);

	// Render and inspect packed uniform slots 34..45 + deduplicated pipeline texture declarations
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const stats = renderer.render(scene, cam, 1);
	assert.equal(stats.drawCalls, 1);
	const mu = backend.lastMaterialUniforms!;
	assert.equal(mu.length, MATERIAL_UNIFORM_FLOATS);
	assert.ok(Math.abs(mu[34]! - 0.6) < 1e-6, 'u_clearcoatNormalScale at 34');
	assert.ok(Math.abs(mu[35]! - 0.75) < 1e-6, 'u_specularFactor at 35');
	assert.deepEqual([...mu.subarray(36, 39)].map((x) => Math.round(x * 100) / 100), [0.2, 0.8, 0.9], 'u_attenuationColor at 36..38');
	assert.ok(Math.abs(mu[39]! - 0.25) < 1e-6, 'u_invAttenuationDist = 1 / 4 at 39');
	assert.ok(Math.abs(mu[40]! - 2.5) < 1e-6, 'u_thickness at 40');
	assert.ok(Math.abs(mu[41]! - 0.45) < 1e-6, 'u_dispersion at 41');
	assert.ok(Math.abs(mu[42]! - 0.7) < 1e-6, 'u_anisotropy at 42');
	assert.ok(Math.abs(mu[43]! - 1.25) < 1e-6, 'u_anisotropyRotation at 43');
	assert.equal(mu[44], 120, 'u_iridescenceThicknessMin at 44');
	assert.equal(mu[45], 480, 'u_iridescenceThicknessMax at 45');

	// Verify Three.js interop carries volume, anisotropy, dispersion, specularIntensity and uv1
	const threeMat = importThreeMaterial({
		type: 'MeshPhysicalMaterial',
		specularIntensity: 0.4,
		thickness: 1.5,
		attenuationDistance: 2.0,
		attenuationColor: { r: 0.3, g: 0.7, b: 0.9 },
		anisotropy: 0.8,
		anisotropyRotation: 0.5,
		dispersion: 0.3,
		iridescenceThicknessRange: [150, 350],
	});
	assert.equal(threeMat.specularFactor, 0.4);
	assert.equal(threeMat.thickness, 1.5);
	assert.equal(threeMat.attenuationDistance, 2.0);
	assert.deepEqual(threeMat.attenuationColor, [0.3, 0.7, 0.9]);
	assert.equal(threeMat.anisotropy, 0.8);
	assert.equal(threeMat.anisotropyRotation, 0.5);
	assert.equal(threeMat.dispersion, 0.3);
	assert.deepEqual(threeMat.iridescenceThicknessRange, [150, 350]);
	const uv1Arr = new Float32Array([0, 0, 1, 0, 0, 1]);
	const threeGeo = importThreeGeometry({
		attributes: {
			position: { array: new Float32Array(9), itemSize: 3 },
			uv1: { array: uv1Arr, itemSize: 2 },
		},
	});
	assert.equal(threeGeo.uvs1, uv1Arr, 'zero-copy uv1 import');

	// Disposing everything frees 100% of retained texture handles and GPU bytes
	loaded.dispose();
	scene.dispose();
	renderer.dispose();
	assert.equal(backend.allocatedBytes, 0);
});

test('glTF: KHR_texture_transform and TEXCOORD_1 pack deduplicated UV matrices, emit uvXform + uv1 shaders, and fall back safely', async () => {
	const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	const uv0 = new Float32Array([0, 0, 1, 0, 0, 1]);
	const uv1 = new Float32Array([0.2, 0.3, 0.8, 0.3, 0.2, 0.9]);
	const png = new Uint8Array([137, 80, 78, 71]);
	const { bin, bufferViews } = packBin([pos, uv0, uv1, png]);
	const rot = Math.PI / 6;
	const doc = {
		asset: { version: '2.0' },
		extensionsUsed: ['KHR_texture_transform', 'KHR_materials_clearcoat'],
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		bufferViews,
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
			{ bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
			{ bufferView: 2, componentType: 5126, count: 3, type: 'VEC2' },
			{ bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
		],
		images: [{ bufferView: 3, mimeType: 'image/png' }],
		textures: [{ source: 0 }],
		materials: [
			{
				name: 'Tiled',
				pbrMetallicRoughness: {
					baseColorTexture: {
						index: 0,
						texCoord: 0,
						extensions: { KHR_texture_transform: { offset: [0.25, -0.5], rotation: rot, scale: [2, 3], texCoord: 1 } },
					},
				},
				// Identical transform on clearcoatTexture must share the same u_uvTransforms matrix slot!
				extensions: {
					KHR_materials_clearcoat: {
						clearcoatFactor: 1,
						clearcoatTexture: {
							index: 0,
							extensions: { KHR_texture_transform: { offset: [0.25, -0.5], rotation: rot, scale: [2, 3] } },
						},
					},
				},
				// TEXCOORD_4 loads into the set the material doesn't use (uvs2).
				normalTexture: { index: 0, texCoord: 4 },
				occlusionTexture: { index: 0, texCoord: 3 },
			},
		],
		meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1, TEXCOORD_1: 2, TEXCOORD_3: 3, TEXCOORD_4: 2 }, material: 0 }] }],
	};

	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const warnings: string[] = [];
	using loaded = await loadGLTF(doc, [bin], scene, renderer, {
		onWarning: (m) => void warnings.push(m),
		decodeImage: () => ({ width: 2, height: 2, format: 'rgba8unorm-srgb', data: new Uint8Array(16).fill(255) }),
	});
	assert.deepEqual([...loaded.geometries[0]!.value.uvs1!].map((x) => Math.round(x * 10) / 10), [0.2, 0.3, 0.8, 0.3, 0.2, 0.9]);
	assert.deepEqual([...loaded.geometries[0]!.value.uvs2!], [...loaded.geometries[0]!.value.uvs1!], 'TEXCOORD_4 loads into uvs2');
	assert.deepEqual([...loaded.geometries[0]!.value.uvs3!], [...loaded.geometries[0]!.value.uvs!], 'TEXCOORD_3 loads into uvs3');
	assert.deepEqual(warnings, []);
	const mat = loaded.materials[0]!.value;
	assert.deepEqual(mat.textureTransforms?.baseColor, { offset: [0.25, -0.5], rotation: rot, scale: [2, 3], texCoord: 1 });
	assert.deepEqual(mat.textureTransforms?.clearcoat, { offset: [0.25, -0.5], rotation: rot, scale: [2, 3] });
	assert.deepEqual(mat.textureTransforms?.normal, { texCoord: 2 });
	assert.deepEqual(mat.textureTransforms?.occlusion, { texCoord: 3 });

	// Also add a mesh WITHOUT uvs1 using the same material to exercise the lazy zero-UV1 fallback buffer.
	using plainBox = uploadGeometry(scene, renderer, 'NoUV1', createBoxGeometry(1));
	scene.add(new SceneNode({ name: 'FallbackMesh', attachment: { kind: 'mesh', geometry: plainBox, material: loaded.materials[0]!.retain(), castShadow: false, receiveShadow: false } }));

	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const stats = renderer.render(scene, cam, 1);
	assert.equal(stats.drawCalls, 2);
	assert.ok(
		[...(backend as unknown as { _pipelines: Map<number, PipelineDescriptor> })._pipelines.values()].some((p) => p.uvSets === 0b1110),
		'the pipeline reads uvs1, uvs2 and uvs3 (uvSets bits 1 to 3)',
	);

	// baseColor and clearcoat share identical offset/rotation/scale -> 1 deduplicated UV transform (52 + 8 = 60 floats).
	const mu = backend.lastMaterialUniforms!;
	const uv0Off = MATERIAL_UNIFORM_FLOATS;
	assert.equal(mu.length, uv0Off + 8, '1 deduplicated UV transform matrix appended (60 floats)');
	const c = Math.cos(rot);
	const s = Math.sin(rot);
	assert.ok(Math.abs(mu[uv0Off]! - c * 2) < 1e-6 && Math.abs(mu[uv0Off + 1]! - s * 2) < 1e-6);
	assert.ok(Math.abs(mu[uv0Off + 2]! - -s * 3) < 1e-6 && Math.abs(mu[uv0Off + 3]! - c * 3) < 1e-6);
	assert.ok(Math.abs(mu[uv0Off + 4]! - 0.25) < 1e-6 && Math.abs(mu[uv0Off + 5]! - -0.5) < 1e-6);

	// Check WGSL & GLSL codegen for uv1 attribute + uvXform + shared sampleFrom
	const graph = createPhysicalMaterial({
		textures: [
			{ slot: 'baseColor', uvSet: 1, uvTransform: 0 },
			{ slot: 'clearcoat', uvSet: 0, uvTransform: 0 },
			{ slot: 'clearcoatRoughness', sampleFrom: 'clearcoat', uvSet: 0, uvTransform: 0 },
		],
		uvTransformCount: 1,
	});
	const wgsl = compileToWGSL(graph);
	const glsl = compileToGLSL300(graph);
	assert.match(wgsl, /@location\(7\) uv1: vec2f/);
	assert.match(wgsl, /u_uvTransforms: array<vec4f, 2>/);
	assert.match(wgsl, /uvXform\(in\.uv1, 0u\)/);
	assert.ok(!wgsl.includes('clearcoatRoughnessTex'), 'shared packed texture does not emit a duplicate WGSL binding');
	assert.match(glsl.vertex, /layout\(location = 7\) in vec2 a_uv1;/);
	assert.match(glsl.fragment, /uniform vec4 u_uvTransforms\[2\];/);
	assert.match(glsl.fragment, /uvXform\(v_uv1, 0\)/);
	assert.ok(!glsl.fragment.includes('u_clearcoatRoughnessTex'), 'shared packed texture does not emit a duplicate GLSL sampler');
	// TEXCOORD_2 and TEXCOORD_3: vertex locations 8 and 9, varyings 4 and 5, only for the sets in use.
	const g23 = createPhysicalMaterial({ textures: [{ slot: 'baseColor', uvSet: 3 }, { slot: 'emissive', uvSet: 2, uvTransform: 0 }], uvTransformCount: 1 });
	const w23 = compileToWGSL(g23);
	const gl23 = compileToGLSL300(g23);
	assert.ok(!/\buv1\b/.test(w23) && !gl23.vertex.includes('a_uv1') && !gl23.fragment.includes('v_uv1'), 'unused TEXCOORD_1 is not declared');
	assert.match(w23, /@location\(8\) uv2: vec2f,\n  @location\(9\) uv3: vec2f,/);
	assert.match(w23, /@location\(4\) uv2: vec2f,\n  @location\(5\) uv3: vec2f,/);
	assert.match(w23, /out\.uv2 = in\.uv2;\n  out\.uv3 = in\.uv3;/);
	assert.match(w23, /textureSample\(baseColorTex, baseColorSampler, in\.uv3\)/);
	assert.match(w23, /textureSample\(emissiveTex, emissiveSampler, uvXform\(in\.uv2, 0u\)\)/);
	assert.match(gl23.vertex, /layout\(location = 8\) in vec2 a_uv2;\nlayout\(location = 9\) in vec2 a_uv3;/);
	assert.match(gl23.vertex, /v_uv2 = a_uv2;\n  v_uv3 = a_uv3;/);
	assert.match(gl23.fragment, /in vec2 v_uv2;\nin vec2 v_uv3;/);
	assert.match(gl23.fragment, /texture\(u_baseColorTex, v_uv3\)/);
	assert.match(gl23.fragment, /texture\(u_emissiveTex, uvXform\(v_uv2, 0\)\)/);
	// The 12 shared slots ship with every app; the physical model brings the 24 canonical slots it uses.
	assert.equal(MATERIAL_TEXTURE_SLOTS.length, 12);
	assert.deepEqual(textureSlotsOf(physicalShading).map((m) => m.index), Array.from({ length: 24 }, (_, i) => i));
});

/** Hips, spine and two legs (thigh, shin, foot, toe), a metre tall, whose walk `pose(t)` sets, at 1 m/s. */
function walker(options: Omit<EmbodyOptions, 'legs' | 'joints'>, legged = true) {
	const root = new SceneNode(), joint = (name: string, parent: SceneNode, y: number, x = 0, z = 0): SceneNode => {
		const n = new SceneNode({ name, position: [x, y, z] });
		parent.add(n);
		return n;
	};
	const hips = joint('Hips', root, 0.93), spine = joint('Spine', hips, 0.1), head = joint('Head', spine, 0.4);
	const legs = [0.1, -0.1].map((x) => {
		const thigh = joint('Thigh', hips, 0, x), shin = joint('Shin', thigh, -0.45, 0, 0.01), foot = joint('Foot', shin, -0.45, 0, -0.01);
		return [thigh, shin, foot, joint('Toe', foot, -0.03, 0, 0.12)] as const;
	});
	const body = embody(root, { ...options, ...(legged ? { legs: legs.map(([a, b, c]) => [a, b, c] as const) } : {}) });
	const turn = (n: SceneNode, a: number): void => void n.setQuaternion(Math.sin(a / 2), 0, 0, Math.cos(a / 2));
	const pose = (t: number): void => {
		turn(spine, 0.05 * Math.sin(t * 6));
		turn(head, 0.1);
		legs.forEach(([thigh, shin, foot], i) => {
			const s = t * 6 + i * Math.PI, a = -0.32 * Math.sin(s), k = 0.12 + 0.7 * Math.max(0, Math.cos(s));
			turn(thigh, a - k / 2), turn(shin, k), turn(foot, -a - k / 2);
		});
	};
	return { root, hips, spine, head, legs, body, pose };
}
const spots = (w: ReturnType<typeof walker>): number[] => (w.root.updateWorldMatrices(), [w.head, ...w.legs.map((l) => l[3])].flatMap((n) => [...n.worldMatrix.subarray(12, 15)]));

test('embody: one seed always moves the same, two never do, and nothing repeats or drifts', () => {
	const play = (seed: number, more = {}): number[][] => {
		const w = walker({ seed, ...more }), out: number[][] = [];
		for (let i = 1; i <= 600; i++) (w.pose(i / 60), w.body.update(1 / 60), out.push(spots(w)));
		return out;
	};
	const apart = (a: number[][], b: number[][]): number => Math.max(...a.map((p, i) => Math.max(...p.map((v, k) => Math.abs(v - b[i]![k]!)))));
	const a = play(7);
	assert.equal(apart(a, play(7)), 0);
	const crowd = [1, 2, 3, 2 ** 31, -5].map((s) => play(s));
	for (const [i, x] of crowd.entries()) for (const y of crowd.slice(i + 1)) assert.ok(apart(x, y) > 0.005, 'two bodies move alike');
	assert.ok(apart(play(7, { age: 0 }), play(7, { age: 1 })) > 0.005, 'age shows');
	// The pose set here is the same every pi / 3 s; the body's is not.
	const cycle = Math.round((Math.PI / 3) * 60);
	assert.ok(apart(a.slice(0, -cycle), a.slice(cycle)) > 0.01);
	assert.ok(a.every((p) => p.every((v) => Number.isFinite(v)) && p[1]! > 1.3 && p[1]! < 1.5), 'it stays upright');
});

test('embody: planted feet stay where they land, and the pose is not built up when nothing sets it', () => {
	const slide = (legged: boolean): number => {
		const w = walker({ seed: 3 }, legged);
		let was: number[] | undefined, sum = 0, n = 0;
		for (let i = 1; i <= 600; i++) {
			w.pose(i / 60);
			// A little slower than its steps would carry it: without help, the feet slide.
			w.root.setPosition(0, 0, (i / 60) * 1.4);
			w.body.update(1 / 60);
			const now = spots(w);
			if (was) for (const k of [3, 6]) {
				const v = Math.hypot(now[k]! - was[k]!, now[k + 2]! - was[k + 2]!) * 60;
				if (now[k + 1]! < 0.03 && was[k + 1]! < 0.03 && v < 1.2) (sum += v), n++;
			}
			was = now;
		}
		assert.ok(n > 100, `feet on the ground: ${n}`);
		return sum / n;
	};
	const [held, loose] = [slide(true), slide(false)];
	assert.ok(held < loose * 0.4, `held ${held}, loose ${loose}`);

	const still = walker({ seed: 9 });
	still.pose(0);
	for (let i = 0; i < 3600; i++) still.body.update(1 / 60);
	const at = spots(still);
	assert.ok(Math.abs(at[0]!) < 0.12 && Math.abs(at[2]!) < 0.2 && at[1]! > 1.3, `after a minute: ${at.slice(0, 3)}`);
	const before = [...still.head.quaternion];
	still.body.update(0);
	assert.deepEqual([...still.head.quaternion], before, 'no time, no change');
	assert.ok(still.body.tempo > 0.75 && still.body.tempo < 1.25);
	assert.throws(() => embody(still.root, { joints: [still.head], legs: [[still.legs[0]![0], still.legs[0]![1], still.legs[0]![2]]] }), /legs must be among the joints/);
});

test('Skin material: PBR with scattered direct light, in both languages, masked by its roughness texture', () => {
	const material = skinMaterial({ roughness: 0.4, scatterColor: [0.5, 0.2, 0.1] }), u = new Float32Array(MATERIAL_UNIFORM_FLOATS);
	assert.equal(material.shading, 'skin');
	skinShading.pack!(material, u);
	assert.deepEqual([...u.subarray(16, 19)].map((v) => +v.toFixed(3)), [0.5, 0.2, 0.1]);
	skinShading.pack!(skinMaterial(), u);
	assert.deepEqual([...u.subarray(16, 19)].map((v) => +v.toFixed(3)), [0.28, 0.1, 0.06]);
	const graph = { ...createStandardPBRMaterial(), shadingModel: 'skin' as const };
	for (const code of [compileToWGSL(graph), compileToGLSL300(graph).fragment]) {
		assert.match(code, /pow\(st, 1\.0 \+ sw\) \* sh \+ spec \* radiance \* ndl;/);
		assert.ok(!/mrSample|spec\) \* radiance \* ndl/.test(code));
	}
	const masked = { ...createStandardPBRMaterial({ hasMetallicRoughnessTexture: true }), shadingModel: 'skin' as const };
	for (const code of [compileToWGSL(masked), compileToGLSL300(masked).fragment]) assert.match(code, /u_sheenColor \* mrSample\.r/);
	assert.ok(!/\bsw\b/.test(compileToWGSL(createStandardPBRMaterial())));
});

test('glTF: KHR_meshopt_compression decodes v1 (0xa1) vertices, INDICES (0xd1), and the 8-bit / 16-bit COLOR YCoCg filter', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const raw = fromBase64(khrMeshoptBin);
	// Verify fixture uses v1 vertex header (0xa1) and INDICES header (0xd1).
	assert.equal(raw[0], 0xa1);
	assert.equal(raw[196], 0xd1);
	assert.equal(raw[khrMeshoptExpected.colorOffset], 0xa1);

	using loaded = await loadGLTF(khrMeshoptGLTF, [raw], scene, renderer);
	const g = loaded.geometries[0]!.value;
	assert.equal(g.positions.length, khrMeshoptExpected.positions.length);
	for (let i = 0; i < g.positions.length; i++) {
		assert.ok(Math.abs(g.positions[i]! - khrMeshoptExpected.positions[i]!) <= 1e-6, `pos[${i}]`);
	}
	assert.equal(g.uvs!.length, khrMeshoptExpected.uvs.length);
	for (let i = 0; i < g.uvs!.length; i++) {
		assert.ok(Math.abs(g.uvs![i]! - khrMeshoptExpected.uvs[i]!) <= 1e-5, `uv[${i}]`);
	}
	assert.equal(g.uvs1!.length, khrMeshoptExpected.uvs.length, 'TEXCOORD_1 decoded alongside TEXCOORD_0');
	// 10-index triangle strip expands to 8 triangles = 24 indices.
	assert.equal(g.indices.length, 24);

	// Direct decode of the COLOR-filtered 8-bit YCoCg stream matches Khronos spec Appendix B byte-for-byte.
	const colorStream = raw.subarray(khrMeshoptExpected.colorOffset, khrMeshoptExpected.colorOffset + khrMeshoptExpected.colorLength);
	const decodedColors = decodeMeshopt(colorStream, 4, 4, 'ATTRIBUTES', 'COLOR', 'KHR_meshopt_compression');
	assert.deepEqual([...decodedColors], khrMeshoptExpected.colorBytes);

	// 16-bit (stride 8) COLOR YCoCg filter via v1 zero-delta block (ctrl=2 -> 0xaa across both 4-byte channels, baseline in tail).
	// K=10 -> as = 1023 (high bit 512): y=1023, co=0, cg=0, c3 = 512 | 511 = 1023 -> (65535, 65535, 65535, 65535).
	const v1Color16 = new Uint8Array(1 + 2 + 24);
	v1Color16[0] = 0xa1;
	v1Color16[1] = 0xaa;
	v1Color16[2] = 0xaa;
	v1Color16.set([0xff, 0x03, 0, 0, 0, 0, 0xff, 0x03, 0, 0], v1Color16.length - 10);
	const out16 = new Uint16Array(decodeMeshopt(v1Color16, 1, 8, 'ATTRIBUTES', 'COLOR', 'KHR_meshopt_compression').buffer);
	assert.deepEqual([...out16], [65535, 65535, 65535, 65535]);

	// Corrupted KHR stream reports KHR_meshopt_compression in error, and dual KHR+EXT on one bufferView is rejected.
	const bad = raw.slice();
	bad[0] = 0xa9;
	await assert.rejects(() => loadGLTF(khrMeshoptGLTF, [bad], scene, renderer), /malformed KHR_meshopt_compression data \(vertex header\)/);
	const dual = structuredClone(khrMeshoptGLTF) as Record<string, unknown>;
	dual['extensionsUsed'] = ['KHR_meshopt_compression', 'EXT_meshopt_compression', 'KHR_mesh_quantization'];
	((dual['bufferViews'] as Array<Record<string, unknown>>)[0]!['extensions'] as Record<string, unknown>)['EXT_meshopt_compression'] =
		((dual['bufferViews'] as Array<Record<string, unknown>>)[0]!['extensions'] as Record<string, unknown>)['KHR_meshopt_compression'];
	await assert.rejects(() => loadGLTF(dual, [raw], scene, renderer), /cannot use both KHR_meshopt_compression and EXT_meshopt_compression/);
});

test('Material planning: UV transforms merge only when identical, packed textures bind once, non-physical models skip physical slots, and the 16-texture limit holds', async () => {
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const solid = (n: number): TextureData => ({ width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([n, n, n, 255]) });
	const textures = Array.from({ length: 24 }, (_, i) => uploadTexture(scene, renderer, `T${i}`, solid(i * 10)));
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const draw = (material: MaterialData, receiveShadow = false) => {
		const node = new SceneNode({ name: 'M', attachment: { kind: 'mesh', geometry: box, material: registerMaterial(scene, 'm', material), castShadow: false, receiveShadow } });
		scene.add(node);
		const before = new Set((backend as unknown as { _pipelines: Map<number, PipelineDescriptor> })._pipelines.keys());
		renderer.render(scene, cam, 1);
		scene.root.remove(node);
		const pipelines = (backend as unknown as { _pipelines: Map<number, PipelineDescriptor> })._pipelines;
		const desc = [...pipelines].find(([id, d]) => !before.has(id) && !d.shadowPass)?.[1];
		if (!desc) throw new Error('no new pipeline was built');
		const shader = (backend as unknown as { _shaders: Map<number, ShaderDescriptor> })._shaders.get(desc.shaderId)!;
		return { desc, wgsl: shader.wgsl, glsl: shader.glslFragment, mu: backend.lastMaterialUniforms! };
	};

	// Six slots: one reference transform, then each of its five components changed in turn, then an exact copy.
	const ref = { offset: [0.1, 0.2] as [number, number], rotation: 0.3, scale: [2, 3] as [number, number] };
	const variants = [
		ref,
		{ ...ref, offset: [0.9, 0.2] as [number, number] },
		{ ...ref, offset: [0.1, 0.9] as [number, number] },
		{ ...ref, rotation: 1.2 },
		{ ...ref, scale: [5, 3] as [number, number] },
		{ ...ref, scale: [2, 5] as [number, number] },
		{ ...ref },
	];
	const slots = ['baseColor', 'normal', 'emissive', 'clearcoat', 'sheenColor', 'transmission', 'specular'] as const;
	const keys = ['baseColorTexture', 'normalTexture', 'emissiveTexture', 'clearcoatTexture', 'sheenColorTexture', 'transmissionTexture', 'specularTexture'] as const;
	const xf = draw(
		physicalMaterial({
			...Object.fromEntries(keys.map((k, i) => [k, textures[i]!])),
			textureTransforms: Object.fromEntries(slots.map((s, i) => [s, variants[i]!])),
		} as Parameters<typeof physicalMaterial>[0]),
	);
	assert.equal(xf.mu.length, MATERIAL_UNIFORM_FLOATS + 6 * 8, 'six distinct transforms; the exact copy reuses the first');
	assert.match(xf.wgsl, /u_uvTransforms: array<vec4f, 12>/);
	assert.match(xf.wgsl, /textureSample\(specularTex, specularSampler, uvXform\(in\.uv, 0u\)\)/, 'the copy samples with transform 0');
	assert.match(xf.wgsl, /textureSample\(baseColorTex, baseColorSampler, uvXform\(in\.uv, 0u\)\)/);
	const rotations = Array.from({ length: 6 }, (_, i) => Math.atan2(xf.mu[MATERIAL_UNIFORM_FLOATS + i * 8 + 1]!, xf.mu[MATERIAL_UNIFORM_FLOATS + i * 8]!));
	assert.ok(Math.abs(rotations[3]! - 1.2) < 1e-6 && Math.abs(rotations[0]! - 0.3) < 1e-6, 'the rotated variant gets its own matrix');

	// A texture shared by two slots is declared and bound once; the second slot samples the first.
	const shared = draw(physicalMaterial({ clearcoat: 1, clearcoatTexture: textures[0]!, clearcoatRoughnessTexture: textures[0]!, sheenColorTexture: textures[1]!, sheenRoughnessTexture: textures[2]! }));
	assert.deepEqual(shared.desc.materialTextures?.map((t) => t.slot), [5, 8, 9], 'clearcoat roughness reuses clearcoat; distinct sheen maps both bind');
	assert.ok(!shared.wgsl.includes('clearcoatRoughnessTex') && !shared.glsl.includes('u_clearcoatRoughnessTex'));
	assert.equal(shared.wgsl.match(/textureSample\(clearcoatTex, clearcoatSampler/g)?.length, 2);
	assert.match(shared.wgsl, /var sheenRoughnessTex: texture_2d<f32>/);

	// Physical-only slots are ignored by other models, so their shaders declare only the shared five.
	const pbr = draw(pbrMaterial({ baseColorTexture: textures[0]!, ...({ clearcoatTexture: textures[1]! } as object) }));
	assert.deepEqual(pbr.desc.materialTextures?.map((t) => t.slot), [0]);
	assert.ok(!pbr.wgsl.includes('clearcoatTex'));

	// A custom graph may read physical uniforms; it gets the material's values (physical is loaded here).
	const custom = draw(customMaterial({ kind: 'graph', key: 'reads-clearcoat', color: vec4FromVec3(vec3f(1, 1, 1), uniform('u_clearcoat', 'f32', [0])) }, { clearcoat: 0.7 } as object));
	assert.ok(Math.abs(custom.mu[20]! - 0.7) < 1e-6, 'u_clearcoat carries the custom material value');
	assert.match(custom.wgsl, /mat\.u_clearcoat/);

	// Past the device's texture units (16 here, less the light table's): one-channel maps merge into one texture,
	// each channel where its slot reads it; what still doesn't fit is left out, least important first, with one warning.
	const warn = console.warn;
	const warnings: string[] = [];
	console.warn = (m: string) => void warnings.push(m);
	const packedOf = () => [...(backend as unknown as { _textures: Map<number, TextureDescriptor> })._textures.values()].filter((t) => t.label === 'ather3d:packed');
	try {
		const orm = { baseColorTexture: textures[1]!, occlusionTexture: textures[2]!, roughnessTexture: textures[3]!, metalnessTexture: textures[4]! };
		backend.maxFragmentTextures = 3;
		const before = draw(pbrMaterial(orm));
		assert.deepEqual(before.desc.materialTextures?.map((t) => t.slot), [0, 3], 'until the packer loads: the first 2 that fit');
		assert.equal(warnings.length, 0);
		await new Promise((r) => setTimeout(r, 20));
		const merged = draw(pbrMaterial(orm));
		assert.deepEqual(merged.desc.materialTextures?.map((t) => t.slot), [0, 3], 'base color, and occlusion, roughness and metalness in one');
		assert.match(merged.wgsl, /textureSample\(occlusionTex, occlusionSampler, in\.uv\)\.g;/, 'roughness from its green');
		assert.match(merged.wgsl, /textureSample\(occlusionTex, occlusionSampler, in\.uv\)\.b;/, 'metalness from its blue');
		const [made] = packedOf();
		assert.deepEqual([...(made!.initialData as Uint8Array)], [20, 30, 40, 0], 'r occlusion, g roughness, b metalness');
		assert.equal(warnings.length, 0, 'all fit');
		const again = new SceneNode({ name: 'Again', attachment: { kind: 'mesh', geometry: box, material: registerMaterial(scene, 'm2', pbrMaterial({ ...orm, roughness: 0.25 })), castShadow: false, receiveShadow: false } });
		scene.add(again);
		renderer.render(scene, cam, 1);
		scene.root.remove(again);
		assert.equal(packedOf().length, 1, 'made once, for every material with those textures');

		// Every physical slot, in 15 units: what can't be merged is left out, the least important first.
		backend.maxFragmentTextures = 16;
		const all = Object.fromEntries(textureSlotsOf(physicalShading).map((m) => [materialTextureKey(m.slot), textures[m.index]!])) as Parameters<typeof physicalMaterial>[0];
		const many = draw(physicalMaterial(all), true);
		assert.equal(many.desc.materialTextures?.length, 15, 'the light table takes one unit');
		assert.equal(warnings.length, 1, 'warned once');
		assert.match(warnings[0]!, /a physical material needs more textures than the device samples at once \(16\); drawing it without .*displacement/);
		assert.ok(!/baseColor|normal,|clearcoat,/.test(warnings[0]!.split('without')[1]!), 'the important ones stay');
		scene.add(new SceneNode({ name: 'Sun', position: [0, 5, 0], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: true } }));
		const shadowed = draw(physicalMaterial({ ...all }), true);
		assert.match(shadowed.wgsl, /shadowMap/);
		assert.equal(shadowed.desc.materialTextures?.length, 14, 'and the shadow map one more');
		assert.equal(warnings.length, 1, 'still warned only once');
		// A device with more units binds them all, merging nothing.
		backend.maxFragmentTextures = 32;
		const roomy = draw(physicalMaterial({ ...all, roughness: 0.5 }), true);
		assert.ok(roomy.desc.materialTextures!.length > 20);
	} finally {
		console.warn = warn;
		backend.maxFragmentTextures = 16;
	}
});

test('Deferred lighting on WebGL 2: finding hidden pixels takes one texture unit, and none from a material whose maps need them all', async () => {
	useDeferredLighting();
	const warn = console.warn;
	const warnings: string[] = [];
	console.warn = (w: string) => void warnings.push(w);
	try {
		for (const antialias of [false, true]) {
			const backend = new HeadlessMockBackend();
			Object.assign(backend, { kind: 'webgl2', maxFragmentTextures: 4, _gl: { getContextAttributes: () => ({ antialias }) } });
			const passes: Array<{ label: string; draws: Array<PipelineDescriptor> }> = [];
			const beginPass = backend.beginPass.bind(backend), bindPipeline = backend.bindPipeline.bind(backend), drawIndexed = backend.drawIndexed.bind(backend);
			let bound!: PipelineDescriptor;
			backend.beginPass = (d) => (passes.push({ label: d.label, draws: [] }), beginPass(d));
			backend.bindPipeline = (p) => ((bound = p.descriptor), bindPipeline(p));
			backend.drawIndexed = (...a) => (passes.at(-1)!.draws.push(bound), drawIndexed(...a));
			using renderer = new Renderer({ backend });
			await renderer.init();
			using scene = new SceneGraph();
			const cam = new SceneNode({ name: 'Cam', position: [0, 0, 12], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
			scene.add(cam);
			const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
			const tex = (n: string) => uploadTexture(scene, renderer, n, { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array(4) });
			const draw = async (m: MaterialData): Promise<number[]> => {
				const node = new SceneNode({ name: 'Mesh', attachment: { kind: 'mesh', geometry: box, material: registerMaterial(scene, 'm', m), castShadow: false, receiveShadow: false } });
				scene.add(node);
				renderer.render(scene, cam, 1);
				await new Promise((r) => setTimeout(r, 20)); // the texture packer loads
				passes.length = 0;
				renderer.render(scene, cam, 1);
				scene.root.remove(node);
				assert.deepEqual(passes.map((p) => p.label), ['GBuffer', ...(antialias ? ['GBufferEdges'] : []), 'MainPBRPass']);
				return passes.at(-1)!.draws.at(-1)!.materialTextures!.map((t) => t.slot);
			};
			const baseColor: MaterialData['baseColor'] = [1, 1, 1, 1];
			const found = antialias ? 28 : 27;
			// The light table takes one of the 4 units.
			assert.deepEqual(await draw(physicalMaterial({ baseColor, baseColorTexture: tex('A'), normalTexture: tex('B') })), [0, 2, found]);
			assert.deepEqual(await draw(physicalMaterial({ baseColor, baseColorTexture: tex('A'), normalTexture: tex('B'), emissiveTexture: tex('C') })), [0, 2, 4], 'all three maps, drawn as in forward shading');
			assert.deepEqual(await draw(physicalMaterial({ baseColor, baseColorTexture: tex('A'), roughnessTexture: tex('B'), metalnessTexture: tex('C') })), [0, 21, found], 'maps that merge leave a unit');
			assert.deepEqual(warnings, []);
		}
	} finally {
		console.warn = warn;
		useDeferredLighting(false);
	}
});

test('VSM shadows: fall back to pcf-soft until enabled, then render moments, blur them and sample them in the main pass', async () => {
	const backend = new HeadlessMockBackend();
	const pipelines: PipelineDescriptor[] = [];
	const createPipeline = backend.createPipeline.bind(backend);
	backend.createPipeline = (d) => (pipelines.push(d), createPipeline(d));
	const maps: Array<string | undefined> = [];
	const setFrame = backend.setFrameUniforms.bind(backend);
	backend.setFrameUniforms = (data, map) => (maps.push(map?.descriptor.label), setFrame(data, map));
	using renderer = new Renderer({ backend, shadowType: 'vsm', shadowMapSize: 1024 });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 5, 10], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const mat = registerMaterial(scene, 'M', lambertMaterial({ baseColor: [1, 1, 1, 1] }));
	scene.add(new SceneNode({ name: 'Box', attachment: { kind: 'mesh', geometry: box, material: mat, castShadow: true, receiveShadow: true } }));
	scene.add(new SceneNode({ name: 'Sun', position: [0, 10, 5], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true } }));
	const spot = new SceneNode({ name: 'Spot', position: [0, 6, 0.01], attachment: { kind: 'spot-light', color: [1, 1, 1], intensity: 3, castShadow: true, target: [0, 0, 0], shadow: { radius: 7, far: 20 } } });
	scene.add(spot);

	const warn = console.warn;
	const warnings: string[] = [];
	console.warn = (m: string) => warnings.push(m);
	try {
		renderer.render(scene, cam, 1);
		renderer.render(scene, cam, 1);
		assert.equal(backend.lastFrameUniforms![FRAME_LAYOUT.shadowFilter], 2, 'falls back to pcf-soft');
		assert.equal(warnings.length, 1, 'warned once');
		assert.match(warnings[0]!, /useVSMShadows\(\)/);
		assert.ok(!backend.recordedPasses.some((p) => p.label.startsWith('VSM')), 'no blur without VSM');

		useVSMShadows();
		backend.clearRecordedPasses();
		maps.length = 0;
		renderer.render(scene, cam, 1);
		const labels = backend.recordedPasses.map((p) => p.label);
		assert.deepEqual(labels, ['DirectionalShadowPass', 'SpotShadowPass', 'VSMBlurH', 'VSMBlurV', 'MainPBRPass']);
		assert.deepEqual(maps, ['ShadowAtlas', 'ShadowAtlas', 'VSMMoments', 'VSMBlurTemp', 'VSMMoments'], 'blur ping-pongs, the main pass samples the moments');
		const fu = backend.lastFrameUniforms!;
		assert.equal(fu[FRAME_LAYOUT.shadowFilter], 3);
		assert.equal(fu[FRAME_LAYOUT.shadowParams + 3], Math.fround(0.3), 'light bleeding reduction in the main pass');
		assert.equal(tileOf(backend, 0)[20], 8, 'default blur radius');
		assert.equal(tileOf(backend, 1)[20], 7, 'per-light blur radius');
		assert.equal(tileOf(backend, 1)[22], Math.fround(1 / 20), 'spot tile stores 1 / far');
		const depth = pipelines.find((d) => d.label === 'VSMMomentPipeline')!;
		const blur = pipelines.find((d) => d.label === 'VSMBlurPipeline')!;
		assert.equal(depth.colorTarget, 'rg32uint');
		assert.equal(depth.depthTest, undefined, 'moment pass keeps the depth test');
		assert.equal(blur.depthTest, false);
		const main = pipelines.filter((d) => !d.shadowPass && d.receiveShadows).at(-1)!;
		assert.match(main.label, /\|vsm\|/, 'VSM main pipelines get their own cache key');

		renderer.shadowType = 'pcf';
		backend.clearRecordedPasses();
		const count = pipelines.length;
		renderer.render(scene, cam, 1);
		assert.ok(!backend.recordedPasses.some((p) => p.label.startsWith('VSM')), 'no blur with pcf');
		assert.equal(tileOf(backend, 0)[20], Math.fround(0.0025), 'pcf tiles store the bias again');
		renderer.shadowType = 'vsm';
		renderer.render(scene, cam, 1);
		assert.equal(pipelines.length, count, 'switching back and forth reuses cached pipelines');

		// Shaders: the main pass samples a filterable moment texture; PCF keeps the depth comparison.
		const g = createLambertMaterial({});
		const vsm = createVSMShaders();
		assert.match(compileToWGSL(g, vsm), /var shadowMap: texture_2d<u32>;[\s\S]*var shadowSampler: sampler;/);
		assert.match(compileToWGSL(g), /var shadowMap: texture_depth_2d;/);
		assert.match(compileToGLSL300(g, vsm).fragment, /uniform highp usampler2D u_shadowMap;/);
		assert.ok(!/sampler2DShadow u_shadowMap/.test(compileToGLSL300(g, vsm).fragment));
		assert.ok(!/shadowMap/.test(compileToWGSL(createLambertMaterial({ receiveShadows: false }), vsm)), 'no shadow bindings without receivers');
		assert.equal(warnings.length, 1, 'no further warnings');
	} finally {
		console.warn = warn;
	}

	// VSM's maps are integer textures, so a backend that can't render to float targets draws it too.
	const noFloat = new HeadlessMockBackend();
	noFloat.floatRenderTargets = false;
	using r2 = new Renderer({ backend: noFloat, shadowType: 'vsm' });
	await r2.init();
	const w2: string[] = [];
	console.warn = (m: string) => w2.push(m);
	try {
		r2.render(scene, cam, 1);
	} finally {
		console.warn = warn;
	}
	assert.equal(noFloat.lastFrameUniforms![FRAME_LAYOUT.shadowFilter], 3);
	assert.deepEqual(w2, []);
});

test('Three.js map types: alpha, lightMap, bump, displacement, separate roughness/metalness, Phong specular, and envMap compile and pack across WGSL and GLSL 300 es', async () => {
	await useExtraMaps();
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const solid = (n: number): TextureData => ({ width: 2, height: 2, format: 'rgba8unorm', data: new Uint8Array(16).fill(n) });
	const tAlpha = uploadTexture(scene, renderer, 'Alpha', solid(128));
	const tLight = uploadTexture(scene, renderer, 'Light', solid(200));
	const tBump = uploadTexture(scene, renderer, 'Bump', solid(100));
	const tNormal = uploadTexture(scene, renderer, 'Normal', solid(128));
	const tDisp = uploadTexture(scene, renderer, 'Disp', solid(255));
	const tRough = uploadTexture(scene, renderer, 'Rough', solid(90));
	const tMetal = uploadTexture(scene, renderer, 'Metal', solid(220));
	const tSpec = uploadTexture(scene, renderer, 'Spec', solid(240));
	const tEnv = uploadTexture(scene, renderer, 'Env', solid(180));
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);

	const pbr = registerMaterial(
		scene,
		'RichPBR',
		pbrMaterial({
			alphaMode: 'mask',
			alphaCutoff: 0.4,
			alphaTexture: tAlpha,
			lightMapTexture: tLight,
			lightMapIntensity: 2.25,
			bumpTexture: tBump,
			bumpScale: 0.35,
			normalTexture: tNormal,
			displacementTexture: tDisp,
			displacementScale: 0.75,
			displacementBias: -0.25,
			roughnessTexture: tRough,
			metalnessTexture: tMetal,
			envMapTexture: tEnv,
			envMapIntensity: 1.5,
			envMapRotation: 0.8,
			textureTransforms: { displacement: { scale: [2, 2] }, lightMap: { texCoord: 1 } },
		}),
	);
	const pbrNode = new SceneNode({ name: 'PBRMesh', attachment: { kind: 'mesh', geometry: box, material: pbr, castShadow: false, receiveShadow: false } });
	scene.add(pbrNode);
	renderer.render(scene, cam, 1);

	const mu = backend.lastMaterialUniforms!;
	assert.equal(mu.length, MATERIAL_UNIFORM_FLOATS + 8, '60 base floats + 1 displacement UV transform');
	assert.ok(Math.abs(mu[46]! - 2.25) < 1e-6, 'u_lightMapIntensity at 46');
	assert.ok(Math.abs(mu[47]! - 0.35) < 1e-6, 'u_bumpScale at 47');
	assert.ok(Math.abs(mu[48]! - 0.75) < 1e-6, 'u_displacementScale at 48');
	assert.ok(Math.abs(mu[49]! - -0.25) < 1e-6, 'u_displacementBias at 49');
	assert.ok(Math.abs(mu[50]! - 1.5) < 1e-6, 'u_envMapIntensity at 50');
	assert.ok(Math.abs(mu[51]! - 0.8) < 1e-6, 'u_envMapRotation at 51');
	assert.ok(Math.abs(mu[52]! - 1) < 1e-6 && Math.abs(mu[53]! - 0.98) < 1e-6, 'u_reflectivity and u_refractionRatio defaults at 52 and 53');
	assert.ok(Math.abs(mu[60]! - 2) < 1e-6 && Math.abs(mu[63]! - 2) < 1e-6, 'UV transform starts at float 60');

	const shaders = [...(backend as unknown as { _shaders: Map<number, ShaderDescriptor> })._shaders.values()];
	const pbrShader = shaders.at(-1)!;
	// Vertex displacement uses explicit LOD 0 in both WGSL and GLSL 300 es
	assert.match(pbrShader.wgsl, /textureSampleLevel\(displacementTex, displacementSampler, uvXform\(in\.uv, 0u\), 0\.0\)\.r \* mat\.u_displacementScale \+ mat\.u_displacementBias/);
	assert.match(pbrShader.glslVertex, /textureLod\(u_displacementTex, uvXform\(a_uv, 0\), 0\.0\)\.r \* u_displacementScale \+ u_displacementBias/);
	// Alpha map multiplies albedo.a via .g channel BEFORE alphaCutoff discard
	assert.ok(pbrShader.wgsl.indexOf('alphaTex') < pbrShader.wgsl.indexOf('if (albedo.a < mat.u_alphaCutoff) { discard; }'));
	assert.match(pbrShader.wgsl, /textureSample\(alphaTex, alphaSampler, in\.uv\)\.g/);
	assert.match(pbrShader.glslFragment, /texture\(u_alphaTex, v_uv\)\.g/);
	// LightMap on UV1, composed bump + normal, separate roughness (.g) & metalness (.b), and equirectangular envMap + envBRDF
	assert.match(pbrShader.wgsl, /let indirect = \(ambientAt\(N\) \+ textureSample\(lightMapTex, lightMapSampler, in\.uv1\)\.rgb \* mat\.u_lightMapIntensity\) \* ao;/, 'occlusion darkens the light map too');
	assert.match(pbrShader.glslFragment, /vec3 indirect = \(ambientAt\(N\) \+ texture\(u_lightMapTex, v_uv1\)\.rgb \* u_lightMapIntensity\) \* ao;/);
	assert.match(pbrShader.wgsl, /N = perturbBump\(N, in\.worldPos, bD\);[\s\S]*N = perturbNormal\(N,/);
	assert.match(pbrShader.wgsl, /roughness = roughness \* textureSample\(roughnessTex, roughnessSampler, in\.uv\)\.g;/);
	assert.match(pbrShader.wgsl, /metallic = metallic \* textureSample\(metalnessTex, metalnessSampler, in\.uv\)\.b;/);
	assert.match(pbrShader.wgsl, /fn sampleEnv\([\s\S]*textureSampleLevel\(envMapTex, envMapSampler, vec2f\(u, v\), clamp\(rough, 0\.0, 1\.0\) \* f32\(max\(textureNumLevels\(envMapTex\), 1u\) - 1u\)\)[\s\S]*fn envDiffuse\(n: vec3f\) -> vec3f \{\n  return sampleEnv\(n, 1\.0\);[\s\S]*fn envBRDF/);
	assert.match(pbrShader.glslFragment, /textureLod\(u_envMapTex, vec2\(u, v\), clamp\(rough, 0\.0, 1\.0\) \* maxMip\)/);

	// Phong specularMap (.r) + envMap reflection
	scene.root.remove(pbrNode);
	const phong = registerMaterial(scene, 'SpecPhong', phongMaterial({ specularTexture: tSpec, envMapTexture: tEnv, shininess: 96 }));
	scene.add(new SceneNode({ name: 'PhongMesh', attachment: { kind: 'mesh', geometry: box, material: phong, castShadow: false, receiveShadow: false } }));
	renderer.render(scene, cam, 1);
	const phongShader = [...(backend as unknown as { _shaders: Map<number, ShaderDescriptor> })._shaders.values()].find((s) => s.label.includes('phong'))!;
	assert.match(phongShader.wgsl, /let specMask = textureSample\(specularTex, specularSampler, in\.uv\)\.r;/);
	assert.match(phongShader.wgsl, /sampleEnv\(reflect\(-V, N\), phongRough\) \* mat\.u_specularColor \* specMask/);
	assert.match(phongShader.glslFragment, /float specMask = texture\(u_specularTex, v_uv\)\.r;/);

	for (const h of [tAlpha, tLight, tBump, tNormal, tDisp, tRough, tMetal, tSpec, tEnv, pbr, phong]) h.release();
});

test('SceneGraph.environment IBL fallback, ref-counted replacement/disposal, and WebGPU rgba16float Float32Array HDR mipmap generation', async () => {
	await useExtraMaps();
	const backend = new HeadlessMockBackend();
	const renderer = new Renderer({ backend });
	await renderer.init();
	const scene = new SceneGraph();
	const hdrData = new Float32Array([
		2, 4, 8, 1,  2, 4, 8, 1,  0, 0, 0, 1,  0, 0, 0, 1,
		2, 4, 8, 1,  2, 4, 8, 1,  0, 0, 0, 1,  0, 0, 0, 1,
		0, 2, 0, 1,  0, 2, 0, 1,  4, 0, 2, 1,  4, 0, 2, 1,
		0, 2, 0, 1,  0, 2, 0, 1,  4, 0, 2, 1,  4, 0, 2, 1,
	]);
	const env1 = uploadTexture(scene, renderer, 'HDR1', { width: 4, height: 4, format: 'rgba16float', data: hdrData, generateMipmaps: true });
	const env2 = uploadTexture(scene, renderer, 'HDR2', { width: 2, height: 2, format: 'rgba16float', data: new Float32Array(16).fill(1) });

	scene.environment = env1;
	assert.equal(env1.refCount, 2, 'SceneGraph.environment retains handle');
	scene.environment = env2;
	assert.equal(env1.refCount, 1, 'replacing scene.environment releases previous handle');
	env1.release();
	assert.equal(env1.isDisposed, true, 'env1 freed cleanly once caller releases');

	scene.environmentIntensity = 2.5;
	scene.environmentRotation = 0.4;
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const litMat = registerMaterial(scene, 'LitUsesSceneEnv', pbrMaterial({ envMapIntensity: 0.5, envMapRotation: 0.1 }));
	const offMat = registerMaterial(scene, 'LitEnvDisabled', pbrMaterial({ envMapIntensity: 0 }));
	const unlitMat = registerMaterial(scene, 'UnlitIgnoresSceneEnv', unlitMaterial({}));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);

	const n1 = new SceneNode({ name: 'N1', attachment: { kind: 'mesh', geometry: box, material: litMat, castShadow: false, receiveShadow: false } });
	scene.add(n1);
	renderer.render(scene, cam, 1);
	// Fallback ambientIntensity (0.14) is suppressed when scene.environment supplies IBL
	const fu = backend.lastFrameUniforms!;
	assert.equal(fu[FRAME_LAYOUT.ambientColor], 0, 'default fallback ambient suppressed when scene.environment is active');
	const mu = backend.lastMaterialUniforms!;
	assert.ok(Math.abs(mu[50]! - 1.25) < 1e-6, 'combines mat.envMapIntensity (0.5) * scene.environmentIntensity (2.5)');
	assert.ok(Math.abs(mu[51]! - 0.5) < 1e-6, 'combines mat.envMapRotation (0.1) + scene.environmentRotation (0.4)');

	scene.root.remove(n1);
	const n2 = new SceneNode({ name: 'N2', attachment: { kind: 'mesh', geometry: box, material: offMat, castShadow: false, receiveShadow: false } });
	const n3 = new SceneNode({ name: 'N3', attachment: { kind: 'mesh', geometry: box, material: unlitMat, castShadow: false, receiveShadow: false } });
	scene.add(n2);
	scene.add(n3);
	renderer.render(scene, cam, 1);
	const pipes = [...(backend as unknown as { _pipelines: Map<number, PipelineDescriptor> })._pipelines.values()].filter((p) => !p.shadowPass).slice(1);
	assert.deepEqual(pipes[0]!.materialTextures?.map((t) => t.slot), [23], 'lit material binds scene.environment at slot 23');
	assert.deepEqual(pipes[1]!.materialTextures, [], 'envMapIntensity: 0 skips scene.environment binding and shares untextured PBR pipeline');

	env2.release();
	box.release();
	litMat.release();
	offMat.release();
	unlitMat.release();
	scene.dispose();
	renderer.dispose();
	assert.equal(backend.allocatedBytes, 0, 'scene.dispose() releases scene.environment to 0 bytes');

	// Verify WebGPUBackend converts Float32Array rgba16float data to IEEE-754 half-floats and downsamples linear HDR mipmaps!
	const writes: Array<{ mip: number; bytes: Uint8Array; w: number; h: number }> = [];
	const mockGpu: GPUDeviceLike = {
		queue: {
			writeBuffer() {},
			writeTexture(dest, data, _layout, size) {
				const view = ArrayBuffer.isView(data)
					? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
					: new Uint8Array(data);
				writes.push({ mip: dest.mipLevel ?? 0, bytes: view.slice(), w: size.width, h: size.height });
			},
			submit() {},
		},
		createBuffer: () => ({ destroy() {} }),
		createTexture: () => ({ createView: () => ({}), destroy() {} }),
		createSampler: () => ({}),
		createShaderModule: () => ({}),
		createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
		createBindGroup: () => ({}),
		createCommandEncoder: () => ({
			beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, drawIndexed() {}, end() {} }),
			finish: () => ({}),
		}),
	};
	const wgpu = new WebGPUBackend({ width: 16, height: 16 } as unknown as HTMLCanvasElement, {
		device: mockGpu,
		context: { configure() {}, getCurrentTexture: () => ({ createView: () => ({}), destroy() {} }) },
	});
	await wgpu.init();
	writes.length = 0;
	const hdrTex = wgpu.createTexture({
		label: 'HDR4x4',
		width: 4,
		height: 4,
		format: 'rgba16float',
		usage: 'sampled',
		initialData: hdrData,
		generateMipmaps: true,
	});
	assert.equal(writes.length, 3, '4x4 -> 2x2 -> 1x1 HDR mip chain uploaded');
	// Level 2 (1x1) average across the 4 quadrants: R=(2+0+0+4)/4 = 1.5 (0x3e00), G=(4+0+2+0)/4 = 1.5 (0x3e00), B=(8+0+0+2)/4 = 2.5 (0x4100), A=1.0 (0x3c00)
	const mip2 = new Uint16Array(writes[2]!.bytes.buffer);
	assert.deepEqual([...mip2], [0x3e00, 0x3e00, 0x4100, 0x3c00], 'IEEE-754 f16 encoding and linear HDR box filter are exact');
	wgpu.destroyTexture(hdrTex);
	wgpu.dispose();
});

test('importThreeTexture, importThreeMaterial, and importThreeScene port all Three.js map slots, UV transforms, and Scene.environment with 0-byte disposal', async () => {
	const backend = new HeadlessMockBackend();
	const renderer = new Renderer({ backend });
	await renderer.init();
	const scene = new SceneGraph();

	const makeTex = (val: number, extra: Record<string, unknown> = {}) => ({
		image: { data: new Uint8Array([val, val, val, 255]), width: 1, height: 1 },
		wrapS: 1000, // RepeatWrapping
		wrapT: 1002, // MirroredRepeatWrapping
		magFilter: 1003, // NearestFilter
		...extra,
	});
	const sharedMR = makeTex(128);
	const envImg = { image: { data: new Float32Array([1.5, 2.0, 3.0, 1.0]), width: 1, height: 1 }, generateMipmaps: false };

	const directTex = importThreeTexture(makeTex(200, { colorSpace: 'srgb' }))!;
	assert.ok(directTex);
	assert.equal(directTex.format, 'rgba8unorm-srgb');
	assert.equal(directTex.wrapS, 'repeat');
	assert.equal(directTex.wrapT, 'mirrored-repeat');
	assert.equal(directTex.magFilter, 'nearest');

	const threeRoot: ThreeObject3DLike = {
		name: 'ImportedRoot',
		...xform(),
		environment: envImg,
		environmentIntensity: 1.8,
		environmentRotation: { x: 0, y: 0.75, z: 0 },
		children: [
			{
				name: 'SharedMRStandard',
				...xform(),
				children: [],
				geometry: boxLikeGeometry(1),
				material: {
					type: 'MeshStandardMaterial',
					map: makeTex(250, { offset: { x: 0.5, y: 0.25 }, repeat: { x: 2, y: 3 }, rotation: 0.4 }),
					alphaMap: makeTex(180),
					alphaTest: 0.35,
					lightMap: makeTex(160),
					lightMapIntensity: 1.4,
					bumpMap: makeTex(90),
					bumpScale: 0.2,
					displacementMap: makeTex(110),
					displacementScale: 0.6,
					displacementBias: -0.1,
					aoMap: makeTex(210, { channel: 1 }),
					aoMapIntensity: 0.8,
					emissive: { r: 1, g: 0.5, b: 0.25 },
					emissiveIntensity: 2,
					emissiveMap: makeTex(255),
					roughnessMap: sharedMR,
					metalnessMap: sharedMR,
					normalMap: makeTex(128),
					normalScale: { x: 1.5, y: -1.5 },
				},
			},
			{
				name: 'SeparateMRAndPhong',
				...xform(),
				children: [
					{
						name: 'SeparateStandard',
						...xform(),
						children: [],
						geometry: boxLikeGeometry(1),
						material: {
							type: 'MeshPhysicalMaterial',
							roughnessMap: makeTex(60),
							metalnessMap: makeTex(230),
							clearcoat: 1,
							clearcoatMap: makeTex(255),
							envMap: envImg,
							envMapIntensity: 0.9,
							envMapRotation: { x: 0, y: -0.5, z: 0 },
						},
					},
					{
						name: 'PhongSpec',
						...xform(),
						children: [],
						geometry: boxLikeGeometry(1),
						material: {
							type: 'MeshPhongMaterial',
							specular: { r: 0.8, g: 0.9, b: 1 },
							shininess: 80,
							specularMap: makeTex(222),
						},
					},
				],
			},
		],
	};

	const root = importThreeScene(threeRoot, scene, { renderer });
	assert.ok(scene.environment, 'Scene.environment imported onto SceneGraph');
	assert.equal(scene.environment!.value.format, 'rgba16float');
	assert.equal(scene.environmentIntensity, 1.8);
	assert.equal(scene.environmentRotation, 0.75);

	const m1 = (root.children[0]!.attachment as { material: { value: MaterialData } }).material.value;
	assert.equal(m1.alphaMode, 'mask');
	assert.equal(m1.alphaCutoff, 0.35);
	assert.ok(m1.baseColorTexture && m1.alphaTexture && m1.lightMapTexture && m1.bumpTexture && m1.displacementTexture);
	assert.ok(m1.metallicRoughnessTexture, 'identical roughnessMap & metalnessMap collapse to combined metallicRoughnessTexture');
	assert.equal(m1.roughnessTexture, undefined);
	assert.equal(m1.metalnessTexture, undefined);
	// Three.js's own matrix for offset (0.5, 0.25), repeat (2, 3), rotation 0.4 (from Texture.updateMatrix in r188), column-major [a, b, c, d, tx, ty].
	const xfm = m1.textureTransforms?.baseColor?.matrix;
	assert.ok(xfm && [1.842122, -1.168255, 0.778837, 2.763183, 0.5, 0.25].every((v, i) => Math.abs(xfm[i]! - v) < 1e-6), `Three.js UV matrix: ${xfm}`);
	assert.deepEqual(Object.keys(m1.textureTransforms!.baseColor!), ['matrix'], 'a rotated transform goes as a matrix, not as glTF fields');
	assert.deepEqual(m1.textureTransforms?.lightMap, { texCoord: 1 }, 'Three.js lightMap defaults to UV channel 1');
	assert.deepEqual(m1.textureTransforms?.occlusion, { texCoord: 1 });
	assert.equal(m1.normalScale, 1.5);
	assert.equal(m1.normalSignY, -1);
	assert.deepEqual(m1.emissiveFactor, [2, 1, 0.5]);
	assert.deepEqual(
		[m1.bumpScale, m1.displacementScale, m1.displacementBias, m1.lightMapIntensity, m1.occlusionStrength],
		[0.2, 0.6, -0.1, 1.4, 0.8],
		'bumpScale, displacementScale/Bias, lightMapIntensity and aoMapIntensity carry over',
	);

	const m2 = (root.children[1]!.children[0]!.attachment as { material: { value: MaterialData } }).material.value;
	assert.equal(m2.metallicRoughnessTexture, undefined);
	assert.ok(m2.roughnessTexture && m2.metalnessTexture && m2.clearcoatTexture && m2.envMapTexture);
	assert.equal(m2.envMapTexture, scene.environment, 'shared ThreeTextureLike instance is uploaded and cached once');
	assert.equal(m2.envMapRotation, -0.5);
	assert.equal(m2.envMapIntensity, 0.9);

	const m3 = (root.children[1]!.children[1]!.attachment as { material: { value: MaterialData } }).material.value;
	assert.equal(m3.shading, 'phong');
	assert.ok(m3.specularTexture);

	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 8], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const stats = renderer.render(scene, cam, 1);
	assert.equal(stats.drawCalls, 3);

	scene.dispose();
	renderer.dispose();
	assert.equal(backend.allocatedBytes, 0, 'every imported Three.js texture handle and scene.environment disposed cleanly');
});

test('Shadow casters: alpha-tested and displaced meshes get their own shadow pipeline; others share the depth pipeline', async () => {
	await useExtraMaps();
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	using white = uploadTexture(scene, renderer, 'W', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([255, 255, 255, 255]) });
	using gray = uploadTexture(scene, renderer, 'G', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([128, 128, 128, 255]) });
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const mats = {
		plain: lambertMaterial({ baseColorTexture: white.retain() }),
		blend: lambertMaterial({ alphaMode: 'blend', baseColor: [1, 1, 1, 0.5] }),
		mask: lambertMaterial({ alphaMode: 'mask', baseColorTexture: white.retain(), alphaTexture: gray.retain(), normalTexture: white.retain(), textureTransforms: { alpha: { offset: [0.5, 0] } }, doubleSided: true }),
		displaced: lambertMaterial({ displacementTexture: white.retain(), baseColorTexture: white.retain() }),
	};
	for (const [name, m] of Object.entries(mats)) {
		using h = registerMaterial(scene, name, m);
		scene.add(new SceneNode({ name, attachment: { kind: 'mesh', geometry: box.retain(), material: h.retain(), castShadow: true, receiveShadow: true } }));
	}
	scene.add(new SceneNode({ name: 'Sun', position: [0, 10, 5], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const stats = renderer.render(scene, cam, 1);
	assert.equal(stats.shadowDrawCalls, 4);
	const pipes = [...(backend as unknown as { _pipelines: Map<number, PipelineDescriptor> })._pipelines.values()];
	const casters = pipes.filter((p) => p.shadowMaterial);
	assert.equal(casters.length, 2, 'one caster pipeline each for the mask and the displaced material; plain and blend share the depth pipeline');
	const mask = casters.find((p) => p.label.includes('|mask|'))!;
	const disp = casters.find((p) => !p.label.includes('|mask|'))!;
	assert.deepEqual([mask.shadowPass, mask.cullMode, mask.depthWrite], [true, 'none', true], 'double-sided casters draw both faces');
	assert.equal(disp.cullMode, 'front');
	assert.deepEqual(mask.materialTextures!.map((t) => t.glslName), ['u_baseColorTex', 'u_alphaTex'], 'only the slots that shape the silhouette');
	assert.deepEqual(disp.materialTextures!.map((t) => t.glslName), ['u_displacementTex']);
	const shaders = (backend as unknown as { _shaders: Map<number, ShaderDescriptor> })._shaders;
	const maskSrc = shaders.get(mask.shaderId)!, dispSrc = shaders.get(disp.shaderId)!;
	assert.match(maskSrc.wgsl, /albedo\.a = albedo\.a \* textureSample\(alphaTex, alphaSampler, uvXform\(in\.uv, 0u\)\)\.g;/);
	assert.match(maskSrc.wgsl, /if \(albedo\.a < mat\.u_alphaCutoff\) \{ discard; \}/);
	assert.match(maskSrc.glslFragment, /if \(albedo\.a < u_alphaCutoff\) discard;/);
	assert.ok(!/displacementTex/.test(maskSrc.wgsl) && !/discard/.test(dispSrc.wgsl), "each caster does only what it needs");
	assert.match(dispSrc.wgsl, /vec4f\(in\.pos \+ normalize\(in\.normal\) \* \(textureSampleLevel\(displacementTex/);
	assert.match(dispSrc.glslVertex, /vec4\(a_pos \+ normalize\(a_normal\) \* \(textureLod\(u_displacementTex/);
	// VSM casters write moments.
	const vsmW = compileShadowCasterToWGSL({ ...createStandardPBRMaterial({ alphaMode: 'mask' }), shadingModel: 'lambert' }, true);
	assert.match(vsmW, /fn fs_shadow\(in: VSOut\) -> @location\(0\) vec4u \{\n  var albedo = mat\.u_baseColor;/);
	assert.match(vsmW, /return vec4u\(bitcast<u32>\(in\.d\), 0u, 0u, 1u\);/);
	assert.match(compileShadowCasterToGLSL300({ ...createStandardPBRMaterial({ alphaMode: 'mask' }), shadingModel: 'lambert' }, true).fragment, /fragColor = uvec4\(floatBitsToUint\(v_d\), 0u, 0u, 1u\);/);
	assert.ok(!/@location\(0\) vec4u \{/.test(compileShadowCasterToWGSL({ ...createStandardPBRMaterial({ alphaMode: 'mask' }), shadingModel: 'lambert' }, false)), 'a depth-only caster writes no color');
});

test('Double-sided meshes draw both faces into the shadow map, in the shared depth and VSM pipelines', async () => {
	useVSMShadows();
	for (const shadowType of ['pcf', 'vsm'] as const) {
		const backend = new HeadlessMockBackend();
		using renderer = new Renderer({ backend, shadowType });
		await renderer.init();
		using scene = new SceneGraph();
		using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
		for (const [name, doubleSided, sx] of [['One', false, 1], ['Two', true, 1], ['Mirrored', false, -1]] as const) {
			using h = registerMaterial(scene, name, lambertMaterial({ doubleSided }));
			scene.add(new SceneNode({ name, scale: [sx, 1, 1], attachment: { kind: 'mesh', geometry: box.retain(), material: h.retain(), castShadow: true, receiveShadow: true } }));
		}
		scene.add(new SceneNode({ name: 'Sun', position: [0, 10, 5], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true } }));
		const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
		scene.add(cam);
		const culls: string[] = [];
		const bind = backend.bindPipeline.bind(backend);
		backend.bindPipeline = (p) => {
			if (p.descriptor.shadowPass && p.descriptor.depthTest !== false) culls.push(p.descriptor.cullMode);
			bind(p);
		};
		renderer.render(scene, cam, 1);
		assert.deepEqual(culls, ['front', 'none', 'back'], `${shadowType}: back faces for the single-sided mesh, both for the double-sided one, and a mirrored mesh's back faces (its winding reversed)`);
	}
});

test('Object-space normal maps and Three.js env blending reach the shaders; Unlit and Lambert bind a specular map only to weight it', async () => {
	await useExtraMaps();
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	using white = uploadTexture(scene, renderer, 'W', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([255, 255, 255, 255]) });
	using env = uploadTexture(scene, renderer, 'E', { width: 2, height: 1, format: 'rgba8unorm', data: new Uint8Array(8).fill(200) });
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const mats: Record<string, MaterialData> = {
		object: lambertMaterial({ normalTexture: white.retain(), normalMapType: 'object' }),
		tangent: lambertMaterial({ normalTexture: white.retain() }),
		mix: lambertMaterial({ envMapTexture: env.retain(), envMapCombine: 'mix', specularTexture: white.retain(), envMapReflectivity: 0.25 }),
		lit: lambertMaterial({ envMapTexture: env.retain(), specularTexture: white.retain() }),
		refract: unlitMaterial({ envMapTexture: env.retain(), envMapMode: 'refraction', envMapRefractionRatio: 0.7 }),
		add: phongMaterial({ envMapTexture: env.retain(), envMapCombine: 'add' }),
		pbr: { ...pbrMaterial({ envMapTexture: env.retain() }), envMapCombine: 'mix' },
	};
	const uniforms = new Map<string, Float32Array>();
	const plans = new Map<string, PipelineDescriptor>();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	for (const [name, m] of Object.entries(mats)) {
		using h = registerMaterial(scene, name, m);
		const node = new SceneNode({ name, attachment: { kind: 'mesh', geometry: box.retain(), material: h.retain(), castShadow: false, receiveShadow: false } });
		scene.add(node);
		let pipe: PipelineDescriptor | undefined;
		const bind = backend.bindPipeline.bind(backend);
		backend.bindPipeline = (p) => {
			if (!p.descriptor.shadowPass) pipe = p.descriptor;
			bind(p);
		};
		renderer.render(scene, cam, 1);
		plans.set(name, pipe!);
		uniforms.set(name, backend.lastMaterialUniforms!);
		node.visible = false;
	}
	const shaders = (backend as unknown as { _shaders: Map<number, ShaderDescriptor> })._shaders;
	const src = (name: string) => shaders.get(plans.get(name)!.shaderId)!;
	const slots = (name: string) => plans.get(name)!.materialTextures!.map((t) => t.glslName);

	const os = src('object');
	assert.match(os.wgsl, /let onm = textureSample\(normalTex, normalSampler, in\.uv\)\.xyz \* 2\.0 - vec3f\(1\.0\);\n  N = normalize\(in\.on0 \* onm\.x \+ in\.on1 \* onm\.y \+ in\.on2 \* onm\.z\) \* fd;/);
	assert.match(os.wgsl, /let nm = obj\.normalMatrix \* instMat;\n  out\.on0 = nm\[0\]\.xyz \/ max\(dot\(instMat\[0\]\.xyz, instMat\[0\]\.xyz\), 1e-12\);\n  out\.on1 = nm\[1\]\.xyz \/ max\(dot\(instMat\[1\]\.xyz, instMat\[1\]\.xyz\), 1e-12\);\n  out\.on2 = nm\[2\]\.xyz \/ max\(dot\(instMat\[2\]\.xyz, instMat\[2\]\.xyz\), 1e-12\);/);
	assert.ok(!os.wgsl.includes('perturbNormal'), 'no tangent frame for an object-space map');
	assert.match(os.glslVertex, /mat4 nm = u_normalMatrix \* instMat;\n  v_on0 = nm\[0\]\.xyz \/ max\(dot\(instMat\[0\]\.xyz, instMat\[0\]\.xyz\), 1e-12\);/);
	assert.match(os.glslFragment, /in vec3 v_on2;[\s\S]*N = normalize\(v_on0 \* onm\.x \+ v_on1 \* onm\.y \+ v_on2 \* onm\.z\) \* fd;/);
	assert.match(src('tangent').wgsl, /N = perturbNormal\(N, in\.worldPos/);
	assert.ok(plans.get('object')!.shaderId !== plans.get('tangent')!.shaderId);

	assert.deepEqual(slots('mix'), ['u_specularTex', 'u_envMapTex']);
	assert.deepEqual(slots('lit'), ['u_envMapTex'], 'without envMapCombine, Lambert has no use for the specular map');
	assert.match(src('mix').wgsl, /var hdr = albedo\.rgb \* \(indirect\) \+ direct \+ emissive;\n  hdr = mix\(hdr, sampleEnv\(reflect\(normalize\(in\.worldPos - frame\.cameraPos\), N\), 0\.0\), textureSample\(specularTex, specularSampler, in\.uv\)\.r \* mat\.u_reflectivity\);/);
	assert.match(src('mix').glslFragment, /hdr = mix\(hdr, sampleEnv\(reflect\(normalize\(v_worldPos - u_cameraPos\), N\), 0\.0\), texture\(u_specularTex, v_uv\)\.r \* u_reflectivity\);/);
	assert.match(src('lit').wgsl, /envDiffuse\(N\) \* ao \* mat\.u_envMapIntensity/);
	assert.ok(!src('mix').wgsl.includes('envDiffuse(N) * ao'), 'blending replaces the environment lighting');
	assert.match(src('refract').wgsl, /hdr = mix\(hdr, hdr \* sampleEnv\(refract\(normalize\(in\.worldPos - frame\.cameraPos\), normalize\(in\.normal\) \* fd, mat\.u_refractionRatio\), 0\.0\), 1\.0 \* mat\.u_reflectivity\);/, 'refraction alone implies multiply');
	assert.match(src('add').wgsl, /hdr = hdr \+ sampleEnv\(reflect\(normalize\(in\.worldPos - frame\.cameraPos\), N\), 0\.0\) \* specMask \* mat\.u_reflectivity;/);
	assert.ok(!src('add').wgsl.includes('let ibl'), 'Phong drops its environment lighting too');
	assert.ok(!src('pbr').wgsl.includes('u_reflectivity *') && !/hdr = mix\(hdr/.test(src('pbr').wgsl), 'PBR ignores envMapCombine');
	assert.deepEqual([...uniforms.get('mix')!.subarray(52, 54)], [0.25, Math.fround(0.98)]);
	assert.deepEqual([...uniforms.get('refract')!.subarray(52, 54)], [1, Math.fround(0.7)]);
});

test('scene.background: a color clears the view; textures draw first through a background pipeline', async () => {
	useBackgroundTextures();
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	using sky = uploadTexture(scene, renderer, 'Sky', { width: 2, height: 1, format: 'rgba16float', data: new Float32Array(8).fill(1) });
	using cube = uploadTexture(scene, renderer, 'Cube', { width: 1, height: 1, format: 'rgba8unorm-srgb', cube: true, data: new Uint8Array(24).fill(255) });
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	using m = registerMaterial(scene, 'M', unlitMaterial());
	scene.add(new SceneNode({ name: 'Box', attachment: { kind: 'mesh', geometry: box.retain(), material: m.retain(), castShadow: false, receiveShadow: false } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	let clear: readonly number[] = [];
	const begin = backend.beginPass.bind(backend);
	backend.beginPass = (d) => {
		if (d.kind === 'main') clear = d.clearColor ?? [];
		begin(d);
	};
	const bound: PipelineDescriptor[] = [];
	const bind = backend.bindPipeline.bind(backend);
	backend.bindPipeline = (p) => {
		bound.push(p.descriptor);
		bind(p);
	};
	const mus: Float32Array[] = [];
	const setMat = backend.setMaterialUniforms.bind(backend);
	backend.setMaterialUniforms = (d, ...t) => {
		mus.push(new Float32Array(d));
		setMat(d, ...t);
	};
	let model: Float32Array | null = null;
	const setObj = backend.setObjectUniforms.bind(backend);
	backend.setObjectUniforms = (mm, n) => {
		model ??= new Float32Array(mm);
		setObj(mm, n);
	};

	assert.deepEqual(clear, [], 'nothing rendered yet');
	renderer.render(scene, cam, 1);
	assert.deepEqual(clear, [0.06, 0.08, 0.11, 1], 'the default background');
	scene.background = [0.5, 0, 2];
	renderer.render(scene, cam, 1);
	assert.deepEqual(clear.map((c) => +c.toFixed(4)), [+(1.055 * 0.5 ** (1 / 2.4) - 0.055).toFixed(4), 0, 1, 1], 'linear color, sRGB-encoded and clamped');
	assert.ok(!bound.some((p) => p.label.startsWith('Background')), 'colors draw nothing');

	assert.equal(sky.refCount, 1);
	scene.background = sky;
	assert.equal(sky.refCount, 2, 'the scene retains its background texture');
	scene.backgroundIntensity = 0.5;
	scene.backgroundBlurriness = 0.25;
	scene.backgroundRotation = 1.5;
	bound.length = mus.length = 0;
	model = null;
	renderer.render(scene, cam, 1);
	const bgPipe = bound[0]!;
	assert.equal(bgPipe.label, 'Background:sky', 'drawn first');
	assert.deepEqual([bgPipe.depthTest, bgPipe.depthWrite, bgPipe.cullMode, bgPipe.receiveShadows], [false, false, 'none', false]);
	assert.deepEqual(bgPipe.materialTextures, [{ slot: 23, glslName: 'u_envMapTex', fallback: 'white' }]);
	assert.equal(bound[1]!.label.startsWith('Background'), false, 'then the scene');
	assert.deepEqual([mus[0]![4], mus[0]![5], mus[0]![50], mus[0]![51]], [1, 0.25, 0.5, 1.5], 'tone-map flag (HDR), blur, intensity and rotation');
	assert.equal(mus[0]!.length, MATERIAL_UNIFORM_FLOATS);
	// The object matrix is the inverse view-projection: times the camera's view-projection it is the identity.
	const vp = (renderer as unknown as { _viewProj: Float32Array })._viewProj;
	const id = multiplyMat4(createMat4(), vp, model!);
	assert.ok(id.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-4));

	scene.background = cube;
	assert.equal(sky.refCount, 1, 'the old background is released');
	bound.length = mus.length = 0;
	renderer.render(scene, cam, 1);
	assert.equal(bound[0]!.label, 'Background:cube');
	assert.equal(bound[0]!.materialTextures![0]!.cube, true);
	assert.equal(mus[0]![4], 0, 'sRGB backgrounds are not tone mapped');
	scene.background = sky;
	scene.backgroundMapping = 'screen';
	bound.length = 0;
	renderer.render(scene, cam, 1);
	assert.deepEqual([bound[0]!.label, bound[0]!.materialTextures![0]!.glslName], ['Background:screen', 'u_baseColorTex']);
	const screenMu = () => [...mus.findLast((u) => u.length === MATERIAL_UNIFORM_FLOATS + 8)!.subarray(MATERIAL_UNIFORM_FLOATS)].map((v) => +v.toFixed(5));
	assert.deepEqual(screenMu(), [1, 0, 0, 1, 0, 0, 0, 0], 'a screen background uploads its UV transform: none by default');
	scene.backgroundTransform = { offset: [0.5, 0.25], scale: [2, 1] };
	renderer.render(scene, cam, 1);
	assert.deepEqual(screenMu(), [2, 0, 0, 1, 0.5, 0.25, 0, 0]);
	assert.match(createBackgroundShaders('screen').wgsl, /textureSample\(baseColorTex, baseColorSampler, uvXform\(vec2f\(in\.ndc\.x, -in\.ndc\.y\) \* 0\.5 \+ 0\.5, 0u\)\)/);
	for (const mode of ['sky', 'cube'] as const) {
		const bg = createBackgroundShaders(mode);
		assert.match(bg.wgsl, /fn bgSky\(dir: vec3f\)[\s\S]*for \(var i = 0; i < 32; i\+\+\)[\s\S]*let c = bgSky\(d\)/, `${mode}: blurred over a cone of taps`);
		assert.match(bg.glslFragment, /vec3 bgSky\(vec3 dir\)[\s\S]*for \(int i = 0; i < 32; i\+\+\)[\s\S]*vec3 c = bgSky\(d\)/);
	}
	scene.background = null;
	assert.equal(sky.refCount, 1);
});

test('Double-sided back faces flip their normal and maps; mirrored meshes reverse their winding and share the shader', async () => {
	await useExtraMaps();
	const two = { ...createPhysicalMaterial({ textures: [{ slot: 'normal' }, { slot: 'bump' }, { slot: 'clearcoatNormal' }] }), doubleSided: true };
	const w = compileToWGSL(two);
	assert.match(w, /fn fs_main\(in: VSOut, @builtin\(front_facing\) ff: bool\) -> @location\(0\) vec4f \{\n  let fd = select\(-1\.0, 1\.0, ff\);/);
	assert.match(w, /let Ng = normalize\(in\.normal\) \* fd;/);
	assert.match(w, /mat\.u_normalScale \* fd, mat\.u_normalSignY\)/, 'the normal map is negated whole, not just its base normal');
	assert.match(w, /mat\.u_bumpScale \* fd;/);
	assert.match(w, /mat\.u_clearcoatNormalScale \* fd, mat\.u_normalSignY\)/);
	const g = compileToGLSL300(two).fragment;
	assert.match(g, /float fd = gl_FrontFacing \? 1\.0 : -1\.0;/);
	assert.match(g, /vec3 Ng = normalize\(v_normal\) \* fd;/);
	const one = compileToWGSL(createPhysicalMaterial({}));
	assert.match(one, /fn fs_main\(in: VSOut\) -> @location\(0\) vec4f \{\n  let fd = 1\.0;/);
	assert.ok(!compileToGLSL300(createPhysicalMaterial({})).fragment.includes('gl_FrontFacing'));
	for (const envCombine of [undefined, 'mix'] as const) {
		const unlit = { ...createUnlitMaterial({ textures: [{ slot: 'envMap' }] }), doubleSided: true, ...(envCombine ? { envCombine } : {}) };
		assert.match(compileToWGSL(unlit), /reflect\(.*normalize\(in\.normal\) \* fd\)/, `unlit${envCombine ? ' combine' : ''}: reflections off back faces too`);
		assert.match(compileToGLSL300(unlit).fragment, /reflect\(.*normalize\(v_normal\) \* fd\)/);
	}

	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	using m = registerMaterial(scene, 'M', lambertMaterial({ doubleSided: true }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const descs: PipelineDescriptor[] = [];
	for (const scale of [[1, 1, 1], [-1, 1, 1], [-1, -1, 1], [1, 1, -2]] as const) {
		const node = new SceneNode({ name: 'N', scale: [scale[0], scale[1], scale[2]], attachment: { kind: 'mesh', geometry: box.retain(), material: m.retain(), castShadow: false, receiveShadow: false } });
		scene.add(node);
		const bind = backend.bindPipeline.bind(backend);
		backend.bindPipeline = (p) => {
			if (!p.descriptor.shadowPass) descs.push(p.descriptor);
			bind(p);
		};
		renderer.render(scene, cam, 1);
		backend.bindPipeline = bind;
		node.visible = false;
	}
	assert.deepEqual(descs.map((d) => d.frontFace), [undefined, 'cw', undefined, 'cw'], 'an odd number of negative scales mirrors');
	assert.equal(new Set(descs.map((d) => d.shaderId)).size, 1, 'one shader for both windings');
});

test('Texture anisotropy reaches the backend descriptor', async () => {
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	using _t = uploadTexture(scene, renderer, 'A', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array(4), anisotropy: 8 });
	const descs = [...(backend as unknown as { _textures: Map<number, { label: string; anisotropy?: number }> })._textures.values()];
	assert.equal(descs.find((d) => d.label === 'A')!.anisotropy, 8);
	assert.equal(backend.maxAnisotropy, 16);
});

test('Three.js importer: flipY, anisotropy, object-space normal maps, combine / reflectivity / refraction, and scene.background', async () => {
	// flipY reverses the rows (row 0 is the image's top in Three.js, at v = 1).
	const rows = new Uint8Array([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4]);
	const flipped = importThreeTexture({ image: { width: 2, height: 2, data: rows }, flipY: true, anisotropy: 4 })!;
	assert.deepEqual([...flipped.data], [3, 3, 3, 3, 4, 4, 4, 4, 1, 1, 1, 1, 2, 2, 2, 2]);
	assert.equal(flipped.anisotropy, 4);
	assert.deepEqual([...rows], [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4], 'the source is not touched');
	const plain = importThreeTexture({ image: { width: 2, height: 2, data: rows }, anisotropy: 1 })!;
	assert.equal(plain.data, rows, 'without flipY the pixels are used as they are');
	assert.ok(!('anisotropy' in plain));
	const half = importThreeTexture({ image: { width: 1, height: 2, data: new Uint16Array([1, 1, 1, 1, 2, 2, 2, 2]) }, flipY: true })!;
	assert.ok(half.data instanceof Uint16Array && half.data[0] === 2);

	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	using tex = uploadTexture(scene, renderer, 'T', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array(4) });
	const resolveTexture = () => tex.retain();
	assert.equal(importThreeMaterial({ type: 'MeshStandardMaterial', normalMap: {}, normalMapType: 1 }, { resolveTexture }).normalMapType, 'object');
	assert.ok(!('normalMapType' in importThreeMaterial({ type: 'MeshStandardMaterial', normalMap: {}, normalMapType: 0 }, { resolveTexture })));
	const lam = importThreeMaterial({ type: 'MeshLambertMaterial', envMap: { mapping: 304 }, combine: 1, reflectivity: 0.3, refractionRatio: 0.8 }, { resolveTexture });
	assert.deepEqual([lam.envMapCombine, lam.envMapReflectivity, lam.envMapMode, lam.envMapRefractionRatio], ['mix', 0.3, 'refraction', 0.8]);
	const basic = importThreeMaterial({ type: 'MeshBasicMaterial', envMap: { mapping: 301 } }, { resolveTexture });
	assert.deepEqual([basic.envMapCombine, basic.envMapMode], ['multiply', undefined], 'Three.js combines with Multiply by default');
	assert.equal(importThreeMaterial({ type: 'MeshPhongMaterial', envMap: {}, combine: 2 }, { resolveTexture }).envMapCombine, 'add');
	assert.ok(!('envMapCombine' in importThreeMaterial({ type: 'MeshLambertMaterial', combine: 1 }, { resolveTexture })), 'nothing to blend without an envMap');
	assert.ok(!('envMapCombine' in importThreeMaterial({ type: 'MeshStandardMaterial', envMap: {}, combine: 1 }, { resolveTexture })), 'Standard materials light with their envMap');

	const root = (background: NonNullable<ThreeObject3DLike['background']>, extra: Partial<ThreeObject3DLike> = {}): ThreeObject3DLike => ({ position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, children: [], background, ...extra });
	{
		using s = new SceneGraph();
		importThreeScene(root({ r: 0.1, g: 0.2, b: 0.3 }), s);
		assert.deepEqual(s.background, [0.1, 0.2, 0.3]);
	}
	const px = { width: 1, height: 1, data: new Uint8Array([9, 9, 9, 255]) };
	{
		using s = new SceneGraph();
		importThreeScene(root({ image: px, mapping: 300 }, { backgroundIntensity: 2, backgroundBlurriness: 0.5, backgroundRotation: { y: 0.7 } }), s, { renderer });
		const bg = s.background as { value: TextureData; refCount: number };
		assert.equal(bg.value.format, 'rgba8unorm-srgb', 'a background image is color data');
		assert.equal(bg.refCount, 1, 'the scene holds the only reference');
		assert.deepEqual([s.backgroundMapping, s.backgroundIntensity, s.backgroundBlurriness, s.backgroundRotation], ['screen', 2, 0.5, 0.7]);
	}
	{
		using s = new SceneGraph();
		importThreeScene(root({ image: px, mapping: 303 }), s, { renderer });
		assert.equal(s.backgroundMapping, 'sky', 'an equirectangular background is a sky');
		assert.equal(s.backgroundTransform, null);
	}
	// Three.js's screen UVs have v = 0 at the bottom: a DataTexture's row 0 shows at the bottom, as in Three.js.
	const m6 = (t: TextureTransform | null) => t?.matrix?.map((v) => +(v + 0).toFixed(5));
	{
		using s = new SceneGraph();
		importThreeScene(root({ image: px }), s, { renderer });
		assert.deepEqual(m6(s.backgroundTransform), [1, 0, 0, -1, 0, 1]);
		importThreeScene(root({ image: px, offset: { x: 0.25, y: 0.5 }, repeat: { x: 2, y: 1 } }), s, { renderer });
		assert.deepEqual(m6(s.backgroundTransform), [2, 0, 0, -1, 0.25, 1.5], "Three.js's offset and repeat, then the flip");
	}
	{
		// A custom resolver returns the image as decoded (row 0 at its top): flipY flips v again, so the top shows at the top.
		using s = new SceneGraph();
		importThreeScene(root({ flipY: true }), s, { resolveTexture: () => tex.retain() });
		assert.deepEqual(m6(s.backgroundTransform), [1, 0, 0, 1, 0, 0]);
	}

	// A CubeTexture's 6 faces become one cube, ±X swapped and every face mirrored (Three.js looks them up with x negated).
	const face = (f: number) => ({ width: 2, height: 2, data: new Uint8Array([0, 1, 2, 3].flatMap((p) => [f * 10 + p, 0, 0, 255])) });
	const cubeSrc = { isCubeTexture: true, image: [0, 1, 2, 3, 4, 5].map(face), mapping: 301 };
	const cube = importThreeTexture(cubeSrc, true)!;
	assert.equal(cube.cube, true);
	assert.equal(cube.format, 'rgba8unorm-srgb');
	assert.deepEqual([...cube.data].filter((_, i) => i % 4 === 0), [11, 10, 13, 12, 1, 0, 3, 2, 21, 20, 23, 22, 31, 30, 33, 32, 41, 40, 43, 42, 51, 50, 53, 52]);
	assert.equal(importThreeTexture({ isCubeTexture: true, image: [face(0)] }), null, 'a cube needs 6 faces');
	assert.equal(importThreeTexture({ isCubeTexture: true, image: [0, 1, 2, 3, 4, 5].map((f) => (f === 3 ? { width: 1, height: 1, data: new Uint8Array(4) } : face(f))) }), null, 'of one size');
	{
		using s = new SceneGraph();
		importThreeScene(root(cubeSrc), s, { renderer });
		assert.deepEqual([(s.background as { value: TextureData }).value.cube, s.backgroundMapping, s.backgroundTransform], [true, 'sky', null], 'a cube background is a sky');
		using s2 = new SceneGraph();
		importThreeScene(root({ isCubeTexture: true, image: cubeSrc.image }), s2, { renderer });
		assert.deepEqual([s2.backgroundMapping, s2.backgroundTransform], ['sky', null], 'even without a mapping');
	}
	const envCube = importThreeMaterial({ type: 'MeshStandardMaterial', envMap: cubeSrc }, { resolveTexture: (t) => uploadTexture(scene, renderer, 'C', importThreeTexture(t, true)!) });
	assert.equal(envCube.envMapTexture!.value.cube, true);
	assert.equal(envCube.textureTransforms?.envMap, undefined);

	// flipY from a custom resolver becomes a v flip of the texture's UVs, unless importThreeTexture already reversed the rows.
	const flipMap = { flipY: true, image: { width: 1, height: 2, data: new Uint8Array(8) } };
	assert.deepEqual(importThreeMaterial({ type: 'MeshBasicMaterial', map: flipMap }, { resolveTexture }).textureTransforms?.baseColor, { offset: [0, 1], scale: [1, -1] });
	const viaImport = importThreeMaterial({ type: 'MeshBasicMaterial', map: flipMap }, { resolveTexture: (t) => uploadTexture(scene, renderer, 'F', importThreeTexture(t)!) });
	assert.equal(viaImport.textureTransforms?.baseColor, undefined, 'not flipped twice');
});

test('Three.js UV transforms: unrotated ones stay offset and scale, rotated ones become matrices with their own uniform slots', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	using tex = uploadTexture(scene, renderer, 'T', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([255, 255, 255, 255]) });
	const resolveTexture = () => tex.retain();
	const plain = importThreeMaterial({ type: 'MeshBasicMaterial', map: { offset: { x: 0.5, y: 0 }, repeat: { x: 2, y: 3 } } }, { resolveTexture });
	assert.deepEqual(plain.textureTransforms?.baseColor, { offset: [0.5, 0], scale: [2, 3] }, 'no rotation: the glTF form');
	// Two rotated maps on one material: two different matrices, each uploaded in its own slot.
	const two = importThreeMaterial({ type: 'MeshBasicMaterial', map: { rotation: 0.3 }, alphaMap: { rotation: 0.6, center: { x: 0.4, y: 0 } } }, { resolveTexture });
	const mA = two.textureTransforms?.baseColor?.matrix, mB = two.textureTransforms?.alpha?.matrix;
	assert.ok(mA && mB);
	using m = registerMaterial(scene, 'Two', two);
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	scene.add(new SceneNode({ name: 'B', attachment: { kind: 'mesh', geometry: box.retain(), material: m.retain(), castShadow: false, receiveShadow: false } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	renderer.render(scene, cam, 1);
	const mu = (renderer.backend as HeadlessMockBackend).lastMaterialUniforms!;
	const slots = [0, 1].map((k) => [...mu.subarray(MATERIAL_UNIFORM_FLOATS + k * 8, MATERIAL_UNIFORM_FLOATS + k * 8 + 6)]);
	const near = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < 1e-6);
	assert.ok((near(slots[0]!, mA!) && near(slots[1]!, mB!)) || (near(slots[0]!, mB!) && near(slots[1]!, mA!)), `two matrices, two slots: ${JSON.stringify(slots)}`);
});

test('Toon gradientTexture, TEXCOORD_2 and TEXCOORD_3, and the Three.js gradientMap, specularIntensityMap, specularColorMap and uv1-uv3 imports', async () => {
	// The gradient replaces toonSteps quantization; models without the slot ignore it.
	assert.match(compileToWGSL(createToonMaterial()), /let band = floor\(max\(dot\(N, L\), 0\.0\) \* atten \* steps \+ 0\.5\) \/ steps;/);
	const g = createToonMaterial({ textures: [{ slot: 'gradient' }] });
	const w = compileToWGSL(g);
	const gl = compileToGLSL300(g);
	assert.match(w, /@group\(1\) @binding\(49\) var gradientTex: texture_2d<f32>;/);
	assert.match(w, /let band = textureSampleLevel\(gradientTex, gradientSampler, vec2f\(dot\(N, L\) \* 0\.5 \+ 0\.5, 0\.5\), 0\.0\)\.r \* atten;/);
	assert.ok(!w.includes('* steps + 0.5'));
	assert.match(gl.fragment, /uniform sampler2D u_gradientTex;/);
	assert.match(gl.fragment, /float band = textureLod\(u_gradientTex, vec2\(dot\(N, L\) \* 0\.5 \+ 0\.5, 0\.5\), 0\.0\)\.r \* atten;/);
	assert.ok(!compileToWGSL(createLambertMaterial({ textures: [{ slot: 'gradient' }] })).includes('gradientTex'));
	assert.equal(materialTextureKey('gradient'), 'gradientTexture');

	// Renderer: the toon material binds its gradient in slot 24; a mesh without TEXCOORD_2 reads zeros.
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const ramp: TextureData = { width: 3, height: 1, format: 'rgba8unorm', data: new Uint8Array([40, 0, 0, 255, 120, 0, 0, 255, 255, 0, 0, 255]), magFilter: 'nearest', minFilter: 'nearest', generateMipmaps: false };
	using rampTex = uploadTexture(scene, renderer, 'Ramp', ramp);
	using white = uploadTexture(scene, renderer, 'White', { ...ramp, width: 1, data: new Uint8Array([255, 255, 255, 255]) });
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const vc = createBoxGeometry(1).positions.length / 3;
	using box23 = uploadGeometry(scene, renderer, 'Box23', { ...createBoxGeometry(1), uvs2: new Float32Array(vc * 2), uvs3: new Float32Array(vc * 2) });
	using toon = registerMaterial(scene, 'Toon', toonMaterial({ gradientTexture: rampTex.retain(), baseColorTexture: white.retain(), textureTransforms: { baseColor: { texCoord: 2 } } }));
	scene.add(new SceneNode({ name: 'NoUV2', attachment: { kind: 'mesh', geometry: box.retain(), material: toon.retain(), castShadow: false, receiveShadow: false } }));
	scene.add(new SceneNode({ name: 'WithUV2', attachment: { kind: 'mesh', geometry: box23.retain(), material: toon.retain(), castShadow: false, receiveShadow: false } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const binds: (readonly unknown[])[] = [];
	const bindGeometry = backend.bindGeometry.bind(backend);
	backend.bindGeometry = (...args: Parameters<typeof bindGeometry>) => {
		binds.push(args);
		bindGeometry(...args);
	};
	renderer.render(scene, cam, 1);
	const internals = backend as unknown as { _pipelines: Map<number, PipelineDescriptor>; _buffers: Map<number, { label: string }> };
	const label = (b: unknown) => (b as { descriptor: { label: string } } | null)?.descriptor.label;
	// Arguments 4, 5, 6 are the TEXCOORD_1, _2, _3 buffers.
	assert.deepEqual(
		binds.map((b) => [label(b[4]), label(b[5]), label(b[6])]).sort(),
		[[undefined, 'Box23:uv2', 'Box23:uv3'], [undefined, 'ather3d:zeroUV', undefined]],
		'the mesh without TEXCOORD_2 gets the zero buffer in the TEXCOORD_2 position',
	);
	const pipe = [...internals._pipelines.values()].find((p) => p.materialTextures?.some((t) => t.slot === 24));
	assert.ok(pipe, 'the toon pipeline declares the gradient slot (24)');
	assert.equal(pipe!.uvSets, 0b100, 'and reads TEXCOORD_2 only');
	const labels = [...internals._buffers.values()].map((b) => b.label);
	assert.ok(labels.includes('Box23:uv2') && labels.includes('Box23:uv3'), 'uvs2 and uvs3 upload as their own vertex buffers');
	assert.equal(labels.filter((l) => l === 'ather3d:zeroUV').length, 1, 'one zero buffer for the mesh without TEXCOORD_2');

	// Importer: physical specular maps, toon gradient, UV channels 2 and 3, and Three.js uv1-uv3.
	const made = new Map<object, { srgb: boolean; h: ReturnType<typeof scene.registry.create<TextureData>> }>();
	const resolveTexture = (t: object, srgb: boolean) => {
		const h = scene.registry.create('t', ramp, 0, () => {});
		made.set(t, { srgb, h });
		return h;
	};
	const tex = (extra: Record<string, unknown> = {}) => ({ image: { data: new Uint8Array(4), width: 1, height: 1 }, ...extra });
	const [intensity, color, phongSpec, gradient, uv2Map, uv3Map] = [tex(), tex(), tex(), tex(), tex({ channel: 2 }), tex({ channel: 3 })];
	const phys = importThreeMaterial({ type: 'MeshPhysicalMaterial', specularIntensityMap: intensity, specularColorMap: color, specularMap: phongSpec, map: uv2Map, emissiveMap: uv3Map }, { resolveTexture });
	assert.equal(phys.specularTexture, made.get(intensity)!.h, 'specularIntensityMap → specularTexture (A channel)');
	assert.equal(made.get(intensity)!.srgb, false);
	assert.equal(phys.specularColorTexture, made.get(color)!.h, 'specularColorMap → specularColorTexture');
	assert.equal(made.get(color)!.srgb, true);
	assert.ok(!made.has(phongSpec), 'a physical material ignores the Phong specularMap');
	assert.deepEqual(phys.textureTransforms, { baseColor: { texCoord: 2 }, emissive: { texCoord: 3 } });
	made.clear();
	const phong = importThreeMaterial({ type: 'MeshPhongMaterial', specularMap: phongSpec, specularIntensityMap: intensity, specularColorMap: color }, { resolveTexture });
	assert.equal(phong.specularTexture, made.get(phongSpec)!.h);
	assert.equal(phong.specularColorTexture, undefined);
	assert.ok(!made.has(intensity) && !made.has(color), 'Phong ignores the physical specular maps');
	const toonImported = importThreeMaterial({ type: 'MeshToonMaterial', gradientMap: gradient }, { resolveTexture });
	assert.equal(toonImported.gradientTexture, made.get(gradient)!.h);
	assert.equal(made.get(gradient)!.srgb, false, 'the gradient is linear data');
	assert.equal(importThreeMaterial({ type: 'MeshStandardMaterial', gradientMap: gradient }, { resolveTexture }).gradientTexture, undefined);

	const attr = (v: number) => ({ array: new Float32Array([v, v, v, v, v, v]), itemSize: 2 });
	const tri = { position: { array: new Float32Array(9), itemSize: 3 }, normal: { array: new Float32Array(9), itemSize: 3 } };
	const all = importThreeGeometry({ attributes: { ...tri, uv: attr(0), uv1: attr(1), uv2: attr(2), uv3: attr(3) } });
	assert.deepEqual([all.uvs1![0], all.uvs2![0], all.uvs3![0]], [1, 2, 3]);
	const legacy = importThreeGeometry({ attributes: { ...tri, uv: attr(0), uv2: attr(2) } });
	assert.equal(legacy.uvs1![0], 2, 'pre-r151 uv2 (no uv1) is the second UV set');
	assert.equal(legacy.uvs2, undefined);
});

test('Matcap: view-space normal lookup, gray ramp fallback, normal and bump maps, camera basis in the frame block, and the MeshMatcapMaterial import', async () => {
	await useExtraMaps();
	const g = createMatcapMaterial({ textures: [{ slot: 'matcap' }, { slot: 'normal' }, { slot: 'bump' }, { slot: 'occlusion' }, { slot: 'lightMap' }, { slot: 'envMap' }] });
	const w = compileToWGSL(g);
	const gl = compileToGLSL300(g);
	assert.match(w, /cameraRight: vec4f,\n  cameraUp: vec4f,\n  probe: array<vec4f, 9>,\n  viewport: vec4f,\n  lightTable: vec4f,(\n  fx: array<vec4f, 9>,)?\n\}/, 'frame struct ends with camera basis, probe, viewport (and the effects\' values once one is installed)');
	assert.match(w, /@group\(1\) @binding\(51\) var matcapTex: texture_2d<f32>;/);
	assert.match(w, /let camB = cross\(camR, camU\);/);
	assert.match(w, /let mx = normalize\(vec3f\(Vc\.z, 0\.0, -Vc\.x\)\);\n  let my = cross\(Vc, mx\);/);
	assert.match(w, /let mcUV = vec2f\(dot\(mx, Nc\), dot\(my, Nc\)\) \* 0\.495 \+ 0\.5;/);
	assert.match(w, /textureSample\(matcapTex, matcapSampler, vec2f\(mcUV\.x, 1\.0 - mcUV\.y\)\)\.rgb/);
	assert.match(w, /let hdr = albedo\.rgb \* mcColor \+ emissive;/);
	assert.match(w, /perturbNormal\(/, 'normal maps apply');
	assert.match(w, /perturbBump\(/, 'bump maps apply');
	for (const absent of ['occlusionTex', 'lightMapTex', 'envMapTex', 'lightSample(li', 'shadowFactor']) assert.ok(!w.includes(absent), absent);
	assert.match(gl.fragment, /uniform vec4 u_cameraRight;\nuniform vec4 u_cameraUp;/);
	assert.match(gl.fragment, /vec2 mcUV = vec2\(dot\(mx, Nc\), dot\(my, Nc\)\) \* 0\.495 \+ 0\.5;/);
	assert.match(gl.fragment, /texture\(u_matcapTex, vec2\(mcUV\.x, 1\.0 - mcUV\.y\)\)\.rgb/);
	assert.match(gl.fragment, /vec3 hdr = albedo\.rgb \* mcColor \+ emissive;/);
	assert.match(gl.fragment, /perturbNormal\(/);
	const plain = compileToWGSL(createMatcapMaterial());
	assert.match(plain, /let mcColor = vec3f\(mix\(0\.2, 0\.8, mcUV\.y\)\);/, 'without a matcap image: a gray ramp, as in Three.js');
	assert.match(compileToGLSL300(createMatcapMaterial()).fragment, /vec3 mcColor = vec3\(mix\(0\.2, 0\.8, mcUV\.y\)\);/);
	assert.ok(!compileToWGSL(createUnlitMaterial({ textures: [{ slot: 'normal' }, { slot: 'matcap' }] })).includes('perturbNormal'), 'unlit still skips normal maps');

	assert.deepEqual([FRAME_LAYOUT.cameraRight, FRAME_LAYOUT.cameraUp, FRAME_LAYOUT.probe, FRAME_LAYOUT.viewport, FRAME_LAYOUT.lightTable, FRAME_LAYOUT.size], [52, 56, 60, 96, 100, 140]);
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const m = matcapMaterial();
	assert.equal(m.shading, 'matcap');
	assert.equal(m.receiveShadows, false);
	scene.add(new SceneNode({ name: 'M', attachment: { kind: 'mesh', geometry: box.retain(), material: registerMaterial(scene, 'M', m), castShadow: false, receiveShadow: true } }));
	// A camera scaled by 3 and turned 90° about Y: right = -Z, up = +Y, both unit length.
	const cam = new SceneNode({ name: 'Cam', position: [5, 0, 0], scale: [3, 3, 3], quaternion: quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], Math.PI / 2), attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	renderer.render(scene, cam, 1);
	const fu = backend.lastFrameUniforms!;
	const near = (a: ArrayLike<number>, b: number[]) => b.every((v, i) => Math.abs(a[i]! - v) < 1e-6);
	assert.ok(near(fu.subarray(52, 56), [0, 0, -1, 0]), `camera right ${[...fu.subarray(52, 56)]}`);
	assert.ok(near(fu.subarray(56, 60), [0, 1, 0, 0]), `camera up ${[...fu.subarray(56, 60)]}`);

	const made = new Map<object, boolean>();
	const resolveTexture = (t: object, srgb: boolean) => {
		made.set(t, srgb);
		return scene.registry.create('t', { width: 1, height: 1, format: 'rgba8unorm' as const, data: new Uint8Array(4) }, 0, () => {});
	};
	const img = { image: { data: new Uint8Array(4), width: 1, height: 1 } };
	const imported = importThreeMaterial({ type: 'MeshMatcapMaterial', matcap: img, normalMap: img }, { resolveTexture });
	assert.equal(imported.shading, 'matcap');
	assert.ok(imported.matcapTexture && imported.normalTexture);
	made.clear();
	importThreeMaterial({ type: 'MeshMatcapMaterial', matcap: img }, { resolveTexture });
	assert.equal(made.get(img), true, 'matcap images are sRGB');
	assert.equal(importThreeMaterial({ type: 'MeshStandardMaterial', matcap: img }, { resolveTexture }).matcapTexture, undefined);
});

test('Cube environments: prefilterEnvironment (GGX levels, SH9 irradiance, CPU and GPU paths), cube upload, cube env shaders, and decodeRGBE', async () => {
	await useExtraMaps();
	// Equirect with an exact answer: radiance 1 above the horizon, 0 below.
	const sky = (w: number, f: (y: number, x: number) => [number, number, number]): TextureData => {
		const h = w / 2, d = new Float32Array(w * h * 4);
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([...f(Math.cos(((y + 0.5) / h) * Math.PI), (x + 0.5) / w), 1], (y * w + x) * 4);
		return { width: w, height: h, format: 'rgba16float', data: d };
	};
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const levelsOf = (t: TextureData) => [t.data as Float32Array, ...(t.mipmaps as Float32Array[])];
	// Texel at (cx, cy) ∈ [-1, 1] of a face, red channel.
	const red = (lvl: Float32Array, w: number, face: number, cx = 0, cy = 0) => lvl[((face * w + Math.min(Math.floor(((cy + 1) / 2) * w), w - 1)) * w + Math.min(Math.floor(((cx + 1) / 2) * w), w - 1)) * 4]!;

	// The GL / WebGPU cube-face table, written out here independently of the engine's.
	const GL_FACES: ((s: number, t: number) => [number, number, number])[] = [
		(s, t) => [1, -t, -s], (s, t) => [-1, -t, s], (s, t) => [s, 1, t], (s, t) => [s, -1, -t], (s, t) => [s, -t, 1], (s, t) => [-s, -t, -1],
	];

	using flat = prefilterEnvironment(scene, renderer, 'Flat', sky(256, () => [0.7, 0.7, 0.7]));
	assert.equal(flat.value.width, 64, 'a 256-wide equirect gives a 64 cube on the CPU path');
	assert.ok(flat.value.cube && flat.value.format === 'rgba16float');
	const fl = levelsOf(flat.value);
	assert.deepEqual(fl.map((l) => l.length), [64, 32, 16, 8, 4, 2, 1].map((w) => w * w * 24), 'a full chain of 6-face levels down to 1×1');
	assert.ok(fl.every((l) => l.every((v, i) => Math.abs(v - (i % 4 === 3 ? 1 : 0.7)) < 2e-3)), 'a constant environment stays constant at every level');

	using half = prefilterEnvironment(scene, renderer, 'Half', sky(256, (y) => (y > 0 ? [1, 1, 1] : [0, 0, 0])));
	const hl = levelsOf(half.value);
	// Irradiance ÷ π under a lit upper hemisphere is (1 + cos θ) / 2 for a normal θ from straight up.
	for (const lvl of [3, 4, 5, 6]) {
		const w = 64 >> lvl;
		const c = (w > 1 ? 1 / w : 0); // texel center nearest the face center
		assert.ok(Math.abs(red(hl[lvl]!, w, 2, c, c) - (1 + Math.cos(Math.atan(Math.SQRT2 * c))) / 2) < 0.02, `L${lvl} irradiance, up`);
		assert.ok(Math.abs(red(hl[lvl]!, w, 0, c, c) - (1 - Math.sin(Math.atan(c / Math.hypot(1, c)))) / 2) < 0.03, `L${lvl} irradiance, sideways`);
		assert.ok(Math.abs(red(hl[lvl]!, w, 3, c, c) - (1 - Math.cos(Math.atan(Math.SQRT2 * c))) / 2) < 0.03, `L${lvl} irradiance, down`);
	}
	assert.ok(red(hl[0]!, 64, 2) === 1 && red(hl[0]!, 64, 3) === 0, 'level 0 is the radiance');
	// GGX levels: roughness 0.5 then 1; looking up, more of the dark half leaks in as roughness grows.
	const up1 = red(hl[1]!, 32, 2), up2 = red(hl[2]!, 16, 2);
	assert.ok(up1 < 1 && up1 > 0.95 && up2 < up1 && up2 > 0.85, `GGX: ${up1}, ${up2}`);

	// The GGX lobe is symmetric about every normal: under radiance b + a·ω (linear in the direction ω), each
	// texel must read b + m·(a·n), with one m per roughness, at oblique normals as much as at face centers.
	const A = [0.15, 0.25, -0.1], B = 0.5;
	using linEnv = prefilterEnvironment(scene, renderer, 'Linear', sky(256, (y, u) => {
		const r = Math.sqrt(Math.max(1 - y * y, 0)), ph = (u - 0.5) * 2 * Math.PI;
		const v = B + A[0]! * r * Math.cos(ph) + A[1]! * y + A[2]! * r * Math.sin(ph);
		return [v, v, v];
	}));
	// Level 1 (roughness 0.5): rougher levels sample the 1×1 and 2×2 mips, which don't keep a linear sky linear.
	for (const lvl of [1]) {
		const w = 64 >> lvl, data = levelsOf(linEnv.value)[lvl]!;
		const an: number[] = [], got: number[] = [];
		for (let f = 0; f < 6; f++) {
			for (const [x, y] of [[1, 2], [w - 3, 5], [7, w - 2], [w / 2, w / 2]] as const) {
				const [dx, dy, dz] = GL_FACES[f]!(((x + 0.5) / w) * 2 - 1, ((y + 0.5) / w) * 2 - 1);
				const len = Math.hypot(dx, dy, dz);
				an.push((A[0]! * dx + A[1]! * dy + A[2]! * dz) / len);
				got.push(data[((f * w + y) * w + x) * 4]!);
			}
		}
		// Least-squares m for got - B = m·an, then the worst residual (about 0.005 from discretization; a skewed
		// or non-unit tangent frame gives 0.01 or more).
		const m = an.reduce((t, v, i) => t + v * (got[i]! - B), 0) / an.reduce((t, v) => t + v * v, 0);
		const worst = Math.max(...got.map((g, i) => Math.abs(g - B - m * an[i]!)));
		assert.ok(m > 0.5 && m < 1 && worst < 0.007, `GGX level ${lvl} is symmetric about every normal (m ${m.toFixed(3)}, worst ${worst.toFixed(4)})`);
	}

	// Orientation: u < 0.5 (atan2(z, x) < 0, the -Z side) red, the rest blue; +X / -X sit on the seam.
	using rb = prefilterEnvironment(scene, renderer, 'RB', sky(256, (_y, u) => (u < 0.5 ? [1, 0, 0] : [0, 0, 1])));
	const rb0 = rb.value.data as Float32Array;
	const px = (face: number) => [...rb0.subarray(((face * 64 + 32) * 64 + 32) * 4, ((face * 64 + 32) * 64 + 32) * 4 + 3)];
	assert.deepEqual(px(5), [1, 0, 0], '-Z face center is red');
	assert.deepEqual(px(4), [0, 0, 1], '+Z face center is blue');

	// A cube source: face colors carry over, and sRGB bytes decode to linear.
	const faceBytes = new Uint8Array(6 * 64 * 64 * 4);
	for (let f = 0; f < 6; f++) for (let i = 0; i < 64 * 64; i++) faceBytes.set([f * 40, 255 - f * 40, 188, 255], (f * 64 * 64 + i) * 4);
	using fromCube = prefilterEnvironment(scene, renderer, 'FromCube', { width: 64, height: 64, format: 'rgba8unorm-srgb', data: faceBytes, cube: true });
	const fc0 = fromCube.value.data as Float32Array;
	const lin = (v: number) => ((v / 255 + 0.055) / 1.055) ** 2.4;
	for (let f = 0; f < 6; f++) assert.ok(Math.abs(fc0[((f * 64 + 10) * 64 + 50) * 4 + 1]! - lin(255 - f * 40)) < 1e-3, `cube face ${f}`);
	assert.throws(() => prefilterEnvironment(scene, renderer, 'Bad', sky(256, () => [1, 1, 1]), { size: 48 }), /power of two from 32 to 1024/);

	// Every face points the right way: a sky that encodes its own direction (red = u, green = y) must come back,
	// texel by texel, as the direction the GL / WebGPU cube-face table gives (written out here independently).
	using dirSky = prefilterEnvironment(scene, renderer, 'DirSky', sky(512, (y, u) => [u, (y + 1) / 2, 0]), { size: 32 });
	const ds = dirSky.value.data as Float32Array;
	let worst = 0;
	for (let f = 0; f < 6; f++) {
		for (const [x, y] of [[4, 9], [27, 6], [13, 25], [22, 21]] as const) {
			const [dx, dy, dz] = GL_FACES[f]!(((x + 0.5) / 32) * 2 - 1, ((y + 0.5) / 32) * 2 - 1);
			const len = Math.hypot(dx, dy, dz), u = Math.atan2(dz, dx) / (2 * Math.PI) + 0.5;
			if (u < 0.03 || u > 0.97) continue; // the u seam wraps
			const o = ((f * 32 + y) * 32 + x) * 4;
			worst = Math.max(worst, Math.abs(ds[o]! - u), Math.abs(ds[o + 1]! - (dy / len + 1) / 2));
		}
	}
	assert.ok(worst < 0.01, `every face's texels point where the cube-face table says (worst error ${worst})`);
	// A cube source of the result's size comes back unchanged, face by face (each texel encodes x, y and its face).
	const ident = new Float32Array(6 * 32 * 32 * 4);
	for (let f = 0; f < 6; f++) for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) ident.set([x / 32, y / 32, f / 6, 1], ((f * 32 + y) * 32 + x) * 4);
	using identEnv = prefilterEnvironment(scene, renderer, 'Ident', { width: 32, height: 32, format: 'rgba16float', data: ident, cube: true }, { size: 32 });
	assert.equal(identEnv.value.width, 32);
	assert.ok((identEnv.value.data as Float32Array).every((v, i) => Math.abs(v - ident[i]!) < 1e-5), 'a same-size cube source is copied texel for texel');
	// Order-2 harmonics: radiance y² has irradiance ÷ π of exactly 1/2 straight up and 1/4 sideways (its
	// average, 1/3, everywhere if the order-2 terms were lost).
	using ySq = prefilterEnvironment(scene, renderer, 'YSq', sky(256, (y) => [y * y, y * y, y * y]));
	const yq = levelsOf(ySq.value)[6]!;
	assert.ok(Math.abs(yq[2 * 4]! - 0.5) < 0.01 && Math.abs(yq[3 * 4]! - 0.5) < 0.01 && Math.abs(yq[0]! - 0.25) < 0.01 && Math.abs(yq[4 * 4]! - 0.25) < 0.01, `y² irradiance: ${[0, 2, 3, 4].map((f) => yq[f * 4])}`);
	// Cube textures count all six faces against the GPU-memory budget.
	{
		const before = renderer.backend.allocatedBytes;
		const t = renderer.backend.createTexture({ label: 'CubeBytes', width: 16, height: 16, format: 'rgba8unorm', usage: 'sampled', cube: true });
		assert.equal(renderer.backend.allocatedBytes - before, 6 * 16 * 16 * 4, 'a cube allocates six faces');
		renderer.backend.destroyTexture(t);
		assert.equal(renderer.backend.allocatedBytes, before);
	}

	// GPU path (WebGPU on a mock device): radiance cube up, one pass per face and level into a cube render target.
	const created: Record<string, unknown>[] = [];
	const views: (Record<string, unknown> | undefined)[] = [];
	const writes: { mipLevel?: number; size: Record<string, number> }[] = [];
	const attachments: unknown[] = [];
	const mockDevice: GPUDeviceLike = {
		queue: { writeBuffer() {}, writeTexture: (dst: { mipLevel?: number }, _d: unknown, _l: unknown, size: Record<string, number>) => void writes.push({ ...dst, size }), submit() {} } as never,
		createBuffer: () => ({ destroy() {} }),
		createTexture: (d) => {
			created.push(d);
			return { createView: (v?: Record<string, unknown>) => (views.push(v), { label: d['label'], v }), destroy() {} };
		},
		createSampler: () => ({}),
		createShaderModule: () => ({}),
		createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
		createBindGroup: () => ({}),
		createCommandEncoder: () => ({
			beginRenderPass: (desc) => {
				attachments.push((desc['colorAttachments'] as { view: unknown }[])[0]?.view);
				return { setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, setViewport() {}, drawIndexed() {}, end() {} };
			},
			finish: () => ({}),
		}),
	};
	const gpu = new WebGPUBackend({ width: 64, height: 64 } as unknown as HTMLCanvasElement, { device: mockDevice, context: { configure() {}, getCurrentTexture: () => ({ createView: () => ({}), destroy() {} }) } });
	using gpuRenderer = new Renderer({ backend: gpu });
	await gpuRenderer.init();
	created.length = views.length = writes.length = 0;
	using gpuEnv = prefilterEnvironment(scene, gpuRenderer, 'GpuEnv', sky(512, (y) => (y > 0 ? [1, 1, 1] : [0, 0, 0])));
	const radianceTex = created.find((d) => d['label'] === 'GpuEnv:radiance')!;
	const outTex = created.find((d) => d['label'] === 'GpuEnv')!;
	assert.deepEqual([radianceTex['size'], radianceTex['mipLevelCount']], [{ width: 128, height: 128, depthOrArrayLayers: 6 }, 8]);
	assert.deepEqual([outTex['size'], outTex['mipLevelCount'], outTex['format']], [{ width: 128, height: 128, depthOrArrayLayers: 6 }, 8, 'rgba16float']);
	assert.deepEqual(writes.map((w) => [w.mipLevel, w.size['width'], w.size['depthOrArrayLayers']]), [0, 1, 2, 3, 4, 5, 6, 7].map((l) => [l, 128 >> l, 6]), 'each radiance level uploads its 6 faces at once');
	assert.ok(views.filter((v) => v?.['dimension'] === 'cube').length >= 2, 'both cubes get a cube view');
	const faceViews = attachments.map((a) => (a as { v?: Record<string, unknown> }).v);
	assert.equal(faceViews.length, 48, '8 levels × 6 faces');
	assert.deepEqual(faceViews[13], { dimension: '2d', baseArrayLayer: 1, arrayLayerCount: 1, baseMipLevel: 2, mipLevelCount: 1 });
	const fu = gpu.lastFrameUniforms!;
	assert.deepEqual([...fu.subarray(FRAME_LAYOUT.shadowParams, FRAME_LAYOUT.shadowParams + 4)], [5, -1, 128, 1], 'the last pass: face 5, irradiance, 1×1');
	// Half-lit sky: constant 0.5 and y term 0.5 (so 1 straight up, 0 straight down); x and z terms 0.
	const shAt = (j: number) => fu[FRAME_LAYOUT.probe + j * 4]!;
	assert.ok(Math.abs(shAt(0) - 0.5) < 0.01 && Math.abs(shAt(1) - 0.5) < 0.01 && Math.abs(shAt(2)) < 0.01 && Math.abs(shAt(3)) < 0.01, `SH ${[0, 1, 2, 3].map(shAt)}`);
	const internals = gpu as unknown as { _shaders: Map<number, ShaderDescriptor> };
	const prefilter = [...internals._shaders.values()].find((d) => d.label === 'ather3d:prefilter')!;
	assert.match(prefilter.wgsl, /var shadowMap: texture_cube<f32>;/);
	assert.match(prefilter.glslFragment, /uniform samplerCube u_shadowMap;/);
	assert.ok(gpuEnv.value.cube && gpuEnv.value.width === 128);
	assert.ok(![...(gpu as unknown as { _textures: Map<number, { label: string }> })._textures.values()].some((t) => t.label === 'GpuEnv:radiance'), 'the radiance cube is freed');

	// Cube env shaders, and the renderer binding a cube environment.
	const g = createStandardPBRMaterial({ textures: [{ slot: 'envMap', cube: true }] });
	const w = compileToWGSL(g), gl = compileToGLSL300(g);
	assert.match(w, /var envMapTex: texture_cube<f32>;/);
	assert.match(w, /return vec3f\(d\.x \* c - d\.z \* s, d\.y, d\.x \* s \+ d\.z \* c\);/);
	assert.match(w, /envDir\(dir\), clamp\(rough, 0\.0, 1\.0\) \* max\(f32\(max\(textureNumLevels\(envMapTex\), 1u\) - 1u\) - 4\.0, 0\.0\)\)/);
	assert.match(w, /envDir\(n\), max\(f32\(max\(textureNumLevels\(envMapTex\), 1u\) - 1u\) - 3\.0, 0\.0\)\)/);
	assert.match(w, /let envDiff = envDiffuse\(N\)/);
	assert.match(gl.fragment, /uniform samplerCube u_envMapTex;/);
	assert.match(gl.fragment, /textureLod\(u_envMapTex, envDir\(dir\), clamp\(rough, 0\.0, 1\.0\) \* max\(envMaxMip\(\) - 4\.0, 0\.0\)\)/);
	assert.match(gl.fragment, /textureLod\(u_envMapTex, envDir\(n\), max\(envMaxMip\(\) - 3\.0, 0\.0\)\)/);
	assert.ok(!compileToWGSL(createStandardPBRMaterial({ textures: [{ slot: 'baseColor', cube: true }] })).includes('textureSample(baseColorTex'), 'the built-in models never sample a cube base color');

	const backend = renderer.backend as HeadlessMockBackend;
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	using m = registerMaterial(scene, 'M', pbrMaterial({ baseColorTexture: half.retain() }));
	scene.environment = half;
	scene.add(new SceneNode({ name: 'B', attachment: { kind: 'mesh', geometry: box.retain(), material: m.retain(), castShadow: false, receiveShadow: false } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	renderer.render(scene, cam, 1);
	const pipes = [...(backend as unknown as { _pipelines: Map<number, PipelineDescriptor> })._pipelines.values()];
	const slots = pipes.at(-1)!.materialTextures!;
	assert.deepEqual(slots, [{ slot: 23, glslName: 'u_envMapTex', fallback: 'white', cube: true }], 'the cube binds as the environment, and is skipped as a base color');
	scene.environment = null;

	// decodeRGBE: one flat scanline, one run-length-encoded one.
	const head = new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 8\n');
	const flatRow = Array.from({ length: 8 }, (_, x) => [128, 64, 32 + x, 129]).flat();
	const rle = [2, 2, 0, 8, 128 + 8, 192, 128 + 4, 0, 4, 1, 2, 3, 4, 128 + 8, 16, 128 + 8, 130];
	const hdr = decodeRGBE(new Uint8Array([...head, ...flatRow, ...rle]));
	assert.deepEqual([hdr.width, hdr.height, hdr.format], [8, 2, 'rgba16float']);
	assert.deepEqual([...hdr.data.subarray(0, 8)], [1, 0.5, 0.25, 1, 1, 0.5, 32 / 128 + 1 / 128, 1], 'e = 129: m / 128');
	assert.deepEqual([...hdr.data.subarray(32, 36)], [192 / 64, 0, 16 / 64, 1], 'e = 130: m / 64');
	assert.deepEqual([...hdr.data.subarray(52, 56)], [3, 2 / 64, 0.25, 1], "x = 5 takes the literal run's second value");
	assert.throws(() => decodeRGBE(new TextEncoder().encode('P6\n')), /not a Radiance/);
	assert.throws(() => decodeRGBE(new TextEncoder().encode('#?RADIANCE\n\n+Y 2 Z 8\n')), /resolution line/);
	assert.throws(() => decodeRGBE(new Uint8Array([...head, ...flatRow.slice(0, 20)])), /ends early/);

	// Every orientation of a 3 × 2 image whose pixel (x, y from the top-left) has mantissas (x, y, 7) at e = 136 (×1).
	const pixel = (x: number, y: number): number[] => [x, y, 7, 136];
	const layouts: Array<[string, (i: number, j: number) => [number, number], number, number]> = [
		['-Y 2 +X 3', (i, j) => [j, i], 2, 3],
		['-Y 2 -X 3', (i, j) => [2 - j, i], 2, 3],
		['+Y 2 +X 3', (i, j) => [j, 1 - i], 2, 3],
		['+Y 2 -X 3', (i, j) => [2 - j, 1 - i], 2, 3],
		['+X 3 -Y 2', (i, j) => [i, j], 3, 2],
		['+X 3 +Y 2', (i, j) => [i, 1 - j], 3, 2],
		['-X 3 -Y 2', (i, j) => [2 - i, j], 3, 2],
		['-X 3 +Y 2', (i, j) => [2 - i, 1 - j], 3, 2],
	];
	for (const [res, at, n1, n2] of layouts) {
		const body = Array.from({ length: n1 * n2 }, (_, k) => pixel(...at(Math.floor(k / n2), k % n2))).flat();
		const img = decodeRGBE(new Uint8Array([...new TextEncoder().encode(`#?RADIANCE\n\n${res}\n`), ...body]));
		assert.deepEqual([img.width, img.height], [3, 2], res);
		const got = Array.from({ length: 6 }, (_, k) => [img.data[k * 4]!, img.data[k * 4 + 1]!]);
		assert.deepEqual(got, [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]], `${res}: row 0 at the top, x to the right`);
	}
	// Old-style runs: (1, 1, 1, n) repeats the pixel before n times; a run right after a run counts in 256s.
	const oldRuns = decodeRGBE(new Uint8Array([...new TextEncoder().encode('#?RADIANCE\n\n-Y 1 +X 301\n'), 5, 6, 7, 136, 1, 1, 1, 43, 1, 1, 1, 1, 9, 9, 9, 136]));
	assert.equal(oldRuns.width, 301);
	assert.deepEqual([oldRuns.data[0], oldRuns.data[299 * 4 + 2], oldRuns.data[300 * 4]], [5, 7, 9], '1 + 43 + 256 copies, then the last pixel');
	assert.throws(() => decodeRGBE(new Uint8Array([...new TextEncoder().encode('#?RADIANCE\n\n-Y 1 +X 4\n'), 5, 6, 7, 136, 1, 1, 1, 9])), /overflows/);
	// XYZE: D65 white (X 0.9505, Y 1, Z 1.089) is sRGB white.
	const white = decodeRGBE(new Uint8Array([...new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_xyze\n\n-Y 1 +X 1\n'), 122, 128, 139, 129]));
	assert.ok([0, 1, 2].every((c) => Math.abs(white.data[c]! - 1) < 0.02), `XYZE turns into linear sRGB: ${[...white.data.subarray(0, 3)]}`);
});

test('Three.js importer reads image-backed textures through a 2D canvas, and whenThreeImagesReady waits for them', async () => {
	// A fake OffscreenCanvas whose 2D context "draws" an image by remembering its pixels.
	const g = globalThis as { OffscreenCanvas?: unknown };
	const saved = g.OffscreenCanvas;
	const draws: { w: number; h: number }[] = [];
	class FakeCanvas {
		constructor(public width: number, public height: number) {}
		getContext() {
			let src: { pixels?: Uint8ClampedArray; taint?: boolean } = {};
			return {
				drawImage(img: typeof src, _x: number, _y: number, w: number, h: number) {
					src = img;
					draws.push({ w, h });
				},
				getImageData: (_x: number, _y: number, w: number, h: number) => {
					if (src.taint) throw new Error('The canvas has been tainted by cross-origin data.');
					return { width: w, height: h, data: src.pixels! };
				},
			};
		}
	}
	const warns: string[] = [];
	const warn = console.warn;
	console.warn = (m: string) => void warns.push(m);
	g.OffscreenCanvas = FakeCanvas;
	try {
		const px = (...v: number[]) => new Uint8ClampedArray(v.flatMap((x) => [x, x, x, 255]));
		// An <img>: its natural size, not its displayed width, and Three.js's flipY reverses the rows.
		const img = { naturalWidth: 1, naturalHeight: 2, width: 50, height: 50, complete: true, pixels: px(1, 2) };
		const t = importThreeTexture({ image: img, flipY: true }, true)!;
		assert.deepEqual([t.width, t.height, t.format, [...t.data].filter((_, i) => i % 4 === 0)], [1, 2, 'rgba8unorm-srgb', [2, 1]]);
		assert.deepEqual(draws.at(-1), { w: 1, h: 2 });
		// An ImageBitmap or canvas has only width and height; a VideoFrame its display size.
		assert.equal(importThreeTexture({ image: { width: 2, height: 1, pixels: px(3, 4) } as object })!.width, 2);
		assert.equal(importThreeTexture({ image: { displayWidth: 1, displayHeight: 1, pixels: px(5) } as object })!.height, 1);

		// The scene importer's own path reads them too, and doesn't flip the UVs again.
		using renderer = new Renderer({ backend: new HeadlessMockBackend() });
		await renderer.init();
		using scene = new SceneGraph();
		const holder = (o: Partial<ThreeObject3DLike>): ThreeObject3DLike => ({ position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, children: [], ...o });
		importThreeScene(holder({ background: { image: img, flipY: true } }), scene, { renderer });
		assert.deepEqual([(scene.background as { value: TextureData }).value.height, scene.backgroundTransform?.matrix?.map((v) => v + 0)], [2, [1, 0, 0, -1, 0, 1]]);

		// A cube of 6 image faces.
		const cube = importThreeTexture({ isCubeTexture: true, image: [0, 1, 2, 3, 4, 5].map((f) => ({ width: 1, height: 1, complete: true, pixels: px(f) })) as object[] })!;
		assert.deepEqual([cube.cube, [...cube.data].filter((_, i) => i % 4 === 0)], [true, [1, 0, 2, 3, 4, 5]]);

		// Not loaded yet, failed to load, or cross-origin without CORS: skipped with one warning each.
		// (A still-loading <img> may already know its size, and a <video> its frame size before it has a frame.)
		assert.equal(importThreeTexture({ image: { naturalWidth: 1, naturalHeight: 1, complete: false, pixels: px(1) } as object }), null);
		assert.equal(importThreeTexture({ image: { naturalWidth: 0, naturalHeight: 0, complete: true, pixels: px(1) } as object }), null);
		assert.equal(importThreeTexture({ image: { videoWidth: 1, videoHeight: 1, readyState: 1, pixels: px(1) } as object }), null);
		assert.equal(importThreeTexture({ image: { width: 1, height: 1, taint: true } as object }), null);
		assert.equal(importThreeTexture({ image: { width: 1, height: 1, taint: true } as object }), null);
		assert.equal(warns.filter((w) => w.includes('not loaded')).length, 1, 'one warning, however many images');
		assert.equal(warns.filter((w) => w.includes("crossOrigin = 'anonymous'")).length, 1);

		// Without a canvas (Node), there's nothing to draw with.
		g.OffscreenCanvas = undefined;
		assert.equal(importThreeTexture({ image: { width: 1, height: 1, pixels: px(1) } as object }), null);
		g.OffscreenCanvas = FakeCanvas;

		// whenThreeImagesReady decodes <img>s and waits for a <video> frame, in materials, background and environment.
		const pending = { naturalWidth: 0, naturalHeight: 0, complete: false, pixels: px(7), decode: async () => void Object.assign(pending, { naturalWidth: 1, naturalHeight: 1, complete: true }) };
		const broken = { complete: false, decode: () => Promise.reject(new Error('404')) };
		let fire: (() => void) | undefined;
		const video = { videoWidth: 1, videoHeight: 1, readyState: 0, pixels: px(8), addEventListener: (type: string, f: () => void) => void (type === 'loadeddata' && (fire = f)) };
		const env = { naturalWidth: 0, complete: false, decode: async () => {} };
		let done = false;
		const ready = whenThreeImagesReady(holder({ environment: { image: env }, children: [holder({ material: [{ type: 'MeshBasicMaterial', map: { image: pending }, alphaMap: { image: broken } }, { type: 'MeshBasicMaterial', map: { image: video } }] })] })).then(() => (done = true));
		await Promise.resolve();
		await Promise.resolve();
		assert.equal(done, false, 'waits for the video');
		assert.ok(fire, 'listens for its first frame');
		video.readyState = 2;
		fire!();
		await ready;
		assert.equal(importThreeTexture({ image: pending })!.width, 1, 'the decoded image now imports');
		assert.equal(importThreeTexture({ image: video })!.width, 1);
	} finally {
		g.OffscreenCanvas = saved;
		console.warn = warn;
	}
});

test('Light probes add spherical-harmonic diffuse light to lit models, from coefficients, an environment image or a Three.js LightProbe', async () => {
	await useExtraMaps();
	const backend = new HeadlessMockBackend();
	const shaders: ShaderDescriptor[] = [];
	const createShader = backend.createShader.bind(backend);
	backend.createShader = (d) => (shaders.push(d), createShader(d));
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	for (const [name, m] of [['Lambert', lambertMaterial({})], ['Phong', phongMaterial({})], ['Unlit', unlitMaterial({})]] as const) {
		scene.add(new SceneNode({ name, attachment: { kind: 'mesh', geometry: box, material: registerMaterial(scene, name, m), castShadow: false, receiveShadow: false } }));
	}
	const src = (): string => shaders.map((d) => d.wgsl + d.glslFragment).join('\n');
	const fu = (): Float32Array => backend.lastFrameUniforms!;
	const probeAt = (x: number, y: number, z: number): number[] => {
		const t = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y];
		return [0, 1, 2].map((c) => t.reduce((sum, tj, j) => sum + fu()[FRAME_LAYOUT.probe + j * 4 + c]! * tj, 0));
	};
	const near = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 2e-3): boolean => Array.from(b).every((v, i) => Math.abs(a[i]! - v) <= eps);

	renderer.render(scene, cam, 1);
	assert.ok(!/probe\[/.test(src()), 'no probe code without a probe');
	assert.ok(near(fu().subarray(FRAME_LAYOUT.ambientColor, FRAME_LAYOUT.ambientColor + 3), [0.14, 0.14, 0.14]), 'the fallback ambient light is on');
	const plainShaders = shaders.length;

	// An evenly colored environment makes a probe that lights like ambient light of that color.
	const color = [0.5, 0.25, 1];
	const flat: TextureData = { width: 16, height: 8, format: 'rgba16float', data: new Float32Array(16 * 8 * 4).map((_, i) => (i % 4 === 3 ? 1 : color[i % 4]!)) };
	const sh = lightProbeFromEnvironment(flat);
	assert.equal(sh.length, 27);
	assert.ok(near(sh.subarray(0, 3), color.map((c) => c * 2 * Math.sqrt(Math.PI))), `L00 ${[...sh.subarray(0, 3)]}`);
	assert.ok(near(sh.subarray(3), new Array(24).fill(0)), 'an even environment has no higher terms');
	const even = new SceneNode({ name: 'Even', attachment: { kind: 'light-probe', sh, intensity: 2 } });
	scene.add(even);
	shaders.length = 0;
	renderer.render(scene, cam, 1);
	assert.ok(near(probeAt(0, 1, 0), color.map((c) => c * 2)) && near(probeAt(-1, 0, 0), color.map((c) => c * 2)), `uniform probe ${probeAt(0, 1, 0)}`);
	assert.ok(near(fu().subarray(FRAME_LAYOUT.ambientColor, FRAME_LAYOUT.ambientColor + 3), [0, 0, 0]), 'a probe turns the fallback ambient light off');
	assert.equal(shaders.length, 2, 'the two lit materials get probe pipelines; unlit keeps its own');
	for (const d of shaders) {
		assert.match(d.wgsl, /let indirect = \(ambientAt\(N\) \+ max\(frame\.probe\[0\]\.xyz \+ frame\.probe\[1\]\.xyz \* N\.y[^;]*frame\.probe\[8\]\.xyz \* \(N\.x \* N\.x - N\.y \* N\.y\), vec3f\(0\.0\)\)\) \* ao;/);
		assert.match(d.glslFragment, /uniform vec4 u_probe\[9\];[\s\S]*vec3 indirect = \(ambientAt\(N\) \+ max\(u_probe\[0\]\.xyz/);
	}

	// Red sky above, blue ground below: 9 terms give exactly 1 of each facing it, and none facing away.
	const w = 32, h = 16;
	const split: TextureData = { width: w, height: h, format: 'rgba16float', data: new Float32Array(w * h * 4).map((_, i) => ((i >> 2) < (w * h) / 2 ? [1, 0, 0, 1] : [0, 0, 1, 1])[i % 4]!) };
	even.visible = false;
	scene.add(new SceneNode({ name: 'Split', attachment: { kind: 'light-probe', sh: lightProbeFromEnvironment(split), intensity: 1 } }));
	shaders.length = 0;
	renderer.render(scene, cam, 1);
	assert.equal(shaders.length, 0, 'probe pipelines are shared by every probe');
	assert.ok(near(probeAt(0, 1, 0), [1, 0, 0], 0.02) && near(probeAt(0, -1, 0), [0, 0, 1], 0.02), `up ${probeAt(0, 1, 0)}, down ${probeAt(0, -1, 0)}`);
	assert.ok(near(probeAt(1, 0, 0), [0.5, 0, 0.5], 0.02), `sideways ${probeAt(1, 0, 0)}`);

	// Each coefficient scales its term as Three.js's shGetIrradianceAt does, without its Lambert 1 / π (as ather3d's ambient light).
	for (const n of scene.root.children) if (n.attachment?.kind === 'light-probe') n.visible = false;
	scene.add(new SceneNode({ name: 'Ones', attachment: { kind: 'light-probe', sh: new Float32Array(27).fill(1), intensity: 1 } }));
	renderer.render(scene, cam, 1);
	const three = [0.886227, 2 * 0.511664, 2 * 0.511664, 2 * 0.511664, 2 * 0.429043, 2 * 0.429043, 0.247708, 2 * 0.429043, 0.429043];
	for (let j = 0; j < 9; j++) {
		assert.ok(near(fu().subarray(FRAME_LAYOUT.probe + j * 4, FRAME_LAYOUT.probe + j * 4 + 3), new Array(3).fill(three[j]! / Math.PI), 1e-5), `term ${j}: ${fu()[FRAME_LAYOUT.probe + j * 4]}`);
	}

	// Hidden probes light nothing, and the scene goes back to the pipelines it had.
	for (const n of scene.root.children) if (n.attachment?.kind === 'light-probe') n.visible = false;
	shaders.length = 0;
	renderer.render(scene, cam, 1);
	assert.equal(shaders.length, 0, `no new shaders (the ${plainShaders} from before are reused)`);
	assert.ok(near(fu().subarray(FRAME_LAYOUT.probe, FRAME_LAYOUT.probe + 36), new Array(36).fill(0)));

	// A Three.js LightProbe copies its coefficients as they are.
	const coefficients = Array.from({ length: 9 }, (_, j) => ({ x: j, y: j + 0.5, z: -j }));
	const imported = importThreeLight({ type: 'LightProbe', intensity: 0.75, sh: { coefficients }, position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, children: [] });
	assert.equal(imported?.kind, 'light-probe');
	assert.deepEqual(imported?.kind === 'light-probe' && Array.from(imported.sh), coefficients.flatMap((c) => [c.x, c.y, c.z]));
	assert.equal(imported?.intensity, 0.75);
});

test('Reflection probes: bakeReflectionProbes captures each one, and draws that look an environment up blend every probe that reaches them', async () => {
	const backend = new HeadlessMockBackend();
	const shaders: ShaderDescriptor[] = [];
	const createShader = backend.createShader.bind(backend);
	backend.createShader = (d) => (shaders.push(d), createShader(d));
	const pipes: Array<Parameters<typeof backend.createPipeline>[0]> = [];
	const createPipeline = backend.createPipeline.bind(backend);
	backend.createPipeline = (d) => (pipes.push(d), createPipeline(d));
	const lists = new Map<string, Float32Array | null>();
	const setObject = backend.setObjectUniforms.bind(backend);
	backend.setObjectUniforms = (m, n, probe) => {
		lists.set(`${m[12]},${m[13]}`, probe ? new Float32Array(probe) : null);
		setObject(m, n, probe);
	};
	// Where each filter pass into the atlas draws: [x, y] of its cell, in texels.
	const cells: number[][] = [];
	const beginPass = backend.beginPass.bind(backend);
	backend.beginPass = (d) => (d.colorTexture?.descriptor.label === 'ather3d:reflectionProbes' && cells.push([d.viewport![0], d.viewport![1]]), beginPass(d));
	let captures: Parameters<typeof backend.setLightProbes>[1];
	const setLightProbes = backend.setLightProbes.bind(backend);
	backend.setLightProbes = (data, refl) => ((captures = refl), setLightProbes(data, refl));
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 40], attachment: { kind: 'camera', fovRad: 1.5, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(0.5));
	const metal = registerMaterial(scene, 'Metal', pbrMaterial({ metallic: 1, roughness: 0.2 }));
	const matte = registerMaterial(scene, 'Matte', lambertMaterial({}));
	const at = (x: number, y: number, material = metal): void => {
		scene.add(new SceneNode({ name: `M${x},${y}`, position: [x, y, 0], attachment: { kind: 'mesh', geometry: box, material, castShadow: false, receiveShadow: false } }));
	};
	const west = new SceneNode({ name: 'West', position: [-6, 0, 0], attachment: { kind: 'reflection-probe', size: [4, 4, 4], blend: 1 } });
	const east = new SceneNode({ name: 'East', position: [6, 0, 0], attachment: { kind: 'reflection-probe', size: [4, 4, 4], blend: 0.5, intensity: 2 } });
	scene.add(west);
	scene.add(east);
	for (const [x, y] of [[-6, 0], [6, 0], [0, 0], [-3.25, 0]] as const) at(x, y);
	at(-6, 1, matte);

	renderer.render(scene, cam, 1);
	assert.ok(shaders.every((d) => !d.wgsl.includes('reflTex')) && [...lists.values()].every((l) => l === null), 'before a bake, probes do nothing');
	await assert.rejects(() => bakeReflectionProbes(scene, renderer, { size: 48 }), /power of two from 32 to 512/);

	const passes = backend.recordedPasses.length;
	shaders.length = pipes.length = 0;
	assert.equal(await bakeReflectionProbes(scene, renderer, { size: 32 }), 2);
	const baked = backend.recordedPasses.slice(passes);
	assert.equal(baked.filter((p) => p.label === 'ReflectionCapture').length, 12, 'six faces a probe');
	// Per probe: 6 faces × 6 mip levels of the capture, then 6 faces × 2 roughness levels (32 and 16) into its atlas layer.
	assert.equal(baked.filter((p) => p.label === 'ather3d:reflectionFilter').length, 2 * (36 + 12));
	const capture = shaders.find((d) => d.label.startsWith('pbr:') && d.label.includes('hdr'))!;
	assert.match(capture.wgsl, /return vec4f\(hdr, 1\.0\);/, 'captures write linear HDR, alpha 1');
	assert.ok(!capture.wgsl.includes('acesToneMap(hdr)') && capture.wgsl.includes('reflTex'), 'not tone-mapped, and with the other probes reflected');
	const capturePipes = pipes.filter((d) => d.colorTarget === 'rgba16float' && !d.shadowPass);
	assert.ok(capturePipes.length > 0 && capturePipes.every((d) => d.frontFace === 'cw'), 'WebGPU-style capture faces mirror the view, so they wind the other way');

	shaders.length = pipes.length = 0;
	lists.clear();
	renderer.render(scene, cam, 1);
	const pbr = shaders.find((d) => d.wgsl.includes('fn reflAt('))!;
	assert.ok(pbr && pbr.label.startsWith('pbr:'), 'metallic-roughness materials blend the probes');
	assert.match(pbr.wgsl, /normalMatrix: mat4x4f,\n  probe: vec4f,\n\}/);
	assert.match(pbr.wgsl, /fn sampleEnvBase\(dir: vec3f[\s\S]*@group\(2\) @binding\(2\) var reflTex: texture_2d_array<f32>;[\s\S]*fn sampleEnv\(dir: vec3f, rough: f32\) -> vec3f \{\n  let base = sampleEnvBase\(dir, rough\);/);
	assert.match(pbr.wgsl, /reflP = in\.worldPos;/);
	assert.match(pbr.glslFragment, /uniform highp sampler2DArray u_reflTex;[\s\S]*vec3 sampleEnv\(vec3 dir, float rough\)/);
	assert.ok(shaders.filter((d) => d.label.startsWith('lambert:')).every((d) => !d.wgsl.includes('reflTex')), 'Lambert never looks an environment up');
	assert.ok(pipes.some((d) => d.reflectionProbes) && pipes.filter((d) => d.reflectionProbes).every((d) => !d.colorTarget));
	assert.ok(captures && captures.descriptor.layers === 1 && captures.descriptor.width === 2 * 3 * 34 && captures.descriptor.height === 3 * 32 + 8, 'both captures side by side in one layer: level 0 on top, level 1 under it');
	assert.equal(lists.get('-6,1'), null, 'the Lambert draw lists nothing');
	// The shaders find each roughness level's cells where the bake drew them: evaluate their offset expressions.
	const levelAt = (src: string, re: RegExp): ((cy: number, lv: number) => number[]) => {
		const expr = re.exec(src)?.[1];
		assert.ok(expr, `level offset in ${re}`);
		return new Function('cy', 'lv', 'exp2', `return [${expr!.replaceAll('c.y', 'cy')}];`) as never;
	};
	const exp2 = (x: number): number => 2 ** x;
	const readers = [levelAt(pbr.wgsl, /let at = select\(vec2f\(0\.0\), vec2f\((.*)\), lv > 0\.5\);/), levelAt(pbr.glslFragment, /vec2 at = lv > 0\.5 \? vec2\((.*)\) : vec2\(0\.0\);/)];
	const cellsRead = (size: number, offsets: number[]): void => {
		for (const at of readers) {
			const atLevel = (lv: number): number[] => (lv > 0.5 ? (at as (cy: number, lv: number, e: typeof exp2) => number[])(size, lv, exp2) : [0, 0]);
			// Per probe, per level (size, size / 2, ... 16), per face: 3 columns, 2 rows of cells of the level's size + 2.
			const levels = Array.from({ length: Math.log2(size) - 3 }, (_, i) => i);
			const expected = offsets.flatMap((ox) => levels.flatMap((lv) => [0, 1, 2, 3, 4, 5].map((f) => [ox + atLevel(lv)[0]! + (f % 3) * ((size >> lv) + 2), atLevel(lv)[1]! + Math.floor(f / 3) * ((size >> lv) + 2)])));
			assert.deepEqual(cells, expected, `the shader reads each level and face from the cell the bake drew it in (size ${size})`);
		}
	};
	cellsRead(32, [0, 102]);

	const t = backend.lastLightProbes!;
	const listed = (x: number): number[][] => {
		const r = lists.get(`${x},0`)!;
		assert.ok(r, `the draw at ${x} carries probe lists`);
		assert.equal(r[1], 0, 'no local light probes');
		return Array.from({ length: r[3]! }, (_, i) => Array.from(t.subarray(t[4 * (r[2]! + i)]! * 4, t[4 * (r[2]! + i)]! * 4 + 24)));
	};
	const axes = (ox: number, oy: number): number[] => [1, 0, 0, ox, 0, 1, 0, oy, 0, 0, 1, 0];
	assert.deepEqual(listed(-6), [[-6, 0, 0, 0, 2, 2, 2, 1, 1, 32, 2, 0, ...axes(0, 0)]], 'center and layer, half size and blend, intensity, face size, levels and encoding, axes and place in the layer');
	assert.deepEqual(listed(6), [[6, 0, 0, 0, 2, 2, 2, 0.5, 2, 32, 2, 0, ...axes(102, 0)]]);
	assert.deepEqual(listed(0), [], 'a mesh no probe reaches lists none: it reflects the environment');
	assert.deepEqual(listed(-3.25).map((r) => r[0]), [-6], 'the blend zone past a box reaches nearby meshes');
	assert.ok(pbr.wgsl.includes('envMapTex'), 'without scene.environment, lit materials get a black one, to look the probes up');
	assert.ok(backend.lastFrameUniforms![FRAME_LAYOUT.ambientColor]! > 0, 'that black environment does not turn the fallback ambient light off');

	west.visible = false;
	renderer.render(scene, cam, 1);
	assert.deepEqual(listed(-6), [], 'a hidden probe reflects nothing');
	east.visible = false;
	assert.equal(await bakeReflectionProbes(scene, renderer), 0);
	east.visible = true;
	lists.clear();
	const before = backend.recordedPasses.length;
	renderer.render(scene, cam, 1);
	assert.ok([...lists.values()].every((l) => l === null), 'a probe the last bake left out does nothing at first');
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(backend.recordedPasses.slice(before).filter((p) => p.label === 'ReflectionCapture').length, 6, 'it is captured by itself after the frame that drew it');
	renderer.render(scene, cam, 1);
	assert.deepEqual(listed(6).map((r) => r[0]), [6], 'and reflected from the next frame on');
	cells.length = 0;
	assert.equal(await bakeReflectionProbes(scene, renderer), 1);
	cellsRead(128, [0]);
});

test('Reflection probes: turned boxes, packing into layers, updates, live probes, device loss and 8-bit captures', async () => {
	const backend = new HeadlessMockBackend();
	// Per filter pass, the encoding flag its frame uniforms carry.
	const frames: number[] = [];
	let encoded = 0;
	const setFrame = backend.setFrameUniforms.bind(backend);
	backend.setFrameUniforms = (u, ...rest) => ((encoded = u[FRAME_LAYOUT.cameraRight + 2]!), setFrame(u, ...rest));
	const beginPass = backend.beginPass.bind(backend);
	backend.beginPass = (d) => (d.label === 'ather3d:reflectionFilter' && frames.push(encoded), beginPass(d));
	const textures: Array<Parameters<typeof backend.createTexture>[0]> = [];
	const createTexture = backend.createTexture.bind(backend);
	backend.createTexture = (d) => (textures.push(d), createTexture(d));
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 40], attachment: { kind: 'camera', fovRad: 1.5, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(0.5));
	const metal = registerMaterial(scene, 'Metal', pbrMaterial({ metallic: 1, roughness: 0.2 }));
	scene.add(new SceneNode({ name: 'M', position: [0, 0, 0], attachment: { kind: 'mesh', geometry: box, material: metal, castShadow: false, receiveShadow: false } }));
	// A box 8 × 2 × 2, turned 90° about Y and scaled by 2 along its X: in the world it is 2 wide (X), 16 deep (Z).
	const turned = new SceneNode({ name: 'Turned', position: [0, 0, 5], quaternion: quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], Math.PI / 2), scale: [2, 1, 1], attachment: { kind: 'reflection-probe', size: [8, 2, 2], blend: 0.5 } });
	const live = new SceneNode({ name: 'Live', position: [30, 0, 0], attachment: { kind: 'reflection-probe', size: [2, 2, 2], live: true } });
	scene.add(turned);
	scene.add(live);
	const passes = (): number => backend.recordedPasses.filter((p) => p.label === 'ReflectionCapture').length;
	const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

	assert.equal(await bakeReflectionProbes(scene, renderer, { size: 32, bounces: 2 }), 2);
	assert.equal(passes(), 2 * 2 * 6, 'two bounces: every probe captured twice');
	assert.ok(textures.filter((d) => d.label === 'ather3d:reflectionCapture').length === 1, 'a live probe keeps its capture textures');
	renderer.render(scene, cam, 1);
	const t = backend.lastLightProbes!;
	const first = t[4 * (backend.lastObjectProbe![2]!)]! * 4;
	const r = Array.from(t.subarray(first, first + 24)).map((v) => Math.round(v * 1e4) / 1e4);
	assert.deepEqual(r.slice(0, 8), [0, 0, 5, 0, 8, 1, 1, 0.5], 'half size scaled by the node; blend in world units');
	assert.deepEqual([r.slice(12, 15), r.slice(16, 19), r.slice(20, 23)], [[0, 0, -1], [0, 1, 0], [1, 0, 0]], "the box's unit axes, turned with the node");
	assert.equal(backend.lastObjectProbe![3], 1, 'the turned box (16 deep in Z) reaches the mesh at z 0; the live probe does not');

	const before = passes();
	await settle();
	assert.equal(passes(), before + 6, 'a live probe drawn is captured again after the frame, alone');
	await settle();
	assert.equal(passes(), before + 6, 'and only after frames that draw it');
	assert.equal(updateReflectionProbes(scene), 2);
	assert.equal(passes(), before + 18, 'updateReflectionProbes captures every baked probe again, at once');
	assert.equal(updateReflectionProbes(scene, [turned]), 1);
	assert.throws(() => updateReflectionProbes(scene, [cam]), /"Cam" is not a reflection probe/);

	backend.simulateDeviceLoss();
	await backend.recoverFromDeviceLoss();
	const lost = passes();
	live.visible = false;
	renderer.render(scene, cam, 1);
	await settle();
	assert.equal(passes(), lost + 12, 'after a device loss, the next frame captures every baked probe again by itself (hidden ones too)');
	renderer.render(scene, cam, 1);
	await settle();
	assert.equal(passes(), lost + 12, 'once');

	(backend as { floatRenderTargets: boolean }).floatRenderTargets = false;
	frames.length = textures.length = 0;
	assert.equal(await bakeReflectionProbes(scene, renderer, { size: 32 }), 1);
	assert.ok(textures.filter((d) => d.label?.startsWith('ather3d:reflection') && d.format !== 'depth32float').every((d) => d.format === 'rgba8unorm'), 'without float render targets, 8-bit captures');
	assert.ok(frames.length > 0 && frames.every((e) => e === 1), 'the filter passes decode and encode them');
	renderer.render(scene, cam, 1);
	assert.equal(backend.lastLightProbes![4 * (backend.lastLightProbes![4 * backend.lastObjectProbe![2]!]!) + 11], 1, 'the record says the shader decodes them');
	await assert.rejects(() => bakeReflectionProbes(scene, renderer, { format: 'rgba16float' }), /needs float render targets/);

	(backend as { maxTextureSize: number }).maxTextureSize = 2 * 102;
	(backend as { maxTextureLayers: number }).maxTextureLayers = 3;
	for (let i = 0; i < 4; i++) scene.add(new SceneNode({ name: `P${i}`, position: [i * 5, 20, 0], attachment: { kind: 'reflection-probe', size: [1, 1, 1] } }));
	textures.length = 0;
	assert.equal(await bakeReflectionProbes(scene, renderer, { size: 32 }), 5);
	const atlas = textures.find((d) => d.label === 'ather3d:reflectionProbes')!;
	assert.deepEqual([atlas.width, atlas.height, atlas.layers], [204, 104, 3], 'two captures to a layer as wide as the GPU allows, then more layers');
	live.visible = true;
	scene.add(new SceneNode({ name: 'P4', attachment: { kind: 'reflection-probe', size: [1, 1, 1] } }));
	await assert.rejects(() => bakeReflectionProbes(scene, renderer, { size: 32 }), /this GPU fits 6 probes of size 32 \(got 7\)/);
});

test('Reflection probes: probes added after the bake are captured by themselves, the atlas grows, removed ones give up their place', async () => {
	const backend = new HeadlessMockBackend();
	const atlases: Array<Parameters<typeof backend.createTexture>[0]> = [];
	const createTexture = backend.createTexture.bind(backend);
	backend.createTexture = (d) => (d.label === 'ather3d:reflectionProbes' && atlases.push(d), createTexture(d));
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 40], attachment: { kind: 'camera', fovRad: 1.5, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(0.5));
	const metal = registerMaterial(scene, 'Metal', pbrMaterial({ metallic: 1, roughness: 0.2 }));
	scene.add(new SceneNode({ name: 'M', attachment: { kind: 'mesh', geometry: box, material: metal, castShadow: false, receiveShadow: false } }));
	const probe = (name: string, x: number): SceneNode => {
		const n = new SceneNode({ name, position: [x, 0, 0], attachment: { kind: 'reflection-probe', size: [2, 2, 2] } });
		scene.add(n);
		return n;
	};
	const captured = (): string[] => backend.recordedPasses.filter((p) => p.label === 'ReflectionCapture').map(() => '');
	const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
	const frame = async (): Promise<number> => {
		const before = captured().length;
		renderer.render(scene, cam, 1);
		await settle();
		return (captured().length - before) / 6;
	};

	assert.equal(await bakeReflectionProbes(scene, renderer, { size: 32 }), 0, 'a bake with no probes yet');
	assert.equal(atlases.length, 0, 'makes no atlas');
	const a = probe('A', 0);
	assert.equal(await frame(), 1, 'a probe added later is captured after the first frame that draws it');
	assert.deepEqual([atlases.length, atlases[0]!.width], [1, 2 * 102], 'in an atlas with room for twice the probes');
	probe('B', 0.5);
	assert.equal(await frame(), 1, 'the next one takes the free place: only it is captured');
	assert.equal(atlases.length, 1);
	const c = probe('C', -0.5);
	assert.equal(await frame(), 3, 'past the room, the atlas grows and every probe moves, so is captured again');
	assert.deepEqual([atlases.length, atlases[1]!.width], [2, 6 * 102]);
	assert.equal(await frame(), 0, 'then nothing until something changes');
	a.parent!.remove(a);
	c.visible = false;
	probe('D', 1);
	probe('E', 1.5);
	probe('F', 2);
	assert.equal(await frame(), 3, 'three more fit without growing');
	assert.equal(atlases.length, 2);
	assert.equal(updateReflectionProbes(scene, [probe('G', 3)]), 1, "updateReflectionProbes places a new probe too: in the place A, removed from the scene, gave up (hidden C keeps its)");
	assert.equal(atlases.length, 2);
	assert.equal(updateReflectionProbes(scene, [probe('H', 4)]), 7, 'growing again captures every probe placed, hidden ones too');
	assert.deepEqual([atlases.length, atlases[2]!.width], [3, 14 * 102]);
});

test('Local light probes (radius): each draw lists every probe that reaches its bounds, in a table the shader blends per pixel', async () => {
	await useExtraMaps();
	const backend = new HeadlessMockBackend();
	const shaders: ShaderDescriptor[] = [];
	const createShader = backend.createShader.bind(backend);
	backend.createShader = (d) => (shaders.push(d), createShader(d));
	const pipes: Array<Parameters<typeof backend.createPipeline>[0]> = [];
	const createPipeline = backend.createPipeline.bind(backend);
	backend.createPipeline = (d) => (pipes.push(d), createPipeline(d));
	const blends = new Map<string, Float32Array | null>();
	const setObject = backend.setObjectUniforms.bind(backend);
	backend.setObjectUniforms = (m, n, probe) => {
		blends.set(`${m[12]},${m[14]}`, probe ? new Float32Array(probe) : null);
		setObject(m, n, probe);
	};
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 40], attachment: { kind: 'camera', fovRad: 1.5, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(0.5));
	const lit = registerMaterial(scene, 'Lit', lambertMaterial({}));
	const flat = registerMaterial(scene, 'Flat', unlitMaterial({}));
	const k = 2 * Math.sqrt(Math.PI);
	const even = (c: number[]): Float32Array => Float32Array.from({ length: 27 }, (_, i) => (i < 3 ? c[i]! * k : 0));
	scene.add(new SceneNode({ name: 'Sky', attachment: { kind: 'light-probe', sh: even([1, 1, 1]), intensity: 1 } }));
	scene.add(new SceneNode({ name: 'Red', position: [-6, 0, 0], attachment: { kind: 'light-probe', sh: even([1, 0, 0]), intensity: 1, radius: 4 } }));
	scene.add(new SceneNode({ name: 'Blue', position: [6, 0, 0], attachment: { kind: 'light-probe', sh: even([0, 0, 1]), intensity: 2, radius: 4 } }));
	scene.add(new SceneNode({ name: 'Green', position: [0, 0, 10], attachment: { kind: 'light-probe', sh: even([0, 1, 0]), intensity: 1, radius: 8 } }));
	scene.add(new SceneNode({ name: 'Red2', position: [2, 0, 10], attachment: { kind: 'light-probe', sh: even([1, 0, 0]), intensity: 1, radius: 8 } }));
	const at = (x: number, z: number, material = lit): void => {
		scene.add(new SceneNode({ name: `M${x},${z}`, position: [x, 0, z], attachment: { kind: 'mesh', geometry: box, material, castShadow: false, receiveShadow: false } }));
	};
	for (const [x, z] of [[-6, 0], [5, 0], [0, 0], [-2.5, 0], [1, 10]] as const) at(x, z);
	at(-6, -1, flat);
	renderer.render(scene, cam, 1);

	const near = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-4): boolean => Array.from(b).every((v, i) => Math.abs(a[i]! - v) <= eps);
	/** The probes a draw carries: per slot its position, radius and first factor (the even probes' color times intensity). */
	const carried = (x: number, z: number): Array<{ at: number[]; radius: number; rgb: number[] }> => {
		const range = blends.get(`${x},${z}`)!;
		const t = backend.lastLightProbes!;
		assert.ok(range && range.length === 4, `mesh at ${x},${z} carries a probe list`);
		assert.equal(t.length % 4096, 0, 'the table is whole rows of 1024 texels');
		const out: Array<{ at: number[]; radius: number; rgb: number[] }> = [];
		for (let k = range[0]!; k < range[0]! + range[1]!; k++) {
			const o = t[4 * k]! * 4;
			assert.ok(near(t.subarray(o + 7, o + 31), new Array(24).fill(0)), 'even probes have no higher terms');
			const r = (v: number): number => Math.round(v * 1e4) / 1e4 + 0;
			out.push({ at: [...t.subarray(o, o + 3)].map(r), radius: r(t[o + 3]!), rgb: [...t.subarray(o + 4, o + 7)].map(r) });
		}
		return out;
	};
	assert.deepEqual(carried(-6, 0), [{ at: [-6, 0, 0], radius: 4, rgb: [1, 0, 0] }], 'a mesh at a probe carries only it');
	assert.deepEqual(carried(5, 0), [{ at: [6, 0, 0], radius: 4, rgb: [0, 0, 2] }], 'with its intensity');
	assert.deepEqual(carried(0, 0), [], 'a mesh no local probe reaches carries none: the scene-wide probe lights it alone');
	assert.deepEqual(carried(-2.5, 0).map((p) => p.at), [[-6, 0, 0]], 'a probe reaching only part of the mesh is carried');
	assert.deepEqual(carried(1, 10).map((p) => p.rgb), [[0, 1, 0], [1, 0, 0]], 'overlapping probes are both carried');
	assert.equal(blends.get('-6,-1'), null, 'unlit meshes carry no probes');
	assert.ok(near(backend.lastFrameUniforms!.subarray(FRAME_LAYOUT.probe, FRAME_LAYOUT.probe + 3), [1, 1, 1]), 'the frame block holds only the scene-wide probe');
	const lambert = shaders.find((d) => d.wgsl.includes('obj.probe'))!;
	assert.match(lambert.wgsl, /normalMatrix: mat4x4f,\n  probe: vec4f,\n\}/);
	assert.match(lambert.wgsl, /@group\(2\) @binding\(1\) var probeTex: texture_2d<f32>;[\s\S]*textureLoad\(probeTex, vec2i\(k % 1024, k \/ 1024\), 0\)/);
	assert.match(lambert.wgsl, /fn probeLight\(N: vec3f, P: vec3f\) -> vec3f \{[\s\S]*distance\(P, s\.xyz\) \/ s\.w[\s\S]*return \(frame\.probe\[0\]\.xyz[^;]*\) \* \(1\.0 - min\(total, 1\.0\)\) \+ near \/ max\(total, 1\.0\);/);
	assert.match(lambert.wgsl, /let indirect = \(ambientAt\(N\) \+ max\(probeLight\(N, in\.worldPos\), vec3f\(0\.0\)\)\) \* ao;/);
	assert.match(lambert.glslFragment, /uniform vec4 u_objProbe;\nuniform highp sampler2D u_probeTex;[\s\S]*texelFetch\(u_probeTex, ivec2\(k % 1024, k \/ 1024\), 0\)[\s\S]*vec3 probeLight\(vec3 N, vec3 P\)[\s\S]*probeLight\(N, v_worldPos\)/);

	// There's no limit: a mesh that 40 probes reach lists all 40, and the table grows past one row.
	for (let d = 1; d <= 40; d++) scene.add(new SceneNode({ name: `Near${d}`, position: [20 + d / 4, 0, 0], attachment: { kind: 'light-probe', sh: even([d, 0, 0]), intensity: 1, radius: 30 } }));
	for (let i = 0; i < 300; i++) at(20 + (i % 20) / 10, 0.01 * i);
	renderer.render(scene, cam, 1);
	assert.deepEqual(carried(20, 0).map((p) => p.rgb[0]!).sort((a, b) => a - b), Array.from({ length: 40 }, (_, d) => d + 1));
	assert.ok(pipes.some((d) => d.localProbes) && pipes.every((d) => !d.localProbes || !d.shadowPass), 'the pipeline asks the backend to bind the table');
	assert.ok(backend.lastLightProbes!.length > 4096, 'over 1024 texels take more rows');

	// Without local probes, no draw carries a blend and the shaders don't read one.
	for (const n of scene.root.children) if (n.attachment?.kind === 'light-probe' && n.attachment.radius) n.visible = false;
	blends.clear();
	shaders.length = 0;
	backend.lastLightProbes = null;
	renderer.render(scene, cam, 1);
	assert.ok([...blends.values()].every((b) => b === null));
	assert.equal(backend.lastLightProbes, null, 'no table is uploaded without local probes');
	assert.ok(shaders.every((d) => !d.wgsl.includes('obj.probe')));
});

// ---- decodeEXR ----

/** The float a half-float rounding of `v` gives. */
function asHalf(v: number): number {
	const b = halfBits(v), e = (b >> 10) & 31, m = b & 1023, s = b & 0x8000 ? -1 : 1;
	return e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15);
}
const RGBA = [{ name: 'A' }, { name: 'B' }, { name: 'G' }, { name: 'R' }] as const;
/** A, B, G, R values a smooth image has (B44 keeps them exactly; PXR24's floats too: their low 8 bits are 0). */
const smooth = (c: number, x: number, y: number): number => (c === 0 ? 1 - x / 256 : c === 1 ? 0.25 + x / 64 + y / 128 : c === 2 ? 2 + (x + y) / 32 : 0.5 + x / 256 - y / 512);
/** Asserts a decoded image's RGBA at every pixel, from `want(x, y)` (data-window coordinates). */
function assertPixels(t: TextureData, want: (x: number, y: number) => readonly number[], label: string, tol = 0): void {
	const d = t.data as Float32Array;
	for (let y = 0; y < t.height; y++)
		for (let x = 0; x < t.width; x++) {
			const w = want(x, y);
			for (let k = 0; k < 4; k++) {
				const got = d[(y * t.width + x) * 4 + k]!;
				const ok = tol ? Math.abs(got - w[k]!) <= tol * Math.max(Math.abs(w[k]!), 1e-3) : Object.is(got, w[k]!);
				if (!ok) assert.fail(`${label}: pixel ${x}, ${y} channel ${k}: ${got}, wanted ${w[k]}`);
			}
		}
}

test('decodeEXR: every compression OpenEXR has, scanline and tiled, half, float and uint channels, line order and data windows', () => {
	const at = (c: number, x: number, y: number): number => asHalf(smooth(c, x, y));
	// A data window that starts off the origin (and below it), odd sizes: partial blocks and chunks everywhere.
	const window = [3, -2, 39, 38] as const;
	const want = (x: number, y: number): number[] => [at(3, x + 3, y - 2), at(2, x + 3, y - 2), at(1, x + 3, y - 2), at(0, x + 3, y - 2)];
	const sizes = new Map<string, number>();
	for (const [name, compression] of Object.entries({ NONE, RLE, ZIPS, ZIP, PIZ, PXR24, B44, B44A })) {
		const file = writeEXR([{ channels: RGBA, compression, data: window, value: smooth }]);
		sizes.set(name, file.length);
		const t = decodeEXR(file);
		assert.deepEqual([t.width, t.height, t.format, t.wrapS, t.wrapT, t.mipmaps, t.cube], [37, 41, 'rgba16float', 'repeat', 'clamp-to-edge', undefined, undefined], name);
		assert.ok(t.data instanceof Float32Array);
		assertPixels(t, want, name);
		// Last line first in the file: the same image.
		assertPixels(decodeEXR(writeEXR([{ channels: RGBA, compression, data: window, value: smooth, decreasing: true }])), want, `${name}, decreasing`);
		// Tiled, with partial tiles at the right and bottom.
		assertPixels(decodeEXR(writeEXR([{ channels: RGBA, compression, data: window, value: smooth, tiles: { w: 16, h: 12 } }])), want, `${name}, tiled`);
	}
	// The codecs really compressed (a chunk that doesn't shrink is stored as it is, and read that way too).
	for (const name of ['RLE', 'ZIPS', 'ZIP', 'PIZ', 'PXR24', 'B44', 'B44A']) assert.ok(sizes.get(name)! < sizes.get('NONE')! * 0.6, `${name}: ${sizes.get(name)} bytes`);
	assert.ok(sizes.get('B44A')! < sizes.get('B44')!, 'B44A stores the flat alpha blocks in 3 bytes');

	// B44 on negative values (their bits run the other way in its ordered form).
	const neg = (c: number, x: number, y: number): number => -(c + 1) * (1 + x / 64 + y / 128);
	for (const compression of [B44, B44A]) {
		const t = decodeEXR(writeEXR([{ channels: RGBA.slice(1), compression, data: [0, 0, 13, 9], value: neg }]));
		assertPixels(t, (x, y) => [neg(2, x, y), neg(1, x, y), neg(0, x, y)].map(asHalf).concat(1), `negative B44 (${compression})`);
	}
	// B44 on perceptually linear channels: stored as exp(x / 8), read back with 8 log(x).
	const pl = [{ name: 'B', pLinear: true }, { name: 'G', pLinear: true }, { name: 'R', pLinear: true }];
	const plv = (c: number, x: number, y: number): number => (c + 1) * 2 + x / 4 - y / 8;
	for (const compression of [B44, B44A]) {
		const t = decodeEXR(writeEXR([{ channels: pl, compression, data: [0, 0, 11, 9], value: plv }]));
		assertPixels(t, (x, y) => [plv(2, x, y), plv(1, x, y), plv(0, x, y), 1], `pLinear B44 (${compression})`, 2e-2);
	}

	// Float and uint channels: exact for every lossless codec (PXR24's floats keep their top 24 bits, which these fill).
	const floats = [{ name: 'B', type: 2 }, { name: 'G', type: 2 }, { name: 'R', type: 0 }] as const;
	const fv = (c: number, x: number, y: number): number => (c === 2 ? x * 1000 + y : Math.fround((c + 1) * 1e6 + x * 4096 - y * 256));
	for (const compression of [NONE, RLE, ZIPS, ZIP, PIZ, PXR24, B44]) {
		const t = decodeEXR(writeEXR([{ channels: floats, compression, data: [0, 0, 20, 18], value: fv }]));
		assertPixels(t, (x, y) => [fv(2, x, y), fv(1, x, y), fv(0, x, y), 1], `float and uint, compression ${compression}`);
	}
});

test('decodeEXR: DWAA and DWAB (versions 1 and 2, Huffman or deflate AC), their DCT, color sets, RLE and zlib channels', () => {
	const ZIG = [0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42, 3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18, 24, 31, 40, 44, 53, 10, 19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60, 21, 34, 37, 47, 50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63];
	// Per component (0 Y', 1 Cb, 2 Cr) and block: a DC and one AC term at natural index k. The DC gives Y' an
	// eighth of its value, from 0.25 up to about 0.6: where OpenEXR's toLinear curve is pow(v, 2.2).
	const coef = (m: number, x: number, y: number) => ({ dc: [2 + x / 32 + y / 256, 0.3 - x / 200, -0.2 + y / 300][m]!, k: 1 + ((x / 8 + 2 * (y / 8) + m) % 20), v: [0.5, -0.25, 0.125][m]! });
	// The AC codes: skip to the term's zig-zag place, the term, the end of the block.
	const ac = (k: number, v: number): number[] => [...(ZIG[k]! > 1 ? [0xff00 | (ZIG[k]! - 1)] : []), halfBits(v), 0xff00];
	const component: Record<number, number> = { 1: 2, 2: 1, 3: 0 };
	const dct = (c: number, x: number, y: number) => {
		const q = coef(component[c]!, x, y);
		return { dc: halfBits(q.dc), ac: ac(q.k, q.v) };
	};
	// OpenEXR's toLinear curve, on half floats.
	const lin = (v: number): number => {
		const a = Math.abs(asHalf(v));
		return asHalf(Math.sign(v) * (a <= 1 ? a ** 2.2 : Math.exp(2.2 * (a - 1))));
	};
	// What OpenEXR gives: a float64 inverse DCT, then Y'CbCr to RGB, then the half rounding and the toLinear curve.
	const expected = (x: number, y: number): number[] => {
		const [Y, Cb, Cr] = [0, 1, 2].map((m) => {
			const q = coef(m, x & ~7, y & ~7);
			const F = new Array<number>(64).fill(0);
			F[0] = asHalf(q.dc);
			F[q.k] = asHalf(q.v);
			let s = 0;
			for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) s += (((u ? 1 : Math.SQRT1_2) * (v ? 1 : Math.SQRT1_2)) / 4) * F[v * 8 + u]! * Math.cos(((2 * (x & 7) + 1) * u * Math.PI) / 16) * Math.cos(((2 * (y & 7) + 1) * v * Math.PI) / 16);
			return s;
		}) as [number, number, number];
		return [lin(Y + 1.5747 * Cr), lin(Y - 0.1873 * Cb - 0.4682 * Cr), lin(Y + 1.8556 * Cb), asHalf(0.5 + x / 64 - y / 256)];
	};
	const alpha = (c: number, x: number, y: number): number => (c === 0 ? 0.5 + x / 64 - y / 256 : 0);
	for (const compression of [DWAA, DWAB])
		for (const version of [1, 2] as const)
			for (const huffman of [false, true]) {
				const label = `${compression === DWAA ? 'DWAA' : 'DWAB'} v${version}${huffman ? ', Huffman AC' : ''}`;
				// 300 lines: more than one DWAB chunk, partial 8×8 blocks at the edges.
				const t = decodeEXR(writeEXR([{ channels: RGBA, compression, data: [0, 0, 43, 299], value: alpha, dwa: { version, huffman, dct } }]));
				assertPixels(t, expected, label, 2.5e-3);
				// Alpha went through RLE: exact.
				for (let i = 3; i < t.data.length; i += 4 * 97) assert.equal(t.data[i], asHalf(alpha(0, ((i - 3) / 4) % 44, Math.floor((i - 3) / 4 / 44))));
			}
	// Version 2 rules that store alpha with zlib instead (OpenEXR's UNKNOWN scheme), and a lone lossy Y'.
	const rules = [['R', 1, 1, 0, false], ['G', 1, 1, 1, false], ['B', 1, 1, 2, false], ['A', 0, 1, -1, false]] as const;
	const t = decodeEXR(writeEXR([{ channels: RGBA, compression: DWAA, data: [0, 0, 15, 15], value: alpha, dwa: { rules, dct } }]));
	assertPixels(t, expected, 'DWA alpha with zlib', 2.5e-3);
	// A DC alone is 1/8 of its value everywhere in the block, then the curve: here past 1, where it's
	// exp(2.2 (v - 1)) and a half float's step in v moves the result by 0.2 %.
	// Two RLE channels (A, and m.A: a layer's alpha), then two zlib ones: each channel's data after the one
	// before's, an RLE channel's in a plane per byte. The second is read back as layer m's alpha.
	const two = [{ name: 'A' }, { name: 'B' }, { name: 'G' }, { name: 'R' }, { name: 'm.A' }];
	const mask = (x: number, y: number): number => ((x * 7 + y * 3) % 11) / 4;
	const masked = (c: number, x: number, y: number): number => (c === 0 ? alpha(0, x, y) : c === 4 ? mask(x, y) : 0);
	for (const scheme of [2, 0]) {
		const file = writeEXR([{ channels: two, compression: scheme ? DWAA : DWAB, data: [0, 0, 15, 15], value: masked, dwa: { rules: [...rules.slice(0, 3), ['A', scheme, 1, -1, false]], dct } }]);
		assertPixels(decodeEXR(file), expected, `DWA with two ${scheme ? 'RLE' : 'zlib'} channels`, 2.5e-3);
		assertPixels(decodeEXR(file, { layer: 'm' }), (x, y) => [0, 0, 0, mask(x, y)], `DWA with two ${scheme ? 'RLE' : 'zlib'} channels, the second`);
	}
	// A color set is stored perceptually even when its channels say pLinear (OpenEXR's CSC decoder ignores the
	// flag); a lone DCT channel with pLinear set skips the curve.
	const plSet = [{ name: 'A' }, { name: 'B', pLinear: true }, { name: 'G', pLinear: true }, { name: 'R', pLinear: true }];
	assertPixels(decodeEXR(writeEXR([{ channels: plSet, compression: DWAA, data: [0, 0, 15, 15], value: alpha, dwa: { dct } }])), expected, 'DWA pLinear color set', 2.5e-3);
	const plY = decodeEXR(writeEXR([{ channels: [{ name: 'Y', pLinear: true }], compression: DWAA, data: [0, 0, 15, 7], dwa: { dct: (_c, x) => ({ dc: halfBits(9 + x), ac: [0xff00] }) } }]));
	assertPixels(plY, (x) => { const v = asHalf((9 + (x & ~7)) / 8); return [v, v, v, 1]; }, 'DWA pLinear Y', 1e-3);
	const gray = decodeEXR(writeEXR([{ channels: [{ name: 'Y' }], compression: DWAB, data: [0, 0, 23, 7], dwa: { dct: (_c, x) => ({ dc: halfBits(9 + x), ac: [0xff00] }) } }]));
	assertPixels(gray, (x) => { const v = lin((9 + (x & ~7)) / 8); return [v, v, v, 1]; }, 'DWA Y alone', 5e-3);
	assert.ok(gray.data[4 * 16]! > 7, 'the curve past 1');
});

test('decodeEXR: mip levels, display windows, multi-part files, layers, luminance-chroma, deep images and cube environments', () => {
	// Tiled mipmaps, rounding down: each level comes along, at its size.
	const level = (c: number, x: number, y: number, l: number): number => (c === 0 ? 1 : asHalf(l + x / 16 + y / 64 + c / 4));
	const mip = decodeEXR(writeEXR([{ channels: RGBA, compression: ZIP, data: [0, 0, 12, 8], tiles: { w: 4, h: 4, mode: 1 }, value: (c, x, y, l) => level(c, x, y, l) }]));
	assert.deepEqual([mip.width, mip.height, mip.mipmaps?.map((m) => m.length / 4)], [13, 9, [6 * 4, 3 * 2, 1 * 1]]);
	mip.mipmaps!.forEach((m, k) => {
		const w = [6, 3, 1][k]!;
		for (let i = 0; i < m.length / 4; i++) assert.equal(m[i * 4], level(3, i % w, Math.floor(i / w), k + 1), `level ${k + 1}`);
	});
	// Ripmaps: the GPU's mip level l is ripmap level l both ways (past an axis's last level, its last: 16 × 4 has 5
	// levels across, 3 down).
	const rip = (c: number, lx: number, ly: number): number => (c === 0 ? 1 : asHalf(lx + ly / 8 + c / 32));
	for (const [w, h, sizes] of [[13, 9, [[6, 4], [3, 2], [1, 1]]], [16, 4, [[8, 2], [4, 1], [2, 1], [1, 1]]]] as const) {
		const t = decodeEXR(writeEXR([{ channels: RGBA, compression: PIZ, data: [0, 0, w - 1, h - 1], tiles: { w: 4, h: 4, mode: 2 }, value: (c, _x, _y, lx, ly) => rip(c, lx, ly) }]));
		assert.deepEqual(t.mipmaps?.map((m) => m.length / 4), sizes.map(([a, b]) => a * b), `ripmap ${w} × ${h} mips`);
		t.mipmaps!.forEach((m, k) => {
			const want = [rip(3, k + 1, Math.min(k + 1, Math.floor(Math.log2(h)))), rip(2, k + 1, Math.min(k + 1, Math.floor(Math.log2(h)))), rip(1, k + 1, Math.min(k + 1, Math.floor(Math.log2(h)))), 1];
			for (let i = 0; i < m.length; i++) assert.equal(m[i], want[i % 4], `ripmap ${w} × ${h} mip ${k + 1}`);
		});
		assertPixels(t, () => [rip(3, 0, 0), rip(2, 0, 0), rip(1, 0, 0), 1], `ripmap ${w} × ${h} level 0`);
	}
	// Any one level, as stored (no mipmaps): a ripmap's [x, y], a mip level n.
	const ripFile = writeEXR([{ channels: RGBA, compression: ZIP, data: [0, 0, 12, 8], tiles: { w: 4, h: 4, mode: 2 }, value: (c, _x, _y, lx, ly) => rip(c, lx, ly) }]);
	const r20 = decodeEXR(ripFile, { level: [2, 0] });
	assert.deepEqual([r20.width, r20.height, r20.mipmaps], [3, 9, undefined]);
	assertPixels(r20, () => [rip(3, 2, 0), rip(2, 2, 0), rip(1, 2, 0), 1], 'ripmap level [2, 0]');
	const r03 = decodeEXR(ripFile, { level: [0, 3] });
	assert.deepEqual([r03.width, r03.height], [13, 1]);
	assertPixels(r03, () => [rip(3, 0, 3), rip(2, 0, 3), rip(1, 0, 3), 1], 'ripmap level [0, 3]');
	const m2 = decodeEXR(writeEXR([{ channels: RGBA, compression: ZIP, data: [0, 0, 12, 8], tiles: { w: 4, h: 4, mode: 1 }, value: (c, x, y, l) => level(c, x, y, l) }]), { level: 2 });
	assert.deepEqual([m2.width, m2.height, m2.mipmaps], [3, 2, undefined]);
	assertPixels(m2, (x, y) => [level(3, x, y, 2), level(2, x, y, 2), level(1, x, y, 2), 1], 'mip level 2');
	assert.throws(() => decodeEXR(ripFile, { level: [4, 0] }), /no level \[4,0\] \(it has 4 × 4 ripmap levels, \[x, y\]\)/);
	assert.throws(() => decodeEXR(ripFile, { level: 1 }), /no level 1 /);
	assert.throws(() => decodeEXR(writeEXR([{ channels: RGBA, data: [0, 0, 3, 3], value: smooth }]), { level: 1 }), /no level 1 \(it has one level, 0\)/);
	assert.throws(() => decodeEXR(writeEXR([{ channels: RGBA, compression: ZIP, data: [0, 0, 12, 8], tiles: { w: 4, h: 4, mode: 1 }, value: () => 0 }]), { level: [1, 0] }), /mip levels 0 to 3/);

	// Mip levels rounded up: as stored when their sizes are the GPU's (a power of two)...
	const up16 = decodeEXR(writeEXR([{ channels: RGBA, compression: PIZ, data: [0, 0, 15, 7], tiles: { w: 4, h: 4, mode: 1, round: 1 }, value: (c, x, y, l) => level(c, x, y, l) }]));
	assert.deepEqual(up16.mipmaps?.map((m) => m.length / 4), [8 * 4, 4 * 2, 2 * 1, 1 * 1]);
	up16.mipmaps!.forEach((m, k) => {
		const w = 8 >> k;
		for (let i = 0; i < m.length / 4; i++) assert.equal(m[i * 4], level(3, i % w, Math.floor(i / w), k + 1), `rounded-up level ${k + 1}`);
	});
	// ...else resampled to them: 13 × 9 stores 7 × 5, 4 × 3, 2 × 2, 1 × 1; the GPU wants 6 × 4, 3 × 2, 1 × 1.
	const flat = (c: number, l: number): number => (c === 0 ? 1 : asHalf(l + c / 4));
	const up13 = decodeEXR(writeEXR([{ channels: RGBA, compression: ZIP, data: [0, 0, 12, 8], tiles: { w: 4, h: 4, mode: 1, round: 1 }, value: (c, _x, _y, l) => flat(c, l) }]));
	assert.deepEqual(up13.mipmaps?.map((m) => m.length / 4), [6 * 4, 3 * 2, 1 * 1]);
	up13.mipmaps!.forEach((m, k) => {
		for (let i = 0; i < m.length; i++) assert.ok(Math.abs(m[i]! - [flat(3, k + 1), flat(2, k + 1), flat(1, k + 1), 1][i % 4]!) < 1e-6, `resampled level ${k + 1}`);
	});
	const stored = decodeEXR(writeEXR([{ channels: RGBA, compression: ZIP, data: [0, 0, 12, 8], tiles: { w: 4, h: 4, mode: 1, round: 1 }, value: (c, _x, _y, l) => flat(c, l) }]), { level: 1 });
	assert.deepEqual([stored.width, stored.height], [7, 5], 'level 1 as stored, rounded up');

	// The display window is the image; past the data window, transparent black.
	const shown = decodeEXR(writeEXR([{ channels: RGBA, compression: ZIP, data: [2, 1, 9, 4], display: [0, 0, 11, 5], value: smooth }]));
	assert.deepEqual([shown.width, shown.height], [12, 6]);
	assertPixels(shown, (x, y) => (x < 2 || x > 9 || y < 1 || y > 4 ? [0, 0, 0, 0] : [3, 2, 1, 0].map((c) => asHalf(smooth(c, x, y)))), 'display window');
	const cropped = decodeEXR(writeEXR([{ channels: RGBA, data: [0, 0, 9, 9], display: [5, 6, 7, 7], value: smooth }]));
	assertPixels(cropped, (x, y) => [3, 2, 1, 0].map((c) => asHalf(smooth(c, x + 5, y + 6))), 'display window inside the data window');

	// Multi-part: the first image part by default (not the deep one before it), or one by index or name.
	const parts: WPart[] = [
		{ name: 'depth', channels: [{ name: 'Z', type: 2 }], data: [0, 0, 3, 3], deep: { count: () => 1, value: () => 1 } },
		{ name: 'beauty', channels: RGBA, compression: PIZ, data: [0, 0, 5, 4], value: smooth },
		{ name: 'other', channels: RGBA, compression: ZIP, tiles: { w: 4, h: 4 }, data: [0, 0, 5, 4], value: (c) => c / 4 },
	];
	const multi = writeEXR(parts);
	assertPixels(decodeEXR(multi), (x, y) => [3, 2, 1, 0].map((c) => asHalf(smooth(c, x, y))), 'multi-part default');
	assertPixels(decodeEXR(multi, { part: 'other' }), () => [0.75, 0.5, 0.25, 0], 'multi-part by name');
	assertPixels(decodeEXR(multi, { part: 2 }), () => [0.75, 0.5, 0.25, 0], 'multi-part by index');
	assert.throws(() => decodeEXR(multi, { part: 'nope' }), /no part "nope" \(it has 3: "depth", "beauty", "other"\)/);
	assert.throws(() => decodeEXR(multi, { part: 0 }), /no color channels \(it has: Z\)/);

	// Layers: the channels with no layer by default, or a named one; a file whose color is all in a layer reads it.
	const layered = [{ name: 'B' }, { name: 'G' }, { name: 'R' }, { name: 'left.B' }, { name: 'left.G' }, { name: 'left.R' }];
	const byLayer = (c: number): number => [0.1, 0.2, 0.3, 0.4, 0.5, 0.6][c]!;
	const lf = writeEXR([{ channels: layered, compression: ZIPS, data: [0, 0, 2, 2], value: byLayer }]);
	assertPixels(decodeEXR(lf), () => [0.3, 0.2, 0.1, 1].map(asHalf), 'no layer');
	assertPixels(decodeEXR(lf, { layer: 'left' }), () => [0.6, 0.5, 0.4, 1].map(asHalf), 'layer left');
	assert.throws(() => decodeEXR(lf, { layer: 'right' }), /no layer "right" \(it has: \(none\), left\)/);
	assertPixels(decodeEXR(writeEXR([{ channels: layered.slice(3), data: [0, 0, 2, 2], value: (c) => byLayer(c + 3) }])), () => [0.6, 0.5, 0.4, 1].map(asHalf), 'only a layer');

	// Luminance-chroma: Y, with RY and BY at half resolution each way (chroma that's linear in x and y, so
	// bilinear upsampling gives it back), turned to RGB with the chromaticities' luminance weights.
	const yc = [{ name: 'BY', xs: 2, ys: 2 }, { name: 'RY', xs: 2, ys: 2 }, { name: 'Y' }];
	const Yv = (x: number, y: number): number => 0.5 + x / 20 + y / 40;
	const ry = (x: number, y: number): number => 0.2 - x / 50 + y / 100;
	const by = (x: number, y: number): number => -0.1 + x / 80 - y / 60;
	const ycValue = (c: number, x: number, y: number): number => (c === 0 ? by(x, y) : c === 1 ? ry(x, y) : Yv(x, y));
	const rgbOf = (x: number, y: number, w: readonly number[]): number[] => {
		const r = (ry(x, y) + 1) * Yv(x, y), b = (by(x, y) + 1) * Yv(x, y);
		return [r, (Yv(x, y) - r * w[0]! - b * w[2]!) / w[1]!, b, 1];
	};
	// 9 × 7: the last column and row hold chroma samples, so there's nothing to extrapolate.
	const rec709 = [0.212639, 0.715169, 0.072192];
	assertPixels(decodeEXR(writeEXR([{ channels: yc, compression: PIZ, data: [0, 0, 8, 6], value: ycValue }])), (x, y) => rgbOf(x, y, rec709), 'Y, RY, BY (Rec. 709)', 3e-3);
	// OpenEXR's XYZ "primaries" (red and blue at y = 0): green is Y.
	const xyz = [1, 0, 0, 1, 0, 0, 1 / 3, 1 / 3];
	assertPixels(decodeEXR(writeEXR([{ channels: yc, compression: ZIP, data: [0, 0, 8, 6], chroma: xyz, value: ycValue }])), (x, y) => rgbOf(x, y, [0, 1, 0]), 'Y, RY, BY (XYZ)', 3e-3);
	assertPixels(decodeEXR(writeEXR([{ channels: [{ name: 'Y' }], data: [0, 0, 3, 3], value: (_c, x) => x / 4 }])), (x) => [x / 4, x / 4, x / 4, 1], 'Y alone: gray');

	// Deep: each pixel's samples, sorted by depth and composited front to back (premultiplied color).
	const deep = decodeEXR(
		writeEXR([
			{
				channels: [{ name: 'A' }, { name: 'B' }, { name: 'G' }, { name: 'R' }, { name: 'Z', type: 2 }],
				compression: ZIP,
				data: [0, 0, 5, 20],
				deep: {
					// None, one or two samples; the farther one written first.
					count: (x) => x % 3,
					value: (c, x, _y, s) => {
						const front = (x % 3 === 2 ? 1 - s : s) === 0;
						return c === 4 ? (front ? 1 : 5) : c === 0 ? (front ? 0.5 : 1) : front ? 0.25 * c : 0.125;
					},
				},
			},
		]),
	);
	assertPixels(
		deep,
		// Nothing; the front sample alone; the front one over the back one.
		(x) => (x % 3 === 0 ? [0, 0, 0, 0] : x % 3 === 1 ? [0.75, 0.5, 0.25, 0.5] : [0.75 + 0.0625, 0.5 + 0.0625, 0.25 + 0.0625, 1]),
		'deep',
	);

	// A cube environment (OpenEXR's six faces, one under another) becomes a cube texture, each GPU texel taking
	// the pixel nearest its direction, turned as ather3d turns a lat-long image. Each pixel here stores its
	// direction as OpenEXR defines it (ImfCubeMap's direction()).
	const s = 4;
	const exrDir = (px: number, py: number): number[] => {
		const f = Math.floor(py / s), ly = py - f * s;
		const [u, v] = f === 0 ? [s - 1 - ly, px] : f === 1 ? [s - 1 - ly, s - 1 - px] : f === 2 ? [px, s - 1 - ly] : f === 3 ? [px, ly] : f === 4 ? [s - 1 - px, s - 1 - ly] : [px, s - 1 - ly];
		const [a, b] = [(u / (s - 1)) * 2 - 1, (v / (s - 1)) * 2 - 1];
		const d = f < 2 ? [f ? -1 : 1, a, b] : f < 4 ? [a, f === 2 ? 1 : -1, b] : [a, b, f === 4 ? 1 : -1];
		const l = Math.hypot(...d);
		return d.map((c) => c / l);
	};
	const cube = decodeEXR(writeEXR([{ channels: [{ name: 'B', type: 2 }, { name: 'G', type: 2 }, { name: 'R', type: 2 }], compression: ZIP, data: [0, 0, s - 1, 6 * s - 1], envmap: 1, value: (c, x, y) => exrDir(x, y)[2 - c]! }]));
	assert.deepEqual([cube.width, cube.height, cube.cube, cube.data.length], [s, s, true, s * s * 6 * 4]);
	const all = Array.from({ length: 6 * s * s }, (_, i) => exrDir(i % s, Math.floor(i / s)));
	for (let f = 0; f < 6; f++)
		for (let i = 0; i < s * s; i++) {
			const cx = (((i % s) + 0.5) / s) * 2 - 1, cy = ((Math.floor(i / s) + 0.5) / s) * 2 - 1;
			// The GPU's direction of this texel (as pmrem's faceDir), and OpenEXR's for it: (-z, y, x).
			const g = [[1, -cy, -cx], [-1, -cy, cx], [cx, 1, cy], [cx, -1, -cy], [cx, -cy, 1], [-cx, -cy, -1]][f]!;
			const want = [-g[2]!, g[1]!, g[0]!];
			const dot = (d: readonly number[]): number => d[0]! * want[0]! + d[1]! * want[1]! + d[2]! * want[2]!;
			const nearest = all.reduce((best, d) => (dot(d) > dot(best) ? d : best));
			const o = (f * s * s + i) * 4;
			assert.deepEqual([...cube.data.subarray(o, o + 3)].map((v) => Math.fround(v)), nearest.map((v) => Math.fround(v)), `face ${f} texel ${i}`);
		}
	// A tiled cube's mip levels (six faces under one another, 4 × 24, 2 × 12, 1 × 6, ...) give the cube's mips.
	const tiledCube = decodeEXR(writeEXR([{ channels: RGBA, compression: ZIP, data: [0, 0, s - 1, 6 * s - 1], tiles: { w: 4, h: 4, mode: 1 }, envmap: 1, value: (c, _x, _y, l) => (c ? l + c / 4 : 1) }]));
	assert.deepEqual([tiledCube.cube, tiledCube.mipmaps?.map((m) => m.length / 4)], [true, [2 * 2 * 6, 1 * 1 * 6]]);
	tiledCube.mipmaps!.forEach((m, k) => {
		for (let i = 0; i < m.length; i++) assert.equal(m[i], [k + 1 + 0.75, k + 1 + 0.5, k + 1 + 0.25, 1][i % 4], `cube mip ${k + 1}`);
	});
});

test('decodeEXR: damaged, cut-short and unsupported files are refused with a clear error', () => {
	const file = writeEXR([{ channels: RGBA, compression: ZIP, data: [0, 0, 20, 40], value: smooth }]);
	assert.throws(() => decodeEXR(new TextEncoder().encode('#?RADIANCE\n')), /decodeEXR: not an OpenEXR file/);
	const v1 = file.slice();
	v1[4] = 1;
	assert.throws(() => decodeEXR(v1), /OpenEXR version 1 is not supported/);
	// Every cut: an ather3d error (never a RangeError, a hang or a half-decoded image).
	for (let n = 0; n < file.length; n += 7) assert.throws(() => decodeEXR(file.subarray(0, n)), /^Error: ather3d: decodeEXR: /, `cut at ${n}`);
	// Damaged bytes, in the header, the chunk table and the data, in files of each compression: decoded or refused.
	let seed = 7;
	const rnd = (): number => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
	for (const compression of [NONE, RLE, ZIPS, ZIP, PIZ, PXR24, B44A, DWAA]) {
		const f = writeEXR([{ channels: RGBA, compression, data: [0, 0, 20, 40], value: smooth, ...(compression === DWAA ? { dwa: { dct: () => ({ dc: halfBits(2), ac: [0xff00] }) } } : {}) }]);
		for (let k = 0; k < 40; k++) {
			const b = f.slice();
			for (let j = 0; j < 1 + (k % 4); j++) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
			try {
				decodeEXR(b);
			} catch (e) {
				assert.match(String(e), /^Error: ather3d: decodeEXR: /, `compression ${compression}, damage ${k}`);
			}
		}
	}
	// A deep chunk whose unpacked size isn't its samples' (here, asking for 4 GB): refused before allocating it.
	const deepFile = writeEXR([{ channels: [{ name: 'A' }, { name: 'Z', type: 2 }], data: [0, 0, 3, 3], deep: { count: () => 1, value: () => 1 } }]);
	const sizeAt = deepFile.length - (4 * 4 + 4 * 6) - 8;
	assert.equal(new DataView(deepFile.buffer).getUint32(sizeAt, true), 4 * 6, 'the last chunk\'s unpacked size');
	new DataView(deepFile.buffer).setUint32(sizeAt + 4, 1, true);
	assert.throws(() => decodeEXR(deepFile), /deep chunk sizes do not match its sample counts/);
	// ...and one whose sizes agree but claim more samples than an image may have pixels (2^27): refused before the
	// data is inflated (a few hundred KB of zlib or Zstandard can claim, and inflate to, gigabytes).
	const many = writeEXR([{ channels: [{ name: 'A' }], data: [0, 0, 0, 0], deep: { count: () => 1, value: () => 1 } }]);
	const mv = new DataView(many.buffer), tableAt = many.length - 2 - 4;
	mv.setInt32(tableAt, 2 ** 27 + 1, true);
	mv.setUint32(tableAt - 8, (2 ** 27 + 1) * 2 % 2 ** 32, true);
	mv.setUint32(tableAt - 4, Math.floor(((2 ** 27 + 1) * 2) / 2 ** 32), true);
	assert.throws(() => decodeEXR(many), /deep image has too many samples \(over 2\^27\)/);
	// Too large to decode: refused before anything is allocated.
	const huge = writeEXR([{ channels: RGBA, data: [0, 0, 0, 0] }]);
	const box = new TextEncoder().encode('dataWindow\0box2i\0');
	const at = huge.findIndex((_, i) => box.every((c, j) => huge[i + j] === c)) + box.length + 4;
	new DataView(huge.buffer).setInt32(at + 8, 99999, true);
	new DataView(huge.buffer).setInt32(at + 12, 99999, true);
	assert.throws(() => decodeEXR(huge), /image is too large \(100000 × 100000\)/);
	assert.throws(() => decodeEXR(writeEXR([{ channels: [{ name: 'Z', type: 2 }], data: [0, 0, 1, 1] }])), /no color channels \(it has: Z\)/);
});

test('decodeEXR: Zstandard and HTJ2K (HTJ2K256, HTJ2K32, LJ2K), once useEXRZstd() and useEXRHTJ2K() add their decoders', () => {
	const mixed = [{ name: 'A' }, { name: 'B', type: 2 }, { name: 'G' }, { name: 'R', type: 2 }] as const;
	const zf = writeEXR([{ channels: mixed, compression: ZSTD, data: [0, 0, 20, 40], value: smooth }]);
	// Before the call: a clear error naming it.
	assert.throws(() => decodeEXR(zf), /ZSTD compression needs useEXRZstd\(\) first/);
	assert.throws(() => decodeEXR(fromBase64(ht256EXR)), /HTJ2K256 compression needs useEXRHTJ2K\(\) first/);
	assert.throws(() => decodeEXR(fromBase64(lj2kEXR)), /LJ2K compression needs useEXRHTJ2K\(\) first/);
	useEXRZstd();
	useEXRHTJ2K();

	// ZSTD, in both of its formats (the second with rows stored as differences), on half and float rows (two
	// segments), luminance-chroma (rows a line doesn't have), tiled mip levels and deep data: as the file stored
	// uncompressed decodes.
	const same = (a: TextureData, b: TextureData, label: string): void => {
		assert.deepEqual([a.width, a.height, a.mipmaps?.length], [b.width, b.height, b.mipmaps?.length], label);
		[a.data, ...(a.mipmaps ?? [])].forEach((d, i) => assert.deepEqual(d, [b.data, ...(b.mipmaps ?? [])][i], `${label} level ${i}`));
	};
	const yc = [{ name: 'BY', xs: 2, ys: 2 }, { name: 'RY', xs: 2, ys: 2 }, { name: 'Y' }];
	const ycValue = (c: number, x: number, y: number): number => (c === 2 ? 0.5 + x / 20 + y / 40 : (c ? 0.2 : -0.1) + x / 80 - y / 60);
	const deepPart = { channels: [{ name: 'A' }, { name: 'R' }, { name: 'Z', type: 2 }], data: [0, 0, 5, 20], deep: { count: (x: number, y: number) => (x + y) % 3, value: (c: number, x: number, _y: number, s: number) => (c === 2 ? 1 + s + x : c ? 0.25 : 0.5) } } as const;
	const cases: Array<[string, Omit<WPart, 'compression' | 'zstd'>]> = [
		['half and float', { channels: mixed, data: [0, 0, 20, 40], value: smooth }],
		['half only', { channels: RGBA, data: [0, 0, 20, 4], value: smooth }],
		['float only', { channels: mixed.filter((c) => 'type' in c), data: [0, 0, 40, 20], value: smooth }],
		['luminance-chroma', { channels: yc, data: [0, 0, 40, 30], value: ycValue }],
		['tiled mip levels', { channels: mixed, data: [0, 0, 12, 8], tiles: { w: 4, h: 4, mode: 1 }, value: (c, x, y, l) => smooth(c, x, y) + l }],
		['deep', deepPart],
	];
	for (const [label, part] of cases)
		for (const zstd of [{ format: 1 }, { format: 2 }, { format: 2, delta: true }] as const) {
			const file = writeEXR([{ ...part, compression: ZSTD, zstd }]), plain = writeEXR([{ ...part, compression: NONE }]);
			if (!part.deep) assert.ok(file.length < plain.length, `${label}: the chunks are compressed`);
			same(decodeEXR(file), decodeEXR(plain), `ZSTD ${label} ${JSON.stringify(zstd)}`);
		}

	// HTJ2K, as OpenEXR wrote it. Lossless HTJ2K256 and HTJ2K32: exact.
	const fh = (x: number, y: number, c: number): number => (((x * 5 + y * 3 + c * 7) % 23) - 11) / 8;
	const ff = (x: number, y: number, c: number): number => Math.fround(fh(x, y, c) * 1000.25 + y * 0.5);
	const ht256 = decodeEXR(fromBase64(ht256EXR));
	assert.deepEqual([ht256.width, ht256.height], [21, 13]);
	assertPixels(ht256, (x, y) => [fh(x, y, 3), fh(x, y, 2), fh(x, y, 1), fh(x, y, 0)], 'HTJ2K256');
	const ht32 = decodeEXR(fromBase64(ht32EXR));
	assert.deepEqual([ht32.width, ht32.height], [9, 40]);
	assertPixels(ht32, (x, y) => [ff(x, y, 2), ff(x, y, 1), ff(x, y, 0), 1], 'HTJ2K32, two chunks');
	const ycHT = [(x: number, y: number) => fh(x / 2, y / 2, 2) / 64, (x: number, y: number) => fh(x / 2, y / 2, 1) / 64, (x: number, y: number) => fh(x, y, 0) * 0.25 + 0.5];
	same(decodeEXR(fromBase64(htYCEXR)), decodeEXR(writeEXR([{ channels: yc, data: [0, 0, 15, 11], value: (c, x, y) => ycHT[c]!(x, y) }])), 'HTJ2K32 luminance-chroma');
	// Lossy LJ2K: close to what was written, and alpha (not a color) exact. Each decodes to the very image
	// OpenEXR decodes (built to round each step, as on x86): checksums of it.
	const fs = (x: number, y: number, c: number): number => 0.5 + 0.4 * Math.sin(x * 0.3 + c) * Math.cos(y * 0.2);
	const checksum = (t: TextureData): string => {
		let h = 0x811c9dc5;
		for (const v of new Uint8Array((t.data as Float32Array).buffer)) h = Math.imul(h ^ v, 0x01000193) >>> 0;
		return h.toString(16);
	};
	for (const [b64, scale, sum, label] of [[lj2kEXR, 1, 'fef59300', 'half'], [lj2kFloatEXR, 1e5, '6fd7ff14', 'float'], [lj2kLegacyEXR, 1, 'dd4febb4', 'by OpenEXR 3.5.1']] as const) {
		const t = decodeEXR(fromBase64(b64));
		assert.deepEqual([t.width, t.height], [23, 19]);
		assertPixels(t, (x, y) => [fs(x, y, 3) * scale, fs(x, y, 2), fs(x, y, 1), fs(x, y, 0)], `LJ2K ${label}`, 3e-2);
		assertPixels(t, (x, y) => { const d = t.data as Float32Array, o = (y * 23 + x) * 4; return [d[o]!, d[o + 1]!, d[o + 2]!, asHalf(fs(x, y, 0))]; }, `LJ2K ${label} alpha`, 1e-3);
		assert.equal(checksum(t), sum, `LJ2K ${label}: OpenEXR's image`);
	}

	// Damaged and cut-short chunks: decoded or refused with an ather3d error, never anything else.
	let seed = 11;
	const rnd = (): number => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
	for (const f of [zf, writeEXR([{ ...deepPart, compression: ZSTD }]), ...[ht256EXR, ht32EXR, lj2kEXR, lj2kLegacyEXR].map(fromBase64)])
		for (let k = 0; k < 60; k++) {
			const head = Math.floor(f.length * 0.15);
			const b = k % 5 === 4 ? f.slice(0, head + Math.floor(rnd() * (f.length - head))) : f.slice();
			if (b.length === f.length) for (let j = 0; j < 1 + (k % 4); j++) b[head + Math.floor(rnd() * (b.length - head))] = Math.floor(rnd() * 256);
			try {
				decodeEXR(b);
			} catch (e) {
				assert.match(String(e), /^Error: ather3d: /, `damage ${k}`);
			}
		}
});

// ---- Clip tools, skeleton helper, depth-test overlay, Three.js skins, morph targets and clips ----

const probe = () => {
	const box = { v: new Float32Array(4) };
	return { owner: box, property: 'v', stride: 1, read: (o: Float32Array) => void (o[0] = box.v[0]!), write: (v: Float32Array) => void (box.v[0] = v[0]!) };
};
const at = (track: KeyframeTrack, t: number, n = 1) => {
	const o = new Float32Array(Math.max(n, 4));
	evaluateTrack(track, t, o);
	return [...o.subarray(0, n)];
};
const slopeAt = (track: KeyframeTrack, t: number, h = 1e-3) => (at(track, t + h)[0]! - at(track, t - h)[0]!) / (2 * h);

test('smoothTrack: Three.js smooth curves, with flat zero-slope ends, natural and wrapping ones, and rotations', () => {
	const lin: KeyframeTrack = { target: probe(), path: 'property', times: new Float32Array([0, 1, 2]), values: new Float32Array([0, 1, 4]), interpolation: 'LINEAR' };
	const tangents = (t: KeyframeTrack) => [...t.values].filter((_, i) => i % 3 !== 1);
	// [in0, out0, in1, out1, in2, out2]: Three.js CubicInterpolant's slopes, worked out by hand.
	assert.deepEqual(tangents(smoothTrack(lin, 'zero-slope')), [0, 0, 2, 2, 0, 0]);
	assert.deepEqual(tangents(smoothTrack(lin, 'zero-curvature')), [0, 1, 2, 2, 3, 0]);
	const flat = smoothTrack(lin);
	assert.equal(flat.interpolation, 'CUBICSPLINE');
	assert.ok(Math.abs(slopeAt(flat, 1.9999, 5e-5)) < 0.01 && Math.abs(slopeAt(flat, 0.0001, 5e-5)) < 0.01, 'flat at both ends');
	assert.deepEqual(at(flat, 1), [1], 'passes through its keys');
	assert.equal(smoothTrack(flat), flat, 'cubic tracks are left alone');
	// Wrap: through the loop point at one speed.
	const loop = smoothTrack({ ...lin, values: new Float32Array([0, 3, 0]) }, 'wrap');
	assert.ok(Math.abs(slopeAt(loop, 0.0005, 5e-4) - slopeAt(loop, 1.9995, 5e-4)) < 0.05);
	// Rotations: keys go on one side of the sphere first, so the curve doesn't swing the long way round.
	const s = Math.SQRT1_2;
	const rot = smoothTrack({ target: new SceneNode(), path: 'rotation', times: new Float32Array([0, 1, 2]), values: new Float32Array([0, 0, 0, 1, 0, 0, -s, -s, 0, 0, -1, 0]), interpolation: 'LINEAR' });
	const mid = at(rot, 1.5, 4);
	assert.ok(mid[2]! > 0.8 && mid[3]! > 0, `stays between 90° and 180° about z: ${mid}`);
});

test('subclip: cuts between keys, keeps every curve exactly, and starts at 0', () => {
	const node = new SceneNode();
	const cubic = smoothTrack({ target: probe(), path: 'property', times: new Float32Array([0, 1, 2, 3]), values: new Float32Array([0, 2, -1, 1]), interpolation: 'LINEAR' }, 'zero-curvature');
	const s = Math.SQRT1_2;
	const clip: AnimationClip = {
		name: 'full',
		duration: 3,
		blendMode: 'additive',
		tracks: [
			cubic,
			{ target: node, path: 'translation', times: new Float32Array([0.5, 2.5]), values: new Float32Array([0, 0, 0, 4, 2, 0]), interpolation: 'LINEAR' },
			{ target: node, path: 'rotation', times: new Float32Array([0, 3]), values: new Float32Array([0, 0, 0, 1, 0, s, 0, s]), interpolation: 'LINEAR' },
			{ target: node, path: 'scale', times: new Float32Array([1, 2]), values: new Float32Array([1, 1, 1, 2, 2, 2]), interpolation: 'STEP' },
		],
	};
	for (const [a, b] of [[0.3, 2.7], [1, 2], [0, 3], [0.2, 0.4], [2.6, 2.9]] as const) {
		const cut = subclip(clip, 'cut', a, b);
		assert.equal(cut.duration, b - a);
		assert.equal(cut.blendMode, 'additive');
		for (let k = 0; k < clip.tracks.length; k++) {
			const n = k === 2 ? 4 : k === 0 ? 1 : 3;
			assert.equal(cut.tracks[k]!.times[0], 0, 'starts at 0');
			for (let t = 0.013; t <= b - a; t += 0.05)
				at(cut.tracks[k]!, t, n).forEach((v, c) => assert.ok(Math.abs(v - at(clip.tracks[k]!, t + a, n)[c]!) < 1e-5, `track ${k} [${a}, ${b}] at ${t}`));
		}
	}
	// Starting before a cubic track's first key: the curve is flat out there, and stays so.
	// Keys [in, value, out]: 5 into the first key and out of the last, which the curve never uses.
	const ends: KeyframeTrack = { target: probe(), path: 'property', times: new Float32Array([1, 2]), values: new Float32Array([5, 0, 1, 1, 2, 5]), interpolation: 'CUBICSPLINE' };
	const early = subclip({ name: 'e', duration: 3, tracks: [ends] }, 'e', 0, 3);
	for (const t of [0, 0.5, 0.99]) assert.ok(Math.abs(at(early.tracks[0]!, t)[0]!) < 1e-6, `flat before the first key, at ${t}`);
	for (const t of [2.01, 2.5, 3]) assert.ok(Math.abs(at(early.tracks[0]!, t)[0]! - 2) < 1e-6, `flat after the last key, at ${t}`);
	assert.throws(() => subclip(clip, 'x', 2, 1), /before start/);
});

test('retargetClip and groupClip: one clip on copies of a hierarchy (Three.js AnimationObjectGroup)', () => {
	const rig = (tag: string, extra = false) => {
		const root = new SceneNode({ name: `root${tag}` });
		const hip = new SceneNode({ name: 'Hip' });
		const arm = new SceneNode({ name: 'Arm' });
		root.add(hip);
		if (extra) hip.add(new SceneNode({ name: 'Pouch' }));
		hip.add(arm);
		return { root, hip, arm };
	};
	const src = rig('A'), b = rig('B', true), c = rig('C');
	c.root.children[0]!.children[0]!.dispose(); // c has no arm
	const outside = new SceneNode({ name: 'Elsewhere' });
	const light = { intensity: 1 };
	const clip: AnimationClip = {
		name: 'wave',
		duration: 1,
		tracks: [
			{ target: src.hip, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 0, 2, 0]), interpolation: 'LINEAR' },
			{ target: src.arm, path: 'scale', times: new Float32Array([0, 1]), values: new Float32Array([1, 1, 1, 3, 3, 3]), interpolation: 'LINEAR' },
			{ target: outside, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 1, 0, 0]), interpolation: 'LINEAR' },
			{ target: scalarProperty(light, 'intensity'), path: 'property', times: new Float32Array([0, 1]), values: new Float32Array([1, 5]), interpolation: 'LINEAR' },
		],
	};
	const onB = retargetClip(clip, src.root, b.root);
	assert.equal(onB.tracks.length, 4);
	assert.equal(onB.tracks[0]!.target, b.hip);
	assert.equal(onB.tracks[1]!.target, b.arm, 'found by name though its index moved');
	assert.equal(onB.tracks[2], clip.tracks[2], 'nodes outside the source hierarchy stay');
	assert.equal(retargetClip(clip, src.root, c.root).tracks.length, 3, 'tracks of missing nodes are left out');

	const group = groupClip(clip, src.root, [b.root, c.root], 'crowd');
	assert.equal(group.name, 'crowd');
	assert.equal(group.tracks.filter((t) => t === clip.tracks[3]).length, 1, 'shared tracks once');
	const mixer = new AnimationMixer();
	mixer.clipAction(group).play();
	mixer.setTime(0.5);
	assert.deepEqual([...b.hip.position], [0, 1, 0]);
	assert.deepEqual([...c.root.children[0]!.position], [0, 1, 0]);
	assert.deepEqual([...b.arm.scale], [2, 2, 2]);
	assert.deepEqual([...src.hip.position], [0, 0, 0], 'the source is not moved');
	assert.equal(light.intensity, 3);
	mixer.dispose();
});

test('AnimationClip.blendMode: makeClipAdditive marks its clips, and their actions play additively', () => {
	const node = new SceneNode();
	const clip: AnimationClip = { name: 'nod', duration: 1, tracks: [{ target: node, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([1, 0, 0, 2, 0, 0]), interpolation: 'LINEAR' }] };
	const additive = makeClipAdditive(clip);
	assert.equal(additive.blendMode, 'additive');
	const mixer = new AnimationMixer();
	assert.equal(mixer.clipAction(additive).blendMode, 'additive');
	assert.equal(mixer.clipAction(clip).blendMode, 'normal');
	mixer.dispose();
});

class PipelineLog extends HeadlessMockBackend {
	readonly descs = new Map<GPUPipelineRef, PipelineDescriptor>();
	readonly bound: PipelineDescriptor[] = [];
	override createPipeline(desc: PipelineDescriptor): GPUPipelineRef {
		const ref = super.createPipeline(desc);
		this.descs.set(ref, desc);
		return ref;
	}
	override bindPipeline(p: GPUPipelineRef): void {
		super.bindPipeline(p);
		this.bound.push(this.descs.get(p)!);
	}
}

test('material depthTest: false draws over everything, after every other mesh and farthest first; depthWrite sets depth writes', async () => {
	const backend = new PipelineLog();
	const renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 10], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const mesh = (name: string, z: number, mat: MaterialData) =>
		scene.add(new SceneNode({ name, position: [0, 0, z], attachment: { kind: 'mesh', geometry: box, material: registerMaterial(scene, name, mat), castShadow: false, receiveShadow: false } }));
	mesh('NearOverlay', 5, unlitMaterial({ baseColor: [1, 0, 0, 1], depthTest: false, depthWrite: false }));
	mesh('FarOverlay', -5, unlitMaterial({ baseColor: [0, 1, 0, 1], depthTest: false, depthWrite: true }));
	mesh('Glass', 0, pbrMaterial({ baseColor: [1, 1, 1, 0.5], alphaMode: 'blend', depthWrite: true }));
	mesh('Solid', -2, pbrMaterial({ depthWrite: false }));
	renderer.render(scene, cam, 1);
	const main = backend.bound.filter((d) => !d.shadowPass);
	const labels = main.map((d) => d.label);
	const overlays = main.filter((d) => d.depthTest === false);
	assert.equal(overlays.length, 2);
	assert.deepEqual(main.slice(-2), overlays, `overlays draw last: ${labels}`);
	assert.ok(main.some((d) => d.depthTest !== false && d.depthWrite === true && d.alphaBlend === true), 'a blended mesh can write depth');
	assert.ok(main.some((d) => d.depthTest !== false && d.depthWrite === false && !d.alphaBlend), 'an opaque one can skip it');
	// Farthest first: the green overlay (depthWrite: true) is the farther one.
	assert.deepEqual(overlays.map((d) => d.depthWrite), [true, false]);
});

test('createSkeletonHelper: bones from each joint to its child joints, that follow the pose, on top by default', async () => {
	const backend = new PipelineLog();
	const renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const j0 = new SceneNode({ name: 'j0' });
	const j1 = new SceneNode({ name: 'j1', position: [0, 2, 0] });
	const j2 = new SceneNode({ name: 'j2', position: [1, 1, 0] });
	const j3 = new SceneNode({ name: 'j3', position: [0, -1, 0] });
	const notJoint = new SceneNode({ name: 'prop', position: [5, 0, 0] });
	j0.add(j1);
	j1.add(j2);
	j1.add(j3);
	j1.add(notJoint);
	scene.add(j0);
	const liveBefore = scene.registry.liveCount;
	const helper = createSkeletonHelper(scene, renderer, { joints: [j0, j1, j2, j3] });
	assert.equal(helper.bones.length, 3, 'j0→j1, j1→j2, j1→j3; not to a node that is not a joint');
	const tip = (bone: SceneNode) => {
		const m = bone.worldMatrix;
		return [m[4]! + m[12]!, m[5]! + m[13]!, m[6]! + m[14]!];
	};
	const close = (a: number[], b: ArrayLike<number>) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) < 1e-5, `${a} vs ${[...Array.from(b)]}`));
	scene.update();
	close(tip(helper.bones[1]!), [1, 3, 0]);
	close(tip(helper.bones[2]!), [0, 1, 0], );
	// A joint moving away from its parent: the bone re-aims at the next update.
	j2.setPosition(-2, 0, 0);
	j0.setQuaternion(0, 0, Math.SQRT1_2, Math.SQRT1_2);
	scene.update();
	const w = j2.worldMatrix;
	close(tip(helper.bones[1]!), [w[12]!, w[13]!, w[14]!]);
	const material = (helper.bones[0]!.attachment as { material: { value: MaterialData } }).material.value;
	assert.equal(material.depthTest, false);
	cam: {
		const cam = new SceneNode({ name: 'Cam', position: [0, 0, 10], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
		scene.add(cam);
		renderer.render(scene, cam, 1);
		assert.equal(backend.recordedPasses.at(-1)!.drawCalls, 3);
		helper.visible = false;
		renderer.render(scene, cam, 1);
		assert.equal(backend.recordedPasses.at(-1)!.drawCalls, 0);
		cam.dispose();
		break cam;
	}
	const skinned = createSkeletonHelper(scene, renderer, j0, { onTop: false, color: [1, 0, 0] });
	assert.equal(skinned.bones.length, 0, 'a node with no skinned meshes has no bones');
	skinned.dispose();
	helper.dispose();
	assert.equal(j1.children.length, 3, 'the bones are gone');
	assert.equal(scene.registry.liveCount, liveBefore, 'and so are their geometry and material');
});

const m4 = (e: number[]) => ({ elements: e });
const translate = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const threeNode = (name: string, extra: Partial<ThreeObject3DLike> = {}, pos = [0, 0, 0]): ThreeObject3DLike => ({
	...xform(),
	position: { x: pos[0]!, y: pos[1]!, z: pos[2]! },
	name,
	children: [],
	...extra,
});

/** A Three.js-shaped scene: two bones, a skinned and morphed mesh, a light, and the clips given. */
function skinnedThreeScene(animations: ThreeAnimationClipLike[] = []) {
	const b1 = threeNode('Forearm', { uuid: 'uuid-forearm' }, [0, 1, 0]);
	const b0 = threeNode('Upper Arm', { children: [b1] });
	const positions = new Float32Array([0, 0, 0, 0, 1, 0, 0, 2, 0]);
	const geometry: ThreeGeometryLike = {
		attributes: {
			position: { array: positions, itemSize: 3 },
			normal: { array: new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0]), itemSize: 3 },
			skinIndex: { array: new Uint8Array([0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0]), itemSize: 4 },
			skinWeight: { array: new Uint8Array([255, 0, 0, 0, 128, 127, 0, 0, 255, 0, 0, 0]), itemSize: 4, normalized: true },
		},
		index: { array: new Uint16Array([0, 1, 2]), itemSize: 1 },
		// Whole shapes, Three.js's default.
		morphAttributes: { position: [{ array: new Float32Array([1, 0, 0, 1, 1, 0, 1, 2, 0]), itemSize: 3 }, { array: positions.map((v, i) => v + (i === 7 ? 0.5 : 0)), itemSize: 3 }] },
	};
	const material: ThreeMaterialLike = { ...stdLikeMaterial(), emissive: { r: 1, g: 0.5, b: 0 }, emissiveIntensity: 2, depthWrite: false };
	const mesh = threeNode('Arm Mesh', {
		geometry,
		material,
		skeleton: { bones: [b0, b1], boneInverses: [m4(translate(0, 0, 0)), m4(translate(0, -1, 0))] },
		// Bound where it stands: at x = 3, twice its size.
		bindMatrix: m4([2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 3, 0, 0, 1]),
		morphTargetInfluences: [0.25, 0],
		morphTargetDictionary: { wide: 0, tall: 1 },
		scale: { x: 2, y: 2, z: 2 },
	}, [3, 0, 0]);
	const lamp = threeNode('Lamp', { type: 'HemisphereLight', intensity: Math.PI, color: { r: 1, g: 1, b: 1 }, groundColor: { r: 0, g: 0, b: 0 } });
	const root = threeNode('Rig', { children: [b0, mesh, lamp], animations });
	return { root, b0, b1, mesh, material };
}

test('importThreeScene: skinned meshes, normalized weights, whole-shape and offset morph targets, depth flags', () => {
	using scene = new SceneGraph();
	const { root } = skinnedThreeScene();
	const imported = importThreeScene(root, scene);
	const [upper, mesh] = imported.children as [SceneNode, SceneNode];
	const att = mesh.attachment as Extract<NonNullable<SceneNode['attachment']>, { kind: 'mesh' }>;
	assert.deepEqual(att.skin!.joints, [upper, upper.children[0]]);
	// Inverse bind matrix = boneInverse · bindMatrix.
	assert.deepEqual([...att.skin!.inverseBindMatrices!.subarray(16)], [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 3, -1, 0, 1]);
	const g = att.geometry.value;
	assert.ok(g.joints instanceof Uint16Array && g.joints[1] === 1);
	assert.ok(Math.abs(g.weights![4]! - 128 / 255) < 1e-7 && g.weights instanceof Float32Array);
	assert.deepEqual([...g.morphTargets![0]!.positions!], [1, 0, 0, 1, 0, 0, 1, 0, 0], 'whole shapes become offsets');
	assert.deepEqual([...g.morphTargets![1]!.positions!].map((v) => Math.round(v * 10) / 10), [0, 0, 0, 0, 0, 0, 0, 0.5, 0]);
	assert.deepEqual([...att.morphWeights!], [0.25, 0]);
	assert.equal(att.material.value.depthWrite, false);
	assert.equal(importThreeMaterial({ depthTest: false }).depthTest, false);
	// The deformed mesh at rest is the bound pose, moved by the morph.
	scene.update();
	const out = new Float32Array(9);
	deformGeometry(g, att.morphWeights, att.skin, mesh.worldMatrix, out, new Float32Array(9));
	assert.deepEqual([...out].map((v) => Math.round(v * 1e5) / 1e5), [0.25, 0, 0, 0.25, 1, 0, 0.25, 2, 0]);
	// Offset targets stay as they are; no skeleton, no skin.
	const rel = importThreeGeometry({ attributes: { position: { array: new Float32Array(3), itemSize: 3 } }, morphTargetsRelative: true, morphAttributes: { position: [{ array: new Float32Array([1, 2, 3]), itemSize: 3 }] } });
	assert.deepEqual([...rel.morphTargets![0]!.positions!], [1, 2, 3]);
	assert.equal(rel.joints, undefined);
});

test('importThreeAnimations: Three.js clips bound as Three.js binds them, every interpolation, and a list of what it skips', () => {
	const track = (name: string, times: number[], values: number[], more: Partial<ThreeKeyframeTrackLike> = {}): ThreeKeyframeTrackLike => ({ name, times, values, ...more } as ThreeKeyframeTrackLike);
	const clip: ThreeAnimationClipLike = {
		name: 'wave',
		duration: -1,
		tracks: [
			track('Upper_Arm.quaternion', [0, 2], [0, 0, 0, 1, 0, 0, 1, 0], { getInterpolation: () => 2301 }), // no node is called that
			track('Rig/Forearm.position', [0, 1, 2], [0, 1, 0, 0, 2, 0, 0, 1, 0], { interpolation: 2302, type: 'vector' }),
			track('uuid-forearm.scale', [0, 1], [1, 1, 1, 2, 2, 2], { interpolation: 2300 }),
			track('Arm Mesh.morphTargetInfluences[tall]', [0, 2], [0, 1]),
			track('Arm Mesh.morphTargetInfluences', [0, 2], [0, 0, 1, 1]),
			track('Arm Mesh.material.emissiveIntensity', [0, 2], [2, 4]),
			track('Arm Mesh.material.color', [0, 2], [1, 1, 1, 0, 0, 0]),
			track('Arm Mesh.material.metalness', [0, 2], [0, 1]),
			track('Arm Mesh.map.offset', [0, 1], [0, 0, 1, 1]),
			track('Arm Mesh.material.map.offset', [0, 1], [0, 0, 1, 1]), // Three.js reads this as node "Arm Mesh.material"
			track('Lamp.intensity', [0, 2], [Math.PI, 3 * Math.PI]),
			track('Lamp.color', [0, 2], [1, 1, 1, 1, 0, 0]),
			track('Lamp.distance', [0, 1], [1, 2]),
			track('Arm Mesh.visible', [0, 1], [1, 0], { ValueTypeName: 'bool' }),
			track('Arm Mesh.position[x]', [0, 1], [0, 1]),
			track('Arm Mesh.__proto__', [0, 1], [0, 1]),
			track('.bones[Forearm].quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]), // the root has no skeleton
			track('cubic.position', [0, 1], [0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0, 2, 2, 2, 0, 0, 0], { createInterpolant: { isInterpolantFactoryMethodGLTFCubicSpline: true } }),
		],
	};
	const additive: ThreeAnimationClipLike = { name: 'breathe', duration: 1.5, blendMode: 2501, tracks: [] };
	const { root, mesh: threeMesh } = skinnedThreeScene([clip, additive]);
	(threeMesh.children as ThreeObject3DLike[]).push(threeNode('cubic'));
	using scene = new SceneGraph();
	const imported = importThreeScene(root, scene);
	assert.throws(() => importThreeAnimations(new SceneNode()), /importThreeScene/);
	const { clips, skipped } = importThreeAnimations(imported);
	assert.deepEqual(
		skipped.map((s) => `${s.track}: ${s.reason}`),
		[
			'Upper_Arm.quaternion: no object of this name',
			'Arm Mesh.map.offset: no texture there',
			'Arm Mesh.material.map.offset: no object of this name',
			'Lamp.distance: hemisphere-light has no distance',
			'Arm Mesh.__proto__: Three.js refuses to bind this property',
			'.bones[Forearm].quaternion: no bone of this name',
		],
	);
	const [wave, breathe] = clips as [AnimationClip, AnimationClip];
	assert.equal(wave.duration, 2, 'a negative duration runs to the last key');
	assert.equal(breathe.blendMode, 'additive');
	assert.equal(breathe.duration, 1.5);
	assert.deepEqual(wave.tracks.map((t) => t.interpolation), ['CUBICSPLINE', 'STEP', 'LINEAR', 'LINEAR', 'LINEAR', 'LINEAR', 'LINEAR', 'LINEAR', 'LINEAR', 'STEP', 'LINEAR', 'CUBICSPLINE']);
	// Bone tracks through the mesh's skeleton.
	const viaMesh = importThreeAnimations(imported, [{ name: 'b', tracks: [clip.tracks.find((t) => t.name.startsWith('.bones'))!] }], { root: threeMesh });
	assert.equal(viaMesh.skipped.length, 0);

	const [upper, mesh, lamp] = imported.children as [SceneNode, SceneNode, SceneNode];
	const forearm = upper.children[0]!;
	const mixer = new AnimationMixer();
	mixer.clipAction(wave).play();
	mixer.setTime(1);
	const att = mesh.attachment as Extract<NonNullable<SceneNode['attachment']>, { kind: 'mesh' }>;
	const mat = att.material.value;
	assert.deepEqual([...forearm.position], [0, 2, 0]);
	assert.deepEqual([...forearm.scale], [2, 2, 2]);
	assert.equal(mesh.visible, false);
	assert.deepEqual([...mesh.position], [1, 0, 0], 'one component, the others kept');
	assert.deepEqual([...att.morphWeights!], [0.5, 0.5], 'the whole-array track sets both; the named one, blended with it on its own target, is set after');
	assert.deepEqual(mat.emissiveFactor, [3, 1.5, 0]);
	assert.deepEqual([...mat.baseColor], [0.5, 0.5, 0.5, 1]);
	assert.equal(mat.metallic, 0.5);
	const light = lamp.attachment as { intensity: number; skyColor: number[] };
	assert.ok(Math.abs(light.intensity - 2) < 1e-6, 'ambient intensity divided by π, as when imported');
	assert.deepEqual(light.skyColor, [1, 0.5, 0.5]);
	// Smooth (zero-slope by default): flat at the ends, through its keys.
	const smooth = wave.tracks[0]!;
	assert.ok(Math.abs(at(smooth, 0.999, 3)[1]! - at(smooth, 1, 3)[1]!) < 1e-5 && Math.abs(slopeAt(smooth, 1.9999, 5e-5)) < 0.01);
	const curved = importThreeAnimations(imported, [clip], { smoothEnding: 'zero-curvature' }).clips[0]!.tracks[0]!;
	assert.ok(Math.abs(at(curved, 1.95, 3)[1]! - at(smooth, 1.95, 3)[1]!) > 1e-3);
	mixer.dispose();
});

test('importThreeAnimations: Euler rotations, texture transforms, cameras, one component, visible, name', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	using white = uploadTexture(scene, renderer, 'T', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([255, 255, 255, 255]) });
	const track = (name: string, times: number[], values: (number | boolean | string)[], more: Partial<ThreeKeyframeTrackLike> = {}): ThreeKeyframeTrackLike => ({ name, times, values, ...more });
	const geometry: ThreeGeometryLike = { attributes: { position: { array: new Float32Array(9), itemSize: 3 } } };
	// One texture on two materials; its matrix is fixed (matrixAutoUpdate off), which Three.js would keep even when animated.
	const tex: ThreeTextureLike = { offset: { x: 0, y: 0 }, repeat: { x: 1, y: 1 }, matrixAutoUpdate: false, matrix: { elements: [1, 0, 0, 0, 1, 0, 0, 0, 1] } };
	const panel = threeNode('Panel', { geometry, material: { type: 'MeshBasicMaterial', map: tex } });
	const panel2 = threeNode('Panel2', { geometry, material: { type: 'MeshBasicMaterial', alphaMap: tex } });
	const xyz = threeNode('XYZ', { rotation: { x: 0, y: 0, z: 0, order: 'XYZ' } });
	const zyx = threeNode('ZYX', { rotation: { x: 0, y: 0, z: 0, order: 'ZYX' } });
	const cam = threeNode('Cam', { type: 'PerspectiveCamera', fov: 60, zoom: 1, near: 0.1, far: 100 });
	const ortho = threeNode('Ortho', { type: 'OrthographicCamera', zoom: 1 });
	const h = Math.PI / 2;
	const clip: ThreeAnimationClipLike = {
		name: 'all',
		tracks: [
			track('XYZ.rotation', [0, 1], [0, 0, 0, h, 0, h]),
			track('ZYX.rotation', [0, 1], [0, 0, 0, h, 0, h]),
			track('ZYX.rotation[y]', [0, 1], [0, 0]), // one Euler angle, on top of the whole rotation
			track('Panel.map.offset', [0, 1], [0, 0, 0.5, 0.25]),
			track('Panel.map.repeat[x]', [0, 1], [1, 3]),
			track('Cam.fov', [0, 1], [60, 90]),
			track('Cam.zoom', [0, 1], [1, 2]),
			track('Cam.near', [0, 1], [0.1, 0.5]),
			track('XYZ.visible', [0, 0.5], [true, false], { ValueTypeName: 'bool' }),
			track('XYZ.scale[z]', [0, 1], [1, 4]),
			track('XYZ.name', [0, 1], ['a', 'b'], { ValueTypeName: 'string' }),
			track('XYZ.castShadow', [0, 1], [true, false], { ValueTypeName: 'bool' }),
			track('Ortho.zoom', [0, 1], [1, 2]),
			track('Cam.position[q]', [0, 1], [0, 1]),
		],
	};
	const root = threeNode('R', { children: [panel, panel2, xyz, zyx, cam, ortho], animations: [clip] });
	const imported = importThreeScene(root, scene, { resolveTexture: () => white.retain() });
	const [pn, pn2, nx, nz, nc, no] = imported.children as [SceneNode, SceneNode, SceneNode, SceneNode, SceneNode, SceneNode];
	const camAt = () => nc.attachment as Extract<NonNullable<SceneNode['attachment']>, { kind: 'camera' }>;
	assert.equal(camAt().fovRad, Math.PI / 3);
	assert.deepEqual([camAt().near, camAt().far], [0.1, 100]);
	assert.equal(threeFovRad(90, 2), 2 * Math.atan(0.5), "Three.js's zoom narrows the view");
	const { clips, skipped } = importThreeAnimations(imported);
	assert.deepEqual(
		skipped.map((s) => `${s.track}: ${s.reason.split(':')[0]}`),
		['XYZ.castShadow: true/false property "castShadow" has no ather3d counterpart, and the Three.js object has no such property', 'Cam.position[q]: "position" has no component "q"'],
	);
	const orthoAt = () => (no.attachment as Extract<NonNullable<SceneNode['attachment']>, { kind: 'camera' }>).ortho;
	const mixer = new AnimationMixer();
	mixer.clipAction(clips[0]!).setLoop('once').play();
	mixer.setTime(0);
	assert.equal(nx.visible, true);
	mixer.setTime(1);
	const near = (a: ArrayLike<number>, b: number[]) => b.every((v, i) => Math.abs(a[i]! - v) < 1e-6);
	// x = z = 90°: the order decides the rotation.
	assert.ok(near(nx.quaternion, [0.5, -0.5, 0.5, 0.5]), `XYZ ${[...nx.quaternion]}`);
	assert.ok(near(nz.quaternion, [0.5, 0.5, 0.5, 0.5]), `ZYX ${[...nz.quaternion]}`);
	assert.deepEqual([...nx.scale], [1, 1, 4]);
	assert.equal(nx.visible, false);
	assert.equal(nx.name, 'b');
	assert.deepEqual(orthoAt(), { left: -1, right: 1, top: 1, bottom: -1, zoom: 2 });
	// Both materials of the texture move, its fixed matrix notwithstanding.
	const xf = (n: SceneNode) => (n.attachment as Extract<NonNullable<SceneNode['attachment']>, { kind: 'mesh' }>).material.value.textureTransforms;
	assert.deepEqual(xf(pn)?.baseColor, { offset: [0.5, 0.25], scale: [3, 1] });
	assert.deepEqual(xf(pn2)?.alpha, { offset: [0.5, 0.25], scale: [3, 1] });
	assert.ok(Math.abs(camAt().fovRad - 2 * Math.atan(0.5)) < 1e-6, 'fov and zoom together');
	assert.ok(Math.abs(camAt().near - 0.5) < 1e-6);
	mixer.setTime(0);
	assert.equal(xf(pn)?.baseColor, undefined, 'back to no transform');
	mixer.dispose();
});

/** Placeholder geometry and material handles, for nodes that only animate. */
const handles = new ResourceRegistry();

test('Orthographic cameras: the box and its zoom, halfHeight with the aspect, culling, reverse Z; material visible', async () => {
	// Three.js r188 makeOrthographic (WebGPU depth 0..1): the box's near corner goes to (-1, -1, 0), its far one to (1, 1, 1).
	const p = createMat4();
	const at = (m: Float32Array, x: number, y: number, z: number) => [0, 1, 2].map((r) => m[r]! * x + m[4 + r]! * y + m[8 + r]! * z + m[12 + r]!);
	orthoZeroToOne(p, -2, 4, -1, 3, 0.5, 10);
	assert.deepEqual(at(p, -2, -1, -0.5).map((v) => Math.round(v * 1e6) / 1e6), [-1, -1, 0]);
	assert.deepEqual(at(p, 4, 3, -10).map((v) => Math.round(v * 1e6) / 1e6), [1, 1, 1]);
	orthoZeroToOne(p, -2, 4, -1, 3, 0.5, 10, true);
	assert.deepEqual([at(p, 0, 0, -0.5)[2], at(p, 0, 0, -10)[2]].map((v) => Math.round(v! * 1e6) / 1e6), [1, 0], 'reverse Z: near at 1, far at 0');

	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	using geo = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(0.5));
	using mat = registerMaterial(scene, 'M', { shading: 'unlit', baseColor: [1, 1, 1, 1], metallic: 0, roughness: 1, castsShadow: false });
	// One box in the middle, one 3 to the right, both far off (an orthographic view doesn't shrink with distance).
	scene.add(new SceneNode({ position: [0, 0, -50], attachment: { kind: 'mesh', geometry: geo, material: mat, castShadow: false, receiveShadow: false } }));
	scene.add(new SceneNode({ position: [3, 0, -50], attachment: { kind: 'mesh', geometry: geo, material: mat, castShadow: false, receiveShadow: false } }));
	const cam = new SceneNode({ attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true, ortho: { left: -1, right: 1, top: 1, bottom: -1 } } });
	scene.add(cam);
	const draws = () => renderer.render(scene, cam, 1).drawCalls;
	assert.equal(draws(), 1, 'the box at x = 3 is outside -1..1');
	const att = cam.attachment as { ortho?: unknown };
	att.ortho = { left: -1, right: 1, top: 1, bottom: -1, zoom: 0.25 };
	assert.equal(draws(), 2, 'zoom 1/4 widens the box to -4..4');
	att.ortho = { left: 2, right: 4, top: 1, bottom: -1 };
	assert.equal(draws(), 1, 'an off-center box sees only the right one');
	att.ortho = { halfHeight: 1 };
	assert.equal(draws(), 1);
	assert.equal(renderer.render(scene, cam, 4).drawCalls, 2, 'halfHeight 1 at aspect 4 reaches x = ±4');
	(mat.value as { visible?: boolean }).visible = false;
	assert.equal(renderer.render(scene, cam, 4).drawCalls, 0, 'material.visible = false hides its meshes');
});

test('Discrete properties: true/false and text tracks step and blend as Three.js selects them', () => {
	const owner = { on: false, label: 'idle', speed: 0 };
	const on = booleanProperty(owner, 'on');
	const label = textProperty(owner, 'label');
	assert.equal(label.index('idle'), 0, 'the rest text is in the table');
	const a: AnimationClip = { name: 'a', duration: 1, tracks: [{ target: on, path: 'property', times: new Float32Array([0]), values: new Float32Array([1]), interpolation: 'STEP' }, textTrack(label, [0, 0.5], ['walk', 'run'])] };
	const b: AnimationClip = { name: 'b', duration: 1, tracks: [{ target: on, path: 'property', times: new Float32Array([0]), values: new Float32Array([0]), interpolation: 'LINEAR' }, textTrack(label, [0], ['jump'])] };
	assert.deepEqual([...label.strings], ['idle', 'walk', 'run', 'jump']);
	assert.equal(textProperty(owner, 'label').index('run'), 2, 'every target of the property shares one table');
	const mixer = new AnimationMixer();
	const A = mixer.clipAction(a).play();
	const B = mixer.clipAction(b).play();
	const at = (wa: number, wb: number, t = 0.25) => {
		A.setEffectiveWeight(wa);
		B.setEffectiveWeight(wb);
		mixer.setTime(t);
		return [owner.on, owner.label];
	};
	assert.deepEqual(at(1, 0), [true, 'walk']);
	assert.deepEqual(at(1, 0, 0.75), [true, 'run'], 'text steps at its keys');
	assert.deepEqual(at(0.6, 0.4), [true, 'walk'], 'the heavier action sets it, never a value in between');
	assert.deepEqual(at(0.4, 0.6), [false, 'jump']);
	assert.deepEqual(at(0.5, 0.5), [false, 'jump'], 'a tie goes to the later action, as in Three.js');
	assert.deepEqual(at(0.3, 0), [false, 'idle'], 'at a total weight of ½ or less, the rest value');
	assert.deepEqual(at(0.5, 0), [false, 'idle']);
	assert.deepEqual(at(0.6, 0), [true, 'walk']);
	A.stop();
	B.stop();
	mixer.setTime(0);
	assert.deepEqual([owner.on, owner.label], [false, 'idle'], 'back to rest');
	// Additive actions set them as normal ones do (Three.js's additive select would reset them below weight ½).
	const add = mixer.clipAction(makeClipAdditive(a)).play();
	add.setEffectiveWeight(1);
	mixer.setTime(0.25);
	assert.deepEqual([owner.on, owner.label], [true, 'walk']);
	add.setEffectiveWeight(0.6);
	mixer.setTime(0.75);
	assert.deepEqual([owner.on, owner.label], [true, 'run'], 'not a weighted sum of indices');
	mixer.dispose();
	// A value of ½ or more is true (a linear true/false track, halfway).
	const half = new AnimationMixer();
	half.clipAction({ name: 'h', duration: 1, tracks: [{ target: on, path: 'property', times: new Float32Array([0, 1]), values: new Float32Array([0, 1]), interpolation: 'LINEAR' }] }).play();
	half.setTime(0.5);
	assert.equal(owner.on, true);
	half.setTime(0.49);
	assert.equal(owner.on, false);
	half.dispose();
	assert.deepEqual(clipToJSON(a, new SceneNode(), { nameProperty: (t) => `x.${t.property}` }).json.tracks.map((t) => [t.type, t.values]), [['bool', [true]], ['string', ['walk', 'run']]]);
	// A node's name and its mesh's shadow flags go to JSON under their Three.js names, and come back.
	const root = new SceneNode();
	const n = new SceneNode({ name: 'N', attachment: { kind: 'mesh', geometry: handles.create('g', null as never, 0, () => {}), material: handles.create('m', null as never, 0, () => {}), castShadow: false, receiveShadow: true } });
	root.add(n);
	const shadows = n.attachment as { castShadow: boolean; receiveShadow: boolean };
	const named: AnimationClip = { name: 'n', duration: 1, tracks: [textTrack(textProperty(n, 'name'), [0, 1], ['N', 'M']), { target: booleanProperty(shadows, 'castShadow'), path: 'property', times: new Float32Array([0, 1]), values: new Float32Array([0, 1]), interpolation: 'STEP' }] };
	const { json, skipped } = clipToJSON(named, root);
	assert.deepEqual(skipped, []);
	assert.deepEqual(json.tracks.map((t) => [t.name, t.type, t.values]), [['N.name', 'string', ['N', 'M']], ['N.castShadow', 'bool', [false, true]]]);
	const back = clipFromJSON(json, root);
	assert.deepEqual(back.skipped, []);
	const jm = new AnimationMixer();
	jm.clipAction(back.clip).setLoop('once').play();
	jm.setTime(1);
	assert.deepEqual([n.name, shadows.castShadow], ['M', true]);
	jm.dispose();
});

test('Custom interpolation: an Interpolant draws the curve; tools keep it, cut it, make it additive and write it out', () => {
	const node = new SceneNode();
	// Ease in and out between keys, two values a key (the second is ignored by the curve, kept by the tools).
	const ease: Interpolant = {
		name: 'ease',
		valuesPerKey: 2,
		interpolate(track, i, time, out) {
			const t = track.times, v = track.values, n = t.length;
			const s = i >= n - 1 ? 0 : (time - t[i]!) / (t[i + 1]! - t[i]!);
			const k = s * s * (3 - 2 * s);
			const j = Math.min(i + 1, n - 1);
			for (let c = 0; c < 3; c++) out[c] = v[i * 6 + c]! * (1 - k) + v[j * 6 + c]! * k;
		},
	};
	const track: KeyframeTrack = { target: node, path: 'translation', times: new Float32Array([0, 1, 2]), values: new Float32Array([0, 0, 0, 9, 9, 9, 4, 0, 0, 9, 9, 9, 4, 4, 0, 9, 9, 9]), interpolation: ease };
	assert.equal(valuesPerKey(track), 2);
	const out = new Float32Array(3);
	const out4 = new Float32Array(4);
	const x = (tr: KeyframeTrack, t: number) => (evaluateTrack(tr, t, out), [...out].map((v) => Math.round(v * 1e5) / 1e5));
	assert.deepEqual(x(track, 0.5), [2, 0, 0]);
	assert.deepEqual(x(track, 0.25), [4 * 0.15625, 0, 0]);
	assert.deepEqual(x(track, -1), [0, 0, 0], 'clamped before the first key');
	assert.deepEqual(x(track, 5), [4, 4, 0], 'and after the last');
	const clip: AnimationClip = { name: 'c', duration: 2, tracks: [track] };
	assert.deepEqual(validateClip(clip), []);
	const mixer = new AnimationMixer();
	mixer.clipAction(clip).play();
	mixer.setTime(1.5);
	assert.deepEqual([...node.position].map((v) => Math.round(v * 1e5) / 1e5), [4, 2, 0]);
	mixer.dispose();
	// A cut keeps every key, moved, so the curve is the same.
	const cut = subclip(clip, 'cut', 0.25, 1.75).tracks[0]!;
	assert.equal(cut.interpolation, ease);
	for (const t of [0, 0.3, 0.75, 1.5]) assert.deepEqual(x(cut, t), x(track, t + 0.25));
	assert.equal(optimizeClip(clip).tracks[0], track, 'left alone');
	// The key it is given: the one at or before the time, the last one at the end.
	const seen: number[] = [];
	const spy: Interpolant = { interpolate: (_t, i, _time, o) => (seen.push(i), o.fill(2)) };
	const spied: KeyframeTrack = { target: node, path: 'rotation', times: new Float32Array([0, 1, 2]), values: new Float32Array(12), interpolation: spy };
	for (const t of [0, 0.5, 1, 2, 9]) evaluateTrack(spied, t, out4);
	assert.deepEqual(seen, [0, 0, 1, 2, 2]);
	assert.deepEqual([...out4], [0.5, 0.5, 0.5, 0.5], 'rotations come out normalized');
	// Additive on a layout with the value in the middle block.
	const mid: Interpolant = { valuesPerKey: 3, valueBlock: 1, interpolate: (tr, i, _t, o) => o.set(tr.values.subarray(i * 3 + 1, i * 3 + 2)) };
	const w = new SceneNode({ attachment: { kind: 'mesh', geometry: handles.create('g', null as never, 0, () => {}), material: handles.create('m', null as never, 0, () => {}), castShadow: false, receiveShadow: false, morphWeights: new Float32Array(1) } });
	const midAdd = makeClipAdditive({ name: 'm', duration: 1, tracks: [{ target: w, path: 'weights', times: new Float32Array([0, 1]), values: new Float32Array([7, 1, 7, 7, 3, 7]), interpolation: mid }] }).tracks[0]!;
	assert.deepEqual([...midAdd.values], [7, 0, 7, 7, 2, 7]);
	assert.equal(smoothTrack(track), track);
	// Additive: the value block of each key, less the first.
	const add = makeClipAdditive({ ...clip, tracks: [{ ...track, values: track.values.map((v, i) => (i % 6 < 3 ? v + 1 : v)) }] }).tracks[0]!;
	assert.deepEqual([...add.values], [0, 0, 0, 9, 9, 9, 4, 0, 0, 9, 9, 9, 4, 4, 0, 9, 9, 9]);
	// JSON can't hold it: written as linear keys on the curve.
	const json = clipToJSON(clip, node, { fps: 4 }).json.tracks[0]!;
	assert.equal(json.interpolation, undefined);
	assert.equal(json.times.length, 9);
	assert.deepEqual(json.values.slice(3, 6).map((v) => Math.round((v as number) * 1e5) / 1e5), [0.625, 0, 0]);
});

test('bezierInterpolant: Three.js r188 InterpolateBezier curves, from JSON too; handles move with their keys', () => {
	const node = new SceneNode({ name: 'B' });
	const root = new SceneNode();
	root.add(node);
	// x: 0 → 10 over 1 s, handles at a third, flat; y the same, handles pulled to make it overshoot.
	const times = [0, 1];
	const values = [0, 0, 0, 10, 10, 0];
	const outT = [1 / 3, 0, 0.1, 6, 1 / 3, 0, 4 / 3, 10, 4 / 3, 10, 4 / 3, 0];
	const inT = [-1 / 3, 0, -1 / 3, 0, -1 / 3, 0, 2 / 3, 10, 0.95, 14, 2 / 3, 0];
	// Three.js's BezierInterpolant, by its formula.
	const ref = (t: number, c: number) => {
		const x0 = 0, x1 = outT[c * 2]!, x2 = inT[6 + c * 2]!, x3 = 1;
		const p0 = values[c]!, p1 = outT[c * 2 + 1]!, p2 = inT[6 + c * 2 + 1]!, p3 = values[3 + c]!;
		const cb = (s: number, a: number, b: number, d: number, e: number) => (1 - s) ** 3 * a + 3 * (1 - s) ** 2 * s * b + 3 * (1 - s) * s * s * d + s ** 3 * e;
		let s = t;
		for (let i = 0; i < 8; i++) {
			const err = cb(s, x0, x1, x2, x3) - t;
			if (Math.abs(err) < 1e-10) break;
			const k = 1 - s, slope = 3 * k * k * (x1 - x0) + 6 * k * s * (x2 - x1) + 3 * s * s * (x3 - x2);
			s = Math.max(0, Math.min(1, s - err / slope));
		}
		return cb(s, p0, p1, p2, p3);
	};
	const track: KeyframeTrack = { target: node, path: 'translation', times: new Float32Array(times), values: new Float32Array(values), interpolation: bezierInterpolant(times, values, inT, outT) };
	const out = new Float32Array(3);
	for (const t of [0, 0.2, 0.5, 0.9, 1]) {
		evaluateTrack(track, t, out);
		for (let c = 0; c < 3; c++) assert.ok(Math.abs(out[c]! - ref(t, c)) < 1e-4, `t ${t} c ${c}: ${out[c]} vs ${ref(t, c)}`);
	}
	evaluateTrack(track, 0.5, out);
	assert.ok(out[1]! > 5.5, 'the pulled handles bend y');
	const cut = subclip({ name: 'c', duration: 1, tracks: [track] }, 'cut', 0.2, 1).tracks[0]!;
	const cutOut = new Float32Array(3);
	evaluateTrack(cut, 0.3, cutOut);
	evaluateTrack(track, 0.5, out);
	assert.deepEqual([...cutOut], [...out], 'the handles moved with the keys');
	assert.throws(() => bezierInterpolant(times, values, inT.slice(1), outT), /12 numbers/);
	const { clip, skipped } = clipFromJSON({ name: 'j', duration: 1, tracks: [{ name: 'B.position', type: 'vector', times, values, interpolation: 2303, settings: { inTangents: inT, outTangents: outT } }] }, root);
	assert.deepEqual(skipped, []);
	evaluateTrack(clip.tracks[0]!, 0.5, cutOut);
	assert.deepEqual([...cutOut], [...out]);
});

test('importThreeAnimations: orthographic cameras, shadow and material flags, text, Three.js-only properties, Bezier and custom interpolants', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const track = (name: string, times: number[], values: (number | boolean | string)[], more: Partial<ThreeKeyframeTrackLike> = {}): ThreeKeyframeTrackLike => ({ name, times, values, ...more });
	const material: ThreeMaterialLike & { wireframe: boolean } = { ...stdLikeMaterial(), wireframe: false, alphaTest: 0.5 };
	const up = { v: [0, 1, 0], toArray() { return [...this.v]; }, fromArray(a: ArrayLike<number>) { this.v = [a[0]!, a[1]!, a[2]!]; } };
	const box = threeNode('Box', { geometry: boxLikeGeometry(1), material, castShadow: true, receiveShadow: false, ...({ renderOrder: 0, note: 'start', up } as object) });
	const sun = threeNode('Sun', { type: 'DirectionalLight', color: { r: 1, g: 1, b: 1 }, intensity: 1, castShadow: false });
	const view = threeNode('View', { type: 'OrthographicCamera', left: -4, right: 4, top: 3, bottom: -3, zoom: 2, near: 0.5, far: 50 });
	// A track with an interpolant of its own: Three.js asks it for values (here: a step to the midpoint of the keys).
	const custom = track('Box.scale', [0, 1], [1, 1, 1, 3, 3, 3], {
		ValueTypeName: 'vector',
		getInterpolation: () => undefined,
		createInterpolant: function (this: ThreeKeyframeTrackLike, result?: Float32Array) {
			const keys = this;
			const r = result ?? new Float32Array(3);
			return { evaluate: (t: number) => { const k = t < 0.5 ? 0 : 1; for (let c = 0; c < 3; c++) r[c] = (keys.values as ArrayLike<number>)[k * 3 + c]! + (k ? 0 : 0.25); return r; } };
		},
	});
	const clip: ThreeAnimationClipLike = {
		name: 'flags',
		tracks: [
			track('View.zoom', [0, 1], [2, 4]),
			track('View.left', [0, 1], [-4, -8]),
			track('View.far', [0, 1], [50, 80]),
			track('Box.castShadow', [0, 1], [true, false], { ValueTypeName: 'bool' }),
			track('Box.receiveShadow', [0, 1], [false, true], { ValueTypeName: 'bool' }),
			track('Sun.castShadow', [0, 1], [false, true], { ValueTypeName: 'bool' }),
			track('Box.material.depthTest', [0, 1], [true, false], { ValueTypeName: 'bool' }),
			track('Box.material.depthWrite', [0, 1], [true, false], { ValueTypeName: 'bool' }),
			track('Box.material.transparent', [0, 1], [false, true], { ValueTypeName: 'bool' }),
			track('Box.material.visible', [0, 1], [true, false], { ValueTypeName: 'bool' }),
			track('Box.name', [0, 1], ['Box', 'Crate'], { ValueTypeName: 'string' }),
			track('Box.material.wireframe', [0, 1], [false, true], { ValueTypeName: 'bool' }),
			track('Box.renderOrder', [0, 1], [0, 10]),
			track('Box.note', [0, 1], ['start', 'end'], { ValueTypeName: 'string' }),
			track('Box.up', [0, 1], [0, 1, 0, 1, 0, 0]),
			track('Box.up[z]', [0, 1], [0, 2]),
			track('Box.nothing', [0, 1], [0, 1]),
			track('Box.position', [0, 1], [0, 0, 0, 1, 2, 0], { interpolation: 2303, settings: { inTangents: [-1, 0, -1, 0, -1, 0, 0.5, 1, 0.5, 2, 0.5, 0], outTangents: [0.5, 0, 0.5, 0, 0.5, 0, 2, 1, 2, 2, 2, 0] } }),
			custom,
		],
	};
	const glass = threeNode('Glass', { geometry: boxLikeGeometry(1), material: { ...stdLikeMaterial(), transparent: true } });
	const glassClip: ThreeAnimationClipLike = { name: 'glass', tracks: [track('Glass.material.depthWrite', [0], [true], { ValueTypeName: 'bool' })] };
	const root = threeNode('R', { children: [box, sun, view, glass], animations: [clip, glassClip] });
	const imported = importThreeScene(root, scene);
	const [nb, ns, nv, ng] = imported.children as [SceneNode, SceneNode, SceneNode, SceneNode];
	const cam = nv.attachment as Extract<NonNullable<SceneNode['attachment']>, { kind: 'camera' }>;
	assert.deepEqual(cam.ortho, { left: -4, right: 4, top: 3, bottom: -3, zoom: 2 });
	assert.equal(cam.fovRad, threeFovRad(50, 1), "an orthographic camera's zoom is in its box, not its field of view");
	assert.equal(importThreeMaterial({ visible: false }).visible, false);
	assert.equal(importThreeMaterial({}).visible, undefined);
	assert.deepEqual([cam.near, cam.far], [0.5, 50]);
	const mesh = nb.attachment as Extract<NonNullable<SceneNode['attachment']>, { kind: 'mesh' }>;
	const light = ns.attachment as Extract<NonNullable<SceneNode['attachment']>, { kind: 'directional-light' }>;
	const { clips, skipped, onThreeObjects } = importThreeAnimations(imported);
	assert.deepEqual(skipped.map((s) => `${s.track}: ${s.reason}`), ['Box.nothing: "nothing" has no ather3d counterpart, and the Three.js object has no such property']);
	assert.deepEqual(onThreeObjects.map((o) => o.track), ['Box.material.wireframe', 'Box.renderOrder', 'Box.note', 'Box.up', 'Box.up[z]']);
	const mixer = new AnimationMixer();
	mixer.clipAction(clips[0]!).setLoop('once').play();
	mixer.setTime(0.25);
	assert.deepEqual([...nb.scale], [1.25, 1.25, 1.25], "the track's own interpolant draws it");
	const m = () => mesh.material.value;
	assert.deepEqual([mesh.castShadow, mesh.receiveShadow, light.castShadow, m().depthTest ?? true, m().depthWrite ?? true, m().alphaMode, m().visible ?? true], [true, false, false, true, true, 'mask', true]);
	mixer.setTime(1);
	assert.deepEqual(cam.ortho, { left: -8, right: 4, top: 3, bottom: -3, zoom: 4 });
	assert.equal(cam.far, 80);
	assert.deepEqual([mesh.castShadow, mesh.receiveShadow, light.castShadow, m().depthTest, m().depthWrite, m().alphaMode, m().visible], [false, true, true, false, false, 'blend', false]);
	assert.equal(nb.name, 'Crate');
	assert.deepEqual([material.wireframe, (box as unknown as { renderOrder: number }).renderOrder, (box as unknown as { note: string }).note, up.v], [true, 10, 'end', [1, 0, 2]], 'played onto the Three.js objects');
	assert.deepEqual([...nb.scale], [3, 3, 3]);
	mixer.setTime(0.5);
	// The Bezier curve, as bezierInterpolant draws it (checked against Three.js's own above).
	const bt = clip.tracks.find((t) => t.name === 'Box.position')!;
	const bz: KeyframeTrack = { target: nb, path: 'translation', times: new Float32Array(bt.times as number[]), values: new Float32Array(bt.values as number[]), interpolation: bezierInterpolant(bt.times, bt.values as number[], bt.settings!.inTangents!, bt.settings!.outTangents!) };
	mixer.setTime(0.3);
	const want = new Float32Array(3);
	evaluateTrack(bz, 0.3, want);
	assert.deepEqual([...nb.position], [...want]);
	assert.ok(Math.abs(want[1]! - 0.6) > 0.05, 'not the linear value');
	mixer.setTime(0);
	assert.deepEqual([mesh.castShadow, m().alphaMode, nb.name, material.wireframe, up.v], [true, 'mask', 'Box', false, [0, 1, 0]]);
	// Below a weight of ½, a flag returns to its rest value: a blended material doesn't write depth.
	const glassMat = () => (ng.attachment as Extract<NonNullable<SceneNode['attachment']>, { kind: 'mesh' }>).material.value;
	mixer.clipAction(clips[1]!).setEffectiveWeight(0.3).play();
	mixer.setTime(0);
	assert.equal(glassMat().depthWrite, false);
	mixer.dispose();
});

test('Detached skins (Three.js bindMode "detached"): the bind matrix stays as bound, wherever the mesh goes', () => {
	using scene = new SceneGraph();
	const bone = threeNode('Bone', {}, [0, 2, 0]);
	const geometry: ThreeGeometryLike = {
		attributes: {
			position: { array: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), itemSize: 3 },
			skinIndex: { array: new Uint8Array(12), itemSize: 4 },
			skinWeight: { array: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), itemSize: 4 },
		},
	};
	const bind = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1];
	const mk = (bindMode: string) => threeNode('M', { geometry, material: stdLikeMaterial(), bindMode, skeleton: { bones: [bone], boneInverses: [m4(translate(0, 0, 0))] }, bindMatrix: m4(bind) }, [5, 0, 0]);
	const run = (bindMode: string) => {
		const root = threeNode('R', { children: [bone, mk(bindMode)] });
		const imported = importThreeScene(root, scene);
		scene.update();
		const m = imported.children[1]!;
		const att = m.attachment as Extract<NonNullable<SceneNode['attachment']>, { kind: 'mesh' }>;
		const out = new Float32Array(9);
		deformGeometry(att.geometry.value, undefined, att.skin, m.worldMatrix, out, new Float32Array(9));
		return { skin: att.skin!, out: [...out].map((v) => Math.round(v * 1e5) / 1e5) };
	};
	const detached = run('detached');
	assert.deepEqual(Array.from(detached.skin.bindMatrix!), bind);
	// inv(bind)·bone·bind: the bone's 2 up, in the bind's doubled units, moves each vertex 1 up.
	assert.deepEqual(detached.out, [0, 1, 0, 1, 1, 0, 0, 2, 0]);
	const attached = run('attached');
	assert.equal(attached.skin.bindMatrix, undefined);
	// inv(mesh)·bone·bind: in the mesh's own space, as Three.js's attached mode does.
	assert.deepEqual(attached.out, [-5, 2, 0, -3, 2, 0, -5, 4, 0]);
});

test('AnimationAction and AnimationMixer: effective weight and time scale, setDuration, isRunning, existingAction, mixer.timeScale', () => {
	const node = new SceneNode();
	const clip: AnimationClip = { name: 'walk', duration: 4, tracks: [{ target: node, path: 'translation', times: new Float32Array([0, 4]), values: new Float32Array([0, 0, 0, 4, 0, 0]), interpolation: 'LINEAR' }] };
	const mixer = new AnimationMixer();
	assert.equal(mixer.existingAction('walk'), null);
	assert.throws(() => mixer.clipAction('walk'), /walk/);
	const a = mixer.clipAction(clip);
	assert.equal(mixer.existingAction(clip), a);
	assert.equal(mixer.existingAction('walk'), a);
	assert.equal(mixer.clipAction('walk'), a, 'by name, once the mixer has it');
	assert.equal(a.getClip(), clip);
	assert.deepEqual([a.isScheduled(), a.isRunning(), a.getEffectiveWeight()], [false, false, 0]);
	a.play();
	assert.deepEqual([a.isScheduled(), a.isRunning(), a.getEffectiveWeight()], [true, true, 1]);
	a.setDuration(2);
	assert.equal(a.getEffectiveTimeScale(), 2);
	mixer.timeScale = 0.5;
	mixer.update(1);
	assert.ok(Math.abs(node.position[0] - 1) < 1e-6, 'half a second of mixer time at twice the speed');
	a.paused = true;
	assert.deepEqual([a.getEffectiveTimeScale(), a.isRunning()], [0, false]);
	a.paused = false;
	a.fadeOut(10);
	a.setEffectiveWeight(0.25);
	mixer.update(5);
	assert.equal(a.weight, 0.25, 'setEffectiveWeight cancels the fade');
	a.warp(2, 0, 10);
	a.setEffectiveTimeScale(3);
	mixer.update(0.1);
	assert.equal(a.timeScale, 3, 'setEffectiveTimeScale cancels the warp');
	a.warp(3, 1, 10);
	mixer.update(2);
	a.stopWarping();
	const ts = a.timeScale;
	mixer.update(2);
	assert.equal(a.timeScale, ts, 'stopWarping keeps the speed it reached');
	a.setLoop('once');
	mixer.setTime(100);
	assert.equal(a.isRunning(), false, 'finished');
	a.paused = false;
	assert.equal(a.isRunning(), false, 'finished, even unpaused');
	a.stop();
	assert.equal(a.getEffectiveWeight(), 0);
	mixer.dispose();
});

test('Clip utilities: optimizeClip, trimClip, validateClip, resetDuration, findClip, createMorphSequenceClip', () => {
	const node = new SceneNode();
	const times = Array.from({ length: 21 }, (_, i) => i / 10);
	// x rises then holds; y is a step pattern; z is constant.
	const vals = times.flatMap((t) => [Math.min(t, 1) * 2, t > 0.55 && t < 1.45 ? 1 : 0, 3]);
	const lin: KeyframeTrack = { target: node, path: 'translation', times: Float32Array.from(times), values: Float32Array.from(vals), interpolation: 'LINEAR' };
	const step: KeyframeTrack = { target: node, path: 'scale', times: Float32Array.from([0, 1, 2, 3]), values: Float32Array.from([1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2]), interpolation: 'STEP' };
	const spin: KeyframeTrack = { target: node, path: 'rotation', times: Float32Array.from([0, 1, 2]), values: Float32Array.from([0, 0, 0, 1, 0, 0, 0, -1, 0, 0, 0, 1]), interpolation: 'LINEAR' }; // the middle key is the first, sign flipped
	const clip: AnimationClip = { name: 'c', duration: 3, tracks: [lin, step, spin] };
	const opt = optimizeClip(clip);
	assert.deepEqual([...opt.tracks[0]!.times].map((t) => +t.toFixed(2)), [0, 0.5, 0.6, 1, 1.4, 1.5, 2], 'only the corners of the curve are left');
	assert.deepEqual([...opt.tracks[1]!.times], [0, 2, 3], 'repeated steps go');
	assert.deepEqual([...opt.tracks[2]!.times], [0, 2], 'q and −q are one rotation');
	const a = new Float32Array(3), b = new Float32Array(3);
	for (let t = 0; t <= 2; t += 0.01) {
		evaluateTrack(lin, t, a);
		evaluateTrack(opt.tracks[0]!, t, b);
		assert.ok(Math.abs(a[0]! - b[0]!) < 1e-5 && Math.abs(a[1]! - b[1]!) < 1e-5, `same curve at ${t}`);
	}
	const loose = optimizeClip({ ...clip, tracks: [{ ...lin, values: lin.values.map((v, i) => v + (i % 3 === 2 ? 0.001 * ((i / 3) % 2) : 0)) }] }, 0.01);
	assert.equal(loose.tracks[0]!.times.length, 7, 'jitter under the tolerance goes too');
	assert.equal(optimizeClip(clip, 0).tracks[0]!.times.length, 7);
	// A straight line in float32 keys, which rounding puts a bit off the line: two keys are left.
	const lineTimes = Float32Array.from({ length: 30 }, (_, i) => i * 0.1);
	const straight: KeyframeTrack = { target: node, path: 'translation', times: lineTimes, values: Float32Array.from({ length: 90 }, (_, j) => lineTimes[Math.floor(j / 3)]! * 1.37 + (j % 3)), interpolation: 'LINEAR' };
	assert.equal(optimizeClip({ ...clip, tracks: [straight] }).tracks[0]!.times.length, 2);
	// A slow bend: every removed key stays within the tolerance of the line that replaces it, not only the last one.
	const bendTimes = Float32Array.from({ length: 41 }, (_, i) => i / 4);
	const bend: KeyframeTrack = { target: node, path: 'translation', times: bendTimes, values: Float32Array.from({ length: 123 }, (_, j) => (j % 3 === 0 ? 0.05 * bendTimes[j / 3]! ** 2 : 0)), interpolation: 'LINEAR' };
	const bent = optimizeClip({ ...clip, tracks: [bend] }, 0.1).tracks[0]!;
	assert.ok(bent.times.length < 41);
	for (let i = 0; i < 41; i++) {
		evaluateTrack(bent, bendTimes[i]!, a);
		assert.ok(Math.abs(a[0]! - bend.values[i * 3]!) <= 0.1 + 1e-6, `key ${i} kept within 0.1: ${a[0]} vs ${bend.values[i * 3]}`);
	}

	assert.deepEqual(validateClip(clip), []);
	const bad: AnimationClip = {
		name: 'bad',
		duration: -1,
		tracks: [
			{ target: node, path: 'translation', times: new Float32Array([0, 2, 1]), values: new Float32Array(9), interpolation: 'LINEAR' },
			{ target: node, path: 'scale', times: new Float32Array([0, 1]), values: new Float32Array([1, 1, 1, NaN, 1, 1]), interpolation: 'LINEAR' },
			{ target: node, path: 'scale', times: new Float32Array([0, 1]), values: new Float32Array(3), interpolation: 'CUBICSPLINE' },
			{ target: node, path: 'scale', times: new Float32Array(0), values: new Float32Array(0), interpolation: 'LINEAR' },
		],
	};
	const problems = validateClip(bad);
	assert.equal(problems.length, 5, problems.join('\n'));
	for (const re of [/duration -1/, /key 2 \(1 s\) comes before key 1/, /value 3 is not a number/, /its 2 keys need 18/, /track 3 .* has no keys/]) assert.ok(problems.some((p) => re.test(p)), `${re}`);

	assert.equal(resetDuration({ ...clip, duration: 10 }).duration, 3);
	const long: AnimationClip = { name: 'l', duration: 1.5, tracks: [lin] };
	const trimmed = trimClip(long);
	assert.equal(trimmed.duration, 1.5);
	assert.equal(trimmed.tracks[0]!.times[trimmed.tracks[0]!.times.length - 1], 1.5, 'keys past the end cut, with one at the end');
	assert.equal(findClip([clip, long], 'l'), long);
	assert.equal(findClip({ animations: [clip] }, 'nope'), null);

	const face = new SceneNode();
	face.attachment = { kind: 'mesh', morphWeights: new Float32Array(3) } as never;
	const seq = createMorphSequenceClip('talk', face, 10);
	assert.ok(Math.abs(seq.duration - 0.3) < 1e-6, 'three targets and the first again, at 10 fps');
	const m = new AnimationMixer();
	m.clipAction(seq).play();
	const weights = (face.attachment as unknown as { morphWeights: Float32Array }).morphWeights;
	m.setTime(0.1);
	assert.deepEqual([...weights].map((v) => +v.toFixed(5)), [0, 1, 0]);
	m.setTime(0.15);
	assert.deepEqual([...weights].map((v) => +v.toFixed(5)), [0, 0.5, 0.5]);
	assert.ok(Math.abs(createMorphSequenceClip('t', face, 10, false).duration - 0.2) < 1e-6);
	assert.throws(() => createMorphSequenceClip('t', new SceneNode(), 10), /morph/);
	m.dispose();
});

test('clipToJSON and clipFromJSON: clips in the JSON Three.js writes and reads, back and forth', () => {
	const root = new SceneNode({ name: 'R' });
	const arm = new SceneNode({ name: 'Arm' });
	const hand = new SceneNode({ name: 'Hand' });
	arm.add(hand);
	root.add(arm);
	const face = new SceneNode({ name: 'Face' });
	face.attachment = { kind: 'mesh', morphWeights: new Float32Array(2) } as never;
	root.add(face);
	const anon = new SceneNode();
	root.add(anon);
	const clip: AnimationClip = {
		name: 'wave',
		duration: 2,
		blendMode: 'additive',
		tracks: [
			{ target: arm, path: 'translation', times: new Float32Array([0, 2]), values: new Float32Array([0, 0, 0, 2, 0, 0]), interpolation: 'LINEAR' },
			{ target: hand, path: 'rotation', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 1, 0, 1, 0, 0]), interpolation: 'STEP' },
			{ target: root, path: 'scale', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0, 2, 2, 2, 0, 0, 0]), interpolation: 'CUBICSPLINE' },
			{ target: face, path: 'weights', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 1, 0.5]), interpolation: 'LINEAR' },
			{ target: anon, path: 'scale', times: new Float32Array([0]), values: new Float32Array([1, 1, 1]), interpolation: 'LINEAR' },
		],
	};
	const { json, skipped } = clipToJSON(clip, root);
	assert.deepEqual(skipped.map((s) => s.track), [4], 'a node without a name');
	assert.deepEqual(
		json.tracks.map((t) => [t.name, t.type, t.interpolation]),
		[['Arm.position', 'vector', undefined], ['Hand.quaternion', 'quaternion', 2300], ['.scale', 'vector', 'CUBICSPLINE'], ['Face.morphTargetInfluences', 'number', undefined]],
	);
	assert.equal(json.blendMode, 2501);
	const text = JSON.stringify(json);
	const back = clipFromJSON(JSON.parse(text), root);
	assert.equal(back.skipped.length, 0);
	assert.equal(back.clip.blendMode, 'additive');
	for (let i = 0; i < 4; i++) {
		assert.equal(back.clip.tracks[i]!.target, clip.tracks[i]!.target);
		assert.equal(back.clip.tracks[i]!.interpolation, clip.tracks[i]!.interpolation);
		assert.deepEqual([...back.clip.tracks[i]!.values], [...clip.tracks[i]!.values]);
	}
	// Resampled, a cubic track is one Three.js reads: linear keys on the curve.
	const resampled = clipToJSON(clip, root, { cubic: 'resample', fps: 4 }).json.tracks[2]!;
	assert.equal(resampled.interpolation, undefined);
	assert.deepEqual(resampled.times, [0, 0.25, 0.5, 0.75, 1]);
	assert.equal(resampled.values[6], 1.5, 'halfway along the spline, its keys flat');
	assert.deepEqual(clipToJSON(clip, root, { cubic: 'resample', fps: 2.5 }).json.tracks[2]!.times.map((t) => +t.toFixed(6)), [0, 0.4, 0.8, 1], 'and one on the last key');

	// Three.js's own JSON: smooth, step, bones, one morph by index, visible, and what needs importThreeAnimations.
	hand.visible = true;
	const three = clipFromJSON(
		{
			name: 'three',
			duration: -1,
			tracks: [
				{ name: 'Arm.position', times: [0, 1, 2], values: [0, 0, 0, 1, 0, 0, 0, 0, 0], type: 'vector', interpolation: 2302 },
				{ name: 'Hand.visible', times: [0, 1], values: [true, false], type: 'bool' },
				{ name: 'Face.morphTargetInfluences[1]', times: [0, 3], values: [0, 1], type: 'number' },
				{ name: 'Arm.bones[Hand].scale', times: [0, 1], values: [1, 1, 1, 2, 2, 2], type: 'vector' },
				{ name: 'Face.material.opacity', times: [0, 1], values: [0, 1], type: 'number' },
				{ name: 'Face.morphTargetInfluences[smile]', times: [0, 1], values: [0, 1], type: 'number' },
				{ name: 'Nobody.position', times: [0], values: [0, 0, 0], type: 'vector' },
				{ name: 'Arm.label', times: [0], values: ['hi'], type: 'string' },
			],
		},
		root,
	);
	assert.equal(three.clip.duration, 3);
	assert.deepEqual(three.skipped.map((s) => s.track), ['Face.material.opacity', 'Face.morphTargetInfluences[smile]', 'Nobody.position', 'Arm.label']);
	assert.equal(three.clip.tracks[0]!.interpolation, 'CUBICSPLINE', 'smooth becomes the same curve as a spline');
	const mixer = new AnimationMixer();
	mixer.clipAction(three.clip).setLoop('once').play();
	mixer.setTime(1.5);
	assert.equal(hand.visible, false);
	assert.equal((face.attachment as unknown as { morphWeights: Float32Array }).morphWeights[1], 0.5);
	assert.deepEqual([...hand.scale], [2, 2, 2]);
	// visible and one morph weight go back out under their Three.js names.
	const out = clipToJSON(three.clip, root);
	assert.deepEqual(out.json.tracks.map((t) => t.name), ['Arm.position', 'Hand.visible', 'Face.morphTargetInfluences[1]', 'Hand.scale']);
	assert.deepEqual(out.json.tracks[1]!.values, [true, false]);
	mixer.dispose();
});

test('Vertex colors: glTF COLOR_0 and Three.js color attributes, the shader multiplies them in, and morph targets change them', async () => {
	// The shader: an input, a varying and the multiply, only with vertexColors.
	const vc = { ...createStandardPBRMaterial(), vertexColors: true };
	assert.match(compileToWGSL(vc), /@location\(10\) color: vec4f[\s\S]*albedo = albedo \* in\.color/);
	assert.match(compileToGLSL300(vc).vertex, /in vec4 a_color;[\s\S]*v_color = a_color;/);
	assert.match(compileToGLSL300(vc).fragment, /albedo = albedo \* v_color/);
	assert.ok(!/in\.color/.test(compileToWGSL(createStandardPBRMaterial())));

	// morphColors: the base colors (white without any), plus each target's offsets by its weight.
	const base = createBoxGeometry(1);
	const vcount = base.positions.length / 3;
	const red = new Float32Array(vcount * 4);
	for (let v = 0; v < vcount; v++) red.set([0, -0.5, -0.5, 0], v * 4);
	const out = new Float32Array(vcount * 4);
	morphColors({ ...base, morphTargets: [{ colors: red }, {}] }, new Float32Array([0.5, 1]), out);
	assert.deepEqual([...out.subarray(0, 4)], [1, 0.75, 0.75, 1]);
	const gray = new Float32Array(vcount * 4).fill(0.5);
	morphColors({ ...base, colors: gray, morphTargets: [{ colors: red }] }, new Float32Array([1]), out);
	assert.deepEqual([...out.subarray(4, 8)], [0.5, 0, 0, 0.5]);

	// glTF: 8-bit normalized RGB COLOR_0 becomes RGBA floats; a target's float RGB COLOR_0 an offset with no alpha change.
	const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	const indices = new Uint16Array([0, 1, 2, 0]);
	const colors = new Uint8Array([255, 0, 0, 0, 0, 255, 0, 0, 0, 0, 255, 0]); // padded to 4 bytes a vertex
	const delta = new Float32Array([0, 1, 0, 0, 0, 0, 0, 0, 0]);
	const chunks = [positions, indices, colors, delta].map((a) => new Uint8Array(a.buffer));
	const offsets: number[] = [];
	let total = 0;
	for (const c of chunks) {
		offsets.push(total);
		total = (total + c.byteLength + 3) & ~3;
	}
	const bin = new Uint8Array(total);
	chunks.forEach((c, i) => bin.set(c, offsets[i]!));
	const doc = {
		asset: { version: '2.0' },
		scenes: [{ nodes: [0, 1] }],
		nodes: [{ name: 'Tri', mesh: 0 }, { name: 'Plain', mesh: 1 }],
		materials: [{ name: 'Paint' }, { name: 'Other' }],
		meshes: [
			{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 2 }, indices: 1, material: 0, targets: [{ COLOR_0: 3 }] }], weights: [0.5], extras: { targetNames: ['greener'] } },
			{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 1 }] },
		],
		bufferViews: chunks.map((c, i) => ({ buffer: 0, byteOffset: offsets[i]!, byteLength: c.byteLength, ...(i === 2 ? { byteStride: 4 } : {}) })),
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
			{ bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
			// Without `normalized` (glTF requires it on 8-bit colors; some exporters leave it out): still 0 to 1.
			{ bufferView: 2, componentType: 5121, count: 3, type: 'VEC3' },
			{ bufferView: 3, componentType: 5126, count: 3, type: 'VEC3' },
		],
	};
	const backend = new HeadlessMockBackend();
	const labels = new Map<number, string>();
	const created = backend.createBuffer.bind(backend);
	backend.createBuffer = (desc) => {
		const ref = created(desc);
		labels.set(ref.id, desc.label ?? '');
		return ref;
	};
	const written: Array<{ label: string; data: number[] }> = [];
	const write = backend.writeBuffer.bind(backend);
	backend.writeBuffer = (ref, data, offset) => {
		written.push({ label: labels.get(ref.id) ?? '', data: data instanceof Float32Array ? [...data] : [] });
		write(ref, data, offset);
	};
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	using loaded = await loadGLTF(doc, [bin], scene, renderer);
	const geom = loaded.geometries[0]!.value;
	assert.deepEqual([...geom.colors!], [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);
	assert.deepEqual([...geom.morphTargets![0]!.colors!], [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
	assert.equal(geom.morphTargets![0]!.name, 'greener', 'targetNames name the targets');
	const [tri, plain] = loaded.root.children as [SceneNode, SceneNode];
	const matOf = (n: SceneNode) => (n.attachment as Extract<NonNullable<SceneNode['attachment']>, { kind: 'mesh' }>).material.value;
	assert.equal(matOf(tri).vertexColors, true, 'glTF multiplies the base color by COLOR_0');
	assert.equal(matOf(plain).vertexColors, undefined);
	assert.ok([...labels.values()].some((l) => l.endsWith(':colors')), 'the colors go to the GPU');

	// Drawn: the morphed colors are computed for the weights, and again only when they change.
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 6], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	renderer.render(scene, cam, 1);
	const morphed = () => written.filter((w) => w.label === 'ather3d:morphedColors');
	assert.deepEqual(morphed().map((w) => w.data.slice(0, 4)), [[1, 0.5, 0, 1]], 'red plus half the target');
	renderer.render(scene, cam, 1);
	assert.equal(morphed().length, 1, 'same weights: no new upload');
	(tri.attachment as Extract<NonNullable<SceneNode['attachment']>, { kind: 'mesh' }>).morphWeights![0] = 1;
	renderer.render(scene, cam, 1);
	assert.deepEqual(morphed()[1]!.data.slice(0, 4), [1, 1, 0, 1]);
	// The plain mesh draws with the white stand-in buffer, made once.
	assert.equal([...labels.values()].filter((l) => l === 'ather3d:whiteColors').length <= 1, true);

	// Three.js: RGB colors (alpha 1), whole-shape color targets less the base, offset ones as they are, vertexColors, names.
	const three: ThreeGeometryLike = {
		attributes: { position: { array: positions, itemSize: 3 }, color: { array: new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255]), itemSize: 3, normalized: true } },
		index: { array: new Uint16Array([0, 1, 2]), itemSize: 1 },
		morphAttributes: { color: [{ array: new Float32Array([1, 1, 0, 0, 1, 0, 0, 0, 1]), itemSize: 3, name: 'yellow' }] },
	};
	const g = importThreeGeometry(three);
	assert.deepEqual([...g.colors!], [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);
	assert.deepEqual([...g.morphTargets![0]!.colors!], [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
	assert.equal(g.morphTargets![0]!.name, 'yellow');
	const rel = importThreeGeometry({ ...three, morphTargetsRelative: true });
	assert.deepEqual([...rel.morphTargets![0]!.colors!.subarray(0, 4)], [1, 1, 0, 0], 'offsets: as they are, alpha unchanged');
	assert.equal(importThreeGeometry({ ...three, attributes: { position: three.attributes.position! } }).morphTargets?.[0]?.colors, undefined, 'whole colors with no base to take away');
	const rgba = importThreeGeometry({ attributes: { position: three.attributes.position!, color: { array: new Float32Array(12).fill(0.25), itemSize: 4 } } });
	assert.deepEqual([...rgba.colors!.subarray(0, 4)], [0.25, 0.25, 0.25, 0.25]);
	assert.equal(importThreeMaterial({ vertexColors: true }).vertexColors, true);
	assert.equal(importThreeMaterial({}).vertexColors, undefined);
});

test('shiftClip, scaleClip: keys move and stretch; cubic tangents and Bezier handles keep the curve', () => {
	const node = new SceneNode();
	const lin: KeyframeTrack = { target: node, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 2, 0, 0]), interpolation: 'LINEAR' };
	assert.deepEqual([...shiftTrack(lin, 0.5).times], [0.5, 1.5]);
	assert.equal(shiftTrack(lin, 0), lin);
	assert.deepEqual([...scaleTrack(lin, 2).times], [0, 2]);
	assert.throws(() => scaleTrack(lin, 0), /positive/);
	assert.throws(() => scaleClip({ name: 'c', duration: 1, tracks: [] }, -1), /positive/);
	// A cubic spline played twice as long is the same curve, at twice the time.
	const cubic: KeyframeTrack = { target: node, path: 'translation', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 0, 0, 0, 3, 0, 0, -2, 0, 0, 1, 0, 0, 0, 0, 0]), interpolation: 'CUBICSPLINE' };
	const slow = scaleTrack(cubic, 2);
	const a = new Float32Array(3), b = new Float32Array(3);
	for (const t of [0.1, 0.3, 0.5, 0.8]) {
		evaluateTrack(cubic, t, a);
		evaluateTrack(slow, t * 2, b);
		assert.ok(Math.abs(a[0]! - b[0]!) < 1e-6, `cubic at ${t}`);
	}
	assert.deepEqual([...cubic.values.subarray(6, 9)], [3, 0, 0], 'the original is untouched');
	// Bezier: its handles are shares of the gaps, so they stretch too.
	const bt = [0, 1], bv = [0, 0, 0, 1, 2, 0];
	const bz: KeyframeTrack = { target: node, path: 'translation', times: new Float32Array(bt), values: new Float32Array(bv), interpolation: bezierInterpolant(bt, bv, [-1, 0, -1, 0, -1, 0, 0.5, 1, 0.5, 2, 0.5, 0], [0.5, 0, 0.5, 0, 0.5, 0, 2, 1, 2, 2, 2, 0]) };
	const clip = scaleClip(shiftClip({ name: 'c', duration: 1, tracks: [bz, cubic] }, 1), 0.5);
	assert.equal(clip.duration, 1);
	for (const t of [0.2, 0.5, 0.9]) {
		evaluateTrack(bz, t, a);
		evaluateTrack(clip.tracks[0]!, (t + 1) * 0.5, b);
		assert.ok(Math.abs(a[1]! - b[1]!) < 1e-6, `bezier at ${t}`);
	}
	assert.equal(shiftClip({ name: 'c', duration: 1, tracks: [] }, -2).duration, 0);
});

test('createMorphSequenceClips: one clip per numbered run of targets, as Three.js groups them; by name or index', () => {
	const names = ['walk_001', 'walk_002', 'walk_003', 'run1', 'run2', 'run3', 'run4', 'smile'];
	const handles = new ResourceRegistry();
	const geometry = handles.create<GeometryData>('g', { positions: new Float32Array(3), morphTargets: names.map((name) => ({ name })) } as unknown as GeometryData, 0, () => {});
	const weights = new Float32Array(names.length);
	const node = new SceneNode({ name: 'Face', attachment: { kind: 'mesh', geometry, material: handles.create('m', null as never, 0, () => {}), castShadow: false, receiveShadow: false, morphWeights: weights } });
	const clips = createMorphSequenceClips(node, 10);
	assert.deepEqual(clips.map((c) => [c.name, c.tracks.length, +c.duration.toFixed(4)]), [['walk_', 3, 0.3], ['run', 4, 0.4]]);
	assert.deepEqual(clips[1]!.tracks.map((t) => t.times.length), [4, 4, 3, 4], 'a target with no key at 0 gets no closing key, as in Three.js');
	// Three.js r188's keys for 3 targets, looping: off, on, off around each target's frame.
	assert.deepEqual(clips[0]!.tracks.map((t) => [[...t.times].map((x) => +x.toFixed(4)), [...t.values]]), [
		[[0, 0.1, 0.2, 0.3], [1, 0, 0, 1]],
		[[0, 0.1, 0.2, 0.3], [0, 1, 0, 0]],
		[[0, 0.1, 0.2, 0.3], [0, 0, 1, 0]],
	]);
	const mixer = new AnimationMixer();
	weights[7] = 0.7;
	mixer.clipAction(clips[0]!).play();
	mixer.setTime(0.15);
	assert.deepEqual([...weights].map((w) => +w.toFixed(4)), [0, 0.5, 0.5, 0, 0, 0, 0, 0.7], 'only its own targets; the smile stays');
	mixer.dispose();
	const once = createMorphSequenceClip('pick', node, 1, false, ['run2', 0]);
	// Two targets, no loop: Three.js's keys [(i+1)%2, i, (i+1)%2] in time order.
	assert.deepEqual(once.tracks.map((t) => [[...t.times], [...t.values]]), [[[0, 1, 1], [1, 0, 0]], [[0, 0, 1], [0, 0, 1]]]);
	assert.throws(() => createMorphSequenceClip('x', node, 1, true, ['frown']), /no morph target "frown"/);
});

test('clipJSONFromLegacy: Three.js\'s old JSON model animations (parseAnimation), bones and morph keys', () => {
	const json = clipJSONFromLegacy({
		name: 'wave', fps: 24, length: 2,
		hierarchy: [
			{ keys: [{ time: 0, pos: [0, 0, 0], rot: [0, 0, 0, 1], scl: [1, 1, 1] }, { time: 1, pos: [1, 0, 0], rot: [0, 0, Math.SQRT1_2, Math.SQRT1_2] }] },
			{ keys: [] },
			{ keys: [{ time: 0, morphTargets: ['a'] }, { time: 0.5, morphTargets: ['b'] }, { time: 1, morphTarget: 'a', morphTargets: ['a', 'b'] }] },
		],
	}, [{ name: 'Hip' }, 'Knee', { name: 'Body' }], { mesh: 'Body' });
	assert.deepEqual(json.tracks.map((t) => [t.name, t.times, t.values]), [
		['Hip.position', [0, 1], [0, 0, 0, 1, 0, 0]],
		['Hip.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2]],
		['Hip.scale', [0], [1, 1, 1]],
		['Body.morphTargetInfluences[a]', [0, 0.5, 1], [1, 0, 1]],
		['Body.morphTargetInfluences[b]', [0, 0.5, 1], [0, 1, 0]],
	]);
	assert.equal(json.duration, 2);
	assert.equal(clipJSONFromLegacy({ hierarchy: [] }, []).duration, -1);
	assert.equal(clipJSONFromLegacy({}, []).name, 'default');
	// Bound with clipFromJSON: the bones by name, the targets by their names.
	const handles = new ResourceRegistry();
	const geometry = handles.create<GeometryData>('g', { positions: new Float32Array(3), morphTargets: [{ name: 'a' }, { name: 'b' }] } as unknown as GeometryData, 0, () => {});
	const weights = new Float32Array(2);
	const body = new SceneNode({ name: 'Body', attachment: { kind: 'mesh', geometry, material: handles.create('m', null as never, 0, () => {}), castShadow: false, receiveShadow: false, morphWeights: weights } });
	const hip = new SceneNode({ name: 'Hip' });
	const root = new SceneNode({ name: 'Root' });
	root.add(hip);
	root.add(body);
	const { clip, skipped } = clipFromJSON(json, root);
	assert.deepEqual(skipped, []);
	const mixer = new AnimationMixer();
	mixer.clipAction(clip).setLoop('once').play();
	mixer.setTime(0.25);
	assert.deepEqual([+hip.position[0]!.toFixed(4), +weights[0]!.toFixed(4), +weights[1]!.toFixed(4)], [0.25, 0.5, 0.5]);
	mixer.dispose();
});

test('importThreeAnimations: the old multi-material "materials[i]" target, played onto the Three.js material', () => {
	using scene = new SceneGraph();
	const inner: ThreeMaterialLike = { ...stdLikeMaterial(), opacity: 1 };
	const box = threeNode('Box', { geometry: boxLikeGeometry(1), material: { ...stdLikeMaterial(), ...({ materials: [stdLikeMaterial(), inner] } as object) } });
	const clip: ThreeAnimationClipLike = { name: 'm', tracks: [{ name: 'Box.materials[1].opacity', times: [0, 1], values: [1, 0] }, { name: 'Box.materials[5].opacity', times: [0, 1], values: [1, 0] }] };
	const imported = importThreeScene(threeNode('R', { children: [box], animations: [clip] }), scene);
	const { clips, skipped, onThreeObjects } = importThreeAnimations(imported);
	assert.deepEqual(skipped.map((s) => `${s.track}: ${s.reason}`), ['Box.materials[5].opacity: no material there']);
	assert.deepEqual(onThreeObjects.map((o) => o.track), ['Box.materials[1].opacity']);
	const mixer = new AnimationMixer();
	mixer.clipAction(clips[0]!).setLoop('once').play();
	mixer.setTime(0.25);
	assert.equal(inner.opacity, 0.75);
	mixer.dispose();
});

// ---- Lines, points and sprites ----

const hit0 = (): RaycastHit => ({ node: null, triangleIndex: -1, distance: 0, point: [0, 0, 0], u: 0, v: 0 });
const meshNode = (name: string, geometry: GeometryData, material: MaterialData, opts: { position?: Vec3; scale?: Vec3 } = {}): SceneNode => {
	const reg = new ResourceRegistry();
	return new SceneNode({
		name,
		...(opts.position ? { position: opts.position } : {}),
		...(opts.scale ? { scale: opts.scale } : {}),
		attachment: { kind: 'mesh', geometry: reg.create(name, geometry, 0, () => {}), material: reg.create(name, material, 0, () => {}), castShadow: true, receiveShadow: false },
	});
};

test('lineIndices, lineGeometry, pointsGeometry and spriteGeometry build what Three.js\'s LineSegments, Line, LineLoop, Points and Sprite draw', () => {
	assert.deepEqual([...lineIndices(5, 'segments')], [0, 1, 2, 3], 'pairs; an odd last point is left out');
	assert.deepEqual([...lineIndices(4, 'strip')], [0, 1, 1, 2, 2, 3]);
	assert.deepEqual([...lineIndices(3, 'loop')], [0, 1, 1, 2, 2, 0]);
	assert.deepEqual([...lineIndices(1, 'loop')], []);
	assert.ok(lineIndices(70000, 'strip') instanceof Uint32Array, '32-bit indices past 65535 vertices');
	const line = lineGeometry([0, 0, 0, 1, 0, 0, 1, 1, 0], 'strip', { colors: [1, 0, 0, 0, 1, 0, 0, 0, 1] });
	assert.equal(line.topology, 'lines');
	assert.deepEqual([...line.colors!], [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1], 'RGB colors get alpha 1');
	assert.deepEqual([...line.bounds.max], [1, 1, 0]);
	const pts = pointsGeometry([0, 0, 0, 2, 3, 4], { colors: [1, 1, 1, 0.5, 0, 0, 0, 1] });
	assert.equal(pts.topology, 'points');
	assert.deepEqual([...pts.indices], [0, 1]);
	assert.deepEqual([...pts.colors!], [1, 1, 1, 0.5, 0, 0, 0, 1], 'RGBA colors kept');
	const sprite = spriteGeometry([0.5, 0]);
	assert.equal(sprite.topology, 'sprite');
	assert.deepEqual([...sprite.positions], [-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 'center (0.5, 0): anchored at the bottom middle');
	assert.deepEqual([...sprite.uvs!], [0, 1, 1, 1, 1, 0, 0, 0], 'UV (0, 0) at the top left');
	const pm = pointsMaterial({ pointSize: 4, sizeAttenuation: false });
	assert.deepEqual([pm.shading, pm.pointSize, pm.sizeAttenuation], ['unlit', 4, false]);
	assert.equal(spriteMaterial({ rotation: 1 }).alphaMode, 'blend', 'sprites blend by default, as SpriteMaterial is transparent');
	assert.equal(spriteMaterial({ alphaMode: 'mask' }).alphaMode, 'mask');
});

test('Point and sprite shaders: camera-facing quads in WGSL and GLSL; lines keep the mesh vertex shader', () => {
	usePrimitives();
	const points = { ...createUnlitMaterial(), primitive: 'points' as const };
	const w = compileToWGSL(points);
	assert.match(w, /fn vs_main\(in: VSIn, @builtin\(vertex_index\) vi: u32\)/);
	assert.match(w, /if \(mat\.u_pointSize > 0\.0 && frame\.viewport\.z > 0\.5\) \{ px = px \* frame\.viewport\.y \* 0\.5 \/ c\.w; \}/, 'attenuated: size × height ÷ 2 ÷ depth, perspective only');
	assert.match(w, /out\.clipPos = vec4f\(c\.xy \+ q \* px \/ frame\.viewport\.xy \* c\.w, c\.zw\);/);
	const g = compileToGLSL300(points);
	assert.match(g.vertex, /uniform vec4 u_viewport;/);
	assert.match(g.vertex, /\(gl_VertexID & 3\) == 1 \|\| \(gl_VertexID & 3\) == 2/);
	assert.match(g.vertex, /gl_Position = vec4\(c\.xy \+ q \* px \/ u_viewport\.xy \* c\.w, c\.zw\);/);
	const sprite = { ...createUnlitMaterial(), primitive: 'sprite' as const };
	assert.match(compileToWGSL(sprite), /let worldP = vec4f\(ctr\.xyz \+ frame\.cameraRight\.xyz \* a\.x \+ frame\.cameraUp\.xyz \* a\.y, 1\.0\);/);
	assert.match(compileToWGSL(sprite), /if \(mat\.u_pointSize < 0\.0\) \{ a = a \* \(frame\.viewProj \* ctr\)\.w; \}/, 'kept on-screen size: scaled by depth');
	assert.match(compileToGLSL300(sprite).vertex, /a = vec2\(cs \* a\.x - sn \* a\.y, sn \* a\.x \+ cs \* a\.y\);/);
	assert.ok(!compileToWGSL(createUnlitMaterial()).includes('vertex_index'), 'meshes and lines: no quad code');
	assert.match(compileToWGSL({ ...createUnlitMaterial(), vertexColors: true, primitive: 'points' as const }), /out\.color = in\.color;/, 'points keep vertex colors');
});

test('Renderer: lines draw a line list, points a quad a point, sprites unculled quads; lines and points cast shadows', async () => {
	const backend = new HeadlessMockBackend();
	Object.defineProperty(backend, 'canvas', { value: { width: 320, height: 200 } });
	const pipes: PipelineDescriptor[] = [];
	const create = backend.createPipeline.bind(backend);
	backend.createPipeline = (d) => (pipes.push(d), create(d));
	const draws: Array<[number, number]> = [];
	const draw = backend.drawIndexed.bind(backend);
	backend.drawIndexed = (n, i = 1) => (draws.push([n, i]), draw(n, i));
	const indexUploads: number[][] = [];
	const createBuffer = backend.createBuffer.bind(backend);
	backend.createBuffer = (d) => {
		if (d.usage === 'index' && d.initialData) indexUploads.push([...(d.initialData as Uint16Array)]);
		return createBuffer(d);
	};
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const add = (name: string, geometry: GeometryData, material: MaterialData, position: Vec3): void => {
		scene.add(new SceneNode({ name, position, attachment: { kind: 'mesh', geometry: uploadGeometry(scene, renderer, name, geometry), material: registerMaterial(scene, name, material), castShadow: true, receiveShadow: true } }));
	};
	add('L', lineGeometry([0, 0, 0, 1, 0, 0, 1, 1, 0], 'loop'), unlitMaterial(), [-2, 0, 0]);
	add('P', pointsGeometry([0, 0, 0, 0.5, 0, 0, 0, 0.5, 0]), pointsMaterial({ pointSize: 6, sizeAttenuation: false }), [0, 0, 0]);
	add('S', spriteGeometry(), spriteMaterial({ rotation: 0.5 }), [2, 0, 0]);
	add('B', createBoxGeometry(1), pbrMaterial(), [0, -2, 0]);
	scene.add(new SceneNode({ name: 'Sun', position: [0, 10, 0], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: true } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 8], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	draws.length = 0;
	const stats = renderer.render(scene, cam, 1.6);
	assert.deepEqual(indexUploads.slice(-4, -1), [[0, 1, 1, 2, 2, 0], [0, 1, 2, 0, 2, 3], [0, 1, 2, 0, 2, 3]], 'a loop of 3 segments; points bind one quad\'s indices');
	assert.equal(stats.shadowDrawCalls, 3, 'the box, the lines and the points cast shadows; the sprite, as in Three.js, doesn\'t');
	const casters = pipes.filter((d) => d.shadowPass && d.shadowMaterial);
	assert.deepEqual(casters.map((d) => d.topology).sort(), ['line-list', 'point-quads'], 'lines and points have their own shadow casters');
	assert.equal(casters.find((d) => d.topology === 'point-quads')!.cullMode, 'none', 'a point\'s shadow faces the light');
	assert.equal(stats.drawCalls, 4);
	assert.equal(stats.triangles, 12, 'only the box\'s triangles count as triangles');
	assert.ok(draws.some(([n, i]) => n === 6 && i === 3), 'points: 6 indices, once for each of the 3 points');
	assert.ok(draws.some(([n, i]) => n === 6 && i === 1), 'the line loop and the sprite draw their indices once');
	const line = pipes.find((d) => d.label.startsWith('Pipeline:lines|'))!;
	const point = pipes.find((d) => d.label.startsWith('Pipeline:points|'))!;
	const sprite = pipes.find((d) => d.label.startsWith('Pipeline:sprite|'))!;
	assert.equal(line.topology, 'line-list');
	assert.equal(point.topology, 'point-quads');
	assert.equal(point.cullMode, 'none', 'quads face the camera, whatever the winding');
	assert.equal(sprite.topology, undefined, 'sprites are triangles');
	assert.equal(sprite.cullMode, 'none');
	assert.ok(sprite.alphaBlend);
	const fu = backend.lastFrameUniforms!;
	const vp = [...fu.subarray(FRAME_LAYOUT.viewport, FRAME_LAYOUT.viewport + 4)];
	assert.deepEqual(vp.slice(0, 3), [320, 200, 2], 'viewport size and a reverse-Z perspective camera');
	assert.ok(Math.abs(vp[3]! - 100 / Math.tan(0.5)) < 1e-3, 'pixels a world unit spans at depth 1: half the height ÷ tan(fov / 2)');
	// The sprite is drawn last (blended): its rotation, and the sign that says it shrinks with distance.
	const mu = backend.lastMaterialUniforms!;
	assert.deepEqual([mu[54], mu[55]], [1, 0.5]);

	// A sprite is culled by a cube its turned quad fits in: here turned to face a camera looking along +X.
	scene.add(new SceneNode({ name: 'Wide', position: [0, 0, 30], scale: [40, 1, 0.01], attachment: { kind: 'mesh', geometry: uploadGeometry(scene, renderer, 'W', spriteGeometry()), material: registerMaterial(scene, 'W', spriteMaterial()), castShadow: false, receiveShadow: false } }));
	const side = new SceneNode({ name: 'Side', position: [-10, 0, 15], quaternion: quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], -Math.PI / 2), attachment: { kind: 'camera', fovRad: 0.4, near: 0.1, far: 100, reverseZ: true } });
	scene.add(side);
	const before = renderer.render(scene, side, 1).culledNodes;
	assert.ok(before <= 4, `the 40-wide sprite faces the side camera, so it is in view (${before} culled)`);
	backend.createPipeline = create;
});

test('blend: a mode makes a material blended, gives it a pipeline of its own, and maps to WebGL; importThreeMaterial() reads blending', async () => {
	const backend = new PipelineLog();
	const renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 10], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const shaders = new Set<number>();
	for (const [name, options] of Object.entries({ over: { alphaMode: 'blend' as const }, add: { blend: additiveBlend }, solid: { blend: additiveBlend, alphaMode: 'opaque' as const } }))
		scene.add(new SceneNode({ name, attachment: { kind: 'mesh', geometry: box, material: registerMaterial(scene, name, unlitMaterial(options)), castShadow: false, receiveShadow: false } }));
	renderer.render(scene, cam, 1);
	const main = backend.bound.filter((d) => !d.shadowPass);
	assert.equal(main.length, 3);
	for (const d of main) if (d.alphaBlend) shaders.add(d.shaderId);
	assert.deepEqual(main.map((d) => [!!d.alphaBlend, d.blend, d.depthWrite]), [[false, undefined, true], [true, undefined, false], [true, additiveBlend, false]]);
	assert.equal(shaders.size, 1, 'modes share one shader');
	const read = (m: object) => { const { alphaMode, blend } = importThreeMaterial({ type: 'MeshBasicMaterial', ...m } as never); return [alphaMode, blend]; };
	assert.deepEqual([read({ blending: 1 }), read({ blending: 2 }), read({ blending: 3 }), read({ blending: 4, transparent: true })], [[undefined, undefined], ['blend', additiveBlend], ['blend', subtractiveBlend], ['blend', multiplyBlend]]);
});

test('createParticles(): the same flight at any frame rate, bursts, limits, bounds and order', async () => {
	const backend = new HeadlessMockBackend();
	const renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 10], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	renderer.render(scene, cam, 1);
	const buffers = backend.liveBufferCount;
	const mesh = (p: Particles) => p.node.attachment as MeshAttachment;
	const place = (p: Particles, i = 0) => [...mesh(p).instances!.subarray(i * 16 + 12, i * 16 + 15)];
	const near = (got: readonly number[], want: readonly number[], eps = 1e-4) => assert.ok(got.length === want.length && got.every((v, i) => Math.abs(v - want[i]!) < eps), `${got} is not ${want}`);

	// One, straight up at 4 units a second under gravity: 60 small steps land where one big one does.
	const flight = { rate: 0, life: 2, spread: 0, speed: 4, gravity: [1, -2, 0] as [number, number, number], sizes: [1, 3], colors: [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 0]] as [number, number, number, number][] };
	const a = createParticles(scene, renderer, flight), b = createParticles(scene, renderer, flight);
	a.emit(1), b.emit(1);
	a.update(1);
	for (let i = 0; i < 60; i++) b.update(1 / 60);
	near(place(a), [0.5, 4 - 1, 0]);
	near(place(b), place(a), 1e-3);
	near([mesh(a).instances![0]!, ...mesh(a).instanceColors!.subarray(0, 4)], [2, 0, 1, 0, 1]);
	near(mesh(a).instanceBounds!.min, [0.5 - Math.SQRT2, 3 - Math.SQRT2, -Math.SQRT2]);
	a.update(1.01);
	assert.deepEqual([a.count, mesh(a).drawRange![0]], [0, 0], 'it dies at the end of its life');
	assert.equal(renderer.render(scene, cam, 1).drawCalls, 1, 'an empty system draws nothing');

	// Drag: speed falls as e^(-kt), and in the end it falls at gravity / drag.
	const c = createParticles(scene, renderer, { ...flight, life: 100, gravity: [0, -2, 0], drag: 2 });
	c.emit(1);
	c.update(1);
	near(place(c), [0, 4 * (1 - Math.exp(-2)) / 2 - (1 - (1 - Math.exp(-2)) / 2), 0]);
	c.update(49);
	const y = place(c)[1]!;
	c.update(1);
	near([place(c)[1]! - y], [-1], 1e-3);

	// A steady flow is spread along its way, not in clumps, and never more than `max`.
	const d = createParticles(scene, renderer, { ...flight, rate: 10, life: 10, speed: 1, gravity: [0, 0, 0], max: 25 });
	d.update(1);
	assert.equal(d.count, 10);
	near(Array.from({ length: 10 }, (_, i) => place(d, i)[1]!).sort((p, q) => p - q), Array.from({ length: 10 }, (_, i) => i / 10));
	d.update(60);
	assert.ok(d.count <= 25);

	// Directions stay in the cone, whichever way it points, and fill it.
	for (const direction of [[0, 1, 0], [0, 0, -1], [1, -2, 0.5]] as [number, number, number][]) {
		const e = createParticles(scene, renderer, { rate: 0, life: 9, direction, spread: 0.5, speed: 1 });
		e.emit(500);
		e.update(1);
		const len = Math.hypot(...direction);
		const off = Array.from({ length: 500 }, (_, i) => place(e, i)).map((p) => Math.acos(Math.min(1, p.reduce((s, v, k) => s + v * direction[k]!, 0) / len / Math.hypot(...p))));
		assert.ok(Math.max(...off) < 0.501 && Math.max(...off) > 0.45, `${Math.max(...off)}`);
		e.dispose();
	}

	// Farthest from the camera first, colors along with them.
	const f = createParticles(scene, renderer, { rate: 0, life: 9, direction: [0, 0, 1], spread: Math.PI, speed: [1, 5], colors: [[1, 1, 1, 1], [0, 0, 0, 1]] });
	for (let i = 0; i < 20; i++) f.emit(1), f.update(0.1);
	f.update(0, farthestFirst(cam));
	const z = Array.from({ length: 20 }, (_, i) => place(f, i)[2]!);
	assert.deepEqual(z, [...z].sort((p, q) => p - q));
	assert.equal(new Set(Array.from({ length: 20 }, (_, i) => mesh(f).instanceColors![i * 4]!.toFixed(4))).size, 20);
	assert.equal(renderer.render(scene, cam, 1).drawCalls > 0, true);
	for (const p of [a, b, c, d, f]) p.dispose();
	for (let i = 0; i < 12; i++) renderer.render(scene, cam, 1);
	assert.equal(backend.liveBufferCount, buffers, 'every buffer is given back');
	const glow = glowTexture(8);
	assert.ok(glow.data[3]! === 0 && glow.data[(4 * 8 + 4) * 4 + 3]! > 150);
});

test('Particles turn, and bounce off floors, balls and meshes', async () => {
	const renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const mesh = (p: Particles) => p.node.attachment as MeshAttachment;
	const place = (p: Particles, i = 0) => [...mesh(p).instances!.subarray(i * 16 + 12, i * 16 + 15)];
	const near = (got: readonly number[], want: readonly number[], eps = 1e-3) => assert.ok(got.length === want.length && got.every((v, i) => Math.abs(v - want[i]!) < eps), `${got} is not ${want}`);
	const still = { rate: 0, life: 100, speed: 0, sizes: [2] };

	// Sprites turn about Z, by angle + spin × age; a mesh about an axis of its own. Neither changes size.
	const a = createParticles(scene, renderer, { ...still, angle: 0.5, spin: 2 });
	a.emit(1), a.update(0.25);
	near([...mesh(a).instances!.subarray(0, 3)], [2 * Math.cos(1), 2 * Math.sin(1), 0]);
	// Rays hit them as they are drawn: at a corner of the turned square, and not where that was before.
	const eye = new SceneNode({ name: 'Eye', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(eye);
	scene.root.updateWorldMatrices();
	const raycaster = new Raycaster();
	raycaster.camera = eye;
	const hits = (angle: number) => raycaster.raycastNodeFirst(a.node, { origin: [1.3 * Math.cos(angle), 1.3 * Math.sin(angle), 5], direction: [0, 0, -1] }, { node: null, triangleIndex: -1, distance: 0, point: [0, 0, 0], u: 0, v: 0 });
	assert.deepEqual([hits(Math.PI / 4 + 1), hits(Math.PI / 4)], [true, false]);
	const b = createParticles(scene, renderer, { ...still, spin: 1, geometry: createBoxGeometry(1) });
	b.emit(2), b.update(1);
	const m = mesh(b).instances!;
	near([0, 4, 8, 16].map((o) => Math.hypot(m[o]!, m[o + 1]!, m[o + 2]!)), [2, 2, 2, 2]);
	near([(m[0]! + m[5]! + m[10]!) / 2, (m[16]! + m[21]! + m[26]!) / 2], [1 + 2 * Math.cos(1), 1 + 2 * Math.cos(1)]);
	assert.ok(Math.abs(m[0]! - m[16]!) > 1e-3, 'each about its own axis');

	// Dropped from 2 under g = 8, it lands after 1/√2 s at √32 a second, and comes back up at half that: 0.5 high.
	const fall = { ...still, origin: [0, 2, 0] as [number, number, number], gravity: [0, -8, 0] as [number, number, number] }, center = { radius: 0 };
	const c = createParticles(scene, renderer, { ...fall, collide: bounceOff([planeCollider()], { ...center, bounce: 0.5 }) });
	c.emit(1);
	let landed = false, high = 0, low = 0;
	for (let i = 0; i < 2000; i++) {
		c.update(0.005);
		const y = place(c)[1]!;
		landed ||= y < 0.05;
		if (landed) high = Math.max(high, y);
		low = Math.min(low, y);
	}
	near([high, low], [0.5, 0], 0.02);
	near(place(c), [0, 0, 0], 0.01);
	// One big step doesn't fall through, whatever is in the way.
	const d = createParticles(scene, renderer, { ...fall, collide: bounceOff([planeCollider([0, 2, 0], -1)], { ...center, bounce: 0 }) });
	d.emit(1), d.update(5);
	near(place(d), [0, -1, 0]);
	// Friction stops a sliding one; without it, it slides on at its own speed.
	const slide = (friction: number): number => {
		const p = createParticles(scene, renderer, { ...fall, origin: [0, 0, 0], direction: [1, 0, 0], spread: 0, speed: 1, collide: bounceOff([planeCollider()], { ...center, bounce: 0, friction }) });
		p.emit(1);
		for (let i = 0; i < 100; i++) p.update(0.01);
		return place(p)[0]!;
	};
	near([slide(0)], [1], 0.01);
	near([slide(0.5)], [1 / 8], 0.02);

	// A ball, hit straight on, and past which one flies; from inside, one is put on its surface.
	const ball = sphereCollider([0, 0, 0], 1);
	near([ball([0, 3, 0], [0, -3, 0], new Float32Array(16), 0)!.at], [1 / 3]);
	assert.equal(ball([2, 3, 0], [2, -3, 0], new Float32Array(16), 0), undefined);
	near(ball([0.5, 0, 0], [0.4, 0, 0], new Float32Array(16), 0)!.point, [1, 0, 0]);
	// A mesh, scaled unevenly and tilted, against particles whose node is turned and moved: the hit is on its face, and the bounce square to it.
	const slab = new SceneNode({ name: 'Slab', position: [1, 0, 0], quaternion: quatFromAxisAngle([0, 0, 0, 1], [0, 0, 1], 0.5), scale: [9, 1, 5], attachment: { kind: 'mesh', geometry: uploadGeometry(scene, renderer, 'Slab', createBoxGeometry(1)), material: registerMaterial(scene, 'Slab', pbrMaterial({})), castShadow: false, receiveShadow: false } });
	scene.add(slab);
	const e = createParticles(scene, renderer, { ...still, direction: [0, 0, -1], spread: 0, speed: 1, collide: bounceOff([meshCollider(new Raycaster(), slab)], { ...center, bounce: 1, friction: 0 }) });
	// Its -Z is the world's down.
	e.node.setPosition(1, 3, 0);
	e.node.setQuaternion(...quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -Math.PI / 2));
	e.emit(1);
	const top = 0.5 / Math.cos(0.5), after = 5 - (3 - top);
	e.update(5);
	const world = transformPoint([0, 0, 0], e.node.worldMatrix, place(e) as [number, number, number]);
	near(world, [1 - Math.sin(1) * after, top + Math.cos(1) * after, 0], 2e-3);

	// By default it is a particle's side that touches, half its size from its middle: on a plane, a ball, and a mesh, also one it only slides along.
	const rest = (collider: Parameters<typeof bounceOff>[0][number], from: [number, number, number], more = {}): number[] => {
		const p = createParticles(scene, renderer, { ...fall, sizes: [0.4], origin: from, spread: 0, ...more, collide: bounceOff([collider], { bounce: 0, friction: 0 }) });
		p.emit(1);
		for (let i = 0; i < 100; i++) p.update(0.01);
		return place(p);
	};
	near(rest(planeCollider(), [0, 1, 0]), [0, 0.2, 0], 2e-3);
	near(rest(sphereCollider([0, 0, 0], 1), [0, 2, 0]), [0, 1.2, 0], 2e-3);
	const table = new SceneNode({ name: 'Table', position: [0, 50, 0], scale: [20, 1, 20], attachment: { kind: 'mesh', geometry: uploadGeometry(scene, renderer, 'Table', createBoxGeometry(1)), material: registerMaterial(scene, 'Table', pbrMaterial({})), castShadow: false, receiveShadow: false } });
	scene.add(table);
	near(rest(meshCollider(new Raycaster(), table), [0, 51, 0]), [0, 50.7, 0], 2e-3);
	near(rest(meshCollider(new Raycaster(), table), [0, 50.7, 0], { direction: [1, 0, 0], speed: 3 }), [3, 50.7, 0], 0.01);
});

test('bumpEachOther(): particles push one another apart as balls do', async () => {
	const renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const at = (p: Particles, i: number) => [...(p.node.attachment as MeshAttachment).instances!.subarray(i * 16 + 12, i * 16 + 15)] as [number, number, number];
	const x = (p: Particles, i: number) => at(p, i)[0];
	// Two head on, without loss: they swap speeds. With `bounce: 0` they go on together, standing still.
	for (const [bounce, far] of [[1, 2.5], [0, 0.5]] as const) {
		const p = createParticles(scene, renderer, { rate: 0, life: 99, spread: 0, sizes: [1], speed: 1, together: bumpEachOther({ bounce }) });
		p.settings.direction = [1, 0, 0], p.settings.origin = [-2, 0, 0], p.emit(1);
		p.settings.direction = [-1, 0, 0], p.settings.origin = [2, 0, 0], p.emit(1);
		for (let i = 0; i < 350; i++) p.update(0.01);
		assert.ok(Math.abs(x(p, 0) + far) < 0.03 && Math.abs(x(p, 1) - far) < 0.03, `${x(p, 0)} ${x(p, 1)}`);
	}
	// A heap poured into a corner: at the end none lies in another, nor in the floor, and they have piled up.
	let seed = 5;
	const p = createParticles(scene, renderer, {
		rate: 0, life: 99, sizes: [0.4], radius: 1, origin: [0, 2, 0], speed: 0, gravity: [0, -9, 0], drag: 0.5, random: () => (seed = (seed * 16807) % 2147483647) / 2147483647,
		collide: bounceOff([planeCollider(), planeCollider([1, 0, 0], -1), planeCollider([-1, 0, 0], -1), planeCollider([0, 0, 1], -1), planeCollider([0, 0, -1], -1)], { bounce: 0 }), together: bumpEachOther({ bounce: 0 }),
	});
	p.emit(80);
	for (let i = 0; i < 600; i++) p.update(1 / 60);
	const all = Array.from({ length: 80 }, (_, i) => at(p, i));
	const closest = Math.min(...all.flatMap((a, i) => all.slice(i + 1).map((b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]))));
	assert.ok(closest > 0.34, `${closest}`);
	assert.ok(Math.min(...all.map((a) => a[1])) > 0.199 && Math.max(...all.map((a) => a[1])) > 0.6, `${Math.min(...all.map((a) => a[1]))} ${Math.max(...all.map((a) => a[1]))}`);
});

test('movingCollider(), bumpEachOther(): particles are carried, struck and pushed, moved by the CPU or the GPU', async () => {
	const renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const at = (p: Particles, i = 0) => { const { instances, placed } = p.node.attachment as MeshAttachment; return [...(placed?.() ?? instances!).subarray(i * 16 + 12, i * 16 + 15)] as [number, number, number]; };
	const near = (a: number[], b: number[], eps: number, what: string) => assert.ok(a.every((v, k) => Math.abs(v - b[k]!) < eps), `${what}: ${a} is not ${b}`);
	const box = (name: string, scale: [number, number, number]) => {
		const node = new SceneNode({ name, scale, attachment: { kind: 'mesh', geometry: uploadGeometry(scene, renderer, name, createBoxGeometry(1)), material: registerMaterial(scene, name, pbrMaterial({})), castShadow: false, receiveShadow: false } });
		scene.add(node);
		return node;
	};
	type Colliders = Parameters<typeof bounceOff>[0];
	const kinds = [
		(o: object, c: Colliders, b: object) => createParticles(scene, renderer, { rate: 0, life: 99, spread: 0, speed: 0, ...o, collide: bounceOff(c, b) }),
		(o: object, c: Colliders, b: object) => createGPUParticles(scene, renderer, { rate: 0, life: 99, spread: 0, speed: 0, ...o, collide: bounceAhead(c, b) }),
	];
	for (const [k, make] of kinds.entries()) for (const dt of [1 / 60, 1 / 10]) {
		const name = `${k ? 'GPU' : 'CPU'}, ${dt}`;
		// A lift that goes up, stops and goes aside, with one particle on it.
		const lift = box('Lift', [8, 1, 8]), rider = make({ origin: [0, 1, 0], gravity: [0, -10, 0], sizes: [0.4] }, [planeCollider([0, 1, 0], -5), movingCollider(lift, meshCollider(new Raycaster(), lift))], { bounce: 0, friction: 1 });
		rider.emit(1);
		const go = (seconds: number, way: [number, number, number]) => { for (let i = 0; i < Math.round(seconds / dt); i++) lift.setPosition(...(lift.position.map((v, j) => v + way[j]! * dt) as [number, number, number])), rider.update(dt); };
		go(1, [0, 0, 0]);
		near(at(rider), [0, 0.7, 0], 0.01, `${name}: at rest`);
		go(2, [0, 6, 0]);
		near(at(rider), [0, 12.7, 0], 0.02, `${name}: lifted`);
		go(1, [0, 0, 0]);
		go(2, [1, 0, 0]);
		const [x, y] = at(rider);
		assert.ok(Math.abs(y - 12.7) < 0.02 && x > 1.7 && x < 2.02, `${name}: carried ${x} ${y}`);
		go(2, [0, -3, 0]);
		near([at(rider)[1]], [6.7], 0.03, `${name}: let down`);
		rider.dispose();
		// A ball on a turned, scaled arm goes past in one step, and strikes it.
		const arm = new SceneNode({ name: 'Arm', position: [-20, 0, 0], quaternion: [0, 0, Math.SQRT1_2, Math.SQRT1_2], scale: [2, 2, 2] });
		scene.add(arm);
		const struck = make({ sizes: [0.2] }, [movingCollider(arm, sphereCollider([0, 0, 0], 0.5))], { bounce: 1, friction: 0 });
		struck.emit(1);
		struck.update(dt);
		near(at(struck), [0, 0, 0], 1e-6, `${name}: not yet`);
		arm.setPosition(4, 0, 0);
		struck.update(dt);
		const first = at(struck)[0], speed = 24 / dt;
		struck.update(dt);
		// It parts with twice the ball's speed, and the ball has stopped.
		near([at(struck)[0] - first], [speed * 2 * dt], 0.5, `${name}: struck`);
		assert.ok(first > 5, `${name}: ${first}`);
		struck.dispose();
	}
	// Two head on swap speeds; a heap in a corner piles up, and none of it is in the floor.
	for (const [bounce, far] of [[1, 2.5], [0, 0.5]] as const) {
		const p = createGPUParticles(scene, renderer, { rate: 0, life: 99, spread: 0, sizes: [1], speed: 1, together: bumpEachOther({ bounce }) });
		p.settings.direction = [1, 0, 0], p.settings.origin = [-2, 0, 0], p.emit(1);
		p.settings.direction = [-1, 0, 0], p.settings.origin = [2, 0, 0], p.emit(1);
		for (let i = 0; i < 350; i++) p.update(0.01);
		near([at(p, 0)[0], at(p, 1)[0]], [-far, far], 0.03, 'head on');
	}
	const floor = box('Floor', [9, 1, 9]);
	for (const make of [createParticles, createGPUParticles] as (typeof createParticles)[]) {
		let seed = 5;
		const walls = [meshCollider(new Raycaster(), floor), planeCollider([1, 0, 0], -1), planeCollider([-1, 0, 0], -1), planeCollider([0, 0, 1], -1), planeCollider([0, 0, -1], -1)];
		const p = make(scene, renderer, { rate: 0, life: 99, sizes: [0.4], radius: 1, origin: [0, 3, 0], speed: 0, gravity: [0, -9, 0], drag: 0.5, random: () => (seed = (seed * 16807) % 2147483647) / 2147483647, collide: (make === createParticles ? bounceOff : bounceAhead)(walls, { bounce: 0 }) as ReturnType<typeof bounceOff>, together: bumpEachOther({ bounce: 0 }) });
		p.emit(80);
		for (let i = 0; i < 600; i++) p.update(1 / 60);
		const all = Array.from({ length: 80 }, (_, i) => at(p, i)), heights = all.map((a) => a[1]);
		const closest = Math.min(...all.flatMap((a, i) => all.slice(i + 1).map((b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]))));
		assert.ok(closest > 0.34 && Math.min(...heights) > 0.699 && Math.max(...heights) > 1.1, `${make.name}: ${closest} ${Math.min(...heights)} ${Math.max(...heights)}`);
		p.dispose();
	}
});

test('posedCopy(): rays and particles hit a skinned mesh as it stands', async () => {
	const renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const joint = new SceneNode({ name: 'Joint' });
	const box = createBoxGeometry(1), n = box.positions.length / 3;
	const mesh = new SceneNode({ name: 'Body', attachment: { kind: 'mesh', geometry: uploadGeometry(scene, renderer, 'Body', { ...box, joints: new Uint16Array(n * 4), weights: Float32Array.from({ length: n * 4 }, (_, i) => +(i % 4 === 0)) }), material: registerMaterial(scene, 'Body', pbrMaterial({})), castShadow: false, receiveShadow: false, skin: { joints: [joint] } } });
	scene.add(mesh);
	scene.add(joint);
	joint.setPosition(3, 0, 0);
	const copy = posedCopy(mesh), raycaster = new Raycaster();
	const hits = (x: number) => raycaster.raycastNodeFirst(copy.node, { origin: [x, 5, 0], direction: [0, -1, 0] }, { node: null, triangleIndex: -1, distance: 0, point: [0, 0, 0], u: 0, v: 0 });
	assert.deepEqual([hits(0), hits(3)], [false, true]);
	joint.setPosition(-3, 1, 0);
	copy.update();
	assert.deepEqual([hits(3), hits(-3)], [false, true]);
	const p = createParticles(scene, renderer, { rate: 0, life: 9, speed: 0, origin: [-3, 4, 0], gravity: [0, -9, 0], sizes: [0.2], collide: bounceOff([meshCollider(raycaster, copy.node)], { bounce: 0 }) });
	p.emit(1);
	for (let i = 0; i < 120; i++) p.update(1 / 60);
	assert.ok(Math.abs((p.node.attachment as MeshAttachment).instances![13]! - 1.6) < 0.01);
});

test('createGPUParticles(): writes each particle once, reuses places, and winds back its clock', async () => {
	const backend = new HeadlessMockBackend(), renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 10], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	renderer.render(scene, cam, 1);
	const buffers = backend.liveBufferCount;
	const p = createGPUParticles(scene, renderer, { rate: 10, life: 2, max: 25, speed: 3, spread: 0, gravity: [0, -2, 0], sizes: [1, 2] });
	const at = p.node.attachment as MeshAttachment, i = at.instances!;
	const written: number[] = [], write = backend.writeBuffer.bind(backend);
	backend.writeBuffer = (b, d, o) => (written.push(d.byteLength), write(b, d, o));
	p.update(1);
	assert.deepEqual([p.count, written], [10, [640]]);
	written.length = 0;
	p.update(0.05);
	assert.deepEqual([p.count, written], [10, []], 'nothing new, nothing written');
	// The box holds the whole flight: up by at most 6, down by at most 4 from there, and the sprite.
	assert.ok(at.instanceBounds!.max[1] >= 6 && at.instanceBounds!.min[1] <= -4 && at.instanceBounds!.max[1] < 8);
	assert.ok(renderer.render(scene, cam, 1).drawCalls === 1);
	p.update(1);
	for (let k = 0; k < 200; k++) {
		p.update(0.05);
		assert.ok(p.count >= 18 && p.count <= 21, `${p.count}`);
	}
	assert.equal(at.drawRange![0], 25);
	// Past 1000 s the clock goes back to 0, and the births with it: ages stay as they were.
	const ages = () => Array.from({ length: 25 }, (_, k) => at.material.value.customParams![0] - i[k * 16 + 7]!).filter((a) => a < 2).sort((a, b) => a - b);
	for (let k = 0; k < 10000; k++) p.update(0.1);
	assert.ok(at.material.value.customParams![0] < 1000);
	const now = ages();
	assert.ok(now.length >= 19 && now.every((a, k) => k === 0 || Math.abs(a - now[k - 1]! - 0.1) < 1e-2), `${now}`);
	// No more than `max`, and none that still flies is lost to a new one.
	(p.settings as { rate: number }).rate = 0;
	p.update(3);
	assert.equal(p.count, 0);
	p.emit(100), p.update(0.1);
	assert.equal(p.count, 25);
	p.emit(5), p.update(0.1);
	assert.deepEqual([p.count, i[3]], [25, 0]);
	p.dispose();

	// Where rays, sorting and exports find them is where createParticles() puts them, turned as it turns them, with any number of sizes.
	const flight = { rate: 0, life: 4, speed: [1, 3] as const, gravity: [0, -3, 1] as [number, number, number], drag: 0.4, angle: 0.3, spin: 2, sizes: [1, 3, 0.5] };
	const chance = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
	const cpu = createParticles(scene, renderer, { ...flight, random: chance(3) }), gpu = createGPUParticles(scene, renderer, { ...flight, random: chance(3) });
	for (const q of [cpu, gpu]) q.emit(1), q.update(0.9), q.update(0.4);
	const [one, two] = [(cpu.node.attachment as MeshAttachment).instances!, (gpu.node.attachment as MeshAttachment).placed!()];
	for (let k = 0; k < 16; k++) assert.ok(Math.abs(one[k]! - two[k]!) < 1e-4, `${k}: ${one[k]} ${two[k]}`);
	const raycaster = new Raycaster();
	raycaster.camera = cam;
	scene.root.updateWorldMatrices();
	const ray = (px: number, py: number) => raycaster.raycastNodeFirst(gpu.node, { origin: [px, py, 10], direction: [0, 0, -1] }, { node: null, triangleIndex: -1, distance: 0, point: [0, 0, 0], u: 0, v: 0 });
	assert.deepEqual([ray(two[12]!, two[13]!), ray(two[12]! + 3, two[13]!)], [true, false]);

	// Farthest first, with each one's next bounce kept with it.
	const heap = createGPUParticles(scene, renderer, { rate: 0, life: 99, speed: 0, radius: 4, origin: [0, 6, 0], gravity: [0, -5, 0], sizes: [0.2], random: chance(9), collide: bounceAhead([planeCollider()], { bounce: 0.4 }) });
	heap.emit(30);
	const spots = () => { const m = (heap.node.attachment as MeshAttachment).placed!(); return Array.from({ length: 30 }, (_, k) => [...m.subarray(k * 16 + 12, k * 16 + 15)]); };
	for (let k = 0; k < 300; k++) {
		heap.update(1 / 30, farthestFirst(cam));
		assert.ok(spots().every((q, j, l) => q[1]! > 0.09 && (!j || q[2]! >= l[j - 1]![2]! - 1e-5)));
	}
	assert.ok(spots().every((q) => Math.abs(q[1]! - 0.1) < 0.005), 'all at rest on the floor');
	written.length = 0;
	for (let k = 0; k < 60; k++) heap.update(1 / 60);
	assert.deepEqual(written, [], 'what lies still costs nothing');

	// Bounces and slides end up where bounceOff() has them, on a tilted plane and past its ball.
	for (const [bounce, friction, normal] of [[0.7, 0, [0, 1, 0]], [0, 0.3, [0, 1, 0]], [0, 0.2, [1, 3, 0]], [0, 0.9, [1, 3, 0]]] as [number, number, [number, number, number]][]) {
		const fall = { rate: 0, life: 99, speed: 2, spread: 0, direction: [1, 0, 0] as [number, number, number], origin: [0, 1, 0] as [number, number, number], gravity: [0, -9, 0] as [number, number, number], sizes: [0.2] };
		const [c, g] = [createParticles(scene, renderer, { ...fall, collide: bounceOff([planeCollider(normal)], { bounce, friction }) }), createGPUParticles(scene, renderer, { ...fall, collide: bounceAhead([planeCollider(normal)], { bounce, friction }) })];
		for (const q of [c, g]) q.emit(1);
		for (let k = 0; k < 1500; k++) c.update(1 / 1000), g.update(1 / 1000);
		const [u, v] = [(c.node.attachment as MeshAttachment).instances!, (g.node.attachment as MeshAttachment).placed!()];
		assert.ok(Math.hypot(u[12]! - v[12]!, u[13]! - v[13]!) < 0.06, `bounce ${bounce} friction ${friction}: ${u.slice(12, 14)} and ${v.slice(12, 14)}`);
		c.dispose(), g.dispose();
	}
	for (const q of [cpu, gpu, heap]) q.dispose();
	for (let k = 0; k < 12; k++) renderer.render(scene, cam, 1);
	assert.equal(backend.liveBufferCount, buffers, 'every buffer is given back');
});

/** A TrueType file with a square ring for "O" (1000 wide), a disc for "." all in control points, and "Ö" made of both. */
function tinyFont(format: 4 | 12): Uint8Array {
	const be = (...v: Array<[number, 1 | 2 | 4]>): number[] => v.flatMap(([n, size]) => Array.from({ length: size }, (_, i) => (n >> ((size - 1 - i) * 8)) & 255));
	const w = (...v: number[]): number[] => be(...v.map((n) => [n, 2] as [number, 2])), l = (...v: number[]): number[] => be(...v.map((n) => [n, 4] as [number, 4]));
	const simple = (contours: Array<Array<[number, number, number]>>): number[] => {
		const all = contours.flat();
		let end = -1, x = 0, y = 0;
		return [...w(contours.length, 0, 0, 0, 0), ...contours.flatMap((c) => w((end += c.length))), ...w(0), ...all.map((p) => p[2]), ...all.flatMap((p) => { const d = p[0] - x; x = p[0]; return w(d); }), ...all.flatMap((p) => { const d = p[1] - y; y = p[1]; return w(d); })];
	};
	const ring = simple([[[100, 0, 1], [100, 700, 1], [800, 700, 1], [800, 0, 1]], [[300, 200, 1], [600, 200, 1], [600, 500, 1], [300, 500, 1]]]);
	const dot = simple([[[0, 0, 0], [0, 200, 0], [200, 200, 0], [200, 0, 0]]]);
	// The ring as it is, then the disc at half its size, 400 and 800 further.
	const both = [...w(-1, 0, 0, 0, 0), ...w(0x23, 1, 0, 0), ...w(0x0b, 2, 400, 800, 0x2000)];
	const pad = (b: number[]): number[] => [...b, ...Array(-b.length & 3).fill(0)];
	const glyphs = [[], ring, dot, both].map(pad), loca = [0];
	for (const g of glyphs) loca.push(loca.at(-1)! + g.length);
	const map = format === 12 ? [...w(12, 0), ...l(16 + 36, 0, 3, 46, 46, 2, 79, 79, 1, 214, 214, 3)] : [...w(4, 48, 0, 8, 0, 0, 0), ...w(46, 79, 214, 0xffff, 0), ...w(46, 79, 214, 0xffff), ...w(2 - 46, 1 - 79, 3 - 214, 1), ...w(0, 0, 0, 0)];
	const tables: Array<[string, number[]]> = [
		['cmap', [...w(0, 1, 3, format === 12 ? 10 : 1), ...l(12), ...map]],
		['glyf', glyphs.flat()],
		['head', [...l(0x10000, 0, 0, 0x5f0f3cf5), ...w(0, 1000), ...Array(30).fill(0), ...w(1, 0)]],
		['hhea', [...l(0x10000), ...w(800, -200), ...Array(26).fill(0), ...w(2)]],
		['hmtx', w(500, 0, 1000, 0, 0, 0)],
		['loca', l(...loca)],
	];
	const out = [...l(0x10000), ...w(tables.length, 0, 0, 0)], body: number[] = [];
	for (const [name, data] of tables) {
		out.push(...[...name].map((c) => c.charCodeAt(0)), ...l(0, 12 + tables.length * 16 + body.length, data.length));
		body.push(...pad(data));
	}
	return new Uint8Array([...out, ...body]);
}

test('parseFont() and createTextGeometry(): letters as shapes, with no browser', () => {
	const area = (o: readonly (readonly [number, number])[]) => o.reduce((s, p, i) => { const q = o[(i + 1) % o.length]!; return s + (p[0] * q[1] - q[0] * p[1]) / 2; }, 0);
	for (const format of [4, 12] as const) {
		const font = parseFont(tinyFont(format));
		assert.deepEqual([font.ascent, font.descent, font.glyph('O').advance, font.glyph('?').outlines], [0.8, -0.2, 1, []]);
		assert.deepEqual(font.glyph('O').outlines, [[[0.1, 0], [0.1, 0.7], [0.8, 0.7], [0.8, 0]], [[0.3, 0.2], [0.6, 0.2], [0.6, 0.5], [0.3, 0.5]]]);
		// Four control points and no corner: a round shape between them, passing halfway along each side.
		const [disc] = font.glyph('.', 16).outlines;
		assert.equal(disc!.length, 64);
		assert.ok(disc!.some(([x, y]) => x === 0 && Math.abs(y - 0.1) < 1e-9) && Math.abs(Math.abs(area(disc!)) - 0.04 * (5 / 6)) < 1e-4, `${area(disc!)}`);
		const parts = font.glyph('Ö').outlines;
		assert.equal(parts.length, 3);
		assert.ok(Math.min(...parts[2]!.map((p) => p[0])) === 0.4 && Math.max(...parts[2]!.map((p) => p[1])) === 0.9);
	}
	// Bytes in the middle of a bigger buffer read the same.
	const file = tinyFont(4), shifted = new Uint8Array(file.length + 7);
	shifted.set(file, 7);
	const font = parseFont(shifted.subarray(7));
	const volume = (g: GeometryData): number => {
		let v = 0;
		const p = (i: number) => g.positions.subarray(g.indices[i]! * 3, g.indices[i]! * 3 + 3);
		for (let t = 0; t < g.indices.length; t += 3) { const [a, b, c] = [p(t), p(t + 1), p(t + 2)] as [Float32Array, Float32Array, Float32Array]; v += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) + a[1]! * (b[2]! * c[0]! - b[0]! * c[2]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6; }
		return v;
	};
	const near = (got: number, want: number) => assert.ok(Math.abs(got - want) < 1e-3 * want, `${got} is not ${want}`);
	// 0.7² less a 0.3² hole, in ems of 0.8.
	const ring = (0.49 - 0.09) * 0.64;
	near(volume(createTextGeometry(font, 'OO\nO', { depth: 0.5 })), 3 * ring * 0.5);
	near(volume(createTextGeometry(font, 'O', { size: 2, depth: 0.5 })), 4 * ring * 0.5);
	const beveled = volume(createTextGeometry(font, 'Ö', { bevel: bevelEdges(0.02) }));
	assert.ok(beveled > ring * 0.18 && beveled < (ring + 0.01 * 0.64) * 0.2, `${beveled}`);
	// Lines stack downward, a line's height apart, and line up as asked.
	const left = createTextGeometry(font, 'OO\nO', { align: 'left' }).bounds, one = createTextGeometry(font, 'O').bounds;
	near(left.max[1] - left.min[1], 1 + (one.max[1] - one.min[1]));
	assert.ok(Math.abs(left.min[0] - (-0.8 + 0.08)) < 1e-6 && left.min[2] === 0 && Math.abs(left.max[2] - 0.2) < 1e-6);
	assert.deepEqual([createTextGeometry(font, '').indices.length, createTextGeometry(font, 'O', { depth: 0 }).bounds.max[2]], [0, 0]);
	assert.throws(() => parseFont(new TextEncoder().encode('wOF2' + ' '.repeat(40))), /needs a .ttf or .otf font/);
	// Two rings that turn against each other are still two rings.
	const ringOf = (x: number, flip: boolean): [number, number][][] => [[[x, 0], [x + 3, 0], [x + 3, 3], [x, 3]], [[x + 1, 1], [x + 1, 2], [x + 2, 2], [x + 2, 1]]].map((l) => (flip ? [...l].reverse() : l) as [number, number][]);
	const odd = { ...font, glyph: () => ({ advance: 1, outlines: [...ringOf(0, false), ...ringOf(5, true)] }) };
	near(volume(createTextGeometry(odd, 'x', { size: 1.25, depth: 1 })), 16);
});

/** Tables as a font file, and the `.woff` and `.woff2` of it. */
const b16 = (...v: number[]): number[] => v.flatMap((n) => [(n >> 8) & 255, n & 255]), b32 = (...v: number[]): number[] => v.flatMap((n) => b16(n >>> 16, n & 0xffff));
const sfnt = (flavor: number, tables: Array<[string, number[]]>): Uint8Array => {
	const out = [...b32(flavor), ...b16(tables.length, 0, 0, 0)], body: number[] = [];
	for (const [name, data] of tables) out.push(...[...name].map((c) => c.charCodeAt(0)), ...b32(0, 12 + tables.length * 16 + body.length, data.length)), body.push(...data, ...Array(-data.length & 3).fill(0));
	return new Uint8Array([...out, ...body]);
};

test('unpackFont(): .woff and .woff2 files, with their glyphs taken apart, read as the .ttf', async () => {
	const file = tinyFont(4), plain = parseFont(file), names = ['cmap', 'glyf', 'head', 'hhea', 'hmtx', 'loca'];
	const table = (n: string): number[] => { const t = plain.table(n)!; return [...new Uint8Array(t.buffer, t.byteOffset, t.byteLength)]; };
	const looks = (data: Uint8Array): unknown => { const f = parseFont(data); return ['O', '.', 'Ö', '?'].map((c) => f.glyph(c)); };
	assert.equal(await unpackFont(file).then((d) => d.length), file.length, 'others come back as they are');
	// .woff: each table deflated, unless that is no shorter.
	const parts = names.map((n) => { const raw = table(n), small = [...deflateSync(Uint8Array.from(raw))]; return { n, raw, data: small.length < raw.length ? small : raw }; });
	let at = 44 + parts.length * 20;
	const dir = parts.flatMap(({ n, raw, data }) => { const row = [...[...n].map((c) => c.charCodeAt(0)), ...b32(at, data.length, raw.length, 0)]; at += data.length; return row; });
	const woff = new Uint8Array([...b32(0x774f4646, 0x10000, at), ...b16(parts.length, 0), ...Array(28).fill(0), ...dir, ...parts.flatMap((p) => p.data)]);
	assert.deepEqual(looks(await unpackFont(woff)), looks(file));
	// .woff2: the glyphs in streams, by hand. An empty one, the ring (8 points, two contours), the disc and the one made of both.
	const points = (list: Array<[number, number, number]>) => { let x = 0, y = 0; return list.map(([px, py, on]) => { const dx = px - x, dy = py - y; (x = px), (y = py); return { flag: (on ? 0 : 128) | (124 + +(dx >= 0) + 2 * +(dy >= 0)), data: b16(Math.abs(dx), Math.abs(dy)) }; }); };
	const ring = points([[100, 0, 1], [100, 700, 1], [800, 700, 1], [800, 0, 1], [300, 200, 1], [600, 200, 1], [600, 500, 1], [300, 500, 1]]), dot = points([[0, 0, 0], [0, 200, 0], [200, 200, 0], [200, 0, 0]]);
	const streams = [b16(0, 2, 1, 0xffff), [4, 4, 4], [...ring, ...dot].map((p) => p.flag), [...ring.flatMap((p) => p.data), 0, ...dot.flatMap((p) => p.data), 0], [...b16(0x23, 1, 0, 0), ...b16(0x0b, 2, 400, 800, 0x2000)], [0, 0, 0, 0], []];
	const glyf = [...b16(0, 0, 4, 1), ...b32(...streams.map((s) => s.length)), ...streams.flat()], widths = [1, ...b16(500, 1000)];
	const short = (n: number): number[] => (n < 128 ? [n] : [128 | (n >> 7), n & 127]);
	const entry = (n: string, data: number[]): number[] => (n === 'glyf' ? [10, ...short(table(n).length), ...short(data.length)] : n === 'loca' ? [11, ...short(20), 0] : n === 'hmtx' ? [3 | 64, ...short(12), ...short(data.length)] : [['cmap', 'head', 'hhea'].indexOf(n), ...short(data.length)]);
	const kept = ['cmap', 'head', 'hhea', 'hmtx', 'glyf', 'loca'].map((n) => [n, n === 'glyf' ? glyf : n === 'loca' ? [] : n === 'hmtx' ? widths : table(n)] as [string, number[]]);
	const packed = [...brotliCompressSync(Uint8Array.from(kept.flatMap(([, d]) => d)))];
	const woff2 = new Uint8Array([...b32(0x774f4632, 0x10000, 0), ...b16(kept.length, 0), ...b32(0, packed.length), ...Array(24).fill(0), ...kept.flatMap(([n, d]) => entry(n, d)), ...packed]);
	const brotli = (d: Uint8Array) => new Uint8Array(brotliDecompressSync(d));
	assert.deepEqual(looks(await unpackFont(woff2, { brotli })), looks(file));
	// Where the runtime can't take Brotli apart, the library does.
	const Native = globalThis.DecompressionStream;
	(globalThis as { DecompressionStream: unknown }).DecompressionStream = class { constructor(format: CompressionFormat) { if ((format as string) === 'brotli') throw new TypeError(); return new Native(format); } };
	try {
		assert.deepEqual(looks(await unpackFont(woff2)), looks(file));
	} finally {
		globalThis.DecompressionStream = Native;
	}
});

test('unbrotli(): what Brotli packed, with and without its dictionary', async () => {
	const words = await loadWords();
	let seed = 3;
	const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647, text = (s: string) => new TextEncoder().encode(s);
	const plain = [new Uint8Array(0), new Uint8Array([7]), new Uint8Array(70000), Uint8Array.from({ length: 90000 }, () => next() * 256), Uint8Array.from({ length: 50000 }, () => next() * next() * 9), text(readFileSync(new URL('../src/text/font.ts', import.meta.url), 'utf8')), text('<div class="a"> the The information, http://www. Подробнее ИНФОРМАЦИЯ 中文 ')];
	let needed = 0;
	for (const data of plain) for (const quality of [0, 1, 2, 5, 9, 11]) for (const window of [10, 16, 18, 24]) for (const mode of [0, 1, 2]) {
		// The parameters: 0 the mode, 1 the quality, 2 the window.
		const packed = brotliCompressSync(data, { params: { 0: mode, 1: quality, 2: window } }), alone = unbrotli(packed), out = alone ?? unbrotli(packed, words)!;
		needed += +!alone;
		assert.ok(out.length === data.length && out.every((v, i) => v === data[i]), `${data.length} bytes, quality ${quality}, window ${window}, mode ${mode}`);
	}
	assert.ok(needed > 20, 'some use the dictionary');
	assert.throws(() => unbrotli(brotliCompressSync(plain[3]!).slice(0, 5000), words), /cut short/);
});

test('shaperOf(): ligatures, joined Arabic and Indic letters, marks in place, as HarfBuzz sets them', () => {
	const unpack = (s: string) => new Uint8Array(inflateSync(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)))), font = parseFont(unpack(TINY)), shape = shaperOf(font, [arabic, indic]);
	for (const [line, want] of SHAPED) {
		let pen = 0;
		const got: unknown[] = shape(line).map(({ glyph, x, y, advance }) => { const at = [glyph, Math.round((pen + x) * 1000), Math.round(y * 1000)]; pen += advance; return at; });
		assert.deepEqual([...got, Math.round(pen * 1000)], want, line);
	}
	// Words of both directions in one line, each shaped in its own; numbers stay as they are read.
	const ids = (s: string) => shape(s).map((g) => g.glyph), [ab, latin] = [ids('بب'), ids('fl')];
	assert.deepEqual(ids('fl بب'), [...latin, 1, ...ab]);
	assert.deepEqual(ids('بب fl'), [...latin, 1, ...ab]);
	// Without the add-on, letters stay as they are.
	assert.deepEqual(shaperOf(font)('بب').map((g) => g.glyph), [2, 2]);
	// In the mesh, each letter goes where the shaper has it.
	const mesh = createTextGeometry(font, 'र्क', { depth: 0, size: 1.25, shape }), xs = [...mesh.positions].filter((_, i) => i % 3 === 0);
	const [ka, reph] = shape('र्क'), wide = ka!.advance + reph!.advance;
	assert.ok(Math.abs(Math.min(...xs) + wide / 2) < 1e-6 && xs.some((x) => Math.abs(x - (ka!.advance + reph!.x - wide / 2)) < 1e-6), `${xs}`);
	assert.equal(visualOrder('مـح'), 'حـم', 'the stretching stroke is part of its word');
	// A variable font with PostScript outlines, at its default.
	const triangle = parseFont(unpack(VARIABLE), readCFF);
	assert.deepEqual(triangle.glyph('a').outlines, [[[0.1, 0], [0.5, 0], [0.3, 0.7]]]);
	assert.ok(Math.max(...triangle.glyph('b', 40).outlines[0]!.map((p) => p[1])) < 0.7);
});

const inflated = (s: string) => new Uint8Array(inflateSync(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))));
/** Each glyph's number and place in thousandths, and how long the line is. */
const placed = (line: ReturnType<ReturnType<typeof shaperOf>>): unknown[] => {
	let pen = 0;
	return [...line.map(({ glyph, x, y, advance }) => { const at = [glyph, Math.round((pen + x) * 1000), Math.round(y * 1000)]; pen += advance; return at; }), Math.round(pen * 1000)];
};

test('khmer, myanmar, sinhala and tibetan put syllables together as HarfBuzz does', () => {
	const shape = shaperOf(parseFont(inflated(FOUR)), [khmer, myanmar, sinhala, tibetan]);
	for (const [line, want] of FOUR_LINES) assert.deepEqual(placed(shape(line as string)), want, line as string);
});

test('otherScripts, joinedScripts, syriac, thai and hangul put letters together as HarfBuzz does', () => {
	const font = parseFont(inflated(MORE)), shape = shaperOf(font, [otherScripts, joinedScripts, syriac, thai, hangul, sinhala, indic]);
	for (const [line, want] of MORE_LINES) assert.deepEqual(placed(shape(line as string)), want, line as string);
	const glyph = (c: string) => font.index(c);
	assert.deepEqual(shape('\u0D91\u0DD9').map((g) => g.glyph).filter((g) => g === glyph('\u25CC')).length, 1, 'a sign that makes a letter look like another is told apart');
	assert.ok(shaperOf(font)('\u1200')[0]!.glyph !== glyph('\u1200'), 'a script without an add-on still has the rules its font gives it');
	// A tone mark that is made to stand over its block stays behind it, and gets a circle too.
	const over = { ...font, glyph: (c: string | number) => (c === '\u302E' ? { advance: 0, outlines: [] } : font.glyph(c)) };
	assert.deepEqual(shaperOf(over, [hangul])('\uAC00\u302E\u302E').map((g) => g.glyph), ['\uAC00', '\u302E', '\u25CC', '\u302E'].map(glyph));
	// Numbers of N'Ko and Adlam run with their letters, those of Arabic against them.
	assert.equal(visualOrder('\u07CA\u07C1\u07C2'), '\u07C2\u07C1\u07CA');
	assert.equal(visualOrder('\u{1E900}\u{1E951}\u{1E952}'), '\u{1E952}\u{1E951}\u{1E900}');
	assert.equal(visualOrder('\u0628\u0661\u0662'), '\u0661\u0662\u0628');
	// A font that has no lookups at all.
	const empty = new DataView(new ArrayBuffer(14)), none = { ...font, table: (tag: string) => (tag === 'GSUB' ? empty : font.table(tag)) };
	[1, 0, 10, 12].forEach((v, i) => empty.setUint16(i * 2, v));
	assert.equal(shaperOf(none)('a').length, 1);
});

test('createColumnGeometry(): lines run down, Mongolian lies on its side, and upright letters stand', () => {
	const font = parseFont(inflated(MORE)), size = 1.25, flat = { size, depth: 0 }, middle = (font.ascent + font.descent) / 2;
	const near = (got: readonly number[], want: readonly number[], what: string) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]!) < 1e-6, `${what}: ${got}, not ${want}`));
	const edges = (text: string, options = {}) => { const { min, max } = createColumnGeometry(font, text, { ...flat, align: 'top', ...options }).bounds; return [min[0], min[1], max[0], max[1]]; };
	const box = (glyph: string | number) => { const { advance, outlines } = font.glyph(glyph), xs = outlines.flat().map((p) => p[0]); return { advance, wide: Math.max(...xs) }; };
	// Every glyph is a box, 0.5 high, on the baseline. On its side, what was up is to the right, and what was left is on top.
	const a = box('\u1820'), n = box('\u1828');
	near(edges('\u1820'), [-middle, a.advance / 2 - a.wide, 0.5 - middle, a.advance / 2], 'one letter');
	near(edges('\u1820\n\u1828'), [-size / 2 - middle, n.advance / 2 - Math.max(a.wide, n.wide), size / 2 + 0.5 - middle, n.advance / 2], 'the next line is to the right');
	// The longer line tells which side a line is on.
	const middles = (text: string, options = {}) => { const p = createColumnGeometry(font, text, { ...flat, align: 'top', ...options }).positions; let low = 0; for (let i = 0; i < p.length; i += 3) if (p[i + 1]! < p[low + 1]!) low = i; return Math.sign(p[low]!); };
	assert.equal(middles('\u1820\u1820\n\u1828'), -1, 'Mongolian goes on to the right');
	assert.equal(middles('\u3042\u3042\n\u3042', { upright }), 1, 'Japanese to the left');
	assert.equal(middles('\u3042\u3042\n\u3042', { upright, next: 'right' }), -1);
	// Joined as in a line from side to side.
	const joined = shaperOf(font, [joinedScripts]), long = joined('\u182a\u182a').reduce((sum, g) => sum + g.advance, 0), last = joined('\u182a\u182a')[1]!;
	near([edges('\u182a\u182a', { shape: joined })[1]!], [long / 2 - (long - last.advance) - box(last.glyph).wide], 'joined');
	// Old Uyghur and Sogdian turn the other way, so that the start of a right-to-left line is on top: what was up is to the left.
	const one = { glyph: font.index('\u1820'), x: 0, y: 0, advance: a.advance };
	near(edges('\u{10f70}', { shape: () => [one] }), [middle - 0.5, -a.advance / 2, middle, a.wide - a.advance / 2], 'the other way');
	// Upright: in the middle of its line, 0.15 below the top of its place, which is 0.9 high.
	const stands = (glyph: string | number) => { const { advance, wide } = box(glyph); return [-advance / 2, 0.3 - 0.5, wide - advance / 2, 0.3]; };
	near(edges('\u3042', { upright }), stands('\u3042'), 'a letter');
	near(edges('\u3001', { upright }), stands(font.table('maxp')!.getUint16(4) - 1), 'a comma, in its form for columns');
	near(edges('\u3002', { upright }), stands('\ufe12'), 'a full stop, which has a character of its own for columns');
	near(edges('\u300c', { upright }), edges('\u300c'), 'a bracket without such a form lies on its side');
	near([edges('\u3042\u3042', { upright })[1]!], [0.9 - 0.9 - 0.15 - 0.5], 'the next one is below');
	near(edges('\u3042\n', { upright, align: 'bottom' }).slice(1, 2), [-0.2], 'an empty line');
	assert.equal(createColumnGeometry(font, '').indices.length, 0);
});

test("appleRules follows morx, kerx and ankr; placeMarks puts marks by the shape of letters", () => {
	const shape = shaperOf(parseFont(inflated(APPLE)), [appleRules]);
	for (const [line, want] of APPLE_LINES) assert.deepEqual(placed(shape(line as string)), want, line as string);
	const font = parseFont(inflated(TINY)), bare = { ...font, table: (tag: string) => (tag === 'GPOS' ? undefined : font.table(tag)) };
	for (const [line, want] of MARKS) placed(shaperOf(bare, [arabic, placeMarks])(line as string)).flat().forEach((v, i) => assert.ok(Math.abs((v as number) - (want as number[][]).flat()[i]!) <= 1, `${line} at ${i}: ${v}`));
	// A font that says where marks go is left alone.
	assert.deepEqual(shaperOf(font, [arabic, placeMarks])('\u0628\u064e'), shaperOf(font, [arabic])('\u0628\u064e'));
});

test('atStyle(): outlines, widths, pairs and swapped glyphs of a variable font at any style', () => {
	for (const [axes, line, boxes] of VARY_LINES as unknown as [Record<string, number>, unknown[], number[][]][]) {
		const font = parseFont(inflated(VARY), undefined, atStyle(axes)), got = placed(shaperOf(font)('ab2'));
		line.flat().forEach((v, i) => assert.ok(Math.abs((v as number) - (got.flat()[i] as number)) <= 1, `${JSON.stringify(axes)}: ${JSON.stringify(got)}, not ${JSON.stringify(line)}`));
		['a', '2'].forEach((c, k) => {
			const points = font.glyph(c, 16).outlines.flat(), at = (i: 0 | 1, best: (...n: number[]) => number) => best(...points.map((p) => p[i])) * 1000;
			[at(0, Math.min), at(1, Math.min), at(0, Math.max), at(1, Math.max)].forEach((v, i) => assert.ok(Math.abs(v - boxes[k]![i]!) <= 1.01, `${JSON.stringify(axes)} ${c}: ${v}, not ${boxes[k]![i]}`));
		});
		if ((line[1] as number[])[0] === 2) assert.ok(Math.abs(kerningOf(font)!(1, 2) * 1000 - (line[1] as number[])[1]! + font.glyph('a').advance * 1000) <= 1.01, 'kerningOf() goes along');
	}
	assert.deepEqual(parseFont(inflated(VARY)).glyph('a'), parseFont(inflated(VARY), undefined, atStyle({})).glyph('a'), 'the default is the default');
});

test('readCFF, kerningOf() and visualOrder(): PostScript outlines, pairs of letters, and right-to-left lines', () => {
	const near = (got: number, want: number, eps = 1e-6) => assert.ok(Math.abs(got - want) < eps, `${got} is not ${want}`);
	const num = (n: number): number[] => [28, ...b16(n)], list = (items: number[][]): number[] => (items.length ? [...b16(items.length), 2, ...b16(...items.reduce((o, d) => [...o, o.at(-1)! + d.length], [1])), ...items.flat()] : b16(0));
	// Glyph 1, a 700 square with a 300 square hole: a width, hints and a mask, lines along the axes, a routine. Glyph 2: a circle of radius 100 in four curves.
	const routine = [...num(300), ...num(300), ...num(-300), 7, 11];
	const ring = [...num(20), ...num(0), ...num(10), 1, ...num(5), ...num(10), 19, 0xc0, ...num(100), ...num(0), 21, ...num(700), ...num(700), ...num(-700), 6, ...num(200), ...num(-500), 21, ...num(-107), 10, 14];
	const disc = [...num(0), 22, ...[55, 45, 45, 55, 55, 45, -45, -55, -55, -45, -45, -55, -55, -45, 45, 55].flatMap(num), 30, 14];
	const programs = list([[14], ring, disc]), start = [1, 0, 4, 2, ...list([[65]])];
	const top = (a: number, b: number): number[] => [...num(a), 17, ...num(4), ...num(b), 18], fixed = [...list([top(0, 0)]), ...list([]), ...list([])], from = start.length + fixed.length;
	const cff = [...start, ...list([top(from, from + programs.length)]), ...list([]), ...list([]), ...programs, ...num(4), 19, ...list([routine])];
	const kerns = { cmap: [...b16(0, 1, 3, 10), ...b32(12), ...b16(12, 0), ...b32(28, 0, 1, 65, 66, 1)], head: [...Array(18).fill(0), ...b16(1000), ...Array(34).fill(0)], hhea: [...Array(4).fill(0), ...b16(800, -200), ...Array(26).fill(0), ...b16(1)], hmtx: b16(800, 0) };
	const base = Object.entries(kerns) as Array<[string, number[]]>, otf = sfnt(0x4f54544f, [['CFF ', cff], ...base]);
	const font = parseFont(otf, readCFF);
	assert.deepEqual(font.glyph('A').outlines, [[[0.1, 0], [0.8, 0], [0.8, 0.7], [0.1, 0.7]], [[0.3, 0.2], [0.3, 0.5], [0.6, 0.5], [0.6, 0.2]]]);
	const [round] = font.glyph('B', 16).outlines, area = round!.reduce((sum, p, i) => { const q = round![(i + 1) % round!.length]!; return sum + (p[0] * q[1] - q[0] * p[1]) / 2; }, 0);
	near(Math.abs(area), Math.PI / 100, 1e-4);
	assert.throws(() => parseFont(otf), /readCFF/);

	// The older table: A then B, closer by 80. The newer one: by pairs, then by kinds of letters, the first that knows A having the say.
	const kern = b16(0, 1, 0, 20, 1, 1, 0, 0, 0, 1, 2, -80);
	const spacing = (tables: Array<[string, number[]]>) => kerningOf(parseFont(sfnt(0x4f54544f, [['CFF ', cff], ...base, ...tables]), readCFF));
	const old = spacing([['kern', kern]]);
	near(old(1, 2), -0.08);
	assert.equal(old(2, 1), 0);
	const cover = b16(1, 1, 1), one = b16(1, 18, 4, 0, 1, 12, 1, 2, -50), byPair = [...one, ...cover];
	const byKind = [...b16(2, 32, 5, 0, 38, 46, 2, 2), ...b16(0, 0, 0, 0, 0, 0, 9, -30), ...cover, ...b16(1, 1, 1, 1), ...b16(2, 1, 2, 3, 1)];
	const lookups = [...b16(1, 4), ...b16(2, 0, 2, 10, 10 + byPair.length), ...byPair, ...byKind], features = [...b16(1), ...[...'kern'].map((c) => c.charCodeAt(0)), ...b16(8, 0, 1, 0)];
	const modern = spacing([['GPOS', [...b16(1, 0, 0, 10, 10 + features.length), ...features, ...lookups]], ['kern', kern]]);
	near(modern(1, 2), -0.05);
	near(modern(1, 3), -0.03);
	assert.deepEqual([modern(1, 1), modern(2, 2)], [0, 0]);
	const wide = (kern?: (l: number, r: number) => number) => { const { min, max } = createTextGeometry(font, 'AA', kern ? { kern } : {}).bounds; return max[0] - min[0]; };
	near(wide() - wide(() => -0.1), 0.08);

	assert.deepEqual(['שלום 12.5 (abc)', 'abc שלום 123 def', '(שלום)!', 'a-b 1.5\nאב'].map(visualOrder), ['(abc) 12.5 םולש', 'abc 123 םולש def', '!(םולש)', 'a-b 1.5\nבא']);
	assert.equal(visualOrder('שָׁלוֹם'), 'םוֹלשָׁ', 'points stay on their letters');
});

test('traceTextGeometry(): follows the edges of what is drawn', () => {
	// A canvas whose every text is a ring, 40 and 20 pixels across, and a touching pair of squares.
	const canvas = { width: 0, height: 0, getContext: () => ({ measureText: () => ({ width: 100 }), fillText() {}, getImageData: (_x: number, _y: number, w: number, h: number) => {
		const data = new Uint8ClampedArray(w * h * 4);
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
			const r = Math.hypot(x + 0.5 - 40, y + 0.5 - 50), soft = (d: number) => Math.min(1, Math.max(0, d + 0.5));
			data[(y * w + x) * 4 + 3] = 255 * Math.max(soft(20 - r) * soft(r - 10), +(x >= 80 && x < 90 && y >= 10 && y < 20), +(x >= 90 && x < 100 && y >= 20 && y < 30));
		}
		return { data };
	} }) } as unknown as HTMLCanvasElement;
	const g = traceTextGeometry('x', { canvas, resolution: 100, size: 1, depth: 0.5 });
	let volume = 0;
	const p = (i: number) => g.positions.subarray(g.indices[i]! * 3, g.indices[i]! * 3 + 3), edges = new Map<string, number>(), key = (v: Float32Array) => [...v].map((n) => Math.round(n * 1e5)).join();
	for (let t = 0; t < g.indices.length; t += 3) {
		const [a, b, c] = [p(t), p(t + 1), p(t + 2)] as [Float32Array, Float32Array, Float32Array];
		volume += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) + a[1]! * (b[2]! * c[0]! - b[0]! * c[2]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
		for (const [q, r] of [[a, b], [b, c], [c, a]] as const) { const [x, y] = [key(q), key(r)]; edges.set(x < y ? x + y : y + x, (edges.get(x < y ? x + y : y + x) ?? 0) + (x < y ? 1 : -1)); }
	}
	const want = (Math.PI * (400 - 100) + 200) / 1e4 / 2;
	assert.ok(Math.abs(volume - want) < 0.01 * want, `${volume} is not ${want}`);
	assert.ok([...edges.values()].every((n) => !n), 'closed');
	// 140 pixels wide with its margins, so x = 40 is 0.3 left of the middle; y grows upward.
	assert.ok(Math.abs(g.bounds.min[0] - (20 - 70) / 100) < 1e-3 && Math.abs(g.bounds.max[1] - 0.4) < 1e-3, `${g.bounds.min} ${g.bounds.max}`);
	assert.ok(g.indices.length / 3 < 900, `${g.indices.length / 3} triangles`);
});

test('exportGLB(): a scene comes back through loadGLB() as it was', async () => {
	const backend = new HeadlessMockBackend();
	const renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const pixels = Uint8Array.from({ length: 5 * 3 * 4 }, (_, i) => (i * 37) % 256);
	const picture = uploadTexture(scene, renderer, 'Picture', { width: 5, height: 3, format: 'rgba8unorm-srgb', data: pixels, wrapS: 'clamp-to-edge', magFilter: 'nearest' });
	const rough = uploadTexture(scene, renderer, 'Rough', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([1, 100, 3, 255]) });
	const metal = uploadTexture(scene, renderer, 'Metal', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array([4, 5, 200, 255]) });
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const mesh = (name: string, material: MaterialData, more: Partial<MeshAttachment> = {}, geometry = box) =>
		new SceneNode({ name, attachment: { kind: 'mesh', geometry, material: registerMaterial(scene, name, material), castShadow: true, receiveShadow: true, ...more } });
	const group = new SceneNode({ name: 'Group', position: [1, 2, 3], quaternion: quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], 0.7), scale: [2, 2, 2] });
	scene.add(group);
	group.add(mesh('Pbr', pbrMaterial({ baseColor: [0.5, 0.25, 0.125, 1], metallic: 0.5, roughness: 0.75, baseColorTexture: picture, roughnessTexture: rough, metalnessTexture: metal, emissiveFactor: [4, 2, 0], doubleSided: true, textureTransforms: { baseColor: { offset: [0.5, 0.25], scale: [2, 3] } } })));
	group.add(mesh('Cut', unlitMaterial({ alphaMode: 'mask', alphaCutoff: 0.25 })));
	group.add(mesh('Glass', physicalMaterial({ transmission: 0.875, ior: 1.25, thickness: 0.5, clearcoat: 1, clearcoatRoughness: 0.25, sheen: 0.5, sheenColor: [1, 0.5, 0], attenuationDistance: Infinity })));
	const spots = composeInstanceMatrices([{ position: [1, 0, 0] }, { position: [0, 5, 0], scale: [2, 3, 4] }]);
	group.add(mesh('Many', pbrMaterial({}), { instances: spots }));
	group.add(mesh('Lines', unlitMaterial({}), {}, uploadGeometry(scene, renderer, 'Lines', lineGeometry([0, 0, 0, 1, 0, 0, 1, 1, 0], 'loop'))));
	const hidden = mesh('Hidden', pbrMaterial({}));
	hidden.visible = false;
	group.add(hidden);
	// A skinned, morphing triangle with 8 joints a vertex, and a clip that moves it.
	const joint = new SceneNode({ name: 'Joint', position: [0, 1, 0] });
	group.add(joint);
	const tri: GeometryData = {
		positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), indices: new Uint16Array([0, 1, 2]), bounds: { min: [0, 0, 0], max: [1, 1, 0] },
		colors: Float32Array.from({ length: 12 }, (_, i) => i / 16), joints: new Uint16Array(24), weights: Float32Array.from({ length: 24 }, (_, i) => (i % 8 === 0 ? 0.75 : i % 8 === 4 ? 0.25 : 0)),
		morphTargets: [{ name: 'smile', positions: new Float32Array([0, 0, 1, 0, 0, 0, 0, 0, 0]) }],
	};
	const inverse = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1, 0, 1]);
	const skinned = mesh('Skinned', pbrMaterial({ vertexColors: true }), { skin: { joints: [joint], inverseBindMatrices: inverse }, morphWeights: new Float32Array([0.5]) }, uploadGeometry(scene, renderer, 'Tri', tri));
	group.add(skinned);
	const times = new Float32Array([0, 0.5, 2]);
	const clip = { name: 'Move', duration: 2, tracks: [
		{ target: joint, path: 'translation' as const, times, values: new Float32Array([0, 1, 0, 0, 2, 0, 0, 1, 0]), interpolation: 'LINEAR' as const },
		{ target: skinned, path: 'weights' as const, times, values: new Float32Array([0, 1, 0]), interpolation: 'STEP' as const },
	] };
	// Lights: aimed at a point of the world from inside a turned group, and along a direction of the node's own.
	const spot = new SceneNode({ name: 'Spot', position: [0, 3, 1], attachment: { kind: 'spot-light', color: [1, 0.5, 0.25], intensity: 8, castShadow: false, target: [4, 0, -2], angle: 0.5, penumbra: 0.25, range: 20 } });
	group.add(spot);
	scene.add(new SceneNode({ name: 'Sun', position: [5, 5, 5], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: false, direction: [0, 0, 1] } }));
	scene.add(new SceneNode({ name: 'Sky', attachment: { kind: 'ambient-light', color: [1, 1, 1], intensity: 1 } }));
	scene.add(new SceneNode({ name: 'Eye', position: [0, 0, 9], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 50, reverseZ: true } }));
	group.add(new SceneNode({ name: 'Plan', attachment: { kind: 'camera', fovRad: 1, near: 1, far: 20, reverseZ: true, ortho: { halfHeight: 3 } } }));

	const said: string[] = [];
	const bytes = await exportGLB(scene.root, { animations: [clip], onWarning: (m) => said.push(m) });
	assert.deepEqual(said, ['glTF has no ambient lights']);
	const { json } = parseGLB(bytes.buffer as ArrayBuffer) as { json: Record<string, any> };
	assert.deepEqual(json['cameras'].map((c: any) => c.type).sort(), ['orthographic', 'perspective']);
	assert.equal(json['images'].length, 2, 'the picture, and roughness and metalness as one');
	assert.ok(json['bufferViews'].every((v: any) => v.byteOffset % 4 === 0));
	assert.equal(new Set(json['meshes'].slice(0, 4).map((m: any) => m.primitives[0].attributes.POSITION)).size, 1, 'meshes share the box');

	using back = new SceneGraph();
	const got = await loadGLB(bytes.buffer as ArrayBuffer, back, renderer);
	assert.deepEqual(got.warnings, []);
	back.root.updateWorldMatrices();
	const find = (name: string, n: SceneNode = got.root): SceneNode | undefined => (n.name === name ? n : n.children.map((c) => find(name, c)).find(Boolean));
	const at = (name: string) => find(name)!.attachment as MeshAttachment;
	const close = (a: ArrayLike<number>, b: ArrayLike<number>, what: string) => assert.ok(a.length === b.length && Array.from(a).every((v, i) => Math.abs(v - b[i]!) < 1e-5), `${what}: ${Array.from(a)} is not ${Array.from(b)}`);
	close(find('Group')!.worldMatrix, group.worldMatrix, 'group');
	assert.equal(find('Hidden'), undefined);
	const pbr = at('Pbr').material.value;
	assert.deepEqual([pbr.baseColor, pbr.metallic, pbr.roughness, pbr.emissiveFactor, pbr.doubleSided], [[0.5, 0.25, 0.125, 1], 0.5, 0.75, [4, 2, 0], true]);
	assert.deepEqual([pbr.textureTransforms!.baseColor!.offset, pbr.textureTransforms!.baseColor!.scale], [[0.5, 0.25], [2, 3]]);
	const image = pbr.baseColorTexture!.value;
	assert.deepEqual([image.width, image.height, image.wrapS, image.wrapT, image.magFilter, [...image.data]], [5, 3, 'clamp-to-edge', 'repeat', 'nearest', [...pixels]]);
	assert.deepEqual([...pbr.metallicRoughnessTexture!.value.data], [255, 100, 200, 255]);
	const cut = at('Cut').material.value;
	assert.deepEqual([cut.shading, cut.alphaMode, cut.alphaCutoff], ['unlit', 'mask', 0.25]);
	const glass = at('Glass').material.value;
	assert.deepEqual([glass.shading, glass.transmission, glass.ior, glass.thickness, glass.clearcoat, glass.clearcoatRoughness, glass.sheenColor], ['physical', 0.875, 1.25, 0.5, 1, 0.25, [0.5, 0.25, 0]]);
	close(at('Many').instances!, spots, 'instances');
	assert.deepEqual([at('Lines').geometry.value.topology, [...at('Lines').geometry.value.indices]], ['lines', [0, 1, 1, 2, 2, 0]]);
	close(at('Glass').geometry.value.positions, box.value.positions, 'box');
	close(at('Glass').geometry.value.uvs!, box.value.uvs!, 'uvs');
	const skin = at('Skinned'), g = skin.geometry.value;
	close(g.colors!, tri.colors!, 'colors');
	close(g.weights!, tri.weights!, 'weights');
	assert.deepEqual([skin.skin!.joints[0]!.name, [...skin.skin!.inverseBindMatrices!], [...skin.morphWeights!], g.morphTargets![0]!.name, [...g.morphTargets![0]!.positions!]], ['Joint', [...inverse], [0.5], 'smile', [0, 0, 1, 0, 0, 0, 0, 0, 0]]);
	const [move] = got.animations;
	assert.deepEqual([move!.name, move!.duration, move!.tracks.map((t) => [(t.target as SceneNode).name, t.path, t.interpolation, [...t.values]])], ['Move', 2, [['Joint', 'translation', 'LINEAR', [0, 1, 0, 0, 2, 0, 0, 1, 0]], ['Skinned', 'weights', 'STEP', [0, 1, 0]]]]);
	// Each light shines the same way through the world as it did.
	const shines = (n: SceneNode): number[] => { const m = n.worldMatrix, l = Math.hypot(m[8]!, m[9]!, m[10]!); return [-m[8]! / l, -m[9]! / l, -m[10]! / l]; };
	const [spotBack, sunBack] = ['Spot', 'Sun'].map((n) => got.lights.find((l) => l.name.startsWith(n))!) as [SceneNode, SceneNode];
	const w = spot.worldMatrix, way = [4 - w[12]!, 0 - w[13]!, -2 - w[14]!], far = Math.hypot(...way);
	close(shines(spotBack), way.map((v) => v / far), 'spot');
	close(shines(sunBack), [0, 0, 1], 'sun');
	const lamp = spotBack.attachment as SpotLightAttachment;
	close([lamp.angle!, lamp.penumbra!, lamp.range!, lamp.intensity, ...lamp.color], [0.5, 0.25, 20, 8, 1, 0.5, 0.25], 'lamp');

	// Cameras: ready to render through, where they were.
	assert.deepEqual(got.cameras.map((c) => c.name).sort(), ['Eye', 'Plan']);
	const [eye, plan] = ['Eye', 'Plan'].map((n) => got.cameras.find((c) => c.name === n)!) as [SceneNode, SceneNode];
	assert.deepEqual(eye.attachment, { kind: 'camera', fovRad: 1, near: 0.1, far: 50, reverseZ: true });
	assert.deepEqual((plan.attachment as { ortho?: object }).ortho, { halfHeight: 3 });
	close([...eye.worldMatrix.subarray(12, 15)], [0, 0, 9], 'eye');
	assert.ok(renderer.render(back, eye, 1).drawCalls > 0);

	assert.equal((await exportGLB(new SceneNode({ name: 'Nothing' }))).length % 4, 0, 'an empty node is a valid file');
});

test('createLabels(): elements follow their nodes, hidden when behind, off screen, covered or on a hidden node', () => {
	const g = globalThis as { getComputedStyle?: unknown }, saved = g.getComputedStyle;
	g.getComputedStyle = () => ({ position: 'static' });
	try {
		const held: object[] = [];
		const element = () => { const e = { style: {} as Record<string, string>, remove: () => void held.splice(held.indexOf(e), 1) }; return e; };
		const container = { style: {} as Record<string, string>, clientWidth: 200, clientHeight: 100, append: (e: object) => void held.push(e) };
		const scene = new SceneGraph();
		const cam = new SceneNode({ name: 'Cam', position: [0, 0, 10], attachment: { kind: 'camera', fovRad: Math.PI / 2, near: 0.1, far: 100, reverseZ: true } });
		scene.add(cam);
		const nodes = ([[0, 0, 0], [5, 5, 0], [0, 0, 20], [30, 0, 0], [0, 0, 5]] as [number, number, number][]).map((position, i) => new SceneNode({ name: `${i}`, position }));
		nodes.forEach((n) => scene.add(n));
		let block = false;
		const labels = createLabels(container as never, (p) => block && p[0] === 0);
		const els = nodes.map((n) => { const e = element(); labels.add(n, e as never); return e; });
		scene.update();
		labels.update(cam);
		assert.equal(container.style['position'], 'relative');
		assert.deepEqual(els.map((e) => e.style['visibility']), ['', '', 'hidden', 'hidden', '']);
		assert.equal(els[0]!.style['transform'], 'translate(100.00px, 50.00px) translate(-50%, -50%)');
		assert.equal(els[1]!.style['transform'], 'translate(125.00px, 25.00px) translate(-50%, -50%)');
		assert.ok(+els[4]!.style['zIndex']! > +els[0]!.style['zIndex']!, 'the nearer one is on top');
		block = true;
		nodes[1]!.visible = false;
		labels.update(cam);
		assert.deepEqual(els.map((e) => e.style['visibility']), ['hidden', 'hidden', 'hidden', 'hidden', 'hidden']);
		labels.remove(nodes[0]!);
		assert.equal(held.length, 4);
		labels.dispose();
		assert.equal(held.length, 0);
	} finally {
		g.getComputedStyle = saved;
	}
});

test('Points with a positive size shrink with distance; 1 pixel wide WebGPU points become quads: layouts step once a point', async () => {
	const descs: Array<Record<string, unknown>> = [];
	const dev: GPUDeviceLike = {
		queue: { writeBuffer() {}, writeTexture() {}, submit() {} },
		createBuffer: () => ({ destroy() {} }),
		createTexture: () => ({ createView: () => ({}), destroy() {} }),
		createSampler: () => ({}),
		createShaderModule: () => ({}),
		createRenderPipeline: (d) => (descs.push(d), { getBindGroupLayout: () => ({}) }),
		createBindGroup: () => ({}),
		createCommandEncoder: () => ({ beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, drawIndexed() {}, end() {} }), finish: () => ({}) }),
	};
	const gpu = new WebGPUBackend({ width: 8, height: 8 } as unknown as HTMLCanvasElement, { device: dev, context: { configure() {}, getCurrentTexture: () => ({ createView: () => ({}), destroy() {} }) } });
	await gpu.init();
	const shaderId = gpu.createShader({ label: 's', wgsl: '', glslVertex: '', glslFragment: '' });
	const make = (topology?: 'line-list' | 'point-quads' | 'segment-quads', uvSets?: number, quadCorners = false): Record<string, unknown> => {
		gpu.createPipeline({ label: 'p', shaderId, cullMode: 'none', depthWrite: true, shadowPass: false, ...(topology ? { topology } : {}), ...(uvSets ? { uvSets } : {}), ...(quadCorners ? { quadCorners } : {}) });
		return descs.at(-1)!;
	};
	type Layout = { arrayStride: number; stepMode: string };
	const tri = make();
	assert.equal((tri['primitive'] as { topology: string }).topology, 'triangle-list');
	assert.equal(((make('line-list')['primitive']) as { topology: string }).topology, 'line-list');
	const quad = make('point-quads', 16);
	assert.equal((quad['primitive'] as { topology: string }).topology, 'triangle-list');
	const buffers = (quad['vertex'] as { buffers: Layout[] }).buffers;
	assert.deepEqual(buffers.map((b) => [b.arrayStride, b.stepMode]), [[32, 'instance'], [0, 'instance'], [16, 'instance']], 'vertices and colors step a point; every point reads the one instance matrix');
	const triBuffers = (tri['vertex'] as { buffers: Layout[] }).buffers;
	assert.deepEqual(triBuffers.map((b) => [b.arrayStride, b.stepMode]), [[32, 'vertex'], [64, 'instance']]);
	// Wide lines: a segment an instance, both its ends in each buffer (the end at locations 11 to 13), the distances
	// in a buffer of their own (location 14).
	type Attr = { shaderLocation: number; offset: number };
	const seg = (make('segment-quads', 16)['vertex'] as { buffers: Array<Layout & { attributes: Attr[] }> }).buffers;
	assert.deepEqual(seg.map((b) => [b.arrayStride, b.stepMode]), [[64, 'instance'], [0, 'instance'], [32, 'instance'], [8, 'instance']]);
	assert.deepEqual(seg[0]!.attributes.map((a) => [a.shaderLocation, a.offset]), [[0, 0], [1, 12], [2, 24], [11, 32], [12, 56]]);
	assert.deepEqual(seg[2]!.attributes.map((a) => [a.shaderLocation, a.offset]), [[10, 0], [13, 16]]);
	assert.deepEqual(seg[3]!.attributes.map((a) => [a.shaderLocation, a.offset]), [[14, 0]]);
	// Their quads' corners as vertices (instanced meshes): the quads step a vertex, the instance matrix an instance.
	const segC = (make('segment-quads', 16, true)['vertex'] as { buffers: Layout[] }).buffers;
	assert.deepEqual(segC.map((b) => [b.arrayStride, b.stepMode]), [[64, 'vertex'], [64, 'instance'], [32, 'vertex'], [8, 'vertex']]);
	const ptC = (make('point-quads', 16, true)['vertex'] as { buffers: Layout[] }).buffers;
	assert.deepEqual(ptC.map((b) => [b.arrayStride, b.stepMode]), [[32, 'vertex'], [64, 'instance'], [16, 'vertex']]);
	gpu.dispose();

	// WebGL 2: the divisors, the identity instance matrix as constant attributes, and gl.LINES.
	const calls: string[] = [];
	const gl = new Proxy({ TRIANGLES: 4, LINES: 1, UNSIGNED_SHORT: 0x1403, ARRAY_BUFFER: 0x8892, createBuffer: () => ({}), createTexture: () => ({}), createFramebuffer: () => ({}), createProgram: () => ({}), createShader: () => ({}), getShaderParameter: () => true, getProgramParameter: () => true, getUniformLocation: () => ({}),
		vertexAttribDivisor: (i: number, d: number) => calls.push(`div${i}=${d}`),
		vertexAttribPointer: (i: number, _n: number, _t: number, _norm: boolean, stride: number, offset: number) => calls.push(`ptr${i}=${stride}@${offset}`),
		vertexAttrib4f: (i: number, ...v: number[]) => calls.push(`const${i}=${v.join(',')}`),
		drawElementsInstanced: (mode: number, n: number, _t: number, _o: number, inst: number) => calls.push(`draw${mode}:${n}x${inst}`),
	} as Record<string, unknown>, { get(t, p: string) { return p in t ? t[p] : () => {}; } }) as unknown as WebGL2RenderingContext;
	const webgl = new WebGL2Backend({ width: 8, height: 8 } as unknown as HTMLCanvasElement, { gl });
	await webgl.init();
	const sid = webgl.createShader({ label: 's', wgsl: '', glslVertex: '', glslFragment: '' });
	const vb = webgl.createBuffer({ label: 'v', byteLength: 32, usage: 'vertex' });
	const ib = webgl.createBuffer({ label: 'i', byteLength: 12, usage: 'index' });
	webgl.beginPass({ label: 'm', kind: 'main', clearColor: [0, 0, 0, 1] });
	webgl.bindPipeline(webgl.createPipeline({ label: 'q', shaderId: sid, cullMode: 'none', depthWrite: true, shadowPass: false, topology: 'point-quads' }));
	webgl.setFrameUniforms(new Float32Array(FRAME_LAYOUT.size));
	calls.length = 0;
	webgl.bindGeometry(vb, ib, 'uint16');
	webgl.drawIndexed(6, 5);
	assert.deepEqual(calls.filter((c) => c.startsWith('div')), ['div0=1', 'div1=1', 'div2=1', ...[3, 4, 5, 6].map((i) => `div${i}=${2 ** 30}`)], 'a point an instance; all read the first instance matrix');
	assert.ok(calls.includes('draw4:6x5'));
	webgl.bindPipeline(webgl.createPipeline({ label: 'l', shaderId: sid, cullMode: 'none', depthWrite: true, shadowPass: false, topology: 'line-list' }));
	calls.length = 0;
	webgl.bindGeometry(vb, ib, 'uint16');
	webgl.drawIndexed(4, 1);
	assert.deepEqual(calls.filter((c) => c.startsWith('div')), ['div0=0', 'div1=0', 'div2=0', 'div3=1', 'div4=1', 'div5=1', 'div6=1']);
	assert.ok(calls.includes('draw1:4x1'), 'gl.LINES');
	webgl.bindPipeline(webgl.createPipeline({ label: 'w', shaderId: sid, cullMode: 'none', depthWrite: true, shadowPass: false, topology: 'segment-quads' }));
	calls.length = 0;
	const dist = webgl.createBuffer({ label: 'd', byteLength: 16, usage: 'vertex' });
	webgl.bindGeometry(vb, ib, 'uint16', null, null, null, null, null, dist);
	webgl.drawIndexed(6, 7);
	assert.deepEqual(calls.filter((c) => c.startsWith('div')), ['div0=1', 'div1=1', 'div2=1', 'div11=1', 'div12=1', ...[3, 4, 5, 6].map((i) => `div${i}=${2 ** 30}`), 'div14=1'], 'a segment an instance, its end and distances too');
	assert.deepEqual(calls.filter((c) => /^ptr(0|11|12|14)=/.test(c)), ['ptr0=64@0', 'ptr11=64@32', 'ptr12=64@56', 'ptr14=8@0']);
	assert.ok(calls.includes('draw4:6x7'), 'triangles, 6 indices a segment');
	// Corners as vertices: an instanced mesh's segments in one draw, the instance matrix stepping an instance.
	webgl.bindPipeline(webgl.createPipeline({ label: 'wc', shaderId: sid, cullMode: 'none', depthWrite: true, shadowPass: false, topology: 'segment-quads', quadCorners: true }));
	const inst = webgl.createBuffer({ label: 'inst', byteLength: 64 * 4, usage: 'vertex' });
	calls.length = 0;
	webgl.bindGeometry(vb, ib, 'uint16', inst, null, null, null, null, dist);
	webgl.drawIndexed(42, 4);
	assert.deepEqual(calls.filter((c) => c.startsWith('div')), ['div0=0', 'div1=0', 'div2=0', 'div11=0', 'div12=0', 'div3=1', 'div4=1', 'div5=1', 'div6=1', 'div14=0']);
	assert.ok(calls.includes('draw4:42x4'), 'every quad, once an instance');
	webgl.endPass();
	webgl.dispose();
});

test('Demo site routes: the showcase, /primitives/, /rendering/ and /animation/<id>/, by path on the built site and by ?demo= in examples/', async () => {
	const { currentRoute, deviceTestHref } = await import('../examples/demo-site.ts');
	const at = (pathname: string, search = '') => currentRoute({ pathname, search }, true);
	const root = at('/ather3d/');
	assert.equal(root.id, null);
	assert.equal(root.href('primitives'), '/ather3d/primitives/');
	assert.equal(root.href('smooth'), '/ather3d/animation/smooth/');
	const prim = at('/ather3d/primitives/', '?backend=webgl2');
	assert.equal(prim.id, 'primitives');
	assert.equal(prim.href(null), '/ather3d/?backend=webgl2', 'back to the showcase, keeping the backend');
	assert.equal(prim.href('subclip'), '/ather3d/animation/subclip/?backend=webgl2');
	assert.equal(at('/ather3d/animation/smooth/').href('primitives'), '/ather3d/primitives/');
	assert.equal(at('/ather3d/animation/primitives/').id, undefined, 'primitives is not an animation route');
	assert.equal(at('/ather3d/animation/nope/').id, undefined);
	const rend = at('/ather3d/rendering/');
	assert.equal(rend.id, 'rendering');
	assert.equal(rend.href('primitives'), '/ather3d/primitives/');
	assert.equal(at('/ather3d/animation/smooth/').href('rendering'), '/ather3d/rendering/');
	assert.equal(at('/ather3d/animation/rendering/').id, undefined, 'rendering is not an animation route');
	for (const id of ['file-formats', 'particles', 'letters', 'splats', 'world', 'effects', 'editor'] as const) assert.deepEqual([at(`/ather3d/${id}/`).id, root.href(id), at(`/ather3d/animation/${id}/`).id], [id, `/ather3d/${id}/`, undefined], id);
	assert.equal(deviceTestHref(at('/ather3d/animation/smooth/', '?backend=webgl2'), true), '/ather3d/device-test/', 'a page of its own, not a route');
	const local = currentRoute({ pathname: '/examples/browser-demo.html', search: '?demo=primitives' }, false);
	assert.equal(local.id, 'primitives');
	assert.equal(local.href('smooth'), '/examples/browser-demo.html?demo=smooth');
});

test('WebGPU writes buffers in whole 4-byte words: odd numbers of 16-bit indices upload, update and recover', async () => {
	// A device that refuses what WebGPU refuses (offsets and sizes not a multiple of 4) and keeps the bytes it is given.
	type Mem = { mem: Uint8Array; destroy(): void };
	const dev: GPUDeviceLike = {
		queue: {
			writeBuffer(b: unknown, offset: number, d: ArrayBufferView) {
				if (offset % 4 !== 0 || d.byteLength % 4 !== 0) throw new Error(`OperationError: writeBuffer(offset ${offset}, ${d.byteLength} bytes)`);
				(b as Mem).mem.set(new Uint8Array(d.buffer, d.byteOffset, d.byteLength), offset);
			},
			writeTexture() {},
			submit() {},
		},
		createBuffer: (d: { size: number }) => {
			assert.equal(d.size % 4, 0, 'buffers are whole words');
			return { mem: new Uint8Array(d.size), destroy() {} };
		},
		createTexture: () => ({ createView: () => ({}), destroy() {} }),
		createSampler: () => ({}),
		createShaderModule: () => ({}),
		createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
		createBindGroup: () => ({}),
		createCommandEncoder: () => ({ beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, drawIndexed() {}, end() {} }), finish: () => ({}) }),
	} as unknown as GPUDeviceLike;
	const gpu = new WebGPUBackend({ width: 8, height: 8 } as unknown as HTMLCanvasElement, { device: dev, context: { configure() {}, getCurrentTexture: () => ({ createView: () => ({}), destroy() {} }) } });
	await gpu.init();
	const mem = (ref: ReturnType<typeof gpu.createBuffer>): number[] => [...new Uint16Array((gpu as unknown as { _gpuBuffers: Map<number, Mem> })._gpuBuffers.get(ref.id)!.mem.buffer)];
	// One triangle: 3 indices, 6 bytes, in an 8-byte buffer.
	const ib = gpu.createBuffer({ label: 'tri', byteLength: 6, usage: 'index', initialData: new Uint16Array([0, 2, 1]) });
	assert.deepEqual(mem(ib), [0, 2, 1, 0]);
	// Updates at any offset and of any size keep the bytes around them.
	gpu.writeBuffer(ib, new Uint16Array([7]), 2);
	assert.deepEqual(mem(ib), [0, 7, 1, 0]);
	gpu.writeBuffer(ib, new Uint16Array([5]), 4);
	assert.deepEqual(mem(ib), [0, 7, 5, 0]);
	gpu.writeBuffer(ib, new Uint16Array([3, 4]), 2);
	assert.deepEqual(mem(ib), [0, 3, 4, 0]);
	// A one-byte write in the middle of a word, from inside a larger array.
	const vb = gpu.createBuffer({ label: 'bytes', byteLength: 7, usage: 'vertex', initialData: new Uint8Array([1, 2, 3, 4, 5, 6, 7]) });
	gpu.writeBuffer(vb, new Uint8Array([0, 0, 99, 0]).subarray(2, 3), 5);
	assert.deepEqual([...(gpu as unknown as { _gpuBuffers: Map<number, Mem> })._gpuBuffers.get(vb.id)!.mem], [1, 2, 3, 4, 5, 99, 7, 0]);
	// After a device loss the buffers are made again, whole words too.
	await gpu.recoverFromDeviceLoss();
	assert.deepEqual(mem(ib), [0, 3, 4, 0]);
	gpu.dispose();
});

test('Renderer: lines wider than a pixel draw a quad a segment from both its ends, with round ends, and cast shadows', async () => {
	const backend = new HeadlessMockBackend();
	Object.defineProperty(backend, 'canvas', { value: { width: 400, height: 300 } });
	const pipes: PipelineDescriptor[] = [];
	const create = backend.createPipeline.bind(backend);
	backend.createPipeline = (d) => (pipes.push(d), create(d));
	const shaders: Array<Parameters<typeof backend.createShader>[0]> = [];
	const createShader = backend.createShader.bind(backend);
	backend.createShader = (d) => (shaders.push(d), createShader(d));
	const vertexUploads = new Map<string, Float32Array>();
	const createBuffer = backend.createBuffer.bind(backend);
	backend.createBuffer = (d) => {
		if (d.label.startsWith('ather3d:quads:')) vertexUploads.set(d.label, d.initialData as Float32Array);
		return createBuffer(d);
	};
	const draws: Array<[number, number]> = [];
	const draw = backend.drawIndexed.bind(backend);
	backend.drawIndexed = (n, i = 1) => (draws.push([n, i]), draw(n, i));
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const positions = [0, 0, 0, 1, 0, 0, 1, 1, 0];
	const colors = [1, 0, 0, 0, 1, 0, 0, 0, 1];
	const geometry = lineGeometry(positions, 'strip', { colors });
	const wide = lineMaterial({ lineWidth: 4, vertexColors: true });
	scene.add(new SceneNode({ name: 'W', attachment: { kind: 'mesh', geometry: uploadGeometry(scene, renderer, 'W', geometry), material: registerMaterial(scene, 'W', wide), castShadow: true, receiveShadow: false } }));
	scene.add(new SceneNode({ name: 'Sun', position: [0, 10, 0], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: true } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 6], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: false } });
	scene.add(cam);
	draws.length = 0;
	const stats = renderer.render(scene, cam, 4 / 3);
	assert.equal(stats.drawCalls, 1);
	assert.equal(stats.shadowDrawCalls, 1);
	assert.deepEqual(draws, [[6, 2], [6, 2]], 'the shadow and the main pass: 6 indices once for each of the 2 segments');
	const main = pipes.find((d) => d.label.startsWith('Pipeline:linesw|'))!;
	assert.equal(main.topology, 'segment-quads');
	assert.equal(main.cullMode, 'none');
	assert.equal(pipes.find((d) => d.shadowMaterial)!.topology, 'segment-quads');
	// The segment geometry: each segment's ends as two vertices (position, normal and UV), the colors' pairs, and
	// the ends' distances along the line (summed in order) in a buffer of their own.
	const v = vertexUploads.get('ather3d:quads:vertices')!;
	assert.equal(v.length, 32);
	assert.deepEqual([...v.subarray(0, 3), ...v.subarray(8, 11), ...v.subarray(16, 19), ...v.subarray(24, 27)], [0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0]);
	assert.deepEqual([...vertexUploads.get('ather3d:quads:distances')!], [0, 1, 1, 2]);
	assert.deepEqual([...vertexUploads.get('ather3d:quads:colors')!], [1, 0, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);
	assert.equal(backend.lastMaterialUniforms![54], -4, 'pixels: a negative width');
	const wgsl = shaders.find((d) => d.label.startsWith('unlit:linesw|'))!.wgsl;
	assert.match(wgsl, /@location\(11\) posB: vec3f, @location\(12\) uvB: vec2f, @location\(13\) colorB: vec4f/);
	assert.match(wgsl, /out\.color = mix\(in\.color, colorB, t\)/);
	assert.match(wgsl, /discard/, 'round ends');
	assert.match(shaders.find((d) => d.label.startsWith('unlit:linesw|'))!.glslFragment, /float past = max\(-lq\.y, lq\.y - lq\.z\);/);
	assert.match(shaders.find((d) => d.label.startsWith('caster:linesw|'))!.wgsl, /let c = vec4f\(c0\.xy \+/);
	// World units: a positive width, and bounds grown by half of it. The view's top edge is 6 · tan(0.5) ≈ 3.28 up;
	// this line is 0.3 above it, so only its half width of 0.5 reaches in.
	scene.root.children.find((n) => n.name === 'W')!.attachment = null;
	const edgeGeometry = uploadGeometry(scene, renderer, 'E', lineGeometry([-1, 0, 0, 1, 0, 0]));
	const edge = (material: MaterialData): SceneNode => new SceneNode({ name: 'E', position: [0, 3.58, 0], attachment: { kind: 'mesh', geometry: edgeGeometry, material: registerMaterial(scene, 'E', material), castShadow: false, receiveShadow: false } });
	const pixels = edge(lineMaterial({ lineWidth: 6 }));
	scene.add(pixels);
	assert.equal(renderer.render(scene, cam, 4 / 3).drawCalls, 0, 'a line a few pixels wide, outside the view, is culled');
	pixels.attachment = null;
	scene.add(edge(lineMaterial({ lineWidth: 1, worldUnits: true })));
	assert.equal(renderer.render(scene, cam, 4 / 3).drawCalls, 1, 'a world-unit line half its width inside the view is drawn');
	assert.equal(backend.lastMaterialUniforms![54], 1, 'world units: a positive width');
	assert.ok(pipes.some((d) => d.topology === 'line-list') === false, 'no 1-pixel line has drawn yet');
	scene.add(new SceneNode({ name: 'One', attachment: { kind: 'mesh', geometry: edgeGeometry, material: registerMaterial(scene, 'One', lineMaterial()), castShadow: false, receiveShadow: false } }));
	renderer.render(scene, cam, 4 / 3);
	assert.ok(pipes.some((d) => d.topology === 'line-list' && !d.shadowPass), 'a 1-pixel line stays a line list');
});

test('Renderer: dashed lines draw as segments with their distances; wide lines deform as other meshes do; instanced points and wide lines draw in one call', async () => {
	useMeshDeformation();
	const backend = new HeadlessMockBackend();
	Object.defineProperty(backend, 'canvas', { value: { width: 400, height: 300 } });
	const pipes: PipelineDescriptor[] = [];
	const create = backend.createPipeline.bind(backend);
	backend.createPipeline = (d) => (pipes.push(d), create(d));
	const shaders: Array<Parameters<typeof backend.createShader>[0]> = [];
	const createShader = backend.createShader.bind(backend);
	backend.createShader = (d) => (shaders.push(d), createShader(d));
	const uploads = new Map<string, Float32Array>();
	const buffers = new Map<number, string>();
	const createBuffer = backend.createBuffer.bind(backend);
	backend.createBuffer = (d) => {
		const ref = createBuffer(d);
		buffers.set(ref.id, d.label);
		if (d.label.startsWith('ather3d:quads:') || d.label.startsWith('ather3d:deformed:')) uploads.set(d.label, d.initialData as Float32Array);
		return ref;
	};
	const writes: Array<[string, Float32Array]> = [];
	const writeBuffer = backend.writeBuffer.bind(backend);
	backend.writeBuffer = (ref, data, o) => (writes.push([buffers.get(ref.id)!, new Float32Array((data as Float32Array).slice())]), writeBuffer(ref, data, o));
	const log: string[] = [];
	const draw = backend.drawIndexed.bind(backend);
	backend.drawIndexed = (n, k = 1) => (log.push(`draw ${n}x${k}`), draw(n, k));
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 6], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: false } });
	scene.add(cam);
	const mesh = (name: string, geometry: GeometryData, material: MaterialData, extra: Partial<MeshAttachment> = {}): SceneNode => {
		const node = new SceneNode({ name, attachment: { kind: 'mesh', geometry: uploadGeometry(scene, renderer, name, geometry), material: registerMaterial(scene, name, material), castShadow: false, receiveShadow: false, ...extra } });
		scene.add(node);
		return node;
	};

	// A 1-pixel dashed loop: segments, its closing one measured on to the total length (Three.js's goes back to 0).
	const dashed = lineMaterial({ dashSize: 0.25, gapSize: 0.5, dashScale: 2, dashOffset: 0.1 });
	const loop = mesh('Loop', lineGeometry([0, 0, 0, 1, 0, 0, 1, 1, 0], 'loop'), dashed);
	renderer.render(scene, cam, 4 / 3);
	assert.equal(pipes.find((d) => d.label.startsWith('Pipeline:linesw|') && !d.shadowPass)!.topology, 'segment-quads', 'dashed lines draw as segments, even a pixel wide');
	assert.deepEqual([...backend.lastMaterialUniforms!.subarray(54, 60)].map((x) => +x.toFixed(4)), [-1, 0, 0.25, 0.5, 2, 0.1], 'width, rotation, then dash, gap, scale and offset');
	assert.deepEqual([...uploads.get('ather3d:quads:distances')!].map((x) => +x.toFixed(6)), [0, 1, 1, 2, 2, +(2 + Math.SQRT2).toFixed(6)]);
	const wgsl = shaders.find((d) => d.label.startsWith('unlit:linesw|'))!;
	assert.match(wgsl.wgsl, /@location\(14\) dist: vec2f/);
	assert.match(wgsl.wgsl, /if \(mat\.u_dashSize > 0\.0\)/);
	assert.match(wgsl.wgsl, /dd - tot \* floor\(dd \/ tot\) > mat\.u_dashSize/);
	assert.match(wgsl.glslFragment, /dd - tot \* floor\(dd \/ tot\) > u_dashSize/);
	assert.match(wgsl.glslVertex, /layout\(location = 14\) in vec2 a_dist;/);
	loop.attachment = null;
	// Given distances (Three.js's computeLineDistances()) are used as they are.
	uploads.clear();
	const given = mesh('Given', lineGeometry([0, 0, 0, 1, 0, 0, 1, 1, 0], 'strip', { lineDistances: [5, 6, 9] }), dashed);
	renderer.render(scene, cam, 4 / 3);
	assert.deepEqual([...uploads.get('ather3d:quads:distances')!], [5, 6, 6, 9]);
	given.attachment = null;

	// A morphed wide line: its segment geometry carries the morph targets, so the deformer deforms it as any mesh,
	// once a frame for both passes; the distances stay the rest pose's.
	const geometry: GeometryData = { ...lineGeometry([0, 0, 0, 1, 0, 0], 'segments'), morphTargets: [{ positions: new Float32Array([0, 1, 0, 0, 2, 0]) }] };
	const morphed = mesh('Morph', geometry, lineMaterial({ lineWidth: 3 }), { morphWeights: new Float32Array([0.5]), castShadow: true });
	scene.add(new SceneNode({ name: 'Sun', position: [0, 10, 0], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: true } }));
	writes.length = 0;
	uploads.clear();
	let stats = renderer.render(scene, cam, 4 / 3);
	assert.equal(stats.cpuDeformedMeshes, 1);
	const d = writes.find(([label]) => label === 'ather3d:deformed:Morph')![1];
	assert.deepEqual([...d.subarray(0, 3), ...d.subarray(8, 11)], [0, 0.5, 0, 1, 1, 0], 'the morphed ends, in the segment layout');
	assert.deepEqual([...uploads.get('ather3d:quads:distances')!], [0, 1], 'distances of the rest pose');
	(morphed.attachment as { morphWeights: Float32Array }).morphWeights[0] = 1;
	writes.length = 0;
	stats = renderer.render(scene, cam, 4 / 3);
	const rewrites = writes.filter(([label]) => label === 'ather3d:deformed:Morph');
	assert.equal(rewrites.length, 1, 'once a frame, for both passes');
	assert.deepEqual([...rewrites[0]![1].subarray(0, 3), ...rewrites[0]![1].subarray(8, 11)], [0, 1, 0, 1, 2, 0]);
	morphed.attachment = null;

	// Instances: points and wide lines have their quads' corners as vertices, so all their quads draw once an
	// instance, in one call (in each pass).
	const instances = new Float32Array(48);
	for (let k = 0; k < 3; k++) instances.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, k - 1, 0, 0, 1], k * 16);
	const pts = mesh('Pts', pointsGeometry([0, 0, 0, 0, 1, 0]), pointsMaterial({ pointSize: 4 }), { instances, castShadow: true });
	log.length = 0;
	stats = renderer.render(scene, cam, 4 / 3);
	assert.deepEqual(log, ['draw 12x3', 'draw 12x3'], 'the shadow pass, then the main pass: 2 quads, 3 instances');
	assert.ok(pipes.some((p) => p.topology === 'point-quads' && p.quadCorners && p.shadowPass) && pipes.some((p) => p.topology === 'point-quads' && p.quadCorners && !p.shadowPass));
	pts.attachment = null;
	uploads.clear();
	const segs = mesh('Segs', lineGeometry([0, 0, 0, 1, 0, 0, 1, 1, 0], 'strip'), lineMaterial({ lineWidth: 2 }), { instances });
	log.length = 0;
	renderer.render(scene, cam, 4 / 3);
	assert.deepEqual(log, ['draw 12x3']);
	assert.deepEqual([...uploads.get('ather3d:quads:distances')!], [0, 1, 0, 1, 0, 1, 0, 1, 1, 2, 1, 2, 1, 2, 1, 2], 'a segment for each of its corners');
	// One instance: back to a quad a segment, from the compact segment geometry.
	(segs.attachment as { instances: Float32Array }).instances = instances.subarray(0, 16);
	log.length = 0;
	renderer.render(scene, cam, 4 / 3);
	assert.deepEqual(log, ['draw 6x2']);
});

test('Raycaster hits lines within params.line.threshold, as Three.js does, and reports the segment point and its index', () => {
	const scene = new SceneGraph();
	const line = meshNode('L', lineGeometry([0, 0, 0, 2, 0, 0, 2, 2, 0], 'strip'), unlitMaterial(), { position: [0, 0, -5] });
	scene.add(line);
	scene.update();
	const rc = new Raycaster();
	const hit = hit0();
	assert.equal(rc.raycastNodeFirst(scene.root, { origin: [1, 0.5, 5], direction: [0, 0, -1] }, hit), true, '0.5 from the first segment, inside the default threshold of 1');
	assert.equal(hit.primitive, 'line');
	assert.equal(hit.index, 0, 'the first segment starts at vertex 0');
	assert.equal(hit.triangleIndex, -1);
	assert.deepEqual(hit.point.map((x) => +x.toFixed(6)), [1, 0, -5], 'the segment\'s point nearest the ray');
	assert.ok(Math.abs(hit.distance - 10) < 1e-9, 'the distance runs to the ray\'s nearest point');
	assert.ok(Math.abs(hit.u - 0.5) < 1e-9, 'halfway along the segment');
	rc.params.line.threshold = 0.4;
	assert.equal(rc.raycastNodeFirst(scene.root, { origin: [1, 0.5, 5], direction: [0, 0, -1] }, hit0()), false, 'outside a 0.4 threshold');
	assert.equal(rc.raycastNodeFirst(scene.root, { origin: [2.3, 1.5, 5], direction: [0, 0, -1] }, hit), true);
	assert.equal(hit.index, 1, 'the second segment starts at vertex 1, as Three.js numbers a Line\'s segments');
	// The threshold is in world units: a mesh scaled 10× divides it by 10 in its own space.
	line.setScale(10, 10, 10);
	scene.update();
	rc.params.line.threshold = 1;
	assert.equal(rc.raycastNodeFirst(scene.root, { origin: [10, 0.9, 5], direction: [0, 0, -1] }, hit), true);
	assert.equal(rc.raycastNodeFirst(scene.root, { origin: [10, 1.1, 5], direction: [0, 0, -1] }, hit0()), false);
	// A line as wide as world units is hit within half its width, too.
	line.attachment = { ...(line.attachment as MeshAttachment), material: new ResourceRegistry().create('W', unlitMaterial({ lineWidth: 4, worldUnits: true }), 0, () => {}) };
	assert.equal(rc.raycastNodeFirst(scene.root, { origin: [10, 2.9, 5], direction: [0, 0, -1] }, hit0()), true, 'threshold 1 + half the width 2 = 3');
	assert.equal(rc.raycastNodeFirst(scene.root, { origin: [10, 3.1, 5], direction: [0, 0, -1] }, hit0()), false);
	// A ray along the line itself hits its nearest end.
	line.setScale(1, 1, 1);
	scene.update();
	assert.equal(rc.raycastNodeFirst(scene.root, { origin: [-3, 0, -5], direction: [1, 0, 0] }, hit), true);
	assert.ok(Math.abs(hit.distance - 3) < 1e-9 && hit.u === 0);
});

test('Raycaster: with viewportHeight and a camera, lines a number of pixels wide are hit within half that width, as drawn', () => {
	const scene = new SceneGraph();
	// 10 pixels wide; under a 90° camera 400 pixels high, a pixel at depth d spans d / 200.
	const material = new ResourceRegistry().create('M', lineMaterial({ lineWidth: 10 }), 0, () => {});
	const line = new SceneNode({ name: 'L', position: [0, 0, -20], attachment: { kind: 'mesh', geometry: new ResourceRegistry().create('G', lineGeometry([-50, 0, 0, 50, 0, 0, 50, 0, -80], 'strip'), 0, () => {}), material, castShadow: false, receiveShadow: false } });
	scene.add(line);
	const cam = new SceneNode({ name: 'C', attachment: { kind: 'camera', fovRad: Math.PI / 2, near: 0.1, far: 1000, reverseZ: false } });
	scene.add(cam);
	scene.update();
	const rc = new Raycaster();
	rc.params.line.threshold = 0;
	const across = (y: number, z: number): boolean => rc.raycastNodeFirst(scene.root, { origin: [-60, y, z], direction: [1, 0, 0] }, hit0());
	assert.equal(across(0.4, -20), false, 'without viewportHeight, the threshold alone (0 here)');
	rc.camera = cam;
	rc.viewportHeight = 400;
	// At depth 20, half of 10 pixels is 5 · 20 / 200 = 0.5.
	assert.equal(across(0.45, -20), true);
	assert.equal(across(0.55, -20), false);
	// The far end, 80 deeper, is drawn wider: 5 · 100 / 200 = 2.5 there, 1.5 halfway along (depth 60).
	const side = (x: number, z: number): boolean => rc.raycastNodeFirst(scene.root, { origin: [x, -10, z], direction: [0, 1, 0] }, hit0());
	assert.equal(side(48.6, -60), true, '1.4 from the segment at depth 60');
	assert.equal(side(48.4, -60), false, '1.6 from it');
	assert.equal(side(51.4, -60), true, 'outside the line\'s box, but within its width there');
	assert.equal(side(47.7, -100), true, '2.3 at depth 100');
	assert.equal(side(47.3, -100), false, '2.7 at depth 100');
	// With the threshold on top, as Three.js picks its Line2.
	rc.params.line.threshold = 0.2;
	assert.equal(across(0.65, -20), true);
	assert.equal(across(0.75, -20), false);
	// A mesh scaled 2× still reaches half the drawn width in world units.
	rc.params.line.threshold = 0;
	line.setScale(2, 2, 2);
	scene.update();
	assert.equal(across(0.45, -20), true);
	assert.equal(across(0.55, -20), false);
	line.setScale(1, 1, 1);
	// Orthographic: the same width at every depth, 10 of 400 pixels of a view 8 high.
	cam.attachment = { kind: 'camera', fovRad: 1, near: 0.1, far: 1000, reverseZ: false, ortho: { halfHeight: 4 } };
	scene.update();
	assert.equal(across(0.09, -20), true);
	assert.equal(across(0.11, -20), false);
	assert.equal(side(49.91, -100), true);
	assert.equal(side(49.89, -100), false);
});

test('Raycaster: dashed lines are hit on their dashes, not in their gaps, as their shader draws them', () => {
	const scene = new SceneGraph();
	const line = meshNode('D', lineGeometry([0, 0, 0, 2, 0, 0, 2, 2, 0], 'strip'), unlitMaterial({ dashSize: 1, gapSize: 1 }), { position: [0, 0, -5] });
	scene.add(line);
	scene.update();
	const rc = new Raycaster();
	rc.params.line.threshold = 0.1;
	const at = (x: number, y = 0): boolean => rc.raycastNodeFirst(scene.root, { origin: [x, y, 5], direction: [0, 0, -1] }, hit0());
	assert.deepEqual([0.5, 1.5].map((x) => at(x)), [true, false], 'a dash from 0 to 1, a gap from 1 to 2');
	assert.deepEqual([0.5, 1.5].map((y) => at(2, y)), [true, false], 'the second segment goes on from 2 along the line');
	const use = (material: MaterialData, geometry?: GeometryData): void => {
		const a = line.attachment as MeshAttachment;
		line.attachment = { ...a, material: new ResourceRegistry().create('M', material, 0, () => {}), ...(geometry ? { geometry: new ResourceRegistry().create('G', geometry, 0, () => {}) } : {}) };
	};
	use(unlitMaterial({ dashSize: 1, gapSize: 1, dashScale: 2 }));
	assert.deepEqual([0.25, 0.75].map((x) => at(x)), [true, false], 'the scale shortens the dashes');
	use(unlitMaterial({ dashSize: 1, gapSize: 1, dashOffset: 1 }));
	assert.deepEqual([0.5, 1.5].map((x) => at(x)), [false, true], 'the offset moves them along');
	use(unlitMaterial({ dashSize: 1, gapSize: 1 }), lineGeometry([0, 0, 0, 2, 0, 0], 'segments', { lineDistances: [0, 8] }));
	assert.deepEqual([0.2, 0.4].map((x) => at(x)), [true, false], 'given distances: 0 to 8 along 2 units');
	use(unlitMaterial());
	assert.equal(at(0.4), true, 'solid lines are hit anywhere');
});

test('Raycaster hits points nearer than params.points.threshold, via the BVH, the same as testing every point', () => {
	let seed = 7;
	const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
	const pos = Array.from({ length: 3000 * 3 }, () => rnd() * 5);
	const geometry = pointsGeometry(pos);
	const scene = new SceneGraph();
	const node = meshNode('P', geometry, pointsMaterial(), { position: [0.3, -0.2, 0], scale: [2, 2, 2] });
	scene.add(node);
	scene.update();
	const rc = new Raycaster();
	rc.params.points.threshold = 0.3;
	const bvh = rc.getOrBuildBVH(geometry);
	assert.equal(bvh.triangleCount, 3000, 'the tree holds the points');
	let hits = 0;
	for (let r = 0; r < 200; r++) {
		const origin: Vec3 = [rnd() * 8, rnd() * 8, 20];
		const direction = normalizeVec3([0, 0, 0], [rnd() * 0.3, rnd() * 0.3, -1]);
		const hit = hit0();
		const got = rc.raycastNodeFirst(scene.root, { origin, direction }, hit);
		// Brute force, as Three.js tests them, in world space with the threshold ÷ the largest scale (2).
		let best = Infinity, bestIndex = -1;
		const w = node.worldMatrix;
		for (let i = 0; i < 3000; i++) {
			const p = [0, 1, 2].map((k) => w[k]! * pos[i * 3]! + w[4 + k]! * pos[i * 3 + 1]! + w[8 + k]! * pos[i * 3 + 2]! + w[12 + k]!);
			const t = Math.max(0, (p[0]! - origin[0]) * direction[0] + (p[1]! - origin[1]) * direction[1] + (p[2]! - origin[2]) * direction[2]);
			const d = Math.hypot(origin[0] + direction[0] * t - p[0]!, origin[1] + direction[1] * t - p[1]!, origin[2] + direction[2] * t - p[2]!);
			if (d < 0.3 && t < best) (best = t), (bestIndex = i);
		}
		assert.equal(got, bestIndex >= 0, `ray ${r}`);
		if (!got) continue;
		hits++;
		assert.equal(hit.index, bestIndex, `ray ${r}: the nearest point along the ray`);
		assert.equal(hit.primitive, 'point');
		assert.ok(Math.abs(hit.distance - best) < 1e-4);
		assert.ok(hit.distanceToRay! < 0.3 && hit.distanceToRay! >= 0, 'in world units');
		const onRay = origin.map((o, k) => o + direction[k]! * hit.distance);
		assert.ok(hit.point.every((x, k) => Math.abs(x - onRay[k]!) < 1e-4), 'the point on the ray');
	}
	assert.ok(hits > 20, `enough rays hit (${hits})`);
});

test('Raycaster hits sprites as drawn facing its camera, both sides, with their UV; without a camera they are not hit', () => {
	const scene = new SceneGraph();
	const sprite = meshNode('S', spriteGeometry([0.5, 0]), spriteMaterial(), { position: [0, 0, -4], scale: [2, 1, 1] });
	const box = meshNode('B', createBoxGeometry(1), pbrMaterial(), { position: [0, 0.25, -8] });
	scene.add(sprite);
	scene.add(box);
	const cam = new SceneNode({ name: 'C', position: [0, 0, 6], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	scene.update();
	const rc = new Raycaster();
	const ray = { origin: [0.4, 0.25, 6] as Vec3, direction: [0, 0, -1] as Vec3 };
	const hit = hit0();
	assert.equal(rc.raycastNodeFirst(scene.root, ray, hit), true);
	assert.equal(hit.node!.name, 'B', 'without a camera the sprite is skipped');
	rc.camera = cam;
	assert.equal(rc.raycastNodeFirst(scene.root, ray, hit), true);
	assert.equal(hit.node!.name, 'S');
	assert.equal(hit.primitive, 'sprite');
	assert.ok(Math.abs(hit.distance - 10) < 1e-9);
	assert.deepEqual([+hit.u.toFixed(6), +hit.v.toFixed(6)], [0.7, 0.75], 'x 0.4 of a 2-wide quad, 0.25 up from its anchored bottom');
	assert.equal(rc.raycastNodeFirst(scene.root, { origin: [0, -0.1, 6], direction: [0, 0, -1] }, hit), true);
	assert.equal(hit.node!.name, 'B', 'below the bottom-anchored sprite');
	// A camera looking down (its up is world −Z): the sprite turns to face it, so a ray from above hits it, its
	// bottom-anchored quad reaching from z −4 to −5.
	cam.setPosition(0, 6, -4);
	const q = quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -Math.PI / 2);
	cam.setQuaternion(q[0], q[1], q[2], q[3]);
	scene.update();
	assert.equal(rc.raycastNodeFirst(scene.root, { origin: [0.9, 6, -4.5], direction: [0, -1, 0] }, hit), true);
	assert.equal(hit.node!.name, 'S');
	assert.equal(rc.raycastNodeFirst(scene.root, { origin: [0.9, 6, -3.5], direction: [0, -1, 0] }, hit0()), false);
	// Rotated 90°: the 2 × 1 quad stands 2 tall, 1 wide on screen, turned about its anchor to x −1 to 0.
	const rotated = spriteMaterial({ rotation: Math.PI / 2 });
	const out = hit0();
	assert.equal(raycastSprite(spriteGeometry(), rotated, sprite.worldMatrix, cam, { origin: [0.9, 6, -4], direction: [0, -1, 0] }, out), false);
	assert.equal(raycastSprite(spriteGeometry(), rotated, sprite.worldMatrix, cam, { origin: [-0.4, 6, -4.9], direction: [0, -1, 0] }, out), true);
	// Kept its size on screen under a perspective camera: scaled by its depth (6), as Three.js scales it: 12 × 6.
	assert.equal(raycastSprite(spriteGeometry(), spriteMaterial({ sizeAttenuation: false }), sprite.worldMatrix, cam, { origin: [5.5, 6, -6], direction: [0, -1, 0] }, out), true);
	assert.equal(raycastSprite(spriteGeometry(), spriteMaterial({ sizeAttenuation: false }), sprite.worldMatrix, cam, { origin: [6.5, 6, -6], direction: [0, -1, 0] }, out), false);
	assert.equal(raycastSprite(spriteGeometry(), spriteMaterial(), sprite.worldMatrix, cam, { origin: [5.5, 6, -4], direction: [0, -1, 0] }, out), false, 'attenuated: 2 × 1');
});

test('Raycaster: the nearest of a mesh, a line and points wins; triangle hits say so', () => {
	const scene = new SceneGraph();
	scene.add(meshNode('B', createBoxGeometry(1), pbrMaterial(), { position: [0, 0, -2] }));
	scene.add(meshNode('L', lineGeometry([-1, 0, 0, 1, 0, 0]), unlitMaterial(), { position: [0, 0, 0] }));
	scene.add(meshNode('P', pointsGeometry([0, 0, 0]), pointsMaterial(), { position: [0, 0, 2] }));
	scene.update();
	const rc = new Raycaster();
	const hit = hit0();
	rc.raycastNodeFirst(scene.root, { origin: [0, 0.2, 5], direction: [0, 0, -1] }, hit);
	assert.deepEqual([hit.node!.name, hit.primitive, hit.index, +hit.distanceToRay!.toFixed(6)], ['P', 'point', 0, 0.2]);
	rc.params.points.threshold = 0.1;
	rc.raycastNodeFirst(scene.root, { origin: [0, 0.2, 5], direction: [0, 0, -1] }, hit);
	assert.deepEqual([hit.node!.name, hit.primitive, hit.distanceToRay], ['L', 'line', undefined]);
	rc.params.line.threshold = 0.1;
	rc.raycastNodeFirst(scene.root, { origin: [0, 0.2, 5], direction: [0, 0, -1] }, hit);
	assert.deepEqual([hit.node!.name, hit.primitive, hit.index], ['B', 'triangle', -1]);
	assert.ok(hit.triangleIndex >= 0);
});

test('loadGLTF imports POINTS, LINES, LINE_LOOP and LINE_STRIP primitives, drawn unlit as Three.js\'s GLTFLoader draws them', async () => {
	const pos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
	const col = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
	const idx = new Uint16Array([3, 1, 0, 0]);
	const bin = new Uint8Array(pos.byteLength + col.byteLength + idx.byteLength);
	bin.set(new Uint8Array(pos.buffer), 0);
	bin.set(col, pos.byteLength);
	bin.set(new Uint8Array(idx.buffer), pos.byteLength + col.byteLength);
	const gltf = {
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [{ primitives: [0, 1, 2, 3].map((mode) => ({ mode, attributes: { POSITION: 0, COLOR_0: 1 }, material: 0 })).concat([{ mode: 0, attributes: { POSITION: 0, COLOR_0: 1 }, material: 0, indices: 2 } as never]) }],
		materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.5, 0.5, 1, 1], metallicFactor: 1 } }],
		buffers: [{ byteLength: bin.byteLength }],
		bufferViews: [
			{ buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
			{ buffer: 0, byteOffset: pos.byteLength, byteLength: col.byteLength },
			{ buffer: 0, byteOffset: pos.byteLength + col.byteLength, byteLength: idx.byteLength },
		],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
			{ bufferView: 1, componentType: 5121, normalized: true, count: 4, type: 'VEC4' },
			{ bufferView: 2, componentType: 5123, count: 4, type: 'SCALAR' },
		],
	};
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const loaded = await loadGLTF(gltf, [bin], scene, renderer);
	const [points, lines, loop, strip, indexed] = loaded.geometries.map((h) => h.value);
	assert.deepEqual([points!.topology, lines!.topology, loop!.topology, strip!.topology], ['points', 'lines', 'lines', 'lines']);
	assert.deepEqual([...lines!.indices], [0, 1, 2, 3]);
	assert.deepEqual([...loop!.indices], [0, 1, 1, 2, 2, 3, 3, 0]);
	assert.deepEqual([...strip!.indices], [0, 1, 1, 2, 2, 3]);
	assert.deepEqual([...points!.normals], new Array(12).fill(0), 'no faces, no normals');
	assert.deepEqual([...indexed!.indices], [0, 1, 2, 3], 'indexed points are gathered into drawing order');
	assert.deepEqual([...indexed!.positions], [0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
	assert.deepEqual([...indexed!.colors!.subarray(0, 4)], [1, 1, 1, 1], 'their colors too');
	const mats = loaded.root.children[0]!;
	const prims = [mats, ...mats.children].map((n) => n.attachment).filter((a) => a?.kind === 'mesh');
	const matOf = (topology: string): MaterialData => prims.find((a) => a!.kind === 'mesh' && a!.geometry.value.topology === topology)!.kind === 'mesh' ? (prims.find((a) => a!.kind === 'mesh' && a!.geometry.value.topology === topology) as { material: { value: MaterialData } }).material.value : (undefined as never);
	const pm = matOf('points');
	assert.deepEqual([pm.shading, pm.baseColor, pm.pointSize, pm.sizeAttenuation, pm.vertexColors], ['unlit', [0.5, 0.5, 1, 1], 1, false, true], '1-pixel unlit points with the material color and COLOR_0');
	const lm = matOf('lines');
	assert.deepEqual([lm.shading, lm.pointSize, lm.vertexColors], ['unlit', undefined, true]);
	renderer.render(scene, new SceneNode({ name: 'C', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } }), 1);
});

test('importThreeScene: Line, LineLoop, LineSegments, Points and Sprite objects with their materials', () => {
	const base = { position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, children: [] };
	const attr = (array: Float32Array, itemSize: number) => ({ array, itemSize });
	const geometry: ThreeGeometryLike = { attributes: { position: attr(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0]), 3), color: attr(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), 3) } };
	const indexed: ThreeGeometryLike = { ...geometry, index: { array: new Uint16Array([2, 0, 1]), itemSize: 1 } };
	const map: ThreeTextureLike = { image: { width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }, flipY: false } as ThreeTextureLike;
	const root: ThreeObject3DLike = {
		...base,
		children: [
			{ ...base, name: 'strip', type: 'Line', geometry, material: { type: 'LineBasicMaterial', color: { r: 1, g: 0.5, b: 0 }, vertexColors: true } },
			{ ...base, name: 'loop', type: 'LineLoop', geometry: indexed, material: { type: 'LineBasicMaterial' } },
			{ ...base, name: 'segs', type: 'LineSegments', geometry, material: { type: 'LineBasicMaterial' } },
			{ ...base, name: 'pts', type: 'Points', geometry: indexed, material: { type: 'PointsMaterial', size: 3, sizeAttenuation: false, map } },
			{ ...base, name: 'spr', type: 'Sprite', center: { x: 0.5, y: 0 }, geometry: { attributes: { position: attr(new Float32Array(20), 3) } }, material: { type: 'SpriteMaterial', rotation: 0.3, transparent: true } },
			{ ...base, name: 'mesh', geometry, material: { type: 'MeshBasicMaterial' } },
		],
	};
	const scene = new SceneGraph();
	const imported = importThreeScene(root, scene, { resolveTexture: () => scene.registry.create('t', { width: 1, height: 1, format: 'rgba8unorm', data: new Uint8Array(4) } as TextureData, 4, () => {}) });
	const g = (name: string): GeometryData => (imported.children.find((n) => n.name === name)!.attachment as { geometry: { value: GeometryData } }).geometry.value;
	const m = (name: string): MaterialData => (imported.children.find((n) => n.name === name)!.attachment as { material: { value: MaterialData } }).material.value;
	assert.deepEqual([g('strip').topology, [...g('strip').indices]], ['lines', [0, 1, 1, 2]]);
	assert.deepEqual([...g('loop').indices], [2, 0, 0, 1, 1, 2], 'a loop through the index list, closed');
	assert.deepEqual([...g('segs').indices], [0, 1], 'pairs: the odd last vertex is left out');
	assert.equal(g('mesh').topology, undefined, 'the same geometry on a mesh stays triangles');
	assert.deepEqual([g('pts').topology, [...g('pts').positions]], ['points', [1, 1, 0, 0, 0, 0, 1, 0, 0]], 'indexed points gathered in index order');
	assert.deepEqual([...g('pts').colors!.subarray(0, 4)], [0, 0, 1, 1]);
	assert.deepEqual([g('spr').topology, [...g('spr').positions.subarray(0, 3)], [...g('spr').uvs!]], ['sprite', [-0.5, 0, 0], [0, 0, 1, 0, 1, 1, 0, 1]], 'anchored at center, with Three.js\'s UVs');
	assert.deepEqual([m('strip').shading, m('strip').baseColor, m('strip').vertexColors], ['unlit', [1, 0.5, 0, 1], true]);
	assert.deepEqual([m('pts').shading, m('pts').pointSize, m('pts').sizeAttenuation], ['unlit', 3, false]);
	assert.deepEqual(m('pts').textureTransforms?.baseColor, { offset: [0, 1], scale: [1, -1] }, 'a point\'s map is read at (x, 1 − y), as Three.js reads it');
	assert.deepEqual([m('spr').shading, m('spr').rotation, m('spr').alphaMode], ['unlit', 0.3, 'blend']);
});

test('importThreeScene: LineBasicMaterial.linewidth draws wide lines, and Line2 / LineSegments2 with their LineMaterial import', () => {
	const base = { position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, children: [] };
	const attr = (array: Float32Array, itemSize: number) => ({ array, itemSize });
	const plain: ThreeGeometryLike = { attributes: { position: attr(new Float32Array([0, 0, 0, 1, 0, 0]), 3) } };
	// LineSegmentsGeometry: an instanced quad, and the segments as interleaved instance attributes (xyz, xyz).
	const segs = new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 2, 0]);
	const cols = new Float32Array([1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1]);
	const inter = (array: Float32Array, offset: number) => ({ array, itemSize: 3, data: { array, stride: 6 }, offset });
	const wide: ThreeGeometryLike = {
		attributes: {
			position: attr(new Float32Array([-1, 2, 0, 1, 2, 0, -1, 1, 0, 1, 1, 0, -1, 0, 0, 1, 0, 0, -1, -1, 0, 1, -1, 0]), 3),
			instanceStart: inter(segs, 0), instanceEnd: inter(segs, 3), instanceColorStart: inter(cols, 0), instanceColorEnd: inter(cols, 3),
		},
	};
	const root: ThreeObject3DLike = {
		...base,
		children: [
			{ ...base, name: 'basic', type: 'Line', geometry: plain, material: { type: 'LineBasicMaterial', linewidth: 5 } },
			{ ...base, name: 'thin', type: 'Line', geometry: plain, material: { type: 'LineBasicMaterial', linewidth: 1 } },
			{ ...base, name: 'line2', type: 'Line2', geometry: wide, material: { type: 'ShaderMaterial', isLineMaterial: true, linewidth: 0.2, worldUnits: true, vertexColors: true, color: { r: 0, g: 1, b: 1 } } },
		],
	};
	const scene = new SceneGraph();
	const imported = importThreeScene(root, scene);
	const g = (name: string): GeometryData => (imported.children.find((n) => n.name === name)!.attachment as { geometry: { value: GeometryData } }).geometry.value;
	const m = (name: string): MaterialData => (imported.children.find((n) => n.name === name)!.attachment as { material: { value: MaterialData } }).material.value;
	assert.equal(m('basic').lineWidth, 5, 'linewidth, which Three.js ignores on most platforms, is drawn');
	assert.equal(m('thin').lineWidth, undefined);
	assert.deepEqual([g('line2').topology, [...g('line2').positions], [...g('line2').indices]], ['lines', [...segs], [0, 1, 2, 3]], 'a segment an instance, from instanceStart to instanceEnd');
	assert.deepEqual([...g('line2').colors!], [1, 0, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1], 'instanceColorStart and instanceColorEnd, as RGBA');
	assert.deepEqual([m('line2').shading, m('line2').lineWidth, m('line2').worldUnits, m('line2').vertexColors, m('line2').baseColor], ['unlit', 0.2, true, true, [0, 1, 1, 1]]);

	// Dashes: LineDashedMaterial (Three.js's defaults, its `scale`) with the lineDistance attribute, and a dashed
	// LineMaterial with LineSegmentsGeometry's instanceDistanceStart and instanceDistanceEnd.
	const dist = new Float32Array([0, 1, 1, 3]);
	const half = (offset: number) => ({ array: dist, itemSize: 1, data: { array: dist, stride: 2 }, offset });
	const dashedRoot: ThreeObject3DLike = {
		...base,
		children: [
			{ ...base, name: 'd', type: 'Line', geometry: { attributes: { ...plain.attributes, lineDistance: attr(new Float32Array([0, 1]), 1) } }, material: { type: 'LineDashedMaterial', scale: 2 } },
			{ ...base, name: 'd2', type: 'LineSegments2', geometry: { attributes: { ...wide.attributes, instanceDistanceStart: half(0), instanceDistanceEnd: half(1) } }, material: { type: 'ShaderMaterial', isLineMaterial: true, linewidth: 3, dashed: true, dashSize: 0.5, dashOffset: 0.2 } },
			{ ...base, name: 'solid', type: 'Line2', geometry: wide, material: { type: 'ShaderMaterial', isLineMaterial: true, dashSize: 0.5 } },
		],
	};
	const dashedScene = importThreeScene(dashedRoot, new SceneGraph());
	const dm = (name: string): MaterialData => (dashedScene.children.find((n) => n.name === name)!.attachment as { material: { value: MaterialData } }).material.value;
	const dg = (name: string): GeometryData => (dashedScene.children.find((n) => n.name === name)!.attachment as { geometry: { value: GeometryData } }).geometry.value;
	assert.deepEqual([dm('d').dashSize, dm('d').gapSize, dm('d').dashScale, dm('d').dashOffset], [3, 1, 2, 0]);
	assert.deepEqual([...dg('d').lineDistances!], [0, 1]);
	assert.deepEqual([dm('d2').dashSize, dm('d2').gapSize, dm('d2').dashScale, dm('d2').dashOffset, dm('d2').lineWidth], [0.5, 1, 1, 0.2, 3]);
	assert.deepEqual([...dg('d2').lineDistances!], [0, 1, 1, 3], 'each segment\'s start and end distance');
	assert.equal(dm('solid').dashSize, undefined, 'a LineMaterial is solid unless dashed');
});

test('Rect area lights: opt-in warning, light slots, LTC table upload, shaders per model, and Three.js import', async () => {
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 8], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	using metal = registerMaterial(scene, 'Metal', pbrMaterial({ metallic: 1, roughness: 0.3 }));
	using matte = registerMaterial(scene, 'Matte', lambertMaterial({ baseColor: [1, 1, 1, 1] }));
	scene.add(new SceneNode({ name: 'A', attachment: { kind: 'mesh', geometry: box, material: metal, castShadow: false, receiveShadow: false } }));
	scene.add(new SceneNode({ name: 'B', position: [2, 0, 0], attachment: { kind: 'mesh', geometry: box, material: matte, castShadow: false, receiveShadow: false } }));
	scene.add(new SceneNode({ name: 'Sun', position: [0, 5, 0], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: false } }));
	scene.add(new SceneNode({ name: 'Panel', position: [1, 4, 2], attachment: { kind: 'rect-area-light', color: [1, 0.5, 0.25], intensity: 4, width: 2, height: 1, target: [1, 0, 2] } }));

	const warnings: string[] = [];
	const warn = console.warn;
	console.warn = (m: string) => void warnings.push(m);
	try {
		renderer.render(scene, cam, 1);
		renderer.render(scene, cam, 1);
	} finally {
		console.warn = warn;
	}
	assert.deepEqual(warnings.filter((w) => w.includes('rect area')), ["ather3d: rect area lights need useRectAreaLights() from 'ather3d/shading'"], 'warned once');
	assert.equal(backend.lookupTextures[0], undefined, 'no table before the opt-in');

	await useRectAreaLights();
	renderer.render(scene, cam, 1);
	const fu = backend.lastFrameUniforms!;
	assert.equal(fu[FRAME_LAYOUT.lightCount], 1, 'the rect light is not one of the regular lights');
	assert.equal(fu[FRAME_LAYOUT.effects + 33], 1, 'one rect light');
	const o = 16;
	const r = (a: Float32Array) => [...a].map((v) => Math.round(v * 1000) / 1000 + 0);
	// Aimed straight down: X along -X, Y along +Z (lookAt with Z up when looking along Y), so it shines toward -Y.
	assert.deepEqual(r(lightsOf(backend).subarray(o, o + 16)), [1, 4, 2, 0, -1, 0, 0, 0, 4, 2, 1, 0, 0.5, 0.1, -1, 0], 'center, half width, color × intensity, half height, shadow near, no shadow tile, no range');
	const lut = backend.lookupTextures[0]!.descriptor;
	assert.deepEqual([lut.width, lut.height, lut.format, lut.magFilter, lut.wrapS, (lut.initialData as Uint16Array).length], [32, 64, 'rgba16float', 'linear', 'clamp-to-edge', 32 * 64 * 4], 'the LTC table, uploaded once loaded');
	// The table's first texel (roughness 0, looking down the normal) is the identity's scaled entries: m00 = 1, m20 = 0.
	assert.equal((lut.initialData as Uint16Array)[0], 0x3c00);
	renderer.render(scene, cam, 1);
	assert.equal(backend.lookupTextures[0]!.descriptor, lut, 'made once');

	const shaders = [...(backend as unknown as { _shaders: Map<number, ShaderDescriptor> })._shaders.values()];
	const pipelines = [...(backend as unknown as { _pipelines: Map<number, { label: string; lookupTextures?: number }> })._pipelines.values()];
	const pbr = shaders.find((s) => s.label.startsWith('pbr:') && s.wgsl.includes('ltcEval'))!;
	const lambert = shaders.find((s) => s.label.startsWith('lambert:') && s.wgsl.includes('ltcEval'))!;
	assert.ok(pbr && lambert, 'both models add the rect light');
	assert.match(pbr.wgsl, /@group\(2\) @binding\(4\) var lutTex: texture_2d<f32>;/);
	assert.match(pbr.glslFragment, /uniform sampler2D u_lut0;/);
	assert.match(pbr.wgsl, /let raS = F0 \* raT2\.x \+ \(vec3f\(1\.0\) - F0\) \* raT2\.y;/, 'Schlick Fresnel from the table');
	assert.ok(!lambert.wgsl.includes('lutTex') && !lambert.glslFragment.includes('u_lut0'), 'Lambert is diffuse only, so it reads no table');
	assert.ok(pipelines.some((p) => p.label.startsWith('Pipeline:pbr|') && p.lookupTextures === 1) && pipelines.some((p) => p.label.startsWith('Pipeline:lambert|') && !p.lookupTextures));
	assert.ok(pbr.glslFragment.indexOf('float ltcEval(') < pbr.glslFragment.indexOf('void main()'), 'GLSL: helpers before main');

	const base = { position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, children: [] };
	const imported = importThreeLight({ ...base, type: 'RectAreaLight', color: { r: 1, g: 1, b: 1 }, intensity: 3, width: 4, height: 2 });
	assert.deepEqual(imported, { kind: 'rect-area-light', color: [1, 1, 1], intensity: 3, width: 4, height: 2 });
	assert.deepEqual(importThreeLight({ ...base, type: 'RectAreaLight' }), { kind: 'rect-area-light', color: [1, 1, 1], intensity: 1, width: 10, height: 10 }, "Three.js's defaults");
});

test('Rect area light shadows: 3 tiles per shadowing light while the budget has room, their projection, soft-shadow shaders, and VSM', async () => {
	await useRectAreaLights();
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend, maxShadowTiles: 8 });
	await renderer.init();
	using scene = new SceneGraph();
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 8], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	using matte = registerMaterial(scene, 'Matte', lambertMaterial({ baseColor: [1, 1, 1, 1] }));
	using flat = registerMaterial(scene, 'Flat', lambertMaterial({ baseColor: [1, 1, 1, 1], receiveShadows: false }));
	scene.add(new SceneNode({ name: 'A', attachment: { kind: 'mesh', geometry: box, material: matte, castShadow: true, receiveShadow: true } }));
	scene.add(new SceneNode({ name: 'B', position: [2, 0, 0], attachment: { kind: 'mesh', geometry: box, material: flat, castShadow: true, receiveShadow: false } }));
	// A point light's 6 tiles leave the 8-tile budget room for one rect light's 2.
	scene.add(new SceneNode({ name: 'Bulb', position: [0, 3, 0], attachment: { kind: 'point-light', color: [1, 1, 1], intensity: 1, castShadow: true } }));
	scene.add(new SceneNode({ name: 'Window', position: [0, 4, 0], attachment: { kind: 'rect-area-light', color: [1, 1, 1], intensity: 4, width: 2, height: 1, target: [0, 0, 0], castShadow: true, shadow: { near: 0.5, far: 20, intensity: 0.9 } } }));
	scene.add(new SceneNode({ name: 'Second', position: [3, 4, 0], attachment: { kind: 'rect-area-light', color: [1, 1, 1], intensity: 4, width: 1, height: 1, castShadow: true } }));
	const warn = console.warn, seen: string[] = [];
	console.warn = (m: string) => void seen.push(m);
	try {
		renderer.render(scene, cam, 1);
		renderer.render(scene, cam, 1);
	} finally {
		console.warn = warn;
	}
	assert.ok(seen.filter((w) => w.includes('useRectAreaLightShadows()')).length <= 1, 'warned once at most');
	assert.ok(!backend.recordedPasses.some((p) => p.label === 'RectShadowPass') && lightsOf(backend)[16 + 14] === -1, 'no tiles until installed');
	const installed = effects.length;
	await useRectAreaLightShadows();
	const from = backend.recordedPasses.length;
	renderer.render(scene, cam, 1);
	const slot = (i: number) => lightsOf(backend).subarray(i * 16, i * 16 + 16);
	assert.deepEqual([...slot(1).subarray(13, 16)], [0.5, 6, 0], 'the first rect light: its near plane and the last 2 tiles');
	assert.deepEqual([...slot(2).subarray(14, 16)], [-1, 0], 'the second: the budget is spent');
	assert.equal(backend.lastFrameUniforms![FRAME_LAYOUT.lightTable + 1], 9, "1 more tile than the budget: the light's back faces");
	const passes = backend.recordedPasses.slice(from).map((p) => p.label);
	assert.equal(passes.filter((l) => l === 'RectShadowPass').length, 2, 'both boxes are in the front view alone: it and its back faces, and no pass for the sides');
	scene.add(new SceneNode({ name: 'Beside', position: [6, 3, 0], attachment: { kind: 'mesh', geometry: box, material: matte, castShadow: true, receiveShadow: true } }));
	const again = backend.recordedPasses.length;
	renderer.render(scene, cam, 1);
	assert.equal(backend.recordedPasses.slice(again).filter((p) => p.label === 'RectShadowPass').length, 4, 'one beside the light adds that side, near and back');
	assert.deepEqual(tileOf(backend, 8).subarray(0, 16), tileOf(backend, 6).subarray(0, 16), 'the back faces, seen as the nearest surfaces are');
	const meta = tileOf(backend, 7).subarray(20, 24);
	assert.deepEqual([meta[0], meta[2], meta[3]].map((v) => Math.round(v! * 1e4) / 1e4), [0.0001, 0.05, 0.9], 'bias, 1 / far and darkness');
	// The front face's view-projection: straight down from the center, 45° off the axis at the edge, depth 0 at near and 1 at far.
	const m = tileOf(backend, 6).subarray(0, 16);
	const project = (p: readonly number[]) => {
		const c = [0, 1, 2, 3].map((r) => m[r]! * p[0]! + m[4 + r]! * p[1]! + m[8 + r]! * p[2]! + m[12 + r]!);
		return [c[0]! / c[3]!, c[1]! / c[3]!, c[2]! / c[3]!].map((v) => Math.round(v * 1e4) / 1e4 + 0);
	};
	assert.deepEqual(project([0, 3.5, 0]), [0, 0, 0]);
	assert.deepEqual(project([0, -16, 0]), [0, 0, 1]);
	assert.deepEqual(project([-1, 3, 0]), [1, 0, Math.round((20 / 19.5) * (1 - 0.5 / 1) * 1e4) / 1e4], 'X runs along the light\'s own X (lookAt-style, -X here)');

	const shaders = [...(backend as unknown as { _shaders: Map<number, ShaderDescriptor> })._shaders.values()].filter((sh) => sh.wgsl.includes('ltcEval'));
	assert.ok(shaders.some((sh) => sh.wgsl.includes('var shadowMap: texture_depth_2d') && !sh.wgsl.includes('rectShadow')), 'no shadow filter before it was installed');
	const shadowed = shaders.find((sh) => sh.wgsl.includes('fn rectShadow('))!;
	const unshadowed = shaders.find((sh) => !sh.wgsl.includes('shadowMap'))!;
	assert.match(shadowed.wgsl, /if \(any\(raL != vec3f\(0\.0\)\)\) \{ direct = direct \+ raL \* rectShadow\(ri, in\.worldPos, Ng, in\.clipPos\.xy\); \}/);
	assert.match(shadowed.wgsl, /fn rectShadow\(li: u32, p: vec3f, Ng: vec3f, px: vec2f\) -> f32/);
	assert.match(shadowed.wgsl, /textureLoad\(shadowMap, /, 'reads the blockers\' depths');
	assert.match(shadowed.glslFragment, /uniform sampler2D u_shadowDepth;/);
	assert.ok(shadowed.glslFragment.indexOf('float rectShadow(') < shadowed.glslFragment.indexOf('void main()'));
	assert.ok(!unshadowed.wgsl.includes('rectShadow') && !unshadowed.glslFragment.includes('u_shadowDepth'), 'receiveShadows: false');

	// VSM: the same filter as the other lights.
	useVSMShadows();
	renderer.shadowType = 'vsm';
	renderer.render(scene, cam, 1);
	const vsm = [...(backend as unknown as { _shaders: Map<number, ShaderDescriptor> })._shaders.values()].find((sh) => sh.wgsl.includes('ltcEval') && sh.wgsl.includes('var shadowMap: texture_2d<u32>'))!;
	assert.match(vsm.wgsl, /\* rectShadow\(ri, in\.worldPos, Ng\);/);
	assert.equal(backend.lastFrameUniforms![FRAME_LAYOUT.lightTable + 1], 8, 'and no back faces');
	assert.match(vsm.wgsl, /fn rectShadow\(li: u32, p: vec3f, Ng: vec3f\) -> f32/, 'its own lookup of the moments, over the 5 faces');
	effects.splice(installed);
});

test('Spot light cookies: opt-in warning, per-light texture indices, lookup bindings, shaders per model, with and without shadows, and Three.js import', async () => {
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 8], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	using metal = registerMaterial(scene, 'Metal', pbrMaterial({ metallic: 0, roughness: 0.5 }));
	using toon = registerMaterial(scene, 'Toon', toonMaterial());
	using flat = registerMaterial(scene, 'Flat', unlitMaterial());
	using gobo = uploadTexture(scene, renderer, 'Gobo', createCheckerTexture(16, 4));
	using slide = uploadTexture(scene, renderer, 'Slide', createCheckerTexture(8, 2));
	for (const [n, m, x] of [['A', metal, 0], ['B', toon, 2], ['C', flat, -2]] as const)
		scene.add(new SceneNode({ name: n, position: [x, 0, 0], attachment: { kind: 'mesh', geometry: box, material: m, castShadow: true, receiveShadow: true } }));
	const spot = (map: typeof gobo, castShadow = false): SpotLightAttachment => ({ kind: 'spot-light', color: [1, 1, 1], intensity: 5, castShadow, target: [0, 0, 0], angle: 0.5, map });
	scene.add(new SceneNode({ name: 'Sun', position: [0, 5, 0], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: false } }));
	const spots = [spot(gobo), spot(slide, true), spot(gobo)].map((a, i) => new SceneNode({ name: `S${i}`, position: [i - 1, 5, 0], attachment: a }));
	for (const n of spots) scene.add(n);

	const warnings: string[] = [];
	const warn = console.warn;
	console.warn = (m: string) => void warnings.push(m);
	try {
		renderer.render(scene, cam, 1);
		renderer.render(scene, cam, 1);
	} finally {
		console.warn = warn;
	}
	assert.deepEqual(warnings.filter((w) => w.includes('light maps')), ["ather3d: light maps need useLightCookies() from 'ather3d/shading'"], 'warned once');
	const shaders = () => [...(backend as unknown as { _shaders: Map<number, ShaderDescriptor> })._shaders.values()];
	assert.ok(!shaders().some((s) => s.wgsl.includes('fn cookie(')), 'no cookie code before the opt-in');

	useLightCookies();
	renderer.render(scene, cam, 1);
	// Slots: Sun 0, S0 1 (gobo: layer 0), S1 2 (slide: layer 1), S2 3 (gobo again).
	assert.deepEqual([0, 1, 2, 3].map((i) => lightsOf(backend)[i * 16 + 3]), [0, 2 + 1 / 1024, 2 + 2 / 1024, 2 + 1 / 1024], "a spot light's type carries its cookie's layer + 1, in 1024ths");
	const arr = backend.lookupTextures[1]!.descriptor;
	assert.deepEqual([arr.label, arr.width, arr.height, arr.layers, arr.format, arr.mipLevelCount], ['ather3d:cookies', 16, 16, 2, 'rgba8unorm-srgb', 5], 'both cookies, once each, as layers as big as the biggest, with every mip level');
	/** The passes a frame copies cookies with: into the array (its layer and level), and through the half-size levels. */
	const copies = (): Array<readonly [number, number]> => {
		const out: Array<readonly [number, number]> = [], begin = backend.beginPass;
		backend.beginPass = (d) => (d.colorTexture?.descriptor.layers && out.push([d.colorFace!, d.colorMip!]), begin.call(backend, d));
		renderer.render(scene, cam, 1);
		backend.beginPass = begin;
		return out;
	};
	assert.deepEqual(copies(), [], 'copied once');
	assert.equal(backend.lookupTextures[1]!.descriptor, arr, 'made again only when a cookie is new to it');
	backend.writeTexture(uploadedTexture(slide.value)!, slide.value.data, 8, 8);
	assert.deepEqual(copies(), [0, 1, 2, 3, 4].map((l) => [1, l]), 'a cookie written to is copied again, every level');
	backend.simulateDeviceLoss();
	await backend.recoverFromDeviceLoss();
	assert.equal(copies().length, 10, 'and all of them after a device loss, which empties the array');
	assert.equal(lightsOf(backend)[2 * 16 + 14], 0, 'the cookie light keeps its shadow tile');

	const pipelines = [...(backend as unknown as { _pipelines: Map<number, { label: string; lookupTextures?: number }> })._pipelines.values()];
	const pbr = shaders().find((s) => s.label.startsWith('pbr:') && s.wgsl.includes('fn cookie('))!;
	const toonS = shaders().find((s) => s.label.startsWith('toon:') && s.wgsl.includes('fn cookie('))!;
	assert.ok(pbr && toonS, 'lit models tint their lights');
	assert.ok(!shaders().some((s) => s.label.startsWith('unlit:') && s.wgsl.includes('cookie')), 'unlit draws are left alone');
	assert.match(pbr.wgsl, /let lightColor = lightTexel\(li \* 4u \+ 2u\)\.rgb \* cookie\(li, in\.worldPos, cookieDx, cookieDy\);/);
	assert.match(pbr.glslFragment, /vec3 lightColor = lightTexel\(li \* 4 \+ 2\)\.rgb \* cookie\(li, v_worldPos, cookieDx, cookieDy\);/);
	// The world-space derivatives are taken once, at the top of the shader: never inside the light loop.
	assert.match(pbr.wgsl, /vec4f \{\n  let cookieDx = dpdx\(in\.worldPos\);\n  let cookieDy = dpdy\(in\.worldPos\);/);
	assert.match(pbr.glslFragment, /void main\(\) \{\n  vec3 cookieDx = dFdx\(v_worldPos\);/);
	assert.ok(!/dpdx\(uv\)|dFdx\(uv\)/.test(pbr.wgsl + pbr.glslFragment));
	assert.match(pbr.wgsl, /@group\(2\) @binding\(6\) var cookies: texture_2d_array<f32>;\n@group\(2\) @binding\(7\) var cookieS: sampler;/);
	assert.match(pbr.glslFragment, /uniform highp sampler2DArray u_lut1;/);
	assert.ok(pbr.glslFragment.indexOf('vec3 cookie(') < pbr.glslFragment.indexOf('void main()'), 'GLSL: helper before main');
	assert.match(pbr.wgsl, /textureSampleGrad\(cookies, cookieS, uv, i32\(k\) - 1, gx, gy\)/);
	assert.match(pbr.glslFragment, /textureGrad\(u_lut1, vec3\(uv, k - 1\.0\), gx, gy\)/);
	assert.ok(pipelines.some((p) => p.label.startsWith('Pipeline:pbr|') && p.lookupTextures === 2), 'one lookup texture, the array');

	// Past the 4 cookies a frame could have before: 6 different ones, in 6 layers of the one array.
	const extra = [0, 1, 2, 3].map((i) => uploadTexture(scene, renderer, `C${i}`, createCheckerTexture(32, i + 1)));
	const more = extra.map((t, i) => new SceneNode({ name: `X${i}`, position: [i, 5, 2], attachment: spot(t) }));
	for (const n of more) scene.add(n);
	renderer.render(scene, cam, 1);
	const six = backend.lookupTextures[1]!.descriptor;
	assert.deepEqual([six.layers, six.width, six.mipLevelCount], [6, 32, 6]);
	assert.deepEqual(more.map((_, i) => Math.round((lightsOf(backend)[(4 + i) * 16 + 3]! - 2) * 1024)), [3, 4, 5, 6]);
	for (const n of more) scene.root.remove(n);
	for (const t of extra) t.release();
	assert.ok(pipelines.some((p) => p.label.startsWith('Pipeline:unlit|') && !p.lookupTextures));
	assert.ok(!pipelines.some((p) => p.label.startsWith('Caster') && p.lookupTextures), 'shadow casters bind none');

	// Without cookies in the frame, the shaders are the plain ones again.
	for (const n of spots) n.visible = false;
	renderer.render(scene, cam, 1);
	assert.equal(lightsOf(backend)[3], 0);

	// Three.js: a SpotLight's map, read with flipY the other way (Three.js projects it with v up).
	using target = new SceneGraph();
	const rows = new Uint8Array([1, 1, 1, 255, 2, 2, 2, 255]);
	const map = { image: { data: rows, width: 1, height: 2 }, flipY: true };
	const base = { position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, children: [] };
	const root = importThreeScene({ ...base, children: [{ ...base, type: 'SpotLight', name: 'L', map }, { ...base, type: 'SpotLight', name: 'M', map }] }, target);
	const a = root.children[0]!.attachment as SpotLightAttachment, b = root.children[1]!.attachment as SpotLightAttachment;
	assert.deepEqual([...a.map!.value.data as Uint8Array], [...rows], 'rows as they are, so the top row shows at the top');
	assert.equal(a.map, b.map, 'one texture for a shared cookie');
	assert.equal((importThreeLight({ ...base, type: 'SpotLight', map }) as SpotLightAttachment).map, undefined, 'a light alone has no textures to use');
});

test('Light cookies on directional and point lights, of any 2D texture and size', async () => {
	useLightCookies();
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 8], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const tex = (name: string, t: TextureData) => uploadTexture(scene, renderer, name, t);
	const block = tex('Block', { width: 8, height: 8, format: 'bc7-rgba-unorm-srgb', data: new Uint8Array(64) });
	const small = tex('Small', createCheckerTexture(4, 2));
	const cube = tex('Cube', { width: 1, height: 1, format: 'rgba8unorm', cube: true, data: new Uint8Array(24) });
	const color: Vec3 = [1, 1, 1];
	const light = (name: string, attachment: NonNullable<SceneNode['attachment']>, quaternion: [number, number, number, number] = [0, 0, 0, 1]): void => void scene.add(new SceneNode({ name, position: [0, 5, 0], quaternion, attachment }));
	light('Sun', { kind: 'directional-light', color, intensity: 1, castShadow: false, map: block, mapExtent: 4 });
	light('Sun2', { kind: 'directional-light', color, intensity: 1, castShadow: false, map: small, shadow: { extent: 5 } });
	light('Bulb', { kind: 'point-light', color, intensity: 1, map: small });
	light('Turned', { kind: 'point-light', color, intensity: 1, map: small }, quatFromAxisAngle([0, 0, 0, 1], [0, 1, 0], Math.PI / 2));
	light('Tipped', { kind: 'point-light', color, intensity: 1, map: small }, quatFromAxisAngle([0, 0, 0, 1], [0, 0, 1], Math.PI / 2));
	light('Bad', { kind: 'point-light', color, intensity: 1, map: cube });
	const warnings: string[] = [];
	const warn = console.warn;
	console.warn = (m: string) => void warnings.push(m);
	try {
		renderer.render(scene, cam, 1);
		renderer.render(scene, cam, 1);
	} finally {
		console.warn = warn;
	}
	assert.deepEqual(warnings, ['ather3d: a light map must be a 2D texture; drawing that light without it'], 'warned once');
	const slot = (i: number) => lightsOf(backend).subarray(i * 16, i * 16 + 16);
	assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => slot(i)[3]), [1 / 1024, 2 / 1024, 1 + 2 / 1024, 1 + 2 / 1024, 1 + 2 / 1024, 1], 'each type with its layer');
	assert.ok(Math.abs(slot(0)[12]! - 0.125) < 1e-6 && Math.abs(slot(1)[12]! - 0.1) < 1e-6, 'copies to a unit: from mapExtent, or the shadow box');
	const near = (got: ArrayLike<number>, want: number[]) => assert.ok(want.every((v, i) => Math.abs(got[i]! - v) < 1e-5), `${Array.from(got)} is ${want}`);
	near(slot(2).subarray(4, 7), [0, 1, 0]);
	near([slot(2)[12]!], [0.5]);
	near([slot(3)[12]!], [0.75]);
	near(slot(4).subarray(4, 7), [-1, 0, 0]);
	const array = () => backend.lookupTextures[1]!.descriptor;
	assert.deepEqual([array().width, array().layers], [16, 2]);

	// As big as the biggest, up to the device's largest texture, and smaller when they would take over 256 MB in all.
	const big = tex('Big', { width: 4096, height: 2, format: 'rgba8unorm', data: new Uint8Array(4096 * 8) });
	light('Slide', { kind: 'spot-light', color, intensity: 1, castShadow: false, map: big });
	renderer.render(scene, cam, 1);
	assert.deepEqual([array().width, array().layers], [4096, 3]);
	light('Slide2', { kind: 'spot-light', color, intensity: 1, castShadow: false, map: tex('Fourth', createCheckerTexture(8, 2)) });
	renderer.render(scene, cam, 1);
	assert.deepEqual([array().width, array().layers], [2048, 4]);
	(backend as { maxTextureSize: number }).maxTextureSize = 1024;
	renderer.render(scene, cam, 1);
	assert.equal(array().width, 1024);

	// The lights keep their textures: released by their owner, they last until the lights are gone.
	small.release();
	assert.ok(uploadedTexture(small.value), 'a point light keeps its cookie');
});

test('Rect area lights with a range: their reach in the light table and in the clusters, whichever was installed first', async () => {
	const installed = effects.slice();
	try {
		effects.length = 0;
		useClusteredLighting({ minLights: 1, compute: false });
		await useRectAreaLights();
		const backend = new HeadlessMockBackend();
		using renderer = new Renderer({ backend });
		await renderer.init();
		using scene = new SceneGraph();
		const cam = new SceneNode({ name: 'Cam', position: [0, 0, 12], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
		scene.add(cam);
		using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
		using matte = registerMaterial(scene, 'Matte', lambertMaterial({ baseColor: [1, 1, 1, 1] }));
		scene.add(new SceneNode({ name: 'A', attachment: { kind: 'mesh', geometry: box, material: matte, castShadow: false, receiveShadow: false } }));
		const rect = (x: number, range?: number) => scene.add(new SceneNode({ name: 'R', position: [x, 0, 0], attachment: { kind: 'rect-area-light', color: [1, 1, 1], intensity: 1, width: 0.6, height: 0.8, ...(range ? { range } : {}) } }));
		scene.add(new SceneNode({ name: 'P', position: [-3, 0, 0], attachment: { kind: 'point-light', color: [1, 1, 1], intensity: 1, range: 1 } }));
		rect(3, 1);
		rect(0);
		renderer.render(scene, cam, 1);
		const t = lightsOf(backend), fu = backend.lastFrameUniforms!;
		assert.deepEqual([1, 2].map((i) => [t[i * 16 + 3], t[i * 16 + 15]]), [[1.5, 1], [0, 0]], 'reach from the center, and range');
		const c = fu[FRAME_LAYOUT.lightTable + 2]! * 4;
		assert.ok(c > 0, 'one light and two rect lights make a grid');
		const cells = 16 * 9 * 24 + 1, lists = Array.from({ length: cells }, (_, k) => [...t.subarray(c + t[c + 24 + k * 2]!, c + t[c + 24 + k * 2]! + t[c + 25 + k * 2]!)].join());
		assert.deepEqual([...new Set(lists)].sort(), ['0,2', '1,2', '2'], 'the light without a range is in every cell, the others in theirs only, in order');
		const lit = [...(backend as unknown as { _shaders: Map<number, ShaderDescriptor> })._shaders.values()].find((s) => s.wgsl.includes('ltcEval'))!;
		assert.match(lit.wgsl, /if \(li >= u32\(frame\.lightCount\)\) \{ break; \}/);
		assert.match(lit.wgsl, /for \(; lk < cl\.y; lk = lk \+ 1u\) \{\n    let ri = /, 'the rect lights go on where the light loop stopped');
		assert.match(lit.glslFragment, /for \(; lk < cl\.y; lk\+\+\) \{\n    int ri = /);
	} finally {
		useClusteredLighting({ minLights: 8, compute: true });
		effects.splice(0, effects.length, ...installed);
	}
});

test('Fog, clipping planes, and selectable tone mapping: opt-in warnings, WGSL/GLSL codegen, uniform packing, and Three.js interop', async () => {
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	renderer.toneMapping = 'agx';
	renderer.toneMappingExposure = 1.5;
	renderer.clippingPlanes = [[1, 0, 0, 0]];
	await renderer.init();
	using scene = new SceneGraph();
	scene.fog = { kind: 'linear', color: [0.2, 0.3, 0.4], near: 5, far: 25 };
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 8], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const mat = registerMaterial(scene, 'Clipped', pbrMaterial({
		clippingPlanes: [[0, 1, 0, 0.5], [0, 0, 1, -0.2]],
		clipIntersection: true,
		clipShadows: true,
	}));
	scene.add(new SceneNode({ name: 'B', attachment: { kind: 'mesh', geometry: box, material: mat, castShadow: true, receiveShadow: true } }));
	scene.add(new SceneNode({ name: 'Sun', position: [0, 10, 5], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 2, castShadow: true } }));

	// Before opt-in hooks: warns once each and renders safely. First a material's toneMapped: false alone.
	const warn = console.warn;
	const warnings: string[] = [];
	console.warn = (m: string) => void warnings.push(m);
	try {
		using plainScene = new SceneGraph();
		using raw = registerMaterial(plainScene, 'Raw', unlitMaterial({ toneMapped: false }));
		using plain = new Renderer({ backend: new HeadlessMockBackend() });
		await plain.init();
		using plainBox = uploadGeometry(plainScene, plain, 'Box', createBoxGeometry(1));
		const plainCam = new SceneNode({ name: 'Cam2', position: [0, 0, 8], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
		plainScene.add(plainCam);
		plainScene.add(new SceneNode({ name: 'R', attachment: { kind: 'mesh', geometry: plainBox, material: raw, castShadow: false, receiveShadow: false } }));
		plain.render(plainScene, plainCam, 1);
		assert.deepEqual(warnings, ["ather3d: tone mapping options need useToneMapping() from 'ather3d/shading'"], 'toneMapped: false without useToneMapping()');
		warnings.length = 0;
		renderer.render(scene, cam, 1);
		renderer.render(scene, cam, 1);
	} finally {
		console.warn = warn;
	}
	assert.equal(warnings.length, 2, 'one warning each for fog and clipping planes (tone mapping has warned)');
	assert.ok(warnings.some((w) => w.includes('useFog()')));
	assert.ok(warnings.some((w) => w.includes('useClippingPlanes()')));

	// Enable all three opt-in hooks.
	useFog();
	useClippingPlanes();
	useToneMapping();
	renderer.render(scene, cam, 1);

	const fu = backend.lastFrameUniforms!;
	const fx = FRAME_LAYOUT.effects;
	assert.deepEqual([...fu.subarray(fx, fx + 8)].map((v) => Math.round(v * 10) / 10), [0.2, 0.3, 0.4, 1, 5, 25, 0, 1.5], 'fog color and mode, near, far, density, exposure');
	assert.deepEqual([...fu.subarray(fx + 8, fx + 12)], [1, 0, 0, 0]);
	assert.equal(fu[fx + 32], 1, 'one global plane');

	// Local clipping planes pack right after u_uvTransforms (at offset MATERIAL_UNIFORM_FLOATS).
	const mu = backend.lastMaterialUniforms!;
	assert.equal(mu.length, MATERIAL_UNIFORM_FLOATS + 8, '2 local clipping planes = 8 floats');
	assert.deepEqual([...mu.subarray(MATERIAL_UNIFORM_FLOATS, MATERIAL_UNIFORM_FLOATS + 4)], [0, 1, 0, 0.5]);

	const shaders = [...(backend as unknown as { _shaders: Map<number, ShaderDescriptor> })._shaders.values()];
	const mainShader = shaders.find((s) => s.wgsl.includes('smoothstep(frame.fx[1].x, frame.fx[1].y, fogD)'))!;
	assert.ok(mainShader, 'linear fog ramps by smoothstep, as Three.js does, over the distance to the camera');
	assert.match(mainShader.wgsl, /fx: array<vec4f, 9>/);
	assert.match(mainShader.wgsl, /dot\(in\.worldPos, frame\.fx\[2u \+ ci\]\.xyz\)/);
	assert.match(mainShader.wgsl, /mat\.u_localClipPlanes\[li\]/);
	assert.match(mainShader.wgsl, /kept = true/, 'clipIntersection: kept unless every plane clips');
	assert.match(mainShader.wgsl, /0\.8566272/, 'AgX inset matrix (Three.js r188) emitted in WGSL');
	assert.match(mainShader.glslFragment, /smoothstep\(u_fx\[1\]\.x, u_fx\[1\]\.y, fogD\)/);
	assert.match(mainShader.glslFragment, /uniform vec4 u_uvTransforms\[2\];/, 'GLSL: the local planes in the array the backend uploads');
	assert.match(mainShader.glslFragment, /u_uvTransforms\[0 \+ li\]/);
	assert.match(mainShader.glslFragment, /0\.8566272/, 'AgX inset matrix (Three.js r188) emitted in GLSL');

	// Shadows: clipShadows clips them with the material's planes; the renderer's planes never do (as in Three.js).
	const casterShader = shaders.find((s) => s.label.startsWith('caster:') && s.wgsl.includes('u_localClipPlanes'))!;
	assert.ok(casterShader, 'clipShadows emits clipping into shadow caster shader');
	assert.ok(!casterShader.wgsl.includes('frame.fx'));
	// clipCaps: a capped material draws both faces; its inside faces past a plane shade as the lid, with its depth.
	using capped = registerMaterial(scene, 'Capped', pbrMaterial({ clippingPlanes: [[0, -1, 0, 1]], clipCaps: true }));
	scene.add(new SceneNode({ name: 'Capped', attachment: { kind: 'mesh', geometry: box, material: capped, castShadow: false, receiveShadow: false } }));
	renderer.render(scene, cam, 1);
	const capShaders = [...(backend as unknown as { _shaders: Map<number, ShaderDescriptor> })._shaders.values()].filter((s) => s.wgsl.includes('capShade'));
	assert.equal(capShaders.length, 1, 'one capped shader');
	assert.match(capShaders[0]!.wgsl, /@builtin\(frag_depth\) depth: f32/);
	assert.match(capShaders[0]!.wgsl, /let Ng = select\(normalize\(in\.normal\) \* fd, normalize\(capN\), isCap\);/);
	assert.ok(!capShaders[0]!.wgsl.slice(capShaders[0]!.wgsl.indexOf('/*caps*/')).includes('in.worldPos'), 'shaded at the lid point');
	assert.match(capShaders[0]!.glslFragment, /gl_FragDepth = gl_FragCoord\.z/);
	assert.match(capShaders[0]!.glslFragment, /uniform mat4 u_viewProj;/);
	assert.ok(!mainShader.wgsl.includes('capShade'), 'uncapped materials pay nothing');
	// The Khronos PBR Neutral curve compresses from 0.8 - 0.04.
	const neutral = compileToGLSL300({ ...createStandardPBRMaterial(), toneMapping: 'neutral' }).fragment;
	assert.match(neutral, /if \(p >= 0\.76\)/);
	assert.match(neutral, /1\.0 - 0\.0576 \/ \(p - 0\.52\)/); // 0.24² and 0.76 - 0.24
	assert.match(compileToWGSL({ ...createStandardPBRMaterial(), toneMapping: 'neutral' }), /var o: f32 = 0\.04;\n  if \(m < 0\.08\) \{ o = m - 6\.25 \* m \* m; \}/);

	// Verify all 8 tone mapping modes compile cleanly to both WGSL and GLSL.
	for (const tm of ['none', 'linear', 'reinhard', 'cineon', 'aces', 'aces-filmic', 'agx', 'neutral'] as ToneMapping[]) {
		const g = { ...createStandardPBRMaterial(), toneMapping: tm };
		assert.match(compileToWGSL(g), /fn acesToneMap/);
		assert.match(compileToGLSL300(g).fragment, /vec3 acesToneMap/);
	}

	// Exp2 fog + material.fog: false + material.toneMapped: false + Three.js interop.
	const threeScene = new SceneGraph();
	const imported = importThreeScene(
		{
			name: 'FogScene',
			...xform(),
			fog: { isFogExp2: true, color: { r: 0.5, g: 0.6, b: 0.7 }, density: 0.05 },
			children: [
				{
					name: 'M',
					...xform(),
					children: [],
					geometry: boxLikeGeometry(1),
					material: {
						type: 'MeshStandardMaterial',
						fog: false,
						toneMapped: false,
						clippingPlanes: [{ normal: { x: 0, y: 1, z: 0 }, constant: 1 }],
						clipIntersection: true,
						clipShadows: true,
					},
				},
			],
		},
		threeScene,
	);
	assert.deepEqual(threeScene.fog, { kind: 'exp2', color: [0.5, 0.6, 0.7], density: 0.05 });
	const impMat = (imported.children[0]!.attachment as { material: { value: MaterialData } }).material.value;
	assert.equal(impMat.fog, false);
	assert.equal(impMat.toneMapped, false);
	assert.deepEqual(impMat.clippingPlanes, [[0, 1, 0, 1]]);
	assert.equal(impMat.clipIntersection, true);
	assert.equal(impMat.clipShadows, true);
	// Three.js applies a material's planes only with renderer.localClippingEnabled: localClipping: false matches that.
	assert.equal(importThreeMaterial({ type: 'MeshStandardMaterial', clippingPlanes: [{ normal: { x: 0, y: 1, z: 0 }, constant: 1 }] }, { localClipping: false }).clippingPlanes, undefined);
	// The Three.js renderer's tone mapping (AgX = 6), exposure and planes.
	using other = new Renderer({ backend: new HeadlessMockBackend() });
	importThreeRendererSettings({ toneMapping: 6, toneMappingExposure: 0.8, clippingPlanes: [{ normal: { x: 0, y: 0, z: -1 }, constant: 2 }] }, other);
	assert.deepEqual([other.toneMapping, other.toneMappingExposure, other.clippingPlanes], ['agx', 0.8, [[0, 0, -1, 2]]]);
	importThreeRendererSettings({ toneMapping: 4 }, other);
	assert.equal(other.toneMapping, 'aces-filmic', "Three.js's ACESFilmicToneMapping is the same curve, not ather3d's 'aces'");
	mat.release();
	threeScene.dispose();
});

test('RenderTarget and PostProcessor (bloom, FXAA, vignette, colorGrade, toneMap, custom shaderPass): resize and 0-byte disposal', async () => {
	const backend = new HeadlessMockBackend();
	const renderer = new Renderer({ backend });
	await renderer.init();
	const scene = new SceneGraph();
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const mat = registerMaterial(scene, 'M', unlitMaterial({ baseColor: [2, 0.5, 0.2, 1] }));
	scene.add(new SceneNode({ name: 'Box', attachment: { kind: 'mesh', geometry: box, material: mat, castShadow: false, receiveShadow: false } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);

	// 1. Standalone RenderTarget (render-to-texture)
	const rt = createRenderTarget(scene, renderer, { width: 128, height: 64, format: 'rgba8unorm' });
	assert.equal(rt.width, 128);
	assert.equal(rt.height, 64);
	assert.equal(rt.format, 'rgba8unorm');
	const stats = renderToTarget(renderer, scene, cam, rt);
	assert.equal(stats.drawCalls, 1);
	// 8-bit targets are sRGB textures holding tone-mapped linear color, so materials sample them as color textures.
	assert.equal(rt.texture.value.format, 'rgba8unorm-srgb');
	const targetShader = [...(backend as unknown as { _shaders: Map<number, ShaderDescriptor> })._shaders.values()].find((d) => d.label.includes('hdrsrgb'))!;
	assert.match(targetShader.wgsl, /return vec4f\(acesToneMap\(hdr\), albedo\.a\)/, 'tone-mapped, no gamma');
	// Bind rt.texture onto a material and draw to screen.
	const screenMat = registerMaterial(scene, 'TV', unlitMaterial({ baseColorTexture: rt.texture }));
	const tvNode = new SceneNode({ name: 'TV', position: [2, 0, 0], attachment: { kind: 'mesh', geometry: box, material: screenMat, castShadow: false, receiveShadow: false } });
	scene.add(tvNode);
	assert.equal(renderer.render(scene, cam, 1).drawCalls, 2);
	const handle = rt.texture;
	const before = rt.gpuTexture;
	rt.resize(256, 128);
	assert.equal(rt.width, 256);
	assert.equal(rt.height, 128);
	assert.equal(rt.texture, handle, 'the same handle, so materials using it keep working');
	assert.ok(rt.gpuTexture !== before);
	assert.deepEqual([handle.value.width, handle.value.height], [256, 128]);
	type TexRef = typeof before;
	const bound: TexRef[] = [];
	const setMat = backend.setMaterialUniforms.bind(backend);
	backend.setMaterialUniforms = (d, ...t) => (bound.push(...t.filter((x): x is TexRef => !!x)), setMat(d, ...t));
	renderer.render(scene, cam, 1);
	assert.ok(bound.includes(rt.gpuTexture) && !bound.includes(before), 'the material samples the resized texture');
	backend.setMaterialUniforms = setMat;
	scene.root.remove(tvNode);
	screenMat.release();
	rt.dispose();

	// 2. HDR PostProcessor with every built-in pass + custom pass
	backend.clearRecordedPasses();
	const post = new PostProcessor(renderer, { width: 128, height: 128, hdr: true, toneMapping: 'neutral', exposure: 1.2 });
	const bloom = bloomPass({ threshold: 0.8, strength: 0.7, radius: 2 });
	const grade = colorGradePass({ brightness: 0.05, contrast: 1.1, saturation: 1.2, tint: [1, 0.95, 0.9] });
	const vig = vignettePass({ offset: 1.1, darkness: 0.8 });
	const custom = shaderPass({
		key: 'invert',
		wgslBody: `  let c = textureSample(baseColorTex, baseColorSampler, uv); return vec4f(vec3f(1.0) - c.rgb, c.a);`,
		glslBody: `  vec4 c = texture(u_baseColorTex, uv); fragColor = vec4(vec3(1.0) - c.rgb, c.a);`,
	});
	const tm = toneMapPass({ toneMapping: 'agx', exposure: 1.1 });
	const fxaa = fxaaPass();
	post.addPass(bloom).addPass(grade).addPass(vig).addPass(custom).addPass(tm).addPass(fxaa);
	post.render(scene, cam);
	const labels = backend.recordedPasses.map((p) => p.label);
	assert.ok(labels.includes('RenderTargetPass'), 'renders scene into HDR target');
	assert.ok(labels.includes('Post:bloom:down') && labels.includes('Post:bloom:blur') && labels.includes('Post:bloom:add') && labels.includes('Post:bloom:composite'));
	assert.ok(labels.includes('Post:colorGrade') && labels.includes('Post:vignette') && labels.includes('Post:invert') && labels.includes('Post:tonemap:agx') && labels.includes('Post:fxaa'));

	post.resize(256, 256);
	assert.equal(post.width, 256);
	assert.equal(post.removePass(custom), true);
	post.dispose();
	box.release();
	mat.release();
	scene.dispose();
	renderer.dispose();
	assert.equal(backend.allocatedBytes, 0, 'RenderTarget and PostProcessor release all GPU memory to 0 bytes');
});

test('Post-processing shaders: one source for both languages', () => {
	assert.equal(
		toWGSL('float f(vec2 uv, vec3 p) {\n  vec3 c = vec3(float(1), params[0].xy);\n  float a;\n  for (int i = -4; i <= 4; i++) { a += float(i); }\n  return a;\n}'),
		'fn f(uv: vec2f, p: vec3f) -> f32 {\n  var c: vec3f = vec3f(f32(1), mat.params[0].xy);\n  var a: f32;\n  for (var i: i32 = -4; i <= 4; i++) { a += f32(i); }\n  return a;\n}',
	);
	assert.equal(toWGSL('vec4 run(vec2 uv) {\n  return mat4(params[0], params[1], params[2], params[3]) * tex0(uv);\n}'), 'fn run(uv: vec2f) -> vec4f {\n  return mat4x4f(mat.params[0], mat.params[1], mat.params[2], mat.params[3]) * tex0(uv);\n}');
});

test('Post-processing passes that read depth and motion: shared textures, history, jitter and 0-byte disposal', async () => {
	for (const kind of ['float', '8-bit', 'no float targets'] as const) {
		const backend = new HeadlessMockBackend();
		const float = kind !== 'no float targets';
		if (!float) Object.assign(backend, { floatRenderTargets: false });
		const renderer = new Renderer({ backend });
		await renderer.init();
		const scene = new SceneGraph();
		const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
		const mat = registerMaterial(scene, 'M', pbrMaterial({ roughness: 0.2 }));
		const node = new SceneNode({ name: 'Box', attachment: { kind: 'mesh', geometry: box, material: mat, castShadow: false, receiveShadow: false } });
		scene.add(node);
		const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
		scene.add(cam);
		const post = new PostProcessor(renderer, { width: 64, height: 32, hdr: kind === 'float' });
		const frames: number[] = [], drawn: string[] = [];
		const probe = { name: 'probe', enabled: true, execute: (ctx: PostPassContext) => {
			frames.push(ctx.frame);
			drawn.push([...ctx.renderer._proj].join());
			assert.equal(ctx.texture('mine', 0.5), ctx.texture('mine'), 'one texture a name');
			assert.ok(ctx.depth);
			drawDepthQuad(ctx, { key: 'probe', inputs: [ctx.input, ctx.texture('mine')], code: 'vec4 run(vec2 uv) {\n  return tex0(uv) + tex1(uv) * depthAt(uv);\n}' });
		} };
		const outline = outlinePass({ nodes: [node], hiddenColor: null });
		post.addPass(ssaoPass()).addPass(ssrPass()).addPass(taaPass()).addPass(motionBlurPass()).addPass(depthOfFieldPass()).addPass(probe).addPass(toneMapPass()).addPass(smaaPass()).addPass(outline);
		const labels = (): string[] => {
			backend.clearRecordedPasses();
			post.render(scene, cam);
			return backend.recordedPasses.map((p) => p.label);
		};
		const count = (l: string[], name: string): number => l.filter((x) => x === name).length;
		const first = labels();
		for (const l of ['Post:ssao:16', 'Post:ssao:apply', 'Post:taa', 'Post:motionBlur:16', 'Post:dof:64', 'Post:probe', 'Post:smaa:blend', 'Post:outline:all', 'Post:outline:seen', 'Post:outline']) assert.equal(count(first, l), 1, l);
		assert.equal(count(first, 'Post:velocity'), float ? 1 : 0, 'temporal antialiasing and motion blur share it, and it needs float targets');
		assert.equal(count(first, 'Post:ssr:surfaces'), float ? 1 : 0);
		assert.equal(count(first, float ? 'Post:ssr:40' : 'Post:copy'), float ? 1 : 2, 'without float targets, it passes the picture on');
		labels();
		assert.deepEqual(frames, [0, 1]);
		assert.ok(drawn[0] !== drawn[1], 'another jitter each frame');
		const bytes = backend.allocatedBytes;
		labels();
		assert.equal(backend.allocatedBytes, bytes, 'nothing new a frame');
		post.resize(128, 64);
		post.resize(64, 32);
		labels();
		assert.equal(frames.at(-1), 0, 'a new size starts the history afresh');
		assert.equal(backend.allocatedBytes, bytes);
		post.removePass(outline);
		assert.equal(count(labels(), 'Post:outline'), 0);
		assert.ok(backend.allocatedBytes < bytes, 'a removed pass frees its textures');
		post.dispose();
		box.release();
		mat.release();
		scene.dispose();
		renderer.dispose();
		assert.equal(backend.allocatedBytes, 0);
	}
});

test('Motion of vertices and instances: last frame\'s are kept, replaced ones freed, 0-byte disposal', async () => {
	useMeshDeformation();
	const backend = new HeadlessMockBackend();
	const renderer = new Renderer({ backend });
	await renderer.init();
	const scene = new SceneGraph();
	const plain = createBoxGeometry(1), n = plain.positions.length;
	const box = uploadGeometry(scene, renderer, 'Box', plain);
	const soft = uploadGeometry(scene, renderer, 'Soft', { ...createBoxGeometry(1), morphTargets: [{ name: 'Up', positions: new Float32Array(n).fill(0.1) }] });
	const mat = registerMaterial(scene, 'M', pbrMaterial({}));
	const at = (x: number): Float32Array => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]);
	const many = { kind: 'mesh' as const, geometry: box, material: mat, instances: at(0), castShadow: false, receiveShadow: false };
	const morphed = { kind: 'mesh' as const, geometry: soft, material: mat, morphWeights: new Float32Array([0]), castShadow: false, receiveShadow: false };
	scene.add(new SceneNode({ name: 'Many', attachment: many }));
	const node = new SceneNode({ name: 'Soft', attachment: morphed });
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(node);
	scene.add(cam);
	const post = new PostProcessor(renderer, { width: 32, height: 32, hdr: true });
	post.addPass(motionBlurPass());
	const frame = (i: number): void => {
		many.instances = at(i / 10);
		morphed.morphWeights[0] = i % 2;
		post.render(scene, cam);
	};
	frame(0);
	// The code for them loads on demand.
	for (let i = 0; i < 50 && !renderer._deformedBuffers.get(node)!.previous; i++) {
		await new Promise((r) => setTimeout(r, 2));
		frame(i);
	}
	const seen = renderer._deformedBuffers.get(node)!, now = seen.vertexBuffer, before = seen.previous![0];
	assert.ok(now !== before);
	frame(1);
	assert.equal(seen.vertexBuffer, before, 'the two buffers take turns');
	assert.equal(seen.previous![0], now);
	for (let i = 0; i < 15; i++) frame(i);
	const bytes = backend.allocatedBytes;
	for (let i = 0; i < 30; i++) frame(i);
	assert.equal(backend.allocatedBytes, bytes, 'replaced instance arrays are freed');
	post.dispose();
	for (const r of [box, soft, mat]) r.release();
	scene.dispose();
	renderer.dispose();
	assert.equal(backend.allocatedBytes, 0);
});

test('Reflections and the environment: drawn again only where the scene has one, 0-byte disposal', async () => {
	await useExtraMaps();
	const backend = new HeadlessMockBackend();
	const renderer = new Renderer({ backend });
	await renderer.init();
	const scene = new SceneGraph();
	const box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	const sky = uploadTexture(scene, renderer, 'Sky', { width: 2, height: 1, format: 'rgba8unorm-srgb', data: new Uint8Array(8).fill(255) });
	const smooth = registerMaterial(scene, 'Smooth', pbrMaterial({ roughness: 0.1 })), rough = registerMaterial(scene, 'Rough', pbrMaterial({ roughness: 1 }));
	for (const material of [smooth, rough]) scene.add(new SceneNode({ attachment: { kind: 'mesh', geometry: box, material, castShadow: false, receiveShadow: false } }));
	const cam = new SceneNode({ name: 'Cam', position: [0, 0, 5], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(cam);
	const post = new PostProcessor(renderer, { width: 32, height: 32, hdr: true });
	post.addPass(taaPass()).addPass(ssrPass());
	const passes = (): number => {
		backend.clearRecordedPasses();
		post.render(scene, cam);
		return backend.recordedPasses.filter((p) => p.label === 'Post:ssr:environment').length;
	};
	const load = async (): Promise<number> => {
		for (let i = 0; i < 50 && !passes(); i++) await new Promise((r) => setTimeout(r, 2));
		return passes();
	};
	assert.equal(await load(), 0, 'no environment, no draw');
	scene.environment = sky;
	assert.equal(await load(), 1);
	const jittered = [...renderer._proj];
	passes();
	assert.ok(jittered.join() !== [...renderer._proj].join(), 'it keeps the frame\'s own jitter');
	assert.equal(renderer._target, undefined);
	const bytes = backend.allocatedBytes;
	passes();
	assert.equal(backend.allocatedBytes, bytes);
	scene.environment = null;
	assert.equal(passes(), 0);
	post.dispose();
	for (const r of [box, sky, smooth, rough]) r.release();
	scene.dispose();
	renderer.dispose();
	assert.equal(backend.allocatedBytes, 0);
});

test('WebXRManager: asymmetric projection conversion, stereo multi-view renderXR, controller poses, and session lifecycle', async () => {
	// 1. Verify OpenGL [-1, 1] -> WebGPU [0, 1] and reverse-Z [1, 0] projection conversion on asymmetric stereo frustum.
	const glProj = new Float32Array([
		1.2, 0, 0, 0,
		0, 1.5, 0, 0,
		0.15, -0.05, -(100 + 0.1) / (100 - 0.1), -1,
		0, 0, -(2 * 100 * 0.1) / (100 - 0.1), 0,
	]);
	const std = xrProjectionToClipSpace(createMat4(), glProj, false);
	const rev = xrProjectionToClipSpace(createMat4(), glProj, true);
	// Near point (0, 0, -0.1, 1) -> z_ndc = 0 (std) and 1 (rev); Far point (0, 0, -100, 1) -> z_ndc = 1 (std) and 0 (rev).
	const projectZ = (m: Float32Array, z: number) => (m[10]! * z + m[14]!) / (m[11]! * z + m[15]!);
	assert.ok(Math.abs(projectZ(std, -0.1) - 0) < 1e-5 && Math.abs(projectZ(std, -100) - 1) < 1e-5);
	assert.ok(Math.abs(projectZ(rev, -0.1) - 1) < 1e-5 && Math.abs(projectZ(rev, -100) - 0) < 1e-5);
	assert.ok(Math.abs(std[8]! - 0.15) < 1e-6, 'asymmetric horizontal shift preserved');
	// A WebGPU session's [0, 1] projection: kept as is, or flipped for reverse-Z.
	const zoProj = Float32Array.from(glProj);
	zoProj[10] = -100 / (100 - 0.1);
	zoProj[14] = -(100 * 0.1) / (100 - 0.1);
	const zoStd = xrProjectionToClipSpace(createMat4(), zoProj, false, true);
	const zoRev = xrProjectionToClipSpace(createMat4(), zoProj, true, true);
	assert.ok(Math.abs(projectZ(zoStd, -0.1)) < 1e-5 && Math.abs(projectZ(zoStd, -100) - 1) < 1e-5, '[0, 1] projection kept');
	assert.ok(Math.abs(projectZ(zoRev, -0.1) - 1) < 1e-5 && Math.abs(projectZ(zoRev, -100)) < 1e-5, '[0, 1] projection to reverse-Z');

	// 2. Stereo 2-eye XR render + controller tracking + events
	const backend = new HeadlessMockBackend();
	const passDescs: Array<{ label: string; viewport?: readonly [number, number, number, number]; clearDepth?: boolean }> = [];
	const origBegin = backend.beginPass.bind(backend);
	backend.beginPass = (d) => {
		passDescs.push({ label: d.label, ...(d.viewport ? { viewport: d.viewport } : {}), ...(d.clearDepth !== undefined ? { clearDepth: d.clearDepth } : {}) });
		origBegin(d);
	};
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	using mat = registerMaterial(scene, 'M', unlitMaterial({ baseColor: [0.3, 0.8, 0.5, 1] }));
	scene.add(new SceneNode({ name: 'Cube', position: [0, 0, -3], attachment: { kind: 'mesh', geometry: box, material: mat, castShadow: true, receiveShadow: false } }));
	scene.add(new SceneNode({ name: 'Sun', position: [0, 10, 0], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: true } }));

	const listeners = new Map<string, (e: unknown) => void>();
	let ended = false;
	const mockSession: XRSessionLike = {
		inputSources: [{ handedness: 'right', targetRayMode: 'tracked-pointer', targetRaySpace: 'rayR', gripSpace: 'gripR' }],
		requestReferenceSpace: async () => ({ id: 'local-floor' }),
		requestAnimationFrame: () => 1,
		addEventListener: (t, fn) => void listeners.set(t, fn),
		removeEventListener: (t) => void listeners.delete(t),
		end: async () => { ended = true; },
	};
	const mockXR = {
		isSessionSupported: async (m: string) => m === 'immersive-vr',
		requestSession: async () => mockSession,
	};

	// WebGPU without the WebXR/WebGPU binding (XRGPUBinding): no support, and a session is ended and refused.
	const gpuLike = new HeadlessMockBackend();
	Object.defineProperty(gpuLike, 'kind', { value: 'webgpu' });
	using gpuXR = new WebXRManager(new Renderer({ backend: gpuLike }));
	assert.equal(await gpuXR.isSupported('immersive-vr', mockXR), false);
	await assert.rejects(() => gpuXR.attachSession(mockSession), /no WebXR\/WebGPU binding/);
	assert.equal(ended, true);
	ended = false;
	// With one: supported, and the session asks for the 'webgpu' feature and gets a projection layer in the canvas format.
	const g = globalThis as { XRGPUBinding?: unknown };
	g.XRGPUBinding = class {};
	try {
		assert.equal(await gpuXR.isSupported('immersive-vr', mockXR), true);
	} finally {
		delete g.XRGPUBinding;
	}
	let asked: string[] | undefined, layerInit: unknown, layers: unknown;
	const gpuSession = { ...mockSession, updateRenderState: (st: { layers?: unknown[] }) => void (layers = st.layers) };
	const gpuLayer = {};
	await gpuXR.enterSession('immersive-vr', { gpuBinding: { createProjectionLayer: (init) => ((layerInit = init), gpuLayer), getViewSubImage: () => { throw new Error('unused'); } } }, {
		isSessionSupported: async () => true,
		requestSession: async (_m, init) => ((asked = init?.requiredFeatures), gpuSession),
	});
	assert.deepEqual(asked, ['webgpu']);
	assert.deepEqual(layerInit, { colorFormat: 'bgra8unorm', depthStencilFormat: 'depth32float' });
	assert.deepEqual(layers, [gpuLayer]);
	await gpuXR.exitSession();
	ended = false;

	using xr = new WebXRManager(renderer);
	assert.equal(await xr.isSupported('immersive-vr', mockXR), true);
	assert.equal(await xr.isSupported('immersive-ar', mockXR), false);
	let started = false;
	let selected = false;
	xr.on('sessionstart', () => { started = true; });
	xr.on('select', () => { selected = true; });
	await xr.enterSession('immersive-vr', {
		baseLayer: {
			framebuffer: null,
			framebufferWidth: 2000,
			framebufferHeight: 1000,
			getViewport: (v) => (v.eye === 'left' ? { x: 0, y: 0, width: 1000, height: 1000 } : { x: 1000, y: 0, width: 1000, height: 1000 }),
		},
	}, mockXR);
	assert.equal(started, true);
	assert.equal(xr.isPresenting, true);
	listeners.get('select')?.({});
	assert.equal(selected, true);

	const eyeMat = (x: number) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 1.6, 0, 1]);
	const mockFrame: XRFrameLike = {
		session: mockSession,
		getViewerPose: () => ({
			transform: { position: { x: 0, y: 1.6, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 }, matrix: eyeMat(0) },
			views: [
				{ eye: 'left', projectionMatrix: glProj, transform: { position: { x: -0.032, y: 1.6, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 }, matrix: eyeMat(-0.032) } },
				{ eye: 'right', projectionMatrix: glProj, transform: { position: { x: 0.032, y: 1.6, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 }, matrix: eyeMat(0.032) } },
			],
		}),
		getPose: (space) =>
			space === 'gripR'
				? { transform: { position: { x: 0.3, y: 1.2, z: -0.4 }, orientation: { x: 0, y: 0, z: 0, w: 1 }, matrix: eyeMat(0.3) } }
				: null,
	};

	const stats = xr.renderXR(scene, mockFrame);
	assert.equal(stats.drawCalls, 2, 'renders both left and right stereo views');
	assert.equal(stats.shadowDrawCalls, 1, 'the right eye reuses the left eye\'s shadow map');
	const views = passDescs.filter((d) => d.label.startsWith('XRView'));
	assert.deepEqual(passDescs.map((d) => d.label.startsWith('XRView') ? d.label : 'shadow'), ['shadow', 'XRView:left:0', 'XRView:right:1']);
	assert.deepEqual(views[0], { label: 'XRView:left:0', viewport: [0, 0, 1000, 1000], clearDepth: true });
	assert.deepEqual(views[1], { label: 'XRView:right:1', viewport: [1000, 0, 1000, 1000], clearDepth: false });
	const rightCtrl = xr.controllers.get('right');
	assert.ok(rightCtrl, 'right controller node created and synced');
	assert.deepEqual([...rightCtrl!.position], [0.3, 1.2, -0.4]);

	await xr.exitSession();
	assert.equal(ended, true);
	assert.equal(xr.isPresenting, false);
});

test('Basic shapes: closed where they should be, faces and normals outward, images upright', () => {
	/** Signed volume (positive when the faces look outward), edges with one face, and the worst normal against its face. */
	const measure = (g: GeometryData) => {
		const at = (i: number) => [g.positions[i * 3]!, g.positions[i * 3 + 1]!, g.positions[i * 3 + 2]!];
		// Rounded before keying (−0 included), so vertices repeated for UVs or hard edges count as one.
		const key = (i: number) => at(i).map((v) => Math.round(v * 1e5) + 0).join();
		const edges = new Map<string, number>();
		let volume = 0, facing = 1, area = 0;
		for (let t = 0; t < g.indices.length; t += 3) {
			const [i, j, k] = [g.indices[t]!, g.indices[t + 1]!, g.indices[t + 2]!];
			const [a, b, c] = [at(i), at(j), at(k)] as [number[], number[], number[]];
			const u = b.map((v, n) => v - a[n]!), w = c.map((v, n) => v - a[n]!);
			const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
			const len = Math.hypot(...n);
			assert.ok(len > 1e-9, 'no triangle without area');
			area += len / 2;
			volume += (a[0]! * n[0]! + a[1]! * n[1]! + a[2]! * n[2]!) / 6;
			for (const v of [i, j, k]) {
				const m = [...g.normals.subarray(v * 3, v * 3 + 3)];
				assert.ok(Math.abs(Math.hypot(...m) - 1) < 1e-5, 'unit normals');
				facing = Math.min(facing, (m[0]! * n[0]! + m[1]! * n[1]! + m[2]! * n[2]!) / len);
			}
			for (const [p, q] of [[i, j], [j, k], [k, i]] as const) {
				const [x, y] = [key(p), key(q)];
				edges.set(x < y ? `${x}|${y}` : `${y}|${x}`, (edges.get(x < y ? `${x}|${y}` : `${y}|${x}`) ?? 0) + (x < y ? 1 : -1));
			}
		}
		return { volume, area, facing, open: [...edges.values()].filter((v) => v !== 0).length };
	};
	const near = (got: number, want: number, tolerance: number, what: string) => assert.ok(Math.abs(got - want) <= tolerance * Math.abs(want || 1), `${what}: ${got}, expected ${want}`);

	const solids: Array<[string, GeometryData, number]> = [
		['cylinder', createCylinderGeometry(1, 1, 2, 96), Math.PI * 2],
		['truncated cone', createCylinderGeometry(0.5, 1, 3, 96, 4), Math.PI * (0.25 + 0.5 + 1)],
		['cone', createConeGeometry(1, 3, 96, 3), Math.PI],
		['upturned cone', createCylinderGeometry(1, 0, 3, 96, 3), Math.PI],
		['torus', createTorusGeometry(2, 0.5, 48, 96), 2 * Math.PI ** 2 * 2 * 0.25],
		['capsule', createCapsuleGeometry(1, 2, 24, 96), Math.PI * 2 + (4 / 3) * Math.PI],
		['capsule of height 0', createCapsuleGeometry(1, 0, 24, 96), (4 / 3) * Math.PI],
		['lathe, listed upward', createLatheGeometry([[0, 0], [1, 0], [1, 2], [0, 2]], 96), Math.PI * 2],
		['lathe, listed downward', createLatheGeometry([[0, 2], [1, 2], [1, 0], [0, 0]], 96), Math.PI * 2],
		['lathe, a closed ring', createLatheGeometry([[1, 0], [2, 0], [2, 1], [1, 1], [1, 0]], 96), Math.PI * 3],
		['lathe, a cup with an inside', createLatheGeometry([[0, 0], [1, 0], [1, 1], [0.9, 1], [0.9, 0.1], [0, 0.1]], 96), Math.PI * (1 - 0.81 * 0.9)],
	];
	// Extrusions: a hollow outline in either direction, holes, and random star shapes full of holes.
	const L = [[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]] as [number, number][];
	const ringOf = (x: number, y: number, r: number, n: number): [number, number][] => Array.from({ length: n }, (_, i) => [x + r * Math.cos((i / n) * Math.PI * 2), y + r * Math.sin((i / n) * Math.PI * 2)]);
	const polygon = (r: number, n: number) => (n / 2) * r * r * Math.sin((2 * Math.PI) / n);
	solids.push(
		['extrusion', createExtrudeGeometry(L, { depth: 2 }), 10],
		['extrusion, listed clockwise', createExtrudeGeometry([...L].reverse(), { depth: 2 }), 10],
		['extrusion with a hole', createExtrudeGeometry([[0, 0], [4, 0], [4, 4], [0, 4]], { holes: [[[1, 1], [3, 1], [3, 3], [1, 3]]] }), 12],
		['extrusion with windows', createExtrudeGeometry([[0, 0], [9, 0], [9, 4], [0, 4]], { holes: [1, 4, 7].map((x) => [[x, 1], [x + 1, 1], [x + 1, 3], [x, 3]] as [number, number][]) }), 30],
		// Beveled: each layer is the outline moved inward, so a square's volume is known.
		['flat bevel', createExtrudeGeometry([[0, 0], [2, 0], [2, 2], [0, 2]], { depth: 1, bevel: bevelEdges(0.25, 1) }), 4 * 0.5 + 2 * (0.25 / 3) * (4 + 2.25 + 3)],
		['round bevel', createExtrudeGeometry([[0, 0], [2, 0], [2, 2], [0, 2]], { depth: 1, bevel: bevelEdges(0.25, 32) }), 4 * 0.5 + 2 * 0.25 * (1.5 ** 2 + 2 * 1.5 * 0.5 * (Math.PI / 4) + 0.5 ** 2 * (2 / 3))],
		['beveled hole', createExtrudeGeometry([[0, 0], [4, 0], [4, 4], [0, 4]], { depth: 1, holes: [[[1, 1], [3, 1], [3, 3], [1, 3]]], bevel: bevelEdges(0.2, 1) }), 12 * 0.6 + 2 * ((0.2 / 6) * (12 + 4 * (3.8 ** 2 - 2.2 ** 2) + 3.6 ** 2 - 2.4 ** 2))],
		['tube', createTubeGeometry([[0, 0, 0], [0, 0, 5]], 0.5, 96), Math.PI * 0.25 * 5],
		['tapering tube', createTubeGeometry(Array.from({ length: 65 }, (_, i) => [i / 16, 0, 0] as [number, number, number]), (t) => 1 - t / 2, 96), (Math.PI * 4 * (1 + 0.5 + 0.25)) / 3],
		['closed tube', createTubeGeometry(ringOf(0, 0, 3, 96).map(([x, y]) => [x, y, 0]), 0.5, 48, true), 2 * Math.PI ** 2 * 3 * 0.25],
	);
	let seed = 7;
	const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
	for (let round = 0; round < 25; round++) {
		const holes: [number, number][][] = [];
		let volume = 0;
		const n = 8 + Math.floor(chance() * 40), radii = Array.from({ length: n }, () => 6 + chance() * 5);
		const outline = radii.map((r, i) => [r * Math.cos((i / n) * Math.PI * 2), r * Math.sin((i / n) * Math.PI * 2)] as [number, number]);
		radii.forEach((r, i) => (volume += (r * radii[(i + 1) % n]! * Math.sin((2 * Math.PI) / n)) / 2));
		for (let x = -2; x <= 2; x += 2) for (let y = -2; y <= 2; y += 2) {
			const sides = 3 + Math.floor(chance() * 9), r = 0.3 + chance() * 0.6;
			holes.push(ringOf(x * 0.98, y * 0.98, r, sides));
			volume -= polygon(r, sides);
		}
		solids.push([`random extrusion ${round}`, createExtrudeGeometry(outline, { holes }), volume]);
		// Too big a bevel is made smaller, not turned inside out: the shape stays closed and inside the plain one.
		const beveled = createExtrudeGeometry(outline, { holes, bevel: bevelEdges(5, 3) }), m = measure(beveled);
		assert.equal(m.open, 0, `random bevel ${round} has no gaps`);
		assert.ok(m.volume > 0 && m.volume < volume && m.facing > 0.5, `random bevel ${round}: ${m.volume} of ${volume}, ${m.facing}`);
	}
	// A path that climbs as it goes round comes back turned: no gap, and no sudden twist at the seam.
	const knot = Array.from({ length: 512 }, (_, i) => { const a = (i / 512) * Math.PI * 2; return [(2 + Math.cos(3 * a)) * Math.cos(2 * a), (2 + Math.cos(3 * a)) * Math.sin(2 * a), Math.sin(3 * a)] as [number, number, number]; });
	const knotLength = knot.reduce((sum, p, i) => sum + Math.hypot(...p.map((v, k) => v - knot[(i + 1) % 512]![k]!)), 0);
	solids.push(['knot', createTubeGeometry(knot, 0.2, 48, true), Math.PI * 0.04 * knotLength]);
	for (const [name, g, volume] of solids) {
		const m = measure(g);
		near(m.volume, volume, 0.01, `${name} volume`);
		assert.equal(m.open, 0, `${name} has no gaps`);
		assert.ok(m.facing > 0.8, `${name} normals agree with its faces (${m.facing})`);
	}
	// Flat ones face +Z, and a tube without ends is open at both.
	for (const g of [createPlaneGeometry(2, 3, 2, 3), createDiscGeometry(1, 0, 96), createDiscGeometry(1, 0.5, 96)]) {
		assert.ok(g.normals.every((v, i) => Math.abs(v - (i % 3 === 2 ? 1 : 0)) < 1e-9));
		assert.ok(measure(g).facing > 0.999);
	}
	near(measure(createPlaneGeometry(2, 3, 2, 3)).area, 6, 1e-6, 'plane area');
	near(measure(createDiscGeometry(1, 0.5, 96)).area, Math.PI * 0.75, 0.01, 'ring area');
	assert.equal(measure(createCylinderGeometry(1, 1, 1, 12, 1, true)).open, 24);
	// Upright images: V grows downward (row 0 of a texture is its top), U to the right as seen from the front.
	for (const [name, g] of [['plane', createPlaneGeometry()], ['disc', createDiscGeometry()], ['cylinder', createCylinderGeometry(1, 1, 1, 32, 1, true)], ['capsule', createCapsuleGeometry()], ['lathe', createLatheGeometry([[1, 0], [1, 1]])]] as const) {
		const uv = g.uvs!, p = g.positions;
		for (let t = 0; t < g.indices.length; t += 3) {
			const [i, j, k] = [g.indices[t]!, g.indices[t + 1]!, g.indices[t + 2]!];
			const turn = (uv[j * 2]! - uv[i * 2]!) * (uv[k * 2 + 1]! - uv[i * 2 + 1]!) - (uv[k * 2]! - uv[i * 2]!) * (uv[j * 2 + 1]! - uv[i * 2 + 1]!);
			assert.ok(turn < 0, `${name}: the image is not mirrored`);
		}
		const top = p.reduce((best, _, i) => (i % 3 === 1 && p[i]! > p[best]! ? i : best), 1), bottom = p.reduce((best, _, i) => (i % 3 === 1 && p[i]! < p[best]! ? i : best), 1);
		assert.ok(uv[((top - 1) / 3) * 2 + 1]! < uv[((bottom - 1) / 3) * 2 + 1]!, `${name}: V 0 is at the top`);
	}
	// A flat extrusion faces +Z; a round one is smooth, a square one is not; an open tube has two rims.
	const flat = createExtrudeGeometry(L, { depth: 0 });
	near(measure(flat).area, 5, 1e-6, 'flat area');
	assert.ok(flat.normals.every((v, i) => v === (i % 3 === 2 ? 1 : 0)) && flat.uvs!.every((v) => v >= 0 && v <= 1));
	assert.ok(createExtrudeGeometry(ringOf(0, 0, 1, 48)).normals.some((v, i) => i % 3 === 0 && Math.abs(v - 1) < 1e-6), 'round sides are smooth');
	assert.ok(createExtrudeGeometry([[0, 0], [1, 0], [1, 1], [0, 1]]).normals.every((v) => v === 0 || Math.abs(v) === 1), 'square ones are not');
	assert.deepEqual(createExtrudeGeometry([[0, 0], [2, 0], [2, 2], [0, 2]], { depth: 1, bevel: bevelEdges(0.25) }).bounds, { min: [0, 0, 0], max: [2, 2, 1] }, 'a bevel keeps the size');
	assert.equal(measure(createTubeGeometry([[0, 0, 0], [1, 0, 0]], 0.1, 12, false, true)).open, 24);
	assert.throws(() => createTubeGeometry([[1, 1, 1], [1, 1, 1]]), /at least 2 points/);
	// A smooth path goes through its points, evenly spaced ones on a line stay there, and a closed one comes round.
	const through = [[0, 0, 0], [1, 2, 0], [4, 2, 1], [4, 0, 0]] as [number, number, number][];
	const path = smoothPath(through, 10);
	assert.equal(path.length, 31);
	through.forEach((p, i) => assert.ok(Math.hypot(...p.map((v, k) => v - path[i * 10]![k]!)) < 1e-9));
	assert.ok(smoothPath([[0, 0, 0], [1, 0, 0], [2, 0, 0]], 4).every((p, i) => Math.abs(p[0] - i / 4) < 1e-9 && p[1] === 0));
	assert.equal(smoothPath(through, 10, true).length, 40);
	// Line drawings: a box has 12 edges and 18 with its faces' diagonals; a cylinder's outline is its two rims.
	const segments = (g: GeometryData) => g.indices.length / 2;
	const cube = createBoxGeometry(1);
	assert.deepEqual([segments(edgesGeometry(cube)), segments(edgesGeometry(cube, 0)), segments(boxEdgesGeometry(cube.bounds)), segments(edgesGeometry(createCylinderGeometry(1, 1, 1, 32))), segments(edgesGeometry(createPlaneGeometry()))], [12, 18, 12, 64, 4]);
	assert.deepEqual([boxEdgesGeometry(cube.bounds).bounds, segments(gridGeometry(4, 8)), gridGeometry(4, 8).bounds], [cube.bounds, 18, { min: [-2, 0, -2], max: [2, 0, 2] }]);
	assert.deepEqual([...axesGeometry(2).colors!.subarray(8, 12)], [0, 1, 0, 1]);
	// A bend of 10° is smoothed and one of 90° is not; `crease` decides.
	const verts = (g: GeometryData) => g.positions.length / 3;
	const bend: Array<[number, number]> = [[1, 2], [1, 1], [1.17, 0]];
	assert.equal(verts(createLatheGeometry(bend, 8)), 9 * 3);
	assert.equal(verts(createLatheGeometry(bend, 8, Math.PI * 2, 0.1)), 9 * 4);
	assert.ok(createCylinderGeometry(1, 1, 1, 400, 200).indices instanceof Uint32Array, 'more than 65,535 vertices need 32-bit indices');
	near(measure(createLatheGeometry([[1, 0], [1, 1]], 96, Math.PI)).area, Math.PI, 0.01, 'half a turn');
});

/** An element for the controls: 200 × 100 pixels at (0, 0), taking the events the tests send. */
class FakeElement extends EventTarget {
	readonly style = { touchAction: 'pan-y' };
	readonly ownerDocument = { pointerLockElement: null as unknown, defaultView: new EventTarget(), exitPointerLock: () => void (this.ownerDocument.pointerLockElement = null) };
	private readonly _listeners: Array<{ type: string; fn: (e: Event) => void; capture: boolean }> = [];
	// Browsers call capturing listeners first, on the target too; Node's EventTarget calls all in the order they came.
	override addEventListener(type: string, fn: unknown, options?: boolean | AddEventListenerOptions): void {
		this._listeners.push({ type, fn: fn as (e: Event) => void, capture: typeof options === 'object' ? !!options.capture : !!options });
	}
	override removeEventListener(type: string, fn: unknown, options?: boolean | EventListenerOptions): void {
		const capture = typeof options === 'object' ? !!options.capture : !!options;
		const i = this._listeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture);
		if (i >= 0) this._listeners.splice(i, 1);
	}
	override dispatchEvent(e: Event): boolean {
		let stopped = false;
		e.stopImmediatePropagation = () => void (stopped = true);
		const all = this._listeners.filter((l) => l.type === e.type);
		for (const l of [...all.filter((o) => o.capture), ...all.filter((o) => !o.capture)]) if (!stopped) l.fn(e);
		return !e.defaultPrevented;
	}
	getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 100 }; }
	requestPointerLock() { this.ownerDocument.pointerLockElement = this; }
	send(type: string, init: Record<string, unknown> = {}): Event {
		const e = Object.assign(new Event(type, { cancelable: true }), { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, shiftKey: false, clientX: 0, clientY: 0, ...init });
		this.dispatchEvent(e);
		return e;
	}
	drag(from: [number, number], to: [number, number], init: Record<string, unknown> = {}): void {
		this.send('pointerdown', { clientX: from[0], clientY: from[1], ...init });
		this.send('pointermove', { clientX: to[0], clientY: to[1], ...init });
		this.send('pointerup', { clientX: to[0], clientY: to[1], ...init, buttons: 0 });
	}
	get html(): HTMLElement { return this as unknown as HTMLElement; }
}
const controlCamera = (extra: Partial<CameraAttachment> = {}, position: [number, number, number] = [0, 0, 0]) =>
	new SceneNode({ position, attachment: { kind: 'camera', fovRad: Math.PI / 2, near: 0.1, far: 100, reverseZ: true, ...extra } });
const close = (got: ArrayLike<number>, want: readonly number[], what: string, tolerance = 1e-5) =>
	want.forEach((w, i) => assert.ok(Math.abs(got[i]! - w) < tolerance, `${what}: [${Array.from(got).map((v) => v.toFixed(5)).join(', ')}], expected [${want.join(', ')}]`));

test('pointerRay() and panZoom(): what is under the pointer stays under it', () => {
	const el = new FakeElement(), camera = controlCamera();
	/** Where the ray under (x, y) meets the plane through `target` that faces the camera. */
	const under = (x: number, y: number, target: readonly number[]) => {
		camera.updateWorldMatrices();
		const { origin: o, direction: d } = pointerRay(camera, el.html, x, y), m = camera.worldMatrix;
		const n = [m[8]!, m[9]!, m[10]!], dot = (a: ArrayLike<number>) => a[0]! * n[0]! + a[1]! * n[1]! + a[2]! * n[2]!;
		const t = (dot(target) - dot(o)) / dot(d);
		return [0, 1, 2].map((i) => o[i]! + d[i]! * t);
	};
	const orbit = new OrbitController(camera, el, { radius: 5, theta: 0.7, phi: 1.1, target: [1, 2, 3] });
	close(under(100, 50, orbit.target), [1, 2, 3], 'the middle of the view is the target');
	const pan = panZoom(orbit, el.html);
	assert.equal(el.style.touchAction, 'none');

	// Right button: the point grabbed follows the pointer, and the orbit doesn't turn.
	let grabbed = under(60, 30, orbit.target);
	el.drag([60, 30], [90, 70], { button: 2 });
	orbit.update();
	close(under(90, 70, orbit.target), grabbed, 'panned');
	assert.equal(orbit.theta, 0.7);
	// The wheel zooms toward the pointer, keeps the page from scrolling, and stops at the limits.
	grabbed = under(150, 20, orbit.target);
	assert.ok(el.send('wheel', { deltaY: -200, deltaMode: 0, clientX: 150, clientY: 20 }).defaultPrevented);
	orbit.update();
	assert.ok(orbit.radius < 4.5 && orbit.radius > 3);
	close(under(150, 20, orbit.target), grabbed, 'zoomed');
	for (let i = 0; i < 40; i++) el.send('wheel', { deltaY: 500, deltaMode: 0, clientX: 100, clientY: 50 });
	assert.equal(orbit.radius, orbit.maxRadius);
	// Two fingers twice as far apart halve the distance; the orbit gets neither finger's moves.
	orbit.radius = 8;
	orbit.update();
	const { theta } = orbit;
	el.send('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 80, clientY: 50 });
	el.send('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 120, clientY: 50 });
	el.send('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 60, clientY: 50 });
	el.send('pointermove', { pointerId: 2, pointerType: 'touch', clientX: 140, clientY: 50 });
	el.send('pointerup', { pointerId: 1, buttons: 0 });
	el.send('pointerup', { pointerId: 2, buttons: 0 });
	orbit.update();
	assert.ok(Math.abs(orbit.radius - 4) < 1e-9 && orbit.theta === theta, `pinched to ${orbit.radius}`);
	// One finger, or the left button, still orbits.
	el.drag([10, 10], [30, 10]);
	orbit.update();
	assert.ok(orbit.theta < theta);
	// Let go outside the element: a move with no button down no longer turns it.
	el.send('pointerdown', { clientX: 0, clientY: 0 });
	for (let i = 0; i < 400; i++) orbit.update();
	const still = orbit.theta;
	el.send('pointermove', { clientX: 90, clientY: 0, buttons: 0 });
	orbit.update();
	assert.equal(orbit.theta, still);
	pan.dispose();
	assert.equal(el.style.touchAction, 'pan-y');
	const target = [...orbit.target];
	el.drag([60, 30], [90, 70], { button: 2 });
	assert.deepEqual([...orbit.target], target);

	// Map style: the left button slides along the ground.
	orbit.phi = 0.8;
	for (let i = 0; i < 400; i++) orbit.update();
	const map = panZoom(orbit, el.html, { ground: true, swap: true }), { theta: before } = orbit;
	const y = orbit.target[1];
	el.drag([100, 50], [130, 80]);
	orbit.update();
	assert.ok(orbit.target[1] === y && orbit.theta === before && orbit.target[0] !== target[0]);
	map.dispose();
	orbit.dispose();

	// Orthographic: parallel rays, `zoom` and an off-center box included.
	const flat = controlCamera({ ortho: { left: -2, right: 6, top: 3, bottom: -1, zoom: 2 } });
	flat.updateWorldMatrices();
	const ray = pointerRay(flat, el.html, 200, 0);
	close(ray.origin, [4, 2, 0], 'orthographic origin');
	close(ray.direction, [0, 0, -1], 'orthographic direction');
});

test('FlyController: same path at any frame rate, keys by place, typing ignored', () => {
	const run = (fps: number, options: FlyControllerOptions = {}, code = 'KeyW') => {
		const keys = new EventTarget(), el = new FakeElement(), camera = controlCamera();
		using fly = new FlyController(camera, el.html, { speed: 2, keys, ...options });
		const key = (type: string, init: Record<string, unknown>) => void keys.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code, ctrlKey: false, metaKey: false, altKey: false, ...init }));
		fly.look(-200, -200); // half a radian to the left and up
		key('keydown', {});
		for (let i = 0; i < fps; i++) fly.update(1 / fps);
		key('keyup', {});
		for (let i = 0; i < fps * 3; i++) fly.update(1 / fps);
		return { at: [...camera.position], camera, key, fly, el };
	};
	const a = run(30), b = run(144);
	close(a.at, b.at, '30 and 144 frames a second');
	close([Math.hypot(...a.at)], [2], 'speed × time, easing in and out included', 1e-4);
	close(a.at, [-2 * Math.sin(0.5) * Math.cos(0.5), 2 * Math.sin(0.5), -2 * Math.cos(0.5) ** 2], 'where it looks', 1e-4);
	close(run(60, { ground: true }).at, [-2 * Math.sin(0.5), 0, -2 * Math.cos(0.5)], 'walking stays level', 1e-4);
	close(run(60, { damping: 0 }).at, a.at, 'no easing', 1e-4);
	close(run(60, {}, 'KeyE').at, [0, 2, 0], 'E rises', 1e-4);

	// Taking over a camera keeps the way it looks.
	const posed = controlCamera();
	posed.setQuaternion(...a.camera.quaternion);
	const next = new FlyController(posed, null);
	close([next.yaw, next.pitch], [0.5, 0.5], 'yaw and pitch from the camera');

	const keys = new EventTarget(), el = new FakeElement(), camera = controlCamera();
	const fly = new FlyController(camera, el.html, { keys, lock: true, damping: 0 });
	const press = (init: Record<string, unknown>) => { const e = Object.assign(new Event('keydown', { cancelable: true }), { code: 'KeyW', ...init }); keys.dispatchEvent(e); return e.defaultPrevented; };
	assert.equal(press({ ctrlKey: true }), false);
	Object.defineProperty(keys, 'tagName', { value: 'INPUT', configurable: true });
	assert.equal(press({}), false);
	Object.defineProperty(keys, 'tagName', { value: 'BODY' });
	fly.update(1);
	close(camera.position, [0, 0, 0], 'neither moved it');
	assert.equal(press({}), true);
	el.ownerDocument.defaultView.dispatchEvent(new Event('blur'));
	fly.update(1);
	close(camera.position, [0, 0, 0], 'losing the focus lets go of the keys');
	// Pointer lock: moves count without a drag, and disposing frees the pointer.
	el.send('pointerdown');
	assert.equal(el.ownerDocument.pointerLockElement, el);
	el.send('pointermove', { movementX: -100, movementY: 0, buttons: 0 });
	close([fly.yaw], [0.25], 'locked look');
	fly.push[2] = -1;
	fly.update(1);
	close(camera.position, [-3 * Math.sin(0.25), 0, -3 * Math.cos(0.25)], 'pushed by a stick');
	fly.dispose();
	assert.equal(el.ownerDocument.pointerLockElement, null);
	assert.equal(press({}), false);
});

test('dragNodes(): the point grabbed stays under the pointer, under turned and scaled parents', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	using material = registerMaterial(scene, 'Box', pbrMaterial());
	const camera = controlCamera({}, [0, 0, 5]), el = new FakeElement();
	const parent = new SceneNode({ position: [0.3, 0, 0], quaternion: [0, 0, Math.SQRT1_2, Math.SQRT1_2], scale: [2, 2, 2] });
	const node = new SceneNode({ name: 'Box', attachment: { kind: 'mesh', geometry: box, material, castShadow: false, receiveShadow: false } });
	scene.root.add(camera).add(parent.add(node));
	const events: string[] = [];
	const orbit = new OrbitController(camera, el, { radius: 5, theta: 0, phi: Math.PI / 2 });
	const drag = dragNodes(scene.root, camera, el.html, { onStart: (n) => events.push(`start ${n.name}`), onEnd: (n) => events.push(`end ${n.name}`) });
	const world = () => { scene.update(); return [...node.worldMatrix.subarray(12, 15)]; };
	const before = world();
	// The box's front face is 4 units away: 100 pixels cover 8 units there.
	el.drag([105, 50], [130, 35]);
	close(world(), [before[0]! + 2, before[1]! + 1.2, before[2]!], 'moved in the plane it was grabbed in');
	assert.deepEqual(events, ['start Box', 'end Box']);
	orbit.update();
	assert.equal(orbit.theta, 0, 'the orbit kept still');
	// A miss leaves the event to the orbit.
	el.drag([5, 5], [25, 5]);
	orbit.update();
	assert.ok(orbit.theta < 0 && events.length === 2);
	drag.dispose();
	assert.equal(el.style.touchAction, 'pan-y');

	// Along the ground, snapped; a pointer above the horizon moves nothing.
	node.setPosition(0, 0, 0);
	parent.setPosition(0, 0, 0).setQuaternion(0, 0, 0, 1).setScale(1, 1, 1);
	orbit.dispose();
	camera.setPosition(0, 3, 5).setQuaternion(0, 0, 0, 1);
	using snapped = dragNodes(scene.root, camera, el.html, { ground: true, onMove: (_, p) => void (p[0] = Math.round(p[0])) });
	assert.ok(snapped);
	el.send('pointerdown', { clientX: 100, clientY: 78 });
	el.send('pointermove', { clientX: 125, clientY: 78 });
	close(world(), [Math.round((0.25 * 2 * 2.5) / 0.56), 0, 0], 'snapped along X', 1e-3);
	const at = world();
	el.send('pointermove', { clientX: 150, clientY: 10 });
	assert.deepEqual(world(), at);
});

test('batchMeshes(): draws the same triangles in fewer draws, as meshes move, hide, change color and leave the view', async () => {
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend });
	await renderer.init();
	using scene = new SceneGraph();
	const camera = controlCamera({ far: 1000 }, [0, 0, 60]);
	scene.root.add(camera);
	scene.root.add(new SceneNode({ position: [0, 50, 0], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 1, castShadow: true } }));
	const keep = [
		uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1)),
		uploadGeometry(scene, renderer, 'Cone', createConeGeometry(0.5, 1, 12)),
		uploadGeometry(scene, renderer, 'Plane', { ...createPlaneGeometry(1, 1), colors: new Float32Array(16).fill(0.5) }),
	] as const;
	const gray = registerMaterial(scene, 'Gray', pbrMaterial({ baseColor: [0.5, 0.5, 0.5, 1] }));
	const glass = registerMaterial(scene, 'Glass', pbrMaterial({ alphaMode: 'blend' }));
	const mesh = (name: string, geometry: (typeof keep)[number], material: ResourceHandle<MaterialData>, position: [number, number, number], extra = {}) => {
		const node = new SceneNode({ name, position, attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: true }, ...extra });
		scene.root.add(node);
		return { node, geometry: geometry.value, material: material.value };
	};
	// 40 boxes in 5 colors and 30 cones each its own (instances); planes, some mirrored, and a few turned cones that cast on their own (merged); a glass box (left).
	const tints = Array.from({ length: 35 }, (_, i) => registerMaterial(scene, `Tint ${i}`, pbrMaterial({ baseColor: [i / 35, 0.2, 0.3, 1] })));
	const boxes = Array.from({ length: 40 }, (_, i) => mesh(`Box ${i}`, keep[0], tints[i % 5]!, [(i % 10) * 2 - 10, 0, 0]));
	const cones = Array.from({ length: 30 }, (_, i) => mesh(`Cone ${i}`, keep[1], tints[i + 5]!, [(i % 10) * 2 - 10, 3, i * 0.1], { quaternion: [0, 0, Math.sin(0.3), Math.cos(0.3)], scale: [1, 2 + i, 0.5] }));
	const painted = registerMaterial(scene, 'Painted', pbrMaterial({ vertexColors: true, baseColor: [0.4, 0.8, 1, 1] }));
	const planes = Array.from({ length: 9 }, (_, i) => mesh(`Plane ${i}`, keep[2], i < 5 ? painted : gray, [i * 2 - 8, -4, 0], { scale: [i % 2 ? -2 : 2, 1, 1], quaternion: [0, Math.sin(i), 0, Math.cos(i)] }));
	const backs = Array.from({ length: 20 }, (_, i) => mesh(`Back ${i}`, keep[1], gray, [i - 10, -7, 0], { scale: [1, -1, 2] }));
	mesh('Window', keep[0], glass, [0, 5, 0]);
	const all = [...boxes, ...cones, ...planes, ...backs];
	const render = () => renderer.render(scene, camera, 1);
	const before = render(), held = gray.refCount;
	assert.equal(before.drawCalls, 100);

	/** Every triangle corner: where it is, its normal and its color, and which way its triangle faces. */
	const corners = (g: GeometryData, m: ArrayLike<number>, color: readonly number[], vertexColors: boolean, to: string[], indices: ArrayLike<number> = g.indices) => {
		const world = Float32Array.from(m), nm = createMat4(), p: [number, number, number][] = [];
		normalMatrixFromMat4(nm, world);
		const mirrored = new DOMMatrixLike(world).det < 0;
		for (let k = 0; k < indices.length; k++) {
			const v = indices[k]!, n = transformDirection([0, 0, 0], nm, [...g.normals.subarray(v * 3, v * 3 + 3)] as [number, number, number]), len = Math.hypot(...n);
			p.push(transformPoint([0, 0, 0], world, [...g.positions.subarray(v * 3, v * 3 + 3)] as [number, number, number]));
			const c = color.slice(0, 3).map((x, i) => x * (vertexColors ? g.colors![v * 4 + i]! : 1));
			to.push([...p.at(-1)!, ...n.map((x) => x / len), ...c].map((x) => (Math.round(x * 500) / 500 + 0).toFixed(2)).join());
			if (k % 3 === 2) {
				const [a, b, d] = p.splice(0) as number[][] as [number[], number[], number[]];
				const cross = [0, 1, 2].map((i) => (b[(i + 1) % 3]! - a[(i + 1) % 3]!) * (d[(i + 2) % 3]! - a[(i + 2) % 3]!) - (b[(i + 2) % 3]! - a[(i + 2) % 3]!) * (d[(i + 1) % 3]! - a[(i + 1) % 3]!));
				const three = to.splice(-3).sort().join(' ');
				to.push(`${three} ${Math.sign(Math.round(cross.reduce((s, x, i) => s + x * (i + 1.5), 0) * (mirrored ? -1 : 1) * 100))}`);
			}
		}
	};
	class DOMMatrixLike {
		readonly det: number;
		constructor(m: ArrayLike<number>) {
			this.det = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!);
		}
	}
	const batch = batchMeshes(scene, renderer);
	assert.equal(batch.meshes, 99);
	const group = scene.root.children.at(-1)!;
	const uploaded = (array: Float32Array) => {
		const { initialData: d } = (backend as unknown as { _buffers: Map<number, { initialData: Uint8Array }> })._buffers.get(renderer._getOrCreateInstanceBuffer(array).id)!;
		return new Float32Array(d.buffer, d.byteOffset, array.length);
	};
	const drawn = (shadow: 0 | 1) => {
		const out: string[] = [];
		scene.update();
		for (const n of group.children) {
			const a = n.attachment as MeshAttachment, g = a.geometry.value, mat = a.material.value, count = a.drawRange![shadow];
			if (!a.instances) corners(g, n.worldMatrix, mat.baseColor, !!mat.vertexColors, out, g.indices.subarray(0, count));
			else
				for (let i = 0; i < count; i++) {
					const world = multiplyMat4(createMat4(), n.worldMatrix, uploaded(a.instances).slice(i * 16, i * 16 + 16));
					corners(g, world, a.instanceColors ? uploaded(a.instanceColors).subarray(i * 4, i * 4 + 4) as unknown as number[] : mat.baseColor, mat.vertexColors === true, out);
				}
		}
		return out.sort();
	};
	const expected = (of = all) => {
		const out: string[] = [];
		scene.update();
		for (const { node, geometry, material } of of) corners(geometry, node.worldMatrix, [...material.baseColor], !!material.vertexColors, out);
		return out.sort();
	};
	const motion = () => (group.children.map((n) => (n.attachment as MeshAttachment).lastInstances?.() ?? null));
	scene.update();
	assert.deepEqual(drawn(0), expected());
	assert.deepEqual(drawn(1), expected());
	assert.ok(batch.draws <= 6 && render().drawCalls === batch.draws + 1, `${batch.draws}`);
	assert.equal(render().triangles, before.triangles);
	motion();

	// Moving (a merged one too), and recoloring: in its own instances from then on.
	const [box, cone, plane] = [boxes[3]!, cones[7]!, planes[1]!];
	const old = Float32Array.from(box.node.worldMatrix);
	cone.node.setPosition(4, 5, 6).setQuaternion(0, Math.SQRT1_2, 0, Math.SQRT1_2);
	box.node.setPosition(1, 2, 3);
	plane.node.setPosition(3, 3, 3);
	(tints[9]!.value.baseColor as number[])[1] = 0.9;
	(painted.value.baseColor as number[])[0] = 0.1;
	batch.update();
	assert.deepEqual(drawn(0), expected());
	// What motion vectors get: that box where it was, and the others where they are.
	const [first, then] = [group.children[0]!.attachment as MeshAttachment, motion()[0]!];
	const at = Array.from({ length: 40 }, (_, i) => i).find((i) => first.instances!.subarray(i * 16 + 12, i * 16 + 15).join() === '1,2,3')!;
	close(then.subarray(at * 16, at * 16 + 16), [...old], 'the last matrix');
	const other = at ? 0 : 1;
	close(then.subarray(other * 16, other * 16 + 16), [...first.instances!.subarray(other * 16, other * 16 + 16)], 'stood still');
	batch.update();
	assert.equal(motion()[0], null, 'nothing moves');
	// Picking finds the mesh itself.
	const hit: RaycastHit = { node: null, triangleIndex: -1, distance: Infinity, point: [0, 0, 0], u: 0, v: 0 };
	assert.ok(new Raycaster().raycastNodeFirst(scene.root, { origin: [1, 2, 50], direction: [0, 0, -1] }, hit));
	assert.equal(hit.node, box.node);

	// From a camera: only what it may see is drawn, and shadows still show the rest. A move while the order changes keeps its motion.
	camera.setPosition(9, 0, 8);
	const from = Float32Array.from(box.node.worldMatrix);
	box.node.setPosition(9, 1, 0);
	batch.update(camera, 1);
	const seen = drawn(0);
	assert.ok(seen.length < drawn(1).length * 0.8 && seen.length > 0, `${seen.length} of ${drawn(1).length}`);
	assert.deepEqual(drawn(1), expected());
	const moved = motion()[0]!, spot = Array.from({ length: first.drawRange![0] }, (_, i) => i).find((i) => first.instances!.subarray(i * 16 + 12, i * 16 + 15).join() === '9,1,0')!;
	close(moved.subarray(spot * 16, spot * 16 + 16), [...from], 'the last matrix, from its old place');
	// Nothing the renderer would draw is missing: the meshes on their own, culled by their boxes, draw no more than that.
	const culled = render();
	batch.dispose();
	const alone = render();
	assert.equal(alone.drawCalls, all.length + 1 - alone.culledNodes);
	assert.ok(culled.triangles >= alone.triangles && culled.triangles < alone.triangles * 1.5, `${culled.triangles} ${alone.triangles}`);
	camera.setPosition(0, 0, 60);
	assert.equal(render().drawCalls, before.drawCalls, 'as it was');
	assert.equal(gray.refCount, held, 'nothing kept');

	// Hidden and removed meshes go, and come back.
	using again = batchMeshes(scene, renderer);
	void again;
	const nodes = scene.root.children.at(-1)!;
	for (const c of cones) c.node.visible = false;
	planes[4]!.node.visible = false;
	scene.root.remove(planes[6]!.node);
	again.update(camera, 1);
	const left = render();
	assert.equal(left.triangles, before.triangles - 30 * keep[1].value.indices.length / 3 - 4);
	assert.ok(nodes.children.length >= 4);
	cones[7]!.node.visible = true;
	again.update(camera, 1);
	assert.equal(render().triangles, left.triangles + keep[1].value.indices.length / 3);
	scene.root.add(planes[6]!.node);
});

test('simplifyGeometry(): fewer triangles, whole surfaces, and vertices with all they had', () => {
	const at = (g: GeometryData, i: number) => [...g.positions.subarray(g.indices[i]! * 3, g.indices[i]! * 3 + 3)].map((v) => v.toFixed(4)).join();
	/** How many edges don't have a triangle on each side, how much the surface holds, and how large it is. */
	const measure = (g: GeometryData): [number, number, number] => {
		const edges = new Map<string, number>(), p = (i: number) => [...g.positions.subarray(g.indices[i]! * 3, g.indices[i]! * 3 + 3)] as [number, number, number];
		let volume = 0, area = 0;
		for (let i = 0; i < g.indices.length; i++) {
			const e = [at(g, i), at(g, i % 3 === 2 ? i - 2 : i + 1)].sort().join('|');
			edges.set(e, (edges.get(e) ?? 0) + 1);
			if (i % 3) continue;
			const [a, b, c] = [p(i), p(i + 1), p(i + 2)], u = b.map((x, k) => x - a[k]!), v = c.map((x, k) => x - a[k]!);
			const n = [0, 1, 2].map((k) => u[(k + 1) % 3]! * v[(k + 2) % 3]! - u[(k + 2) % 3]! * v[(k + 1) % 3]!);
			volume += n.reduce((s, x, k) => s + x * a[k]!, 0) / 6;
			area += Math.hypot(...n) / 2;
		}
		return [[...edges.values()].filter((n) => n !== 2).length, volume, area];
	};
	// A closed surface with a texture seam both ways round stays closed, and keeps its volume.
	const torus = createTorusGeometry(1, 0.4, 32, 96), full = measure(torus);
	for (const [ratio, kept] of [[0.4, 0.995], [0.1, 0.95]] as const) {
		const { geometry: g, error } = simplifyGeometry(torus, ratio), [open, volume] = measure(g);
		assert.ok(Math.abs(g.indices.length / torus.indices.length - ratio) < 0.01);
		assert.equal(open, 0);
		assert.ok(volume > full[1] * kept && volume <= full[1] * 1.001, `${volume / full[1]}`);
		assert.ok(error > 0 && error < 0.03);
		// Every vertex is one of the torus's own, UV and normal and all.
		const own = new Set(Array.from({ length: torus.positions.length / 3 }, (_, v) => [torus.positions.subarray(v * 3, v * 3 + 3), torus.normals.subarray(v * 3, v * 3 + 3), torus.uvs!.subarray(v * 2, v * 2 + 2)].join()));
		for (let v = 0; v < g.positions.length / 3; v++) assert.ok(own.has([g.positions.subarray(v * 3, v * 3 + 3), g.normals.subarray(v * 3, v * 3 + 3), g.uvs!.subarray(v * 2, v * 2 + 2)].join()));
		assert.ok(g.indices.every((i) => i < g.positions.length / 3));
		// No triangle spans the seam: its corners' UVs are as near as they lie on the surface.
		for (let i = 0; i < g.indices.length; i += 3) for (const k of [0, 1]) assert.ok(Math.max(...[0, 1, 2].map((j) => g.uvs![g.indices[i + j]! * 2 + k]!)) - Math.min(...[0, 1, 2].map((j) => g.uvs![g.indices[i + j]! * 2 + k]!)) < 0.6);
	}
	// A flat sheet comes to a few triangles, with the outline it had.
	const sheet = simplifyGeometry(createPlaneGeometry(2, 1, 30, 30), 0.02);
	assert.ok(sheet.geometry.indices.length / 3 <= 40 && sheet.error < 1e-6);
	close([measure(sheet.geometry)[2]], [2], 'its area', 1e-5);
	assert.deepEqual(sheet.geometry.bounds, createPlaneGeometry(2, 1).bounds);
	// Painted vertices hold on to their colors.
	const plain = createPlaneGeometry(1, 1, 20, 20), colors = new Float32Array(21 * 21 * 4).map((_, i) => (i % 4 === 3 ? 1 : Number((Math.floor(i / 4) % 21) > 10)));
	const painted = simplifyGeometry({ ...plain, colors }, 0.1).geometry;
	assert.ok(painted.indices.length <= plain.indices.length * 0.11);
	const paint = (g: GeometryData) => Array.from({ length: g.indices.length / 3 }, (_, t) => measure({ ...g, indices: g.indices.slice(t * 3, t * 3 + 3) })[2] * [0, 1, 2].reduce((n, k) => n + g.colors![g.indices[t * 3 + k]! * 4]! / 3, 0)).reduce((x, y) => x + y, 0);
	close([paint(painted)], [paint({ ...plain, colors })], 'as much of it painted', 0.02);
	// Every face with its own normals, as in an STL file: simplified as one surface, with new normals.
	const ball = createSphereGeometry(1, 32, 24), corners = [...ball.indices];
	const faces: GeometryData = { positions: Float32Array.from(corners.flatMap((v) => [...ball.positions.subarray(v * 3, v * 3 + 3)])), normals: Float32Array.from(corners.flatMap((_, i) => [...ball.normals.subarray(corners[i - (i % 3)]! * 3, corners[i - (i % 3)]! * 3 + 3)])), indices: Uint16Array.from(corners.keys()), bounds: ball.bounds };
	const smooth = simplifyGeometry(faces, 0.3).geometry;
	assert.ok(smooth.indices.length < faces.indices.length * 0.32 && smooth.positions.length < smooth.indices.length);
	for (let v = 0; v < smooth.positions.length; v += 3) assert.ok([0, 1, 2].reduce((s, k) => s + smooth.positions[v + k]! * smooth.normals[v + k]!, 0) > 0.9, 'outward');
	// Skins and morph targets go along, and what can't be simplified stays.
	const skinned = simplifyGeometry({ ...torus, joints: new Uint16Array((torus.positions.length / 3) * 4), weights: new Float32Array((torus.positions.length / 3) * 4), morphTargets: [{ name: 'Up', positions: torus.normals }] }, 0.2).geometry;
	assert.equal(skinned.joints!.length / 4, skinned.positions.length / 3);
	assert.equal(skinned.morphTargets![0]!.positions!.length, skinned.positions.length);
	assert.equal(skinned.morphTargets![0]!.name, 'Up');
	assert.equal(simplifyGeometry(createBoxGeometry(1), 0.1).geometry.indices.length, 36);
	assert.throws(() => simplifyGeometry(lineGeometry([0, 0, 0, 1, 1, 1]), 0.5), /triangles/);
});

test('addAutoLOD(): levels made once for all that share geometry, shown where they look the same', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const camera = controlCamera({ far: 1e5 }, [0, 0, 2]);
	scene.root.add(camera);
	const ball = uploadGeometry(scene, renderer, 'Ball', createSphereGeometry(0.5, 48, 32)), box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	using material = registerMaterial(scene, 'M', pbrMaterial());
	const make = (geometry: ResourceHandle<GeometryData>) => {
		const node = new SceneNode({ attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: false } });
		scene.root.add(node);
		return node;
	};
	const lods = new LODs(), [a, b, c] = [make(ball), make(ball), make(box)] as const, live = scene.registry.liveCount;
	const [one, two] = [addAutoLOD(lods, a, scene, renderer)!, addAutoLOD(lods, b, scene, renderer)!];
	assert.equal(addAutoLOD(lods, c, scene, renderer), null, 'a box is as simple as can be');
	assert.ok(c.attachment && !a.attachment);
	assert.equal(one.levels.length, 4);
	assert.equal(scene.registry.liveCount, live + 3);
	const triangles = (e: typeof one) => e.levels.map((l) => (l.node.attachment as MeshAttachment).geometry.value.indices.length);
	assert.deepEqual(triangles(one), triangles(two));
	assert.ok(triangles(one).every((n, i, all) => !i || n < all[i - 1]! * 0.5));
	const at = (distance: number) => (camera.setPosition(0, 0, distance), lods.update(camera), one.level);
	const seen = [1, 10, 40, 5000].map(at);
	assert.equal(seen[0], 0);
	assert.equal(seen[3], 3);
	assert.ok(seen.every((l, i) => !i || l >= seen[i - 1]!));
	// The levels go with the last mesh that uses them.
	ball.release();
	a.dispose();
	assert.equal(scene.registry.liveCount, live + 3);
	b.dispose();
	assert.equal(scene.registry.liveCount, live - 1);
});

test('LODs: levels by size on screen, for any lens, scale and distance, without flicker', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	using box = uploadGeometry(scene, renderer, 'Box', createBoxGeometry(1));
	using material = registerMaterial(scene, 'Box', pbrMaterial());
	const make = () => new SceneNode({ attachment: { kind: 'mesh', geometry: box, material, castShadow: false, receiveShadow: false } });
	const camera = controlCamera({}, [0, 0, 10]), group = new SceneNode(), levels = [make(), make(), make()] as const;
	scene.root.add(camera).add(group.add(levels[0]).add(levels[1]).add(levels[2]));
	const lods = new LODs(), entry = lods.add([{ node: levels[0], size: 0.4 }, { node: levels[1], size: 0.1 }, { node: levels[2], size: 0.02 }]);
	const at = (distance: number, cam = camera) => {
		cam.setPosition(0, 0, distance);
		lods.update(cam);
		assert.deepEqual(levels.map((l) => l.visible), levels.map((_, i) => i === entry.level));
		return entry.level;
	};
	// Its sphere is √3/2 in radius, and the view 1 high to each side at distance 1: size = 0.866 / distance.
	assert.deepEqual([at(1), at(3), at(20), at(100)], [0, 1, 2, 3]);
	// Between leaving a level and entering it there is a gap: 0.866 / 0.4 = 2.165.
	assert.deepEqual([at(2), at(2.25), at(2.5), at(2.25), at(2.1)], [0, 0, 1, 1, 0]);
	group.setScale(10, 10, 10);
	assert.equal(at(20), 0, 'a bigger object keeps its detail further');
	lods.quality = 0.1;
	assert.equal(at(20), 2, 'and less with less quality');
	lods.quality = 1;
	assert.equal(at(20, controlCamera({ fovRad: 2.4 })), 1, 'a wide lens makes it small');
	assert.equal(at(90, controlCamera({ ortho: { halfHeight: 10 } })), 0, 'distance does not matter without perspective');
	assert.throws(() => lods.add([{ node: levels[0], size: 0.1 }, { node: levels[1], size: 0.4 }]), /largest/);
	lods.remove(entry);
	assert.equal(lods.update(camera), 0);
});

test('TransformGizmo: moves, turns and scales under the pointer, in turned parents, with steps, undo and cancel', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const camera = controlCamera({}, [0, 0, 5]), el = new FakeElement();
	const parent = new SceneNode({ quaternion: [0, 0, Math.SQRT1_2, Math.SQRT1_2], scale: [2, 2, 2] }), node = new SceneNode();
	scene.root.add(camera).add(parent.add(node));
	const ended: Placement[] = [];
	const gizmo = new TransformGizmo(scene, renderer, camera, el.html, { size: 0.2, onEnd: (_, before) => ended.push(before) });
	const world = () => (scene.update(), [...node.worldMatrix]);
	// Nothing to take hold of without a target: the event goes on to other controls.
	let passed = 0;
	el.addEventListener('pointerdown', () => void passed++);
	el.drag([100, 50], [120, 50]);
	assert.equal(passed, 1);
	gizmo.target = node;
	gizmo.update();
	// 100 pixels are 10 units there, and the handles 0.2 of them, 20 pixels, long. The red one runs right.
	el.drag([117, 50], [147, 60]);
	close(world().slice(12, 15), [3, 0, 0], 'moved along X, in the world');
	assert.equal(passed, 1, 'the orbit gets nothing');
	close(ended[0]!.position, [0, 0, 0], 'undo');
	// The green one runs up; steps of 1.
	gizmo.moveStep = 1;
	el.drag([130, 33], [150, 20]);
	close(world().slice(12, 15), [3, 1, 0], 'snapped along Y');
	gizmo.moveStep = 0;
	// The sheet between them moves it both ways (0.34 of a handle out: 6.8 pixels).
	el.drag([137, 33], [117, 43]);
	close(world().slice(12, 15), [1, 0, 0], 'moved in the plane', 1e-4);
	node.setPosition(0, 0, 0);

	// Turning: the blue ring faces the camera. A quarter turn, from the right to the top, then on past half a turn.
	gizmo.mode = 'turn';
	const c = Math.cos(1), s = Math.sin(1), ring = (a: number): [number, number] => [100 + 20 * Math.cos(a), 50 - 20 * Math.sin(a)];
	const start = 0.8;
	const turnTo = (angles: number[]) => {
		el.send('pointerdown', { clientX: ring(start)[0], clientY: ring(start)[1] });
		for (const a of angles) el.send('pointermove', { clientX: ring(start + a)[0], clientY: ring(start + a)[1] });
		el.send('pointerup', { buttons: 0 });
	};
	const base = world();
	turnTo([0.5, 1]);
	const turned = world();
	for (const k of [0, 4]) close([turned[k]!, turned[k + 1]!], [c * base[k]! - s * base[k + 1]!, s * base[k]! + c * base[k + 1]!], 'turned about the world’s Z', 1e-4);
	node.setQuaternion(0, 0, 0, 1);
	gizmo.turnStep = Math.PI / 2;
	turnTo([1, 2, 3, 4, 4.6]);
	close(node.quaternion.map(Math.abs), [0, 0, Math.SQRT1_2, Math.SQRT1_2], 'three quarters, snapped', 1e-4);
	gizmo.turnStep = 0;
	node.setQuaternion(0, 0, 0, 1);
	// The green ring is seen from its edge: along it to the right turns it by the way gone, over the ring's radius.
	el.drag([105, 50], [115, 50]);
	close(world().slice(8, 11).map((v) => v / 2), [Math.sin(0.5), 0, Math.cos(0.5)], 'turned from the side', 1e-3);
	node.setQuaternion(0, 0, 0, 1);

	// Scaling goes by the object's own axes: its X points up here.
	gizmo.mode = 'scale';
	el.drag([100, 34], [100, 18]);
	close(node.scale, [2, 1, 1], 'twice as long', 1e-4);
	el.send('pointerdown', { clientX: 100, clientY: 50 });
	assert.equal(gizmo.dragging, true);
	el.send('pointermove', { clientX: 150, clientY: 50 });
	assert.ok(node.scale[2] > 1.3 && Math.abs(node.scale[0] / node.scale[2] - 2) < 1e-6, 'all three alike');
	gizmo.cancel();
	close(node.scale, [2, 1, 1], 'canceled');
	assert.equal(gizmo.dragging, false);
	// The same size on screen from further off, and over the scene's own meshes.
	const root = scene.root.children.find((n) => n.name === 'ather3d:gizmo')!;
	const near = root.scale[0];
	camera.setPosition(0, 0, 10);
	gizmo.update();
	assert.ok(Math.abs(root.scale[0] / near - 2) < 1e-6);
	assert.equal(renderer.render(scene, camera, 2).drawCalls, 5, 'two for each axis across the view, and the middle');
	gizmo.dispose();
	assert.ok(!scene.root.children.includes(root) && el.style.touchAction === 'pan-y');
});

test('parseSTL(): binary and text, colors, and normals from the corners', () => {
	const corners = [[0, 0, 0], [1, 0, 0], [0, 2, 0], [0, 0, 1], [0, 1, 1], [1, 0, 1]];
	const bytes = new Uint8Array(84 + 100), view = new DataView(bytes.buffer);
	// "solid" at the start doesn't make it text.
	bytes.set(new TextEncoder().encode('solid COLOR='), 0);
	bytes.set([255, 0, 0, 255], 12);
	view.setUint32(80, 2, true);
	corners.forEach((c, i) => c.forEach((v, k) => view.setFloat32(84 + Math.floor(i / 3) * 50 + 12 + (i % 3) * 12 + k * 4, v, true)));
	view.setUint16(84 + 48, 0x8000, true);
	view.setUint16(84 + 98, 31 << 5, true);
	for (const data of [bytes, bytes.buffer]) {
		const g = parseSTL(data);
		assert.deepEqual([...g.positions], corners.flat());
		assert.deepEqual([...g.normals.subarray(0, 3)], [0, 0, 1]);
		assert.deepEqual([...g.normals.subarray(9, 12)], [0, 0, -1]);
		assert.deepEqual([...g.colors!.subarray(0, 4)], [1, 0, 0, 1]);
		assert.deepEqual([...g.colors!.subarray(12, 16)], [0, 1, 0, 1]);
		assert.deepEqual(g.bounds, { min: [0, 0, 0], max: [1, 2, 1] });
	}
	const text = `solid part\nfacet normal 0 0 0\n outer loop\n${corners.slice(0, 3).map((c) => `  vertex ${c.map((v) => v.toExponential(3)).join(' ')}`).join('\n')}\n endloop\nendfacet\nendsolid part`;
	for (const data of [text, new TextEncoder().encode(text)]) {
		const g = parseSTL(data);
		assert.deepEqual([...g.positions], corners.slice(0, 3).flat());
		assert.deepEqual([...g.normals], [0, 0, 1, 0, 0, 1, 0, 0, 1]);
	}
	assert.throws(() => parseSTL(bytes.subarray(0, 150)), /cut short/);
	assert.throws(() => parseSTL('hello'), /not an STL/);
});

test('OBJ and MTL: polygons, indices, smoothing, colors, lines, materials and textures', async () => {
	const area = (g: GeometryData) => {
		let sum = 0;
		for (let t = 0; t < g.indices.length; t += 3) {
			const [a, b, c] = [0, 1, 2].map((k) => [...g.positions.subarray(g.indices[t + k]! * 3, g.indices[t + k]! * 3 + 3)]) as [number[], number[], number[]];
			sum += ((b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!)) / 2;
		}
		return sum;
	};
	// A square, shared corners once; relative indices; a line carried on.
	const square = parseOBJ('mtllib a b.mtl\no Quad\nusemtl Red\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nvn 0 0 1\nf 1/1/1 2/2/1 \\\n 3/3/1 4/4/1\r\nf -4/-4/-1 -3/-3/-1 -2/-2/-1\n');
	assert.deepEqual(square.libraries, ['a b.mtl']);
	const quad = square.meshes[0]!;
	assert.deepEqual([quad.name, quad.material, quad.geometry.positions.length / 3, quad.geometry.indices.length], ['Quad', 'Red', 4, 9]);
	assert.deepEqual([...quad.geometry.uvs!], [0, 1, 1, 1, 1, 0, 0, 0]);
	// Hollow polygons, from either end: an arrowhead, and a U.
	for (const [points, size] of [[[[0, 0], [2, 1], [0, 2], [0.7, 1]], 1.3], [[[0, 0], [3, 0], [3, 3], [2, 3], [2, 1], [1, 1], [1, 3], [0, 3]], 7]] as const)
		for (let shift = 0; shift < points.length; shift++) {
			const g = parseOBJ(`${points.map((p) => `v ${p.join(' ')} 0`).join('\n')}\nf ${points.map((_, i) => ((i + shift) % points.length) + 1).join(' ')}`).meshes[0]!.geometry;
			assert.equal(g.indices.length, (points.length - 2) * 3);
			assert.ok(Math.abs(area(g) - size) < 1e-5, `area ${area(g)}, expected ${size}, from corner ${shift}`);
			for (let t = 0; t < g.indices.length; t += 3) assert.ok(area({ ...g, indices: g.indices.slice(t, t + 3) }) >= 0, 'no triangle turned over');
			assert.deepEqual([...g.normals.subarray(0, 3)], [0, 0, 1]);
		}
	// A roof of two faces: flat without smoothing, one normal along the ridge with it.
	const roof = (s: string) => parseOBJ(`v 0 0 0\nv 0 0 1\nv 1 1 0\nv 1 1 1\nv 2 0 0\nv 2 0 1\n${s}\nf 1 2 4 3\nf 3 4 6 5`).meshes[0]!.geometry;
	assert.equal(roof('s off').positions.length / 3, 8);
	const smooth = roof('s 1');
	assert.equal(smooth.positions.length / 3, 6);
	assert.ok([...smooth.normals].some((n, i) => i % 3 === 1 && n > 0.999), 'the ridge points straight up');
	// Vertex colors are sRGB; lines are lines; a mesh for each object and material.
	const mixed = parseOBJ('o A\nv 0 0 0 1 0.5 0\nv 1 0 0 1 0.5 0\nv 0 1 0 1 0.5 0\nusemtl M\nf 1 2 3\nusemtl N\nf 1 2 3\nusemtl M\nf 1 3 2\nl 1 2 3\n').meshes;
	assert.deepEqual(mixed.map((m) => [m.material, m.geometry.topology ?? 'triangles', m.geometry.indices.length]), [['M', 'triangles', 6], ['N', 'triangles', 3], ['M', 'lines', 4]]);
	close(mixed[0]!.geometry.colors!.subarray(0, 4), [1, 0.21404, 0, 1], 'linear color');
	assert.throws(() => parseOBJ('v 0 0 0\nf 1 2 3'), /no vertex 2/);

	const mtl = parseMTL('newmtl Red paint\nKd 1 0 0\nNs 98\nd 0.5\nmap_Kd -s 2 3 1 -o 0.25 0.5 my wood.png\nmap_Bump -bm 0.3 bump.png\nnewmtl Metal\nKd 0.5 0.5 0.5\nPr 0.2\nPm 1\nNs 10\n');
	const red = mtl.get('Red paint')!;
	assert.deepEqual(red.material.baseColor, [1, 0, 0, 0.5]);
	assert.equal(red.material.alphaMode, 'blend');
	close([red.material.roughness!], [Math.sqrt(0.02)], 'roughness');
	assert.deepEqual(red.maps.baseColorTexture, { file: 'my wood.png', transform: { scale: [2, 3], offset: [0.25, -2.5] }, clamp: false, strength: 1 });
	assert.deepEqual(red.maps.bumpTexture, { file: 'bump.png', clamp: false, strength: 0.3 });
	assert.deepEqual([mtl.get('Metal')!.material.roughness, mtl.get('Metal')!.material.metallic], [0.2, 1]);

	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	// A 1 × 1 PNG, next to the MTL file, which is in a folder of its own.
	const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
	const asked: string[] = [];
	const loadUri = async (uri: string) => {
		asked.push(uri);
		if (uri.endsWith('.mtl')) return new TextEncoder().encode('newmtl W\nmap_Kd tex/w.png\nnewmtl Lost\nmap_Kd gone.png\nnewmtl Unused\nmap_Kd unused.png');
		if (uri.endsWith('w.png')) return png;
		throw new Error('404');
	};
	const model = await buildOBJ('mtllib mats/m.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl W\nf 1 2 3\nusemtl Lost\nf 1 2 3\nl 1 2\nusemtl None\nf 1 2 3', 'https://example.com/models/chair.obj?v=2', scene, renderer, { loadUri, onWarning: () => {} });
	assert.deepEqual(asked.sort(), ['https://example.com/models/mats/gone.png', 'https://example.com/models/mats/m.mtl', 'https://example.com/models/mats/tex/w.png']);
	assert.equal(model.warnings.length, 1);
	assert.equal(model.root.name, 'chair.obj');
	const looks = model.root.children.map((n) => (n.attachment as MeshAttachment).material.value);
	assert.deepEqual([looks[0]!.baseColorTexture?.value.width, looks[1]!.baseColorTexture, looks[2]!.shading], [1, undefined, 'unlit']);
	assert.ok(scene.root.children.includes(model.root));
	model.dispose();
	assert.ok(!scene.root.children.includes(model.root));
	assert.equal(scene.registry.liveCount, 0);
	const stop = new AbortController();
	stop.abort(new Error('stopped'));
	await assert.rejects(() => buildOBJ('v 0 0 0', 'x.obj', scene, renderer, { signal: stop.signal }), /stopped/);
});

/** What a reader makes of a file, with what it warns of. */
const readModel = async (format: ModelReader, file: Uint8Array | string, files: Record<string, Uint8Array> = {}): Promise<Model & { said: string[] }> => {
	const said: string[] = [], source: ModelSource = { read: async (name) => files[name] ?? assert.fail(`asked for ${name}`), warn: (m) => void said.push(m), subdivide: 2 };
	return { ...(await format(typeof file === 'string' ? new TextEncoder().encode(file) : file, source)), said };
};
/** Bytes from numbers, each of a kind: `u8 1`, `u16 2`, `f32 0.5`, or text. */
const packBytes = (...parts: (string | Uint8Array | readonly ['u8' | 'u16' | 'u32' | 'i32' | 'i64' | 'f32' | 'f64', ...number[]])[]): Uint8Array => {
	const out: number[] = [];
	for (const part of parts) {
		if (typeof part === 'string') out.push(...new TextEncoder().encode(part));
		else if (part instanceof Uint8Array) for (const b of part) out.push(b);
		else for (const x of part.slice(1) as number[]) {
			const v = new DataView(new ArrayBuffer(8)), kind = part[0];
			if (kind === 'f32') v.setFloat32(0, x, true); else if (kind === 'f64') v.setFloat64(0, x, true); else if (kind === 'i64') v.setBigInt64(0, BigInt(x), true); else v.setInt32(0, x, true);
			for (let i = 0; i < +kind.slice(1) / 8; i++) out.push(v.getUint8(i));
		}
	}
	return new Uint8Array(out);
};
/** A zip archive: `packed` files are deflated. */
const zipOf = (files: Record<string, string | Uint8Array>, packed = true): Uint8Array => {
	const local: Uint8Array[] = [], index: Uint8Array[] = [];
	let at = 0;
	for (const [name, content] of Object.entries(files)) {
		const raw = typeof content === 'string' ? new TextEncoder().encode(content) : content, data = packed ? deflateSync(raw).slice(2, -4) : raw, how = packed ? 8 : 0, length = new TextEncoder().encode(name).length;
		const one = packBytes(['u32', 0x04034b50], ['u16', 20, 0, how, 0, 33], ['u32', 0, data.length, raw.length], ['u16', length, 0], name, data);
		index.push(packBytes(['u32', 0x02014b50], ['u16', 20, 20, 0, how, 0, 33], ['u32', 0, data.length, raw.length], ['u16', length, 0, 0, 0, 0], ['u32', 0, at], name));
		local.push(one);
		at += one.length;
	}
	const all = packBytes(...index);
	return packBytes(...local, all, ['u32', 0x06054b50], ['u16', 0, 0, index.length, index.length], ['u32', all.length, at], ['u16', 0]);
};
const boxOf = (m: Model): number[] => {
	const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
	m.root.updateWorldMatrices();
	for (const { node, geometry: { positions: p } } of m.meshes) for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) {
		const w = node.worldMatrix, x = w[k]! * p[i]! + w[4 + k]! * p[i + 1]! + w[8 + k]! * p[i + 2]! + w[12 + k]!;
		(lo[k] = Math.min(lo[k]!, x)), (hi[k] = Math.max(hi[k]!, x));
	}
	return [...lo, ...hi];
};
const near = (a: ArrayLike<number>, b: ArrayLike<number>, what: string, by = 1e-4): void => {
	assert.equal(a.length, b.length, what);
	for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i]! - b[i]!) < by, `${what}: ${i} is ${a[i]}, not ${b[i]}`);
};

test('PLY: text and both binary orders read the same, and points without faces are a cloud', async () => {
	const head = (format: string) => `ply\nformat ${format} 1.0\ncomment made here\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n`;
	const square = [[0, 0, 0, 255, 0, 0], [1, 0, 0, 0, 255, 0], [1, 1, 0, 0, 0, 255], [0, 1, 0, 188, 188, 188]], text = parsePLY(`${head('ascii')}${square.map((v) => v.join(' ')).join('\n')}\n4 0 1 2 3\n`);
	const little = packBytes(head('binary_little_endian'), ...square.flatMap((v) => [['f32', ...v.slice(0, 3)] as const, ['u8', ...v.slice(3)] as const]), ['u8', 4], ['i32', 0, 1, 2, 3]);
	const big = packBytes(head('binary_big_endian'), ...square.flatMap((v) => [packBytes(['f32', v[2]!, v[1]!, v[0]!]).reverse(), ['u8', ...v.slice(3)] as const]), ['u8', 4], packBytes(['i32', 3, 2, 1, 0]).reverse());
	for (const g of [parsePLY(little), parsePLY(big)]) assert.deepEqual(g, text);
	assert.equal(text.indices.length, 6);
	near(text.normals.subarray(0, 3), [0, 0, 1], 'worked out normals');
	near(text.colors!.subarray(12), [0.5029, 0.5029, 0.5029, 1], 'linear colors', 1e-3);
	const cloud = parsePLY('ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n1 2 3\n');
	assert.deepEqual([cloud.topology, [...cloud.indices]], ['points', [0, 1]]);
	assert.throws(() => parsePLY('nothing'), /not a PLY file/);
	assert.equal((await readModel(ply, little)).meshes[0]!.geometry.indices.length, 6);
});

test('PCD, XYZ: points with their colors, in every way PCD packs them', async () => {
	const head = (data: string) => `# .PCD v.7\nVERSION .7\nFIELDS x y z rgb\nSIZE 4 4 4 4\nTYPE F F F U\nCOUNT 1 1 1 1\nWIDTH 3\nHEIGHT 1\nPOINTS 3\nDATA ${data}\n`;
	const rows = [[0, 0, 0, 0xff0000], [1, 2, 3, 0x00ff00], [NaN, 0, 0, 0]] as const, text = parsePCD(new TextEncoder().encode(`${head('ascii')}${rows.map((r) => r.join(' ')).join('\n')}\n`));
	assert.deepEqual([[...text.positions], [...text.colors!]], [[0, 0, 0, 1, 2, 3], [1, 0, 0, 1, 0, 1, 0, 1]]);
	assert.deepEqual(parsePCD(packBytes(head('binary'), ...rows.flatMap(([x, y, z, c]) => [['f32', x, y, z] as const, ['u32', c] as const]))), text);
	// Packed: field after field; a run of 32 as it is, then 12 bytes that repeat those 32 back, then the last 4.
	const all = packBytes(['f32', 0, 1, NaN, 0, 2, 0, 0, 3], ['f32', 0], ['u32', 0xff0000, 0xff00, 0]), packed = packBytes(['u8', 31], all.subarray(0, 32), ['u8', 15], all.subarray(32));
	assert.deepEqual(parsePCD(packBytes(head('binary_compressed'), ['u32', packed.length, 48], packed)), text);
	const xyz = parseXYZ('# a comment\n0 0 0 255 0 0\n1, 2, 3, 0, 255, 0\n');
	assert.deepEqual([xyz.topology, [...xyz.positions], [...xyz.colors!]], ['points', [0, 0, 0, 1, 2, 3], [1, 0, 0, 1, 0, 1, 0, 1]]);
	assert.equal((await readModel(pcd, `${head('ascii')}0 0 0 1`)).meshes[0]!.geometry.topology, 'points');
});

test('BVH: bones and motion', async () => {
	const m = await readModel(bvh, 'HIERARCHY\nROOT Hips\n{\nOFFSET 0 0 0\nCHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation\nJOINT Arm\n{\nOFFSET 0 2 0\nCHANNELS 3 Zrotation Xrotation Yrotation\nEnd Site\n{\nOFFSET 1 0 0\n}\n}\n}\nMOTION\nFrames: 2\nFrame Time: 0.5\n0 0 0 0 0 0 0 0 0\n1 2 3 0 0 0 90 0 0\n');
	const hips = m.root.children[0]!, arm = hips.children[0]!, tip = arm.children[0]!;
	assert.deepEqual([hips.name, arm.name, tip.name, m.animations![0]!.duration], ['Hips', 'Arm', 'Arm end', 0.5]);
	const mixer = new AnimationMixer();
	mixer.clipAction(m.animations![0]!).play();
	mixer.update(0.49999);
	m.root.updateWorldMatrices();
	// The arm turns a quarter about Z: its tip, once to the right, is above.
	near(tip.worldMatrix.subarray(12, 15), [1, 5, 3], 'the tip', 1e-3);
});

test('VOX: the outsides of cubes, in as few faces as their colors allow', async () => {
	const chunk = (id: string, ...parts: Parameters<typeof packBytes>): Uint8Array => { const body = packBytes(...parts); return packBytes(id, ['i32', body.length, 0], body); };
	const cubes = [[0, 0, 0, 1], [1, 0, 0, 1], [0, 1, 0, 2]] as const, palette = new Uint8Array(1024).fill(255);
	palette.set([255, 0, 0, 255, 0, 255, 0, 255]);
	const body = packBytes(chunk('SIZE', ['i32', 2, 2, 1]), chunk('XYZI', ['i32', 3], ['u8', ...cubes.flat()]), chunk('RGBA', palette));
	const m = await readModel(vox, packBytes('VOX ', ['i32', 150], 'MAIN', ['i32', 0, body.length], body)), g = m.meshes[0]!.geometry;
	// Two red cubes in a row have 5 faces that show (one is half hidden, so 1 wide), and the green one 5.
	assert.equal(g.indices.length / 6, 11);
	assert.deepEqual([...boxOf(m)], [-1, -1, 0, 1, 1, 1]);
	assert.equal(m.up, 'z');
	assert.deepEqual([...new Set(Array.from({ length: g.colors!.length / 4 }, (_, i) => [...g.colors!.subarray(i * 4, i * 4 + 3)].join()))].sort(), ['0,1,0', '1,0,0']);
});

test('3DS: meshes by material, with smoothing groups', async () => {
	const chunk = (id: number, ...parts: Parameters<typeof packBytes>): Uint8Array => { const body = packBytes(...parts); return packBytes(['u16', id], ['u32', body.length + 6], body); };
	const roof = [[0, 0, 0], [0, 1, 0], [1, 0, 1], [1, 1, 1], [2, 0, 0], [2, 1, 0]], faces = [[0, 2, 3], [0, 3, 1], [2, 4, 5], [2, 5, 3]];
	const file = (smooth: number[]) => chunk(0x4d4d, chunk(0x3d3d,
		chunk(0xafff, chunk(0xa000, 'Red\0'), chunk(0xa020, chunk(0x11, ['u8', 255, 0, 0])), chunk(0xa200, chunk(0xa300, 'WOOD.PNG\0')), chunk(0xa050, chunk(0x30, ['u16', 50]))),
		chunk(0x4000, 'Roof\0', chunk(0x4100, chunk(0x4110, ['u16', 6], ['f32', ...roof.flat()]), chunk(0x4120, ['u16', 4], ...faces.map((f) => ['u16', ...f, 0] as const), chunk(0x4130, 'Red\0', ['u16', 2, 0, 1]), chunk(0x4150, ['u32', ...smooth]))))));
	const m = await readModel(tds, file([1, 1, 1, 1]));
	assert.deepEqual(m.meshes.map((x) => [x.node.name, x.material?.name, x.geometry.indices.length]), [['Roof', 'Red', 6], ['Roof', undefined, 6]]);
	assert.deepEqual([m.meshes[0]!.material!.maps!.baseColorTexture!.file, m.meshes[0]!.material!.data.baseColor, m.meshes[0]!.material!.data.alphaMode], ['WOOD.PNG', [1, 1, 1, 0.5], 'blend']);
	near(m.meshes[0]!.geometry.normals.subarray(0, 3), [-Math.SQRT1_2, 0, Math.SQRT1_2], 'the slope');
});

test('3MF and AMF: colors, parts, places, units and zipped files', async () => {
	const tetra = '<vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/><vertex x="0" y="0" z="10"/></vertices><triangles><triangle v1="0" v2="2" v3="1" pid="5" p1="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="1" v2="2" v3="3"/><triangle v1="2" v2="0" v3="3"/></triangles>';
	const model = `<?xml version="1.0"?><!-- a > b --><model unit="centimeter" xmlns="x"><resources><basematerials id="5"><base name="a" displaycolor="#FF0000"/><base name="b" displaycolor="#00FF0080"/></basematerials><object id="1" name="Tip" pid="5" pindex="0"><mesh>${tetra}</mesh></object><object id="2"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 5 0 0"/><component objectid="1"/></components></object><object id="3"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="0" y="0" z="8"/></vertices><triangles/><b:beamlattice radius="1" xmlns:b="y"><b:beams><b:beam v1="0" v2="1"/></b:beams></b:beamlattice></mesh></object></resources><build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 20 0"/><item objectid="3"/></build></model>`;
	for (const packed of [true, false]) {
		const m = await readModel(threemf, zipOf({ '_rels/.rels': '<Relationships><Relationship Target="/3D/a.model" Type="http://x/3dmodel"/></Relationships>', '3D/a.model': model }, packed));
		assert.deepEqual([m.meshes.length, m.up, m.meters], [3, 'z', 0.01]);
		assert.equal(m.meshes[0]!.geometry, m.meshes[1]!.geometry, 'an object used twice is one geometry');
		const c = m.meshes[0]!.geometry.colors!;
		near([...c.subarray(0, 4), ...c.subarray(12, 16)], [0, 1, 0, 128 / 255, 1, 0, 0, 1], 'colors of a face of its own, and of the object');
		near(boxOf({ ...m, meshes: m.meshes.slice(0, 2) }), [0, 20, 0, 15, 30, 10], 'places');
		near(boxOf({ ...m, meshes: m.meshes.slice(2) }), [-1, -1, -1, 1, 1, 9], 'a beam with round ends');
	}
	await assert.rejects(() => readModel(threemf, 'PK nothing of the kind, and long enough'), /not a zip archive/);
	const amfText = '<amf unit="inch"><material id="2"><color><r>0</r><g>0</g><b>1</b></color></material><object id="0"><mesh><vertices><vertex><coordinates><x>0</x><y>0</y><z>0</z></coordinates></vertex><vertex><coordinates><x>1</x><y>0</y><z>0</z></coordinates></vertex><vertex><coordinates><x>0</x><y>1</y><z>0</z></coordinates></vertex></vertices><volume materialid="2"><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object><constellation id="1"><instance objectid="0"><deltax>5</deltax><deltay>0</deltay><deltaz>0</deltaz><rz>90</rz></instance></constellation></amf>';
	for (const file of [amfText, zipOf({ 'a.amf': amfText })]) {
		const m = await readModel(amf, file);
		near(boxOf(m), [4, 0, 0, 5, 1, 0], 'an instance, turned');
		assert.deepEqual([[...m.meshes[0]!.geometry.colors!.subarray(0, 4)], m.meters], [[0, 0, 1, 1], 0.0254]);
	}
});

// The same model in FBX's two forms, from one description: a strip with two bones, a blend shape, a material with a
// picture in the file, and a clip.
type FBXEntry = readonly [name: string, props: readonly (number | string | bigint | readonly number[] | Uint8Array)[], ...kids: (readonly unknown[])[]];
const FBX: FBXEntry[] = (() => {
	const p = (name: string, ...v: (number | string)[]): FBXEntry => ['P', [name, '', '', '', ...v]], props = (...all: FBXEntry[]): FBXEntry => ['Properties70', [], ...all], identity = (y = 0): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, y, 0, 1];
	const layer = (kind: string, by: string, values: FBXEntry, index?: FBXEntry): FBXEntry => [`LayerElement${kind}`, [0], ['MappingInformationType', [by]], ['ReferenceInformationType', [index ? 'IndexToDirect' : 'Direct']], values, ...(index ? [index] : [])];
	const second = 46186158000n, curve = (id: number, values: number[]): FBXEntry => ['AnimationCurve', [id, 'AnimCurve::', ''], ['KeyTime', [[0, Number(second)]]], ['KeyValueFloat', [values]], ['KeyAttrFlags', [[4]]], ['KeyAttrDataFloat', [[0, 0, 0, 0]]], ['KeyAttrRefCount', [[2]]]];
	const cluster = (id: number, points: number[], y: number): FBXEntry => ['Deformer', [id, 'SubDeformer::', 'Cluster'], ['Indexes', [points]], ['Weights', [points.map(() => 1)]], ['Transform', [identity(-y)]], ['TransformLink', [identity(y)]]];
	return [
		['FBXHeaderExtension', [], ['FBXVersion', [7400]]],
		['GlobalSettings', [], props(p('UpAxis', 1), p('UnitScaleFactor', 100))],
		['Objects', [],
			['Geometry', [10, 'Geometry::', 'Mesh'], ['Vertices', [[0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 2, 0, 1, 2, 0]]], ['PolygonVertexIndex', [[0, 1, 3, -3, 2, 3, 5, -5]]],
				layer('Normal', 'ByPolygonVertex', ['Normals', [Array.from({ length: 24 }, (_, i) => +(i % 3 === 2))]]), layer('UV', 'ByPolygonVertex', ['UV', [[0, 0, 1, 0, 1, 1, 0, 1]]], ['UVIndex', [[0, 1, 2, 3, 0, 1, 2, 3]]])],
			['Geometry', [11, 'Geometry::Wide', 'Shape'], ['Indexes', [[1, 3]]], ['Vertices', [[2, 0, 0, 2, 0, 0]]]],
			['Model', [20, 'Model::Strip', 'Mesh'], props(p('Lcl Translation', 0, 0, 0))],
			['Model', [21, 'Model::Low', 'LimbNode'], props(p('Lcl Translation', 0, 0, 0))],
			['Model', [22, 'Model::High', 'LimbNode'], props(p('RotationActive', 1), p('PreRotation', 0, 0, 0), p('Lcl Translation', 0, 1, 0))],
			['Deformer', [30, 'Deformer::', 'Skin']], cluster(31, [0, 1, 2, 3], 0), cluster(32, [4, 5], 1),
			['Deformer', [33, 'Deformer::', 'BlendShape']], ['Deformer', [34, 'SubDeformer::Wide', 'BlendShapeChannel'], props(p('DeformPercent', 50))],
			['Material', [40, 'Material::Paint', ''], ['ShadingModel', ['phong']], props(p('DiffuseColor', 0.5, 0.5, 0.5), p('ShininessExponent', 98), p('Opacity', 0.5))],
			['Texture', [41, 'Texture::', ''], ['RelativeFilename', ['tex\\w.png']]], ['Video', [42, 'Video::', 'Clip'], ['Content', [new Uint8Array([1, 2, 3])]]],
			['AnimationStack', [50, 'AnimStack::Bend', '']], ['AnimationLayer', [51, 'AnimLayer::', '']], ['AnimationCurveNode', [52, 'AnimCurveNode::R', '']], curve(53, [0, 90]), ['AnimationCurveNode', [54, 'AnimCurveNode::DeformPercent', '']], curve(55, [0, 100])],
		['Connections', [], ...([['OO', 20, 0], ['OO', 21, 0], ['OO', 22, 21], ['OO', 10, 20], ['OO', 40, 20], ['OO', 30, 10], ['OO', 31, 30], ['OO', 32, 30], ['OO', 21, 31], ['OO', 22, 32], ['OO', 33, 10], ['OO', 34, 33], ['OO', 11, 34], ['OP', 41, 40, 'DiffuseColor'], ['OO', 42, 41], ['OO', 51, 50], ['OO', 52, 51], ['OP', 52, 22, 'Lcl Rotation'], ['OP', 53, 52, 'd|Z'], ['OO', 54, 51], ['OP', 54, 34, 'DeformPercent'], ['OP', 55, 54, 'd|DeformPercent']] as const).map((c): FBXEntry => ['C', c])],
	];
})();
const fbxText = (entries: readonly FBXEntry[]): string => entries.map(([name, props, ...kids]) => {
	const list = Array.isArray(props[0]) ? (props[0] as number[]) : undefined, said = list ? `*${list.length} {\na: ${list.join(',')}\n}` : props.map((v) => (v instanceof Uint8Array ? `"${btoa(String.fromCharCode(...v))}"` : typeof v === 'string' ? `"${v}"` : v)).join(', ');
	return `${name}: ${said}${kids.length || (!list && !props.length) ? ` {\n${fbxText(kids as unknown as FBXEntry[])}}` : ''}\n`;
}).join('');
const fbxBinary = (entries: readonly FBXEntry[], version: number): Uint8Array => {
	const wide = version >= 7500, head = (...n: number[]): Uint8Array => packBytes([wide ? 'i64' : 'u32', ...n]);
	const write = (list: readonly FBXEntry[], at: number): Uint8Array => {
		const out: Uint8Array[] = [];
		for (const [name, props, ...kids] of list) {
			const said = packBytes(...props.map((v) => {
				if (v instanceof Uint8Array) return packBytes('R', ['u32', v.length], v);
				if (typeof v === 'string') { const s = v.includes('::') ? `${v.split('::')[1]}\0\x01${v.split('::')[0]}` : v; return packBytes('S', ['u32', s.length], s); }
				if (typeof v === 'number' || typeof v === 'bigint') return Number.isInteger(Number(v)) ? packBytes(name === 'P' ? 'I' : 'L', [name === 'P' ? 'i32' : 'i64', Number(v)]) : packBytes('D', ['f64', v as number]);
				const kind = name === 'KeyTime' ? 'l' : v.every(Number.isInteger) && !/Vert|Norm|UV$|Tran|Weig|Float/.test(name) ? 'i' : 'd', raw = packBytes([kind === 'l' ? 'i64' : kind === 'i' ? 'i32' : 'f64', ...v]), packed = v.length > 8 ? deflateSync(raw) : raw;
				return packBytes(kind, ['u32', v.length, +(v.length > 8), packed.length], packed);
			}));
			const start = (wide ? 24 : 12) + 1 + name.length, body = kids.length ? write(kids as unknown as FBXEntry[], at + start + said.length) : new Uint8Array(), one = packBytes(head(at + start + said.length + body.length, props.length, said.length), ['u8', name.length], name, said, body);
			out.push(one);
			at += one.length;
		}
		return packBytes(...out, new Uint8Array(wide ? 25 : 13));
	};
	return packBytes('Kaydara FBX Binary  \0', ['u8', 26, 0], ['u32', version], write(entries, 27), new Uint8Array(176));
};

test('FBX: text and binary, with skins, blend shapes, materials and clips', async () => {
	const forms = [fbxText(FBX), fbxBinary(FBX, 7400), fbxBinary(FBX, 7500)];
	for (const file of forms) {
		const m = await readModel(fbx, file), { node, geometry, skin, material, morphWeights } = m.meshes[0]!;
		assert.deepEqual([m.said, m.up, m.meters, node.name, geometry.indices.length, m.meshes.length], [[], 'y', 1, 'Strip', 12, 1]);
		assert.deepEqual(skin!.joints.map((j) => j.name), ['Low', 'High', 'Strip']);
		assert.deepEqual([[...morphWeights!], geometry.morphTargets![0]!.name], [[0.5], 'Wide']);
		assert.deepEqual([material!.name, material!.maps!.baseColorTexture!.file, [...material!.maps!.baseColorTexture!.bytes!], material!.data.baseColor, material!.data.alphaMode], ['Paint', 'tex\\w.png', [1, 2, 3], [1, 1, 1, 0.5], 'blend']);
		near([material!.data.roughness!], [Math.sqrt(0.02)], 'roughness');
		near(geometry.uvs!.subarray(0, 4), [0, 1, 1, 1], 'V runs down');
		assert.deepEqual([m.animations!.length, m.animations![0]!.name, m.animations![0]!.duration, m.animations![0]!.tracks.map((t) => t.path)], [1, 'Bend', 1, ['rotation', 'weights']]);
		// Posed at the end of the clip: the top edge, bent a quarter to the left about the middle, and as wide as can be.
		node.attachment = { kind: 'mesh', geometry: { value: geometry }, material: { value: {} }, skin, morphWeights } as unknown as MeshAttachment;
		const mixer = new AnimationMixer();
		mixer.clipAction(m.animations![0]!).play();
		mixer.update(0.999999);
		const posed = (posedCopy(m.root).node.children[0]!.attachment as MeshAttachment).geometry.value.positions, at = (x: number, y: number): number[] => { for (let i = 0; i < geometry.positions.length; i += 3) if (geometry.positions[i] === x && geometry.positions[i + 1] === y) return [...posed.subarray(i, i + 3)]; return []; };
		near(at(0, 2), [-1, 1, 0], 'the top left', 1e-3);
		near(at(1, 2), [-1, 2, 0], 'the top right', 1e-3);
		near(at(1, 0), [3, 0, 0], 'the bottom right, widened', 1e-3);
	}
	await assert.rejects(() => readModel(fbx, 'FBXHeaderExtension: {\nFBXVersion: 5800\n}'), /version 5.8/);
	await assert.rejects(() => readModel(fbx, 'hello'), /not an FBX file/);
});

test('Collada and KMZ: places by steps, shared ids, skins, morph targets, clips along curves', async () => {
	const source = (id: string, values: string, stride = 1, tag = 'float_array') => `<source id="${id}"><${tag} id="${id}-array">${values}</${tag}><technique_common><accessor stride="${stride}"/></technique_common></source>`, identity = '1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1';
	const dae = `<?xml version="1.0"?><COLLADA><asset><unit meter="0.5"/><up_axis>Z_UP</up_axis></asset>
<library_images><image id="img"><init_from>tex/a%20b.png</init_from></image></library_images>
<library_effects><effect id="Strip"><profile_COMMON><newparam sid="s"><surface type="2D"><init_from>img</init_from></surface></newparam><newparam sid="p"><sampler2D><source>s</source></sampler2D></newparam><technique><phong><diffuse><texture texture="p" texcoord="UV"/></diffuse><shininess><float>98</float></shininess><transparency><float>0.25</float></transparency></phong></technique></profile_COMMON></effect></library_effects>
<library_materials><material id="mat" name="Cloth"><instance_effect url="#Strip"/></material></library_materials>
<library_geometries><geometry id="Strip" name="Strip"><mesh>${source('pos', '0 0 0 1 0 0 0 1 0 1 1 0', 3)}${source('uv', '0 0 1 0 1 1 0 1', 2)}<vertices id="v"><input semantic="POSITION" source="#pos"/></vertices><polylist count="1" material="M"><input semantic="VERTEX" source="#v" offset="0"/><input semantic="TEXCOORD" source="#uv" offset="1" set="0"/><vcount>4</vcount><p>0 0 1 1 3 2 2 3</p></polylist></mesh></geometry>
<geometry id="Tall"><mesh>${source('pos2', '0 0 0 1 0 0 0 3 0 1 3 0', 3)}<vertices id="v2"><input semantic="POSITION" source="#pos2"/></vertices></mesh></geometry></library_geometries>
<library_controllers><controller id="mor"><morph source="#Strip" method="NORMALIZED">${source('names', 'Tall', 1, 'IDREF_array')}${source('much', '0.5')}<targets><input semantic="MORPH_TARGET" source="#names"/><input semantic="MORPH_WEIGHT" source="#much"/></targets></morph></controller>
<controller id="ski"><skin source="#mor"><bind_shape_matrix>${identity}</bind_shape_matrix>${source('jn', 'bone', 1, 'Name_array')}${source('jb', identity, 16)}${source('jw', '1')}<joints><input semantic="JOINT" source="#jn"/><input semantic="INV_BIND_MATRIX" source="#jb"/></joints><vertex_weights count="4"><input semantic="JOINT" source="#jn" offset="0"/><input semantic="WEIGHT" source="#jw" offset="1"/><vcount>1 1 1 1</vcount><v>0 0 0 0 0 0 0 0</v></vertex_weights></skin></controller></library_controllers>
<library_animations><animation id="an">${source('t', '0 1')}${source('o', '0 10')}${source('i', 'BEZIER BEZIER', 1, 'Name_array')}${source('in', '-0.5 0 0.5 10', 2)}${source('out', '0.5 0 1.5 10', 2)}<sampler id="sa"><input semantic="INPUT" source="#t"/><input semantic="OUTPUT" source="#o"/><input semantic="INTERPOLATION" source="#i"/><input semantic="IN_TANGENT" source="#in"/><input semantic="OUT_TANGENT" source="#out"/></sampler><channel source="#sa" target="bone1/move.X"/></animation></library_animations>
<library_visual_scenes><visual_scene id="scene"><node id="bone1" sid="bone"><translate sid="move">0 0 0</translate><rotate sid="turn">0 0 1 90</rotate></node><node id="Strip" name="Holder"><instance_controller url="#ski"><skeleton>#bone1</skeleton><bind_material><technique_common><instance_material symbol="M" target="#mat"/></technique_common></bind_material></instance_controller></node></visual_scene></library_visual_scenes><scene><instance_visual_scene url="#scene"/></scene></COLLADA>`;
	const m = await readModel(collada, dae), { node, geometry, skin, material, morphWeights } = m.meshes[0]!;
	assert.deepEqual([m.said, m.up, m.meters, node.name, geometry.indices.length], [[], 'z', 0.5, 'Holder', 6]);
	assert.deepEqual([material!.name, material!.maps!.baseColorTexture!.file, material!.data.baseColor, [...morphWeights!]], ['Cloth', 'tex/a%20b.png', [1, 1, 1, 0.25], [0.5]]);
	assert.deepEqual(skin!.joints.map((j) => j.name), ['bone1', 'Holder']);
	near([...geometry.morphTargets![0]!.positions!].filter((_, i) => i % 3 === 1).sort(), [0, 0, 2, 2], 'how far each point is from the target');
	near(skin!.joints[0]!.quaternion, [0, 0, Math.SQRT1_2, Math.SQRT1_2], 'turned');
	const track = m.animations![0]!.tracks.find((t) => t.path === 'translation')!, at = (time: number): number => track.values[[...track.times].findIndex((t) => Math.abs(t - time) < 1e-6) * 3]!;
	// Slow, fast, slow: half way at half time, and behind before it.
	near([at(0), at(0.5), at(1)], [0, 5, 10], 'the curve', 1e-3);
	assert.ok(at(0.2) < 1.5 && at(0.2) > 0.3, `${at(0.2)}`);
	const zipped = await readModel(kmz, zipOf({ 'doc.kml': '<kml><Placemark><Model><Link><href>models/a.dae</href></Link></Model></Placemark></kml>', 'models/a.dae': dae, 'models/tex/a b.png': 'picture' }));
	assert.equal(new TextDecoder().decode(await zipped.read!('tex/a%20b.png')), 'picture');
	await assert.rejects(() => readModel(collada, '<html></html>'), /not a Collada file/);
});

test('USD: text, compact and zipped, with variants, skins, clips and layers in other files', async () => {
	const compact = inflateSync(Uint8Array.from(atob(USDC), (c) => c.charCodeAt(0)));
	const zipped = zipOf({ 'a.usdc': compact, 'tex/w.png': 'picture' }, false), over = '#usda 1.0\n(\n    defaultPrim = "Mine"\n    metersPerUnit = 0.1\n    upAxis = "Z"\n)\ndef Xform "Mine" (\n    prepend references = @lib/f.usdc@\n    variants = {\n        string size = "small"\n    }\n)\n{\n}\n';
	for (const [file, size, name] of [[USDA, 4, 'World'], [new Uint8Array(compact), 4, 'World'], [zipped, 4, 'World'], [over, 1, 'Mine']] as const) {
		const m = await readModel(usd, file, { 'lib/f.usdc': new Uint8Array(compact) });
		assert.deepEqual([m.said, m.up, m.meters, m.root.children[0]!.name, m.meshes.length], [[], 'z', 0.1, name, 2]);
		const box = m.meshes.find((x) => x.node.name === 'Box')!, strip = m.meshes.find((x) => x.node.name === 'Strip')!;
		near([...box.geometry.bounds.min, ...box.geometry.bounds.max], [-1, -1, -1, 1, 1, 1].map((s) => (s * size) / 2), 'the chosen size');
		// A mesh that doesn't say otherwise is the cage of a smooth one, by USD's rule: each of its faces is cut into 16.
		assert.deepEqual([strip.geometry.indices.length, [...strip.geometry.colors!.subarray(0, 4)]], [36 * 16, [1, 0, 0, 1]]);
		assert.deepEqual([strip.material!.maps!.baseColorTexture, strip.material!.data.roughness, strip.material!.data.metallic], [{ file: name === 'Mine' ? 'lib/tex/w.png' : 'tex/w.png', clamp: true, transform: undefined }, 0.25, 1]);
		assert.deepEqual(strip.skin!.joints.map((j) => j.name), ['root', 'tip']);
		strip.node.attachment = { kind: 'mesh', geometry: { value: strip.geometry }, material: { value: {} }, skin: strip.skin } as unknown as MeshAttachment;
		const mixer = new AnimationMixer();
		mixer.clipAction(m.animations![0]!).play();
		mixer.update(0.999999);
		if (size === 4) near(box.node.position, [0, 0, 7], 'the box has moved', 1e-3);
		const p = strip.geometry.positions, posed = (posedCopy(strip.node).node.children[0]!.attachment as MeshAttachment).geometry.value.positions;
		// The end of the strip, 3 above its bone, is 3 to the left of it, now that the bone lies on its side.
		for (let i = 0; i < p.length; i += 3) if (p[i] === 0 && p[i + 1] === 6) near(posed.subarray(i, i + 3), [-3, 3, 0], 'the bent end', 1e-3);
		if (file === zipped) assert.equal(new TextDecoder().decode(await m.read!('tex/w.png')), 'picture');
	}
	await assert.rejects(() => readModel(usd, 'nothing'), /not a USD file/);
});

test('loadModel(): files next to the model, pictures once, a scene as it was after dispose()', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0)), asked: string[] = [];
	const look = (file: string, more = {}) => ({ name: file, data: { roughness: 0.5 }, maps: { baseColorTexture: { file, ...more } } }), shape = parsePLY('ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_index\nend_header\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n');
	const format: ModelReader = () => {
		const root = new SceneNode(), add = (material?: ReturnType<typeof look>) => { const node = new SceneNode(); root.add(node); return { node, geometry: shape, material }; };
		return { root, up: 'z', meters: 0.01, meshes: [add(look('tex\\w.png')), add(look('tex\\w.png', { clamp: true })), add(look('C:\\Users\\me\\x#1.png')), add(look('gone/y.png')), add(look('lost.png')), add()] };
	};
	const loadUri = async (uri: string) => {
		asked.push(uri.replace('https://example.com/', ''));
		if (/tex\/w|x%231|models\/y/.test(uri)) return png;
		if (uri.endsWith('.any')) return new Uint8Array();
		throw new Error('404');
	};
	const said: string[] = [], model = await loadModel('https://example.com/models/my%20chair.any', format, scene, renderer, { loadUri, onWarning: (w) => said.push(w) });
	assert.deepEqual(asked.sort(), ['models/gone/y.png', 'models/lost.png', 'models/my%20chair.any', 'models/tex/w.png', 'models/textures/lost.png', 'models/x%231.png', 'models/y.png']);
	assert.deepEqual([said.length, model.warnings.length, model.root.name], [1, 1, 'my chair.any']);
	assert.match(said[0]!, /without lost\.png/);
	near([...model.root.quaternion, ...model.root.scale], [-Math.SQRT1_2, 0, 0, Math.SQRT1_2, 0.01, 0.01, 0.01], 'stood up, in meters');
	const at = model.root.children.map((n) => n.attachment as MeshAttachment);
	assert.equal(new Set(at.map((a) => a.geometry)).size, 1, 'one geometry for all');
	assert.deepEqual(at.map((a) => a.material.value.baseColorTexture?.value.wrapS), ['repeat', 'clamp-to-edge', 'repeat', 'repeat', undefined, undefined]);
	model.dispose();
	assert.equal(scene.registry.liveCount, 0);
	const asIs = await buildModel(new Uint8Array(), 'a.any', format, scene, renderer, { asIs: true, castShadow: false, loadUri, onWarning: () => {} });
	assert.deepEqual([[...asIs.root.scale], (asIs.root.children[0]!.attachment as MeshAttachment).castShadow], [[1, 1, 1], false]);
	asIs.dispose();
	const stop = new AbortController();
	stop.abort(new Error('stopped'));
	await assert.rejects(() => buildModel(new Uint8Array(), 'a.any', format, scene, renderer, { signal: stop.signal, loadUri }), /stopped/);
	assert.equal(scene.registry.liveCount, 0);
});

test('exportSTL(), exportPLY(), exportOBJ(), exportUSDZ(): what is written reads back the same', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const pixels = new Uint8Array(16).fill(200), box = createBoxGeometry(1), map = uploadTexture(scene, renderer, 'map', { width: 2, height: 2, format: 'rgba8unorm-srgb', data: pixels, wrapS: 'clamp-to-edge' });
	const turn = { offset: [0.25, 0.1], scale: [2, 3], rotation: 0.5 } as const, cloth = registerMaterial(scene, 'cloth', pbrMaterial({ baseColor: [1, 1, 1, 1], roughness: 0.4, baseColorTexture: map, textureTransforms: { baseColor: turn } })), red = registerMaterial(scene, 'red', pbrMaterial({ baseColor: [1, 0, 0, 0.5], alphaMode: 'blend', metallic: 1, doubleSided: true }));
	const add = (material: typeof red, node: SceneNode, more: object = {}): SceneNode => (scene.root.add(node), node.attach({ kind: 'mesh', geometry: uploadGeometry(scene, renderer, 'box', box), material, castShadow: true, receiveShadow: true, ...more }));
	add(cloth, new SceneNode({ name: '1 box', position: [5, 0, 0], scale: [-1, 2, 1] }));
	const instances = new Float32Array(32);
	[0, 3].forEach((x, i) => instances.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1], i * 16));
	add(red, new SceneNode({ name: 'many', position: [0, 0, 7] }), { instances });
	add(red, new SceneNode({ position: [99, 0, 0], visible: false }));
	const want = [-0.5, -1, -0.5, 5.5, 1, 7.5];
	/** All triangles face away from the middle of their box: none turned inside out by the mirrored one. */
	const outward = (p: ArrayLike<number>, indices: ArrayLike<number>): void => {
		for (let i = 0; i < indices.length; i += 3) {
			const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((x) => p[indices[i + k]! * 3 + x]!)) as [number[], number[], number[]], middle = [a[2]! > 5 ? (a[0]! + b[0]! + c[0]! > 4.5 ? 3 : 0) : 5, 0, a[2]! > 5 ? 7 : 0];
			const n = [0, 1, 2].map((k) => (b[(k + 1) % 3]! - a[(k + 1) % 3]!) * (c[(k + 2) % 3]! - a[(k + 2) % 3]!) - (b[(k + 2) % 3]! - a[(k + 2) % 3]!) * (c[(k + 1) % 3]! - a[(k + 1) % 3]!));
			assert.ok(n.reduce((s, x, k) => s + x * (a[k]! - middle[k]!), 0) > 0, 'faces outward');
		}
	};
	const stl = parseSTL(exportSTL(scene.root)), mesh = parsePLY(exportPLY(scene.root)), files = await exportOBJ(scene.root, { name: 'two', onWarning: () => {} }), obj = parseOBJ(new TextDecoder().decode(files.get('two.obj')));
	for (const g of [stl, mesh, ...[obj.meshes]].flat() as (GeometryData | (typeof obj.meshes)[number])[]) {
		const own = 'geometry' in g ? g.geometry : g;
		outward(own.positions, own.indices);
	}
	for (const g of [stl, mesh]) near([...g.bounds.min, ...g.bounds.max], want, 'where it is');
	assert.deepEqual([stl.indices.length, mesh.indices.length, obj.meshes.reduce((n, m) => n + m.geometry.indices.length, 0)], [108, 108, 108]);
	near(mesh.colors!.subarray(mesh.colors!.length - 4), [1, 0, 0, 128 / 255], 'a plain color', 0.01);
	assert.deepEqual([...files.keys()], ['two.obj', 'two.mtl', 'two-0.png']);
	const mtl = parseMTL(new TextDecoder().decode(files.get('two.mtl')));
	assert.deepEqual([mtl.get('material0')!.maps.baseColorTexture!.file, mtl.get('material1')!.material.baseColor, mtl.get('material1')!.material.metallic], ['two-0.png', [1, 0, 0, 0.5], 1]);
	near([...mtl.get('material0')!.maps.baseColorTexture!.transform!.offset!, ...mtl.get('material0')!.maps.baseColorTexture!.transform!.scale!], [0.25, 0.1, 2, 3], 'the picture\'s place');

	const said: string[] = [], usdz = await exportUSDZ(scene.root, { onWarning: (w) => said.push(w) });
	// AR Quick Look reads files where they lie: not packed, each at a multiple of 64 bytes.
	const view = new DataView(usdz.buffer);
	for (let o = 0; view.getUint32(o, true) === 0x04034b50; ) {
		const start = o + 30 + view.getUint16(o + 26, true) + view.getUint16(o + 28, true);
		assert.deepEqual([start % 64, view.getUint16(o + 8, true)], [0, 0]);
		o = start + view.getUint32(o + 18, true);
	}
	const m = await readModel(usd, usdz);
	assert.deepEqual([said, m.said, m.up, m.meters, m.meshes.length], [[], [], 'y', 1, 3]);
	near(boxOf(m), want, 'USDZ');
	const [first, second] = m.meshes;
	assert.deepEqual([second!.material!.data.baseColor, second!.material!.data.alphaMode, second!.material!.data.metallic, second!.material!.data.doubleSided, first!.material!.maps!.baseColorTexture!.clamp], [[1, 0, 0, 0.5], 'blend', 1, true, true]);
	const [c, s] = [Math.cos(turn.rotation), Math.sin(turn.rotation)];
	near(first!.material!.maps!.baseColorTexture!.transform!.matrix!, [c * 2, -s * 2, s * 3, c * 3, 0.25, 0.1], 'the picture turns the same');
	near(first!.geometry.uvs!, box.uvs!, 'UVs');
	assert.equal((await unzip(usdz).get('textures/0.png')!()).length > 50, true);
});

/** One of the small files made for these tests. */
const fixture = (name: string): Uint8Array => new Uint8Array(inflateSync(Uint8Array.from(atob(FILES[name]!), (c) => c.charCodeAt(0))));
const near2 = (got: ArrayLike<number>, want: readonly number[], what: string, far = 1e-4): void => {
	assert.equal(got.length, want.length, `${what}: how many`);
	want.forEach((x, i) => assert.ok(Math.abs(got[i]! - x) <= far, `${what}: ${Array.from(got).slice(0, 16)} is not ${want.slice(0, 16)}`));
};
/** A box, around all points of a mesh where its geometry has them. */
const reach = (m: ModelMesh): number[] => { const p = m.geometry.positions; return [0, 1, 2].flatMap((k) => { const c = p.filter((_, i) => i % 3 === k); return [Math.min(...c), Math.max(...c)]; }); };
const nodeOf = (m: { root: SceneNode }, name: string): SceneNode => { const find = (n: SceneNode): SceneNode | undefined => (n.name === name ? n : n.children.map(find).find(Boolean)); return find(m.root) ?? assert.fail(`no node "${name}"`); };
/** Which way a mesh's faces turn, by its normals: 1 when all agree. */
const facing = ({ geometry: { positions: p, normals: n, indices } }: ModelMesh): number => {
	let same = 0, all = 0;
	for (let i = 0; i < indices.length; i += 3) {
		const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((x) => p[indices[i + k]! * 3 + x]!)) as [number[], number[], number[]], cross = [0, 1, 2].map((k) => (b[(k + 1) % 3]! - a[(k + 1) % 3]!) * (c[(k + 2) % 3]! - a[(k + 2) % 3]!) - (b[(k + 2) % 3]! - a[(k + 2) % 3]!) * (c[(k + 1) % 3]! - a[(k + 1) % 3]!));
		if (Math.hypot(...cross) > 1e-9) all++, (same += +(cross.reduce((s, x, k) => s + x * n[indices[i]! * 3 + k]!, 0) > 0));
	}
	return same / all;
};

test('off, vtk: polygons, colors, and the binary, packed and grid forms', async () => {
	const solid = await readModel(off, fixture('a.off'));
	assert.deepEqual([solid.meshes[0]!.geometry.indices.length, facing(solid.meshes[0]!), !!solid.meshes[0]!.geometry.colors], [18, 1, true]);
	for (const name of ['bin.vtk', 'v5.vtk', 'zip.vtp', 'raw.vtp']) {
		const m = await readModel(vtk, fixture(name));
		assert.deepEqual([m.said, m.meshes.length, m.meshes[0]!.geometry.indices.length, facing(m.meshes[0]!)], [[], 1, 18, 1], name);
		near2(reach(m.meshes[0]!), [0, 1, 0, 1, 0, 1], name);
	}
	// Two cells side by side: the wall between them doesn't show.
	const grid = await readModel(vtk, fixture('grid.vtk'));
	assert.deepEqual([grid.meshes[0]!.geometry.indices.length / 3, facing(grid.meshes[0]!)], [20, 1]);
	await assert.rejects(async () => readModel(off, 'nothing'), /not/);
});

test('lwo: layers, pictures by UVs, smoothing, subdivision; Z is turned to run the other way', async () => {
	const m = await readModel(lwo, fixture('a.lwo')), [pic, red, round] = m.meshes;
	assert.deepEqual([m.said, m.meshes.length, facing(pic!), facing(red!), facing(round!), pic!.material!.maps!.baseColorTexture!.file], [[], 3, 1, 1, 1, 'E:/crate.gif']);
	assert.deepEqual([red!.material!.data.baseColor!.map((x) => +x.toFixed(4)), red!.material!.data.doubleSided], [[0.8, 0, 0, 0.75], true]);
	assert.deepEqual([...nodeOf(m, 'two').position], [3, 0, 0]);
	assert.ok(round!.geometry.indices.length === 6 * 16 * 2 * 3 && Math.max(...round!.geometry.positions) < 0.99, 'a cube turns round');
	const at = [...pic!.geometry.positions].findIndex((_, i, p) => i % 3 === 0 && p[i] === -1 && p[i + 1] === 1 && p[i + 2] === 1) / 3;
	near2(pic!.geometry.uvs!.slice(at * 2, at * 2 + 2), [0, 0], 'a corner with a UV of its own in one face');
});

test('vrml, x3d, tds: shapes, prototypes, routes as clips, lights and cameras', async () => {
	const m = await readModel(x3d, fixture('a.x3d')), [box, flat] = m.meshes, [track] = m.animations![0]!.tracks;
	near2(reach(box!), [-0.5, 0.5, -1, 1, -1.5, 1.5], 'Box');
	assert.deepEqual([facing(box!), flat!.material!.data.doubleSided, !!flat!.geometry.colors, track!.path, track!.times.length, m.animations![0]!.duration], [1, true, true, 'rotation', 2, 2]);
	near2(track!.values, [0, 0, 0, 1, 0, Math.SQRT1_2, 0, Math.SQRT1_2], 'turns a quarter');
	const balls = await readModel(vrml, fixture('a.x3dv'));
	near2(balls.meshes.map((b) => reach(b)[1]!), [0.5, 1], 'a prototype, with a size of its own and as it is', 0.01);
	assert.deepEqual(balls.meshes[0]!.material!.data.baseColor, [0, 0, 1, 1]);
	const old = await readModel(vrml, '#VRML V2.0 utf8\nDEF A Transform { translation 1 2 3 children [ Shape { geometry Cone { height 4 bottomRadius 1 } } USE L ] }\nDEF L PointLight { location 0 1 0 }');
	near2(reach(old.meshes[0]!).slice(2, 4), [-2, 2], 'Cone');
	const lights = await readModel(tds, fixture('a.3ds')), of = (n: string): { kind: string } => nodeOf(lights, n).attachment as { kind: string };
	assert.deepEqual([of('Lamp').kind, of('Spot').kind, of('Cam').kind, (of('Lamp') as unknown as { color: number[] }).color, (of('Spot') as unknown as { direction: number[] }).direction, lights.root.children.length], ['point-light', 'spot-light', 'camera', [1, 0, 0], [0, 0, -1], 3]);
	near2(nodeOf(lights, 'Cam').quaternion, [Math.SQRT1_2, 0, 0, Math.SQRT1_2], 'looks along +Y, its top at +Z');
});

test('ldraw, md2, gcode, pdb: what each makes of a small file', async () => {
	const main = '0 FILE car.ldr\n0 Car\n1 4 0 -24 0 1 0 0 0 1 0 0 0 1 wing.dat\n1 1 40 0 0 -1 0 0 0 1 0 0 0 1 wing.dat\n0 FILE wing.dat\n0 BFC CERTIFY CCW\n4 16 0 0 0 20 0 0 20 0 20 0 0 20\n2 24 0 0 0 20 0 0\n', car = await readModel(ldraw, main, {});
	const solid = car.meshes.filter((x) => x.geometry.topology !== 'lines');
	assert.equal(solid.reduce((n, x) => n + x.geometry.indices.length / 3 * (x.instances ? x.instances.length / 16 : 1), 0), 4);
	assert.deepEqual([new Set(solid.map((x) => x.material?.data.baseColor?.join())).size, car.said.length], [2, 1], 'each has a color of its own');
	const frame = (x: number, name: string): Uint8Array => packBytes(['f32', 1, 1, 1, x, 0, 0], name.padEnd(16, '\0'), ['u8', 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 10, 0]), head = (sizes: number[]): Uint8Array => packBytes('IDP2', ['i32', 8, 64, 64, 52, ...sizes]);
	const model = await readModel(md2, packBytes(head([0, 3, 3, 1, 0, 2, 68, 68, 80, 92, 196, 196]), ['u16', 0, 0, 64, 0, 0, 64], ['u16', 0, 1, 2, 0, 1, 2], frame(0, 'run1'), frame(5, 'run2')));
	assert.deepEqual([model.meshes[0]!.geometry.indices.length, model.animations!.map((c) => c.name), model.meshes[0]!.geometry.morphTargets!.length > 0], [3, ['run'], true]);
	const print = await readModel(gcode, 'G21\nG90\nG1 X10 Y0 Z0.2 F900\nG1 X10 Y10 E1\nG1 X0 Y10 E2\nG0 X0 Y0\nG2 X10 Y0 I5 J0 E3\n');
	assert.ok(print.meshes.length >= 1 && print.meshes.every((x) => x.geometry.topology === 'lines'), 'lines');
	near2([Math.max(...print.meshes.map((x) => Math.max(...x.geometry.positions)))], [10], 'as far as it went', 0.01);
	const water = 'HETATM    1  O   HOH A   1       0.000   0.000   0.000  1.00  0.00           O\nHETATM    2  H   HOH A   1       0.960   0.000   0.000  1.00  0.00           H\nHETATM    3  H   HOH A   1      -0.240   0.930   0.000  1.00  0.00           H\nCONECT    1    2    3\nEND\n', molecule = parsePDB(water);
	assert.deepEqual([molecule.atoms.length, molecule.bonds.length], [3, 2]);
	assert.ok((await readModel(pdb, water)).meshes.some((x) => x.instances), 'balls and sticks, many at once');
});

test('rhino: meshes, curves, blocks, names, colors and materials, from versions 4 and 7', async () => {
	for (const name of ['v4.3dm', 'v7.3dm']) {
		const m = await readModel(rhino, fixture(name)), of = (n: string): ModelMesh => m.meshes.find((x) => x.node.name === n) ?? assert.fail(`${name}: no "${n}"`);
		const pyramid = of('pyramid');
		assert.deepEqual([pyramid.geometry.indices.length, facing(pyramid) > 0.6, pyramid.material!.maps!.baseColorTexture!.file.split('/').at(-1), m.up, m.meters], [18, true, 'crate.gif', 'z', 0.001], name);
		near2(reach(of('line')), [0, 20, 0, 0, 0, 0], `${name}: line`);
		const arc = of('arc').geometry.positions;
		for (let i = 0; i < arc.length; i += 3) assert.ok(Math.abs(Math.hypot(arc[i]!, arc[i + 1]!) - 5) < 0.02, `${name}: arc`);
		assert.deepEqual(of('arc').material!.data.baseColor!.slice(0, 3), [1, 0, 0], `${name}: a color of its own`);
		const inner = m.meshes.filter((x) => x.node.name === 'inner');
		assert.equal(inner.length, 1, `${name}: the block's mesh shows where the block is, and only there`);
		m.root.updateWorldMatrices();
		near2(inner[0]!.node.worldMatrix.slice(12, 15), [0, 50, 0], `${name}: block`);
		assert.deepEqual([inner[0]!.material!.data.alphaMode, inner[0]!.material!.data.baseColor![3]], ['blend', 0.5], `${name}: glass`);
	}
});

test('fbx of version 6, and what USD files have besides meshes', async () => {
	const six = await readModel(fbx, fixture('six.fbx'), { 'white.jpg': new Uint8Array() });
	assert.deepEqual([six.meshes.length, six.meshes.map((x) => x.material!.name), six.meshes[1]!.material!.maps!.baseColorTexture!.file, six.meters], [2, ['Red', 'Pic'], 'white.jpg', 0.01]);
	assert.equal((nodeOf(six, 'Bulb').attachment as { kind: string }).kind, 'spot-light');
	const move = six.animations![0]!.tracks.find((t) => t.path === 'translation')!;
	near2([move.values[0]!, move.values.at(-3)!], [100, 300], 'its keys');
	const m = await readModel(usd, fixture('all.usda'), { 'sub.usda': fixture('sub.usda'), 'anim.usda': fixture('anim.usda') }), kind = (n: string): string => (nodeOf(m, n).attachment as { kind: string }).kind;
	assert.deepEqual(['Bulb', 'Sun', 'Panel', 'Sky', 'Cam'].map(kind), ['point-light', 'directional-light', 'rect-area-light', 'ambient-light', 'camera']);
	const cage = m.meshes.find((x) => x.node.name === 'Cage')!, top = [...cage.geometry.positions].filter((_, i) => i % 3 === 1);
	assert.ok(cage.geometry.indices.length === 576 && Math.max(...top) === 1 && Math.min(...top) > -0.9, 'a creased edge stays, the rest turns round');
	near2(cage.material!.data.baseColor!, [0.25, 0.3, 0.7, 1], 'a MaterialX color, multiplied');
	const bowl = m.meshes.find((x) => x.node.name === 'Bowl')!.geometry.positions;
	for (let i = 0; i < bowl.length; i += 3) assert.ok(Math.abs(Math.hypot(bowl[i]! + 2, bowl[i + 1]!) - 1) < 1e-3, 'a quarter of a pipe');
	assert.deepEqual(m.meshes.filter((x) => x.geometry.topology === 'lines').map((x) => x.node.name), ['Hair', 'Loop']);
});

test('materialx: a surface with what it mixes, as a material by name', async () => {
	const m = await readModel(materialx, `<?xml version="1.0"?><materialx version="1.38"><standard_surface name="S" type="surfaceshader"><input name="base" type="float" value="1"/><input name="base_color" type="color3" nodename="mul"/><input name="specular_roughness" type="float" value="0.3"/><input name="metalness" type="float" value="1"/></standard_surface><multiply name="mul" type="color3"><input name="in1" type="color3" value="0.5, 1, 1"/><input name="in2" type="float" value="0.5"/></multiply><surfacematerial name="Copper" type="material"><input name="surfaceshader" type="surfaceshader" nodename="S"/></surfacematerial></materialx>`);
	assert.deepEqual([m.meshes.length, m.materials!.map((x) => x.name), m.materials![0]!.data.metallic, m.materials![0]!.data.roughness], [0, ['Copper'], 1, 0.3]);
	near2(m.materials![0]!.data.baseColor!, [0.25, 0.5, 0.5, 1], 'its color');
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const loaded = await buildModel(new TextEncoder().encode('<materialx version="1.38"><open_pbr_surface name="S" type="surfaceshader"><input name="coat_weight" type="float" value="1"/></open_pbr_surface><surfacematerial name="M" type="material"><input name="surfaceshader" type="surfaceshader" nodename="S"/></surfacematerial></materialx>'), 'https://example.com/m.mtlx', materialx, scene, renderer, { physical: physicalMaterial });
	assert.deepEqual([loaded.materials.get('M')!.value.shading, loaded.materials.get('M')!.value.clearcoat], ['physical', 1]);
	loaded.dispose();
});

test('svg: paths, holes, lines, styles, transforms and uses', async () => {
	const said: string[] = [], shapes = parseSVG(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><style>.b{fill:#00f;stroke:none} #big{stroke-width:4}</style><defs><rect id="r" width="10" height="10"/></defs>
		<path id="ring" fill-rule="evenodd" d="M0 0h20v20h-20zM5 5h10v10h-10z"/><g transform="translate(50 0) scale(2)" class="b"><use href="#r" x="5"/></g>
		<circle id="big" cx="50" cy="50" r="10" fill="none" stroke="rgb(255,0,0)" stroke-opacity=".5"/><path id="arc" d="M10 80a10 10 0 0120 0"/><text>hi</text><rect width="5" height="5" display="none"/></svg>`, (w) => said.push(w));
	assert.deepEqual([shapes.map((s) => s.name), said.length], [['ring', 'r', 'big', 'arc'], 1]);
	const [ring, box, circle, arc] = shapes as [typeof shapes[0], typeof shapes[0], typeof shapes[0], typeof shapes[0]], cover = (p: readonly (readonly number[])[]): number => { let sum = 0; for (let i = 0; i < p.length; i += 3) sum += Math.abs((p[i + 1]![0]! - p[i]![0]!) * (p[i + 2]![1]! - p[i]![1]!) - (p[i + 2]![0]! - p[i]![0]!) * (p[i + 1]![1]! - p[i]![1]!)) / 2; return sum; };
	assert.deepEqual([ring.areas.length, ring.areas[0]!.holes.length, box.fillColor], [1, 1, [0, 0, 1, 1]]);
	assert.deepEqual([Math.min(...box.areas[0]!.outline.map((p) => p[0])), Math.max(...box.areas[0]!.outline.map((p) => p[0]))], [60, 80]);
	near2([cover(circle.stroke)], [2 * Math.PI * 10 * 4], 'a ring as wide as its line, with nothing twice', 1);
	assert.deepEqual(circle.strokeColor, [1, 0, 0, 0.5]);
	near2([Math.min(...arc.areas[0]!.outline.map((p) => p[1]))], [70], 'an arc whose flags run together', 0.01);
	const { geometry } = { geometry: extrudeSVG(ring, { depth: 3 })[0]! };
	near2([geometry.bounds.max[1], geometry.bounds.min[1]], [0, -20], 'stands up');
	const m = await readModel(svg, '<svg><rect width="4" height="4" fill="red"/><path d="M0 0L4 4" stroke="#fff"/></svg>');
	assert.deepEqual([m.meshes.length, facing(m.meshes[0]!), m.meshes[1]!.node.position[2] > m.meshes[0]!.node.position[2]], [2, 1, true]);
});

test('applyMDD(): a baked simulation as blend shapes, for a mesh whose vertices were split', () => {
	const mesh = createBoxGeometry(2), corners = [[-1, -1, -1], [1, -1, -1], [-1, 1, -1], [1, 1, -1], [-1, -1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, 1]], view = new DataView(new ArrayBuffer(8 + 8 + 2 * 8 * 12));
	view.setInt32(0, 2), view.setInt32(4, 8), view.setFloat32(12, 1.5);
	[0, 1].forEach((f) => corners.forEach((p, i) => p.forEach((x, k) => view.setFloat32(16 + (f * 8 + i) * 12 + k * 4, x + (f && k === 1 ? 3 + i : 0)))));
	const { geometry, clipFor } = applyMDD(mesh, view.buffer), clip = clipFor(new SceneNode()), moved = geometry.morphTargets![1]!.positions!;
	assert.deepEqual([geometry.morphTargets!.length, clip.duration, [...clip.tracks[0]!.values], Math.max(...geometry.morphTargets![0]!.positions!.map(Math.abs))], [2, 1.5, [1, 0, 0, 1], 0]);
	for (let i = 0; i < moved.length; i += 3) near2(moved.slice(i, i + 3), [0, 3 + corners.findIndex((c) => c.every((x, k) => x === mesh.positions[i + k])), 0], 'each vertex goes with its point');
	assert.throws(() => applyMDD(mesh, new Uint8Array(12)), /MDD/);
});

test('exportUSDZ(): skins, blend shapes and an animation read back as they move', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const plain = createBoxGeometry(1), count = plain.positions.length / 3, joints = new Uint16Array(count * 4), weights = new Float32Array(count * 4), up = new Float32Array(count * 3);
	// Weights that don't add up to 1, which USD would take as they are.
	for (let i = 0; i < count; i++) (joints[i * 4 + 1] = 1), (weights[i * 4 + +(plain.positions[i * 3 + 1]! > 0)] = 1.5), (up[i * 3] = plain.positions[i * 3 + 1]! > 0 ? 1 : 0);
	const look = registerMaterial(scene, 'm', pbrMaterial({})), top = new SceneNode({ name: 'top', scale: [0.01, 0.01, 0.01], position: [1, 0, 0] }), hip = new SceneNode({ name: 'bone', position: [0, -50, 0] }), knee = new SceneNode({ name: 'bone', position: [0, 50, 0] });
	const inverse = new Float32Array(32);
	[-50, 0].forEach((y, i) => inverse.set([100, 0, 0, 0, 0, 100, 0, 0, 0, 0, 100, 0, 0, -y, 0, 1], i * 16));
	const body = new SceneNode({ name: 'body' }), face = new SceneNode({ name: 'face', position: [500, 0, 0], scale: [100, 100, 100] });
	scene.add(top), top.add(hip), hip.add(knee), top.add(body), top.add(face);
	const rigged = { ...plain, joints, weights }, soft = { ...plain, morphTargets: [{ name: 'lean', positions: up }] };
	body.attach({ kind: 'mesh', geometry: uploadGeometry(scene, renderer, 'a', rigged), material: look, castShadow: true, receiveShadow: true, skin: { joints: [hip, knee], inverseBindMatrices: inverse } });
	face.attach({ kind: 'mesh', geometry: uploadGeometry(scene, renderer, 'b', soft), material: look, castShadow: true, receiveShadow: true, morphWeights: new Float32Array(1) });
	const clip: AnimationClip = { name: 'go', duration: 2, tracks: [
		{ target: knee, path: 'rotation', interpolation: 'LINEAR', times: new Float32Array([0, 2]), values: new Float32Array([0, 0, 0, 1, 0, 0, 1, 0]) },
		{ target: face, path: 'weights', interpolation: 'STEP', times: new Float32Array([0, 1]), values: new Float32Array([0, 1]) },
		{ target: top, path: 'translation', interpolation: 'CUBICSPLINE', times: new Float32Array([0, 2]), values: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0]) },
	] };
	const said: string[] = [], file = await exportUSDZ(scene.root, { animation: clip, onWarning: (w) => said.push(w) });
	using scene2 = new SceneGraph();
	const back = await buildModel(file, 'https://example.com/a.usdz', usd, scene2, renderer, { onWarning: (w) => said.push(w) });
	assert.deepEqual([said, back.animations.length, back.animations[0]!.duration], [[], 1, 2]);
	const mixers = [new AnimationMixer(), new AnimationMixer()];
	mixers[0]!.clipAction(clip).play(), mixers[1]!.clipAction(back.animations[0]!).play();
	/** Where every vertex of a scene is, in some order that both have. */
	const points = (s: SceneGraph): string[] => {
		const out: string[] = [], visit = (n: SceneNode): void => { const a = n.attachment, m = n.worldMatrix; if (a?.kind === 'mesh') { const p = a.geometry.value.positions; for (let i = 0; i < p.length; i += 3) out.push([0, 1, 2].map((k) => (Math.round((m[k]! * p[i]! + m[4 + k]! * p[i + 1]! + m[8 + k]! * p[i + 2]! + m[12 + k]!) * 200) / 200 + 0).toFixed(3)).join()); } n.children.forEach(visit); };
		visit(posedCopy(s.root).node);
		return out.sort();
	};
	const seen = new Set<string>();
	for (const t of [0, 0.7, 1.31, 1.99]) {
		mixers.forEach((m) => m.setTime(t));
		const want = points(scene), got = points(scene2), far = want.map((w, i) => Math.max(...w.split(',').map((x, k) => Math.abs(+x - +got[i]!.split(',')[k]!))));
		assert.ok(got.length === want.length && Math.max(...far) <= 0.0101, `at ${t}: off by ${Math.max(...far)}`);
		seen.add(want.join());
	}
	assert.equal(seen.size, 4, 'it moves');
	const text = new TextDecoder().decode(await unzip(file).get('model.usda')!());
	assert.ok(text.includes('SkelRoot') && !/jointWeights = \[[^\]]*1\.5/.test(text));
});

test('splats: every format gives the same cloud', async () => {
	const read = async (name: string): Promise<SplatData> => (name.endsWith('ksplat') ? ksplat : name.endsWith('spz') ? spz : splatPLY)(fixture(name)), want = await read('d0.ply'), sides = await read('d3.ply');
	assert.deepEqual([want.count, want.degree, sides.degree, want.down], [40, 0, 3, true]);
	/** A splat of `b` for each of `a`: KSPLAT files keep them by place. */
	const match = (a: SplatData, b: SplatData): number[] => Array.from({ length: a.count }, (_, i) => { let best = 0, least = Infinity; for (let j = 0; j < b.count; j++) { const d = Math.hypot(...[0, 1, 2].map((k) => a.positions[i * 3 + k]! - b.positions[j * 3 + k]!)); if (d < least) (least = d), (best = j); } return best; });
	for (const [name, place, size, color, side] of [['d3.ply', 0, 0, 0, 0], ['k0.ksplat', 0, 1e-9, 1, 0], ['k1.ksplat', 1e-4, 1e-7, 1, 2], ['k2.ksplat', 1e-4, 1e-7, 1, 3], ['p2.compressed.ply', 5e-4, 5e-6, 3, 5], ['v1.spz', 4e-4, 2e-5, 6, 0], ['v2.spz', 3e-4, 2e-5, 6, 2]] as const) {
		const got = await read(name), to = match(want, got), degree = got.degree!;
		assert.equal(got.count, 40, name);
		to.forEach((j, i) => {
			near2(got.positions.slice(j * 3, j * 3 + 3), [...want.positions.slice(i * 3, i * 3 + 3)], `${name}: place`, place);
			near2(got.shapes.slice(j * 6, j * 6 + 6), [...want.shapes.slice(i * 6, i * 6 + 6)], `${name}: shape`, size);
			near2(got.colors.slice(j * 4, j * 4 + 4), [...want.colors.slice(i * 4, i * 4 + 4)], `${name}: color`, color);
			const n = [0, 9, 24, 45][degree]!;
			if (n) near2(got.harmonics!.slice(j * degree * 16, j * degree * 16 + n), [...sides.harmonics!.slice(i * 48, i * 48 + n)], `${name}: sides`, side);
		});
	}
	assert.deepEqual([(await read('v2.spz')).down, (await read('v2.spz')).antialiased], [false, false]);
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const cloud = createSplats(scene, renderer, sides);
	assert.ok(cloud.count === 40 && scene.root.children.includes(cloud.node));
	// Another scene's camera leaves its order alone; its own sorts it.
	const order = (cloud.node.attachment as MeshAttachment).instances!, view = (s: SceneGraph): void => {
		const cam = new SceneNode({ name: 'Eye', position: [0, 0, 9], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 50, reverseZ: false } });
		s.add(cam), renderer.render(s, cam, 1), s.root.remove(cam);
	};
	view(new SceneGraph());
	assert.ok(order.every((v) => v === -1), 'sorted by the camera of a scene it is not in');
	view(scene);
	assert.deepEqual([...order.subarray(0, 40)].sort((a, b) => a - b), Array.from({ length: 40 }, (_, i) => i));
	cloud.dispose();
	assert.deepEqual([scene.root.children.length, scene.registry.liveCount], [0, 0]);
	await assert.rejects(async () => splat(new Uint8Array(33)), /\.splat/);
	await assert.rejects(async () => splatPLY(new TextEncoder().encode('ply\nformat ascii 1.0\nend_header\n')), /binary/);
});

/** How much surface meshes have, and what they enclose. */
const bulk = (meshes: readonly ModelMesh[], place: (m: ModelMesh) => ArrayLike<number> = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]): [area: number, volume: number] => {
	let area = 0, volume = 0;
	for (const mesh of meshes) {
		const { positions: p, indices } = mesh.geometry, w = place(mesh), at = (i: number): number[] => [0, 1, 2].map((k) => w[k]! * p[i * 3]! + w[4 + k]! * p[i * 3 + 1]! + w[8 + k]! * p[i * 3 + 2]! + w[12 + k]!);
		for (let i = 0; i < indices.length; i += 3) {
			const [a, b, c] = [at(indices[i]!), at(indices[i + 1]!), at(indices[i + 2]!)] as [number[], number[], number[]], u = b.map((x, k) => x - a[k]!), v = c.map((x, k) => x - a[k]!), n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
			(area += Math.hypot(...n) / 2), (volume += n.reduce((s, x, k) => s + x * a[k]!, 0) / 6);
		}
	}
	return [area, volume];
};
const about = (got: number, want: number, what: string, share = 0.01): void => assert.ok(Math.abs(got - want) <= Math.abs(want) * share, `${what}: ${got} is not about ${want}`);
const worldOf = (m: { root: SceneNode }) => (m.root.updateWorldMatrices(), (x: ModelMesh): ArrayLike<number> => x.node.worldMatrix);

test('step: a solid with curved faces, its units, name and color', async () => {
	const m = await readModel(step, `ISO-10303-21;
HEADER;FILE_DESCRIPTION((''),'2;1');FILE_NAME('','',(''),(''),'','','');FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));ENDSEC;
DATA;
#1=CARTESIAN_POINT('',(0.,0.,0.));#2=CARTESIAN_POINT('',(0.,0.,5.));#3=CARTESIAN_POINT('',(2.,0.,0.));#4=CARTESIAN_POINT('',(2.,0.,5.));
#5=DIRECTION('',(0.,0.,1.));#6=DIRECTION('',(1.,0.,0.));#7=AXIS2_PLACEMENT_3D('',#1,#5,#6);#8=AXIS2_PLACEMENT_3D('',#2,#5,#6);
#9=VERTEX_POINT('',#3);#10=VERTEX_POINT('',#4);#11=CIRCLE('',#7,2.);#12=CIRCLE('',#8,2.);#13=VECTOR('',#5,1.);#14=LINE('',#3,#13);
#15=EDGE_CURVE('',#9,#9,#11,.T.);#16=EDGE_CURVE('',#10,#10,#12,.T.);#17=EDGE_CURVE('',#9,#10,#14,.T.);
#18=ORIENTED_EDGE('',*,*,#15,.T.);#19=ORIENTED_EDGE('',*,*,#17,.T.);#20=ORIENTED_EDGE('',*,*,#16,.F.);#21=ORIENTED_EDGE('',*,*,#17,.F.);
#22=EDGE_LOOP('',(#18,#19,#20,#21));#23=FACE_OUTER_BOUND('',#22,.T.);#24=CYLINDRICAL_SURFACE('',#7,2.);#25=ADVANCED_FACE('',(#23),#24,.T.);
#26=ORIENTED_EDGE('',*,*,#16,.T.);#27=EDGE_LOOP('',(#26));#28=FACE_OUTER_BOUND('',#27,.T.);#29=PLANE('',#8);#30=ADVANCED_FACE('',(#28),#29,.T.);
#31=ORIENTED_EDGE('',*,*,#15,.F.);#32=EDGE_LOOP('',(#31));#33=FACE_OUTER_BOUND('',#32,.T.);#34=PLANE('',#7);#35=ADVANCED_FACE('',(#33),#34,.F.);
#36=CLOSED_SHELL('',(#25,#30,#35));#37=MANIFOLD_SOLID_BREP('pin',#36);
#40=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));#41=(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.));#42=(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT());
#43=(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNIT_ASSIGNED_CONTEXT((#40,#41,#42))REPRESENTATION_CONTEXT('',''));
#44=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#7,#37),#43);#45=APPLICATION_CONTEXT('');#46=PRODUCT_CONTEXT('',#45,'');#47=PRODUCT('Pin','Pin','',(#46));
#48=PRODUCT_DEFINITION_FORMATION('','',#47);#49=PRODUCT_DEFINITION_CONTEXT('',#45,'');#50=PRODUCT_DEFINITION('','',#48,#49);#51=PRODUCT_DEFINITION_SHAPE('','',#50);#52=SHAPE_DEFINITION_REPRESENTATION(#51,#44);
#60=COLOUR_RGB('',1.,0.,0.);#61=FILL_AREA_STYLE_COLOUR('',#60);#62=FILL_AREA_STYLE('',(#61));#63=SURFACE_STYLE_FILL_AREA(#62);#64=SURFACE_SIDE_STYLE('',(#63));#65=SURFACE_STYLE_USAGE(.BOTH.,#64);#66=PRESENTATION_STYLE_ASSIGNMENT((#65));#67=STYLED_ITEM('',(#66),#37);
#68=MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(#67),#43);
ENDSEC;END-ISO-10303-21;`, {}), [area, volume] = bulk(m.meshes, worldOf(m));
	assert.deepEqual([m.said, m.up, m.meters, m.meshes[0]!.material!.data.baseColor!.slice(0, 3)], [[], 'z', 0.001, [1, 0, 0]]);
	about(area, 28 * Math.PI, 'surface'), about(volume, 20 * Math.PI, 'volume', 0.02);
	assert.ok(m.meshes.every((x) => facing(x) === 1), 'normals and faces agree');
	assert.ok(nodeOf(m, 'Pin'));
});

test('iges: a surface cut by a curve, from lines of 80 letters', async () => {
	// A sheet of 4 by 4 (a NURBS surface), of which a circle of radius 1 is left out.
	const parts: [type: number, data: string, form?: number][] = [
		[128, '128,1,1,1,1,0,0,1,0,0,0.,0.,1.,1.,0.,0.,1.,1.,1.,1.,1.,1.,0.,0.,0.,4.,0.,0.,0.,4.,0.,4.,4.,0.,0.,1.,0.,1.;'],
		[102, '102,4,5,7,9,11;'], [110, '110,0.,0.,0.,4.,0.,0.;'], [110, '110,4.,0.,0.,4.,4.,0.;'], [110, '110,4.,4.,0.,0.,4.,0.;'], [110, '110,0.,4.,0.,0.,0.,0.;'],
		[142, '142,0,1,0,3,2;'], [100, '100,0.,2.,2.,3.,2.,3.,2.;'], [142, '142,0,1,0,15,2;'], [144, '144,1,1,1,13,17;'],
	];
	const line = (text: string, kind: string, n: number): string => `${text.padEnd(72)}${kind}${`${n}`.padStart(7)}`, eight = (...n: (number | string)[]): string => n.map((x) => `${x}`.padStart(8)).join('');
	const rows: string[] = [], where = parts.map(([, data], i) => { const from = rows.length + 1; for (let o = 0; o < data.length; o += 64) rows.push(line(`${data.slice(o, o + 64).padEnd(64)}${`${i * 2 + 1}`.padStart(8)}`, 'P', rows.length + 1)); return [from, rows.length + 1 - from]; });
	const file = [line('', 'S', 1), line('1H,,1H;,,,,,32,38,6,308,15,,1.,2,2HMM,1,0.01,,0.001,4.;', 'G', 1), ...parts.flatMap(([type, , form = 0], i) => [line(eight(type, where[i]![0]!, 0, 0, 0, 0, 0, 0, i === parts.length - 1 ? '00000000' : '00010000'), 'D', i * 2 + 1), line(eight(type, 0, 0, where[i]![1]!, form, '', '', '', 0), 'D', i * 2 + 2)]), ...rows, line(`S${'1'.padStart(7)}G${'1'.padStart(7)}D${`${parts.length * 2}`.padStart(7)}P${`${rows.length}`.padStart(7)}`, 'T', 1)].join('\n');
	const m = await readModel(iges, file, {});
	assert.deepEqual([m.said, m.meters], [[], 0.001]);
	about(bulk(m.meshes)[0], 16 - Math.PI, 'surface');
});

test('ifc: a wall with an opening in it, on its storey, with its color', async () => {
	const m = await readModel(ifc, `ISO-10303-21;
HEADER;FILE_DESCRIPTION((''),'2;1');FILE_NAME('','',(''),(''),'','','');FILE_SCHEMA(('IFC4'));ENDSEC;
DATA;
#1=IFCCARTESIANPOINT((0.,0.,0.));#2=IFCAXIS2PLACEMENT3D(#1,$,$);#3=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#2,$);#4=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);#5=IFCUNITASSIGNMENT((#4));
#6=IFCPROJECT('a',$,'House',$,$,$,$,(#3),#5);#7=IFCCARTESIANPOINT((0.,0.,3000.));#8=IFCAXIS2PLACEMENT3D(#7,$,$);#9=IFCLOCALPLACEMENT($,#8);#10=IFCBUILDINGSTOREY('b',$,'First',$,$,#9,$,$,.ELEMENT.,3000.);
#11=IFCRELAGGREGATES('c',$,$,$,#6,(#10));#12=IFCLOCALPLACEMENT(#9,#2);#13=IFCDIRECTION((0.,0.,1.));
#14=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,4000.,200.);#15=IFCEXTRUDEDAREASOLID(#14,#2,#13,3000.);#16=IFCSHAPEREPRESENTATION(#3,'Body','SweptSolid',(#15));#17=IFCPRODUCTDEFINITIONSHAPE($,$,(#16));#18=IFCWALL('d',$,'Wall',$,$,#12,#17,$,$);
#19=IFCRELCONTAINEDINSPATIALSTRUCTURE('e',$,$,$,(#18),#10);
#20=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,1000.,600.);#21=IFCCARTESIANPOINT((0.,0.,1000.));#22=IFCAXIS2PLACEMENT3D(#21,$,$);#23=IFCLOCALPLACEMENT(#12,#22);#24=IFCEXTRUDEDAREASOLID(#20,#2,#13,1000.);#25=IFCSHAPEREPRESENTATION(#3,'Body','SweptSolid',(#24));#26=IFCPRODUCTDEFINITIONSHAPE($,$,(#25));
#27=IFCOPENINGELEMENT('f',$,'Hole',$,$,#23,#26,$,.OPENING.);#28=IFCRELVOIDSELEMENT('g',$,$,$,#18,#27);
#30=IFCCOLOURRGB($,0.,0.,1.);#31=IFCSURFACESTYLERENDERING(#30,0.5,$,$,$,$,$,$,.FLAT.);#32=IFCSURFACESTYLE($,.BOTH.,(#31));#33=IFCSTYLEDITEM(#15,(#32),$);
ENDSEC;END-ISO-10303-21;`, {}), [, volume] = bulk(m.meshes, worldOf(m));
	assert.deepEqual([m.said, m.meshes.length, m.meshes[0]!.material!.data.baseColor], [[], 1, [0, 0, 1, 0.5]]);
	about(volume * m.meters! ** 3, 4 * 0.2 * 3 - 0.2, 'what is left of the wall', 1e-5);
	let up: SceneNode | null = m.meshes[0]!.node;
	const over: string[] = [];
	for (; up; up = up.parent) over.push(up.name);
	assert.ok(over.indexOf('Wall') < over.indexOf('First') && over.includes('Wall'), over.join());
	about(Math.max(...m.meshes[0]!.geometry.positions.filter((_, i) => i % 3 === 2)) * m.meters! + m.meshes[0]!.node.worldMatrix[14]! * m.meters!, 6, 'on its storey', 1e-5);
});

test('nrrd: numbers in every form, the surface in a volume and slices of it', async () => {
	const head = (type: string, encoding: string, size = 2): string => `NRRD0004\n# made for this\ntype: ${type}\ndimension: 3\nsizes: ${size} ${size} ${size}\nspacings: 1 1 2\nendian: big\nencoding: ${encoding}\n\n`, bytes = (a: string, b: Uint8Array): Uint8Array => { const t = new TextEncoder().encode(a), out = new Uint8Array(t.length + b.length); out.set(t), out.set(b, t.length); return out; };
	const big = new Uint8Array(16);
	[1, -2, 3, 4, 5, 6, 7, 300].forEach((x, i) => new DataView(big.buffer).setInt16(i * 2, x));
	for (const file of [bytes(head('short', 'raw'), big), bytes(head('int16', 'gzip'), new Uint8Array(gzipSync(big))), bytes(head('short', 'bzip2'), Uint8Array.from(atob('QlpoOTFBWSZTWQUyJHIAAABQAO+AAAQAAaAAMQAwIAbUIvNQmc6PF3JFOFCQBTIkcg=='), (c) => c.charCodeAt(0))), bytes(head('short', 'ascii'), new TextEncoder().encode('1 -2 3 4\n5 6 7 300\n')), bytes(head('short', 'hex'), new TextEncoder().encode([...big].map((x) => x.toString(16).padStart(2, '0')).join('')))]) assert.deepEqual(Array.from((await parseNRRD(file)).data), [1, -2, 3, 4, 5, 6, 7, 300]);
	const n = 21, ball = Uint8Array.from({ length: n ** 3 }, (_, i) => Math.max(0, 200 - 14 * Math.hypot((i % n) - 10, (Math.floor(i / n) % n) - 10, Math.floor(i / n / n) - 10))), volume = await parseNRRD(bytes(head('uchar', 'raw', n), ball)), surface = volumeSurface(volume, 102);
	const [, inside] = bulk([{ geometry: surface } as ModelMesh]);
	about(inside, (4 / 3) * Math.PI * 7 ** 3, 'a ball of radius 7, in steps', 0.03);
	near2([volume.matrix[0]!, volume.matrix[5]!, volume.matrix[10]!], [1, 1, 2], 'and how long those are');
	const slice = volumeSlice(volume, 'z', 10);
	assert.deepEqual([slice.width, slice.height], [n, n]);
	assert.equal((await readModel(nrrd, bytes(head('uchar', 'raw', n), ball))).meshes.length, 1);
});

test('rhino: solids without a mesh for them', async () => {
	const m = await readModel(rhino, fixture('solid.3dm')), of = (n: string): [number, number] => bulk(m.meshes.filter((x) => x.node.name === n));
	assert.deepEqual(m.said, []);
	about(of('ball')[0], 100 * Math.PI, 'surface of the ball', 0.015), about(of('ball')[1], (500 / 3) * Math.PI, 'the ball', 0.02);
	about(of('plate')[1], (80 - 4 * Math.PI) * 5, 'the plate with a hole');
});

test('rhino: SubDs without a mesh for them', async () => {
	const m = await readModel(rhino, fixture('subd.3dm')), [area, volume] = bulk(m.meshes);
	assert.deepEqual([m.said, m.meshes.length], [[], 1]);
	// As Rhino's own code has it.
	about(area, 210.8, 'surface', 1e-3), about(volume, 292.96, 'volume', 1e-3);
	assert.ok(m.meshes.every((x) => facing(x) === 1));
});

/** IGES: each part's type, form, numbers, and how it is used and moved. */
const igesOf = (parts: readonly (readonly [type: number, form: number, values: readonly (number | string)[], how?: { readonly use?: string; readonly move?: number }])[]): string => {
	const eight = (...n: (number | string)[]): string => n.map((x) => `${x}`.padStart(8)).join(''), rows: string[] = [], where: string[] = [];
	parts.forEach(([type, form, values, { use = '00000000', move = 0 } = {}], i) => {
		const lines = `${[type, ...values].join()};`.match(/.{1,64}/g)!, of = i * 2 + 1;
		where.push(`${eight(type, rows.length + 1, 0, 0, 0, 0, move, 0)}${use}D${`${of}`.padStart(7)}`, `${eight(type, 0, 0, lines.length, form, '', '', '', 0)}D${`${of + 1}`.padStart(7)}`);
		for (const text of lines) rows.push(`${text.padEnd(64)}${eight(of)}P${`${rows.length + 1}`.padStart(7)}`);
	});
	return [`${''.padEnd(72)}S      1`, `${'1H,,1H;,,,,,32,38,6,308,15,,1.,2,2HMM,1,0.01,,0.001,40.;'.padEnd(72)}G      1`, ...where, ...rows, `${`S      1G      1D${`${where.length}`.padStart(7)}P${`${rows.length}`.padStart(7)}`.padEnd(72)}T      1`].join('\n');
};
const PART = { use: '00010000' };

test('iges: solids made of blocks, balls and what is turned or pulled, joined and cut', async () => {
	const PI = Math.PI;
	for (const [name, want, parts] of [
		['a wedge', 15, [[152, 0, [4, 2, 3, 1]]]],
		['a pipe', PI * 20, [[154, 0, [5, 2, 1, 0, 0, 1, 0, 0]]]],
		['a cone', PI * 7, [[156, 0, [3, 2, 1, 0, 0, 0, 0, 0, 1]]]],
		['an ellipsoid', PI * 8, [[168, 0, [1, 2, 3, 1, 0, 0]]]],
		['a turned circle', 2 * PI * PI * 3, [[100, 0, [0, 3, 0, 4, 0, 4, 0], PART], [162, 1, [1, 1, 0, 0, 0, 0, 1, 0]]]],
		['a block with a hole', 64 - PI * 4, [[150, 0, [4, 4, 4], PART], [154, 0, [4, 1, 2, 2, 0, 0, 0, 1], PART], [180, 0, [3, -1, -3, 3]]]],
		['a wall on a foot, flush, and a peg through both', 8 + 8 + 4 + PI * 0.25, [[150, 0, [4, 2, 1], PART], [150, 0, [1, 2, 5], PART], [150, 0, [2, 2, 1, 4], PART], [150, 0, [2, 2, 1, 4], PART], [154, 0, [2, 0.5, 2, 1, 0], PART], [180, 0, [9, -1, -3, 1, -5, 1, -7, 1, -9, 1]]]],
		['one in another place', PI * (32 / 3), [[158, 0, [1], PART], [308, 0, [0, '3Hsub', 1, 1], { use: '00000200' }], [408, 0, [3, 30, 0, 0, 2]]]],
	] as const) {
		const m = await readModel(iges, igesOf(parts)), [, volume] = bulk(m.meshes, worldOf(m));
		assert.deepEqual(m.said, [], name);
		about(volume, want, name, 0.02);
		if (want === PI * (32 / 3)) about(worldOf(m)(m.meshes[0]!)[12]!, 30, 'and there it is', 1e-5);
	}
});

const TINY_FONT = (): Font => parseFont(new Uint8Array(inflateSync(Uint8Array.from(atob(TINY), (c) => c.charCodeAt(0)))));
const withFont = async (format: ModelReader, file: string, font?: Font): Promise<Model & { said: string[] }> => { const said: string[] = []; return { ...(await format(new TextEncoder().encode(file), { read: async () => assert.fail(), warn: (m) => void said.push(m), subdivide: 1, ...(font ? { font } : {}) })), said }; };

const PLAIN_LETTERS = 'there are no fonts here, so the words are drawn in plain lines: give loadModel() a font for them';
/** As on a computer with these fonts, or none: Node's way to its files is another meanwhile. */
const withFonts = async <T>(fonts: Readonly<Record<string, () => Uint8Array>> | undefined, run: () => Promise<T>): Promise<T> => {
	const host = (globalThis as unknown as { process: { getBuiltinModule: unknown } }).process, had = host.getBuiltinModule;
	host.getBuiltinModule = fonts && ((name: string) => name === 'node:fs' && { readdirSync: (dir: string) => (dir === '/usr/share/fonts' ? Object.keys(fonts) : assert.fail()), readFileSync: (path: string) => fonts[path.slice('/usr/share/fonts/'.length)]!() });
	try { return await run(); } finally { host.getBuiltinModule = had; }
};

test('words without a browser: in the fonts of the computer, or else in plain lines', async () => {
	const drawing = '<svg viewBox="0 0 100 100"><text y="50" font-size="20" font-family="Arial">H</text></svg>', tiny = (): Uint8Array => new Uint8Array(inflateSync(Uint8Array.from(atob(TINY), (c) => c.charCodeAt(0))));
	const plain = await withFonts(undefined, () => withFont(svg, drawing)), [x0, x1, y0, y1] = reach(plain.meshes[0]!) as [number, number, number, number];
	assert.deepEqual([plain.said, plain.meshes.length], [[PLAIN_LETTERS], 1]);
	assert.ok(x0 >= 0 && x1 > 5 && x1 < 20 && Math.abs(y0 + 50) < 2 && y1 > -40 && y1 < -30, `an H on its line: ${[x0, x1, y0, y1]}`);
	const given = await withFont(svg, drawing.replace('>H<', '>ab<'), TINY_FONT()), found = await withFonts({ 'truetype/Arial.ttf': tiny, 'broken/Helvetica.ttf': () => new Uint8Array(9) }, () => withFont(svg, drawing.replace('>H<', '>ab<').replace('Arial', 'Helvetica, serif')));
	assert.deepEqual([found.said, reach(found.meshes[0]!)], [[], reach(given.meshes[0]!)], 'as if it were given');
	assert.deepEqual((await withFonts({}, () => withFont(svg, drawing))).said, [PLAIN_LETTERS], 'a computer without fonts');
});

test('iges, step: dimensions and notes, with the letters of a font', async () => {
	const file = igesOf([[150, 0, [4, 2, 1]], [212, 0, [1, 2, 2, 1, 1, Math.PI / 2, 0, 0, 0, 1, -2, 0, '2Hab'], { use: '00010100' }], [214, 2, [1, 0.3, 0.1, 0, 0, -1.5, 4, -1.5], { use: '00010100' }], [216, 0, [3, 5, 5, 0, 0], { use: '00000100' }]]);
	for (const font of [undefined, TINY_FONT()]) {
		const m = await withFonts(undefined, () => withFont(iges, file, font)), notes = m.meshes.filter((x) => x.node.name === 'dimensions and notes');
		assert.deepEqual([m.said, notes.map((x) => x.geometry.topology ?? 'faces')], [font ? [] : [PLAIN_LETTERS], ['faces', 'lines']]);
		if (font) { const [x0, x1, y0, y1, z0, z1] = reach(notes[0]!); near2([x0!, y0!, z0!, z1!], [1, -2, 0, 0], 'words where they go', 0.01); assert.ok(x1! > 1.4 && x1! <= 3 && y1! > -1.5 && y1! <= -1, 'within their box'); }
		const lines = reach(notes.at(-1)!);
		near2([lines[0]!, lines[1]!], [0, 4], 'its line and arrow', 1e-5);
	}
	const pin = (more: string): string => `ISO-10303-21;
HEADER;FILE_DESCRIPTION((''),'2;1');FILE_NAME('','',(''),(''),'','','');FILE_SCHEMA(('AP242'));ENDSEC;
DATA;
#1=CARTESIAN_POINT('',(1.,2.,3.));#2=DIRECTION('',(0.,0.,1.));#3=DIRECTION('',(0.,1.,0.));#4=AXIS2_PLACEMENT_3D('',#1,#2,#3);
#5=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));#6=(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNIT_ASSIGNED_CONTEXT((#5))REPRESENTATION_CONTEXT('',''));
#7=SHAPE_REPRESENTATION('',(#4),#6);#8=APPLICATION_CONTEXT('');#9=PRODUCT_CONTEXT('',#8,'');#10=PRODUCT('Pin','Pin','',(#9));#11=PRODUCT_DEFINITION_FORMATION('','',#10);#12=PRODUCT_DEFINITION_CONTEXT('',#8,'');#13=PRODUCT_DEFINITION('','',#11,#12);#14=PRODUCT_DEFINITION_SHAPE('','',#13);#15=SHAPE_DEFINITION_REPRESENTATION(#14,#7);
#20=COLOUR_RGB('',0.,1.,0.);#21=CURVE_STYLE('',$,$,#20);#22=PRESENTATION_STYLE_ASSIGNMENT((#21));#23=CARTESIAN_POINT('',(0.,0.,0.));#24=CARTESIAN_POINT('',(7.,0.,0.));#25=POLYLINE('',(#23,#24));#26=GEOMETRIC_CURVE_SET('',(#25));#27=ANNOTATION_CURVE_OCCURRENCE('',(#22),#26);
${more}
ENDSEC;END-ISO-10303-21;`;
	const words = `#30=EXTERNALLY_DEFINED_TEXT_FONT(IDENTIFIER('x'),$);#31=TEXT_LITERAL('','ab',#4,'baseline left',.RIGHT.,#30);#32=ANNOTATION_TEXT_OCCURRENCE('',(#22),#31);#40=DRAUGHTING_MODEL('',(#27,#32),#6);#41=MECHANICAL_DESIGN_AND_DRAUGHTING_RELATIONSHIP('','',#40,#7);`;
	const m = await withFont(step, pin(words), TINY_FONT()), notes = m.meshes.filter((x) => x.node.name === 'dimensions and notes'), at = worldOf(m);
	assert.deepEqual([m.said, notes.map((x) => x.geometry.topology ?? 'faces').sort(), nodeOf(m, 'dimensions and notes').parent!.name], [[], ['faces', 'lines'], 'Pin']);
	const letters = notes.find((x) => !x.geometry.topology)!, [x0, , y0, , z0] = reach(letters), w = at(letters);
	near2([x0! + w[12]!, y0! + w[13]!, z0! + w[14]!], [1 - 0.5 * (3 / 0.7), 2, 3], 'words run along Y there', 0.06);
	assert.deepEqual((await withFonts(undefined, () => withFont(step, pin(words)))).said, [PLAIN_LETTERS]);
});

test('svg: words along a path, and all that takes painting, without a browser', async () => {
	const m = await withFont(svg, '<svg viewBox="0 0 100 100"><path id="up" d="M50 90V10" fill="none"/><text font-size="20"><textPath href="#up" startOffset="25%">a</textPath></text></svg>', TINY_FONT());
	assert.deepEqual(m.said, []);
	// The letter is a box, half as high as its size, and stands to the left of a line that goes up.
	const [x0, x1, y0, y1] = reach(m.meshes[0]!);
	near2([x0!, x1!, y0!, y1!], [40, 50, -70, -68], 'on the path', 0.3);
	const said: string[] = [], paint = async (inner: string): Promise<(x: number, y: number) => number[]> => {
		const { meshes } = await svg(new TextEncoder().encode(`<svg viewBox="0 0 40 40">${inner}</svg>`), { read: async (name) => (assert.equal(name, 'two.png'), new Uint8Array([1])), warn: (w) => said.push(w), subdivide: 0, decode: async () => ({ width: 2, height: 1, format: 'rgba8unorm', data: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]) }) });
		assert.equal(meshes.length, 1, inner);
		const [l, r, b, t] = reach(meshes[0]!) as [number, number, number, number], { width, height, data } = meshes[0]!.material!.maps!.baseColorTexture!.pixels as TextureData;
		/** The color of a spot in the drawing; clear outside the picture. */
		return (x, y) => { const u = Math.floor(((x - l) / (r - l)) * width), v = Math.floor(((y + t) / (t - b)) * height), o = (v * width + u) * 4; return u < 0 || v < 0 || u >= width || v >= height || !data[o + 3] ? [0, 0, 0, 0] : [...(data as Uint8Array).slice(o, o + 4)]; };
	};
	const dots = await paint('<pattern id="p" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="tomato"/></pattern><rect width="40" height="40" fill="url(#p)"/>');
	assert.deepEqual([dots(12, 32), dots(17, 32), dots(12, 37)], [[255, 99, 71, 255], [0, 0, 0, 0], [0, 0, 0, 0]], 'tiles, in a color by its name');
	const star = await paint('<clipPath id="c"><path clip-rule="evenodd" d="M0 0H30V30H0zM10 10H20V20H10z"/></clipPath><rect width="40" height="40" fill="hsl(120 100% 50%)" clip-path="url(#c)"/>');
	assert.deepEqual([star(5, 5), star(15, 15), star(35, 5)], [[0, 255, 0, 255], [0, 0, 0, 0], [0, 0, 0, 0]], 'a clip with a hole');
	const faded = await paint('<linearGradient id="g"><stop stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient><mask id="m"><rect width="40" height="40" fill="url(#g)"/></mask><rect width="40" height="40" fill="#00f" mask="url(#m)" opacity=".5"/>');
	near2([faded(10, 20)[3]!, faded(30, 20)[3]!, faded(10, 20)[2]!], [255 * 0.375, 255 * 0.125, 255], 'a mask that fades', 2);
	const soft = await paint('<filter id="f" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="2"/></filter><g filter="url(#f)"><rect x="15" y="0" width="10" height="40" fill="red"/></g>');
	near2([15, 25, 13, 20].map((x) => soft(x, 20)[3]! / 255), [0.5, 0.5, 0.159, 0.988], 'as soft as a bell curve', 0.02);
	const shade = await paint('<filter id="f" x="0" y="0" width="2" height="2"><feOffset in="SourceAlpha" dx="10" dy="10" result="o"/><feFlood flood-color="lime"/><feComposite in2="o" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter><rect width="20" height="20" fill="red" filter="url(#f)"/>');
	assert.deepEqual([shade(5, 5), shade(15, 15), shade(25, 25), shade(25, 5)], [[255, 0, 0, 255], [255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 0, 0]], 'a shadow of its own');
	const arrow = await paint('<marker id="a" markerWidth="4" markerHeight="4" refX="0" refY="2" orient="auto"><rect width="4" height="4" fill="blue"/></marker><path d="M20 30V10" fill="none" stroke="red" stroke-width="2" marker-end="url(#a)"/>');
	assert.deepEqual([arrow(20, 20), arrow(20, 5), arrow(17, 5), arrow(20, 1), arrow(14, 9)], [[255, 0, 0, 255], [0, 0, 255, 255], [0, 0, 255, 255], [0, 0, 0, 0], [0, 0, 0, 0]], 'an end that points on');
	const image = await paint('<image href="two.png" y="10" width="40" height="20"/>'), inner = await paint(`<image width="20" height="20" href="data:image/svg+xml,${encodeURIComponent('<svg viewBox="0 0 2 2"><circle cx="1" cy="1" r="1" fill="gold"/></svg>')}"/>`);
	assert.deepEqual([image(4, 20), image(36, 20), image(20, 5), inner(10, 10), inner(1, 1), said], [[255, 0, 0, 255], [0, 0, 255, 255], [0, 0, 0, 0], [255, 215, 0, 255], [0, 0, 0, 0], []], 'pictures, of pixels and of shapes');
	const filled = await paint('<filter id="f" x="0" y="0" width="1" height="1"><feImage href="two.png" preserveAspectRatio="none"/></filter><rect width="40" height="40" fill="lime" filter="url(#f)"/>'), drawn = await paint('<defs><rect id="r" width="10" height="10" fill="blue"/></defs><filter id="f" x="0" y="0" width="1" height="1"><feImage href="#r" result="i"/><feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="i"/></feMerge></filter><rect width="40" height="40" fill="lime" filter="url(#f)"/>');
	assert.deepEqual([filled(4, 4), filled(36, 36), drawn(5, 5), drawn(20, 20), said], [[255, 0, 0, 255], [0, 0, 255, 255], [0, 0, 255, 255], [0, 255, 0, 255], []], 'pictures and shapes in filters');
});

test('iges: every conic, and drawing sheets with views of the model', async () => {
	// x² − y² = 1, y = x², and an ellipse leaning over.
	for (const [name, form, [a, b, c, d, e, f], from, to] of [
		['a hyperbola', 2, [1, 0, -1, 0, 0, -1], [Math.SQRT2, -1], [Math.sqrt(5), 2]], ['a parabola', 3, [1, 0, 0, 0, -1, 0], [-1, 1], [2, 4]], ['a leaning ellipse, most of the way round', 1, [1, 1, 1, 0, 0, -1], [0, 1], [1, 0]],
	] as [string, number, [number, number, number, number, number, number], [number, number], [number, number]][]) {
		const m = await readModel(iges, igesOf([[104, form, [a, b, c, d, e, f, 0, ...from, ...to]]])), [curve] = m.meshes, p = curve!.geometry.positions;
		assert.deepEqual([m.said, p.length > 24], [[], true], name);
		near2([p[0]!, p[1]!, p.at(-3)!, p.at(-2)!], [...from, ...to], `${name}: its ends`, 1e-3);
		for (let i = 0; i < p.length; i += 3) { const [x, y] = [p[i]!, p[i + 1]!]; assert.ok(Math.abs(a * x * x + b * x * y + c * y * y + d * x + e * y + f) < 1e-3, `${name} at ${x}, ${y}`); }
	}
	// A block seen from above at half its size, and from the front, cut at X = 3; a line of the sheet's own.
	const file = igesOf([[150, 0, [4, 2, 1]], [124, 0, [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0]], [108, 0, [1, 0, 0, 3, 0, 0, 0, 0, 0]], [410, 0, [1, 0.5]], [410, 0, [2, 1, 0, 0, 5], { move: 3 }], [110, 0, [0, 0, 0, 20, 0, 0], PART], [406, 15, [1, '5HFront'], PART], [406, 16, [2, 20, 10], PART], [404, 0, [2, 7, 1, 1, 9, 10, 5, 1, 11, 0, 2, 13, 15], { use: '00000100' }]]), m = await readModel(iges, file);
	const sheet = nodeOf(m, 'sheet Front'), [lines] = m.meshes.filter((x) => x.node === sheet), all = m.meshes.filter((x) => x.node === sheet).flatMap(({ geometry: { positions: p } }) => Array.from({ length: p.length / 6 }, (_, i) => [...p.slice(i * 6, i * 6 + 6)]));
	assert.deepEqual([m.said, sheet.visible, lines!.geometry.topology], [[], false, 'lines']);
	const box = (keep: (l: number[]) => boolean): number[] => { const some = all.filter(keep).flatMap((l) => [[l[0]!, l[1]!], [l[3]!, l[4]!]]); return [Math.min(...some.map((p) => p[0]!)), Math.max(...some.map((p) => p[0]!)), Math.min(...some.map((p) => p[1]!)), Math.max(...some.map((p) => p[1]!))]; };
	near2(box((l) => l[1]! > 0.5 && l[1]! < 4 && l[4]! > 0.5 && l[4]! < 4 && l[0]! < 9), [1, 3, 1, 2], 'from above, at half its size');
	near2(box((l) => l[1]! > 4 && l[4]! > 4 && l[1]! < 9 && l[4]! < 9 && l[0]! > 5 && l[0]! < 19), [10, 13, 5, 6], 'from the front, cut');
	near2(box(() => true), [0, 20, 0, 10], 'its own size');
	// A block with a hole cut through it, from above: its sides and the round of the hole, and nothing between the pieces of its flat top.
	const holed = await readModel(iges, igesOf([[150, 0, [4, 4, 1], PART], [154, 0, [4, 1, 2, 2, -1, 0, 0, 1], PART], [180, 0, [3, -1, -3, 3]], [410, 0, [1, 1]], [404, 0, [1, 7, 0, 0, 0], { use: '00000100' }]])), rims = holed.meshes.filter((x) => /^sheet/.test(x.node.name ?? '')).flatMap(({ geometry: { positions: p } }) => Array.from({ length: p.length / 6 }, (_, i) => [(p[i * 6]! + p[i * 6 + 3]!) / 2, (p[i * 6 + 1]! + p[i * 6 + 4]!) / 2] as const));
	assert.ok(rims.length > 20 && rims.every(([x, y]) => Math.min(x, y, 4 - x, 4 - y) < 1e-3 || Math.abs(Math.hypot(x - 2, y - 2) - 1) < 0.01), 'only edges');
	// The block from above again, where a smaller one below it can't be seen; then both from 10 above the middle of the upper one's top, onto a plane 5 below the eye.
	const views = igesOf([[150, 0, [4, 2, 1, 0, 0, 5]], [150, 0, [1, 1, 1, 1, 0.5, 0]], [410, 0, [1, 1]], [410, 1, [2, 1, 0, 0, 1, 2, 1, 6, 2, 1, 11, 0, 1, 0, 0, -9, 9, -9, 9, 0]], [404, 0, [2, 5, 0, 0, 7, 50, 0, 0, 0], { use: '00000100' }]]), v = await readModel(iges, views);
	const drawn = v.meshes.filter((x) => /^sheet/.test(x.node.name ?? '')).flatMap(({ geometry: { positions: p } }) => Array.from({ length: p.length / 6 }, (_, i) => [...p.slice(i * 6, i * 6 + 6)])), long = (l: number[]): boolean => Math.hypot(l[3]! - l[0]!, l[4]! - l[1]!) > 1e-3, spread = (l: number[][]): number[] => { const at = l.flatMap((x) => [[x[0]!, x[1]!], [x[3]!, x[4]!]]); return [0, 1].flatMap((k) => [Math.min(...at.map((p) => p[k]!)), Math.max(...at.map((p) => p[k]!))]); };
	const [above, near3] = [drawn.filter((l) => l[0]! < 20 && long(l)), drawn.filter((l) => l[0]! > 20 && long(l))];
	assert.deepEqual(v.said, []);
	near2(spread(above), [0, 4, 0, 2], 'the upper one');
	assert.ok(above.every((l) => [0, 4].includes(+l[0]!.toFixed(3)) || [0, 2].includes(+l[1]!.toFixed(3))), 'the lower one is hidden');
	// Its top is 5 from the eye, which the plane is too: as big as it is.
	near2(spread(near3), [48, 52, -1, 1], 'in perspective');
	assert.ok(near3.every((l) => Math.abs(Math.abs(l[0]! - 50) - 2) < 0.01 || Math.abs(Math.abs(l[1]!) - 1) < 0.01), 'its sides are behind its top');
});

test('lwo: pictures thrown onto a surface, flat, round, from a point and on a box', async () => {
	const join = (...parts: Uint8Array[]): Uint8Array => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); parts.reduce((o, p) => (out.set(p, o), o + p.length), 0); return out; }, big = (kind: 'setUint16' | 'setUint32' | 'setFloat32', size: number, ...n: number[]): Uint8Array => { const out = new Uint8Array(n.length * size); n.forEach((x, i) => new DataView(out.buffer)[kind](i * size, x)); return out; };
	const u16 = (...n: number[]): Uint8Array => big('setUint16', 2, ...n), u32 = (...n: number[]): Uint8Array => big('setUint32', 4, ...n), f32 = (...n: number[]): Uint8Array => big('setFloat32', 4, ...n), text = (s: string): Uint8Array => packBytes(s + (s.length % 2 ? '\0' : '\0\0'));
	const chunk = (id: string, ...parts: Uint8Array[]): Uint8Array => { const body = join(...parts); return join(packBytes(id), u32(body.length), body, new Uint8Array(body.length % 2)); }, small = (id: string, ...parts: Uint8Array[]): Uint8Array => { const body = join(...parts); return join(packBytes(id), u16(body.length), body); };
	// A square in front, one at the right and one behind, 2 from the middle; the front is where Z is less.
	const points = f32(-1, -1, -2, 1, -1, -2, 1, 1, -2, -1, 1, -2, 2, -1, -1, 2, -1, 1, 2, 1, 1, 2, 1, -1, 1, -1, 2, -1, -1, 2, -1, 1, 2, 1, 1, 2), faces = [[0, 3, 2, 1], [4, 7, 6, 5], [8, 11, 10, 9]];
	const file = (how: number, axis: number, ...more: Uint8Array[]): Uint8Array => chunk('FORM', packBytes('LWO2'), chunk('TAGS', text('All')), chunk('LAYR', u16(0, 0), f32(0, 0, 0), text('')), chunk('PNTS', points), chunk('POLS', packBytes('FACE'), ...faces.map((f) => u16(4, ...f))), chunk('PTAG', packBytes('SURF'), ...faces.map((_, i) => u16(i, 0))), chunk('CLIP', u32(1), small('STIL', text('p.png'))),
		chunk('SURF', text('All'), text(''), small('BLOK', small('IMAP', u16(0x8000), small('CHAN', packBytes('COLR'))), small('TMAP', small('CNTR', f32(0, 0, 0), u16(0)), small('SIZE', f32(4, 4, 4), u16(0)), ...more), small('PROJ', u16(how)), small('AXIS', u16(axis)), small('IMAG', u16(1)), small('WRAP', u16(1, 1)))));
	const uvOf = async (bytes: Uint8Array): Promise<(x: number, y: number, z: number) => number[]> => { const m = await readModel(lwo, bytes), [mesh] = m.meshes; assert.deepEqual([m.said, mesh!.material!.maps!.baseColorTexture!.file, facing(mesh!)], [[], 'p.png', 1]); const { positions: p, uvs, indices } = mesh!.geometry; assert.equal(indices.length, 18); return (x, y, z) => { for (let i = 0; i < p.length; i += 3) if (p[i] === x && p[i + 1] === y && p[i + 2] === -z) return [uvs![(i / 3) * 2]!, 1 - uvs![(i / 3) * 2 + 1]!]; return assert.fail(); }; };
	const flat = await uvOf(file(0, 2)), side = Math.atan2(1, 2) / (2 * Math.PI);
	near2([...flat(-1, -1, -2), ...flat(1, 1, -2)], [0.25, 0.25, 0.75, 0.75], 'flat');
	const turned = await uvOf(file(0, 2, small('ROTA', f32(0, 0, Math.PI / 2), u16(0))));
	near2(turned(1, 1, -2), [0.75, 0.25], 'and turned');
	const round = await uvOf(file(1, 1));
	near2([...round(-1, -1, -2), ...round(1, 1, -2), ...round(2, 1, -1)], [0.5 - side, 0.25, 0.5 + side, 0.75, 0.75 - side, 0.75], 'round');
	near2([Math.abs(round(1, 1, 2)[0]! - round(-1, 1, 2)[0]!)], [2 * side], 'a face over the seam goes on');
	near2((await uvOf(file(2, 1)))(1, 1, -2), [0.5 + side, 0.5 + Math.atan2(1, Math.sqrt(5)) / Math.PI], 'from a point');
	const cube = await uvOf(file(3, 0));
	near2([...cube(1, 1, -2), ...cube(2, 1, 1)], [0.75, 0.75, 0.75, 0.75], 'on a box');
	// Before version 6.
	const old = chunk('FORM', packBytes('LWOB'), chunk('PNTS', points), chunk('SRFS', text('All')), chunk('POLS', ...faces.map((f) => u16(4, ...f, 1))), chunk('SURF', text('All'), small('CTEX', text('Cylindrical Image Map')), small('TFLG', u16(2)), small('TSIZ', f32(4, 4, 4)), small('TCTR', f32(0, 0, 0)), small('TIMG', text('p.png'))));
	near2((await uvOf(old))(1, 1, -2), [0.5 + side, 0.75], 'as the old ones say it');
	// From a camera, whose view it fills: as deep faces need, they are divided.
	assert.deepEqual((await readModel(lwo, file(4, 0))).said, ['LightWave pictures thrown from the camera are left out: give loadModel() a camera for them']);
	const eye = new SceneNode({ position: [0, 0, 6], attachment: { kind: 'camera', fovRad: Math.PI / 2, near: 0.1, far: 100, reverseZ: true } }), said: string[] = [];
	new SceneNode({ position: [0, 1, 0] }).add(eye);
	const { meshes: [seen] } = await lwo(file(4, 0), { read: async () => assert.fail(), warn: (w) => said.push(w), subdivide: 0, camera: { node: eye, aspect: 2 } }), { positions: p, uvs, normals, indices } = seen!.geometry, plain = (await readModel(lwo, file(0, 2))).meshes[0]!;
	assert.deepEqual([said, facing(seen!), indices.length > 18, normals.length], [[], 1, true, p.length]);
	const area = ({ positions: p, indices }: GeometryData): number => { let sum = 0; for (let i = 0; i < indices.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => [...p.slice(indices[i + k]! * 3, indices[i + k]! * 3 + 3)]) as [number[], number[], number[]], u = b.map((x, k) => x - a[k]!), v = c.map((x, k) => x - a[k]!); sum += Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) / 2; } return sum; };
	about(area(seen!.geometry), area(plain.geometry), 'the same faces', 1e-4);
	let worst = 0;
	const at = (x: number, y: number, z: number): [number, number] => [0.5 + x / (6 - z) / 4, 0.5 - (y - 1) / (6 - z) / 2];
	for (let i = 0; i < indices.length; i += 3) { const mid = (l: Float32Array, n: number, k: number): number => [0, 1, 2].reduce((sum, c) => sum + l[indices[i + c]! * n + k]! / 3, 0), [u, v] = at(mid(p, 3, 0), mid(p, 3, 1), mid(p, 3, 2)); worst = Math.max(worst, Math.hypot(u - mid(uvs!, 2, 0), v - mid(uvs!, 2, 1))); }
	assert.ok(worst < 2e-3, `off by ${worst} within a face`);
});

test('buildModel(): several meshes on one node are all drawn', async () => {
	using renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	using scene = new SceneGraph();
	const part = new SceneNode({ name: 'part' }), root = new SceneNode().add(part), geometry = createBoxGeometry(1), model = await buildModel(new Uint8Array(), 'a.any', () => ({ root, meshes: ['red', 'blue'].map((name) => ({ node: part, geometry, material: { name, data: {} } })) }), scene, renderer);
	const drawn: string[] = [];
	const visit = (n: SceneNode): void => { if (n.attachment?.kind === 'mesh') drawn.push(n.name); n.children.forEach(visit); };
	visit(model.root);
	assert.equal(drawn.length, 2);
	model.dispose();
	assert.equal(scene.registry.liveCount, 0);
});

test('3ds: a mesh that turns into another', async () => {
	const join = (...parts: Uint8Array[]): Uint8Array => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); parts.reduce((o, p) => (out.set(p, o), o + p.length), 0); return out; }, chunk = (id: number, ...parts: Uint8Array[]): Uint8Array => { const body = join(...parts); return join(packBytes(['u16', id], ['u32', body.length + 6]), body); };
	const mesh = (name: string, high: number, ...more: Uint8Array[]): Uint8Array => chunk(0x4000, packBytes(`${name}\0`), chunk(0x4100, chunk(0x4110, packBytes(['u16', 3], ['f32', 5, 0, 0, 6, 0, 0, 5, 1, high])), chunk(0x4160, packBytes(['f32', 1, 0, 0, 0, 1, 0, 0, 0, 1, 5, 0, 0])), chunk(0x4120, packBytes(['u16', 1, 0, 1, 2, 0]))), ...more);
	const turns = chunk(0xb026, packBytes(['u16', 0], ['u32', 0, 0, 3]), ...[[0, 'Low'], [10, 'High'], [30, 'Low']].map(([frame, name]) => packBytes(['u32', frame as number], ['u16', 0], `${name}\0`)));
	const keys = chunk(0xb000, chunk(0xb008, packBytes(['u32', 0, 30])), chunk(0xb002, chunk(0xb030, packBytes(['u16', 0])), chunk(0xb010, packBytes('Low\0', ['u16', 0, 0, 0xffff])), turns));
	const m = await readModel(tds, chunk(0x4d4d, chunk(0x3d3d, mesh('Low', 0), mesh('High', 1, chunk(0x4010))), keys)), [low] = m.meshes, [track] = m.animations![0]!.tracks;
	assert.deepEqual([m.said, m.meshes.length, low!.geometry.morphTargets!.map((t) => t.name), [...low!.morphWeights!]], [[], 1, ['Low', 'High'], [1, 0]]);
	const at = (time: number): number[] => { const out = new Float32Array(2); evaluateTrack(track!, time, out); return [...out]; };
	near2(at(1 / 3), [0, 1], 'the other'), near2(at(1), [1, 0], 'and back');
	about(at(0.7)[0]! + at(0.7)[1]!, 1, 'always one in all', 1e-5);
	const p = low!.geometry.positions, moved = low!.geometry.morphTargets![1]!, far = [0, 1, 2].findIndex((i) => p[i * 3 + 1]! > 0.5);
	near2(Array.from(moved.positions!), [0, 1, 2].flatMap((i) => [0, 0, i === far ? 1 : 0]), 'one corner goes up');
	near2([0, 1, 2].map((k) => low!.geometry.normals[k]! + moved.normals![k]!), [0, -Math.SQRT1_2, Math.SQRT1_2], 'and its light goes along', 1e-4);
});

test('svg: gradients as pictures, and text by its outlines', async () => {
	const said: string[] = [], drawing = '<svg viewBox="0 0 10 10"><linearGradient id="a"><stop stop-color="red"/><stop offset="1" stop-color="blue" stop-opacity=".5"/></linearGradient><linearGradient id="b" href="#a" x1="0" y1="0" x2="0" y2="1"/><radialGradient id="c" href="#a" gradientUnits="userSpaceOnUse" cx="5" cy="5" r="2" spreadMethod="reflect"/><g transform="translate(1 2)"><rect width="4" height="2" fill="url(#b)"/></g><circle cx="5" cy="5" r="3" fill="none" stroke="url(#c)"/><text x="1" y="2">a<tspan>b</tspan> c</text></svg>';
	const [box, ring] = parseSVG(drawing, (w) => said.push(w));
	const { matrix: g, stops, radial } = box!.fillGradient!;
	near2([g[0] * 3 + g[2] * 3 + g[4]], [0.5], 'half way down');
	assert.deepEqual([radial, stops.map((s) => s.at), stops[1]!.color, box!.fillColor![3], ring!.strokeGradient!.spread, ring!.strokeGradient!.radial, said.length], [false, [0, 1], [0, 0, 1, 0.5], 0.75, 'reflect', true, 1]);
	const m = await withFonts(undefined, () => readModel(svg, drawing, {})), { material, geometry } = m.meshes[0]!, { clamp, ...map } = material!.maps!.baseColorTexture!, pixels = map.pixels as TextureData;
	assert.deepEqual([clamp, material!.data.alphaMode, pixels!.height, [...(pixels!.data as Uint8Array).slice(0, 4)], [...(pixels!.data as Uint8Array).slice(-4)]], [true, 'blend', 1, [255, 0, 0, 255], [0, 0, 255, 128]]);
	near2([Math.min(...geometry.uvs!.filter((_, i) => !(i % 2))), Math.max(...geometry.uvs!.filter((_, i) => !(i % 2)))], [0, 1], 'from end to end');
	assert.deepEqual(m.said, [PLAIN_LETTERS]);
	// A canvas that draws a box for each word.
	const had = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
	(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = class {
		constructor(public width: number, public height: number) {}
		getContext(): object {
			let from = 0, wide = 0, paint = '';
			return {
				// As canvases do, it tells colors by numbers.
				get fillStyle() { return paint; },
				set fillStyle(c: string) { paint = ({ black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', gray: '#808080' } as Record<string, string>)[c] ?? c; },
				measureText: (t: string) => ({ width: t.length * 64, actualBoundingBoxLeft: 0, actualBoundingBoxRight: t.length * 64, actualBoundingBoxAscent: 128, actualBoundingBoxDescent: 0 }),
				fillText: (t: string, x: number) => void ((from = x), (wide = t.length * 64)),
				getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: Uint8Array.from({ length: w * h * 4 }, (_, i) => { const x = (i >> 2) % w, y = Math.floor((i >> 2) / w); return x >= from && x < from + wide && y >= h - 8 - 128 && y < h - 8 ? 255 : 0; }) }),
			};
		}
	};
	try {
		const words = await readModel(svg, '<svg viewBox="0 0 100 100"><text x="50" y="40" font-size="16" text-anchor="middle">ab<tspan fill="red">cd</tspan></text><rect width="1" height="1"/></svg>', {});
		assert.deepEqual([words.said, words.meshes.length], [[], 3]);
		near2([reach(words.meshes[0]!)[0]!, reach(words.meshes[0]!)[1]!, reach(words.meshes[1]!)[0]!, reach(words.meshes[1]!)[1]!], [34, 50, 50, 66], 'around the middle, one after another', 0.2);
		near2(reach(words.meshes[0]!).slice(2, 4), [-40, -24], 'on its line', 0.2);
	} finally {
		(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = had;
	}
});

test('3ds: keys move objects on others, instances, cameras and their targets', async () => {
	const join = (...parts: Uint8Array[]): Uint8Array => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); parts.reduce((o, p) => (out.set(p, o), o + p.length), 0); return out; }, chunk = (id: number, ...parts: Uint8Array[]): Uint8Array => { const body = join(...parts); return join(packBytes(['u16', id], ['u32', body.length + 6]), body); };
	const track = (id: number, ...keys: [frame: number, ...values: number[]][]): Uint8Array => chunk(id, packBytes(['u16', 0], ['u32', 0, 0, keys.length]), ...keys.map(([frame, ...values]) => packBytes(['u32', frame], ['u16', 0], ['f32', ...values])));
	const item = (kind: number, id: number, name: string, up: number, ...more: Uint8Array[]): Uint8Array => chunk(kind, chunk(0xb030, packBytes(['u16', id])), chunk(0xb010, packBytes(`${name}\0`, ['u16', 0, 0, up])), ...more);
	// A triangle, 5 along X in the world, whose own origin is there too.
	const mesh = chunk(0x4000, packBytes('Tri\0'), chunk(0x4100, chunk(0x4110, packBytes(['u16', 3], ['f32', 5, 0, 0, 6, 0, 0, 5, 1, 0])), chunk(0x4160, packBytes(['f32', 1, 0, 0, 0, 1, 0, 0, 0, 1, 5, 0, 0])), chunk(0x4120, packBytes(['u16', 1, 0, 1, 2, 0]))));
	const eye = chunk(0x4000, packBytes('Eye\0'), chunk(0x4700, packBytes(['f32', 0, -10, 0, 0, 0, 0, 0, 2400 / 45])));
	const keys = chunk(0xb000, chunk(0xb008, packBytes(['u32', 0, 30])),
		item(0xb002, 0, 'Tri', 0xffff, track(0xb020, [0, 5, 0, 0], [30, 5, 0, 2]), track(0xb021, [0, 0, 0, 0, 1], [30, -Math.PI * 1.5, 0, 0, 1]), track(0xb022, [0, 1, 1, 1])),
		item(0xb002, 1, 'Tri', 0, chunk(0xb011, packBytes('Second\0')), track(0xb020, [0, 0, 3, 0])),
		item(0xb003, 2, 'Eye', 0xffff, track(0xb020, [0, 0, -10, 0]), track(0xb023, [0, 45], [30, 90])), item(0xb004, 3, 'Eye', 0xffff, track(0xb020, [0, 0, 0, 0], [30, 10, -10, 0])));
	const m = await readModel(tds, chunk(0x4d4d, chunk(0x3d3d, mesh, eye), keys)), [clip] = m.animations!, at = (node: SceneNode, path: string, time: number): number[] => { const t = clip!.tracks.find((x) => x.target === node && x.path === path)!, out = new Float32Array(4); evaluateTrack(t, time, out); return [...out]; };
	const tri = nodeOf(m, 'Tri'), second = nodeOf(m, 'Second'), cam = nodeOf(m, 'Eye');
	assert.deepEqual([m.said, m.meshes.length, clip!.duration, second.parent === tri, m.meshes.map((x) => reach(x).slice(0, 2))], [[], 2, 1, true, [[0, 1], [0, 1]]]);
	near2(tri.position, [5, 0, 0], 'starts where it was');
	near2(second.position, [0, 3, 0], 'on the other');
	near2(at(tri, 'translation', 1).slice(0, 3), [5, 0, 2], 'ends');
	// Three quarters of a turn, the long way round.
	near2(at(tri, 'rotation', 0.5), [0, 0, Math.sin((Math.PI * 1.5) / 4), Math.cos((Math.PI * 1.5) / 4)], 'half way', 1e-3);
	const turnedTo = at(cam, 'rotation', 1), [x, y, z, w] = turnedTo as [number, number, number, number];
	near2([-2 * (x * z + w * y), -2 * (y * z - w * x), -(1 - 2 * (x * x + y * y))], [1, 0, 0], 'looks at what it follows', 1e-3);
	const lens = clip!.tracks.find((t) => t.path === 'property')!;
	near2([lens.values[0]!, lens.values.at(-1)!], [2 * Math.atan(0.75 * Math.tan(Math.PI / 8)), 2 * Math.atan(0.75)], 'zooms out');
	about((cam.attachment as unknown as { fovRad: number }).fovRad, 2 * Math.atan(0.75 * Math.tan(Math.PI / 8)), 'as wide as the lens says', 1e-4);
});

test('lwo: surfaces of LightWave 2018, which nodes make', async () => {
	const join = (...parts: Uint8Array[]): Uint8Array => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); parts.reduce((o, p) => (out.set(p, o), o + p.length), 0); return out; }, big = (kind: 'setUint16' | 'setUint32' | 'setFloat32' | 'setFloat64', size: number, ...n: number[]): Uint8Array => { const out = new Uint8Array(n.length * size); n.forEach((x, i) => new DataView(out.buffer)[kind](i * size, x)); return out; };
	const u16 = (...n: number[]): Uint8Array => big('setUint16', 2, ...n), u32 = (...n: number[]): Uint8Array => big('setUint32', 4, ...n), f32 = (...n: number[]): Uint8Array => big('setFloat32', 4, ...n), text = (s: string): Uint8Array => packBytes(s + (s.length % 2 ? '\0' : '\0\0'));
	const chunk = (id: string, ...parts: Uint8Array[]): Uint8Array => { const body = join(...parts); return join(packBytes(id), u32(body.length), body, new Uint8Array(body.length % 2)); }, form = (id: string, ...parts: Uint8Array[]): Uint8Array => chunk('FORM', packBytes(id), ...parts);
	const entry = (name: string, ...n: number[]): Uint8Array => form('ENTR', chunk('NAME', text(name)), form('VALU', chunk('    ', text(n.length > 1 ? 'vparam3' : 'vparam')), form('VALU', chunk('    ', u32(n.length), big('setFloat64', 8, ...n), u32(0)))));
	const node = (kind: string, name: string, ...data: Uint8Array[]): Uint8Array => form('NTAG', chunk('NRNM', text(kind)), chunk('NNME', text(name)), form('NDTA', ...data)), link = (to: string, input: string, from: string): Uint8Array[] => [chunk('INME', text(to)), chunk('IINM', text(input)), chunk('IINN', text(from)), chunk('IONM', text('Color'))];
	const values = (...entries: Uint8Array[]): Uint8Array => form('ATTR', form('META', form('ADAT', ...entries))), surface = (name: string, nodes: Uint8Array[], links: Uint8Array[]): Uint8Array => form('SURF', chunk('    ', text(name), text('')), form('NODS', form('NNDS', ...nodes), form('NCON', ...links)), chunk('SMAN', f32(1.5)));
	const picture = form('IIMG', form('CLIP', form('STIL', chunk('    ', text('Images/paint.png')))));
	const file = form('LWO3', chunk('TAGS', text('Metal'), text('Plain')), chunk('LAYR', u16(0, 0), f32(0, 0, 0), text('')), chunk('PNTS', f32(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0)), chunk('VMAP', packBytes('TXUV'), u16(2), text('Skin'), ...[[0, 0, 0], [1, 1, 0], [2, 0, 1], [3, 1, 1]].flatMap(([p, u, v]) => [u16(p!), f32(u!, v!)])), chunk('POLS', packBytes('FACE'), u16(3, 0, 1, 2), u16(3, 1, 3, 2)), chunk('PTAG', packBytes('SURF'), u16(0, 0, 1, 1)),
		surface('Metal', [node('Surface', 'Surface'), node('Principled BSDF', 'BSDF (1)', values(entry('Color', 1, 0, 0), entry('Roughness', 0.25), entry('Specular', 0.5), entry('Metallic', 0.75), entry('Clearcoat', 1), entry('Clearcoat Gloss', 0.9))), node('Image', 'Image (1)', picture, chunk('IMAP', u32(5)), chunk('IUVI', text('Skin')), chunk('IUTL', u32(3)))], [...link('Surface', 'Material', 'BSDF (1)'), ...link('BSDF (1)', 'Color', 'Image (1)')]),
		surface('Plain', [node('Standard', 'Standard (1)', values(entry('Color', 0, 1, 0), entry('Diffuse', 0.5), entry('Transparency', 0.25), entry('Glossiness', 0.4)))], link('Surface', 'Material', 'Standard (1)')));
	const m = await readModel(lwo, file), [metal, plain] = ['Metal', 'Plain'].map((n) => m.meshes.find((x) => x.node.name === n)!) as [ModelMesh, ModelMesh];
	assert.deepEqual([m.said, metal.material!.maps!.baseColorTexture, metal.material!.physical, plain.material!.data.baseColor, plain.material!.data.alphaMode], [[], { file: 'Images/paint.png', clamp: true }, true, [0, 0.5, 0, 0.75], 'blend']);
	const { roughness, metallic, clearcoat, clearcoatRoughness } = metal.material!.data as Record<string, number>;
	near2([roughness!, metallic!, clearcoat!, clearcoatRoughness!], [0.25, 0.75, 1, 0.1], 'values');
	assert.deepEqual([0, 1, 2].map((i) => metal.geometry.uvs!.slice(i * 2, i * 2 + 2).join()).sort(), ['0,0', '0,1', '1,1']);
	// A picture thrown from the front, behind another node; a color of its own node; a mix of materials.
	const given = (id: string, ...n: number[]): Uint8Array => form(id, form('VPRM', chunk('    ', u32(3, 0)), form('VPVL', chunk('    ', f32(...n), u16(0))))), bsdf = node('Principled BSDF', 'BSDF (1)', values(entry('Color', 1, 0, 0), entry('Roughness', 0.25)));
	const more = form('LWO3', chunk('TAGS', text('Metal'), text('Plain')), chunk('LAYR', u16(0, 0), f32(0, 0, 0), text('')), chunk('PNTS', f32(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0)), chunk('POLS', packBytes('FACE'), u16(3, 0, 2, 1), u16(3, 1, 2, 3)), chunk('PTAG', packBytes('SURF'), u16(0, 0, 1, 1)),
		surface('Metal', [bsdf, node('Gamma', 'Gamma (1)'), node('Image', 'Image (1)', picture, chunk('IMAP', u32(0)), chunk('IAXS', u32(2)), given('ISCL', 2, 4, 1), given('IPOS', 0.5, 0, 0))], [...link('Surface', 'Material', 'BSDF (1)'), ...link('BSDF (1)', 'Color', 'Gamma (1)'), ...link('Gamma (1)', 'Color', 'Image (1)')]),
		surface('Plain', [bsdf, node('Mix Materials', 'Mix (1)'), node('Color', 'Color (1)', given('COLR', 0, 1, 1))], [...link('Surface', 'Material', 'Mix (1)'), ...link('Mix (1)', 'A', 'BSDF (1)'), ...link('BSDF (1)', 'Color', 'Color (1)')]));
	const n = await readModel(lwo, more), [thrown, mixed] = ['Metal', 'Plain'].map((k) => n.meshes.find((x) => x.node.name === k)!) as [ModelMesh, ModelMesh];
	assert.deepEqual([n.said, thrown.material!.maps!.baseColorTexture!.file, mixed.material!.data.baseColor, facing(thrown)], [['a LightWave node says nothing of how strong it is, and changes nothing', 'the Mix Materials of a LightWave surface is left out: it looks like the first of its materials'], 'Gamma of Images/paint.png', [0, 1, 1, 1], 1]);
	assert.deepEqual([0, 1, 2].map((i) => [thrown.geometry.uvs![i * 2], 1 - thrown.geometry.uvs![i * 2 + 1]!].join()).sort(), ['0.25,0.5', '0.25,0.75', '0.75,0.5']);
	// What is between a picture and its surface is worked out for each spot, and so are mixes.
	const paint: TextureData = { width: 2, height: 1, format: 'rgba8unorm', data: new Uint8Array([188, 0, 255, 255, 64, 64, 64, 255]) }, bake = async (map: ModelMap | undefined): Promise<number[]> => { const made = await (map!.pixels as (open: (m: ModelMap) => Promise<TextureData>) => Promise<TextureData>)(async function open(m): Promise<TextureData> { return typeof m.pixels === 'function' ? m.pixels(open) : paint; }); return [...(made.data as Uint8Array)]; };
	const lookOf = async (nodes: Uint8Array[], links: Uint8Array[]): Promise<ModelMesh['material'] & { said: string[] }> => { const m = await readModel(lwo, form('LWO3', chunk('TAGS', text('All')), chunk('LAYR', u16(0, 0), f32(0, 0, 0), text('')), chunk('PNTS', f32(0, 0, 0, 1, 0, 0, 0, 1, 0)), chunk('POLS', packBytes('FACE'), u16(3, 0, 2, 1)), chunk('PTAG', packBytes('SURF'), u16(0, 0)), surface('All', nodes, links))); return { ...m.meshes[0]!.material!, said: m.said }; };
	const image = node('Image', 'Image (1)', picture, chunk('IMAP', u32(0)), chunk('IAXS', u32(2)), given('ISCL', 1, 1, 1)), to = link('Surface', 'Material', 'BSDF (1)');
	const inverted = await lookOf([bsdf, node('Invert', 'Invert (1)'), image], [...to, ...link('BSDF (1)', 'Color', 'Invert (1)'), ...link('Invert (1)', 'In', 'Image (1)')]);
	assert.deepEqual([inverted.said, await bake(inverted.maps!.baseColorTexture), inverted.data.baseColor], [[], [187, 255, 0, 255, 249, 249, 249, 255], [1, 1, 1, 1]]);
	const strong = await lookOf([bsdf, node('Gamma', 'Gamma (1)', values(entry('Gamma', 2))), image], [...to, ...link('BSDF (1)', 'Roughness', 'Gamma (1)'), ...link('Gamma (1)', 'In', 'Image (1)')]);
	assert.deepEqual([strong.said, await bake(strong.maps!.roughnessTexture), strong.data.roughness], [[], [219, 0, 255, 255, 128, 128, 128, 255], 1]);
	const blended = await lookOf([bsdf, node('Mixer', 'Mixer (1)', values(entry('Bg Color', 1, 1, 1), entry('Blending', 3), entry('Opacity', 0.5))), image], [...to, ...link('BSDF (1)', 'Color', 'Mixer (1)'), ...link('Mixer (1)', 'Fg Color', 'Image (1)')]);
	assert.deepEqual([blended.said, (await bake(blended.maps!.baseColorTexture)).slice(0, 4)], [[], [225, 188, 255, 255]]);
	const sum = await lookOf([bsdf, node('Add', 'Add (1)', given('AAAA', 0.25), given('BBBB', 0.5))], [...to, ...link('BSDF (1)', 'Metallic', 'Add (1)')]);
	assert.deepEqual([sum.said, sum.data.metallic, sum.maps], [[], 0.75, {}]);
	const other = node('Principled BSDF', 'BSDF (2)', values(entry('Color', 0, 0, 1), entry('Roughness', 0.75), entry('Metallic', 1))), pair = [...link('Surface', 'Material', 'Mix (1)'), ...link('Mix (1)', 'Material A', 'BSDF (1)'), ...link('Mix (1)', 'Material B', 'BSDF (2)')];
	const half = await lookOf([bsdf, other, node('Material Mixer', 'Mix (1)', values(entry('Alpha', 0.25)))], pair);
	assert.deepEqual([half.said, half.maps], [[], {}]);
	near2([...half.data.baseColor!, half.data.roughness!, half.data.metallic!], [0.75, 0, 0.25, 1, 0.375, 0.25], 'a quarter of the second');
	const worn = await lookOf([bsdf, other, node('Material Mixer', 'Mix (1)'), image], [...pair, ...link('Mix (1)', 'Alpha', 'Image (1)'), ...link('BSDF (1)', 'Color', 'Image (1)')]);
	// More that nodes work out; and patterns, which depend on where a spot is, painted onto the surface laid flat.
	for (const [kind, x, y] of [['Sine', 0.5, Math.sin(0.5)], ['Arc Cosine', 0.5, Math.acos(0.5)], ['Floor', 1.5, 1], ['Bias', 0.3, 0.3], ['Fraction', 1.25, 0.25]] as const) { const one = await lookOf([bsdf, node(kind, 'N', values(entry('In', x)))], [...to, ...link('BSDF (1)', 'Clearcoat', 'N')]); assert.deepEqual(one.said, [], kind); near2([(one.data as Record<string, number>)['clearcoat']!], [y], kind, 1e-6); }
	const checks = node('Checkerboard', 'T', values(entry('Bg Color', 0, 0, 0), entry('Fg Color', 1, 0, 0), entry('Scale', 0.5, 0.5, 0.5))), tiled = await readModel(lwo, form('LWO3', chunk('TAGS', text('All')), chunk('LAYR', u16(0, 0), f32(0, 0, 0), text('')), chunk('PNTS', f32(0, 0, 0.25, 1, 0, 0.25, 0, 1, 0.25, 1, 1, 0.25)), chunk('POLS', packBytes('FACE'), u16(3, 0, 2, 1), u16(3, 1, 2, 3)), chunk('PTAG', packBytes('SURF'), u16(0, 0, 1, 0)), surface('All', [bsdf, checks], [...to, ...link('BSDF (1)', 'Color', 'T')]))), [square] = tiled.meshes, map = square!.material!.maps!.baseColorTexture!;
	const flat = await (map.pixels as (open: () => Promise<TextureData>) => Promise<TextureData>)(async () => assert.fail()), { positions, uvs } = square!.geometry;
	assert.deepEqual([tiled.said, map.clamp, square!.geometry.indices.length], [["the Checkerboard of a LightWave surface is drawn with a pattern that looks like it, but isn't the same"], true, 6]);
	// From where a spot is to its place in the picture: along the edges at the corner in the middle of the axes.
	const corner = (x: number, y: number): number[] => { const i = Array.from({ length: positions.length / 3 }, (_, k) => k).find((k) => Math.abs(positions[k * 3]! - x) + Math.abs(positions[k * 3 + 1]! - y) < 1e-5)!; return [uvs![i * 2]!, uvs![i * 2 + 1]!]; }, [o, a, b] = [corner(0, 0), corner(1, 0), corner(0, 1)] as [number[], number[], number[]];
	const seen = (x: number, y: number): number => { const [u, w] = [0, 1].map((k) => o[k]! + (a[k]! - o[k]!) * x + (b[k]! - o[k]!) * y) as [number, number]; return (flat.data as Uint8Array)[(Math.floor(w * flat.height) * flat.width + Math.floor(u * flat.width)) * 4]!; };
	assert.deepEqual([seen(0.25, 0.25), seen(0.75, 0.25), seen(0.25, 0.75), seen(0.75, 0.75), seen(0.45, 0.45), seen(0.55, 0.45)], [0, 255, 255, 0, 0, 255], 'checks half a meter wide');
	assert.deepEqual([worn.said, Object.keys(worn.maps!).sort(), worn.data.roughness, (await bake(worn.maps!.metalnessTexture)).slice(4)], [[], ['baseColorTexture', 'metalnessTexture', 'roughnessTexture'], 0.75, [64, 64, 64, 255]]);
});
