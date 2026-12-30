// Clouds of points: PCD, from laser scanners and depth cameras, and XYZ, a point a line.
import { SceneNode, type GeometryData } from '../core/index.ts';
import { linear, looseGeometry } from './faces.ts';
import type { Model } from './load.ts';

const textOf = (file: Uint8Array | string): string => (typeof file === 'string' ? file : new TextDecoder().decode(file));
const cloud = (geometry: GeometryData): Model => {
	const root = new SceneNode();
	return { root, meshes: [{ node: root, geometry }] };
};

/** Reads an XYZ file: `x y z` a line, or `x y z r g b` with colors to 1 or to 255. */
export function parseXYZ(file: Uint8Array | string): GeometryData {
	const at: number[] = [], rgb: number[] = [];
	for (const line of textOf(file).split('\n')) {
		const n = line.trim().split(/[\s,;]+/).map(Number);
		if (n.length < 3 || n.slice(0, 3).some(Number.isNaN)) continue;
		at.push(n[0]!, n[1]!, n[2]!);
		if (n.length >= 6) rgb.push(...n.slice(-3));
	}
	if (!at.length) throw new Error('ather3d: the XYZ file has no points');
	const one = rgb.some((c) => c > 1) ? 255 : 1;
	return looseGeometry('points', new Float32Array(at), rgb.length === at.length ? Float32Array.from({ length: (at.length / 3) * 4 }, (_, i) => (i % 4 === 3 ? 1 : linear(rgb[(i >> 2) * 3 + (i % 4)]! / one))) : undefined);
}

/** LZF, as `binary_compressed` files have it. */
const unpack = (src: Uint8Array, size: number): Uint8Array => {
	const out = new Uint8Array(size);
	for (let i = 0, o = 0; i < src.length; ) {
		const c = src[i++]!;
		if (c < 32) out.set(src.subarray(i, (i += c + 1)), o), (o += c + 1);
		else {
			let n = c >> 5;
			if (n === 7) n += src[i++]!;
			for (let from = o - ((c & 31) << 8) - src[i++]! - 1, end = o + n + 2; o < end; ) out[o++] = out[from++]!;
		}
	}
	return out;
};

/** Reads a PCD file, as text, binary or compressed: its points, with colors from `rgb` or, in gray, `intensity`. Points without a place (`nan`) are left out. */
export function parsePCD(file: ArrayBuffer | Uint8Array): GeometryData {
	let bytes = file instanceof Uint8Array ? file : new Uint8Array(file);
	const [head, kind] = /^[\s\S]*?\nDATA\s+(\w+)[^\n]*\n/i.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 65536))) ?? [];
	if (!head) throw new Error('ather3d: not a PCD file, or one cut short');
	const words = (name: string): string[] => new RegExp(`^${name}\\s+(.*)`, 'im').exec(head)?.[1]!.trim().split(/\s+/) ?? [];
	const fields = words('FIELDS'), sizes = words('SIZE').map(Number), types = words('TYPE'), counts = fields.map((_, i) => +(words('COUNT')[i] ?? 1));
	const total = +(words('POINTS')[0] ?? +words('WIDTH')[0]! * +words('HEIGHT')[0]!), packed = kind === 'binary_compressed';
	const starts: number[] = [];
	let row = 0;
	fields.forEach((_, i) => (starts.push(row), (row += (kind === 'ascii' ? 1 : sizes[i]!) * counts[i]!)));
	bytes = bytes.subarray(head.length);
	const lines = kind === 'ascii' ? textOf(bytes).trim().split('\n').map((l) => l.trim().split(/\s+/)) : null;
	if (packed) {
		const [from, to] = [0, 4].map((o) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(o, true));
		bytes = unpack(bytes.subarray(8, 8 + from!), to!);
	}
	const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), bits = new DataView(new ArrayBuffer(4));
	/** A field of a point; colors come as the 4 bytes they are, whatever type they claim. */
	const get = (name: string, point: number, raw = false): number => {
		const f = fields.indexOf(name), type = types[f] === 'F' ? 'Float' : types[f] === 'I' ? 'Int' : 'Uint';
		if (lines) {
			const x = +lines[point]![starts[f]!]!;
			return raw && type === 'Float' ? (bits.setFloat32(0, x), bits.getUint32(0)) : x;
		}
		// Compressed files keep each field's values together.
		const o = packed ? starts[f]! * total + point * sizes[f]! * counts[f]! : point * row + starts[f]!;
		return (v[`get${raw ? 'Uint' : type}${sizes[f]! * 8}` as 'getFloat32'])(o, true);
	};
	const at: number[] = [], paint: number[] = [], tint = ['rgb', 'rgba'].find((n) => fields.includes(n)), gray = fields.includes('intensity');
	let top = 0;
	for (let i = 0; i < (lines ? Math.min(total, lines.length) : total); i++) {
		const p = ['x', 'y', 'z'].map((n) => get(n, i));
		if (p.some(Number.isNaN)) continue;
		at.push(...p);
		if (tint) {
			const c = get(tint, i, true);
			paint.push(...[16, 8, 0].map((s) => linear(((c >> s) & 255) / 255)), 1);
		} else if (gray) {
			const c = get('intensity', i);
			top = Math.max(top, c);
			paint.push(c, c, c, 1);
		}
	}
	// Scanners don't agree on how bright is bright: the brightest point is white, unless it is dimmer than 1.
	if (gray && !tint && top > 1) for (let i = 0; i < paint.length; i++) if (i % 4 < 3) paint[i]! /= top;
	return looseGeometry('points', new Float32Array(at), paint.length ? new Float32Array(paint) : undefined);
}

/** PCD clouds of points, for `loadModel()`. */
export const pcd = (file: Uint8Array): Model => cloud(parsePCD(file));
/** XYZ clouds of points, for `loadModel()`. */
export const xyz = (file: Uint8Array): Model => cloud(parseXYZ(file));
