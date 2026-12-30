// Lays a surface out flat, so that a picture can hold what each spot of it looks like. Loaded on demand; imports nothing.
import type { GeometryData } from '../core/index.ts';

/** @internal A spot of a surface: where it is, which way it faces, and its UVs. `turn`: from the old way that pictures of bumps lie to the new. */
export interface Spot { readonly p: number[]; readonly n: number[]; u: number; v: number; turn: readonly number[] }
/** @internal */
export interface Spots { readonly size: number; /** What a pixel shows; none beside the surface. */ at(i: number): Spot | undefined }

/** @internal The same faces with UVs of their own, no two on one spot. */
export function unfold(g: GeometryData, size: number): { geometry: GeometryData; spots: Spots } {
	const { positions: p, normals, indices, uvs } = g, count = indices.length / 3, home = Int32Array.from({ length: count }, (_, i) => i), top = (i: number): number => { while (home[i] !== i) i = home[i] = home[home[i]!]!; return i; };
	const three = (l: ArrayLike<number>, i: number): number[] => [l[i * 3]!, l[i * 3 + 1]!, l[i * 3 + 2]!], ways = new Uint8Array(count), sides = new Map<string, number>(), names = new Map<string, number>(), same = Array.from({ length: p.length / 3 }, (_, i) => { const key = three(p, i).join(); return names.get(key) ?? (names.set(key, names.size), names.size - 1); });
	// Faces that meet, and look about the same way, stay together.
	for (let t = 0; t < count; t++) {
		const [a, b, c] = [0, 1, 2].map((k) => three(p, indices[t * 3 + k]!)) as [number[], number[], number[]], n = [0, 1, 2].map((k) => { const [i, j] = [(k + 1) % 3, (k + 2) % 3] as [number, number]; return (b[i]! - a[i]!) * (c[j]! - a[j]!) - (b[j]! - a[j]!) * (c[i]! - a[i]!); }), big = n.map(Math.abs), axis = big.indexOf(Math.max(...big));
		ways[t] = axis * 2 + +(n[axis]! < 0);
		for (let k = 0; k < 3; k++) { const [i, j] = [same[indices[t * 3 + k]!]!, same[indices[t * 3 + ((k + 1) % 3)]!]!], key = `${ways[t]} ${Math.min(i, j)} ${Math.max(i, j)}`, other = sides.get(key); if (other === undefined) sides.set(key, t); else home[top(t)] = top(other); }
	}
	interface Piece { faces: number[]; lo: [number, number]; w: number; h: number; x: number; y: number }
	const pieces = new Map<number, Piece>(), flat = (t: number, i: number): [number, number] => { const axis = ways[t]! >> 1; return [p[i * 3 + ((axis + 1) % 3)]!, p[i * 3 + ((axis + 2) % 3)]!]; };
	for (let t = 0; t < count; t++) { const id = top(t), piece = pieces.get(id); if (piece) piece.faces.push(t); else pieces.set(id, { faces: [t], lo: [0, 0], w: 0, h: 0, x: 0, y: 0 }); }
	const all = [...pieces.values()];
	for (const one of all) { const at = one.faces.flatMap((t) => [0, 1, 2].map((k) => flat(t, indices[t * 3 + k]!))), lo = at.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1])]), hi = at.reduce((a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1])]); (one.lo = lo), (one.w = hi[0] - lo[0]), (one.h = hi[1] - lo[1]); }
	all.sort((a, b) => b.h - a.h);
	// In rows, as big as fits.
	const gap = all.length > (size / 8) ** 2 ? 0 : 3;
	let by = Math.sqrt((size * size) / (all.reduce((sum, { w, h }) => sum + w * h, 0) || 1));
	for (let fits = false; !fits; by *= 0.95) {
		let x = 0, y = 0, high = 0;
		fits = true;
		for (const one of all) { const [w, h] = [one.w * by + gap * 2, one.h * by + gap * 2]; if (x + w > size) (x = 0), (y += high), (high = 0); if (x + w > size || y + h > size) { fits = by < 1e-9; break; } (one.x = x + gap), (one.y = y + gap), (x += w), (high = Math.max(high, h)); }
		if (fits) break;
	}
	const from: number[] = [], to: number[] = [], order = new Uint32Array(indices.length), owner = new Int32Array(size * size).fill(-1), best = new Float32Array(size * size).fill(-Infinity);
	for (const one of all) {
		const own = new Map<number, number>();
		for (const t of one.faces) {
			const [a, b, c] = [0, 1, 2].map((k) => { const i = indices[t * 3 + k]!, [u, v] = flat(t, i), at: [number, number] = [one.x + (u - one.lo[0]) * by, one.y + (v - one.lo[1]) * by]; let id = own.get(i); if (id === undefined) own.set(i, (id = from.length)), from.push(i), to.push(at[0] / size, at[1] / size); order[t * 3 + k] = id; return at; }) as [[number, number], [number, number], [number, number]];
			const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), reach = [Math.hypot(b[0] - c[0], b[1] - c[1]), Math.hypot(a[0] - c[0], a[1] - c[1]), Math.hypot(a[0] - b[0], a[1] - b[1])].map((l) => Math.abs(area) / (l || 1));
			if (Math.abs(area) < 1e-12) continue;
			// A little past its edges too, where neighbors are blended in.
			for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]) - gap)); y < Math.min(size, Math.max(a[1], b[1], c[1]) + gap); y++) for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]) - gap)); x < Math.min(size, Math.max(a[0], b[0], c[0]) + gap); x++) {
				const [px, py] = [x + 0.5, y + 0.5], v = ((px - a[0]) * (c[1] - a[1]) - (py - a[1]) * (c[0] - a[0])) / area, w = ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])) / area, deep = Math.min(0, (1 - v - w) * reach[0]!, v * reach[1]!, w * reach[2]!), o = y * size + x;
				if (deep > -gap - 0.71 && deep > best[o]!) (best[o] = deep), (owner[o] = t);
			}
		}
	}
	const pull = (l: Float32Array | undefined, n: number): Float32Array | undefined => l && Float32Array.from({ length: from.length * n }, (_, i) => l[from[Math.floor(i / n)]! * n + (i % n)]!), colors = pull(g.colors, 4), uv = new Float32Array(to);
	/** Which way U runs over a face, and V. */
	const along = (l: ArrayLike<number>, ids: ArrayLike<number>, t: number): [number[], number[]] => { const [a, b, c] = [0, 1, 2].map((k) => three(p, indices[t * 3 + k]!)) as [number[], number[], number[]], [i, j, k] = [0, 1, 2].map((k) => ids[t * 3 + k]! * 2) as [number, number, number], [s, q, m, n] = [l[j]! - l[i]!, l[j + 1]! - l[i + 1]!, l[k]! - l[i]!, l[k + 1]! - l[i + 1]!], d = s * n - m * q || 1e-12, unit = (v: number[]): number[] => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); }; return [unit(a.map((x, e) => ((b[e]! - x) * n - (c[e]! - x) * q) / d)), unit(a.map((x, e) => ((c[e]! - x) * s - (b[e]! - x) * m) / d))]; };
	const dot = (a: number[], b: number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!, turns = new Map<number, readonly number[]>(), spot: Spot = { p: [0, 0, 0], n: [0, 0, 1], u: 0, v: 0, turn: [1, 0, 0, 1] };
	return {
		geometry: { ...g, positions: pull(p, 3)!, normals: pull(normals, 3)!, ...(colors ? { colors } : {}), uvs: uv, indices: from.length > 65535 ? order : new Uint16Array(order) },
		spots: { size, at(o) {
			const t = owner[o]!;
			if (t < 0) return undefined;
			const [x, y] = [((o % size) + 0.5) / size, (Math.floor(o / size) + 0.5) / size], [i, j, k] = [order[t * 3]! * 2, order[t * 3 + 1]! * 2, order[t * 3 + 2]! * 2], [ax, ay] = [uv[i]!, uv[i + 1]!], [bx, by, cx, cy] = [uv[j]! - ax, uv[j + 1]! - ay, uv[k]! - ax, uv[k + 1]! - ay], d = bx * cy - by * cx, v = ((x - ax) * cy - (y - ay) * cx) / d, w = (bx * (y - ay) - by * (x - ax)) / d, u = 1 - v - w, [a, b, c] = [indices[t * 3]!, indices[t * 3 + 1]!, indices[t * 3 + 2]!];
			for (let e = 0; e < 3; e++) (spot.p[e] = p[a * 3 + e]! * u + p[b * 3 + e]! * v + p[c * 3 + e]! * w), (spot.n[e] = normals[a * 3 + e]! * u + normals[b * 3 + e]! * v + normals[c * 3 + e]! * w);
			if (uvs) {
				(spot.u = uvs[a * 2]! * u + uvs[b * 2]! * v + uvs[c * 2]! * w), (spot.v = uvs[a * 2 + 1]! * u + uvs[b * 2 + 1]! * v + uvs[c * 2 + 1]! * w);
				let turn = turns.get(t);
				if (!turn) { const [q, r] = along(uvs, indices, t), [m, n] = along(uv, order, t); turns.set(t, (turn = [dot(q, m), dot(r, m), dot(q, n), dot(r, n)])); }
				spot.turn = turn;
			}
			return spot;
		} },
	};
}
