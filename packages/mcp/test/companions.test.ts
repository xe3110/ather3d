/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

import { SceneGraph, SceneNode } from 'ather3d/core';
import { HeadlessMockBackend } from 'ather3d/hal';
import { Renderer, createBoxGeometry, createSphereGeometry, registerMaterial, uploadGeometry } from 'ather3d/renderer';
import { createStandardPBRMaterial } from 'ather3d/shading';
import { DevtoolsSession, connectDevtools, createLocalEndpoint, type Mutation, type SceneEndpoint } from '@ather3d/devtools-bridge';
import { CODEMODE_SDK_DTS, executeCodeMode, runSandboxed } from '@ather3d/codemode';
import { BridgeHub, McpServer, compileMaterialGraph, createDemoSession, inspectAsset, parseArgs, serveHttp } from '@ather3d/mcp';
import { runAgentCodeModeGrid } from '../../../examples/agent-codemode-grid.ts';

// Tests run from the repo root (npm test); bundling moves import.meta, so anchor on cwd.
const ROOT = process.cwd();

async function makeScene() {
	const renderer = new Renderer({ backend: new HeadlessMockBackend() });
	await renderer.init();
	const scene = new SceneGraph();
	const geo = uploadGeometry(scene, renderer, 'CubeGeo', createBoxGeometry(1));
	const mat = registerMaterial(scene, 'CubePBR', { baseColor: [0.2, 0.4, 0.9, 1], metallic: 0.2, roughness: 0.4, castsShadow: true });
	scene.add(new SceneNode({ name: 'HeroCube', attachment: { kind: 'mesh', geometry: geo, material: mat, castShadow: true, receiveShadow: true } }));
	scene.add(new SceneNode({ name: 'Sun', attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true } }));
	const camera = new SceneNode({ name: 'Cam', position: [0, 4, 12], attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
	scene.add(camera);
	geo.release();
	mat.release();
	const session = new DevtoolsSession({ scene, renderer, measure: { camera, aspect: 1 } });
	return { renderer, scene, session, endpoint: createLocalEndpoint(session) };
}

const rpcClient = (server: McpServer) => {
	let id = 0;
	return async (method: string, params: Record<string, unknown> = {}) => {
		const res = (await server.handle({ jsonrpc: '2.0', id: ++id, method, params })) as Record<string, any>;
		return res;
	};
};

// ---------------------------------------------------------------- devtools-bridge

test('bridge: stable ids, atomic transactions, undo/redo, rollback and read-only', async () => {
	const { session, scene } = await makeScene();
	const snap = session.snapshot();
	assert.deepEqual(snap.nodes.map((n) => n.name), ['root', 'HeroCube', 'Sun', 'Cam']);
	assert.equal(snap.nodes[1]!.id, 'n1');
	const geoId = snap.resources.find((r) => r.kind === 'geometry')!.id;
	const matId = snap.resources.find((r) => r.kind === 'material')!.id;

	const tx = session.apply([{ op: 'create_node', id: 'n50', spec: { name: 'Twin', position: [2, 0, 0], attachment: { kind: 'mesh', geometry: geoId, material: matId } } }], 'twin');
	assert.deepEqual(tx.createdNodes, ['n50']);
	assert.equal(scene.root.children.length, 4);
	assert.equal(session.snapshot().nextNodeSeq, 51);

	// A failing mutation in the middle rolls back the whole batch.
	assert.throws(() => session.apply([{ op: 'update_node', id: 'n1', patch: { position: [9, 9, 9] } }, { op: 'delete_node', id: 'nope' }]), /mutation\[1\].*unknown node/);
	assert.deepEqual([...scene.root.children[0]!.position], [0, 0, 0]);

	session.apply([{ op: 'delete_node', id: 'n1' }], 'delete hero');
	assert.equal(scene.root.children[0]!.name, 'Sun');
	session.undo();
	assert.equal(scene.root.children[0]!.name, 'HeroCube', 'undo restores the original child order');
	session.undo();
	assert.equal(scene.root.children.length, 3);
	session.redo();
	assert.equal(scene.root.children.length, 4);

	const ro = new DevtoolsSession({ scene, readOnly: true });
	assert.throws(() => ro.apply([{ op: 'delete_node', id: 'n1' }]), /read-only/);
});

test('bridge: audit flags duplicates, colour space, orphans and missing BVH; instanced raycast', async () => {
	const { session, scene, renderer } = await makeScene();
	const geoId = session.snapshot().resources.find((r) => r.kind === 'geometry')!.id;
	const muts: Mutation[] = [{ op: 'create_material', id: 'dv1', label: 'Bytes', material: { baseColor: [232, 85, 59, 1] } }];
	for (let i = 0; i < 20; i++) muts.push({ op: 'create_node', id: `n${100 + i}`, spec: { name: 'Dup', position: [i * 2, 0, -20], attachment: { kind: 'mesh', geometry: geoId, material: 'dv1' } } });
	session.apply(muts);
	using sphere = uploadGeometry(scene, renderer, 'HighPoly', createSphereGeometry(1, 128, 64));
	using sphereMat = registerMaterial(scene, 'SphereMat', { baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.5, castsShadow: false });
	scene.add(new SceneNode({ name: 'Ball', position: [0, 0, -40], attachment: { kind: 'mesh', geometry: sphere, material: sphereMat, castShadow: false, receiveShadow: false } }));
	scene.registry.create('LeakedBuffer', new Float32Array(16), 4096, () => {});

	const report = session.audit();
	const checks = report.findings.map((f) => f.check);
	for (const c of ['uninstanced-duplicates', 'color-space', 'missing-disposal', 'missing-bvh'] as const) assert.ok(checks.includes(c), `expected ${c} in ${checks.join(',')}`);
	assert.equal(report.findings.find((f) => f.check === 'uninstanced-duplicates')!.nodes!.length, 20);
	assert.equal(session.memory().orphaned.bytes, 4096);

	// Instanced mesh: the hit reports the instance index and the world-space normal.
	session.apply([
		{ op: 'create_geometry', id: 'dv2', label: 'Box', geometry: { primitive: 'box', size: 1 } },
		{ op: 'create_node', id: 'n200', spec: { name: 'Row', position: [0, 10, 0], attachment: { kind: 'mesh', geometry: 'dv2', material: 'dv1', instances: [{ position: [-3, 0, 0] }, { position: [3, 0, 0] }] } } },
	]);
	const hit = session.raycast({ origin: [3, 20, 0], direction: [0, -1, 0] });
	assert.ok(hit.hit);
	if (hit.hit) {
		assert.equal(hit.nodeId, 'n200');
		assert.equal(hit.instanceIndex, 1);
		assert.ok(Math.abs(hit.distance - 9.5) < 1e-5);
		assert.deepEqual(hit.normal!.map((c) => Math.round(c)), [0, 1, 0]);
	}
	assert.equal(session.raycast({ origin: [0, 20, 0], direction: [0, -1, 0], layerMask: '0x2' }).hit, false);
	assert.ok(session.stats().bvh.queries >= 2);
});

test('bridge: exported scene-as-code typechecks against the real engine API', async () => {
	const summary = await runAgentCodeModeGrid();
	const dir = path.join(ROOT, 'dist/codegen-check');
	mkdirSync(dir, { recursive: true });
	const code = summary.diff.after;
	const provided = /App-provided resources \(not re-created here\): (.*)/.exec(code)?.[1]?.split(', ').map((s) => s.split(' ')[0]!) ?? [];
	const lines = code.split('\n');
	const importAt = lines.findIndex((l) => l.startsWith('import '));
	lines.splice(
		importAt + 1,
		0,
		"import type { SceneGraph, Renderer, ResourceHandle, GeometryData, MaterialData } from 'ather3d';",
		'declare const scene: SceneGraph;',
		'declare const renderer: Renderer;',
		...provided.map((v) => `declare const ${v}: ResourceHandle<${/geo/i.test(v) ? 'GeometryData' : 'MaterialData'}>;`),
	);
	writeFileSync(path.join(dir, 'scene.ts'), lines.join('\n') + '\nexport {};\n');
	writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ extends: '../../tsconfig.json', compilerOptions: { noUnusedLocals: false }, include: ['scene.ts'] }));
	execFileSync(process.execPath, [path.join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', dir], { stdio: 'pipe' });
	assert.match(summary.diff.unifiedDiff, /^\+cubeGrid\.add\(cubeGridInstances\);$/m);
	assert.match(summary.diff.unifiedDiff, /^-import \{ SceneNode \} from 'ather3d';\n\+import/m);
});

test('bridge + codemode: every light kind round-trips, validates, and exports as typechecked code', async () => {
	const { session, endpoint, scene } = await makeScene();
	session.apply([
		{ op: 'create_node', id: 'n300', spec: { name: 'Bulb', position: [0, 3, 0], attachment: { kind: 'point-light', color: [1, 0.8, 0.6], intensity: 20, range: 15 } } },
		{ op: 'create_node', id: 'n301', spec: { name: 'Fill', attachment: { kind: 'ambient-light', intensity: 0.1 } } },
	]);
	const bulb = session.snapshot().nodes.find((n) => n.name === 'Bulb')!.attachment;
	assert.deepEqual(bulb, { kind: 'point-light', color: [1, 0.8, 0.6], intensity: 20, range: 15 });
	assert.throws(() => session.apply([{ op: 'create_node', id: 'n302', spec: { attachment: { kind: 'spot-light', penumbra: 2 } } }]), /penumbra must be in \[0, 1\]/);
	assert.throws(() => session.apply([{ op: 'create_node', id: 'n302', spec: { attachment: { kind: 'point-light', intensity: -1 } } }]), /intensity must be a finite number ≥ 0/);
	assert.throws(() => session.apply([{ op: 'create_node', id: 'n302', spec: { attachment: { kind: 'light-probe', sh: [1, 2, 3] } } }]), /sh must be an array of 27 finite numbers/);
	assert.throws(() => session.apply([{ op: 'create_node', id: 'n302', spec: { attachment: { kind: 'reflection-probe' } } }]), /reflection-probe\.size is required/);
	assert.throws(() => session.apply([{ op: 'create_node', id: 'n302', spec: { attachment: { kind: 'reflection-probe', size: [4, 0, 4] } } }]), /size must be positive/);
	assert.throws(() => session.apply([{ op: 'create_node', id: 'n302', spec: { attachment: { kind: 'reflection-probe', size: [4, 4, 4], live: 1 as unknown as boolean } } }]), /live must be a boolean/);
	assert.throws(() => session.apply([{ op: 'create_node', id: 'n302', spec: { attachment: { kind: 'rect-area-light', width: 0 } } }]), /width must be a finite number > 0/);
	assert.throws(() => session.apply([{ op: 'create_node', id: 'n302', spec: { attachment: { kind: 'rect-area-light', shadow: { far: -1 } } } }]), /shadow\.far must be a finite number ≥ 0/);
	assert.throws(() => session.apply([{ op: 'create_node', id: 'n302', spec: { attachment: { kind: 'spot-light', shadow: { mapSize: 100.5 } } } }]), /shadow\.mapSize must be an integer from 16 to 8192/);
	session.apply([{ op: 'create_node', id: 'n303', spec: { name: 'Sized', attachment: { kind: 'spot-light', castShadow: true, shadow: { mapSize: 512 } } } }]);
	assert.deepEqual((session.scene.root.children.find((c) => c.name === 'Sized')!.attachment as { shadow?: object }).shadow, { mapSize: 512 }, 'a light keeps its shadow map size');

	const run = await executeCodeMode({
		endpoint,
		typecheck: true,
		code: `const spot = scene.create({ name: 'Spot', position: [0, 6, 0], light: { kind: 'spot', intensity: 40, castShadow: true, angle: 0.5, penumbra: 0.3, target: [0, 0, 0] } });
scene.create({ name: 'Sky', light: { kind: 'hemisphere', color: [0.6, 0.7, 1], groundColor: [0.3, 0.2, 0.1], intensity: 0.4 } });
const probe = scene.create({ name: 'Probe', light: { kind: 'probe', color: [0.25, 0.5, 1], intensity: 0.5 } });
const room = scene.create({ name: 'Room', position: [3, 1, 0], light: { kind: 'probe', color: [1, 0.5, 0], radius: 4 } });
if (scene.get(room.id)!.light!.radius !== 4) throw new Error('probe radius ' + scene.get(room.id)!.light!.radius);
const hall = scene.create({ name: 'Hall', position: [0, 2, 0], light: { kind: 'reflection', size: [10, 4, 6], blend: 0.5, live: true } });
scene.update(hall, { light: { intensity: 2 } });
if (scene.get(hall.id)!.light!.size!.join() !== '10,4,6' || scene.get(hall.id)!.light!.blend !== 0.5 || scene.get(hall.id)!.light!.live !== true) throw new Error('reflection probe ' + JSON.stringify(scene.get(hall.id)!.light));
if (scene.get(probe.id)!.light!.color.join() !== '0.25,0.5,1') throw new Error('probe color ' + scene.get(probe.id)!.light!.color);
const panel = scene.create({ name: 'Panel', position: [0, 3, -2], light: { kind: 'rect', intensity: 6, width: 2, height: 1, target: [0, 0, 0], castShadow: true } });
scene.update(panel, { light: { intensity: 8 } });
if (JSON.stringify(scene.get(panel.id)!.light) !== '{"kind":"rect","color":[1,1,1],"intensity":8,"castShadow":true,"width":2,"height":1,"target":[0,0,0]}') throw new Error('rect light ' + JSON.stringify(scene.get(panel.id)!.light));
scene.update(spot, { light: { intensity: 50 } });
return scene.get(spot.id)!.light;`,
	});
	assert.equal(run.ok, true, JSON.stringify(run.errors));
	assert.deepEqual(run.result, { kind: 'spot', color: [1, 1, 1], intensity: 50, castShadow: true, target: [0, 0, 0], angle: 0.5, penumbra: 0.3 }, 'update keeps the other spot fields');
	const sky = [...scene.root.children].find((n) => n.name === 'Sky')!.attachment;
	assert.deepEqual(sky, { kind: 'hemisphere-light', skyColor: [0.6, 0.7, 1], groundColor: [0.3, 0.2, 0.1], intensity: 0.4 });
	const probe = [...scene.root.children].find((n) => n.name === 'Probe')!.attachment;
	assert.ok(probe?.kind === 'light-probe' && probe.intensity === 0.5);
	const k = 2 * Math.sqrt(Math.PI);
	assert.deepEqual(Array.from(probe.sh), [0.25 * k, 0.5 * k, k, ...new Array(24).fill(0)], 'a probe given a color lights evenly in it');
	const room = [...scene.root.children].find((n) => n.name === 'Room')!.attachment;
	assert.ok(room?.kind === 'light-probe' && room.radius === 4 && room.intensity === 1, 'a local probe keeps its radius');
	const hall = [...scene.root.children].find((n) => n.name === 'Hall')!.attachment;
	assert.deepEqual(hall, { kind: 'reflection-probe', size: [10, 4, 6], intensity: 2, blend: 0.5, live: true }, 'a reflection probe keeps its box, and stays live, when updated');
	const panel = [...scene.root.children].find((n) => n.name === 'Panel')!.attachment;
	assert.deepEqual(panel, { kind: 'rect-area-light', color: [1, 1, 1], intensity: 8, width: 2, height: 1, target: [0, 0, 0], castShadow: true }, 'a rect light keeps its size, target and shadows when updated');

	const code = session.exportDiff().after;
	assert.match(code, /attachment: \{ kind: 'spot-light', color: \[1, 1, 1\], intensity: 50, castShadow: true, target: \[0, 0, 0\], angle: 0\.5, penumbra: 0\.3 \}/);
	assert.match(code, /attachment: \{ kind: 'point-light', color: \[1, 0\.8, 0\.6\], intensity: 20, range: 15 \}/);
	assert.match(code, /attachment: \{ kind: 'light-probe', sh: \[0\.886\d*, [^\]]*\], intensity: 0\.5 \}/);
	assert.match(code, /attachment: \{ kind: 'reflection-probe', size: \[10, 4, 6\], intensity: 2, blend: 0\.5, live: true \}/);
	assert.match(code, /attachment: \{ kind: 'rect-area-light', color: \[1, 1, 1\], intensity: 8, width: 2, height: 1, target: \[0, 0, 0\], castShadow: true \}/);
	assert.match(code, /^void useRectAreaLights\(\);$/m, 'the exported code installs rect lights');
	assert.match(code, /^void useRectAreaLightShadows\(\);$/m, 'and their shadows, as one casts them');
	const dir = path.join(ROOT, 'dist/codegen-lights');
	mkdirSync(dir, { recursive: true });
	const provided = /App-provided resources \(not re-created here\): (.*)/.exec(code)?.[1]?.split(', ').map((x) => x.split(' ')[0]!) ?? [];
	const lines = code.split('\n');
	lines.splice(
		lines.findIndex((l) => l.startsWith('import ')) + 1,
		0,
		"import type { SceneGraph, Renderer, ResourceHandle, GeometryData, MaterialData } from 'ather3d';",
		'declare const scene: SceneGraph;',
		'declare const renderer: Renderer;',
		...provided.map((v) => `declare const ${v}: ResourceHandle<${/geo/i.test(v) ? 'GeometryData' : 'MaterialData'}>;`),
	);
	writeFileSync(path.join(dir, 'scene.ts'), lines.join('\n') + '\nexport {};\n');
	writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ extends: '../../tsconfig.json', compilerOptions: { noUnusedLocals: false }, include: ['scene.ts'] }));
	execFileSync(process.execPath, [path.join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', dir], { stdio: 'pipe' });
});

// ---------------------------------------------------------------- codemode

test('codemode: sandbox blocks escapes and enforces time, memory and AbortSignal limits', async () => {
	const { session } = await makeScene();
	const snapshot = session.snapshot();
	const run = (code: string, extra: Partial<Parameters<typeof runSandboxed>[0]> = {}) => runSandboxed({ code, snapshot, timeoutMs: 1500, ...extra });
	for (const code of [
		`return (globalThis as any).constructor.constructor('return process')().pid;`,
		`return (scene as any).constructor.constructor('return process')().pid;`,
		`return Object.getPrototypeOf(async () => {}).constructor('return 1')();`,
		`return eval('1 + 1');`,
		`return require('node:fs');`,
		`return typeof process === 'undefined' ? fetch('http://127.0.0.1') : process.pid;`,
		`await import('node:fs');`,
	]) {
		const r = await run(code);
		assert.equal(r.ok, false, `escape should fail: ${code}`);
	}
	assert.equal((await run('while (true) {}')).errors[0]!.kind, 'timeout');
	assert.equal((await run(`const a: string[] = []; for (;;) a.push('x'.repeat(1 << 20) + a.length);`, { memoryMb: 32, timeoutMs: 10000 })).errors[0]!.kind, 'memory');
	const ac = new AbortController();
	setTimeout(() => ac.abort('stop'), 150);
	assert.equal((await run('while (true) {}', { signal: ac.signal, timeoutMs: 10000 })).errors[0]!.kind, 'aborted');
});

test('codemode: TS errors map to source lines; dry runs never touch the scene; failures apply nothing', async () => {
	const { session, endpoint, scene } = await makeScene();
	const typed = await runSandboxed({ code: `const id: number = scene.root.id;\nscene.creat({});`, snapshot: session.snapshot(), typecheck: true });
	assert.deepEqual(typed.errors.map((e) => [e.kind, e.line, e.code]), [['type', 1, 'TS2322'], ['type', 2, 'TS2551']]);
	const runtime = await runSandboxed({ code: `\n\nscene.update('ghost', { visible: false });`, snapshot: session.snapshot() });
	assert.equal(runtime.errors[0]!.line, 3);

	const children = scene.root.children.length;
	const dry = await executeCodeMode({ endpoint, dryRun: true, code: `scene.create({ name: 'X' }); return audit.mutationCount();` });
	assert.equal(dry.ok, true);
	assert.equal(dry.result, 1);
	assert.equal(dry.diff.applied, false);
	assert.equal(scene.root.children.length, children);

	const failing = await executeCodeMode({ endpoint, code: `scene.create({ name: 'Y' });\nthrow new Error('agent bug');` });
	assert.equal(failing.ok, false);
	assert.equal(failing.errors[0]!.line, 2);
	assert.equal(scene.root.children.length, children, 'a throwing script applies nothing');

	const good = await executeCodeMode({ endpoint, code: `for (let i = 0; i < 5; i++) scene.create({ name: 'Lamp' + i, light: { intensity: i } }); return scene.find(/^Lamp/).length;` });
	assert.equal(good.result, 5);
	assert.equal(scene.root.children.length, children + 5);
	const undo = await endpoint.call('history.undo', {});
	assert.equal(undo.transaction?.label, 'execute_codemode');
	assert.equal(scene.root.children.length, children, 'one undo rolls back the whole script');
});

test('codemode: SDK stub is compact and generated artifacts are fresh', () => {
	assert.ok(CODEMODE_SDK_DTS.length / 4 < 4096, `SDK stub ≈ ${CODEMODE_SDK_DTS.length / 4} tokens`);
	assert.match(CODEMODE_SDK_DTS, /declare const scene: SceneApi;/);
	execFileSync(process.execPath, [path.join(ROOT, 'scripts/generate.mjs'), '--check'], { stdio: 'pipe' });
});

// ---------------------------------------------------------------- mcp

test('mcp: protocol negotiation, read-only surface, validation, resources and cancellation', async () => {
	const { endpoint } = await makeScene();
	const rpc = rpcClient(new McpServer({ endpoint, enableCodeMode: true }));
	const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } });
	assert.equal(init['result'].protocolVersion, '2025-03-26');
	assert.equal((await rpc('initialize', { protocolVersion: '1999-01-01' }))['result'].protocolVersion, '2025-11-25');

	const bad = await rpc('tools/call', { name: 'raycast_query', arguments: { origin: [0, 0], direction: [0, -1, 0] } });
	assert.equal(bad['result'].isError, true);
	assert.match(JSON.stringify(bad['result'].structuredContent.problems), /needs ≥ 3 items/);
	assert.equal((await rpc('tools/call', { name: 'nope' }))['error'].code, -32602);
	assert.equal((await rpc('resources/read', { uri: 'ather3d://nope' }))['error'].code, -32002);
	const { resources } = (await rpc('resources/list'))['result'];
	for (const r of resources) {
		const contents = (await rpc('resources/read', { uri: r.uri }))['result'].contents;
		assert.ok(contents[0].text.length > 10, r.uri);
	}
	const api = JSON.parse((await rpc('resources/read', { uri: 'ather3d://schema/api' }))['result'].contents[0].text);
	assert.match(api.modules['ather3d/core'].declarations, /export declare class SceneGraph/);

	const created = await rpc('tools/call', { name: 'create_node', arguments: { spec: { name: 'Inline', attachment: { kind: 'mesh', geometry: { primitive: 'sphere', radius: 0.5 }, material: { baseColor: [1, 0, 0, 1] } } } } });
	assert.equal(created['result'].isError, false);
	assert.equal(created['result'].structuredContent.node.geometry.label.startsWith('sphere'), true);

	// notifications/cancelled aborts a running execute_codemode via its AbortSignal.
	const server = new McpServer({ endpoint, enableCodeMode: true });
	const pending = server.handle({ jsonrpc: '2.0', id: 'slow', method: 'tools/call', params: { name: 'execute_codemode', arguments: { code: 'while (true) {}', timeoutMs: 20000 } } });
	await new Promise((r) => setTimeout(r, 250));
	await server.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'slow', reason: 'user hit stop' } });
	const cancelled = (await pending) as Record<string, any>;
	assert.equal(cancelled['result'].structuredContent.errors[0].kind, 'aborted');

	const ro = rpcClient(new McpServer({ endpoint, readOnly: true, enableCodeMode: true }));
	const names = (await ro('tools/list'))['result'].tools.map((t: { name: string }) => t.name);
	for (const hidden of ['create_node', 'update_node', 'delete_node', 'undo', 'redo']) assert.ok(!names.includes(hidden), hidden);
	assert.match((await ro('tools/call', { name: 'delete_node', arguments: { id: 'n1' } }))['error'].message, /read-only/);
	const forcedDry = await ro('tools/call', { name: 'execute_codemode', arguments: { code: `scene.create({ name: 'Z' }); return 1;` } });
	assert.equal(forcedDry['result'].structuredContent.dryRun, true);
	assert.equal(forcedDry['result'].structuredContent.diff.applied, false);
});

test('mcp: --enable-codemode without @ather3d/codemode installed still serves every other tool', async () => {
	const { endpoint } = await makeScene();
	const logs: string[] = [];
	const server = new McpServer({ endpoint, enableCodeMode: true, log: (m) => logs.push(m) });
	// Simulate the optional peer being absent.
	(server as unknown as { _loadCodeMode: () => Promise<never> })._loadCodeMode = () => Promise.reject(new Error("Cannot find package '@ather3d/codemode'"));
	const rpc = rpcClient(server);
	await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
	for (let i = 0; i < 2; i++) {
		const list = await rpc('tools/list');
		assert.equal(list['error'], undefined);
		const names = (list['result'].tools as { name: string }[]).map((t) => t.name);
		assert.ok(names.includes('inspect_node'));
		assert.ok(!names.includes('execute_codemode'));
	}
	assert.equal(logs.filter((l) => l.includes('@ather3d/codemode could not be loaded')).length, 1);
	const call = await rpc('tools/call', { name: 'inspect_node', arguments: { id: 'root' } });
	assert.equal(call['error'], undefined);
});

test('mcp: compile_material_graph returns WGSL + GLSL or precise diagnostics', () => {
	const good = compileMaterialGraph(JSON.parse(JSON.stringify(createStandardPBRMaterial({ label: 'Hero' }))));
	assert.equal(good.ok, true);
	assert.match(good.wgsl!, /@fragment/);
	assert.match(good.glsl!.fragment, /#version 300 es/);
	assert.deepEqual(good.uniforms.map((u) => u.name), ['u_baseColor', 'u_metallic', 'u_roughness']);

	const bad = compileMaterialGraph({
		label: 'Broken',
		receiveShadows: true,
		baseColor: { op: 'const', type: 'vec3f', value: [1, 0, 0] },
		metallic: { op: 'uniform', type: 'f32', name: 'fn', defaultValue: [0] },
		roughness: { op: 'clamp', type: 'f32', value: { op: 'const', type: 'f32', value: [0.5] }, min: 1, max: 0 },
	});
	assert.equal(bad.ok, false);
	assert.equal(bad.wgsl, null);
	const msgs = bad.diagnostics.map((d) => `${d.path}: ${d.message}`).join('\n');
	assert.match(msgs, /\$\.baseColor\.type: type mismatch: expected vec4f, got vec3f/);
	assert.match(msgs, /\$\.metallic\.name: "fn" is reserved/);
	assert.match(msgs, /clamp min \(1\) > max \(0\)/);
	const unknown = compileMaterialGraph({
		label: 'Tinted',
		receiveShadows: true,
		baseColor: { op: 'uniform', type: 'vec4f', name: 'u_tint', defaultValue: [1, 0, 0, 1] },
		metallic: { op: 'uniform', type: 'vec4f', name: 'u_metallic', defaultValue: [0, 0, 0, 0] },
		roughness: { op: 'clamp', type: 'f32', value: { op: 'const', type: 'f32', value: [0.5] }, min: 0.04, max: 1 },
	});
	assert.equal(unknown.ok, false);
	const unknownMsgs = unknown.diagnostics.map((d) => `${d.path}: ${d.message}`).join('\n');
	assert.match(unknownMsgs, /\$\.baseColor\.name: "u_tint" is not a MaterialUniforms field/);
	assert.match(unknownMsgs, /uniform "u_metallic" must be f32, got vec4f/);
});

test('mcp: inspect_asset reads GLB metadata and refuses to leave the asset root', async () => {
	const root = mkdtempSync(path.join(tmpdir(), 'ather3d-assets-'));
	try {
		const png = Buffer.alloc(33);
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
		png.writeUInt32BE(13, 8);
		png.write('IHDR', 12, 'latin1');
		png.writeUInt32BE(8192, 16);
		png.writeUInt32BE(4096, 20);
		const positions = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
		const bin = Buffer.concat([positions, png, Buffer.alloc((4 - ((positions.length + png.length) % 4)) % 4)]);
		const json = {
			asset: { version: '2.0', generator: 'ather3d-test' },
			extensionsUsed: ['KHR_materials_emissive_strength'],
			buffers: [{ byteLength: bin.length }],
			bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 33 }],
			accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [2.5] }],
			meshes: [{ name: 'Tri', primitives: [{ attributes: { POSITION: 0 } }] }],
			images: [{ bufferView: 1, mimeType: 'image/png' }],
			animations: [{ name: 'Spin', samplers: [{ input: 1, output: 1 }], channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }] }],
		};
		let jsonBuf = Buffer.from(JSON.stringify(json));
		jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc((4 - (jsonBuf.length % 4)) % 4, 0x20)]);
		const header = Buffer.alloc(12);
		header.writeUInt32LE(0x46546c67, 0);
		header.writeUInt32LE(2, 4);
		header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + bin.length, 8);
		const chunk = (type: number, data: Buffer) => {
			const h = Buffer.alloc(8);
			h.writeUInt32LE(data.length, 0);
			h.writeUInt32LE(type, 4);
			return Buffer.concat([h, data]);
		};
		mkdirSync(path.join(root, 'models'));
		writeFileSync(path.join(root, 'models/tri.glb'), Buffer.concat([header, chunk(0x4e4f534a, jsonBuf), chunk(0x004e4942, bin)]));

		const report = await inspectAsset(root, 'models/tri.glb');
		assert.equal(report.format, 'glb');
		assert.deepEqual(report.totals, { vertices: 3, triangles: 1 });
		assert.deepEqual([report.images[0]!.width, report.images[0]!.height], [8192, 4096]);
		assert.equal(report.animations[0]!.durationSec, 2.5);
		assert.deepEqual(report.extensionsUsed, ['KHR_materials_emissive_strength']);
		assert.ok(report.warnings.some((w) => /8192×4096/.test(w)));

		await assert.rejects(inspectAsset(root, '../../../../etc/hosts'), /outside the asset root/);
		symlinkSync('/etc/hosts', path.join(root, 'sneaky.gltf'));
		await assert.rejects(inspectAsset(root, 'sneaky.gltf'), /outside the asset root/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('mcp: Streamable HTTP sessions, origin checks and SSE', async () => {
	const { endpoint } = await makeScene();
	const server = await serveHttp(() => new McpServer({ endpoint }), { port: 0 });
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
	const post = (body: unknown, headers: Record<string, string> = {}) =>
		fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) });
	try {
		const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
		const sid = init.headers.get('mcp-session-id')!;
		assert.ok(sid);
		assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { 'mcp-session-id': sid })).status, 202);
		const list = (await (await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { 'mcp-session-id': sid, 'mcp-protocol-version': '2025-06-18' })).json()) as any;
		assert.ok(list.result.tools.length >= 11);
		const sse = await post({ jsonrpc: '2.0', id: 3, method: 'ping' }, { 'mcp-session-id': sid, accept: 'text/event-stream' });
		assert.match(await sse.text(), /^event: message\ndata: \{"jsonrpc":"2.0","id":3,"result":\{\}\}/);
		assert.equal((await post({ jsonrpc: '2.0', id: 4, method: 'ping' }, { 'mcp-session-id': 'stale' })).status, 404);
		assert.equal((await post({ jsonrpc: '2.0', id: 5, method: 'ping' }, { origin: 'https://evil.example' })).status, 403);
		assert.equal((await fetch(url, { method: 'DELETE', headers: { 'mcp-session-id': sid } })).status, 204);
	} finally {
		server.close();
	}
});

test('mcp: live browser-style bridge over WebSocket (connectDevtools ↔ BridgeHub)', async () => {
	const hub = new BridgeHub({ port: 0, connectTimeoutMs: 3000 });
	await hub.listen();
	const { scene, renderer } = await makeScene();
	const conn = connectDevtools({ scene, renderer, url: `ws://127.0.0.1:${hub.port}`, appName: 'ws-test', reconnect: false });
	try {
		const endpoint: SceneEndpoint = hub;
		const rpc = rpcClient(new McpServer({ endpoint, enableCodeMode: true }));
		const graph = JSON.parse((await rpc('resources/read', { uri: 'ather3d://scene/graph' }))['result'].contents[0].text);
		assert.equal(graph.nodes.length, 4);
		assert.match(hub.description, /ws-test/);
		const run = await rpc('tools/call', { name: 'execute_codemode', arguments: { code: `const g = assets.box(1); const m = assets.pbr({}); return scene.create({ name: 'Remote', mesh: { geometry: g, material: m, instances: ather.grid(4, 4, 2).map((position) => ({ position })) } }).id;` } });
		assert.equal(run['result'].structuredContent.ok, true);
		assert.equal(scene.root.children.at(-1)!.name, 'Remote', 'mutation reached the live scene through the socket');
		assert.equal((await rpc('tools/call', { name: 'undo' }))['result'].structuredContent.changed, true);
		assert.notEqual(scene.root.children.at(-1)!.name, 'Remote');

		const evil = new WebSocket(`ws://127.0.0.1:${hub.port}`, { headers: { origin: 'https://evil.example' } } as never);
		await Promise.race([once(evil, 'error'), once(evil, 'close')]);
		assert.equal(evil.readyState, WebSocket.CLOSED, 'foreign origin is refused');
		assert.match(hub.description, /ws-test/, 'the legitimate bridge stays active');
	} finally {
		conn.close();
		await hub.close();
	}
});

test('mcp: CLI over stdio (demo scene) and argument parsing', async () => {
	assert.deepEqual(parseArgs(['--transport', 'http', '--ws-port=9000', '--enable-codemode', '--read-only']), {
		transport: 'http', port: 3333, host: '127.0.0.1', wsPort: 9000, enableCodeMode: true, readOnly: true, scene: 'bridge', assetRoot: process.cwd(), allowOrigins: [],
	});
	assert.throws(() => parseArgs(['--transport', 'carrier-pigeon']), /stdio or http/);
	const child = spawn(process.execPath, [path.join(ROOT, 'dist/mcp-cli.mjs'), '--scene', 'demo', '--enable-codemode'], { stdio: ['pipe', 'pipe', 'pipe'] });
	const lines: string[] = [];
	let buf = '';
	child.stdout.on('data', (c: Buffer) => {
		buf += c;
		const parts = buf.split('\n');
		buf = parts.pop()!;
		lines.push(...parts);
	});
	const send = (m: unknown) => child.stdin.write(JSON.stringify(m) + '\n');
	send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'cli-test', version: '1' } } });
	send({ jsonrpc: '2.0', method: 'notifications/initialized' });
	send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'execute_codemode', arguments: { code: 'return scene.nodes().map((n) => n.name);', dryRun: true } } });
	const deadline = Date.now() + 15000;
	while (lines.length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
	child.stdin.end();
	await once(child, 'close');
	const [init, call] = lines.map((l) => JSON.parse(l));
	assert.equal(init.result.serverInfo.name, '@ather3d/mcp');
	assert.deepEqual(call.result.structuredContent.result, ['root', 'HeroCube', 'SunLight', 'MainCamera']);
});

test('example: agent builds 100 instanced PBR cubes with one transaction', async () => {
	const s = await runAgentCodeModeGrid();
	assert.ok(s.sdkInPrompt);
	assert.deepEqual(s.naive.result, { drawCalls: { before: 2, after: 202 }, duplicateGroups: [100] });
	assert.equal(s.instancedDryRun.diff.applied, false);
	assert.equal(s.instancedDryRun.metrics.drawCallDelta, 2);
	assert.equal(s.applied.ok, true);
	assert.equal(s.applied.metrics.source, 'measured');
	assert.equal(s.applied.metrics.measured!.after.drawCalls, 2);
	assert.equal(s.applied.metrics.measured!.after.triangles, 12 + 100 * 12);
	assert.equal(s.audit.ok, true);
	assert.equal(s.diff.transactions.length, 1);
	assert.match(readFileSync(path.join(ROOT, 'packages/codemode/generated/sdk.d.ts'), 'utf8'), /interface SceneApi/);
	const demo = await createDemoSession();
	assert.equal(demo.snapshot().nodes.length, 4);
	demo.dispose();
});
