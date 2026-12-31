// Global illumination, worked out once: light that bounces from surface to surface, stored in light maps for what stands
// still and in light probes for what moves. Each spot of the maps first gets its direct light; then every bounce gathers,
// in all directions, what the spots it sees sent out the time before.
import { SceneNode, type MaterialData, type ResourceHandle, type SceneGraph } from '../core/index.ts';
import type { Vec3 } from '../math/index.ts';
import { registerMaterial, uploadGeometry, uploadTexture, type Renderer } from '../renderer/index.ts';
import { directLight, dot, half, itemsOf, worldOf } from './trace.ts';
import { eachTexel, pack, piecesOf, withUVs, type Piece } from './unwrap.ts';

export { createLiveLight, type LiveLight, type LiveLightOptions } from './live.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface BakeOptions {
	/** Texels to a unit of the world (default 8). Fewer where they don't fit in `size`. */
	readonly texels?: number;
	/** The light map's largest side (default 2048). */
	readonly size?: number;
	/** Directions looked in from each texel, for each bounce (default 64). */
	readonly samples?: number;
	/** How many times light bounces (default 3). */
	readonly bounces?: number;
	/**
	 * What comes from where no mesh is: a color, or a function of the direction (default black). The scene's ambient and
	 * hemisphere lights still add theirs, everywhere alike: this is what replaces them.
	 */
	readonly sky?: Readonly<Vec3> | ((direction: Vec3) => Readonly<Vec3>);
	/** Bakes the lights' direct light, too: then hide them, or their light counts twice (default `false`: they go on lighting and casting shadows live). */
	readonly direct?: boolean;
	/** Leaves meshes out: those that move. They neither get light maps nor cast baked shadows. */
	readonly filter?: (node: SceneNode) => boolean;
	/** From 0 to 1, now and then. */
	readonly onProgress?: (done: number) => void;
	readonly signal?: AbortSignal;
}

export interface Bake extends Disposable {
	/** The light map of all the meshes: linear, in 32-bit floats, RGBA. */
	readonly texture: { readonly width: number; readonly height: number; readonly data: Float32Array };
	/** The meshes that got it. */
	readonly nodes: readonly SceneNode[];
	/** The light that arrives at a point from all around, as a light probe's `sh`. `samples` directions (default 512). */
	probe(at: Readonly<Vec3>, samples?: number): Float32Array;
	/** Fills a box with light probes `spacing` apart, which light what moves through it. Those inside of things are left out. */
	probes(min: Readonly<Vec3>, max: Readonly<Vec3>, spacing: number): SceneNode[];
	/** Gives the meshes their own materials and geometry back, and removes the probes. */
	dispose(): void;
}

/** A direction for each of `n` samples, spread evenly; `i / n` is its height squared for a hemisphere, or height for all around. */
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/**
 * Bakes bounced light into light maps for the scene's meshes, and puts them on: each gets a copy of its material and
 * geometry. It runs on the page, which stays responsive, and takes seconds to minutes: about a second for each million of
 * texels × samples × bounces. Bake again after moving things or lights. Instanced and see-through meshes get no map;
 * instanced ones still block and bounce light.
 */
export async function bakeLight(scene: SceneGraph, renderer: Renderer, options: BakeOptions = {}): Promise<Bake> {
	const { texels = 8, size = 2048, samples = 64, bounces = 3, sky = [0, 0, 0], direct = false, filter, onProgress, signal } = options;
	const items = itemsOf(scene, filter);

	// The maps' layout: as fine as asked for, or as fits.
	let pieces: Piece[] = [], side = 0;
	for (let t = texels; !side; t *= 0.8) {
		if (t < texels / 1e3) throw new Error('ather3d: the scene doesn’t fit in a light map: leave meshes out, or give a larger size');
		pieces = items.flatMap((it, i) => (it.mapped ? piecesOf(it.geometry, it.node.worldMatrix, t, i) : []));
		side = pack(pieces, size);
	}

	const { P, N, owner, eps, hit, cast } = worldOf(items), lit = directLight(scene, (p, d, far) => cast(p, d, far - eps));

	// Each texel's place, normal, and what it sends back; where in the map each triangle is.
	const count = side * side, spot = new Float32Array(count * 3), face = new Float32Array(count * 3), back = new Float32Array(count * 3), glow = new Float32Array(count * 3), state = new Uint8Array(count), place = new Float32Array(owner.length * 6).fill(-1);
	for (const piece of pieces) {
		const it = items[piece.mesh]!, uvs = it.geometry.uvs, ids = it.geometry.indices;
		piece.tris.forEach((t, i) => {
			const c = piece.uv.slice(i * 6, i * 6 + 6).map((v, k) => v + (k & 1 ? piece.y : piece.x)), o = (it.first + t) * 9;
			place.set(c, (it.first + t) * 6);
			// First what lies in it, then the rim, where nothing better is.
			for (const rim of [0, 1.5]) eachTexel(c, rim, (x, y, a, b, w) => {
				const j = y * side + x;
				if (x < piece.x || y < piece.y || x >= piece.x + piece.w || y >= piece.y + piece.h || state[j] === 1 || (rim && state[j])) return;
				state[j] = rim ? 2 : 1;
				const n = [0, 1, 2].map((k) => a * N[o + k]! + b * N[o + 3 + k]! + w * N[o + 6 + k]!), l = Math.hypot(...n) || 1;
				for (let k = 0; k < 3; k++) (spot[j * 3 + k] = a * P[o + k]! + b * P[o + 3 + k]! + w * P[o + 6 + k]!), (face[j * 3 + k] = n[k]! / l);
				const [u, v] = uvs ? [0, 1].map((k) => a * uvs[ids[t * 3]! * 2 + k]! + b * uvs[ids[t * 3 + 1]! * 2 + k]! + w * uvs[ids[t * 3 + 2]! * 2 + k]!) as [number, number] : [0, 0], [color, own] = it.read(u, v);
				back.set(color, j * 3), glow.set(own, j * 3);
			});
		});
	}
	const list: number[] = [];
	for (let i = 0; i < count; i++) if (state[i]) list.push(i);

	/** What comes back along the last ray's way, by what light the maps hold so far. */
	const straight = new Float32Array(count * 3);
	let bounced = new Float32Array(count * 3);
	const outside: (d: Vec3) => Readonly<Vec3> = typeof sky === 'function' ? sky : () => sky as Readonly<Vec3>;
	/** Adds what is seen from `p` along `d`; `false` for the inside of something. */
	const see = (p: ArrayLike<number>, d: Vec3, into: Float64Array | number[], at: number, weight: number): boolean => {
		if (!cast(p, d, Infinity)) {
			const s = outside(d);
			for (let k = 0; k < 3; k++) into[at + k]! += s[k]! * weight;
			return true;
		}
		const t = hit.triangleIndex, o = t * 9, { u, v } = hit, w = 1 - u - v, it = items[owner[t]!]!;
		const ax = P[o + 3]! - P[o]!, ay = P[o + 4]! - P[o + 1]!, az = P[o + 5]! - P[o + 2]!, bx = P[o + 6]! - P[o]!, by = P[o + 7]! - P[o + 1]!, bz = P[o + 8]! - P[o + 2]!;
		// The side its normals are on is its outside, also when mirrored.
		const g = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx], inside = dot(g, d) * dot(g, N.subarray(o)) > 0;
		if (inside && !it.mesh.material.value.doubleSided) return false;
		const c = t * 6;
		if (place[c]! >= 0) {
			const x = Math.floor(w * place[c]! + u * place[c + 2]! + v * place[c + 4]!), y = Math.floor(w * place[c + 1]! + u * place[c + 3]! + v * place[c + 5]!), j = (y * side + x) * 3;
			for (let k = 0; k < 3; k++) into[at + k]! += (back[j + k]! * (straight[j + k]! + bounced[j + k]!) + glow[j + k]!) * weight;
		} else {
			// One without a map: lit here and now, by the lights alone.
			const n = [0, 1, 2].map((k) => w * N[o + k]! + u * N[o + 3 + k]! + v * N[o + 6 + k]!) as Vec3, q = hit.point.map((x, k) => x - d[k]! * eps) as Vec3, [color, own] = it.read(0, 0), e = lit(q, n);
			for (let k = 0; k < 3; k++) into[at + k]! += (color[k]! * e[k]! + own[k]!) * weight;
		}
		return true;
	};

	let since = performance.now(), steps = 0;
	const total = list.length * (1 + bounces);
	/** Lets the page breathe. */
	const pause = async (): Promise<void> => {
		if ((++steps & 15) || performance.now() - since < 12) return;
		signal?.throwIfAborted();
		onProgress?.(Math.min(1, steps / total));
		await new Promise((r) => setTimeout(r));
		since = performance.now();
	};
	signal?.throwIfAborted();
	for (const i of list) {
		const n = [face[i * 3]!, face[i * 3 + 1]!, face[i * 3 + 2]!] as Vec3;
		straight.set(lit([0, 1, 2].map((k) => spot[i * 3 + k]! + n[k]! * eps) as Vec3, n), i * 3);
		await pause();
	}
	const bad = new Uint8Array(count);
	for (let b = 0; b < bounces; b++) {
		const next = new Float32Array(count * 3), sum = [0, 0, 0], d: Vec3 = [0, 0, 0], from: Vec3 = [0, 0, 0];
		for (const i of list) {
			const nx = face[i * 3]!, ny = face[i * 3 + 1]!, nz = face[i * 3 + 2]!, sign = nz < 0 ? -1 : 1, a = -1 / (sign + nz), c = nx * ny * a;
			// Two axes across it (Duff et al.), and each texel turned its own way about it.
			const tx = [1 + sign * nx * nx * a, sign * c, -sign * nx] as const, ty = [c, sign + ny * ny * a, -ny] as const;
			let h = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca6b);
			h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
			const spin = ((h >>> 8) / 16777216) * Math.PI * 2, shift = ((h & 255) + 0.5) / 256;
			for (let k = 0; k < 3; k++) (from[k] = spot[i * 3 + k]! + [nx, ny, nz][k]! * eps), (sum[k] = 0);
			let inside = 0;
			for (let s = 0; s < samples; s++) {
				const r2 = (s + shift) / samples, r = Math.sqrt(r2), z = Math.sqrt(1 - r2), f = s * GOLDEN + spin, x = Math.cos(f) * r, y = Math.sin(f) * r;
				(d[0] = tx[0] * x + ty[0] * y + nx * z), (d[1] = tx[1] * x + ty[1] * y + ny * z), (d[2] = tx[2] * x + ty[2] * y + nz * z);
				if (!see(from, d, sum, 0, 1)) inside++;
			}
			// One that sees mostly insides lies in something: its neighbors know better.
			bad[i] = +(inside > samples / 4);
			for (let k = 0; k < 3; k++) next[i * 3 + k] = sum[k]! / Math.max(1, samples - inside);
			await pause();
		}
		mend(next, bad, state, side);
		bounced = next;
	}

	// Smoothed among neighbors that face the same way: what is left of the noise of so few samples.
	const reach = 2, smooth = new Float32Array(count * 4);
	for (const i of list) {
		const x = i % side, y = (i - x) / side;
		let all = 0;
		const sum = [0, 0, 0];
		for (let v = Math.max(0, y - reach); v <= Math.min(side - 1, y + reach); v++) for (let u = Math.max(0, x - reach); u <= Math.min(side - 1, x + reach); u++) {
			const j = v * side + u;
			if (!state[j]) continue;
			const far = Math.hypot(spot[j * 3]! - spot[i * 3]!, spot[j * 3 + 1]! - spot[i * 3 + 1]!, spot[j * 3 + 2]! - spot[i * 3 + 2]!) * texels, w = Math.max(0, dot(face.subarray(j * 3), face.subarray(i * 3))) ** 8 * Math.exp((-far * far) / 4);
			all += w;
			for (let k = 0; k < 3; k++) sum[k]! += bounced[j * 3 + k]! * w;
		}
		for (let k = 0; k < 3; k++) smooth[i * 4 + k] = sum[k]! / (all || 1) + (direct ? straight[i * 3 + k]! : 0);
	}
	// Past the rims, so that no black is blended in.
	const wide = new Float32Array(count * 3), empty = state.map((s) => +!s);
	for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) wide[i * 3 + k] = smooth[i * 4 + k]!;
	mend(wide, empty, new Uint8Array(count).fill(1), side, 2);
	for (let i = 0; i < count; i++) {
		smooth[i * 4 + 3] = 1;
		for (let k = 0; k < 3; k++) smooth[i * 4 + k] = wide[i * 3 + k]!;
	}
	onProgress?.(1);

	const texture = { width: side, height: side, data: smooth }, held: { release(): void }[] = [], undo: (() => void)[] = [], nodes: SceneNode[] = [];
	if (pieces.length) {
		const map = uploadTexture(scene, renderer, 'ather3d:lightMap', { ...texture, format: 'rgba16float', data: Uint16Array.from(smooth, half), wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge', generateMipmaps: false }), looks = new Map<ResourceHandle<MaterialData>, ResourceHandle<MaterialData>>();
		held.push(map);
		items.forEach((it, i) => {
			if (!it.mapped) return;
			let look = looks.get(it.mesh.material);
			if (!look) looks.set(it.mesh.material, (look = registerMaterial(scene, 'ather3d:lightMapped', { ...it.mesh.material.value, lightMapTexture: map, lightMapIntensity: 1, textureTransforms: { ...it.mesh.material.value.textureTransforms, lightMap: { texCoord: 1 } } }))), held.push(look);
			const geometry = uploadGeometry(scene, renderer, 'ather3d:lightMapped', withUVs(it.geometry, pieces.filter((p) => p.mesh === i), side)), was = it.mesh;
			held.push(geometry);
			was.geometry.retain(), was.material.retain();
			it.node.attach({ ...was, geometry, material: look });
			nodes.push(it.node);
			undo.push(() => {
				if (it.node.attachment?.kind === 'mesh' && it.node.attachment.material === look) it.node.attach(was);
				was.geometry.release(), was.material.release();
			});
		});
	}
	const around = (at: ArrayLike<number>, n: number): [Float32Array, number] => {
		const sh = new Float64Array(27), Y = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274], one = [0, 0, 0];
		let inside = 0;
		for (let s = 0; s < n; s++) {
			const y = 1 - (2 * s + 1) / n, r = Math.sqrt(1 - y * y), d: Vec3 = [Math.cos(s * GOLDEN) * r, y, Math.sin(s * GOLDEN) * r], [x, , z] = d;
			one.fill(0);
			if (!see(at, d, one, 0, 1)) inside++;
			[1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y].forEach((t, j) => {
				for (let k = 0; k < 3; k++) sh[j * 3 + k]! += (one[k]! * t * Y[j]! * 4 * Math.PI) / n;
			});
		}
		return [Float32Array.from(sh), inside / n];
	};
	const bake: Bake = {
		texture,
		nodes,
		probe: (at, n = 512) => around(at, n)[0],
		probes(min, max, spacing) {
			const made: SceneNode[] = [], steps = min.map((v, k) => Math.max(0, Math.round((max[k]! - v) / spacing)));
			for (let i = 0; i <= steps[0]!; i++) for (let j = 0; j <= steps[1]!; j++) for (let l = 0; l <= steps[2]!; l++) {
				const position = [i, j, l].map((v, k) => (steps[k] ? min[k]! + ((max[k]! - min[k]!) * v) / steps[k]! : (min[k]! + max[k]!) / 2)) as Vec3, [sh, inside] = around(position, 512);
				if (inside > 0.25) continue;
				const node = new SceneNode({ name: 'Baked probe', position, attachment: { kind: 'light-probe', sh, intensity: 1, radius: spacing * 1.8 } });
				scene.add(node);
				made.push(node);
			}
			undo.push(() => made.forEach((n) => (n.parent?.remove(n), n.dispose())));
			return made;
		},
		dispose() {
			for (const u of undo.splice(0)) u();
			for (const h of held.splice(0)) h.release();
		},
		[DISPOSE_SYMBOL]() {
			bake.dispose();
		},
	};
	return bake;
}

/** Gives texels marked `bad` the mean of their good neighbors, from the rims inward, `rounds` texels far (default: all the way). */
function mend(map: Float32Array, bad: Uint8Array, state: Uint8Array, side: number, rounds = side): void {
	let left: number[] = [];
	bad.forEach((b, i) => b && state[i] && left.push(i));
	for (let r = 0; r < rounds && left.length; r++) {
		const found: [number, number[]][] = [];
		for (const i of left) {
			const x = i % side, sum = [0, 0, 0];
			let n = 0;
			for (const j of [x ? i - 1 : -1, x < side - 1 ? i + 1 : -1, i - side, i + side]) if (j >= 0 && j < bad.length && state[j] && !bad[j]) {
				n++;
				for (let k = 0; k < 3; k++) sum[k]! += map[j * 3 + k]!;
			}
			if (n) found.push([i, sum.map((v) => v / n)]);
		}
		if (!found.length) return;
		for (const [i, c] of found) (bad[i] = 0), map.set(c, i * 3);
		left = left.filter((i) => bad[i]);
	}
}
