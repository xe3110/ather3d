import test from 'node:test';
import assert from 'node:assert/strict';

import { ResourceRegistry, SceneGraph, SceneNode } from '../src/core/index.ts';
import { HeadlessMockBackend } from '../src/hal/index.ts';
import { compileToGLSL300, compileToWGSL, createStandardPBRMaterial } from '../src/shading/index.ts';
import { MeshBVH, Raycaster, type RaycastHit } from '../src/spatial/index.ts';
import { createBoxGeometry, createSphereGeometry, Renderer, registerMaterial, uploadGeometry } from '../src/renderer/index.ts';
import { parseGLB } from '../src/gltf/index.ts';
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
