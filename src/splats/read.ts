// The files that captures are kept in: PLY, plain and packed, .splat, .spz and .ksplat. Each turns into `SplatData`.

/** A cloud of splats: soft ellipsoids, each with a place, a shape, a color and, with `harmonics`, how that changes with the side it is seen from. */
export interface SplatData {
	readonly count: number;
	/** 3 numbers each. */
	readonly positions: Float32Array;
	/** 6 numbers each: the covariance's xx, xy, xz, yy, yz and zz. */
	readonly shapes: Float32Array;
	/** sRGB and alpha, a byte each. */
	readonly colors: Uint8Array | Uint8ClampedArray;
	/** `16 × degree` bytes each: red, green and blue of each coefficient past the first, from -1 (0) to 1 (255). */
	readonly harmonics?: Uint8Array | Uint8ClampedArray | undefined;
	readonly degree?: number | undefined;
	/** Its Y runs down, as in the photos it was made from: `loadSplats()` turns it over. */
	readonly down?: boolean;
	/** As `SplatOptions.antialiased`. */
	readonly antialiased?: boolean;
}
/** Reads a file of splats, for `loadSplats()`. */
export type SplatReader = (file: Uint8Array) => SplatData | Promise<SplatData>;

const C0 = 0.28209479177387814, TERMS = [0, 3, 8, 15], viewOf = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** An empty cloud, and what fills it one by one. */
const cloud = (count: number, degree = 0, down = true): SplatData & { shape(i: number, sx: number, sy: number, sz: number, x: number, y: number, z: number, w: number): void } => {
	const shapes = new Float32Array(count * 6);
	return {
		count, positions: new Float32Array(count * 3), shapes, colors: new Uint8ClampedArray(count * 4), down, degree,
		harmonics: degree ? new Uint8ClampedArray(count * degree * 16).fill(128) : undefined,
		/** From how long its axes are and how they are turned. */
		shape(i, sx, sy, sz, x, y, z, w) {
			const k = 2 / (x * x + y * y + z * z + w * w || 1);
			const a = [(1 - k * (y * y + z * z)) * sx, k * (x * y - z * w) * sy, k * (x * z + y * w) * sz], b = [k * (x * y + z * w) * sx, (1 - k * (x * x + z * z)) * sy, k * (y * z - x * w) * sz], c = [k * (x * z - y * w) * sx, k * (y * z + x * w) * sy, (1 - k * (x * x + y * y)) * sz];
			let o = i * 6;
			for (const [p, q] of [[a, a], [a, b], [a, c], [b, b], [b, c], [c, c]] as const) shapes[o++] = p[0]! * q[0]! + p[1]! * q[1]! + p[2]! * q[2]!;
		},
	};
};
const half = (h: number): number => { const e = (h >> 10) & 31, f = h & 1023; return (h & 0x8000 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + f / 1024) : (f / 1024) * 2 ** -14); };

/** `.splat` files: 32 bytes a splat. */
export const splat: SplatReader = (file) => {
	const count = Math.floor(file.length / 32), v = viewOf(file), out = cloud(count);
	if (!count || file.length % 32) throw new Error('ather3d: not a .splat file, or one cut short');
	for (let i = 0, o = 0; i < count; i++, o += 32) {
		const f = (k: number): number => v.getFloat32(o + k * 4, true), q = (k: number): number => file[o + 28 + k]! - 128;
		for (let k = 0; k < 3; k++) out.positions[i * 3 + k] = f(k);
		out.colors.set(file.subarray(o + 24, o + 28), i * 4);
		out.shape(i, f(3), f(4), f(5), q(1), q(2), q(3), q(0));
	}
	return out;
};

type Column = (i: number) => number;
const SIZES: Readonly<Record<string, number>> = { char: 1, int8: 1, uchar: 1, uint8: 1, short: 2, int16: 2, ushort: 2, uint16: 2, int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
/** `.ply` files of splats, as training writes them, and the packed ones of SuperSplat. */
export const splatPLY: SplatReader = (file) => {
	const [head] = /^ply[\s\S]*?end_header\r?\n/.exec(new TextDecoder('latin1').decode(file.subarray(0, 65536))) ?? [], v = viewOf(file);
	if (!head || !head.includes('binary_little')) throw new Error('ather3d: not a binary PLY file, or one cut short');
	/** Where each property of each element is. */
	const tables: Record<string, { count: number; row: number; at: number; props: Map<string, [number, string]> }> = {};
	let table: (typeof tables)[string] | undefined, at = head.length;
	for (const line of head.split('\n')) {
		const w = line.trim().split(/\s+/);
		if (w[0] === 'element') tables[w[1]!] = table = { count: +w[2]!, row: 0, at: 0, props: new Map() };
		else if (w[0] === 'property' && table) table.props.set(w[2]!, [table.row, w[1]!]), (table.row += SIZES[w[1]!] ?? NaN);
	}
	for (const t of Object.values(tables)) (t.at = at), (at += t.count * t.row);
	const { vertex, chunk, sh } = tables;
	if (!vertex || !(at <= file.length)) throw new Error('ather3d: the PLY file has no splats, or is cut short');
	const reader = (t: typeof vertex, name: string): Column => {
		const [o, type] = t.props.get(name) ?? [];
		if (o === undefined) throw new Error(`ather3d: the PLY file has no "${name}": it holds no splats`);
		const from = t.at + o, { row } = t;
		return type === 'uchar' || type === 'uint8' ? (i) => file[from + i * row]! : type!.startsWith('u') ? (i) => v.getUint32(from + i * row, true) : type === 'double' || type === 'float64' ? (i) => v.getFloat64(from + i * row, true) : (i) => v.getFloat32(from + i * row, true);
	};
	const { count } = vertex, from = chunk ? sh : vertex, terms = Array.from({ length: 45 }, (_, k) => `f_rest_${k}`).filter((n) => from?.props.has(n)), degree = Math.max(0, TERMS.lastIndexOf(terms.length / 3)), out = cloud(count, degree), rest = degree ? terms.map((n) => reader(from!, n)) : [];
	const get = (...names: string[]): Column[] => names.map((n) => reader(vertex, n));
	if (chunk) {
		const box = (kind: string, axes: string): Column[][] => ['min', 'max'].map((m) => [...axes].map((a) => reader(chunk, `${m}_${kind}${a}`))), [place, size, turn, color] = get('packed_position', 'packed_scale', 'packed_rotation', 'packed_color') as [Column, Column, Column, Column];
		const spots = box('', 'xyz'), sizes = box('scale_', 'xyz'), paints = chunk.props.has('min_r') ? box('', 'rgb') : null;
		/** Three numbers of 11, 10 and 11 bits, each a share of the way from the chunk's least to its most. */
		const three = (n: number, [lo, hi]: Column[][], c: number): number[] => [(n >>> 21) / 2047, ((n >>> 11) & 1023) / 1023, (n & 2047) / 2047].map((u, k) => lo![k]!(c) + (hi![k]!(c) - lo![k]!(c)) * u);
		for (let i = 0; i < count; i++) {
			const c = i >> 8, q = turn(i), n = color(i), [a, b, d] = [20, 10, 0].map((s) => (((q >>> s) & 1023) / 1023 - 0.5) * Math.SQRT2) as [number, number, number], big = q >>> 30, wxyz = [a, b, d], [sx, sy, sz] = three(size(i), sizes, c).map(Math.exp) as [number, number, number];
			wxyz.splice(big, 0, Math.sqrt(Math.max(0, 1 - a * a - b * b - d * d)));
			out.positions.set(three(place(i), spots, c), i * 3);
			out.shape(i, sx, sy, sz, wxyz[1]!, wxyz[2]!, wxyz[3]!, wxyz[0]!);
			for (let k = 0; k < 4; k++) {
				const u = ((n >>> (24 - k * 8)) & 255) / 255;
				out.colors[i * 4 + k] = 255 * (paints && k < 3 ? paints[0]![k]!(c) + (paints[1]![k]!(c) - paints[0]![k]!(c)) * u : u);
			}
			rest.forEach((r, k) => (out.harmonics![i * degree * 16 + (k % TERMS[degree]!) * 3 + Math.floor(k / TERMS[degree]!)] = ((r(i) / 255 - 0.5) * 8) * 128 + 128));
		}
		return out;
	}
	const [x, y, z, sx, sy, sz, qw, qx, qy, qz, alpha, ...dc] = get('x', 'y', 'z', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3', 'opacity', 'f_dc_0', 'f_dc_1', 'f_dc_2');
	for (let i = 0; i < count; i++) {
		[x!, y!, z!].forEach((r, k) => (out.positions[i * 3 + k] = r(i)));
		out.shape(i, Math.exp(sx!(i)), Math.exp(sy!(i)), Math.exp(sz!(i)), qx!(i), qy!(i), qz!(i), qw!(i));
		dc.forEach((r, k) => (out.colors[i * 4 + k] = (0.5 + C0 * r(i)) * 255));
		out.colors[i * 4 + 3] = 255 / (1 + Math.exp(-alpha!(i)));
		// All of red's first, then green's and blue's.
		rest.forEach((r, k) => (out.harmonics![i * degree * 16 + (k % TERMS[degree]!) * 3 + Math.floor(k / TERMS[degree]!)] = r(i) * 128 + 128));
	}
	return out;
};

/** `.spz` files (Niantic's, and Scaniverse's), of versions 1 to 4. */
export const spz: SplatReader = async (file) => {
	const packed = file[0] === 31 && file[1] === 139;
	if (packed) file = new Uint8Array(await new Response(new Blob([file as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
	const v = viewOf(file), version = v.getUint32(4, true), count = v.getUint32(8, true), kept = file[12]!, unit = 2 ** -file[13]!, terms = [...TERMS, 24][kept];
	if (v.getUint32(0, true) !== 0x5053474e || version < 1 || version > 4 || terms === undefined) throw new Error('ather3d: not an SPZ file of versions 1 to 4');
	// Its parts one after another: places, alphas, colors, sizes, turns and harmonics.
	const sizes = [version === 1 ? 6 : 9, 1, 3, 3, version > 2 ? 4 : 3, terms * 3].map((n) => n * count);
	let at = 16, parts: Uint8Array[];
	if (version === 4) {
		const { zstdDecompress } = await import('../renderer/zstd.ts'), list = v.getUint32(16, true);
		let k = 0;
		at = list + file[15]! * 16;
		parts = sizes.map((n) => { if (!n) return file.subarray(0, 0); const long = Number(v.getBigUint64(list + k++ * 16, true)); return zstdDecompress(file.subarray(at, (at += long)), n); });
	} else parts = sizes.map((n) => file.subarray(at, (at += n)));
	const [spots, alphas, colors, scales, turns, more] = parts as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array], degree = Math.min(3, kept), out = cloud(count, degree, false);
	if (turns.length < sizes[4]!) throw new Error('ather3d: the SPZ file is cut short');
	const long = Float64Array.from({ length: 256 }, (_, i) => Math.exp(i / 16 - 10)), width = TERMS[degree]! * 3;
	for (let i = 0; i < count; i++) {
		const j = i * 3;
		for (let k = 0; k < 3; k++) {
			const o = i * 9 + k * 3, h = (j + k) * 2;
			out.positions[j + k] = version === 1 ? half(spots[h]! | (spots[h + 1]! << 8)) : (((spots[o]! << 8) | (spots[o + 1]! << 16) | (spots[o + 2]! << 24)) >> 8) * unit;
			out.colors[i * 4 + k] = (((colors[j + k]! / 255 - 0.5) * C0) / 0.15 + 0.5) * 255;
		}
		out.colors[i * 4 + 3] = alphas[i]!;
		const q: number[] = [];
		if (version > 2) {
			const o = i * 4, n = (turns[o]! | (turns[o + 1]! << 8) | (turns[o + 2]! << 16) | (turns[o + 3]! << 24)) >>> 0;
			for (const s of [20, 10, 0]) q.push((((n >>> s) & 511) / 511) * Math.SQRT1_2 * ((n >>> s) & 512 ? -1 : 1));
			q.splice(n >>> 30, 0, Math.sqrt(Math.max(0, 1 - q.reduce((t, x) => t + x * x, 0))));
		} else {
			for (let k = 0; k < 3; k++) q.push(turns[j + k]! / 127.5 - 1);
			q.push(Math.sqrt(Math.max(0, 1 - q.reduce((t, x) => t + x * x, 0))));
		}
		out.shape(i, long[scales[j]!]!, long[scales[j + 1]!]!, long[scales[j + 2]!]!, q[0]!, q[1]!, q[2]!, q[3]!);
		if (degree) out.harmonics!.set(more.subarray(i * terms * 3, i * terms * 3 + width), i * degree * 16);
	}
	return { ...out, antialiased: !!(file[14]! & 1) };
};

/** `.ksplat` files, as GaussianSplats3D writes them, at each of its levels of compression. */
export const ksplat: SplatReader = (file) => {
	const v = viewOf(file), u32 = (o: number): number => v.getUint32(o, true), f32 = (o: number): number => v.getFloat32(o, true), level = v.getUint16(20, true);
	if (file.length < 4096 || file[0] || !file[1] || level > 2) throw new Error('ather3d: not a KSPLAT file of version 0.1');
	const sections = Array.from({ length: u32(4) }, (_, i) => 4096 + i * 1024), degree = Math.max(0, ...sections.map((s) => v.getUint16(s + 40, true))), out = cloud(u32(16), degree), lo = f32(36) || -1.5, hi = f32(40) || 1.5;
	// Whole floats, or halves with places as shares of their bucket.
	const n = level ? 2 : 4, num = (o: number): number => (level ? half(v.getUint16(o, true)) : f32(o)), each = n * 10 + 4, bytes = [4, 2, 1][level]!;
	let base = 4096 + sections.length * 1024, i = 0;
	for (const s of sections) {
		const [count, room, bucket, buckets] = [0, 4, 8, 12].map((o) => u32(s + o)) as [number, number, number, number], store = v.getUint16(s + 20, true), range = u32(s + 24) || 32767, unit = f32(s + 16) / 2 / range, full = u32(s + 32), part = u32(s + 36), own = v.getUint16(s + 40, true), terms = TERMS[own]!, row = each + terms * 3 * bytes, data = base + part * 4 + store * buckets;
		if (data + row * room > file.length) throw new Error('ather3d: the KSPLAT file is cut short');
		for (let k = 0, b = 0, end = full ? bucket : u32(base); k < count; k++, i++) {
			while (k >= end && b < buckets - 1) (b++), (end += b < full ? bucket : u32(base + (b - full) * 4));
			const o = data + k * row;
			for (let a = 0; a < 3; a++) out.positions[i * 3 + a] = level ? (v.getUint16(o + a * 2, true) - range) * unit + f32(base + part * 4 + b * store + a * 4) : f32(o + a * 4);
			const [sx, sy, sz, qw, qx, qy, qz] = Array.from({ length: 7 }, (_, a) => num(o + (3 + a) * n)) as [number, number, number, number, number, number, number];
			out.shape(i, sx, sy, sz, qx, qy, qz, qw);
			out.colors.set(file.subarray(o + n * 10, o + each), i * 4);
			// Band by band, all of red's first in each.
			for (let d = 1; d <= own; d++) for (let a = TERMS[d - 1]!, wide = d * 2 + 1; a < TERMS[d]!; a++) for (let c = 0; c < 3; c++) {
				const at = o + each + (TERMS[d - 1]! * 3 + c * wide + a - TERMS[d - 1]!) * bytes;
				out.harmonics![i * degree * 16 + a * 3 + c] = (bytes === 1 ? lo + (file[at]! / 255) * (hi - lo) : num(at)) * 128 + 128;
			}
		}
		base = data + row * room;
	}
	return out;
};
