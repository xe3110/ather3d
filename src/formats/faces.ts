// What most formats keep apart, a renderer wants together: polygons whose corners have a point, a normal and a place in
// a picture each, as triangles between vertices that have all three.
import type { GeometryData } from '../core/index.ts';
import { computeAABBFromPositions } from '../math/index.ts';
import { triangulate, type Triple } from '../shapes/triangulate.ts';

/** @internal */
export const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** @internal Numbers for corners: `size` each, those of a corner at `at` (by default, its point's). */
export interface Layer {
	readonly data: ArrayLike<number>;
	readonly size: number;
	readonly at?: ((corner: number, point: number, face: number) => number) | undefined;
}
/** @internal */
export interface Faces {
	readonly points: ArrayLike<number>;
	/** How many corners each face has (default 3). */
	readonly sizes?: ArrayLike<number> | undefined;
	/** The point of each corner. */
	readonly corners: ArrayLike<number>;
	readonly normals?: Layer | undefined;
	readonly uvs?: readonly Layer[];
	/** 3 or 4 numbers, linear. */
	readonly colors?: Layer | undefined;
	/** Which mesh a face goes to (default all to one; below 0: none). */
	readonly group?: ((face: number) => number) | undefined;
	/** Without normals: faces of the same number round off into one another, those of 0 stay flat (default: all do). */
	readonly smooth?: ((face: number) => number) | undefined;
	/** The corners go round the other way. */
	readonly flip?: boolean | undefined;
}
/** @internal One for each group, with the point each vertex came from. */
export interface Meshed {
	readonly group: number;
	readonly geometry: GeometryData;
	readonly from: Uint32Array;
}

/** @internal */
export const indexed = (indices: readonly number[], vertices: number): Uint16Array | Uint32Array => (vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices));

/** @internal Geometry of points or lines. */
export const looseGeometry = (topology: 'points' | 'lines', positions: Float32Array, colors?: Float32Array, indices?: readonly number[]): GeometryData => {
	const count = positions.length / 3;
	return { positions, normals: new Float32Array(positions.length), ...(colors ? { colors } : {}), topology, indices: indexed(indices ?? Array.from({ length: count }, (_, i) => i), count), bounds: computeAABBFromPositions(positions) };
};

/** @internal */
export function makeFaces({ points, sizes, corners, normals, uvs = [], colors, group, smooth = () => 1, flip }: Faces): Meshed[] {
	const layers = [normals, ...uvs, colors].filter((l) => l !== undefined), width = layers.reduce((sum, l) => sum + l.size, 0) + 1, total = points.length / 3;
	interface Part { heads: Map<number, number>; next: number[]; data: number[]; from: number[]; indices: number[]; sums: Map<number, [number, number, number]> }
	const parts = new Map<number, Part>(), row: number[] = [];
	const at = (corner: number): Triple => { const p = corners[corner]! * 3; return [points[p]!, points[p + 1]!, points[p + 2]!]; };
	for (let face = 0, first = 0, size: number; first < corners.length && (size = sizes ? sizes[face]! : 3) !== undefined; first += size, face++) {
		const to = group ? group(face) : 0;
		if (size < 3 || to < 0) continue;
		let part = parts.get(to);
		if (!part) parts.set(to, (part = { heads: new Map(), next: [], data: [], from: [], indices: [], sums: new Map() }));
		const ids: number[] = [], shape: Triple[] = [], sum: [number, number, number] = [0, 0, 0];
		for (let k = 0; k < size; k++) shape.push(at(first + k));
		// Faces of number 0 share nothing; the rest share by their number.
		const soft = normals ? 0 : smooth(face) || -1 - face;
		if (!normals) shape.forEach((a, i) => {
			const b = shape[(i + 1) % size]!;
			for (let k = 0; k < 3; k++) sum[k]! += (a[(k + 1) % 3]! - b[(k + 1) % 3]!) * (a[(k + 2) % 3]! + b[(k + 2) % 3]!) * (flip ? -1 : 1);
		});
		for (let k = 0; k < size; k++) {
			const corner = first + k, point = corners[corner]!;
			row.length = 0;
			row.push(soft);
			for (const { data, size: n, at: where } of layers) for (let i = 0, o = (where ? where(corner, point, face) : point) * n; i < n; i++) row.push(Math.fround(data[o + i] ?? 0));
			let id = part.heads.get(point) ?? -1;
			const before = id;
			for (; id >= 0; id = part.next[id]!) {
				let same = 0;
				while (same < width && part.data[id * width + same] === row[same]) same++;
				if (same === width) break;
			}
			if (id < 0) {
				id = part.from.length;
				part.from.push(point);
				part.next.push(before);
				part.heads.set(point, id);
				for (const v of row) part.data.push(v);
			}
			ids.push(id);
			if (normals) continue;
			// As long as twice the face's area, so that big faces weigh more in round ones.
			const key = soft * total + point, sums = part.sums.get(key);
			if (sums) for (let i = 0; i < 3; i++) sums[i]! += sum[i]!;
			else part.sums.set(key, [...sum]);
		}
		if (size === 3) part.indices.push(ids[0]!, ids[flip ? 2 : 1]!, ids[flip ? 1 : 2]!);
		else {
			const cut = triangulate(shape);
			for (let k = 0; k < cut.length; k += 3) part.indices.push(ids[cut[k]!]!, ids[cut[k + (flip ? 2 : 1)]!]!, ids[cut[k + (flip ? 1 : 2)]!]!);
		}
	}
	return [...parts].map(([to, { data, from, indices, sums }]) => {
		const count = from.length, positions = new Float32Array(count * 3), unit = new Float32Array(count * 3), sets = uvs.map(() => new Float32Array(count * 2)), paint = colors && new Float32Array(count * 4).fill(1);
		for (let v = 0; v < count; v++) {
			let o = v * width + 1;
			for (let k = 0; k < 3; k++) positions[v * 3 + k] = points[from[v]! * 3 + k]!;
			const n = normals ? data.slice(o, (o += 3)) : sums.get(data[o - 1]! * total + from[v]!)!, long = Math.hypot(...n) || 1;
			unit.set(n.map((c) => c / long), v * 3);
			// V runs up in these files, and down here.
			uvs.forEach(({ size }, i) => ((sets[i]![v * 2] = data[o]!), (sets[i]![v * 2 + 1] = 1 - data[o + 1]!), (o += size)));
			if (paint) for (let k = 0; k < colors!.size; k++) paint[v * 4 + k] = data[o + k]!;
		}
		return { group: to, from: new Uint32Array(from), geometry: {
			positions, normals: unit, ...(sets[0] ? { uvs: sets[0] } : {}), ...(sets[1] ? { uvs1: sets[1] } : {}), ...(paint ? { colors: paint } : {}),
			indices: indexed(indices, count), bounds: computeAABBFromPositions(positions),
		} };
	});
}

/** @internal */
export interface Grown { positions: number[]; normals: number[]; indices: number[]; colors?: number[] }
/** @internal */
export const grown = ({ positions, normals, indices, colors }: Grown): GeometryData => {
	const points = new Float32Array(positions);
	return { positions: points, normals: new Float32Array(normals), ...(colors ? { colors: new Float32Array(colors) } : {}), indices: indexed(indices, points.length / 3), bounds: computeAABBFromPositions(points) };
};
