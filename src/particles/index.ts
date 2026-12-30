// Particles: fire, smoke, sparks, snow. A small simulator that writes instance matrices and colors, drawn as instanced
// sprites (or any mesh) in one draw call. Where a particle is follows from its age alone, so motion is the same at any
// frame rate. Sorting and the soft round texture are functions of their own, for the apps that call them.
import { SceneNode, type BaseMaterialInput, type GeometryData, type MeshAttachment, type SceneGraph, type TextureData } from '../core/index.ts';
import { composeTRS, createMat4, quatFromAxisAngle, type AABB, type Mat4, type Quat, type Vec3 } from '../math/index.ts';
import { spriteGeometry, spriteMaterial } from '../primitives/index.ts';
import { registerMaterial, uploadGeometry, type Renderer } from '../renderer/index.ts';
import { born, fly, refresh, settle, sizeAt, stop, within, type ParticleSettings } from './spawn.ts';

export type { ParticleRange, ParticleSettings } from './spawn.ts';
export { bounceOff, meshCollider, planeCollider, sphereCollider, type BounceOptions, type Collider, type Hit } from './collide.ts';
export { movingCollider } from './moving.ts';
export { bumpEachOther, type BumpOptions } from './bump.ts';
export { bounceAhead, type BounceAheadOptions } from './ahead.ts';
export { createGPUParticles, type Flight, type FlightPlanner, type GPUParticleOptions, type NextFlight } from './gpu.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

/**
 * Asked at each step of each particle: whether anything stops it between `from` and `to`, in the space of its node (whose
 * world matrix is `world`). If so, where it is instead, and its velocity from there. `velocity(f)` is its velocity a
 * share `f` of the way, `dt` how long the step takes, and `size` how wide it is.
 */
export interface Collide {
	(from: Vec3, to: Vec3, velocity: (f: number) => Vec3, dt: number, world: Mat4, size: number): { readonly point: Vec3; readonly velocity: Vec3 } | undefined;
	/** Called once before each step, `dt` seconds after the last. */
	readonly tick?: (world: Mat4, dt: number) => void;
}

/** All particles at one moment, numbers one after another: where each is, its velocity, and how wide it is (0: there is none). */
export interface Crowd {
	readonly count: number;
	readonly p: Float32Array;
	readonly v: Float32Array;
	readonly size: Float32Array;
	/** Away from what it lies on or is held by (length 1), or zeros. */
	readonly up: Float32Array;
}

/** Shown all particles after each step. It may write others' places and velocities, and then calls `moved` with the number of each it did. */
export type Together = (all: Crowd, moved: (i: number) => void) => void;

export interface ParticleOptions extends Partial<ParticleSettings> {
	/** The most alive at once (default 1000). No more are made until some die. */
	readonly max?: number;
	/** What each draws (default: a sprite that faces the camera). */
	readonly geometry?: GeometryData;
	/** Its material: a texture, or a blend mode such as `additiveBlend` (default: unlit, blended). */
	readonly material?: BaseMaterialInput;
	/** What they bump into: `bounceOff([planeCollider()])` (default nothing). */
	readonly collide?: Collide;
	/** How they act on one another: `bumpEachOther()` (default not at all). */
	readonly together?: Together;
	/** Where chance comes from (default `Math.random`). */
	readonly random?: () => number;
}

export interface Particles extends Disposable {
	/** Draws them. Already in the scene: move it, or put it under another node. */
	readonly node: SceneNode;
	readonly settings: ParticleSettings;
	/** How many are alive. */
	readonly count: number;
	/** Moves time on by `dt` seconds. Call it before each render, with `farthestFirst(camera)` when they hide one another. */
	update(dt: number, order?: (node: SceneNode) => Uint32Array | void): void;
	/** Makes `n` at once. They show from the next `update()`. */
	emit(n: number): void;
	dispose(): void;
}

/** Floats a particle: where it set off from (0), its velocity then (3), how long ago (6), its age (7), life (8), scale (9), first angle (10), spin (11), the axis it turns about (12), where it is (15), and its size (18). */
const STRIDE = 19;

/** Adds a particle system to `scene`. */
export function createParticles(scene: SceneGraph, renderer: Renderer, options: ParticleOptions = {}): Particles {
	const { max = 1000, geometry, material, random = Math.random, collide, together, ...rest } = options;
	const settings = settle(rest);
	const live = new Float32Array(max * STRIDE), instances = new Float32Array(max * 16), instanceColors = new Float32Array(max * 4);
	const drawRange: [number, number] = [0, 0], instanceBounds: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
	const mesh = uploadGeometry(scene, renderer, 'Particles', geometry ?? spriteGeometry());
	const look = registerMaterial(scene, 'Particles', spriteMaterial({ vertexColors: 'instance', ...material }));
	const node = new SceneNode({ name: 'Particles', attachment: { kind: 'mesh', geometry: mesh, material: look, castShadow: false, receiveShadow: false, instances, instanceColors, instanceBounds, drawRange } });
	scene.add(node);
	const { min, max: top } = mesh.value.bounds;
	const reach = Math.hypot(...min.map((v, k) => Math.max(-v, top[k]!)));
	let count = 0, due = 0;

	const add = (age: number): void => {
		if (count === max) return;
		const { from, way, life, scale, angle, spin } = born(settings, random);
		live.set([...from, ...way, age, age, life, scale, angle, spin, ...(geometry ? within([0, 0, 1], Math.PI, random) : [0, 0, 1]), ...from], count++ * STRIDE);
	};
	const matrix = createMat4(), turn: Quat = [0, 0, 0, 1], room = together ? max : 0, p = new Float32Array(room * 3), v = new Float32Array(room * 3), wide = new Float32Array(room), up = new Float32Array(room * 3);

	/** Notes which way `i` was kept from going, when it is at `point` and not at `to`. */
	const hold = (i: number, to: Vec3, point: Vec3): void => {
		const far = Math.hypot(...to.map((x, k) => point[k]! - x)) || 1;
		up.set(to.map((x, k) => (point[k]! - x) / far), i * 3);
	};

	return {
		node,
		settings,
		get count() {
			return count;
		},
		emit(n) {
			while (n-- > 0) add(0);
		},
		update(dt, order) {
			if (collide) refresh(node), collide.tick?.(node.worldMatrix, dt);
			for (let i = 0; i < count; i++) (live[i * STRIDE + 6]! += dt), (live[i * STRIDE + 7]! += dt);
			// Those due since the last call, each as old as it would be by now.
			for (due = Math.min(max, due + settings.rate * dt); due >= 1; due--) add((due - 1) / settings.rate);
			const { gravity, drag, sizes, colors } = settings;
			const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
			let widest = 0;
			for (let i = 0; i < count; ) {
				const o = i * STRIDE, t = live[o + 7]! / live[o + 8]!;
				if (!(t < 1)) {
					live.copyWithin(o, --count * STRIDE, (count + 1) * STRIDE);
					up.copyWithin(i * 3, count * 3, count * 3 + 3);
					continue;
				}
				const since = live[o + 6]!, step = Math.min(dt, since), after = (s: number) => fly(live.subarray(o, o + 3), live.subarray(o + 3, o + 6), gravity, drag, s);
				let { p } = after(since);
				const size = (live[o + 18] = sizeAt(sizes, t) * live[o + 9]!);
				const hit = collide?.([live[o + 15]!, live[o + 16]!, live[o + 17]!], p, (f) => after(since - step * (1 - f)).v, step, node.worldMatrix, size);
				if (together) {
					if (hit) hold(i, p, hit.point);
				}
				// It sets off anew from there.
				if (hit) live.set([...(p = hit.point), ...hit.velocity, 0], o);
				live.set(p, o + 15);
				i++;
			}
			if (together) {
				for (let i = 0; i < count; i++) {
					const o = i * STRIDE;
					p.set(live.subarray(o + 15, o + 18), i * 3);
					v.set(fly([0, 0, 0], live.subarray(o + 3, o + 6), gravity, drag, live[o + 6]!).v, i * 3);
					wide[i] = live[o + 18]!;
				}
				collide?.tick?.(node.worldMatrix, 0);
				const held = new Set<number>();
				together({ count, p, v, size: wide, up }, (i) => {
					const o = i * STRIDE, was: Vec3 = [live[o + 15]!, live[o + 16]!, live[o + 17]!], to: Vec3 = [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
					// Not into a wall, but along it.
					const point = collide?.(was, to, () => to.map((x, k) => x - was[k]!) as Vec3, 1, node.worldMatrix, wide[i]!)?.point ?? to;
					if (point !== to) hold(i, to, point), held.add(i);
					p.set(point, i * 3);
					live.set([...point, ...v.subarray(i * 3, i * 3 + 3), 0], o);
					live.set(point, o + 15);
				});
				// The rest are free, until something stops them.
				for (let i = 0; i < count; i++) if (!held.has(i)) up.fill(0, i * 3, i * 3 + 3);
			}
			for (let i = 0; i < count; i++) {
				const o = i * STRIDE, age = live[o + 7]!, size = live[o + 18]!, p: Vec3 = [live[o + 15]!, live[o + 16]!, live[o + 17]!];
				widest = Math.max(widest, size);
				quatFromAxisAngle(turn, [live[o + 12]!, live[o + 13]!, live[o + 14]!], live[o + 10]! + live[o + 11]! * age);
				instances.set(composeTRS(matrix, p, turn, [size, size, size]), i * 16);
				for (let k = 0; k < 3; k++) {
					lo[k] = Math.min(lo[k]!, p[k]!);
					hi[k] = Math.max(hi[k]!, p[k]!);
				}
				const [a, b, f] = stop(colors.length, age / live[o + 8]!);
				for (let k = 0; k < 4; k++) instanceColors[i * 4 + k] = colors[a]![k]! + (colors[b]![k]! - colors[a]![k]!) * f;
			}
			drawRange[0] = drawRange[1] = count;
			if (!count) return;
			for (let k = 0; k < 3; k++) (instanceBounds.min[k] = lo[k]! - reach * widest), (instanceBounds.max[k] = hi[k]! + reach * widest);
			order?.(node);
			for (const [data, n] of [[instances, 16], [instanceColors, 4]] as const) renderer.backend.writeBuffer(renderer._getOrCreateInstanceBuffer(data), data.subarray(0, count * n));
		},
		dispose() {
			node.parent?.remove(node);
			node.dispose();
			look.release();
			mesh.release();
		},
		[DISPOSE_SYMBOL]() {
			this.dispose();
		},
	};
}

/**
 * Puts a node's instances in order from the farthest from `camera` to the nearest, so that those in front cover those
 * behind: for smoke and other blended particles. Ones that only add light (`additiveBlend`) don't need it.
 */
export function farthestFirst(camera: SceneNode): (node: SceneNode) => Uint32Array | void {
	return (node) => {
		const { instances, instanceColors, drawRange, placed } = node.attachment as MeshAttachment, at = placed?.() ?? instances;
		if (!instances || !at) return;
		refresh(node);
		refresh(camera);
		const m = node.worldMatrix, c = camera.worldMatrix;
		// The camera looks down its -Z: what is far has the least depth along its +Z, here taken in the node's space.
		const z = [0, 4, 8].map((o) => m[o]! * c[8]! + m[o + 1]! * c[9]! + m[o + 2]! * c[10]!);
		const count = drawRange?.[0] ?? instances.length / 16;
		const depth = Float32Array.from({ length: count }, (_, i) => at[i * 16 + 12]! * z[0]! + at[i * 16 + 13]! * z[1]! + at[i * 16 + 14]! * z[2]!);
		const sorted = Uint32Array.from(depth.keys()).sort((a, b) => depth[a]! - depth[b]!);
		for (const [data, n] of [[instances, 16], [instanceColors, 4]] as const) {
			const was = data?.slice(0, count * n);
			if (was) sorted.forEach((from, to) => data!.set(was.subarray(from * n, from * n + n), to * n));
		}
		return sorted;
	};
}

/** A soft round spot, white and fading out from its middle: the texture of most glows, sparks and smoke. */
export function glowTexture(size = 64): TextureData {
	const data = new Uint8Array(size * size * 4).fill(255);
	for (let i = 0; i < size * size; i++) {
		const r = Math.hypot(((i % size) + 0.5) / size - 0.5, (Math.floor(i / size) + 0.5) / size - 0.5) * 2;
		data[i * 4 + 3] = 255 * Math.max(0, 1 - r) ** 2;
	}
	return { width: size, height: size, format: 'rgba8unorm', data };
}
