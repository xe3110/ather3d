// Mesh simplification by collapsing edges, cheapest first (quadric error metrics, Garland & Heckbert 1997).
import type { GeometryData, MorphTarget } from '../core/index.ts';
import { computeAABBFromPositions } from '../math/index.ts';

/** How much two faces may turn from each other and still be smoothed into one, where normals are made anew. */
const CREASE = Math.cos(0.7);

const sizeOf = ({ bounds: { min, max } }: GeometryData): number => Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);

/**
 * The geometry with about `ratio` (0 to 1) of its triangles, and how far its surface has typically strayed, in its own
 * units (2 to 3 times that at worst).
 * Vertices stay where they were with all they have (UVs, colors, joints, morph targets), so the same materials,
 * skeletons and clips fit. Outlines of open surfaces and texture seams stay whole. It stops early, with more triangles
 * than asked for, where another collapse would stray further than `maxError` (default: 5% of its size) or tear or fold
 * the surface.
 *
 * Geometry with a flat normal for each face is simplified as one surface and gets new normals, smooth but for its edges.
 */
export function simplifyGeometry(geometry: GeometryData, ratio: number, maxError = sizeOf(geometry) * 0.05): { readonly geometry: GeometryData; readonly error: number } {
	if ((geometry.topology ?? 'triangles') !== 'triangles') throw new Error('ather3d: only triangles can be simplified');
	const { positions: P, normals: N, indices, colors, uvs } = geometry, count = P.length / 3;
	type Array = Float32Array | Uint16Array;
	const own = Object.entries(geometry).filter(([k, v]) => k !== 'indices' && ArrayBuffer.isView(v)) as [string, Array][];
	const equal = (a: Array, v: number, w: number): boolean => {
		const size = a.length / count;
		for (let k = 0; k < size; k++) if (a[v * size + k] !== a[w * size + k]) return false;
		return true;
	};

	// Vertices in one place are a spot, named by its first vertex; those alike in all else are one of its wedges.
	const spot = new Uint32Array(count), places = new Map<string, number>(), grid = 1e6 / (sizeOf(geometry) || 1);
	for (let v = 0; v < count; v++) {
		// Rounded, as where a surface meets itself its two edges may differ in their last digits.
		const key = `${Math.round(P[v * 3]! * grid)},${Math.round(P[v * 3 + 1]! * grid)},${Math.round(P[v * 3 + 2]! * grid)}`, first = places.get(key);
		if (first === undefined) places.set(key, v);
		spot[v] = first ?? v;
	}
	const wedges = (arrays: readonly Array[]): [Uint32Array, number] => {
		const wedge = new Uint32Array(count), next = new Int32Array(count).fill(-1);
		let kinds = 0;
		for (let v = 0; v < count; v++) {
			let w = spot[v]!;
			while (w !== v && !arrays.every((a) => equal(a, v, w))) {
				if (next[w]! < 0) next[w] = v;
				w = next[w]!;
			}
			wedge[v] = w;
			if (w === v) kinds++;
		}
		return [wedge, kinds];
	};
	const morphs = (geometry.morphTargets ?? []).flatMap((t) => [t.positions, t.normals, t.colors].filter((a) => !!a));
	let [wedge, kinds] = wedges([...own.map(([, a]) => a), ...morphs]);
	const [plain, fewer] = wedges([...own.filter(([k]) => k !== 'normals').map(([, a]) => a), ...morphs]);
	const flat = kinds > fewer * 1.5;
	if (flat) wedge = plain;

	let tris = new Uint32Array(indices.length), size = 0;
	/** Drops the triangles that have come to nothing. */
	const tidy = (from: ArrayLike<number>, end: number): void => {
		size = 0;
		for (let t = 0; t < end; t += 3) {
			const a = wedge[from[t]!]!, b = wedge[from[t + 1]!]!, c = wedge[from[t + 2]!]!;
			if (spot[a] !== spot[b] && spot[b] !== spot[c] && spot[c] !== spot[a]) (tris[size++] = a), (tris[size++] = b), (tris[size++] = c);
		}
	};
	tidy(indices, indices.length - (indices.length % 3));

	const n = [0, 0, 0];
	/** Sets `n` to the normal of three spots' triangle, as long as twice its area, and returns that. */
	const normalOf = (a: number, b: number, c: number): number => {
		a *= 3, b *= 3, c *= 3;
		const ux = P[b]! - P[a]!, uy = P[b + 1]! - P[a + 1]!, uz = P[b + 2]! - P[a + 2]!, vx = P[c]! - P[a]!, vy = P[c + 1]! - P[a + 1]!, vz = P[c + 2]! - P[a + 2]!;
		n[0] = uy * vz - uz * vy;
		n[1] = uz * vx - ux * vz;
		n[2] = ux * vy - uy * vx;
		return Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
	};

	// Which triangles are around each spot.
	const start = new Uint32Array(count + 1);
	let around = new Uint32Array(size);
	const gather = (): void => {
		start.fill(0);
		for (let i = 0; i < size; i++) start[spot[tris[i]!]! + 1]!++;
		for (let v = 0; v < count; v++) start[v + 1]! += start[v]!;
		const at = start.slice();
		for (let i = 0; i < size; i++) around[at[spot[tris[i]!]!]!++] = i - (i % 3);
	};
	/** The wedges at `a` and `b` of the triangles that hold both, in pairs. */
	const pairs: number[] = [];
	const between = (a: number, b: number): number => {
		pairs.length = 0;
		for (let k = start[a]!; k < start[a + 1]!; k++) {
			const t = around[k]!;
			let u = -1, w = -1;
			for (let i = t; i < t + 3; i++) spot[tris[i]!] === a ? (u = tris[i]!) : spot[tris[i]!] === b && (w = tris[i]!);
			if (u >= 0 && w >= 0) pairs.push(u, w);
		}
		return pairs.length / 2;
	};
	gather();

	// Each spot's sum of squared distances to the planes around it: 10 numbers of a symmetric 4 × 4 matrix, and its weight.
	const Q = new Float64Array(count * 11), open = new Uint8Array(count);
	const plane = (v: number, x: number, y: number, z: number, d: number, w: number): void => {
		[x * x, x * y, x * z, x * d, y * y, y * z, y * d, z * z, z * d, d * d, 1].forEach((q, k) => (Q[v * 11 + k]! += q * w));
	};
	for (let t = 0; t < size; t += 3) {
		const s = [0, 1, 2].map((k) => spot[tris[t + k]!]!) as [number, number, number], len = normalOf(...s);
		if (!len) continue;
		const [x, y, z] = n.map((c) => c / len) as [number, number, number];
		for (const v of s) plane(v, x, y, z, -(x * P[v * 3]! + y * P[v * 3 + 1]! + z * P[v * 3 + 2]!), len);
		for (let k = 0; k < 3; k++) {
			// An open edge or a seam: a plane that stands on it holds its line.
			const a = s[k]!, b = s[(k + 1) % 3]!, uses = between(a, b), seam = uses === 2 && (pairs[0] !== pairs[2] || pairs[1] !== pairs[3]);
			if (uses === 1) (open[a]! |= 1), (open[b]! |= 1);
			// More than two triangles at an edge: left as it is.
			if (uses > 2) (open[a]! |= 2), (open[b]! |= 2);
			if (uses !== 1 && !seam) continue;
			const e = [0, 1, 2].map((i) => P[b * 3 + i]! - P[a * 3 + i]!) as [number, number, number], l = Math.hypot(...e) || 1;
			const px = (e[1] * z - e[2] * y) / l, py = (e[2] * x - e[0] * z) / l, pz = (e[0] * y - e[1] * x) / l, d = -(px * P[a * 3]! + py * P[a * 3 + 1]! + pz * P[a * 3 + 2]!);
			for (const v of [a, b]) plane(v, px, py, pz, d, l * l * (seam ? 1 : 10));
		}
	}
	/** Twice the area of three wedges' triangle in the texture, below 0 where it is mirrored. */
	const turn = (a: number, b: number, c: number): number => (uvs![b * 2]! - uvs![a * 2]!) * (uvs![c * 2 + 1]! - uvs![a * 2 + 1]!) - (uvs![c * 2]! - uvs![a * 2]!) * (uvs![b * 2 + 1]! - uvs![a * 2 + 1]!);
	/** The mean squared distance if `a` went to `b`. */
	const costOf = (a: number, b: number): number => {
		const x = P[b * 3]!, y = P[b * 3 + 1]!, z = P[b * 3 + 2]!, q = (k: number): number => Q[a * 11 + k]! + Q[b * 11 + k]!;
		let e = Math.abs(q(0) * x * x + q(4) * y * y + q(7) * z * z + q(9) + 2 * (q(1) * x * y + q(2) * x * z + q(3) * x + q(5) * y * z + q(6) * y + q(8) * z)) / (q(10) || 1);
		if (!colors && !uvs) return e;
		// What would show where `a` was, blended from the triangle that would lie there: how far its texture slides, and how
		// far its color is from `a`'s own (losing one altogether is like moving by the edge). At a seam, on the worse side.
		between(a, b);
		const px = P[a * 3]! - x, py = P[a * 3 + 1]! - y, pz = P[a * 3 + 2]! - z, pp = px * px + py * py + pz * pz;
		let worse = 0;
		for (let m = 0; m < pairs.length; m += 2) {
			const u = pairs[m]!, o = pairs[m + 1]!;
			if (m && u === pairs[0]) continue;
			let out = Infinity, lost = 0;
			for (let k = start[a]!; k < start[a + 1]!; k++) {
				let t = around[k]!;
				while (spot[tris[t]!] !== a) t++;
				const v = tris[t % 3 === 2 ? t - 2 : t + 1]!, w = tris[t % 3 ? t - 1 : t + 2]!;
				if (tris[t] !== u || spot[v] === b || spot[w] === b) continue;
				const fx = P[v * 3]! - x, fy = P[v * 3 + 1]! - y, fz = P[v * 3 + 2]! - z, gx = P[w * 3]! - x, gy = P[w * 3 + 1]! - y, gz = P[w * 3 + 2]! - z;
				const ff = fx * fx + fy * fy + fz * fz, fg = fx * gx + fy * gy + fz * gz, gg = gx * gx + gy * gy + gz * gz, pf = px * fx + py * fy + pz * fz, pg = px * gx + py * gy + pz * gz;
				const d = ff * gg - fg * fg || 1, i = (gg * pf - fg * pg) / d, j = (ff * pg - fg * pf) / d, past = Math.max(0, -i, -j, i + j - 1);
				if (past >= out) continue;
				out = past;
				lost = 0;
				const off = (from: Float32Array, size: number, c: number): number => (from[o * size + c]! * (1 - i - j) + from[v * size + c]! * i + from[w * size + c]! * j - from[u * size + c]!) ** 2;
				if (colors) lost = (off(colors, 4, 0) + off(colors, 4, 1) + off(colors, 4, 2)) * pp;
				// In units of the surface, as the texture lies on that triangle.
				if (uvs) lost += ((off(uvs, 2, 0) + off(uvs, 2, 1)) * Math.sqrt(Math.max(d, 0))) / (Math.abs(turn(o, v, w)) || Infinity);
			}
			worse = Math.max(worse, lost);
		}
		return e + worse;
	};

	const goal = Math.max(1, Math.round((indices.length / 3) * ratio)) * 3, limit = maxError * maxError;
	const mark = new Uint32Array(count), touched = new Uint8Array(count);
	let stamp = 0, worst = 0;
	/** Moves spot `a` to `b`, if the surface stays whole and no triangle turns over. Returns how many indices that saves. */
	const collapse = (a: number, b: number): number => {
		const shared = between(a, b);
		if (!shared || (open[a]! & 1 && shared > 1)) return 0;
		const to = new Map<number, number>();
		for (let k = 0; k < pairs.length; k += 2) {
			// Every wedge must have one to go to, or a texture would jump.
			if ((to.get(pairs[k]!) ?? pairs[k + 1]) !== pairs[k + 1]) return 0;
			to.set(pairs[k]!, pairs[k + 1]!);
		}
		// Spots next to both must be corners of the triangles that go, or two sheets would be glued into one.
		stamp += 2;
		for (let k = start[a]!; k < start[a + 1]!; k++) for (let i = around[k]!, e = i + 3; i < e; i++) mark[spot[tris[i]!]!] = stamp;
		mark[a] = mark[b] = 0;
		let common = 0;
		for (let k = start[b]!; k < start[b + 1]!; k++) {
			const t = around[k]!;
			for (let i = t; i < t + 3; i++) {
				const v = spot[tris[i]!]!;
				if (mark[v] === stamp) (mark[v] = stamp + 1), common++;
			}
		}
		if (common > shared) return 0;
		for (let k = start[a]!; k < start[a + 1]!; k++) {
			const t = around[k]!, s = [spot[tris[t]!]!, spot[tris[t + 1]!]!, spot[tris[t + 2]!]!] as [number, number, number];
			if (!s.includes(a) || s.includes(b)) continue;
			for (let i = t; i < t + 3; i++) if (spot[tris[i]!] === a && !to.has(tris[i]!)) return 0;
			const before = normalOf(...s), [x, y, z] = n as [number, number, number];
			const after = normalOf(...(s.map((v) => (v === a ? b : v)) as [number, number, number]));
			if (x * n[0]! + y * n[1]! + z * n[2]! <= 0.25 * before * after) return 0;
			if (uvs) {
				const at = [tris[t]!, tris[t + 1]!, tris[t + 2]!] as [number, number, number];
				if (turn(...at) * turn(...(at.map((v) => (spot[v] === a ? to.get(v)! : v)) as [number, number, number])) < 0) return 0;
			}
		}
		for (let k = start[a]!; k < start[a + 1]!; k++) {
			const t = around[k]!;
			// A triangle that held both is left with two corners in one spot, which is how `tidy()` knows it.
			for (let i = t; i < t + 3; i++) if (spot[tris[i]!] === a) tris[i] = to.get(tris[i]!)!;
		}
		for (let k = 0; k < 11; k++) Q[b * 11 + k]! += Q[a * 11 + k]!;
		return shared * 3;
	};

	while (size > goal) {
		// Every edge once (twice where nothing else tells): the cheaper way to go, for those that can.
		const from: number[] = [], into: number[] = [], cost: number[] = [];
		for (let i = 0; i < size; i++) {
			const a = spot[tris[i]!]!, b = spot[tris[i % 3 === 2 ? i - 2 : i + 1]!]!;
			if (a > b && !(open[a]! & open[b]!)) continue;
			const ab = open[a]! & 2 || (open[a]! && !open[b]) ? Infinity : costOf(a, b), ba = open[b]! & 2 || (open[b]! && !open[a]) ? Infinity : costOf(b, a);
			const least = Math.min(ab, ba);
			if (least <= limit && least < Infinity) from.push(ab <= ba ? a : b), into.push(ab <= ba ? b : a), cost.push(least);
		}
		const order = Uint32Array.from(cost, (_, i) => i).sort((i, j) => cost[i]! - cost[j]!);
		// A pass goes a little past the cost that would do, so that edges it has made dearer wait for the next one.
		const enough = (cost[order[Math.min(order.length - 1, Math.ceil((size - goal) / 6))]!] ?? 0) * 1.5 + 1e-18;
		touched.fill(0);
		let left = size;
		for (const i of order) {
			if (left <= goal || (cost[i]! > enough && left < size)) break;
			const a = from[i]!, b = into[i]!;
			if (touched[a] || touched[b]) continue;
			const saved = collapse(a, b);
			if (!saved) continue;
			left -= saved;
			touched[a] = touched[b] = 1;
			worst = Math.max(worst, cost[i]!);
		}
		if (left === size) break;
		tidy(tris, size);
		gather();
	}

	// The vertices still in use, one after another. Flat faces get their normals anew.
	const kept: number[] = [], made: number[] = [], index = new Map<number | string, number>(), out = new Uint32Array(size);
	for (let i = 0; i < size; i++) {
		const v = tris[i]!;
		let key: number | string = v;
		const sum = [0, 0, 0];
		if (flat) {
			const corners = (t: number) => [spot[tris[t]!]!, spot[tris[t + 1]!]!, spot[tris[t + 2]!]!] as const, len = normalOf(...corners(i - (i % 3))), [x, y, z] = n as [number, number, number], s = spot[v]!;
			for (let k = start[s]!; k < start[s + 1]!; k++) {
				const l = normalOf(...corners(around[k]!));
				if (x * n[0]! + y * n[1]! + z * n[2]! >= CREASE * len * l) for (let j = 0; j < 3; j++) sum[j]! += n[j]!;
			}
			const l = Math.hypot(...sum) || 1;
			for (let j = 0; j < 3; j++) sum[j]! /= l;
			key = `${v},${sum.map((c) => Math.round(c * 1000))}`;
		}
		let at = index.get(key);
		if (at === undefined) index.set(key, (at = kept.push(v) - 1)), made.push(...sum);
		out[i] = at;
	}
	const take = <T extends Array>(a: T): T => {
		const each = a.length / count, to = new (a.constructor as new (n: number) => T)(kept.length * each);
		kept.forEach((v, i) => to.set(a.subarray(v * each, (v + 1) * each), i * each));
		return to;
	};
	const arrays = Object.fromEntries(own.map(([k, a]) => [k, a === N && flat ? new Float32Array(made) : take(a)])) as unknown as Pick<GeometryData, 'positions' | 'normals'>;
	return {
		geometry: {
			...geometry,
			...arrays,
			...(geometry.morphTargets ? { morphTargets: geometry.morphTargets.map((t) => Object.fromEntries(Object.entries(t).map(([k, a]) => [k, ArrayBuffer.isView(a) ? take(a as Float32Array) : a])) as MorphTarget) } : {}),
			indices: kept.length > 65535 ? out : Uint16Array.from(out),
			bounds: computeAABBFromPositions(arrays.positions),
		},
		error: Math.sqrt(worst),
	};
}
