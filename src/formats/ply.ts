// PLY: scans, meshes and clouds of points, as text or binary.
import { SceneNode, type GeometryData } from '../core/index.ts';
import { linear, looseGeometry, makeFaces, type Layer } from './faces.ts';
import type { Model } from './load.ts';

const TYPES: Readonly<Record<string, readonly [size: number, get: 'getInt8']>> = Object.fromEntries(
	([['char int8', 1, 'getInt8'], ['uchar uint8', 1, 'getUint8'], ['short int16', 2, 'getInt16'], ['ushort uint16', 2, 'getUint16'], ['int int32', 4, 'getInt32'], ['uint uint32', 4, 'getUint32'], ['float float32', 4, 'getFloat32'], ['double float64', 8, 'getFloat64']] as const)
		.flatMap(([names, size, get]) => names.split(' ').map((name) => [name, [size, get as 'getInt8']])),
);
type Column = number[] & { ends?: number[] };

/** Reads a PLY file into geometry: a mesh, or points when it has no faces. With colors, draw it with a material that has `vertexColors: true`. */
export function parsePLY(file: ArrayBuffer | Uint8Array | string): GeometryData {
	const bytes = typeof file === 'string' ? new TextEncoder().encode(file) : file instanceof Uint8Array ? file : new Uint8Array(file);
	const [head, format] = /^ply[\s\S]*?format\s+(\w+)[\s\S]*?end_header\s*?\n/.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 65536))) ?? [];
	if (!head) throw new Error('ather3d: not a PLY file, or one cut short');
	const elements: { name: string; count: number; props: { name: string; type: string; list: string | undefined }[] }[] = [];
	for (const line of head.split('\n')) {
		const w = line.trim().split(/\s+/);
		if (w[0] === 'element') elements.push({ name: w[1]!, count: +w[2]!, props: [] });
		else if (w[0] === 'property') elements.at(-1)!.props.push(w[1] === 'list' ? { name: w[4]!, type: w[3]!, list: w[2]! } : { name: w[2]!, type: w[1]!, list: undefined });
	}
	const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), little = format !== 'binary_big_endian';
	const words = format === 'ascii' ? new TextDecoder().decode(bytes.subarray(head.length)).trim().split(/\s+/) : null;
	let at = words ? 0 : head.length;
	const next = (type: string): number => {
		if (words) return +words[at++]!;
		const [size, get] = TYPES[type]!, value = (v[get] as (o: number, l: boolean) => number)(at, little);
		at += size;
		return value;
	};
	const columns: Record<string, Record<string, Column>> = {}, colorType: Record<string, string> = {};
	for (const { name, count, props } of elements) {
		const into = props.map((p) => (((columns[name] ??= {})[p.name] = []), (colorType[p.name] ??= p.type), columns[name]![p.name]!));
		for (let i = 0; i < count; i++) props.forEach(({ type, list }, k) => {
			const to = into[k]!;
			for (let n = list ? next(list) : 1; n-- > 0; ) to.push(next(type));
			if (list) (to.ends ??= []).push(to.length);
		});
	}
	const vertex = columns['vertex'] ?? {}, count = vertex['x']?.length ?? 0;
	const pack = (...choices: string[][]): Float32Array | undefined => {
		const names = choices.find((c) => c.every((n) => vertex[n]));
		if (!names) return undefined;
		const out = new Float32Array(count * names.length);
		names.forEach((n, k) => vertex[n]!.forEach((x, i) => (out[i * names.length + k] = x)));
		return out;
	};
	const points = pack(['x', 'y', 'z']);
	if (!points) throw new Error('ather3d: the PLY file has no vertices');
	const RED = [['red', 'green', 'blue'], ['r', 'g', 'b'], ['diffuse_red', 'diffuse_green', 'diffuse_blue']], rgb = pack(...RED);
	const alpha = vertex['alpha'] ?? vertex['a'], one = (name: string): number => (/char|int8/.test(colorType[name] ?? '') ? 255 : /short|int16/.test(colorType[name] ?? '') ? 65535 : 1);
	const by = rgb && one(RED.find((c) => c.every((n) => vertex[n]))![0]!), colors = rgb && new Float32Array(count * 4).fill(1);
	if (colors) for (let i = 0; i < count; i++) {
		for (let k = 0; k < 3; k++) colors[i * 4 + k] = linear(rgb[i * 3 + k]! / by!);
		if (alpha) colors[i * 4 + 3] = alpha[i]! / one(vertex['alpha'] ? 'alpha' : 'a');
	}
	const face = columns['face'] ?? {}, strips = columns['tristrips'], corners: Column = face['vertex_indices'] ?? face['vertex_index'] ?? [];
	let sizes = corners.ends?.map((end, i) => end - (corners.ends![i - 1] ?? 0));
	if (strips) {
		// Every other triangle of a strip turns the other way; -1 starts a new one.
		sizes = undefined;
		const s = Object.values(strips)[0]!;
		for (let i = 2, odd = 0; i < s.length; i++) {
			const [a, b, c] = [s[i - 2]!, s[i - 1]!, s[i]!];
			if (a < 0 || b < 0 || c < 0) odd = 0;
			else corners.push(...(odd++ & 1 ? [b, a, c] : [a, b, c]));
		}
	}
	if (!corners.length) return looseGeometry('points', points, colors);
	const normals = pack(['nx', 'ny', 'nz']), uvs = pack(['s', 't'], ['u', 'v'], ['texture_u', 'texture_v'], ['tx', 'ty']), atlas = face['texcoord'];
	const layer = (data: Float32Array | undefined, size: number): Layer | undefined => data && { data, size };
	const uv = atlas?.length === corners.length * 2 ? { data: atlas, size: 2, at: (corner: number) => corner } : layer(uvs, 2);
	return makeFaces({ points, sizes, corners, normals: layer(normals, 3), uvs: uv ? [uv] : [], colors: layer(colors, 4) })[0]!.geometry;
}

/** PLY models, for `loadModel()`. */
export const ply = (file: Uint8Array): Model => {
	const root = new SceneNode();
	return { root, meshes: [{ node: root, geometry: parsePLY(file) }] };
};
