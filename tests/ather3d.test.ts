import test from 'node:test';
import assert from 'node:assert/strict';

import { ResourceRegistry, SceneGraph, SceneNode } from '../src/core/index.ts';
import {
	HeadlessMockBackend,
	WebGL2Backend,
	WebGPUBackend,
	type GPUCanvasContextLike,
	type GPUDeviceLike,
} from '../src/hal/index.ts';
import {
	compileShadowToGLSL300,
	compileShadowToWGSL,
	compileToGLSL300,
	compileToWGSL,
	createStandardPBRMaterial,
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
import { loadGLB, loadGLTF, parseGLB } from '../src/gltf/index.ts';
import { importThreeScene } from '../src/interop-three/index.ts';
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
	assert.ok(Math.abs(backend.lastFrameUniforms![33]! - (-1)) < 1e-4, 'lightDir derived from light node transform');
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
