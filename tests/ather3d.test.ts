import test from 'node:test';
import assert from 'node:assert/strict';

import {
	ResourceRegistry,
	SceneGraph,
	SceneNode,
	customMaterial,
	lambertMaterial,
	pbrMaterial,
	phongMaterial,
	physicalMaterial,
	toonMaterial,
	unlitMaterial,
} from '../src/core/index.ts';
import {
	HeadlessMockBackend,
	WebGL2Backend,
	WebGPUBackend,
	type GPUCanvasContextLike,
	type GPUDeviceLike,
} from '../src/hal/index.ts';
import {
	clamp,
	compileShadowToGLSL300,
	compileShadowToWGSL,
	compileToGLSL300,
	compileToWGSL,
	createCustomMaterial,
	createLambertMaterial,
	createPhongMaterial,
	createPhysicalMaterial,
	createStandardPBRMaterial,
	createToonMaterial,
	createUnlitMaterial,
	customParams,
	FRAME_LAYOUT,
	MAX_LIGHTS,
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
import { MeshBVH, Raycaster, type RaycastHit } from '../src/spatial/index.ts';
import {
	Renderer,
	createBoxGeometry,
	createCheckerTexture,
	createSphereGeometry,
	registerMaterial,
	uploadGeometry,
	uploadTexture,
} from '../src/renderer/index.ts';
import { OrbitController } from '../src/controls/index.ts';
import { AnimationMixer, deformGeometry, evaluateTrack, useMeshDeformation, type AnimationClip, type KeyframeTrack } from '../src/animation/index.ts';
import { loadGLB, loadGLTF, parseGLB } from '../src/gltf/index.ts';
import { importThreeLight, importThreeMaterial, importThreeScene } from '../src/interop-three/index.ts';
import { runMinimalPBRCube } from '../examples/minimal-pbr-cube.ts';
import type { ThreeGeometryLike, ThreeMaterialLike, ThreeObject3DLike } from '../src/interop-three/index.ts';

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
	assert.ok(Math.abs(backend.lastFrameUniforms![FRAME_LAYOUT.lights + 5]! - (-1)) < 1e-4, 'light direction derived from light node transform');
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

test('loadGLTF decodes data: URI images, skips POINTS/LINES primitives, and triangulates TRIANGLE_STRIP', async () => {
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
					{ attributes: { POSITION: 0 }, mode: 0 }, // POINTS -> skipped
					{ attributes: { POSITION: 0 }, mode: 1 }, // LINES -> skipped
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
	assert.equal(loaded.geometries.length, 1, 'POINTS and LINES primitives skipped');
	assert.equal(loaded.geometries[0]!.value.indices.length, 6, '4-vertex TRIANGLE_STRIP triangulated into 6 indices');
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
		{ name: 'unlit', graph: createUnlitMaterial(), wgslRe: /albedo\.rgb \+ mat\.u_emissive/, glslRe: /albedo\.rgb \+ u_emissive/ },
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
	assert.match(struct, /u_custom0: vec4f,\s*$/, 'struct stays exactly 128 bytes');
});

test('Renderer executes all 7 shading models + raw custom shader, auto-blends transmissive physical, and packs 128-byte uniforms', async () => {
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
	assert.equal(lastMat.length, 32, '128-byte MaterialUniforms buffer uploaded');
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
	const light = (i: number, k: number) => fu[FRAME_LAYOUT.lights + i * 16 + k]!;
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
	assert.equal(fu[FRAME_LAYOUT.shadowMeta + 2], 1, 'perspective shadow');
	assert.ok(fu[FRAME_LAYOUT.shadowMeta + 1]! > 0, 'normal bias set');
	assert.equal(backend.recordedPasses[passesBefore]!.label, 'SpotShadowPass');
	mat.release();
});

test('Lights: shadow types, MAX_LIGHTS cap, and the shadow caster is always shaded', async () => {
	const backend = new HeadlessMockBackend();
	using renderer = new Renderer({ backend, shadowType: 'pcf-soft', shadowMapSize: 2048 });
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
	assert.equal(fu[FRAME_LAYOUT.lights + 3], 0, 'slot 0 holds the directional light');
	assert.equal(fu[FRAME_LAYOUT.shadowFilter], 2, 'pcf-soft');
	assert.equal(fu[FRAME_LAYOUT.shadowParams], 1 / 2048, 'texel size follows shadowMapSize');
	assert.equal(fu[FRAME_LAYOUT.shadowMeta + 2], 0, 'orthographic shadow');
	assert.equal(fu[FRAME_LAYOUT.shadowMeta + 3], 1, 'shadow intensity');
	assert.ok(Math.abs(fu[FRAME_LAYOUT.shadowMeta + 1]! - 40 / 2048) < 1e-7, 'normal bias = 1 texel of a 40-unit box');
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
		assert.match(glsl, new RegExp(`for \\(int li = 0; li < ${MAX_LIGHTS}; li\\+\\+\\)`));
		assert.match(wgsl, /shadowFactor\(li, in\.worldPos, N\)/);
		assert.match(glsl, /shadowFactor\(li, v_worldPos, N\)/);
		assert.match(wgsl, /ambientAt\(N\)/);
		assert.match(glsl, /ambientAt\(N\)/);
	}
	const noShadow = compileToWGSL(createLambertMaterial({ receiveShadows: false }));
	assert.ok(!/fn shadowFactor|shadowMap/.test(noShadow), 'no shadow code when shadows are off');
	assert.match(compileToWGSL(createStandardPBRMaterial()), new RegExp(`lights: array<vec4f, ${MAX_LIGHTS * 4}>`));
	assert.equal(FRAME_LAYOUT.size * 4, 1488, 'frame uniform block is 1488 bytes');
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
			if (e0 && e0.size === 1488 && e0.offset !== undefined) frameOffsets.push(e0.offset);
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
	assert.equal(fu[FRAME_LAYOUT.lights + 14], 0, 'point light starts at tile 0');
	assert.equal(fu[FRAME_LAYOUT.lights + 15], 6, 'point light owns 6 cube-face tiles');
	assert.equal(fu[FRAME_LAYOUT.lights + 16 + 14], 6, 'directional light owns tile 6');
	assert.equal(fu[FRAME_LAYOUT.lights + 16 + 15], 1, 'directional light owns 1 tile');
	assert.equal(fu[FRAME_LAYOUT.lights + 32 + 14], 7, 'spot light owns tile 7');
	assert.equal(fu[FRAME_LAYOUT.lights + 32 + 15], 1, 'spot light owns 1 tile');
	assert.equal(fu[FRAME_LAYOUT.shadowParams + 2], 8, '8 total active shadow tiles');
	assert.ok(fu.subarray(FRAME_LAYOUT.shadowMatrices, FRAME_LAYOUT.shadowMatrices + 8 * 16).every(Number.isFinite), 'all 8 shadow matrices finite');
	mat.release();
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
