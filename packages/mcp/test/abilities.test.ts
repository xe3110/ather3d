/// <reference types="node" />
// What agents can do with the engine's newer features: shapes, solids, physics, paths, limbs, baked and live light, scripts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { SceneGraph, SceneNode } from 'ather3d/core';
import { HeadlessMockBackend } from 'ather3d/hal';
import { createPhysics } from 'ather3d/physics';
import { Renderer } from 'ather3d/renderer';
import { DevtoolsSession, connectDevtools, createLocalEndpoint, type Edit, type SceneEndpoint } from '@ather3d/devtools-bridge';
import { MATERIAL_FIELDS } from '@ather3d/devtools-bridge/protocol';
import { executeCodeMode, runSandboxed, typecheckCodeMode, warmCodeMode } from '@ather3d/codemode';
import { BridgeHub, McpServer, searchApi } from '@ather3d/mcp';

const ROOT = process.cwd();
const close = (a: number, b: number, by = 0.02): boolean => Math.abs(a - b) <= by;

async function empty(options: { readOnly?: boolean; physics?: ReturnType<typeof createPhysics> } = {}) {
	const renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	const scene = new SceneGraph(), camera = new SceneNode({ name: 'Cam', position: [0, 4, 12], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(camera);
	const session = new DevtoolsSession({ scene, renderer, measure: { camera, aspect: 1 }, ...options }), endpoint = createLocalEndpoint(session);
	return { renderer, scene, session, endpoint, ...tools(endpoint) };
}
function tools(endpoint: SceneEndpoint, readOnly = false) {
	const server = new McpServer({ endpoint, enableCodeMode: true, readOnly });
	let id = 0;
	const rpc = async (method: string, params: Record<string, unknown> = {}) => (await server.handle({ jsonrpc: '2.0', id: ++id, method, params })) as Record<string, any>;
	return { rpc, tool: async (name: string, args: Record<string, unknown> = {}) => (await rpc('tools/call', { name, arguments: args }))['result'].structuredContent as Record<string, any> };
}
const byName = (scene: SceneGraph, name: string): SceneNode => {
	let found: SceneNode | undefined;
	const look = (n: SceneNode): void => void (n.name === name ? (found = n) : n.children.forEach(look));
	look(scene.root);
	assert.ok(found, `no node ${name}`);
	return found;
};
/** The scene as text, to see that nothing is left of a change. */
const state = (s: DevtoolsSession): string => {
	const { nodes, resources } = s.snapshot(), used = new Set(nodes.flatMap((n) => (n.attachment?.kind === 'mesh' ? [n.attachment.geometry, n.attachment.material] : [])));
	// What was undone is kept for a redo, unused.
	return JSON.stringify([nodes, resources.filter((r) => used.has(r.id)).map((r) => [r.kind, r.label, r.byteLength])]);
};
const box = { primitive: 'box' }, meshOf = (geometry: unknown, material: unknown = {}) => ({ kind: 'mesh', geometry, material });
const FLOOR = { op: 'create_node', id: 'floor', spec: { name: 'Floor', scale: [20, 1, 20], position: [0, -0.5, 0], attachment: meshOf(box), body: { kind: 'fixed' } } };
const crate = (id: string, position: number[], body: object | null = {}) => ({ op: 'create_node', id, spec: { name: id, position, attachment: meshOf(box), ...(body ? { body } : {}) } });

test('tools: every shape and solid is made in one transaction, and undone without a trace', async () => {
	const { session, tool, scene } = await empty(), before = state(session);
	const shapes: Record<string, unknown>[] = [
		box,
		{ primitive: 'sphere', radius: 0.5, widthSegments: 12, heightSegments: 8 },
		{ primitive: 'plane', width: 2 },
		{ primitive: 'disc', innerRadius: 0.5 },
		{ primitive: 'cylinder', radiusTop: 0.5, openEnded: true },
		{ primitive: 'cone' },
		{ primitive: 'torus', tube: 0.2 },
		{ primitive: 'capsule' },
		{ primitive: 'lathe', points: [[0, 0], [1, 0], [0.5, 1], [0, 1]] },
		{ primitive: 'tube', path: [[0, 0, 0], [1, 1, 0], [2, 0, 0]], radius: 0.1 },
		{ primitive: 'extrude', outline: [[0, 0], [2, 0], [2, 2], [0, 2]], holes: [[[0.5, 0.5], [1, 0.5], [1, 1], [0.5, 1]]], depth: 0.5 },
	];
	const r = await tool('edit_scene', {
		edits: [
			...shapes.map((s) => ({ op: 'create_node', spec: { name: String(s['primitive']), attachment: meshOf(s) } })),
			{ op: 'create_geometry', id: 'block', geometry: { primitive: 'box', size: 2 } },
			{ op: 'create_geometry', id: 'ball', geometry: { primitive: 'sphere', radius: 1.2 } },
			...['join', 'cut', 'common'].map((primitive) => ({ op: 'create_node', spec: { name: primitive, attachment: meshOf({ primitive, of: ['block', { geometry: 'ball', position: [0.5, 0, 0] }] }) } })),
		],
	});
	assert.ok(r['transactionId'], JSON.stringify(r));
	assert.equal(r['createdNodes'].length, 14);
	for (const n of [...shapes.map((s) => String(s['primitive'])), 'join', 'cut', 'common']) {
		const a = byName(scene, n).attachment;
		assert.ok(a?.kind === 'mesh' && a.geometry.value.indices.length > 0, n);
	}
	assert.equal((await tool('undo'))['changed'], true);
	assert.equal(state(session), before);
	assert.equal((await tool('redo'))['changed'], true);
	assert.ok(byName(scene, 'cut'));

	// What is wrong is said before anything is changed, or takes everything back.
	const now = state(session), kept = session.snapshot().resources.length;
	const bad = await tool('edit_scene', { edits: [crate('a1', [0, 0, 0]), { op: 'create_node', spec: { attachment: meshOf({ primitive: 'blob' }) } }] });
	assert.equal(bad['ok'], false);
	assert.match(bad['problems'].join(), /edits\[1\]\.spec\.attachment\.geometry\.primitive: must be one of/);
	assert.match(JSON.stringify(await tool('edit_scene', { edits: [{ op: 'fly' }] })), /op: must be one of/);
	const late = await tool('edit_scene', { edits: [crate('a1', [0, 0, 0]), { op: 'delete_node', id: 'ghost' }] });
	assert.match(JSON.stringify(late), /unknown node/);
	assert.equal(state(session), now);
	assert.equal(session.snapshot().resources.length, kept, 'nothing stays of a batch that failed, not even its geometries');
});

test('tools: all material fields are set, undone, and checked', async () => {
	const { session, tool, scene } = await empty();
	const value = (t: unknown): unknown => (t === 'rgba' ? [0.1, 0.2, 0.3, 0.4] : t === 'rgb' ? [0.1, 0.2, 0.3] : t === 'boolean' ? false : typeof (t as unknown[])[0] === 'string' ? (t as unknown[])[1] : ((t as number[])[0]! + Math.min(1, (t as number[])[1]!)) / 2);
	const all = Object.fromEntries(Object.entries(MATERIAL_FIELDS).map(([k, t]) => [k, value(t)]));
	await tool('create_node', { spec: { name: 'Orb', attachment: meshOf(box, { label: 'Paint', baseColor: [1, 0, 0, 1] }) } });
	const material = (byName(scene, 'Orb').attachment as unknown as { material: { value: Record<string, unknown> } }).material.value, first = JSON.stringify(material), id = session.snapshot().resources.find((r) => r.label === 'Paint')!.id;
	const r = await tool('edit_scene', { edits: [{ op: 'update_material', id, patch: all }] });
	assert.ok(r['transactionId'], JSON.stringify(r));
	for (const [k, v] of Object.entries(all)) assert.deepEqual(JSON.parse(JSON.stringify(material[k] ?? null)), v, k);
	await tool('undo');
	assert.equal(JSON.stringify(material), first);
	assert.equal((await tool('edit_scene', { edits: [{ op: 'update_material', id, patch: { roughness: 3 } }] }))['ok'], false);
});

test('physics: bodies fall in a query without changing the scene; apply puts them where they end', async () => {
	const { session, tool, scene } = await empty();
	await tool('edit_scene', { edits: [FLOOR, crate('low', [0, 3, 0]), crate('high', [0.1, 5, 0]), { op: 'create_joint', id: 'j1', joint: { a: 'low', b: 'high', kind: 'rope', max: 4 } }] });
	const before = state(session);
	const { results } = await tool('query_scene', { queries: [{ kind: 'simulate', seconds: 5 }, { kind: 'ray', origin: [0, 10, 0], direction: [0, -1, 0] }] });
	assert.equal(results[0].atRest, true, JSON.stringify(results[0]));
	const low = results[0].poses.find((p: { id: string }) => p.id === 'low');
	assert.ok(close(low.position[1], 0.5), `rests at ${low.position}`);
	assert.ok(results[0].touches.length > 0);
	assert.equal(results[1].nodeId, 'high');
	assert.equal(state(session), before);
	// Edits are only tried.
	const tried = await tool('query_scene', { edits: [crate('roof', [0, 8, 0], null)], queries: [{ kind: 'ray', origin: [0, 10, 0], direction: [0, -1, 0] }] });
	assert.equal(tried['results'][0].nodeId, 'roof', JSON.stringify(tried));
	assert.equal(state(session), before);
	await tool('query_scene', { queries: [{ kind: 'simulate' }], apply: true });
	assert.ok(close(byName(scene, 'low').position[1], 0.5));
	await tool('undo');
	assert.equal(state(session), before);
});

test('physics: bodies and joints that agents add join the physics the app runs, and leave it again', async () => {
	const world = createPhysics(), { tool, scene } = await empty({ physics: world });
	await tool('edit_scene', { edits: [FLOOR, crate('one', [0, 4, 0], { mass: 5 }), crate('two', [2, 4, 0]), { op: 'create_joint', id: 'j1', joint: { a: 'two', b: null, kind: 'fixed' } }] });
	assert.equal(world.bodies.length, 3);
	for (let i = 0; i < 180; i++) world.update(1 / 60);
	assert.ok(close(byName(scene, 'one').position[1], 0.5), `fell to ${byName(scene, 'one').position[1]}`);
	assert.ok(close(byName(scene, 'two').position[1], 4, 0.05), 'the joint holds');
	await tool('update_node', { id: 'one', patch: { position: [0, 6, 0] } });
	world.update(1 / 60);
	assert.ok(byName(scene, 'one').position[1] > 5.9, 'a moved node takes its body along');
	await tool('edit_scene', { edits: [{ op: 'delete_joint', id: 'j1' }, { op: 'update_node', id: 'one', patch: { body: null } }] });
	assert.equal(world.bodies.length, 2);
	for (let i = 0; i < 180; i++) world.update(1 / 60);
	assert.ok(close(byName(scene, 'two').position[1], 0.5), 'and lets go');
	await tool('undo');
	assert.equal(world.bodies.length, 3);
});

test('queries: walking paths, limbs and aiming', async () => {
	const { session, tool } = await empty();
	await tool('edit_scene', {
		edits: [
			FLOOR,
			{ op: 'create_node', id: 'wall', spec: { name: 'Wall', position: [0, 1, 0], scale: [10, 2, 0.5], attachment: meshOf(box) } },
			{ op: 'create_node', id: 'upper', spec: { name: 'Upper', position: [15, 2, 0] } },
			{ op: 'create_node', id: 'lower', spec: { name: 'Lower', parent: 'upper', position: [0, -1, 0.05] } },
			{ op: 'create_node', id: 'hand', spec: { name: 'Hand', parent: 'lower', position: [0, -1, 0] } },
			{ op: 'create_node', id: 'eye', spec: { name: 'Eye', position: [0, 5, 0] } },
		],
	});
	const before = state(session);
	const { results } = await tool('query_scene', {
		queries: [
			{ kind: 'path', from: [0, 0, -3], to: [0, 0, 3], radius: 0.3, height: 1.7 },
			{ kind: 'reach', node: 'hand', target: [15, 1.2, 1] },
			{ kind: 'aim', node: 'eye', target: [5, 5, 0] },
			{ kind: 'path', from: [0, 0, -3], to: [500, 0, 3] },
			{ kind: 'aim', node: 'ghost', target: [0, 0, 0] },
		],
	});
	assert.equal(results[0].found, true);
	assert.ok(results[0].length > 11, `round the wall: ${results[0].length}`);
	assert.ok(results[1].off < 0.01 && results[1].poses.length === 2, JSON.stringify(results[1]));
	assert.ok(close(results[2].poses[0].quaternion[1], Math.SQRT1_2), JSON.stringify(results[2]));
	assert.ok(results[3].found === false || results[3].error, JSON.stringify(results[3]));
	assert.match(results[4].error, /ghost/, 'one bad question doesn’t spoil the others');
	assert.equal(state(session), before);
	await tool('query_scene', { queries: [{ kind: 'reach', node: 'hand', target: [15, 1.2, 1] }], apply: true });
	const { results: again } = await tool('query_scene', { queries: [{ kind: 'reach', node: 'hand', target: [15, 1.2, 1] }] });
	assert.ok(again[0].off < 0.01);
});

test('light and view: baking, its undo and redo; live light, any-order transparency and occlusion', async () => {
	const { session, tool, scene } = await empty();
	await tool('edit_scene', { edits: [FLOOR, crate('post', [0, 0.5, 0], null), { op: 'create_node', spec: { name: 'Lamp', position: [2, 4, 1], attachment: { kind: 'point-light', intensity: 30 } } }] });
	const before = state(session);
	const baked = await tool('bake_light', { texels: 1, samples: 8, bounces: 1, size: 128, sky: [0.2, 0.3, 0.4], probes: { min: [-2, 1, -2], max: [2, 2, 2], spacing: 2 } });
	assert.ok(baked['lit']?.length >= 2 && baked['probes'].length > 0, JSON.stringify(baked));
	const lightMap = (): unknown => (byName(scene, 'Floor').attachment as unknown as { material: { value: { lightMapTexture?: unknown } } }).material.value.lightMapTexture;
	assert.ok(lightMap());
	await tool('undo');
	assert.equal(lightMap(), undefined);
	assert.equal(state(session), before);
	await tool('redo');
	assert.ok(lightMap());

	const view = await tool('edit_scene', { edits: [{ op: 'update_view', patch: { transparency: 'any-order', occlusion: true, liveLight: { min: [-4, 0, -4], max: [4, 4, 4], spacing: 2 } } }] });
	assert.ok(view['transactionId'], JSON.stringify(view));
	assert.match(session.exportDiff().after, /useOIT\(\);[\s\S]*createLiveLight\(/);
	await session.measure();
	await tool('undo');
	assert.doesNotMatch(session.exportDiff().after, /createLiveLight|useOIT/);
	assert.match((await tool('edit_scene', { edits: [{ op: 'update_view', patch: { transparency: 'magic' } }] }))['error'], /sorted or any-order/);
});

test('reading: find_nodes filters, slim snapshots hold what scripts need, extras are kept', async () => {
	const { session, tool, scene } = await empty();
	await tool('edit_scene', { edits: [FLOOR, crate('crate1', [3, 1, 0]), crate('crate2', [-3, 1, 0], null), { op: 'create_node', spec: { name: 'Lamp', parent: 'crate1', attachment: { kind: 'point-light' } } }] });
	const names = async (args: object): Promise<string[]> => (await tool('find_nodes', args as Record<string, unknown>))['nodes'].map((n: { name: string }) => n.name);
	assert.deepEqual(await names({ name: 'CRATE' }), ['crate1', 'crate2']);
	assert.deepEqual(await names({ kind: 'light' }), ['Lamp']);
	assert.deepEqual(await names({ kind: 'body' }), ['Floor', 'crate1']);
	assert.deepEqual(await names({ under: 'crate1' }), ['Lamp']);
	assert.deepEqual(await names({ name: 'crate', near: { at: [3, 1, 0], radius: 1 } }), ['crate1']);
	assert.deepEqual(await names({ name: 'crate', limit: 1, skip: 1 }), ['crate2']);
	assert.ok(JSON.stringify(session.slim()).length < JSON.stringify(session.snapshot()).length / 1.5);

	await tool('update_node', { id: 'crate1', patch: { extras: { scripts: [{ name: 'spin', values: { speed: 2 } }], tag: 'a' } } });
	await tool('update_node', { id: 'crate1', patch: { extras: { tag: null } } });
	assert.deepEqual(byName(scene, 'crate1').extras, { scripts: [{ name: 'spin', values: { speed: 2 } }] });
	await tool('undo');
	assert.equal(byName(scene, 'crate1').extras?.['tag'], 'a');
});

test('codemode: scripts use everything new, and ask the scene about their own edits', async () => {
	const { session, endpoint, scene } = await empty(), before = state(session);
	const code = `const oak = assets.pbr({ label: 'Oak', shading: 'physical', clearcoat: 0.5 });
const wall = scene.create({ name: 'Wall', position: [0, 1.5, 0], scale: [6, 3, 0.3], mesh: { geometry: assets.box(1), material: oak } });
const hole = scene.create({ name: 'Hole', position: [0, 1, 0], mesh: { geometry: assets.shape({ primitive: 'cylinder', radiusTop: 0.5, radiusBottom: 0.5, height: 3 }), material: oak } });
const floor = scene.create({ name: 'Floor', position: [0, -0.5, 0], scale: [20, 1, 20], mesh: { geometry: assets.box(1), material: oak }, body: { kind: 'fixed' } });
const cut = assets.cut(wall, [hole], 'WallWithHole');
scene.remove(hole);
scene.update(wall, { mesh: { geometry: cut } });
const crates = Array.from({ length: 4 }, (_, i) => scene.create({ name: 'Crate' + i, position: [3, 1 + i * 1.5, 3], mesh: { geometry: assets.box(1), material: oak }, body: { mass: 10 } }));
scene.join(crates[0], crates[1], { kind: 'rope', max: 3 });
const settled = await scene.simulate({ seconds: 6 });
const [down, way] = await Promise.all([scene.ray([3, 20, 3], [0, -1, 0]), scene.path([-2, 0, -4], [-2, 0, 4])]);
const eye = scene.create({ name: 'Eye', position: [0, 2, 8], extras: { scripts: [{ name: 'blink' }] } });
await scene.aim(eye, [0, 2, 0]);
scene.view({ transparency: 'any-order' });
return { settled: settled.atRest, y: scene.get(crates[0].id)!.position[1], bounds: scene.get(crates[0].id)!.bounds, down: down.name, way: way!.length, q: scene.get(eye.id)!.quaternion };`;
	const dry = await executeCodeMode({ endpoint, dryRun: true, typecheck: true, code });
	assert.equal(dry.ok, true, JSON.stringify(dry.errors));
	assert.equal(state(session), before, 'a dry run leaves no trace, though it asked');
	const run = await executeCodeMode({ endpoint, typecheck: true, code });
	assert.equal(run.ok, true, JSON.stringify(run.errors));
	const r = run.result as { settled: boolean; y: number; down: string; way: number; q: number[]; bounds: { min: number[] } };
	assert.ok(close(r.y, 0.5) && close(r.bounds.min[1]!, 0) && r.down.startsWith('Crate') && r.way > 2 && close(Math.abs(r.q[1]!), 1), JSON.stringify(r));
	assert.deepEqual(dry.result, run.result, 'and said the same');
	assert.ok(close(byName(scene, 'Crate0').position[1], 0.5), 'they lie where physics took them');
	assert.equal(run.diff.applied, true);
	await endpoint.call('history.undo', {});
	assert.equal(state(session), before);
	const wrong = await executeCodeMode({ endpoint, code: `try { await scene.reach('ghost', [0, 0, 0]); } catch (e) { return String(e); }` });
	assert.match(String(wrong.result), /ghost/);
	const forever = await executeCodeMode({ endpoint, code: `for (;;) await scene.ray([0, 9, 0], [0, -1, 0]);`, timeoutMs: 4000 });
	assert.equal(forever.ok, false);
});

test('exported code of everything new type-checks against the engine', async () => {
	const { tool, endpoint } = await empty();
	await tool('edit_scene', {
		edits: [
			FLOOR,
			crate('a1', [0, 3, 0], { shape: 'ball', mass: 3, friction: 0.2 }),
			crate('a2', [2, 3, 0], { shape: 'hull' }),
			{ op: 'create_joint', joint: { a: 'a1', b: 'a2', kind: 'spring', length: 2, swings: 1 } },
			{ op: 'create_joint', joint: { a: 'a2', b: null, kind: 'hinge', at: [2, 3, 0], axis: [0, 1, 0], speed: 1, strength: 10 } },
			{ op: 'update_node', id: 'a1', patch: { extras: { scripts: [{ name: 'spin' }] } } },
			...['plane', 'disc', 'cylinder', 'cone', 'torus', 'capsule'].map((primitive) => ({ op: 'create_node', spec: { name: primitive, attachment: meshOf({ primitive }, { shading: 'toon', toonSteps: 3 }) } })),
			{ op: 'create_node', spec: { name: 'vase', attachment: meshOf({ primitive: 'lathe', points: [[0.1, 0], [1, 1]] }, { shading: 'physical', transmission: 0.8, attenuationColor: [1, 0.5, 0.5] }) } },
			{ op: 'create_node', spec: { name: 'pipe', attachment: meshOf({ primitive: 'tube', path: [[0, 0, 0], [1, 0, 0], [1, 1, 0]] }) } },
			{ op: 'create_node', spec: { name: 'sign', attachment: meshOf({ primitive: 'extrude', outline: [[0, 0], [1, 0], [0, 1]], bevel: 0.02 }) } },
			{ op: 'create_node', spec: { name: 'bitten', attachment: meshOf({ primitive: 'cut', of: [{ node: 'a1' }, { node: 'a2' }] }) } },
			{ op: 'update_view', patch: { transparency: 'any-order', occlusion: { triangles: 500 }, liveLight: { min: [-4, 0, -4], max: [4, 4, 4], spacing: 2 } } },
		] satisfies unknown[],
	});
	await tool('bake_light', { texels: 0.5, samples: 4, bounces: 1, size: 64 });
	const code = (await endpoint.call('session.diff', {})).after;
	for (const part of ['createPhysics(', 'createTorusGeometry(', 'cutSolid(', 'bakeLight(', 'createLiveLight(', 'useOIT(', 'useOcclusionCulling(', '.join(']) assert.ok(code.includes(part), `${part} in\n${code}`);
	const dir = path.join(ROOT, 'dist/codegen-abilities');
	mkdirSync(dir, { recursive: true });
	const lines = code.split('\n');
	lines.splice(lines.findIndex((l) => l.startsWith('import ')), 0, "import type { SceneGraph, Renderer } from 'ather3d';", 'declare const scene: SceneGraph;', 'declare const renderer: Renderer;');
	writeFileSync(path.join(dir, 'scene.ts'), `${lines.join('\n')}\nexport {};\n`);
	writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ extends: '../../tsconfig.json', compilerOptions: { noUnusedLocals: false }, include: ['scene.ts'] }));
	try {
		execFileSync(process.execPath, [path.join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', dir], { stdio: 'pipe' });
	} catch (e) {
		assert.fail(`${String((e as { stdout: Buffer }).stdout)}\n${code}`);
	}
});

test('read-only: questions are answered, edits refused', async () => {
	const { endpoint } = await empty({ readOnly: true }), { rpc, tool } = tools(endpoint, true);
	const names: string[] = (await rpc('tools/list'))['result'].tools.map((t: { name: string }) => t.name);
	assert.ok(names.includes('query_scene') && names.includes('find_nodes') && names.includes('search_api') && !names.includes('edit_scene') && !names.includes('bake_light'), names.join());
	const q = await tool('query_scene', { edits: [crate('x1', [0, 0, 0])], queries: [{ kind: 'ray', origin: [0, 5, 0], direction: [0, -1, 0] }] });
	assert.equal(q['results'][0].nodeId, 'x1', JSON.stringify(q));
	assert.equal((await tool('query_scene', { queries: [{ kind: 'simulate' }], apply: true }))['ok'], false);
});

test('search_api: finds exact declarations and examples; modules are read one at a time', async () => {
	assert.equal(searchApi('createCar').results[0]!.name, 'createCar');
	assert.equal(searchApi('live light').results.some((r) => r.name === 'createLiveLight'), true);
	assert.ok(searchApi('cloth wind').examples.some((e) => e.name === 'cloth' && e.code.includes("from 'ather3d/physics'")));
	assert.ok(searchApi('physics', 'ather3d/nav').results.every((r) => r.module === 'ather3d/nav'));
	assert.equal(searchApi('zzzzqq').results.length, 0);
	for (const [query, name] of [['pointer sound listener', 'createListener'], ['editor', 'createEditor'], ['serveRooms', 'serveRooms'], ['compute shader', 'createCompute'], ['crowd', 'createCrowd'], ['occlusion culling', 'useOcclusionCulling']] as const) {
		const names = searchApi(query).results.map((r) => r.name);
		assert.ok(names.includes(name), `${query}: ${names.join()}`);
	}
	const { rpc } = await empty();
	const read = async (uri: string): Promise<string> => (await rpc('resources/read', { uri }))['result'].contents[0].text;
	assert.match(await read('ather3d://schema/api/physics'), /createCloth[\s\S]*Example/);
	const list = JSON.parse(await read('ather3d://schema/modules'));
	assert.ok(list.modules['ather3d/editor'].includes('createEditor') && list.examples.length > 10);
	assert.ok((await rpc('resources/read', { uri: 'ather3d://schema/api/none' }))['error']);
});

test('the tool list stays short, and what it leaves out is still checked', async () => {
	const { rpc, tool } = await empty();
	const size = JSON.stringify((await rpc('tools/list'))['result']).length;
	assert.ok(size < 45_000, `${size} characters`);
	await tool('edit_scene', { edits: [crate('c1', [0, 0, 0])] });
	assert.match((await tool('update_node', { id: 'c1', patch: { body: { mass: -1 } } }))['error'], /patch\.body\.mass: must be ≥ 0/);
});

test('an older bridge still works: single edits do, the rest say what to update', async () => {
	const { endpoint, scene } = await empty(), calls: string[] = [];
	const old: SceneEndpoint = { ...endpoint, description: 'old', abilities: async () => [], call: (m, p) => (calls.push(m), endpoint.call(m, p)) }, { tool } = tools(old);
	const made = await tool('create_node', { spec: { name: 'Box', attachment: meshOf(box) } });
	assert.ok(made['node'], JSON.stringify(made));
	await tool('update_node', { id: made['createdNodes'][0], patch: { position: [1, 2, 3] } });
	assert.deepEqual([...byName(scene, 'Box').position], [1, 2, 3]);
	assert.match(JSON.stringify(await tool('query_scene', { queries: [{ kind: 'simulate' }] })), /update it/);
	const run = await tool('execute_codemode', { code: `return scene.create({ name: 'Late' }).name;` });
	assert.equal(run['ok'], true, JSON.stringify(run['errors']));
	assert.ok(!calls.some((m) => ['scene.slim', 'scene.query', 'scene.find', 'scene.bake'].includes(m)), calls.join());
});

test('over WebSocket: abilities are announced, and everything works', async () => {
	const hub = new BridgeHub({ port: 0, connectTimeoutMs: 3000 });
	await hub.listen();
	const { scene, renderer } = await empty(), physics = createPhysics(), conn = connectDevtools({ scene, renderer, physics, url: `ws://127.0.0.1:${hub.port}`, reconnect: false });
	try {
		const { tool } = tools(hub);
		assert.ok((await hub.abilities()).includes('query'));
		await tool('edit_scene', { edits: [FLOOR, crate('c1', [0, 3, 0])] });
		assert.equal(physics.bodies.length, 2);
		const run = await tool('execute_codemode', { code: `const s = await scene.simulate(); return [s.atRest, scene.get('c1')!.position[1]];` });
		assert.equal(run['ok'], true, JSON.stringify(run));
		assert.ok(run['result'][0] && close(run['result'][1], 0.5), JSON.stringify(run['result']));
	} finally {
		conn.close();
		await hub.close();
	}
});

test('speed: calls are few, answers short, and big edits quick', async () => {
	const { endpoint, session } = await empty(), calls: string[] = [], { tool } = tools({ ...endpoint, description: 'counted', call: (m, p) => (calls.push(m), endpoint.call(m, p)) });
	await tool('create_node', { spec: { name: 'One', attachment: meshOf(box) } });
	assert.deepEqual(calls, ['scene.apply'], 'one round trip for a node');
	const same = await tool('edit_scene', { edits: Array.from({ length: 50 }, (_, i) => crate(`c${i}`, [i * 2, 9, 0], null)) });
	assert.equal(session.snapshot().resources.filter((r) => r.kind === 'geometry' && same['createdResources'].includes(r.id)).length, 1, 'the same shape is made once');
	calls.length = 0;
	const code = `const g = assets.box(1), m = assets.pbr({}); for (let i = 0; i < 2000; i++) scene.create({ name: 'n' + i, position: [i, 0, 0], mesh: { geometry: g, material: m } });`;
	const run = await tool('execute_codemode', { code });
	assert.equal(run['ok'], true, JSON.stringify(run['errors']));
	assert.ok(run['diff'].omitted > 1000 && JSON.stringify(run).length < 20_000, `answer of ${JSON.stringify(run).length}`);
	assert.equal((await tool('execute_codemode', { code: code.replaceAll('2000', '200'), fullDiff: true, dryRun: true }))['diff'].mutations.length, 202);
	// It once walked the whole tree for each node: 5,000 took many times longer than ten times 500.
	const time = (n: number, at: string): number => {
		const edits = Array.from({ length: n }, (_, i): Edit => ({ op: 'create_node', id: `${at}${i}`, spec: { name: 'x', position: [i, 0, 0] } })), t = performance.now();
		session.apply(edits as never);
		return performance.now() - t;
	};
	time(500, 'w');
	const small = Math.max(time(500, 's'), 1), large = time(5000, 'l');
	assert.ok(large < small * 60, `500: ${small} ms, 5000: ${large} ms`);
});

test('sandbox: one process a script, kept ready without keeping anything else alive', async () => {
	const { session } = await empty(), snapshot = session.snapshot();
	warmCodeMode();
	await runSandboxed({ code: `(globalThis as any).leak = 1; (Array.prototype as any).leak = 1;`, snapshot });
	warmCodeMode();
	assert.deepEqual((await runSandboxed({ code: `return [(globalThis as any).leak ?? null, ([] as any).leak ?? null];`, snapshot })).result, [null, null]);
	const many = await Promise.all(Array.from({ length: 5 }, (_, i) => runSandboxed({ code: `return ${i};`, snapshot, typecheck: true })));
	assert.deepEqual(many.map((r) => [r.result, r.typechecked]), [0, 1, 2, 3, 4].map((i) => [i, true]));
	assert.deepEqual((await typecheckCodeMode(`scene.simulate({ second: 1 });\nassets.shape({ primitive: 'torus', tubes: 1 });`))!.map((e) => e.line), [1, 2]);
});
