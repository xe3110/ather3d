// Particles that the GPU moves. Each is written to a buffer once, when it is born; the vertex shader works out where it
// is, how big and in what color from its age. So a frame costs the CPU nothing for those already flying.
import { SceneNode, type MaterialData, type SceneGraph } from '../core/index.ts';
import { composeTRS, createMat4, quatFromAxisAngle, type AABB, type Mat4, type Quat, type Vec3 } from '../math/index.ts';
import { spriteGeometry, spriteMaterial } from '../primitives/index.ts';
import { GLSL_UNIFORMS } from '../primitives/shared.ts';
import { spriteBody } from '../primitives/support.ts';
import { registerMaterial, uploadGeometry, type Renderer } from '../renderer/index.ts';
import { effects, type PrimitiveVertexCode, type RenderEffect } from '../shading/index.ts';
import type { Crowd, ParticleOptions, Particles } from './index.ts';
import { born, fly, refresh, settle, sizeAt, type ParticleSettings } from './spawn.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

/** A particle on its way: where it set off from, in its node's space, how fast, and what its acceleration is and (`g`) would be if nothing held it. */
export interface Flight {
	readonly p: Vec3;
	readonly v: Vec3;
	readonly a: Vec3;
	readonly g: Vec3;
	readonly drag: number;
	/** How wide it is, and how many seconds it has left. */
	readonly size: number;
	readonly left: number;
}
/** Its next flight, `after` seconds of this one. Anything else in it is handed back when that one is looked at. */
export interface NextFlight extends Flight {
	readonly after: number;
}

/** Finds where a flight ends, and how it goes on from there. */
export interface FlightPlanner {
	(flight: Flight, world: Mat4): NextFlight | undefined;
	/** For what can't be foreseen: shown all particles at each step, as `together` is. */
	readonly step?: (all: Crowd, moved: (i: number) => void, world: Mat4, dt: number) => void;
}

export interface GPUParticleOptions extends Omit<ParticleOptions, 'collide'> {
	/** What they bump into: `bounceAhead([planeCollider()])` (default nothing). Asked when one is born, and at each of its bounces. */
	readonly collide?: FlightPlanner;
}

// An instance's matrix holds where and when it set off, its velocity and birth, its life, scale, angle and spin, and its
// acceleration and (by chance) axis. The material's custom parameters are the time and drag. Sizes and colors are written
// into the shader.
const vertexCode = ({ sizes, colors }: ParticleSettings, mesh: boolean): PrimitiveVertexCode => (wgsl) => {
	const num = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);
	const stops = (name: string, all: readonly string[]): string => all.slice(1).map((s, k) => `\n  ${name} = mix(${name}, ${s}, clamp(t * ${num(all.length - 1)} - ${num(k)}, 0.0, 1.0));`).join('');
	const color = colors.map((c) => `V4(${c.map(num).join(', ')})`), size = sizes.map(num);
	const lines = `F s = CUSTOM.x - INST[0].w;
  F age = CUSTOM.x - INST[1].w;
  F t = age / INST[2].x;
  F run = s;
  F fall = s * s * 0.5;
  if (CUSTOM.y > 0.0) { run = (1.0 - exp(-CUSTOM.y * s)) / CUSTOM.y; fall = (s - run) / CUSTOM.y; }
  F size = ${size[0]};${stops('size', size)}
  size *= INST[2].y * step(0.0, t) * (1.0 - step(1.0, t));
  C tint = ${color[0]};${stops('tint', color)}
  COLOR *= tint;
  F spun = INST[2].z + INST[2].w * age;
  M place = MODEL * MAT(V4(size, 0.0, 0.0, 0.0), V4(0.0, size, 0.0, 0.0), V4(0.0, 0.0, size, 0.0), V4(INST[0].xyz + INST[1].xyz * run + INST[3].xyz * fall, 1.0));
  `;
	const body = mesh
		? `F round = fract(INST[3].w * 1000.0) * 6.2831853;
  F high = INST[3].w * 2.0 - 1.0;
  W axis = V3(V2(cos(round), sin(round)) * sqrt(1.0 - high * high), high);
  W at = POS * cos(spun) + cross(axis, POS) * sin(spun) + axis * dot(axis, POS) * (1.0 - cos(spun));
  W nor = NORMAL * cos(spun) + cross(axis, NORMAL) * sin(spun) + axis * dot(axis, NORMAL) * (1.0 - cos(spun));
  C worldP = place * V4(at, 1.0);
  OUT_worldPos = worldP.xyz;
  OUT_normal = normalize((NORMALS * V4(nor, 0.0)).xyz);
  OUT_uv = UV;
  CLIP = VIEW * worldP;`
		: spriteBody(wgsl, 'place', `${wgsl ? 'mat.' : ''}u_rotation + spun`);
	const [w, g] = [
		{ F: 'var', C: 'var', W: 'let', M: 'let', INST: 'instMat', CUSTOM: 'mat.u_custom0', MODEL: 'obj.modelMatrix', NORMALS: 'obj.normalMatrix', MAT: 'mat4x4f', V2: 'vec2f', V3: 'vec3f', V4: 'vec4f', COLOR: 'out.color', POS: 'in.pos', NORMAL: 'in.normal', UV: 'in.uv', OUT_: 'out.', CLIP: 'out.clipPos', VIEW: 'frame.viewProj' },
		{ F: 'float', C: 'vec4', W: 'vec3', M: 'mat4', INST: 'instMat', CUSTOM: 'u_custom0', MODEL: 'u_modelMatrix', NORMALS: 'u_normalMatrix', MAT: 'mat4', V2: 'vec2', V3: 'vec3', V4: 'vec4', COLOR: 'v_color', POS: 'a_pos', NORMAL: 'a_normal', UV: 'a_uv', OUT_: 'v_', CLIP: 'gl_Position', VIEW: 'u_viewProj' },
	] as Record<string, string>[];
	return { decl: wgsl ? '' : `${mesh ? '' : GLSL_UNIFORMS}\nuniform vec4 u_custom0;`, body: (lines + body).replace(/\b([A-Z]+\d?\b|OUT_)/g, (name) => (wgsl ? w : g)![name] ?? name) };
};
const moved = new WeakMap<MaterialData, () => [string, object]>();
const effect: RenderEffect = { frame() {}, draw: (mat, caster) => (!caster && moved.get(mat)?.()) || null };

/**
 * `createParticles()` for tens of thousands and more: the same flight, on WebGPU and WebGL 2, worked out by the vertex
 * shader. What is changed in `settings` holds for new ones, but for `drag`, `sizes` and `colors`, which are for all;
 * each change of `sizes` or `colors` builds a shader.
 */
export function createGPUParticles(scene: SceneGraph, renderer: Renderer, options: GPUParticleOptions = {}): Particles {
	const { max = 10000, geometry, material, random = Math.random, collide, together, ...rest } = options, settings = settle(rest);
	if (!effects.includes(effect)) effects.push(effect);
	const instances = new Float32Array(max * 16), dirty = new Uint8Array(max);
	const drawRange: [number, number] = [0, 0], instanceBounds: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
	const mesh = uploadGeometry(scene, renderer, 'Particles', geometry ?? spriteGeometry());
	const look = registerMaterial(scene, 'Particles', { ...spriteMaterial({ vertexColors: true, ...material }) });
	const mat = look.value as { -readonly [K in keyof MaterialData]: MaterialData[K] };
	moved.set(mat, () => [`gp${!!geometry}${settings.sizes}|${settings.colors}`, { vertexCode: vertexCode(settings, !!geometry) }]);
	const wide = Math.hypot(...mesh.value.bounds.min.map((v, k) => Math.max(-v, mesh.value.bounds.max[k]!)));
	/** Each one's next flight and when it starts, with `collide`. */
	let nexts: (NextFlight | undefined)[] = [], due = new Float64Array(collide ? max : 0);
	const each = together || collide?.step, room = each ? max : 0, crowd = { count: 0, p: new Float32Array(room * 3), v: new Float32Array(room * 3), size: new Float32Array(room), up: new Float32Array(room * 3) };
	/** When the last of them dies; where to look for a free place, whether there is none, and what was written since the last upload. */
	let time = 0, until = 0, next = 0, full = false, from = max, to = 0, owed = 0;
	const alive = (i: number): boolean => time < instances[i * 16 + 7]! + instances[i * 16 + 8]!;

	/** Where they are now, as `createParticles()` writes it. */
	const placed = { at: instances, time: -1 }, matrix = createMat4(), turn: Quat = [0, 0, 0, 1];
	const place = (): Float32Array => {
		if (placed.time === time) return placed.at;
		if (placed.at === instances) placed.at = new Float32Array(max * 16);
		for (let i = 0; i < drawRange[0]; i++) {
			const o = i * 16, r = instances.subarray(o, o + 16), age = time - r[7]!, t = age / r[8]!, size = t < 1 ? sizeAt(settings.sizes, t) * r[9]! : 0;
			const high = r[15]! * 2 - 1, round = ((r[15]! * 1000) % 1) * Math.PI * 2, flat = Math.sqrt(1 - high * high);
			quatFromAxisAngle(turn, geometry ? [Math.cos(round) * flat, Math.sin(round) * flat, high] : [0, 0, 1], r[10]! + r[11]! * age);
			placed.at.set(composeTRS(matrix, fly(r, r.subarray(4), r.subarray(12), settings.drag, time - r[3]!).p, turn, [size, size, size]), o);
		}
		placed.time = time;
		return placed.at;
	};
	const node = new SceneNode({ name: 'Particles', attachment: { kind: 'mesh', geometry: mesh, material: look, castShadow: false, receiveShadow: false, instances, instanceBounds, drawRange, placed: place } });
	scene.add(node);

	/** Sends `i` on a flight that began at `since`: writes it down, makes room for all of it in the box, and looks for its end. */
	const launch = (i: number, flight: Flight, since: number): void => {
		const o = i * 16, { p, v, a, drag, left } = flight;
		instances.set(p, o), (instances[o + 3] = since), instances.set(v, o + 4), instances.set(a, o + 12);
		dirty[i] = 1;
		from = Math.min(from, i);
		to = Math.max(to, i + 1);
		cover(p, v, a, drag, left, instances[o + 9]!);
		if (collide) due[i] = since + ((nexts[i] = collide(flight, node.worldMatrix))?.after ?? Infinity);
	};
	const cover = (p: ArrayLike<number>, v: ArrayLike<number>, a: ArrayLike<number>, drag: number, left: number, scale: number): void => {
		// Straight on, and as far as its acceleration can take it.
		const on = fly([0, 0, 0], v, [0, 0, 0], drag, left).p, fall = fly([0, 0, 0], [0, 0, 0], a, drag, left).p, reach = Math.max(...settings.sizes) * scale * wide;
		for (let k = 0; k < 3; k++) {
			instanceBounds.min[k] = Math.min(instanceBounds.min[k]!, p[k]! + Math.min(0, on[k]!) + Math.min(0, fall[k]!) - reach);
			instanceBounds.max[k] = Math.max(instanceBounds.max[k]!, p[k]! + Math.max(0, on[k]!) + Math.max(0, fall[k]!) + reach);
		}
	};
	/** Lets what can't be foreseen act on all of them, and sends those it moved on their way from there. */
	const meet = (dt: number): void => {
		const { p, v, size, up } = crowd, count = (crowd.count = drawRange[0]), { drag, sizes } = settings, touched = new Set<number>();
		for (let i = 0; i < count; i++) {
			const o = i * 16, s = time - instances[o + 3]!, run = drag ? (1 - Math.exp(-drag * s)) / drag : s, fall = drag ? (s - run) / drag : (s * s) / 2, t = (time - instances[o + 7]!) / instances[o + 8]!;
			if (together) up.set((nexts[i] as { up?: Vec3 } | undefined)?.up ?? [0, 0, 0], i * 3);
			size[i] = t < 1 ? sizeAt(sizes, t) * instances[o + 9]! : 0;
			for (let k = 0; k < 3; k++) {
				const speed = instances[o + 4 + k]!, a = instances[o + 12 + k]!;
				p[i * 3 + k] = instances[o + k]! + speed * run + a * fall;
				v[i * 3 + k] = speed * (1 - drag * run) + a * run;
			}
		}
		const moved = (i: number): void => {
			touched.add(i);
			if (!collide) return;
			// Not into a wall, but along it.
			const r = instances.subarray(i * 16, i * 16 + 16), was = fly(r, r.subarray(4), r.subarray(12), drag, time - r[3]!).p, to = p.subarray(i * 3, i * 3 + 3);
			let way: Flight = { p: was, v: was.map((x, k) => to[k]! - x) as Vec3, a: [0, 0, 0], g: [0, 0, 0], drag: 0, size: size[i]!, left: 1 }, k = 0;
			for (let wall; k < 4 && (wall = collide(way, node.worldMatrix)); k++) way = { ...wall, left: k < 3 ? way.left - wall.after : 0 };
			if (!k) return;
			const end = fly(way.p, way.v, way.a, 0, way.left).p, held = end.map((x, k) => x - to[k]!), far = Math.hypot(...held) || 1;
			up.set(held.map((x) => x / far), i * 3);
			to.set(end);
		};
		collide?.step?.(crowd, moved, node.worldMatrix, dt);
		together?.(crowd, moved);
		for (const i of touched) {
			const at = (all: Float32Array): Vec3 => [all[i * 3]!, all[i * 3 + 1]!, all[i * 3 + 2]!], g = [...settings.gravity] as Vec3;
			launch(i, { p: at(p), v: at(v), a: g, g, drag, size: size[i]!, left: instances[i * 16 + 7]! + instances[i * 16 + 8]! - time }, time);
		}
	};
	const add = (age: number): void => {
		let tries = full ? 0 : max;
		while (tries && next < drawRange[0] && alive(next)) (next = (next + 1) % max), tries--;
		if ((full = !tries)) return;
		const i = next, { from: p, way, life, scale, angle, spin } = born(settings, random), g = [...settings.gravity] as Vec3;
		instances.set([time - age, life, scale, angle, spin, 0, 0, 0, random()], i * 16 + 7);
		drawRange[0] = drawRange[1] = Math.max(drawRange[0], i + 1);
		launch(i, { p: p as Vec3, v: way as Vec3, a: g, g, drag: settings.drag, size: sizeAt(settings.sizes, 0) * scale, left: life }, time - age);
		until = Math.max(until, time - age + life);
		next = (i + 1) % max;
	};
	const empty = (): void => {
		instanceBounds.min.fill(Infinity);
		instanceBounds.max.fill(-Infinity);
	};
	const clear = (): void => {
		// Only once those just made are uploaded.
		if (time < until || from < to) return;
		time = until = next = drawRange[0] = drawRange[1] = 0;
		placed.time = -1;
		empty();
	};
	clear();
	const write = (a: number, b: number): void => renderer.backend.writeBuffer(renderer._getOrCreateInstanceBuffer(instances), instances.subarray(a * 16, b * 16), a * 64);
	const dispose = (): void => {
		node.parent?.remove(node);
		node.dispose();
		look.release();
		mesh.release();
	};
	return {
		node,
		settings,
		/** Counted one by one: for looking at, not for every frame. */
		get count() {
			let n = 0;
			for (let i = 0; i < drawRange[0]; i++) n += +alive(i);
			return n;
		},
		emit(n) {
			clear();
			if (collide) refresh(node);
			while (n-- > 0) add(0);
			placed.time = -1;
		},
		update(dt, order) {
			time += dt;
			full = false;
			// All dead: start over, so that the clock stays near 0, where floats are finest.
			clear();
			// One that never stops: turn the clock back under those still flying, and fit the box to them.
			if (time > 1000) {
				empty();
				for (let i = 0; i < drawRange[0]; i++) {
					const r = instances.subarray(i * 16, i * 16 + 16);
					(r[3]! -= time), (r[7]! -= time), (dirty[i] = 1);
					if (collide) due[i]! -= time;
					if (r[7]! + r[8]! > 0) cover(r, r.subarray(4), r.subarray(12), settings.drag, r[7]! + r[8]! - r[3]!, r[9]!);
				}
				until -= time;
				time = from = 0;
				to = drawRange[0];
			}
			if (collide) {
				refresh(node);
				// A few for one that has several behind it; the rest next time.
				for (let i = 0; i < drawRange[0]; i++) for (let k = 0; k < 8 && due[i]! <= time && alive(i); k++) {
					const at = due[i]!, r = i * 16, end = instances[r + 7]! + instances[r + 8]!;
					launch(i, { ...nexts[i]!, left: end - at, size: sizeAt(settings.sizes, Math.min(1, 1 - (end - at) / instances[r + 8]!)) * instances[r + 9]! }, at);
				}
			}
			if (each) meet(dt);
			for (owed = Math.min(max, owed + settings.rate * dt); owed >= 1; owed--) add((owed - 1) / settings.rate);
			placed.time = -1;
			const sorted = drawRange[0] && order?.(node);
			if (sorted) {
				(from = 0), (to = drawRange[0]), dirty.fill(1, 0, to), (placed.time = -1);
				if (collide) (nexts = Array.from(sorted, (i) => nexts[i])), (due = Float64Array.from({ length: max }, (_, i) => due[sorted[i]!] ?? Infinity));
			}
			// What was written, in as few pieces as makes sense.
			for (let i = from, start = -1, last = 0; i <= to; i++) {
				if (i < to && dirty[i]) (start = start < 0 ? i : start), (last = i), (dirty[i] = 0);
				else if (start >= 0 && (i === to || i - last > 64)) write(start, last + 1), (start = -1);
			}
			(from = max), (to = 0);
			mat.customParams = [time, settings.drag, 0, 0];
		},
		dispose,
		[DISPOSE_SYMBOL]: dispose,
	};
}
