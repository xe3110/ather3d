// Global illumination in real time: a grid of light probes that keeps up with the lights. A share of it is lit anew each
// frame: every probe looks the same ways each time (so nothing flickers) at spots it remembers, and only asks how much
// light reaches those now: from the lights, by shadow rays, and from the grid itself, which is how light bounces on.
import type { SceneGraph, SceneNode } from '../core/index.ts';
import type { GPUTextureRef } from '../hal/index.ts';
import { createMat4, invertMat4, type Mat4, type Vec3 } from '../math/index.ts';
import type { Renderer } from '../renderer/index.ts';
import { effects, type RenderEffect } from '../shading/index.ts';
import { directLight, dot, half, itemsOf, worldOf } from './trace.ts';

export interface LiveLightOptions {
	/** The box it lights: the inside of a room, or where the camera goes. Its light fades out one and a half steps outside. */
	readonly min: Readonly<Vec3>;
	readonly max: Readonly<Vec3>;
	/** How far apart its probes are (default 1). A surface takes light only from those that see it, so thin walls hold it back; but each room needs a few of its own. */
	readonly spacing?: number;
	/** Ways each probe looks (default 96). */
	readonly rays?: number;
	/** Milliseconds each `update()` may take (default 2). More: it keeps up with the lights sooner. */
	readonly budget?: number;
	/** What comes from where no mesh is: a color, or a function of the direction (default black). */
	readonly sky?: Readonly<Vec3> | ((direction: Vec3) => Readonly<Vec3>);
	/** Which meshes move: light bounces off them, and they throw shadows in it, where they are at each `update()`. The fewer triangles, the better; those with skins count in the pose they were made in. */
	readonly moves?: (node: SceneNode) => boolean;
	/** `false` leaves a mesh out: it is lit, but neither blocks light nor sends any back. */
	readonly filter?: (node: SceneNode) => boolean;
}

export interface LiveLight extends Disposable {
	/** Lights some more of the probes anew: call it once a frame. `ms`: how long it may take; `Infinity`: all of them, once. */
	update(ms?: number): void;
	/** Looks at the meshes and their materials again, after they changed. */
	refresh(): void;
	readonly probes: number;
	dispose(): void;
}

interface Grid { readonly id: number; readonly min: readonly number[]; readonly step: readonly number[]; readonly n: readonly number[]; readonly across: number; readonly map: GPUTextureRef; readonly scene: SceneGraph; readonly renderer: Renderer }
const grids: Grid[] = [], LIT = ['pbr', 'physical', 'lambert', 'phong', 'toon', 'skin', 'custom'];
let ids = 0, now: Grid | undefined;

/**
 * Each probe has a tile of 8 × 9 texels, `across` of them in a row. The top one holds its light: red, green and blue, each a
 * mean and which way it leans. Below, how far it sees each way, and that squared: 6 × 6 texels as a sphere unfolds into a
 * square (an octahedron), with a rim that repeats what lies over the edge.
 */
const SIDE = 6;
/** Those behind a surface's own plane can't light it, and only smooth out what those in front do: with less than this share in front, as on the outside of a roof, it gets darker. */
const LEAST = 0.06;
const shader = ({ min, step, n, across }: Grid, wgsl: boolean): string => {
	const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`), V3 = wgsl ? 'vec3f' : 'vec3', V2 = wgsl ? 'vec2f' : 'vec2', v3 = (v: readonly number[]): string => `${V3}(${v.map(f).join(', ')})`;
	const is = (name: string, type: 'float' | 'vec2' | 'vec3' | 'vec4', value: string, changes = false): string => (wgsl ? `${changes ? 'var' : 'let'} ${name} = ${value};` : `${type} ${name} = ${value};`);
	const size = `${V2}(${f(across * 8)}, ${f(Math.ceil((n[0]! * n[1]! * n[2]!) / across) * 9)})`, tap = (at: string): string => (wgsl ? `textureSampleLevel(liveTex, liveSampler, (${at}) / ${size}, 0.0)` : `textureLod(u_lut7, (${at}) / ${size}, 0.0)`);
	const top = v3(n.map((c) => c - 1)), none = v3([0, 0, 0]), least = Math.min(...step);
	return `${wgsl ? '@group(2) @binding(18) var liveTex: texture_2d<f32>;\n@group(2) @binding(19) var liveSampler: sampler;\nfn liveLight(p: vec3f, N: vec3f) -> vec3f {' : 'uniform highp sampler2D u_lut7;\nvec3 liveLight(vec3 p, vec3 N) {'}
  ${is('q', 'vec3', `(p - ${v3(min)}) / ${v3(step)}`)}
  // Less and less outside of the box, from half a step to one and a half.
  ${is('o', 'float', `clamp(1.5 - distance(q, clamp(q, ${none}, ${top})), 0.0, 1.0)`)}
  if (o <= 0.0) { return ${none}; }
  ${is('at', 'vec3', `p + N * ${f(least * 0.25)}`)}
  ${is('g', 'vec3', `clamp((at - ${v3(min)}) / ${v3(step)}, ${none}, ${top})`)}
  ${is('c', 'vec3', `min(floor(g), ${v3(n.map((c) => c - 2))})`)}
  ${is('sum', 'vec3', none, true)}
  ${is('total', 'float', '0.0', true)}
  ${is('front', 'float', '0.0', true)}
  for (${wgsl ? 'var i = 0' : 'int i = 0'}; i < 8; i++) {
    ${is('s', 'vec3', wgsl ? 'vec3f(f32(i & 1), f32((i >> 1) & 1), f32(i >> 2))' : 'vec3(float(i & 1), float((i >> 1) & 1), float(i >> 2))')}
    ${is('k', 'vec3', 'c + s')}
    ${is('id', 'float', `k.x + (k.y + k.z * ${f(n[1]!)}) * ${f(n[0]!)}`)}
    ${is('row', 'float', `floor((id + 0.5) / ${f(across)})`)}
    ${is('tile', 'vec2', `${V2}((id - row * ${f(across)}) * 8.0, row * 9.0)`)}
    ${is('d', 'vec3', `at - ${v3(min)} - k * ${v3(step)}`)}
    ${is('l', 'float', 'max(length(d), 1e-4)')}
    ${is('m', 'vec3', 'mix(1.0 - g + c, g - c, s)')}
    ${is('b', 'float', '0.5 - 0.5 * dot(d, N) / l')}
    ${is('a', 'vec3', 'd / (abs(d.x) + abs(d.y) + abs(d.z) + 1e-6)')}
    ${is('e', 'vec2', 'a.xy', true)}
    if (a.z < 0.0) { e = (1.0 - abs(a.yx)) * ${V2}(${wgsl ? 'select(-1.0, 1.0, a.x >= 0.0), select(-1.0, 1.0, a.y >= 0.0)' : 'a.x >= 0.0 ? 1.0 : -1.0, a.y >= 0.0 ? 1.0 : -1.0'}); }
    ${is('far', 'vec2', `${tap(`tile + ${V2}(1.0, 2.0) + (e * 0.5 + 0.5) * ${f(SIDE)}`)}.xy`)}
    ${is('w', 'float', 'm.x * m.y * m.z * (b * b + 0.05)', true)}
    if (l > far.x) {
      ${is('v', 'float', `max(far.y - far.x * far.x, 0.0)`)}
      ${is('h', 'float', 'v / (v + (l - far.x) * (l - far.x) + 1e-9)')}
      w *= h * h * h;
    }
    sum += w * max(${V3}(${[0, 1, 2].map((c) => `dot(${tap(`tile + ${V2}(${c}.5, 0.5)`)}, ${wgsl ? 'vec4f' : 'vec4'}(1.0, N))`).join(', ')}), ${none});
    total += w;
    front += w * clamp(2.5 - dot(d, N) * ${f(10 / least)}, 0.0, 1.0);
  }
  return o * sum / max(total, 1e-3) * min(front / ${LEAST}, 1.0);
}`;
};

const live: RenderEffect = {
	post(src, wgsl, graph) {
		const at = 'indirect = (ambientAt(N)';
		if (!graph.liveLight || !now || !src.includes(at)) return src;
		const body = src.replace(at, `${at} + liveLight(${wgsl ? 'in.worldPos' : 'v_worldPos'}, N)`), main = body.lastIndexOf(wgsl ? '@fragment' : 'void main() {');
		return `${body.slice(0, main)}${shader(now, wgsl)}\n${body.slice(main)}`;
	},
	frame(_fu, scene, settings) {
		now = grids.find((g) => (g.scene as unknown) === scene && (g.renderer as unknown) === settings);
		if (now) now.renderer.backend.setLookupTexture(now.map, 7);
	},
	draw: (mat, caster) => (!caster && now && LIT.includes(mat.shading ?? 'pbr') ? [`L${now.id}`, { liveLight: true }, 128] : null),
};

/**
 * Lights the scene with light that bounces, and keeps it up to date as lights move, change color, or go on and off, and as
 * what `moves` does. It runs on the CPU, a little each frame, on WebGPU and WebGL 2. Other meshes that it bounces off stay
 * where they are until `refresh()`. The first rounds find out what each probe sees: `update(Infinity)` a few times, behind
 * a loading screen, has the light there from the start. Turn the renderer's own `ambientIntensity` down to 0: this takes
 * its place.
 */
export function createLiveLight(scene: SceneGraph, renderer: Renderer, options: LiveLightOptions): LiveLight {
	const { min, max, spacing = 1, rays = 96, budget = 2, sky = [0, 0, 0], filter, moves } = options;
	const n = min.map((v, k) => Math.max(2, Math.ceil((max[k]! - v) / spacing - 1e-6) + 1)), step = n.map((c, k) => (max[k]! - min[k]!) / (c - 1)), [nx, ny, nz] = n as [number, number, number], count = nx * ny * nz, across = Math.ceil(Math.sqrt(count * 1.125)), wide = across * 8, high = Math.ceil(count / across) * 9;
	if (count > 16384) throw new Error(`ather3d: ${count} probes are too many: give a larger spacing`);
	/** Each probe's light: red, green and blue, a mean and which way it leans. */
	const light = new Float32Array(count * 12), texels = new Uint16Array(wide * high * 4), reach = 1.5 * Math.hypot(...step), bias = Math.min(...step) * 0.25;
	const placeOf = (i: number): Vec3 => [min[0] + (i % nx) * step[0]!, min[1] + (Math.floor(i / nx) % ny) * step[1]!, min[2] + Math.floor(i / nx / ny) * step[2]!], tileOf = (i: number): number => (Math.floor(i / across) * 9 * wide + (i % across) * 8) * 4;
	const ways = Array.from({ length: rays }, (_, i): Vec3 => {
		const y = 1 - (2 * i + 1) / rays, r = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
		return [Math.cos(a) * r, y, Math.sin(a) * r];
	}), skies = ways.map((d) => (typeof sky === 'function' ? sky(d) : sky));
	/** What a ray meets: where, its normal (0: the sky), its color, and what it gives off. */
	type Seen = Float32Array;
	interface Mover { node: SceneNode; world: ReturnType<typeof worldOf>; items: ReturnType<typeof itemsOf>; inv: Mat4; shown: boolean }
	/** What each probe sees each way (12 numbers), and which probes light that: the first of 8, and each one's share. */
	let seen: ({ s: Seen; by: Float32Array } | undefined)[] = [], world!: ReturnType<typeof worldOf>, items!: ReturnType<typeof itemsOf>, next = 0, movers: Mover[] = [];
	/** How far each probe sees, and that squared: `SIDE` × `SIDE` ways. None: it lies in something. */
	let depth: (Float32Array | undefined)[] = [], known = 0;
	const plain = createMat4();
	const refresh = (): void => {
		scene.update();
		(items = itemsOf(scene, (o) => !moves?.(o) && (!filter || filter(o)))), (world = worldOf(items)), (seen = []), (depth = []), (known = 0);
		// Each in its own space, so that only its matrix changes.
		movers = moves ? itemsOf(scene, (o) => moves(o) && (!filter || filter(o))).map((it) => ({ node: it.node, items: [it], world: worldOf([{ ...it, node: { worldMatrix: plain } as unknown as SceneNode }]), inv: createMat4(), shown: true })) : [];
	};
	/** Where a ray from `at` along `d` that has just hit something of `w` met it; whether that was its outside. */
	const read = ({ P, N, owner, tri, hit }: typeof world, of: typeof items, d: ArrayLike<number>, out: Seen, r: number, m?: Mat4, inv?: Mat4): boolean => {
		const t = hit.triangleIndex, o = t * 9, { u, v } = hit, w = 1 - u - v, it = of[owner[t]!]!, { uvs, indices } = it.geometry, j = tri[t]! * 3;
		let a = [0, 1, 2].map((k) => w * N[o + k]! + u * N[o + 3 + k]! + v * N[o + 6 + k]!), p: ArrayLike<number> = hit.point;
		const e = [0, 1, 2].map((k) => P[o + 3 + k]! - P[o + k]!) as Vec3, f = [0, 1, 2].map((k) => P[o + 6 + k]! - P[o + k]!) as Vec3;
		// The side its normals are on is its outside, also when mirrored.
		const g = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], way = inv ? [0, 1, 2].map((k) => inv[k]! * d[0]! + inv[4 + k]! * d[1]! + inv[8 + k]! * d[2]!) : d, back = dot(g, way) * dot(g, a) > 0;
		if (back && !it.mesh.material.value.doubleSided) return false;
		if (m && inv) (a = [0, 1, 2].map((k) => inv[k * 4]! * a[0]! + inv[k * 4 + 1]! * a[1]! + inv[k * 4 + 2]! * a[2]!)), (p = [0, 1, 2].map((k) => m[k]! * p[0]! + m[4 + k]! * p[1]! + m[8 + k]! * p[2]! + m[12 + k]!));
		const l = Math.hypot(...a) || 1, [x, y] = uvs ? [0, 1].map((k) => w * uvs[indices[j]! * 2 + k]! + u * uvs[indices[j + 1]! * 2 + k]! + v * uvs[indices[j + 2]! * 2 + k]!) as [number, number] : [0, 0], [color, own] = it.read(x, y);
		for (let k = 0; k < 3; k++) (out[r + k] = p[k]! - d[k]! * world.eps), (out[r + 3 + k] = (a[k]! / l) * (back ? -1 : 1));
		out.set(color, r + 6), out.set(own, r + 9);
		return true;
	};
	/** How far probe `i` sees. */
	const measure = (i: number): void => {
		const at = placeOf(i), all = (depth[i] = new Float32Array(SIDE * SIDE * 2)), { hit, cast } = world, to = tileOf(i) + wide * 4;
		let inside = 0;
		for (let c = 0; c < SIDE * SIDE; c++) for (let q = 0; q < 4; q++) {
			const x = (((c % SIDE) + 0.25 + (q & 1) * 0.5) / SIDE) * 2 - 1, y = ((Math.floor(c / SIDE) + 0.25 + (q >> 1) * 0.5) / SIDE) * 2 - 1, z = 1 - Math.abs(x) - Math.abs(y), a = z < 0 ? (1 - Math.abs(y)) * (x < 0 ? -1 : 1) : x, b = z < 0 ? (1 - Math.abs(x)) * (y < 0 ? -1 : 1) : y, l = Math.hypot(a, b, z), d = [a / l, b / l, z / l];
			let far = reach;
			if (cast(at, d, Infinity)) {
				far = Math.min(far, hit.distance);
				if (!read(world, items, d, new Float32Array(12), 0)) inside++;
			}
			(all[c * 2]! += far / 4), (all[c * 2 + 1]! += (far * far) / 4);
		}
		// One that sees mostly insides lies in something: it lights nothing.
		if (inside > SIDE * SIDE) all.fill(0);
		for (let y = -1; y <= SIDE; y++) for (let x = -1; x <= SIDE; x++) {
			// Over an edge, the square goes on along the same edge, from the other end.
			let u = x, v = y;
			if (u < 0 || u >= SIDE) (u = u < 0 ? 0 : SIDE - 1), (v = SIDE - 1 - v);
			if (v < 0 || v >= SIDE) (v = v < 0 ? 0 : SIDE - 1), (u = SIDE - 1 - u);
			for (let k = 0; k < 2; k++) texels[to + ((y + 1) * wide + x + 1) * 4 + k] = half(all[(v * SIDE + u) * 2 + k]!);
		}
	};
	/** Which probes light what faces `m` at `p`: the first of 8, then each one's share. As the shader does it. */
	const sources = (p: ArrayLike<number>, m: ArrayLike<number>, out: Float32Array, r: number): void => {
		const at = [0, 1, 2].map((k) => p[k]! + m[k]! * bias), g = at.map((v, k) => Math.min(n[k]! - 1, Math.max(0, (v - min[k]!) / step[k]!))), c = g.map((v, k) => Math.min(n[k]! - 2, Math.floor(v)));
		out[r] = c[0]! + (c[1]! + c[2]! * ny) * nx;
		let all = 0, front = 0;
		for (let k = 0; k < 8; k++) {
			const s = [k & 1, (k >> 1) & 1, k >> 2], d = at.map((v, q) => v - min[q]! - (c[q]! + s[q]!) * step[q]!), l = Math.max(1e-4, Math.hypot(...d)), b = 0.5 - (0.5 * dot(d, m)) / l;
			let w = (b * b + 0.05) * s.reduce((v, on, q) => v * Math.abs(1 - on - g[q]! + c[q]!), 1);
			if (w) {
				const sum = Math.abs(d[0]!) + Math.abs(d[1]!) + Math.abs(d[2]!) + 1e-6, x = d[0]! / sum, y = d[1]! / sum, under = d[2]! < 0, e = [under ? (1 - Math.abs(y)) * (x < 0 ? -1 : 1) : x, under ? (1 - Math.abs(x)) * (y < 0 ? -1 : 1) : y].map((v) => Math.min(SIDE - 1, Math.floor((v * 0.5 + 0.5) * SIDE))), o = (e[1]! * SIDE + e[0]!) * 2, seen = depth[out[r]! + s[0]! + (s[1]! + s[2]! * ny) * nx]!, far = seen[o]!, v = Math.max(0, seen[o + 1]! - far * far);
				if (l > far) w *= (v / (v + (l - far) ** 2 + 1e-9)) ** 3;
			}
			all += out[r + 1 + k] = w;
			front += w * Math.min(1, Math.max(0, 2.5 - (dot(d, m) * 2.5) / bias));
		}
		for (let k = 1; k < 9; k++) out[r + k]! *= Math.min(1, front / LEAST) / Math.max(all, 1e-3);
	};
	/** Adds the grid's own light, on what faces `m`, to `into`. */
	const bounced = (by: Float32Array, r: number, m: ArrayLike<number>, into: Vec3): void => {
		for (let k = 0; k < 8; k++) {
			const w = by[r + 1 + k]!, o = (by[r]! + (k & 1) + (((k >> 1) & 1) + (k >> 2) * ny) * nx) * 12;
			if (w > 1e-4) for (let q = 0; q < 3; q++) into[q]! += w * Math.max(0, light[o + q * 4]! + light[o + q * 4 + 1]! * m[0]! + light[o + q * 4 + 2]! * m[1]! + light[o + q * 4 + 3]! * m[2]!);
		}
	};
	const look = (i: number): NonNullable<(typeof seen)[number]> => {
		const s = new Float32Array(rays * 12), by = new Float32Array(rays * 9), at = placeOf(i);
		ways.forEach((d, r) => {
			if (world.cast(at, d, Infinity) && read(world, items, d, s, r * 12)) sources(s.subarray(r * 12, r * 12 + 3), s.subarray(r * 12 + 3, r * 12 + 6), by, r * 9);
		});
		return (seen[i] = { s, by });
	};
	/** The nearest of what moves that a ray meets, or whether there is any. */
	const meet = (p: ArrayLike<number>, d: ArrayLike<number>, far: number): Mover | null => {
		let best: Mover | null = null;
		for (const m of movers) {
			if (!m.shown) continue;
			const { inv } = m, a = [0, 1, 2].map((k) => inv[k]! * p[0]! + inv[4 + k]! * p[1]! + inv[8 + k]! * p[2]! + inv[12 + k]!), b = [0, 1, 2].map((k) => inv[k]! * d[0]! + inv[4 + k]! * d[1]! + inv[8 + k]! * d[2]!), l = Math.hypot(...b);
			if (m.world.cast(a, b.map((v) => v / l), far * l)) (far = m.world.hit.distance / l), (best = m);
		}
		return best;
	};
	const moved = new Float32Array(12), movedBy = new Float32Array(9);
	const relight = (i: number, lit: ReturnType<typeof directLight>): void => {
		const sum = new Float64Array(12), at = placeOf(i);
		if (depth[i]!.some(Boolean)) {
			const { s: still, by: stillBy } = seen[i] ?? look(i);
			for (let r = 0; r < rays; r++) {
				const d = ways[r]!;
				let s = still, by = stillBy, o = r * 12, q = r * 9;
				if (movers.length) {
					const m = meet(at, d, s[o + 3] || s[o + 4] || s[o + 5] ? Math.hypot(s[o]! - at[0], s[o + 1]! - at[1], s[o + 2]! - at[2]) : Infinity);
					if (m && read(m.world, m.items, d, moved.fill(0), 0, m.node.worldMatrix, m.inv)) sources(moved, moved.subarray(3, 6), movedBy, 0), (s = moved), (by = movedBy), (o = q = 0);
				}
				const m: Vec3 = [s[o + 3]!, s[o + 4]!, s[o + 5]!];
				let c = skies[r]! as Vec3;
				if (m[0] || m[1] || m[2]) {
					bounced(by, q, m, (c = lit([s[o]!, s[o + 1]!, s[o + 2]!], m)));
					for (let k = 0; k < 3; k++) c[k] = c[k]! * s[o + 6 + k]! + s[o + 9 + k]!;
				}
				for (let k = 0; k < 3; k++) {
					const v = c[k]! / rays;
					sum[k * 4]! += v;
					for (let q = 0; q < 3; q++) sum[k * 4 + 1 + q]! += 2 * v * d[q]!;
				}
			}
		}
		// Halfway there each time, which makes a light that jumps glide.
		for (let q = 0, to = tileOf(i); q < 12; q++) {
			const v = (light[i * 12 + q]! += (sum[q]! - light[i * 12 + q]!) * 0.6);
			texels[to + q] = half(Math.abs(v)) | (v < 0 ? 0x8000 : 0);
		}
	};
	refresh();
	const map = renderer.backend.createTexture({ label: 'ather3d:liveLight', width: wide, height: high, format: 'rgba16float', usage: 'sampled', initialData: texels, magFilter: 'linear', minFilter: 'linear', wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge' });
	const grid: Grid = { id: ++ids, min, step, n, across, map, scene, renderer };
	grids.push(grid);
	if (!effects.includes(live)) effects.push(live);
	const self: LiveLight = {
		probes: count,
		refresh,
		update(ms = budget) {
			const end = performance.now() + ms, { eps, cast } = world;
			if (movers.length) scene.update();
			for (const m of movers) {
				let top: SceneNode | null = m.node;
				for (m.shown = invertMat4(m.inv, m.node.worldMatrix); top; top = top.parent) if (!top.visible || (!top.parent && top !== scene.root)) m.shown = false;
			}
			// First how far all of them see, for that decides which light what.
			while (known < count) {
				measure(known++);
				if (performance.now() >= end) break;
			}
			const lit = directLight(scene, (p, d, far) => cast(p, d, far - eps) || (movers.length > 0 && !!meet(p, d, far - eps)));
			for (let i = 0; known === count && i < count && (!i || performance.now() < end); i++) relight(next, lit), (next = (next + 1) % count);
			renderer.backend.writeTexture(map, texels, wide, high);
		},
		dispose() {
			const i = grids.indexOf(grid);
			if (i < 0) return;
			grids.splice(i, 1);
			if (now === grid) now = undefined;
			renderer.backend.destroyTexture(map);
			if (!grids.length) effects.splice(effects.indexOf(live), 1);
		},
		[typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose)]() {
			self.dispose();
		},
	};
	return self;
}
