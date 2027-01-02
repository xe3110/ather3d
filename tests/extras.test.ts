import assert from 'node:assert/strict';
import test from 'node:test';
import { SceneGraph, SceneNode, type GeometryData } from '../src/core/index.ts';
import { HeadlessMockBackend } from '../src/hal/index.ts';
import type { Vec3 } from '../src/math/index.ts';
import { ball, box, createPhysics, createSoftBody, mesh, type SoftBody } from '../src/physics/index.ts';
import { Renderer, createBoxGeometry } from '../src/renderer/index.ts';
import { createDodecahedronGeometry, createIcosahedronGeometry, createOctahedronGeometry, createPlaneGeometry, createPolyhedronGeometry, createTetrahedronGeometry } from '../src/shapes/index.ts';
import { volumeOf } from '../src/solids/index.ts';
import { button, createButton, createPanel, createTextBox, label, textBox, type LabelControl } from '../src/ui/index.ts';

const close = (a: number, b: number, by: number, what = ''): void => assert.ok(Math.abs(a - b) <= by, `${what} ${a} for ${b}`);

test('polyhedra: the right faces, volumes and normals, and rounder with detail', () => {
	const s5 = Math.sqrt(5), count = (g: GeometryData): number => g.indices.length / 3;
	for (const [name, make, triangles, volume] of [
		['tetrahedron', createTetrahedronGeometry, 4, (8 * Math.sqrt(3)) / 27],
		['octahedron', createOctahedronGeometry, 8, 4 / 3],
		['dodecahedron', createDodecahedronGeometry, 36, (2 / 9) * Math.sqrt(3) * (5 + s5)],
		['icosahedron', createIcosahedronGeometry, 20, (2 / 3) * Math.sqrt(10 + 2 * s5)],
	] as const) {
		const g = make(2), smooth = make(1, 3);
		assert.equal(count(g), triangles, name), assert.equal(count(smooth), triangles * 16, `${name} with detail`);
		close(volumeOf(g), volume * 8, 1e-4, `${name}'s volume, its triangles facing out`);
		assert.ok(volumeOf(smooth) > volume && volumeOf(smooth) < (4 / 3) * Math.PI, 'towards a ball');
		for (const [q, flat] of [[g, true], [smooth, false]] as const) for (let i = 0; i < q.positions.length; i += 3) {
			const p = q.positions.subarray(i, i + 3), n = q.normals.subarray(i, i + 3), d = p[0]! * n[0]! + p[1]! * n[1]! + p[2]! * n[2]!;
			close(Math.hypot(...p), flat ? 2 : 1, 1e-5), close(Math.hypot(...n), 1, 1e-5);
			assert.ok(flat ? d > 0.5 : d > 0.9999);
		}
		for (let i = 0; i < smooth.uvs!.length; i += 6) {
			const u = [0, 2, 4].map((k) => smooth.uvs![i + k]!);
			assert.ok(Math.max(...u) - Math.min(...u) < 0.51, `no triangle runs back across the image: ${u}`);
		}
	}
	// Any other: a box from its corners and a point inside, as it is.
	const corners = Array.from({ length: 8 }, (_, i): Vec3 => [i & 1 ? 3 : 0, i & 2 ? 2 : 0, i & 4 ? 1 : 0]), brick = createPolyhedronGeometry([[1, 1, 0.5], ...corners]);
	assert.equal(count(brick), 12), close(volumeOf(brick), 6, 1e-5);
});

const volume = (b: SoftBody): number => volumeOf(b.geometry.value);
const settle = (b: SoftBody, seconds: number, each?: () => void): void => {
	for (let i = 0; i < seconds * 60; i++) each?.(), b.update(1 / 60);
};

test('physics: a soft body falls, flattens, keeps its volume and its shape, and is pushed and pinned', () => {
	const scene = new SceneGraph(), renderer = new Renderer({ backend: new HeadlessMockBackend() }), world = createPhysics(), floor = new SceneNode({ position: [0, -0.5, 0] });
	scene.add(floor), world.add(floor, { shape: box([40, 1, 40]), kind: 'fixed' });
	const geometry = createIcosahedronGeometry(1, 5), lift = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 3, 0, 1]) as never;
	const heights = [0.02, 0.3, 1].map((stiffness) => {
		const b = createSoftBody(scene, renderer, { geometry, matrix: lift, world, stiffness }), full = volume(b);
		settle(b, 0.5), assert.ok(b.center[1] < 2.2, 'it falls');
		settle(b, 5);
		const { min, max } = b.geometry.value.bounds;
		close(volume(b) / full, 1, 0.03, 'its volume stays');
		assert.ok(min[1] > -0.01 && b.points.every(Number.isFinite), `it lies on the floor: ${min[1]}`);
		b.dispose();
		return max[1] - min[1];
	});
	assert.ok(heights[0]! < heights[1]! - 0.02 && heights[1]! < heights[2]! && heights[0]! < 1.8 && heights[2]! > 1.9, `softer is flatter: ${heights}`);
	// Blown up, and let down.
	const b = createSoftBody(scene, renderer, { geometry, gravity: [0, 0, 0] }), full = volume(b);
	b.pressure = 1.5, b.stiffness = 0;
	settle(b, 3), assert.ok(volume(b) > full * 1.15, `more in it: ${volume(b) / full}`);
	// A push moves all of it; a pin holds.
	const c = createSoftBody(scene, renderer, { geometry, gravity: [0, 0, 0], mass: 2 });
	c.push([4, 0, 0]), settle(c, 1), close(c.center[0], 2, 0.5, 'two units a second');
	const d = createSoftBody(scene, renderer, { geometry, mass: 1 });
	d.pin([0, 1, 0]), settle(d, 6);
	assert.ok(d.center[1] < 0 && d.center[1] > -1.5, `it hangs: ${d.center}`);
	assert.throws(() => createSoftBody(scene, renderer, { geometry: createPlaneGeometry() }), /closed mesh/);
});

test('physics: a soft body on triangles, in bodies\' way, and its normals', () => {
	const scene = new SceneGraph(), renderer = new Renderer({ backend: new HeadlessMockBackend() }), world = createPhysics(), at = (position: Vec3): SceneNode => {
		const n = new SceneNode({ position });
		scene.add(n);
		return n;
	};
	world.add(at([0, 0, 0]), { shape: mesh(createPlaneGeometry(20, 20, 6, 6), new Float32Array([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]) as never), kind: 'fixed' });
	const cushion = createSoftBody(scene, renderer, { geometry: createIcosahedronGeometry(1, 6), matrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1.2, 0, 1]) as never, world, mass: 20, stiffness: 0.3 });
	settle(cushion, 2);
	const top = cushion.geometry.value.bounds.max[1], stone = at([0, top + 0.8, 0]);
	world.add(stone, { shape: ball(0.5), mass: 4 });
	let low = Infinity;
	settle(cushion, 1.5, () => (world.update(1 / 60), (low = Math.min(low, stone.position[1]))));
	assert.ok(low > top && low < top + 0.48, `it carries a stone (half a unit in radius), and gives: ${low} on ${top}`);
	assert.ok(cushion.geometry.value.bounds.min[1] > -0.01, 'not through the triangles');
	// A box's edges stay sharp, and a turned one turns.
	const cube = createSoftBody(scene, renderer, { geometry: createBoxGeometry(1), gravity: [0, 0, 0], stiffness: 0.5 }), { normals } = cube.geometry.value;
	assert.equal(cube.points.length, 24);
	settle(cube, 0.1);
	for (let i = 0; i < normals.length; i += 3) close(Math.max(...[0, 1, 2].map((k) => Math.abs(normals[i + k]!))), 1, 1e-3, 'flat sides');
});

test('ui: in-scene panels, buttons and text boxes — layout, ray picking, typing, texture reuse and 0-byte disposal', () => {
	const backend = new HeadlessMockBackend();
	let writeCalls = 0;
	const origWrite = backend.writeTexture.bind(backend);
	backend.writeTexture = (ref, data, w, h) => { writeCalls++; origWrite(ref, data, w, h); };
	using renderer = new Renderer({ backend });
	using scene = new SceneGraph();
	const bytesBefore = backend.allocatedBytes + scene.registry.allocatedBytes;

	let clicks = 0, lastText = '', submitted = '';
	const panel = createPanel(scene, renderer, {
		width: 2, height: 1.5, pixelWidth: 400, pixelHeight: 300,
		controls: [
			label('HUD', { id: 'title' }),
			button('Start', () => { clicks++; }, { id: 'go' }),
			button('Locked', () => { clicks += 100; }, { id: 'off', disabled: true }),
			textBox({ id: 'name', value: 'Hi', maxLength: 6, onChange: (v) => { lastText = v; }, onSubmit: (v) => { submitted = v; } }),
		],
	});
	panel.node.setPosition(1, 0, -2);
	scene.update();

	const rects = panel.layout();
	assert.equal(rects.size, 4);
	// Shoot rays at the center of each control in world space.
	const rayTo = (id: string) => {
		const ctrl = panel.controls.find((c) => c.id === id)!;
		const r = rects.get(ctrl)!;
		const u = (r.x + r.width * 0.5) / panel.pixelWidth;
		const v = (r.y + r.height * 0.5) / panel.pixelHeight;
		const wx = 1 + (u - 0.5) * panel.width;
		const wy = (0.5 - v) * panel.height;
		return { origin: [wx, wy, 2] as Vec3, direction: [0, 0, -1] as Vec3 };
	};

	const hGo = panel.pointerMove(rayTo('go'));
	assert.equal(hGo?.control?.id, 'go');
	assert.equal(panel.hovered?.id, 'go');
	close(hGo!.distance, 4, 1e-5);

	// Click enabled button
	panel.pointerDown(rayTo('go'));
	assert.equal(panel.pressed?.id, 'go');
	panel.pointerUp(rayTo('go'));
	assert.equal(clicks, 1);
	assert.equal(panel.pressed, null);

	// Disabled button never fires
	panel.pointerDown(rayTo('off'));
	panel.pointerUp(rayTo('off'));
	assert.equal(clicks, 1);

	// Focus textbox, type, edit, clamp to maxLength, submit, blur
	panel.pointerDown(rayTo('name'));
	panel.pointerUp(rayTo('name'));
	assert.equal(panel.focused?.id, 'name');
	panel.type('!');
	assert.equal(lastText, 'Hi!');
	panel.key('ArrowLeft');
	panel.key('X');
	assert.equal(lastText, 'HiX!');
	panel.key('Backspace');
	assert.equal(lastText, 'Hi!');
	panel.type('123456789');
	assert.equal(lastText, 'Hi123!');
	panel.key('Enter');
	assert.equal(submitted, 'Hi123!');
	panel.key('Escape');
	assert.equal(panel.focused, null);
	// An emoji goes as one, and a press that ends elsewhere, or is taken away, is no click.
	panel.focus('name'), panel.key('End'), panel.key('Backspace'), panel.type('😀'), panel.key('ArrowLeft'), panel.key('Delete');
	assert.equal(lastText, 'Hi123');
	panel.pointerDown(rayTo('go')), panel.pointerUp(rayTo('title'));
	panel.pointerDown(rayTo('go')), panel.pointerLeave(), panel.pointerUp(rayTo('go'));
	assert.equal(clicks, 1);
	assert.equal(panel.focused, null);

	// Mutating a control redraws in place (reuses GPU texture)
	assert.ok(writeCalls >= 4, 'redraws update the existing GPU texture in place');
	panel.set<LabelControl>('title', { text: 'Updated' });

	// Convenience wrappers: standalone button and textbox
	let btnHit = false;
	const btn = createButton(scene, renderer, 'OK', () => { btnHit = true; });
	const tb = createTextBox(scene, renderer, { box: { placeholder: 'Type...' } });
	scene.update();
	const centerRay = { origin: [0, 0, 2] as Vec3, direction: [0, 0, -1] as Vec3 };
	btn.pointerDown(centerRay);
	btn.pointerUp(centerRay);
	assert.equal(btnHit, true);
	tb.focus(tb.controls[0] as never);
	tb.type('abc');
	assert.equal((tb.controls[0] as { value?: string }).value, 'abc');

	panel.dispose();
	btn.dispose();
	tb.dispose();
	assert.equal(backend.allocatedBytes + scene.registry.allocatedBytes, bytesBefore, '0 leaked bytes after disposing panels');
});
