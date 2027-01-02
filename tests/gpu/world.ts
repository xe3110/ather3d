// Part of the real-GPU check (./check.ts): order-independent transparency, occlusion culling, baked light, compute shaders.
import { bakeLight, createLiveLight } from '../../src/bake/index.ts';
import { canCompute, createCompute, instancesOf, storage, verticesOf } from '../../src/compute/index.ts';
import { SceneNode, lambertMaterial, unlitMaterial, type GeometryData, type MaterialData, type NodeAttachment, type ResourceHandle, type SceneGraph } from '../../src/core/index.ts';
import { createEditor, keyTool, playTool, solidTool, textureTool } from '../../src/editor/index.ts';
import { PostProcessor } from '../../src/postprocessing/index.ts';
import { createSphereGeometry, uploadTexture, useOIT, useOcclusionCulling, type FrameStats, type Renderer } from '../../src/renderer/index.ts';

export type Vec3 = [number, number, number];
export interface Shot { rgb(x: number, y: number): Vec3 }
type Geometry = ResourceHandle<GeometryData>;
export interface Tools {
	readonly kind: 'webgpu' | 'webgl2';
	readonly size: number;
	check(name: string, ok: boolean, detail: unknown): void;
	/** `renderScene()` of ./check.ts: seen from 14 above. */
	render(build: (scene: SceneGraph, mat: (m: MaterialData) => ResourceHandle<MaterialData>, box: Geometry, upload: (name: string, g: GeometryData) => Geometry) => void, draw: (scene: SceneGraph, camera: SceneNode, renderer: Renderer) => void | Promise<void>, ortho?: number): Promise<Shot>;
}
export const still = { castShadow: false, receiveShadow: false } as const;
export const is = (a: readonly number[], b: readonly number[], by: number): boolean => a.every((v, k) => Math.abs(v - b[k]!) <= by);
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** What shows at a place of the world. */
export const at = (p: Shot, x: number, y: number, z: number, ortho = 0): Vec3 => {
	const h = ortho || (14 - y) * Math.tan(Math.PI / 6) * 2;
	return p.rgb(0.5 + x / h, 0.5 + z / h);
};

export async function worldChecks(t: Tools): Promise<void> {
	await transparency(t);
	await occlusion(t);
	await baking(t);
	await liveLight(t);
	await compute(t);
	await editing(t);
}

async function transparency({ size, check, render }: Tools): Promise<void> {
	const tilts = [-0.5, 0.5, 0], spots: [number, number][] = [[-1.6, 0], [-0.7, 0.6], [0.7, 0], [1.6, 0.3], [1.2, 0.9], [-0.4, -0.7]];
	/** Three panes, red, green and blue, that cross along one line: their centers are equally far, so only `order` sorts them. */
	const panes = async (order: readonly number[], on: boolean, how = '', ortho = 0): Promise<{ spots: Vec3[]; over: Vec3; under: Vec3; bare: Vec3 }> => {
		const p = await render((s, mat, box) => {
			s.background = [0.2, 0.2, 0.2];
			const add = (position: Vec3, scale: Vec3, m: MaterialData, tilt = 0): void => void s.add(new SceneNode({ position, scale, quaternion: [0, 0, Math.sin(tilt / 2), Math.cos(tilt / 2)], attachment: { kind: 'mesh', geometry: box, material: mat(m), ...still } }));
			for (const i of order) add([0, 0, 0], [6, 0.01, 4], unlitMaterial({ baseColor: [+(i === 0), +(i === 1), +(i === 2), 0.5], alphaMode: 'blend' }), tilts[i]);
			add([0, 4, -1.6], [6, 0.2, 0.4], unlitMaterial({ baseColor: [1, 1, 1, 1] }));
			add([0, -5, 1.8], [8, 0.2, 0.6], unlitMaterial({ baseColor: [1, 1, 1, 1] }));
		}, (s, cam, r) => {
			useOIT(on);
			const post = how === 'post' ? new PostProcessor(r, { width: size, height: size }) : null;
			for (let i = 0; i < 2; i++) post ? post.render(s, cam, 1) : r.render(s, cam, 1);
			useOIT(false);
		}, ortho);
		return { spots: spots.map(([x, z]) => at(p, x, 0, z, ortho)), over: at(p, 0.5, 4, -1.6, ortho), under: at(p, 0.6, -5, 1.8, ortho), bare: at(p, 0, 0, 4.5, ortho) };
	};
	const all = async (on: boolean, how = '', ortho = 0) => [await panes([0, 1, 2], on, how, ortho), await panes([2, 1, 0], on, how, ortho), await panes([1, 0, 2], on, how, ortho)];
	const sorted = await all(false);
	check('OIT: without it, crossing panes depend on their order', !sorted[1]!.spots.every((c, i) => is(c, sorted[0]!.spots[i]!, 20)), sorted.map((s) => s.spots[0]));
	for (const [name, how, ortho] of [['on the canvas', '', 0], ['in post-processing', 'post', 0], ['from an orthographic camera', '', 12]] as const) {
		const got = await all(true, how, ortho);
		check(`OIT: any order gives the same picture ${name}`, got.every((g) => g.spots.every((c, i) => is(c, got[0]!.spots[i]!, 3))), got.map((g) => g.spots));
		// Three halves let an eighth of the background through; the rest is the panes' own, the nearest one's most.
		const [first] = got as [(typeof got)[0]], own = first.spots.map((c) => c.map((v) => v - first.bare[0] / 8));
		check(`OIT: the background shows through as much as it should, and the nearest pane most ${name}`, own.every((c, i) => {
			const heights = tilts.map((a) => Math.tan(a) * spots[i]![0]), top = heights.indexOf(Math.max(...heights));
			// White comes out at 232; post-processing blends light, not colors, so there the sum says nothing.
			return (!!how || Math.abs(c[0]! + c[1]! + c[2]! - (232 * 7) / 8) < 6) && c[top] === Math.max(...c);
		}), { own, bare: first.bare });
		check(`OIT: solid things hide and are seen through ${name}`, is(first.over, [232, 232, 232], 2) && first.under.reduce((s, v) => s + v, 0) > first.spots[2]!.reduce((s, v) => s + v, 0) + 25, { over: first.over, under: first.under });
	}
}

async function occlusion({ size, check, render }: Tools): Promise<void> {
	for (const post of [false, true]) {
		let wall: SceneNode, first: FrameStats, hidden: FrameStats, fast: FrameStats, open: FrameStats, shots: Vec3[] = [];
		const p = await render((s, mat, box, upload) => {
			const ball = upload('Ball', createSphereGeometry(0.5, 24, 16)), white = mat(unlitMaterial({ baseColor: [1, 1, 1, 1] }));
			for (let i = 0; i < 6; i++) s.add(new SceneNode({ position: [(i % 3) - 1, 0, i > 2 ? 0.6 : -0.6], attachment: { kind: 'mesh', geometry: ball, material: white, ...still } }));
			// One beside the wall, and one that only peeks out from behind it.
			for (const x of [5, 2.6]) s.add(new SceneNode({ position: [x, 0, 0], attachment: { kind: 'mesh', geometry: ball, material: white, ...still } }));
			s.add((wall = new SceneNode({ position: [0, 4, 0], scale: [3.2, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [1, 0, 0, 1] })), ...still } })));
		}, async (s, cam, r) => {
			useOcclusionCulling();
			const pp = post ? new PostProcessor(r, { width: size, height: size }) : null, frame = (): FrameStats => {
				const st = pp ? pp.render(s, cam, 1) : r.render(s, cam, 1);
				return st as FrameStats;
			};
			// The answers come some frames later, and on a slow GPU many: it goes on until as many as should be are left out.
			const few = async (left = -1): Promise<FrameStats> => {
				let st = frame();
				for (let i = 0; i < 6 || (left >= 0 && st.culledNodes !== left && i < 200); i++) await wait(12), (st = frame());
				return st;
			};
			first = frame();
			hidden = await few(6);
			// A jump makes every verdict void at once.
			cam.setPosition(3, 14, 0);
			fast = frame();
			cam.setPosition(0, 14, 0);
			await few(6);
			wall.setPosition(0, 4, 40);
			open = await few(1);
			wall.setPosition(0, 4, 0);
			await few();
			useOcclusionCulling(false);
		});
		shots = [at(p, 0, 4, 0), at(p, 5, 0, 0), at(p, 2.8, 0, 0)];
		const name = post ? 'in post-processing' : 'on the canvas', got = { first: first!.culledNodes, hidden: hidden!.culledNodes, fast: fast!.culledNodes, open: open!.culledNodes, shots };
		check(`occlusion culling: meshes behind a wall are left out, those in sight are not ${name}`, got.first === 0 && got.hidden === 6 && is(shots[0]!, [232, 0, 0], 3) && is(shots[1]!, [232, 232, 232], 3) && is(shots[2]!, [232, 232, 232], 3), got);
		// The wall itself is out of view then.
		check(`occlusion culling: they are back once the camera jumps or the wall is gone ${name}`, got.fast === 0 && got.open === 1, got);
	}
}

async function baking({ check, render }: Tools): Promise<void> {
	const sky: Vec3 = [0.5, 0.25, 0.1], floor = (s: SceneGraph, mat: (m: MaterialData) => ResourceHandle<MaterialData>, box: Geometry, light: NodeAttachment, upload?: (n: string, g: GeometryData) => Geometry): void => {
		s.add(new SceneNode({ position: [0, -0.5, 0], scale: [8, 1, 8], attachment: { kind: 'mesh', geometry: box, material: mat(lambertMaterial({ baseColor: [0.8, 0.8, 0.8, 1] })), ...still } }));
		s.add(new SceneNode({ name: 'light', position: [1, 3, 0], attachment: light }));
		if (upload) s.add(new SceneNode({ name: 'ball', position: [0, 2, 0], attachment: { kind: 'mesh', geometry: upload('Ball', createSphereGeometry(0.8)), material: mat(lambertMaterial({ baseColor: [0.8, 0.8, 0.8, 1] })), ...still } }));
	};
	const spots = [[2.5, 0, 0], [-2, 0, 2], [0.5, 0, -3]] as Vec3[], see = (p: Shot): Vec3[] => spots.map((s) => at(p, ...s));
	const live = see(await render((s, mat, box) => floor(s, mat, box, { kind: 'ambient-light', color: sky, intensity: 1 } as NodeAttachment), (s, cam, r) => void r.render(s, cam, 1)));
	let ball: Vec3[] = [];
	const baked = await render((s, mat, box, upload) => floor(s, mat, box, { kind: 'ambient-light', color: sky, intensity: 0 } as NodeAttachment, upload), async (s, cam, r) => {
		const b = await bakeLight(s, r, { texels: 4, sky, bounces: 1, samples: 32, filter: (n) => n.name !== 'ball' });
		b.probes([-1, 1.5, -1], [1, 2.5, 1], 1);
		r.render(s, cam, 1);
	});
	ball = [at(baked, 0, 2.8, 0)];
	check('baking: a sky baked into a light map lights as an ambient light of its color', see(baked).every((c, i) => is(c, live[i]!, 3)), { live, baked: see(baked) });
	check('baking: probes light what moves', is(ball[0]!, live[0]!, 6), { ball, live: live[0] });
	const lamp = { kind: 'point-light', color: [1, 0.9, 0.7], intensity: 12 } as unknown as NodeAttachment;
	const lit = see(await render((s, mat, box) => floor(s, mat, box, lamp), (s, cam, r) => void r.render(s, cam, 1)));
	const map = see(await render((s, mat, box) => floor(s, mat, box, lamp), async (s, cam, r) => {
		await bakeLight(s, r, { texels: 8, bounces: 0, direct: true });
		for (const n of s.root.children) if (n.name === 'light') n.visible = false;
		r.render(s, cam, 1);
	}));
	check('baking: a baked lamp lights as the live one', map.every((c, i) => is(c, lit[i]!, 4)) && lit[0]![0] > 60, { lit, map });
}

async function liveLight({ check, render }: Tools): Promise<void> {
	const white = lambertMaterial({ baseColor: [0.8, 0.8, 0.8, 1] }), sky: Vec3 = [0.5, 0.35, 0.2], room = { min: [-6, 0.25, -4], max: [6, 4.25, 4] } as const;
	const build = (light: Partial<NodeAttachment> | null, wall: boolean) => (s: SceneGraph, mat: (m: MaterialData) => ResourceHandle<MaterialData>, box: Geometry): void => {
		s.background = [0, 0, 0];
		const add = (position: Vec3, scale: Vec3, m: MaterialData): void => void s.add(new SceneNode({ position, scale, attachment: { kind: 'mesh', geometry: box, material: mat(m), ...still } }));
		add([0, -0.5, 0], [16, 1, 12], white);
		if (wall) add([3, 1.5, 0], [0.6, 3, 8], lambertMaterial({ baseColor: [0.9, 0.05, 0.05, 1] }));
		if (light) s.add(new SceneNode({ name: 'lamp', position: [-4, 5, 0], attachment: light as NodeAttachment }));
	};
	const spots = (p: Shot): Vec3[] => [[-1, 0], [1.6, 0], [2.2, 1]].map(([x, z]) => at(p, x!, 0, z!)), sun = { kind: 'directional-light', color: [1, 1, 1], intensity: 2, target: [0, 1, 0] } as Partial<NodeAttachment>;
	const ambient = spots(await render(build({ kind: 'ambient-light', color: sky, intensity: 1 }, false), (s, cam, r) => void r.render(s, cam, 1)));
	const open = spots(await render(build({ kind: 'ambient-light', color: [0, 0, 0], intensity: 1 }, false), (s, cam, r) => {
		const gi = createLiveLight(s, r, { ...room, sky });
		for (let i = 0; i < 8; i++) gi.update(Infinity);
		r.render(s, cam, 1);
		gi.dispose();
	}));
	check('live light: an open sky lights as an ambient light of its color', open.every((c, i) => is(c, ambient[i]!, 5)), { open, ambient });
	const shots: Vec3[][] = [];
	for (const step of ['none', 'lit', 'off', 'gone']) shots.push(spots(await render((s, mat, box) => {
		build(sun, true)(s, mat, box);
		s.add(new SceneNode({ attachment: { kind: 'ambient-light', color: [0, 0, 0], intensity: 1 } }));
	}, (s, cam, r) => {
		const gi = step === 'none' ? null : createLiveLight(s, r, room), lamp = s.root.children.find((n) => n.name === 'lamp')!;
		for (let i = 0; i < 8; i++) gi?.update(Infinity);
		if (step === 'off') {
			lamp.visible = false;
			for (let i = 0; i < 12; i++) gi!.update(Infinity);
		}
		if (step === 'gone') r.render(s, cam, 1), gi!.dispose();
		r.render(s, cam, 1);
	})));
	const [none, lit, off, gone] = shots as [Vec3[], Vec3[], Vec3[], Vec3[]], red = (a: Vec3, b: Vec3): number => a[0] - b[0] - (a[1] - b[1]);
	check('live light: a red wall in the sun reddens the floor beside it, less farther off', red(lit[1]!, none[1]!) > 6 && red(lit[1]!, none[1]!) > red(lit[0]!, none[0]!) + 2, { none, lit });
	check('live light: with the sun out, so is what bounced; and it goes when disposed of', off.every((c) => Math.max(...c) < 6) && gone.every((c, i) => is(c, none[i]!, 1)), { off, gone, none });
	// A thin wall between a bright room and a dark one, which only a leak could light.
	const split = async (wide: number, moving: 'none' | 'left' | 'right' | 'gone' = 'none'): Promise<Vec3[]> => {
		const p = await render((s, mat, box) => {
			s.background = [0, 0, 0];
			const add = (position: Vec3, scale: Vec3, m = white, name = ''): void => void s.add(new SceneNode({ name, position, scale, attachment: { kind: 'mesh', geometry: box, material: mat(m), ...still } }));
			add([0, -0.5, 0], [12, 1, 8]), add([0, 2, -4.5], [12, 4, 1]), add([0, 2, 4.5], [12, 4, 1]), add([-6.5, 2, 0], [1, 4, 8]), add([6.5, 2, 0], [1, 4, 8]);
			// Below 0: a thin roof, seen from above, instead of a wall.
			if (wide < 0) add([0, 4 - wide / 2, 0], [12, -wide, 8]);
			else if (wide) add([0, 2, 0], [wide, 4, 8]);
			if (moving !== 'none') add([moving === 'left' ? -4.5 : 4.5, 0.8, 0], [0.4, 1.6, 4], lambertMaterial({ baseColor: [0.95, 0.02, 0.02, 1] }), 'mover');
			s.add(new SceneNode({ attachment: { kind: 'ambient-light', color: [0, 0, 0], intensity: 1 } }));
			s.add(new SceneNode({ position: [-3, 3.4, 0], attachment: { kind: 'spot-light', color: [1, 1, 1], intensity: 60, angle: 0.55, penumbra: 0.2, target: [-3, 0, 0], castShadow: false } }));
		}, (s, cam, r) => {
			const gi = createLiveLight(s, r, { min: [-5.8, 0.2, -3.8], max: [5.8, 3.8, 3.8], spacing: 1.2, moves: (n) => n.name === 'mover' }), mover = s.root.children.find((n) => n.name === 'mover');
			for (let i = 0; i < 10; i++) gi.update(Infinity);
			if (moving === 'right' || moving === 'gone') {
				// It comes over from the dark side.
				if (moving === 'gone') mover!.visible = false;
				else mover!.setPosition(-4.5, 0.8, 0);
				for (let i = 0; i < 12; i++) gi.update(Infinity);
			}
			r.render(s, cam, 1);
			gi.dispose();
		});
		return [[-3.6, 2.9], [0.7, 0], [2, 0]].map(([x, z]) => at(p, x!, wide < 0 ? 4 - wide : 0, z!));
	};
	const [no, thin, left, right, gone2] = [await split(0), await split(0.1), await split(0.1, 'left'), await split(0.1, 'right'), await split(0.1, 'gone')], dark = (c: Vec3): number => Math.max(...c);
	const roof = await split(-0.06);
	check('live light: none comes out through a thin roof', roof.every((c) => dark(c) < 3), { roof });
	check('live light: a wall a twelfth as thick as the probes are apart holds it back', dark(no[2]!) > 12 && dark(thin[1]!) < 8 && dark(thin[2]!) < 8, { no, thin });
	check('live light: what moves sends its color back where it is now, and not where it was', red(left[0]!, thin[0]!) > 4 && Math.abs(red(right[0]!, left[0]!)) <= 4 && Math.abs(red(gone2[0]!, thin[0]!)) <= 1, { thin, left, right, gone: gone2 });
}

async function compute({ kind, check, render }: Tools): Promise<void> {
	let got: Record<string, unknown> = {}, wave: Geometry;
	const instances = new Float32Array(32);
	for (const i of [0, 1]) instances.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], i * 16);
	const p = await render((s, mat, box, upload) => {
		const plain = (c: readonly [number, number, number]): ResourceHandle<MaterialData> => mat(unlitMaterial({ baseColor: [...c, 1] }));
		wave = upload('Wave', createSphereGeometry(0.5, 8, 6));
		s.add(new SceneNode({ position: [-3, 0, 0], attachment: { kind: 'mesh', geometry: wave, material: plain([1, 0, 0]), ...still } }));
		s.add(new SceneNode({ attachment: { kind: 'mesh', geometry: box, material: plain([0, 1, 0]), instances, instanceBounds: { min: [-9, -9, -9], max: [9, 9, 9] }, ...still } }));
	}, async (s, cam, r) => {
		r.render(s, cam, 1);
		if (kind === 'webgl2') {
			got = { can: canCompute(r), error: await createCompute(r, { code: '' }).catch((e: Error) => e.message) };
			return;
		}
		const numbers = storage(r, Uint32Array.from({ length: 100 }, (_, i) => i)), total = storage(r, 1, 'atomic<u32>');
		const square = await createCompute(r, { code: '@compute @workgroup_size(10) fn main(@builtin(global_invocation_id) id: vec3u) { let v = numbers[id.x] * u32(u.times); numbers[id.x] = v; atomicAdd(&total[0], v); }', buffers: { numbers, total }, uniforms: { times: 2, unused: [1, 2, 3] } });
		square.run(10);
		square.run(10, 1, 1, { times: 3 });
		// The mesh moves 2 along +Z, the instances apart; a texture is painted.
		const move = await createCompute(r, { code: '@compute @workgroup_size(8) fn main(@builtin(global_invocation_id) id: vec3u) { if (id.x < arrayLength(&v)) { v[id.x].z += u.by.z; } }', buffers: { v: verticesOf(r, wave) }, uniforms: { by: [0, 0, 2] } });
		move.run(Math.ceil(verticesOf(r, wave).length / 8));
		const spread = await createCompute(r, { code: '@compute @workgroup_size(2) fn main(@builtin(global_invocation_id) id: vec3u) { at[id.x][3] = vec4f(2.0 + f32(id.x) * 2.0, 0.0, 0.0, 1.0); }', buffers: { at: instancesOf(r, instances) } });
		spread.run(1);
		const image = { width: 64, height: 1, format: 'rgba8unorm' as const, data: new Uint8Array(256) }, texture = uploadTexture(s, r, 'Painted', image), pixels = storage(r, 64, 'u32'), back = storage(r, 64, 'vec4f');
		(await createCompute(r, { code: '@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { pixels[id.x] = pack4x8unorm(vec4f(f32(id.x) / 63.0, 0.0, 1.0, 1.0)); }', buffers: { pixels } })).run(1);
		pixels.copyTo(texture);
		(await createCompute(r, { code: '@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { back[id.x] = textureLoad(picture, vec2u(id.x, 0u), 0); }', buffers: { back }, textures: { picture: texture } })).run(1);
		got = {
			can: canCompute(r), sum: (await total.read())[0], last: (await numbers.read())[99], painted: Array.from((await back.read()).slice(252)),
			error: await createCompute(r, { code: '@compute @workgroup_size(1)\nfn main() { nope(); }', buffers: { numbers } }).catch((e: Error) => e.message),
		};
		r.render(s, cam, 1);
	});
	if (kind === 'webgl2') return check('compute shaders: WebGL 2 says that it has none', got['can'] === false && /WebGPU/.test(String(got['error'])), got);
	check('compute shaders: buffers, uniforms, atomics and textures', got['can'] === true && got['sum'] === 4950 * 8 && got['last'] === 594 && is(got['painted'] as number[], [1, 0, 1, 1], 0.01), got);
	check('compute shaders: errors name the line', /line 2: .*nope/.test(String(got['error'])), got['error']);
	const seen = [at(p, -3, 0, 2), at(p, -3, 0, 0), at(p, 2, 0.5, 0), at(p, 4, 0.5, 0), at(p, 0, 0.5, 0)], on = (c: Vec3): boolean => Math.max(...c) > 200;
	check('compute shaders: they move a mesh’s vertices and instances', String(seen.map(on)) === 'true,false,true,true,false', seen);
}

async function editing({ check, render }: Tools): Promise<void> {
	let got: Record<string, unknown> = {};
	await render((s, mat, box) => void s.add(new SceneNode({ name: 'Crate', attachment: { kind: 'mesh', geometry: box, material: mat(lambertMaterial({ baseColor: [0.5, 0.5, 0.5, 1] })), ...still } })), async (s, cam, r) => {
		const canvas = (r.backend as unknown as { canvas: HTMLCanvasElement }).canvas, holder = document.body.appendChild(document.createElement('div')), before = s.root.children.length, crate = s.root.children[0]!;
		const e = createEditor(s, r, cam, canvas, { container: holder, orbit: false }), ui = holder.firstElementChild!.shadowRoot!, frame = (): void => (e.update(), void r.render(s, cam, 1));
		const type = (label: string, value: string): void => {
			const i = ui.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
			i.value = value;
			for (const k of ['input', 'change']) i.dispatchEvent(new Event(k));
		};
		// A click in the middle of the view picks the crate.
		const area = canvas.getBoundingClientRect(), at = { button: 0, bubbles: true, pointerId: 1, clientX: area.left + area.width / 2, clientY: area.top + area.height / 2 };
		frame();
		for (const k of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(k, at));
		const picked = e.selected?.name;
		e.selected = crate;
		type('Position X', '2');
		type('Rotation ° Y', '90');
		const placed = [...crate.position, ...crate.quaternion].map((v) => +v.toFixed(3));
		e.undo();
		e.undo();
		const undone = [...crate.position, ...crate.quaternion];
		e.redo();
		const add = ui.querySelector<HTMLSelectElement>('select')!;
		add.value = 'Sphere';
		add.dispatchEvent(new Event('change'));
		frame();
		const rows = [...ui.querySelectorAll('.row span')].map((x) => x.textContent), glb = await e.toGLB();
		e.remove(e.selected!);
		const left = s.root.children.filter((n) => !n.name.startsWith('ather3d:')).length;
		e.dispose();
		got = { picked, placed, undone, redone: crate.position[0], rows, glb: String.fromCharCode(...glb.subarray(0, 4)), left: left - before, gone: s.root.children.length - before, panels: holder.childElementCount };
		holder.remove();
	});
	check('editor: picks, types, undoes, adds, saves, and leaves nothing behind', JSON.stringify(got) === JSON.stringify({ picked: 'Crate', placed: [2, 0, 0, 0, 0.707, 0, 0.707], undone: [0, 0, 0, 0, 0, 0, 1], redone: 2, rows: ['Scene', 'Crate', 'Camera', 'Sphere'], glb: 'glTF', left: 0, gone: 0, panels: 0 }), got);
	let more: Record<string, unknown> = {};
	await render((s, mat, box) => {
		for (const [name, x] of [['A', 0], ['B', 0.5], ['C', 3]] as const) s.add(new SceneNode({ name, position: [x, 0, 0], attachment: { kind: 'mesh', geometry: box, material: mat(lambertMaterial({ baseColor: [0.5, 0.5, 0.5, 1] })), ...still } }));
	}, async (s, cam, r) => {
		const canvas = (r.backend as unknown as { canvas: HTMLCanvasElement }).canvas, holder = document.body.appendChild(document.createElement('div')), [a, b, c] = s.root.children as [SceneNode, SceneNode, SceneNode];
		const e = createEditor(s, r, cam, canvas, { container: holder, orbit: false, tools: [
			playTool({ Slide: { values: { speed: 1, far: false }, start: (n, v) => (dt) => void n.setPosition(n.position[0] + v['speed']! * dt, 0, 0) } }), textureTool(), solidTool(), keyTool({ seconds: 2 }),
		] }), ui = holder.firstElementChild!.shadowRoot!, frame = (): void => (e.update(), void r.render(s, cam, 1));
		const button = (text: string): HTMLButtonElement => [...ui.querySelectorAll('button')].find((x) => x.textContent === text)!, row = (name: string, shiftKey = false): void => {
			frame();
			[...ui.querySelectorAll('.row')].find((x) => x.querySelector('span')!.textContent === name)!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey }));
			frame();
		}, on = (): string[] => s.root.children.filter((n) => n === a || n === b || n === c || n.name === 'Group').map((n) => n.name);
		const pick = (label: string, value: string, type = 'change'): void => {
			const i = ui.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!;
			i.value = value;
			i.dispatchEvent(new Event(type));
		};
		// Two at once: cut one out of the other, then put them in a group.
		row('A'), row('B', true);
		const two = !button('Cut').disabled, size = (): number => (a.attachment as { geometry: Geometry }).geometry.value.bounds.max[0];
		button('Cut').click();
		const cut = [on(), size()];
		e.undo();
		const uncut = [on(), size()];
		row('A'), row('B', true);
		pick('Add', 'Group');
		const grouped = [on(), a.parent?.name, b.parent?.children.length];
		e.undo();
		const loose = on();
		// A script moves C while it plays, and stops where it was.
		row('C');
		pick('Add a script', 'Slide');
		pick('speed', '20', 'input');
		const uses = JSON.stringify(c.extras);
		button('▶ Play').click();
		await wait(60);
		frame();
		const went = c.position[0] > 3;
		button('■ Stop').click();
		const back = c.position[0];
		// Two keys, and halfway between them.
		button('◆ Key').click();
		pick('Time', '2', 'input');
		c.setPosition(7, 0, 0);
		button('◆ Key').click();
		pick('Time', '1', 'input');
		const between = c.position[0], glb = new TextDecoder().decode((await e.toGLB()).slice(20, 6000));
		// A picture on it.
		const png = await new Promise<Blob>((done) => Object.assign(document.createElement('canvas'), { width: 4, height: 4 }).toBlob((x) => done(x!))), files = new DataTransfer(), file = ui.querySelector<HTMLInputElement>('.props input[type=file]')!;
		files.items.add(new File([png], 'a.png', { type: 'image/png' }));
		file.files = files.files;
		file.dispatchEvent(new Event('change'));
		const map = (): number | undefined => (c.attachment as { material: ResourceHandle<MaterialData> }).material.value.baseColorTexture?.value.width;
		for (let i = 0; i < 40 && !map(); i++) await wait(25);
		const picture = map();
		e.undo();
		e.dispose();
		more = { two, cut, uncut, grouped, loose, uses, went, back, between: +between.toFixed(3), saved: glb.includes('"animations"') && glb.includes('"Slide"'), picture, none: map(), left: holder.childElementCount };
		holder.remove();
	});
	check('editor tools: solids, groups, scripts, keys and pictures', JSON.stringify(more) === JSON.stringify({ two: true, cut: [['A', 'C'], 0], uncut: [['A', 'B', 'C'], 0.5], grouped: [['C', 'Group'], 'Group', 2], loose: ['A', 'B', 'C'], uses: '{"scripts":[{"name":"Slide","values":{"speed":20,"far":false}}]}', went: true, back: 3, between: 5, saved: true, picture: 4, left: 0 }), more);
}
