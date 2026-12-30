// Volumes (.nrrd, .nhdr): numbers for every place in a block, as scanners and simulations make them.
import { SceneNode, type GeometryData, type TextureData } from '../core/index.ts';
import { computeAABBFromPositions } from '../math/index.ts';
import type { ModelReader } from './load.ts';
import { place } from './pose.ts';
import { inflate } from './zip.ts';

export interface Volume {
	/** X first, then Y, then Z. */
	readonly data: ArrayLike<number>;
	readonly size: readonly [x: number, y: number, z: number];
	/** Where the first number is, and how far it is to the next along each axis, columns first. */
	readonly matrix: Float32Array;
	readonly range: readonly [least: number, most: number];
	/** What else the file says, by name. */
	readonly fields: ReadonlyMap<string, string>;
}
const TYPES: readonly (readonly [RegExp, new (b: ArrayBuffer) => ArrayLike<number> & { readonly BYTES_PER_ELEMENT: number }])[] = [
	[/^(u?char|unsigned char|uint8(_t)?)$/, Uint8Array], [/^(signed char|int8(_t)?)$/, Int8Array], [/^(short|short int|signed short( int)?|int16(_t)?)$/, Int16Array], [/^(ushort|unsigned short( int)?|uint16(_t)?)$/, Uint16Array],
	[/^(int|signed int|int32(_t)?)$/, Int32Array], [/^(uint|unsigned int|uint32(_t)?)$/, Uint32Array], [/^float$/, Float32Array], [/^double$/, Float64Array],
];

/** Reads a volume. `read` fetches the numbers when they are in a file of their own. */
export async function parseNRRD(file: Uint8Array, read?: (uri: string) => Promise<Uint8Array>): Promise<Volume> {
	const fields = new Map<string, string>(), latin = new TextDecoder('latin1');
	if (latin.decode(file.subarray(0, 4)) !== 'NRRD') throw new Error('ather3d: not an NRRD file');
	let at = 0;
	for (; at < file.length; ) {
		let to = file.indexOf(10, at);
		if (to < 0) to = file.length;
		const line = latin.decode(file.subarray(at, to)).trim(), m = /^([^:#]+):=?\s*(.*)$/.exec(line);
		at = to + 1;
		if (!line) break;
		if (m) fields.set(m[1]!.trim().toLowerCase(), m[2]!);
	}
	const words = (name: string): string[] => fields.get(name)?.match(/\S+/g) ?? [], kind = TYPES.find(([name]) => name.test(fields.get('type') ?? '')), sizes = words('sizes').map(Number);
	if (!kind || !sizes.length) throw new Error(`ather3d: NRRD values of the type "${fields.get('type')}" can't be read`);
	const apart = fields.get('data file') ?? fields.get('datafile'), encoding = (fields.get('encoding') ?? 'raw').toLowerCase();
	if (apart && (!read || /^LIST|%/.test(apart))) throw new Error('ather3d: this NRRD file keeps its numbers in other files that can\'t be read');
	let bytes: Uint8Array = apart ? await read!(apart) : file.subarray(at);
	for (let n = +(fields.get('line skip') ?? fields.get('lineskip') ?? 0); n > 0; n--) bytes = bytes.subarray(bytes.indexOf(10) + 1);
	const zipped = /^gz/.test(encoding), [, Type] = kind, each = new Type(new ArrayBuffer(8)).BYTES_PER_ELEMENT, count = sizes.reduce((a, b) => a * b, 1);
	if (/^bz/.test(encoding)) bytes = (await import('./bunzip.ts')).bunzip(bytes);
	if (zipped) bytes = await inflate(bytes, 'gzip');
	const skip = +(fields.get('byte skip') ?? fields.get('byteskip') ?? 0);
	let all: ArrayLike<number>;
	if (/^(txt|text|ascii)$/.test(encoding)) all = Float64Array.from(latin.decode(bytes).match(/[^\s,]+/g) ?? [], Number);
	else {
		if (encoding === 'hex') bytes = Uint8Array.from(latin.decode(bytes).match(/[\da-f]{2}/gi) ?? [], (h) => parseInt(h, 16));
		// Fewer than none: the numbers are what comes last.
		bytes = bytes.slice(skip < 0 ? bytes.length - count * each : skip).slice(0, count * each);
		if (bytes.length < count * each) throw new Error('ather3d: this NRRD file ends before its numbers do');
		if (each > 1 && fields.get('endian') === 'big') for (let i = 0; i < bytes.length; i += each) bytes.subarray(i, i + each).reverse();
		all = new Type(bytes.buffer as ArrayBuffer);
	}
	// Axes that aren't places, as colors aren't: the first number along them.
	const ways = (fields.get('space directions') ?? '').match(/none|\([^)]*\)/g)?.map((v) => v.match(/-?[\d.]+(e[-+]?\d+)?/gi)?.map(Number)), kinds = words('kinds'), placed = sizes.map((_, i) => i).filter((i) => (ways ? ways[i] : !/^(vector|list|color|RGB|\d*D?-?(sym|matrix)|complex)/i.test(kinds[i] ?? ''))), axes = placed.length ? placed.slice(0, 3) : [0], steps = sizes.map((_, i) => sizes.slice(0, i).reduce((a, b) => a * b, 1));
	const size = [0, 1, 2].map((k) => (axes[k] === undefined ? 1 : sizes[axes[k]!]!)) as [number, number, number];
	let data = all;
	if (axes.some((a, i) => a !== i) || sizes.length > 3) {
		const picked = new Float32Array(size[0] * size[1] * size[2]);
		for (let z = 0, o = 0; z < size[2]; z++) for (let y = 0; y < size[1]; y++) for (let x = 0; x < size[0]; x++) picked[o++] = all[x * steps[axes[0]!]! + y * (steps[axes[1]!] ?? 0) + z * (steps[axes[2]!] ?? 0)]!;
		data = picked;
	}
	const matrix = new Float32Array(16), space = (fields.get('space') ?? '').toLowerCase(), sign = [/^l/.test(space) ? -1 : 1, /posterior|^[lr]p[si]/.test(space) ? -1 : 1, /inferior|^[lr][ap]i/.test(space) ? -1 : 1], gaps = words('spacings').map(Number), origin = fields.get('space origin')?.match(/-?[\d.]+(e[-+]?\d+)?/gi)?.map(Number) ?? [];
	// To the right, ahead and up, wherever the file counts from.
	for (let k = 0; k < 3; k++) { for (let i = 0; i < 3; i++) matrix[k * 4 + i] = (ways?.[axes[k]!]?.[i] ?? (i === k ? Math.abs(gaps[axes[k]!]!) || 1 : 0)) * sign[i]!; matrix[12 + k] = (origin[k] ?? 0) * sign[k]!; }
	matrix[15] = 1;
	let least = Infinity, most = -Infinity;
	for (let i = 0; i < data.length; i++) { const v = data[i]!; if (v < least) least = v; if (v > most) most = v; }
	return { data, size, matrix, range: [least, most], fields };
}

/** The surface where a volume passes `level` (default: what parts it best into thin and dense), as a mesh in steps of the volume; `every` skips numbers, for fewer triangles. */
export function volumeSurface({ data, size: [w, h, d], range }: Volume, level = divide(data, range), every = 1): GeometryData {
	const n = [Math.floor((w - 1) / every) + 1, Math.floor((h - 1) / every) + 1, Math.floor((d - 1) / every) + 1] as const;
	// One more all around, of nothing, so that what the edge cuts is closed.
	const [W, H, D] = [n[0] + 2, n[1] + 2, n[2] + 2], none = Math.min(range[0], level - 1e-6 * (range[1] - range[0] || 1)), value = (x: number, y: number, z: number): number => (x < 1 || y < 1 || z < 1 || x > n[0] || y > n[1] || z > n[2] ? none : data[((z - 1) * h * every + (y - 1) * every) * w + (x - 1) * every]!);
	const positions: number[] = [], normals: number[] = [], indices: number[] = [], corner = new Float64Array(8);
	/** The vertex in each box of 8 numbers: of this layer, and the one before. */
	let now = new Int32Array(W * H), last = new Int32Array(W * H);
	for (let z = 0; z < D - 1; z++) {
		[now, last] = [last, now];
		for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
			let mask = 0;
			for (let i = 0; i < 8; i++) if ((corner[i] = value(x + (i & 1), y + ((i >> 1) & 1), z + (i >> 2)) - level) > 0) mask |= 1 << i;
			if (!mask || mask === 255) continue;
			// Where the surface crosses the box's edges, on the average.
			let px = 0, py = 0, pz = 0, crossings = 0;
			for (let i = 0; i < 8; i++) for (let k = 1; k < 8; k <<= 1) if (!(i & k) && ((mask >> i) & 1) !== ((mask >> (i | k)) & 1)) { const t = corner[i]! / (corner[i]! - corner[i | k]!); (px += (i & 1) + (k === 1 ? t : 0)), (py += ((i >> 1) & 1) + (k === 2 ? t : 0)), (pz += (i >> 2) + (k === 4 ? t : 0)), crossings++; }
			const id = positions.length / 3, [a, b, c] = [px / crossings, py / crossings, pz / crossings], mix = (k: number, u: number, v: number): number => { const [p, q] = k === 1 ? [2, 4] : k === 2 ? [1, 4] : [1, 2]; let sum = 0; for (let i = 0; i < 4; i++) { const o = (i & 1 ? p : 0) + (i & 2 ? q : 0); sum += (corner[o]! - corner[o + k]!) * (i & 1 ? u : 1 - u) * (i & 2 ? v : 1 - v); } return sum; };
			const normal = [mix(1, b, c), mix(2, a, c), mix(4, a, b)], long = Math.hypot(...normal) || 1;
			positions.push((x + a - 1) * every, (y + b - 1) * every, (z + c - 1) * every), normals.push(...normal.map((v) => v / long));
			now[y * W + x] = id;
			// Around each edge that is crossed, the four boxes that share it.
			const quad = (p: number, q: number, r: number, turned: boolean): void => void (turned ? indices.push(id, q, p, id, r, q) : indices.push(id, p, q, id, q, r));
			const first = !!(mask & 1);
			if (first !== !!(mask & 2) && y && z) quad(now[(y - 1) * W + x]!, last[(y - 1) * W + x]!, last[y * W + x]!, !first);
			if (first !== !!(mask & 4) && x && z) quad(last[y * W + x]!, last[y * W + x - 1]!, now[y * W + x - 1]!, !first);
			if (first !== !!(mask & 16) && x && y) quad(now[y * W + x - 1]!, now[(y - 1) * W + x - 1]!, now[(y - 1) * W + x]!, !first);
		}
	}
	const points = new Float32Array(positions);
	return { positions: points, normals: new Float32Array(normals), indices: new Uint32Array(indices), bounds: computeAABBFromPositions(points) };
}
/** The value that parts a volume best in two (Otsu's method). */
const divide = (data: ArrayLike<number>, [least, most]: readonly [number, number]): number => {
	const bins = new Float64Array(256), scale = 255 / (most - least || 1);
	for (let i = 0; i < data.length; i++) bins[Math.floor((data[i]! - least) * scale)]!++;
	let sum = 0, low = 0, below = 0, best = 0, at = 127;
	bins.forEach((c, i) => (sum += c * i));
	bins.forEach((c, i) => { (low += c), (below += c * i); const high = data.length - low, gap = low && high ? below / low - (sum - below) / high : 0, score = low * high * gap * gap; if (score > best) (best = score), (at = i); });
	return least + (at + 1) / scale;
};

/** One layer of a volume as a picture in grays, `window` (default: all there is) being from black to white. */
export function volumeSlice({ data, size, range }: Volume, axis: 'x' | 'y' | 'z', index: number, window: readonly [number, number] = range): TextureData {
	const k = 'xyz'.indexOf(axis), [a, b] = [[1, 2], [0, 2], [0, 1]][k] as [number, number], steps = [1, size[0], size[0] * size[1]], [w, h] = [size[a]!, size[b]!], out = new Uint8Array(w * h * 4), from = Math.max(0, Math.min(size[k]! - 1, Math.round(index))) * steps[k]!;
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
		const o = (y * w + x) * 4, v = ((data[from + x * steps[a]! + y * steps[b]!]! - window[0]) / (window[1] - window[0] || 1)) * 255;
		out[o] = out[o + 1] = out[o + 2] = v < 0 ? 0 : v > 255 ? 255 : v;
		out[o + 3] = 255;
	}
	return { width: w, height: h, format: 'rgba8unorm-srgb', data: out };
}

/** NRRD volumes (`.nrrd`, `.nhdr`), for `loadModel()`: the surface of what is dense in them, in the file's own places. For another level, or for layers, take `parseNRRD()` with `volumeSurface()` or `volumeSlice()`. */
export const nrrd: ModelReader = async (file, { read }) => {
	const volume = await parseNRRD(file, read), root = new SceneNode(), node = place(new SceneNode({ name: volume.fields.get('content') ?? 'volume' }), volume.matrix), most = Math.max(...volume.size);
	root.add(node);
	return { root, meshes: [{ node, geometry: volumeSurface(volume, undefined, Math.ceil(most / 256)), material: { name: 'volume', data: { baseColor: [0.85, 0.8, 0.72, 1], roughness: 0.6, doubleSided: true } } }], up: 'z', meters: 0.001 };
};
