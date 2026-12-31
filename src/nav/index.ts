// Navigation meshes: where someone of a given size can walk, made from the scene's own meshes, and the shortest way
// across. The scene is cut into columns of cells; those with ground to stand on and room above become rectangles
// that touch, a search over those finds which to cross, and a string pulled tight through the gaps between them is the path.
import type { SceneNode } from '../core/index.ts';
import type { Vec3 } from '../math/index.ts';

export { createCrowd, type Crowd, type CrowdOptions, type Mover } from './crowd.ts';

export interface NavOptions {
	/** Half the walker's width: how far it keeps from walls and edges (default 0.4). */
	readonly radius?: number;
	/** Its height: what it fits under (default 1.8). */
	readonly height?: number;
	/** The highest step it climbs (default 0.4). */
	readonly step?: number;
	/** The steepest slope it climbs, in radians (default π / 4). */
	readonly slope?: number;
	/** The cells' size: smaller follows shapes closer and takes longer (default a third of `radius`, but at least 0.05). */
	readonly cell?: number;
	/** Leaves meshes out: those that move, say, or that nobody bumps into. */
	readonly filter?: (node: SceneNode) => boolean;
}

/** A rectangle to walk on: its corners in cells, its heights there, and what it touches. */
interface Area {
	/** `[x0, z0, x1, z1]`, the last ones not in it, and the height at its corners `(x0, z0)`, `(x1, z0)`, `(x0, z1)`, `(x1, z1)`. */
	readonly r: readonly [number, number, number, number];
	readonly y: readonly number[];
	/** The neighbors, and the ends of the edge shared with each. */
	readonly to: [Area, ax: number, az: number, bx: number, bz: number][];
	/** For which of its places it can be reached from: areas with the same number are connected. */
	island: number;
}

export interface NavMesh {
	/** The rectangles, as triangles to draw. */
	mesh(): { positions: Float32Array; indices: Uint32Array };
	/** The point to stand on nearest to `p`, within `reach` (default 2 units), or `null`. */
	nearest(p: Readonly<Vec3>, reach?: number): Vec3 | null;
	/** The shortest way from `a` to `b` (each put on the nearest ground): its corners, both ends included, or `null` where there is none. */
	path(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3[] | null;
	/** How far one gets from `a` straight toward `b` before an edge or a wall. */
	walk(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 | null;
	/** Some place to stand, each as likely as any other: with `from`, one that can be reached from there (not the top of a wall). */
	random(from?: Readonly<Vec3> | null, random?: () => number): Vec3;
	/**
	 * Closes the ground a box stands on: a door, a parked car. Returns what opens it again. Either makes the rectangles
	 * anew, which takes a part of the time that building did.
	 */
	block(min: Readonly<Vec3>, max: Readonly<Vec3>): () => void;
}

/** Builds the ground to walk on from the meshes at and under `root`, as they are now. */
export function buildNavMesh(root: SceneNode, options: NavOptions = {}): NavMesh {
	const { radius = 0.4, height = 1.8, step = 0.4, slope = Math.PI / 4, cell = Math.max(0.05, radius / 3), filter } = options;
	let top = root;
	while (top.parent) top = top.parent;
	top.updateWorldMatrices();
	const tris: number[] = [], lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
	const gather = (n: SceneNode): void => {
		if (!n.visible) return;
		const a = n.attachment;
		if (a?.kind === 'mesh' && (a.geometry.value.topology ?? 'triangles') === 'triangles' && (!filter || filter(n))) {
			const { positions: p, indices } = a.geometry.value, m = n.worldMatrix, all = a.instances, flip = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!) < 0;
			for (let c = 0; c < (all ? all.length / 16 : 1); c++) for (let i = 0; i < indices.length; i++) {
				const v = indices[flip && i % 3 ? i - (i % 3) + 3 - (i % 3) : i]! * 3;
				let x = p[v]!, y = p[v + 1]!, z = p[v + 2]!;
				if (all) [x, y, z] = [0, 1, 2].map((k) => all[c * 16 + k]! * x + all[c * 16 + 4 + k]! * y + all[c * 16 + 8 + k]! * z + all[c * 16 + 12 + k]!) as Vec3;
				for (let k = 0; k < 3; k++) {
					const w = m[k]! * x + m[4 + k]! * y + m[8 + k]! * z + m[12 + k]!;
					tris.push(w);
					(lo[k] = Math.min(lo[k]!, w)), (hi[k] = Math.max(hi[k]!, w));
				}
			}
		}
		n.children.forEach(gather);
	};
	gather(root);
	const W = tris.length ? Math.ceil((hi[0] - lo[0]) / cell) + 1 : 0, D = tris.length ? Math.ceil((hi[2] - lo[2]) / cell) + 1 : 0;
	if (W * D > 1 << 25) throw new Error(`ather3d: ${W} × ${D} cells are too many for a navigation mesh: give a larger cell`);

	// What is solid in each column: [from, to, whether its top is ground] in rising order.
	const solid: [number, number, boolean][][] = Array.from({ length: W * D }, () => []);
	const up = Math.cos(slope);
	for (let t = 0; t < tris.length; t += 9) {
		const [ax, ay, az, bx, by, bz, cx, cy, cz] = tris.slice(t, t + 9) as [number, number, number, number, number, number, number, number, number];
		const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay), ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az), nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), flat = ny / (Math.hypot(nx, ny, nz) || 1) >= up;
		const cut = (poly: number[], axis: 0 | 2, at: number, keep: number): number[] => {
			const out: number[] = [];
			for (let i = 0; i < poly.length; i += 3) {
				const j = (i + 3) % poly.length, p = (poly[i + axis]! - at) * keep, q = (poly[j + axis]! - at) * keep;
				if (p >= 0) out.push(poly[i]!, poly[i + 1]!, poly[i + 2]!);
				if (p * q < 0) for (let k = 0; k < 3; k++) out.push(poly[i + k]! + ((poly[j + k]! - poly[i + k]!) * p) / (p - q));
			}
			return out;
		};
		const span = (poly: number[], k: number): [number, number] => {
			let a = Infinity, b = -Infinity;
			for (let i = k; i < poly.length; i += 3) (a = Math.min(a, poly[i]!)), (b = Math.max(b, poly[i]!));
			return [a, b];
		};
		const [z0, z1] = span([ax, ay, az, bx, by, bz, cx, cy, cz], 2);
		for (let z = Math.floor((z0 - lo[2]) / cell); z <= Math.min(D - 1, Math.floor((z1 - lo[2]) / cell)); z++) {
			const row = cut(cut([ax, ay, az, bx, by, bz, cx, cy, cz], 2, lo[2] + z * cell, 1), 2, lo[2] + (z + 1) * cell, -1);
			if (!row.length) continue;
			const [x0, x1] = span(row, 0);
			for (let x = Math.floor((x0 - lo[0]) / cell); x <= Math.min(W - 1, Math.floor((x1 - lo[0]) / cell)); x++) {
				const piece = cut(cut(row, 0, lo[0] + x * cell, 1), 0, lo[0] + (x + 1) * cell, -1);
				if (piece.length) solid[z * W + x]!.push([...span(piece, 1), flat]);
			}
		}
	}

	// Places to stand: ground with room above. `ys` are their heights, `ways` the places a step away in each of 4 directions.
	const first = new Uint32Array(W * D + 1), ys: number[] = [], room: number[] = [];
	const thin = step / 4;
	solid.forEach((list, c) => {
		first[c] = ys.length;
		list.sort((a, b) => a[0] - b[0]);
		const merged: [number, number, boolean][] = [];
		for (const s of list) {
			const last = merged.at(-1);
			if (last && s[0] <= last[1] + thin) {
				// The higher top says whether one can stand there; at the same height, ground wins.
				if (s[1] > last[1] + thin) last[2] = s[2];
				else if (s[1] > last[1] - thin) last[2] ||= s[2];
				last[1] = Math.max(last[1], s[1]);
			} else merged.push([...s]);
		}
		merged.forEach((s, i) => {
			const free = (merged[i + 1]?.[0] ?? Infinity) - s[1];
			if (s[2] && free >= height) ys.push(s[1]), room.push(free);
		});
	});
	first[W * D] = ys.length;
	const N = ys.length, ways = new Int32Array(N * 4).fill(-1), DX = [1, 0, -1, 0], DZ = [0, 1, 0, -1];
	for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) for (let i = first[z * W + x]!; i < first[z * W + x + 1]!; i++) for (let d = 0; d < 4; d++) {
		const u = x + DX[d]!, v = z + DZ[d]!;
		if (u < 0 || v < 0 || u >= W || v >= D) continue;
		for (let j = first[v * W + u]!; j < first[v * W + u + 1]!; j++) {
			// Room to pass through the gap between the two, too.
			const over = Math.min(ys[i]! + room[i]!, ys[j]! + room[j]!) - Math.max(ys[i]!, ys[j]!);
			if (Math.abs(ys[i]! - ys[j]!) <= step && over >= height) ways[i * 4 + d] = j;
		}
	}
	// How far each is from the nearest edge: along the axes 1, across √2, as a two-sweep distance would have it.
	const far = new Float32Array(N).fill(1e9), wide = radius / cell, queue: number[] = [];
	for (let i = 0; i < N; i++) for (let d = 0; d < 4; d++) if (ways[i * 4 + d]! < 0) (far[i] = 0.5), queue.push(i), (d = 4);
	for (let q = 0; q < queue.length; q++) {
		const i = queue[q]!;
		if (far[i]! >= wide) continue;
		for (let d = 0; d < 4; d++) {
			const j = ways[i * 4 + d]!, k = j < 0 ? -1 : ways[j * 4 + ((d + 1) & 3)]!;
			if (j >= 0 && far[j]! > far[i]! + 1.0001) (far[j] = far[i]! + 1), queue.push(j);
			if (k >= 0 && far[k]! > far[i]! + 1.4143) (far[k] = far[i]! + Math.SQRT2), queue.push(k);
		}
	}

	// Rectangles as large as they come, each as good as flat: greedily, from each place not yet in one.
	let areas: Area[] = [];
	const boxes = new Set<readonly [Readonly<Vec3>, Readonly<Vec3>]>(), bend = Math.max(cell, thin);
	const divide = (): void => {
	const owner = new Int32Array(N).fill(-1);
	areas = [];
	// Closed ones have an owner that is no rectangle.
	for (const [a, b] of boxes) {
		const [x0, x1, z0, z1] = [(a[0] - radius - lo[0]) / cell, (b[0] + radius - lo[0]) / cell, (a[2] - radius - lo[2]) / cell, (b[2] + radius - lo[2]) / cell];
		for (let z = Math.max(0, Math.floor(z0)); z < Math.min(D, z1); z++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, x1); x++) for (let i = first[z * W + x]!; i < first[z * W + x + 1]!; i++) if (ys[i]! <= b[1] && ys[i]! + height >= a[1]) owner[i] = -2;
	}
	const fits = (i: number): boolean => i >= 0 && owner[i] === -1 && far[i]! >= wide;
	for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) for (let s = first[z * W + x]!; s < first[z * W + x + 1]!; s++) {
		if (!fits(s)) continue;
		const y0 = ys[s]!, slopes: [number, number] = [NaN, NaN];
		/** Whether `i`, `u` and `v` cells off, lies in the plane so far (which its first neighbors set). */
		const level = (i: number, u: number, v: number): boolean => {
			if (Number.isNaN(slopes[0]) && u && !v) slopes[0] = 0;
			return Math.abs(ys[i]! - (y0 + (slopes[0] || 0) * u + (slopes[1] || 0) * v)) <= bend;
		};
		// The slope, from as far as the ground goes straight.
		for (const d of [0, 1] as const) {
			let i = s, n = 0;
			while (n < 8 && fits(ways[i * 4 + d]!)) (i = ways[i * 4 + d]!), n++;
			slopes[d] = n ? (ys[i]! - y0) / n : 0;
		}
		const rows: number[][] = [[s]];
		let w = 1, more = [true, true];
		while (more[0] || more[1]) {
			if (more[0]) {
				const col = rows.map((r) => ways[r[w - 1]! * 4]!);
				if ((more[0] = col.every((i, v) => fits(i) && level(i, w, v) && (!v || ways[col[v - 1]! * 4 + 1] === i)))) rows.forEach((r, v) => r.push(col[v]!)), w++;
			}
			if (more[1]) {
				const row = rows.at(-1)!.map((i) => ways[i * 4 + 1]!);
				if ((more[1] = row.every((i, u) => fits(i) && level(i, u, rows.length) && (!u || ways[row[u - 1]! * 4] === i)))) rows.push(row);
			}
		}
		const h = rows.length, y = (u: number, v: number): number => y0 + slopes[0] * (u - 0.5) + slopes[1] * (v - 0.5);
		for (const r of rows) for (const i of r) owner[i] = areas.length;
		areas.push({ r: [x, z, x + w, z + h], y: [y(0, 0), y(w, 0), y(0, h), y(w, h)], to: [], island: -1 });
	}
	// Where two touch: runs of neighboring cells, as one edge each.
	const edges = new Map<string, [Area, Area, number, number, number, number]>();
	for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) for (let i = first[z * W + x]!; i < first[z * W + x + 1]!; i++) for (const d of [0, 1]) {
		const a = owner[i]!, j = ways[i * 4 + d]!, b = j < 0 ? -1 : owner[j]!;
		if (a < 0 || b < 0 || a === b) continue;
		const key = `${a},${b},${d}`, e = edges.get(key), p = d ? [x, z + 1, x + 1, z + 1] : [x + 1, z, x + 1, z + 1];
		if (e) (e[4] = p[2]!), (e[5] = p[3]!);
		else edges.set(key, [areas[a]!, areas[b]!, ...(p as [number, number, number, number])]);
	}
	for (const [a, b, ...e] of edges.values()) a.to.push([b, ...e]), b.to.push([a, ...e]);
	// Numbers what hangs together.
	areas.forEach((a, n) => {
		if (a.island >= 0) return;
		const list = [a];
		a.island = n;
		for (const b of list) for (const [c] of b.to) if (c.island < 0) (c.island = n), list.push(c);
	});
	};
	divide();

	const X = (x: number): number => lo[0] + x * cell, Z = (z: number): number => lo[2] + z * cell, U = (x: number): number => (x - lo[0]) / cell, V = (z: number): number => (z - lo[2]) / cell;
	const heightIn = ({ r, y }: Area, x: number, z: number): number => {
		const u = (x - r[0]) / (r[2] - r[0]), v = (z - r[1]) / (r[3] - r[1]);
		return (y[0]! * (1 - u) + y[1]! * u) * (1 - v) + (y[2]! * (1 - u) + y[3]! * u) * v;
	};
	/** The place in an area nearest to `p`: `[area, x, z]` in cells. */
	const find = (p: Readonly<Vec3>, reach: number, island = -1): [Area, number, number] | undefined => {
		let best: [Area, number, number] | undefined, least = reach * reach;
		for (const a of areas) {
			if (island >= 0 && a.island !== island) continue;
			const x = Math.min(a.r[2], Math.max(a.r[0], U(p[0]))), z = Math.min(a.r[3], Math.max(a.r[1], V(p[2]))), d = (X(x) - p[0]) ** 2 + (Z(z) - p[2]) ** 2 + (heightIn(a, x, z) - p[1]) ** 2;
			if (d < least) (least = d), (best = [a, x, z]);
		}
		return best;
	};
	const point = ([a, x, z]: readonly [Area, number, number]): Vec3 => [X(x), heightIn(a, x, z), Z(z)];

	return {
		mesh() {
			const positions = new Float32Array(areas.length * 12), indices = new Uint32Array(areas.length * 6);
			areas.forEach(({ r, y }, i) => {
				positions.set([X(r[0]), y[0]!, Z(r[1]), X(r[2]), y[1]!, Z(r[1]), X(r[0]), y[2]!, Z(r[3]), X(r[2]), y[3]!, Z(r[3])], i * 12);
				indices.set([0, 2, 1, 1, 2, 3].map((k) => i * 4 + k), i * 6);
			});
			return { positions, indices };
		},
		nearest(p, reach = 2) {
			const at = find(p, reach);
			return at ? point(at) : null;
		},
		path(from, to) {
			const a = find(from, 2), b = a && find(to, 2, a[0].island);
			return a && b ? way(a, b, (at) => point(at)[1], bend).map(point) : null;
		},
		walk(from, to) {
			const a = find(from, 2);
			if (!a) return null;
			let [area, x, z] = a, was: Area | undefined;
			const x1 = U(to[0]), z1 = V(to[2]);
			for (;;) {
				const r = area.r, dx = x1 - x, dz = z1 - z;
				// How much of the rest of the way lies in this rectangle.
				const t = Math.min(1, dx ? ((dx > 0 ? r[2] : r[0]) - x) / dx : 1, dz ? ((dz > 0 ? r[3] : r[1]) - z) / dz : 1);
				(x += dx * t), (z += dz * t);
				if (t >= 1) break;
				const next = area.to.find(([b, ax, az, bx, bz]) => b !== was && x >= ax - 1e-6 && x <= bx + 1e-6 && z >= az - 1e-6 && z <= bz + 1e-6 && (ax === bx ? (ax === r[2] ? dx > 0 : dx < 0) : az === r[3] ? dz > 0 : dz < 0));
				if (!next) break;
				(was = area), (area = next[0]);
			}
			return point([area, x, z]);
		},
		random(from, random = Math.random) {
			const near = from && find(from, 2)?.[0].island, all = near === undefined || near === null ? areas : areas.filter((a) => a.island === near), size = ({ r }: Area): number => (r[2] - r[0]) * (r[3] - r[1]);
			let at = random() * all.reduce((s, a) => s + size(a), 0);
			const a = all.find((b) => (at -= size(b)) < 0) ?? all.at(-1);
			if (!a) throw new Error('ather3d: the navigation mesh is empty');
			return point([a, a.r[0] + random() * (a.r[2] - a.r[0]), a.r[1] + random() * (a.r[3] - a.r[1])]);
		},
		block(min, max) {
			const box = [min, max] as const;
			boxes.add(box);
			divide();
			return () => void (boxes.delete(box) && divide());
		},
	};
}

type Spot = readonly [Area, number, number];

/** A* over the rectangles, from gap to gap, then the string pulled tight. */
function way(from: Spot, to: Spot, height: (at: Spot) => number, bend: number): Spot[] {
	const seen = new Map<Area, { cost: number; x: number; z: number; via?: Area['to'][number]; from?: Area }>([[from[0], { cost: 0, x: from[1], z: from[2] }]]);
	const open: [number, Area][] = [[0, from[0]]], done = new Set<Area>();
	while (open.length) {
		// A heap: the least at the start.
		const area = open[0]![1], last = open.pop()!;
		if (open.length) {
			let i = 0;
			for (;;) {
				let c = i * 2 + 1;
				if (c >= open.length) break;
				if (c + 1 < open.length && open[c + 1]![0] < open[c]![0]) c++;
				if (last[0] <= open[c]![0]) break;
				(open[i] = open[c]!), (i = c);
			}
			open[i] = last;
		}
		if (done.has(area)) continue;
		if (area === to[0]) break;
		done.add(area);
		const at = seen.get(area)!;
		for (const via of area.to) {
			const [next, ax, az, bx, bz] = via;
			if (done.has(next)) continue;
			// Through the point of the gap nearest to the straight line to the goal.
			const along = ax === bx, [p, q, a, b, line] = along ? [at.z, to[2], az, bz, (ax - at.x) / (to[1] - at.x || 1e-9)] : [at.x, to[1], ax, bx, (az - at.z) / (to[2] - at.z || 1e-9)];
			const c = Math.min(b, Math.max(a, p + (q - p) * Math.min(1, Math.max(0, line)))), x = along ? ax : c, z = along ? c : az;
			const cost = at.cost + Math.hypot(x - at.x, z - at.z), old = seen.get(next);
			if (old && old.cost <= cost) continue;
			seen.set(next, { cost, x, z, via, from: area });
			const item: [number, Area] = [cost + Math.hypot(to[1] - x, to[2] - z), next];
			let i = open.push(item) - 1;
			for (let up; i && open[(up = (i - 1) >> 1)]![0] > item[0]; i = up) open[i] = open[up]!;
			open[i] = item;
		}
	}
	const gaps: [Area, lx: number, lz: number, rx: number, rz: number][] = [];
	for (let s = seen.get(to[0]), into = to[0]; s?.via; into = s.from!, s = seen.get(s.from!)) {
		const [, ax, az, bx, bz] = s.via, r = s.from!.r;
		// Left and right as seen going through: `a` is on the left when leaving by +X or by -Z.
		const left = ax === bx ? ax === r[2] : az !== r[3];
		gaps.unshift(left ? [into, ax, az, bx, bz] : [into, bx, bz, ax, az]);
	}
	gaps.push([to[0], to[1], to[2], to[1], to[2]]);
	// The funnel: narrowed gap by gap, and turning at a corner when it closes.
	const out: Spot[] = [from], turns = [-1], side = (ox: number, oz: number, ax: number, az: number, bx: number, bz: number): number => (ax - ox) * (bz - oz) - (az - oz) * (bx - ox);
	let [, ox, oz] = from, l = 0, r = 0, lx = ox, lz = oz, rx = ox, rz = oz;
	for (let i = 0; i < gaps.length; i++) {
		const [, gx, gz, hx, hz] = gaps[i]!, turnAt = (k: number, x: number, z: number): void => {
			out.push([gaps[k]![0], x, z]);
			turns.push(k);
			(ox = lx = rx = x), (oz = lz = rz = z), (i = l = r = k);
		};
		if (side(ox, oz, rx, rz, hx, hz) <= 1e-9) {
			if ((ox === rx && oz === rz) || side(ox, oz, lx, lz, hx, hz) > -1e-9) (rx = hx), (rz = hz), (r = i);
			else {
				turnAt(l, lx, lz);
				continue;
			}
		}
		if (side(ox, oz, lx, lz, gx, gz) >= -1e-9) {
			if ((ox === lx && oz === lz) || side(ox, oz, rx, rz, gx, gz) < 1e-9) (lx = gx), (lz = gz), (l = i);
			else turnAt(r, rx, rz);
		}
	}
	const last = out.at(-1)!;
	if (last[1] !== to[1] || last[2] !== to[2] || out.length < 2) out.push(to), turns.push(gaps.length - 1);
	// Points between, where the ground leaves the straight line from corner to corner.
	return out.flatMap((b, i) => {
		const a = out[i - 1], list: Spot[] = [];
		if (!a) return [b];
		const len = Math.hypot(b[1] - a[1], b[2] - a[2]) || 1;
		const crossings = gaps.slice(turns[i - 1]! + 1, turns[i]!).map(([area, ax, az, bx, bz]): Spot => {
			const t = Math.min(1, Math.max(0, ax === bx ? (ax - a[1]) / (b[1] - a[1] || 1e-9) : (az - a[2]) / (b[2] - a[2] || 1e-9)));
			return ax === bx ? [area, ax, a[2] + (b[2] - a[2]) * t] : [area, a[1] + (b[1] - a[1]) * t, bz];
		});
		const add = (p: Spot, q: Spot, between: readonly Spot[]): void => {
			// The one farthest off the line splits it, and so on.
			let most = bend, at = -1;
			const y0 = height(p), y1 = height(q), full = Math.hypot(q[1] - p[1], q[2] - p[2]) || 1;
			between.forEach((c, k) => {
				const off = Math.abs(height(c) - y0 - ((y1 - y0) * Math.hypot(c[1] - p[1], c[2] - p[2])) / full);
				if (off > most) (most = off), (at = k);
			});
			if (at < 0) return void list.push(q);
			add(p, between[at]!, between.slice(0, at)), add(between[at]!, q, between.slice(at + 1));
		};
		if (len > 0) add(a, b, crossings);
		return list;
	});
}
