// A second set of UVs in which no two places of a mesh share a spot, as light maps need: the surface is cut into pieces
// that are close to flat, each laid out as it is, and packed beside one another.
import type { GeometryData } from '../core/index.ts';
import type { Mat4 } from '../math/index.ts';

type V = [number, number, number];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: V): V => {
	const l = Math.hypot(...v) || 1;
	return [v[0] / l, v[1] / l, v[2] / l];
};
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** @internal A piece: its triangles, where each corner lies in it (texels), its size, and once packed its place. */
export interface Piece { readonly mesh: number; readonly tris: number[]; readonly uv: number[]; w: number; h: number; x: number; y: number }

/** @internal The pieces of a mesh, laid flat at `texels` to a unit of the world, with a rim of a texel around each. */
export function piecesOf({ positions: p, indices }: GeometryData, world: Mat4, texels: number, mesh: number): Piece[] {
	const count = Math.floor(indices.length / 3), at = (i: number): V => {
		const o = indices[i]! * 3;
		return [0, 1, 2].map((k) => world[k]! * p[o]! + world[4 + k]! * p[o + 1]! + world[8 + k]! * p[o + 2]! + world[12 + k]!) as V;
	};
	const corners = Array.from({ length: count * 3 }, (_, i) => at(i)), names = corners.map((c) => c.map((v) => Math.round(v * 2048)).join());
	const normals: V[] = [], sides = new Map<string, number[]>(), sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
	for (let t = 0; t < count; t++) {
		normals.push(unit(cross(sub(corners[t * 3 + 1]!, corners[t * 3]!), sub(corners[t * 3 + 2]!, corners[t * 3]!))));
		for (let k = 0; k < 3; k++) {
			const a = names[t * 3 + k]!, b = names[t * 3 + ((k + 1) % 3)]!, key = a < b ? `${a}|${b}` : `${b}|${a}`;
			sides.get(key)?.push(t) ?? sides.set(key, [t]);
		}
	}
	const done = new Uint8Array(count), out: Piece[] = [];
	for (let s = 0; s < count; s++) {
		if (done[s]) continue;
		const n = normals[s]!, tris: number[] = [], uv: number[] = [], list = [s], taken = new Map<number, number>();
		// Lined up with its longest edge, as a box's sides are.
		const e = [0, 1, 2].map((k) => sub(corners[s * 3 + ((k + 1) % 3)]!, corners[s * 3 + k]!)).filter((_, k, all) => k === 0 || all.length > 0).reduce((a, b) => (dot(b, b) > dot(a, a) * 1.0001 && Math.abs(b[0] * b[1] * b[2]) <= Math.abs(a[0] * a[1] * a[2]) + 1e-9 ? b : a));
		const u = Math.hypot(...e) > 1e-9 ? unit(sub(e, n.map((x) => x * dot(e, n)) as V)) : unit(cross(n, Math.abs(n[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0])), v = cross(n, u);
		const queued = new Set(list);
		for (const t of list) {
			if (done[t] || dot(normals[t]!, n) < 0.77) continue;
			const flat = [0, 1, 2].flatMap((k) => [dot(corners[t * 3 + k]!, u) * texels, dot(corners[t * 3 + k]!, v) * texels]);
			// What winds over itself (a spiral ramp) goes on in another piece.
			const cells: number[] = [];
			let over = false;
			eachTexel(flat, 0, (x, y) => {
				const c = x * 1048576 + y;
				cells.push(c);
				over ||= taken.has(c);
			});
			if (over && tris.length) continue;
			for (const c of cells) taken.set(c, t);
			done[t] = 1;
			tris.push(t), uv.push(...flat);
			for (let k = 0; k < 3; k++) {
				const a = names[t * 3 + k]!, b = names[t * 3 + ((k + 1) % 3)]!;
				for (const o of sides.get(a < b ? `${a}|${b}` : `${b}|${a}`)!) if (!queued.has(o) && !done[o]) queued.add(o), list.push(o);
			}
		}
		if (!tris.length) (done[s] = 1), tris.push(s), uv.push(0, 0, 0, 0, 0, 0);
		const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
		uv.forEach((x, i) => ((lo[i & 1] = Math.min(lo[i & 1]!, x)), (hi[i & 1] = Math.max(hi[i & 1]!, x))));
		uv.forEach((x, i) => (uv[i] = x - lo[i & 1]! + 1.5));
		out.push({ mesh, tris, uv, w: Math.ceil(hi[0]! - lo[0]! + 3), h: Math.ceil(hi[1]! - lo[1]! + 3), x: 0, y: 0 });
	}
	return out;
}

/** @internal Calls `visit` for each texel whose middle is in the triangle `t` (6 numbers), or within `rim` texels of it. */
export function eachTexel(t: ArrayLike<number>, rim: number, visit: (x: number, y: number, a: number, b: number, c: number) => void): void {
	const [ax, ay, bx, by, cx, cy] = [t[0]!, t[1]!, t[2]!, t[3]!, t[4]!, t[5]!], area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
	if (Math.abs(area) < 1e-12) return;
	const near = (px: number, py: number, qx: number, qy: number, x: number, y: number): [number, number] => {
		const dx = qx - px, dy = qy - py, s = Math.min(1, Math.max(0, ((x - px) * dx + (y - py) * dy) / (dx * dx + dy * dy || 1)));
		return [Math.hypot(px + dx * s - x, py + dy * s - y), s];
	};
	for (let y = Math.floor(Math.min(ay, by, cy) - rim); y <= Math.max(ay, by, cy) + rim; y++) for (let x = Math.floor(Math.min(ax, bx, cx) - rim); x <= Math.max(ax, bx, cx) + rim; x++) {
		const u = x + 0.5, v = y + 0.5, a = ((bx - u) * (cy - v) - (by - v) * (cx - u)) / area, b = ((cx - u) * (ay - v) - (cy - v) * (ax - u)) / area, c = 1 - a - b;
		if (a >= 0 && b >= 0 && c >= 0) visit(x, y, a, b, c);
		else if (rim) {
			// Its nearest point on the rim stands for it.
			const all = [near(ax, ay, bx, by, u, v), near(bx, by, cx, cy, u, v), near(cx, cy, ax, ay, u, v)] as const, k = all.reduce((m, q, i) => (q[0] < all[m]![0] ? i : m), 0), [d, s] = all[k]!;
			if (d <= rim) visit(x, y, ...([[1 - s, s, 0], [0, 1 - s, s], [s, 0, 1 - s]][k] as V));
		}
	}
}

/** @internal Packs the pieces into the smallest square of a power of two up to `most`; the side, or 0 when they don't fit. */
export function pack(pieces: readonly Piece[], most: number): number {
	const order = [...pieces].sort((a, b) => b.h - a.h || b.w - a.w), area = order.reduce((s, p) => s + p.w * p.h, 0);
	for (let side = 2 ** Math.ceil(Math.log2(Math.max(16, Math.sqrt(area)))); side <= most; side *= 2) {
		let x = 0, y = 0, row = 0, fits = true;
		for (const p of order) {
			if (x + p.w > side) (x = 0), (y += row), (row = 0);
			if (p.w > side || y + p.h > side) {
				fits = false;
				break;
			}
			(p.x = x), (p.y = y), (x += p.w), (row = Math.max(row, p.h));
		}
		if (fits) return side;
	}
	return 0;
}

/** @internal The geometry with a corner of its own for each piece, and the pieces' places as `uvs1`. */
export function withUVs(g: GeometryData, pieces: readonly Piece[], side: number): GeometryData {
	const from: number[] = [], uvs1: number[] = [], indices = new Uint32Array(g.indices.length);
	for (const p of pieces) {
		const own = new Map<number, number>();
		p.tris.forEach((t, i) => {
			for (let k = 0; k < 3; k++) {
				const v = g.indices[t * 3 + k]!;
				let n = own.get(v);
				if (n === undefined) own.set(v, (n = from.length)), from.push(v), uvs1.push((p.uv[i * 6 + k * 2]! + p.x) / side, (p.uv[i * 6 + k * 2 + 1]! + p.y) / side);
				indices[t * 3 + k] = n;
			}
		});
	}
	const of = <T extends Float32Array | Uint16Array>(a: T, size: number): T => {
		const out = new (a.constructor as new (n: number) => T)(from.length * size);
		from.forEach((v, i) => out.set(a.subarray(v * size, v * size + size), i * size));
		return out;
	};
	const out: Record<string, unknown> = { ...g, indices: from.length < 65536 ? new Uint16Array(indices) : indices, uvs1: new Float32Array(uvs1) };
	for (const [k, size] of [['positions', 3], ['normals', 3], ['uvs', 2], ['uvs2', 2], ['uvs3', 2], ['colors', 4]] as const) if (g[k]) out[k] = of(g[k]!, size);
	return out as unknown as GeometryData;
}
