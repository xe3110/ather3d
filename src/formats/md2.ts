// MD2: Quake II's characters, as shapes to blend between.
import type { AnimationClip } from '../animation/index.ts';
import { SceneNode } from '../core/index.ts';
import { creased } from './creases.ts';
import { makeFaces } from './faces.ts';
import type { ModelReader } from './load.ts';

/** MD2 models, for `loadModel()`, with a clip for each of their moves (`stand`, `run`, …). Give the skin as `material`: the file only names one, in a form browsers don't read. */
export const md2: ModelReader = (file) => {
	const v = new DataView(file.buffer, file.byteOffset, file.byteLength), i32 = (i: number): number => v.getInt32(i * 4, true);
	if (v.byteLength < 68 || i32(0) !== 844121161) throw new Error('ather3d: not an MD2 file');
	const [w, h, stride] = [i32(2), i32(3), i32(4)], [count, , faces] = [i32(6), 0, i32(8)], [uvAt, faceAt, frameAt] = [i32(12), i32(13), i32(14)];
	const frames = Array.from({ length: i32(10) }, (_, f) => {
		const at = frameAt + f * stride, f32 = (i: number): number => v.getFloat32(at + i * 4, true);
		// Z is up there, and it faces +X.
		return { name: new TextDecoder('latin1').decode(file.subarray(at + 24, at + 40)).split('\0')[0]!, points: Float32Array.from({ length: count * 3 }, (_, i) => { const k = [1, 2, 0][i % 3]!; return file[at + 40 + Math.floor(i / 3) * 4 + k]! * f32(k) + f32(3 + k); }) };
	});
	const u16 = (f: number, k: number): number => v.getUint16(faceAt + f * 12 + k * 2, true), corners = Array.from({ length: faces * 3 }, (_, c) => u16(Math.floor(c / 3), 2 - (c % 3))), places = corners.map((_, c) => u16(Math.floor(c / 3), 5 - (c % 3))), sizes = new Uint8Array(faces).fill(3);
	const uvs = Array.from({ length: i32(7) * 2 }, (_, i) => { const x = v.getInt16(uvAt + i * 2, true); return i & 1 ? 1 - x / h : x / w; });
	const smooth = (points: Float32Array): Float32Array => {
		const { data } = creased(points, corners, sizes, Math.PI), out = new Float32Array(count * 3);
		corners.forEach((p, c) => { const n = Math.hypot(data[c * 3]!, data[c * 3 + 1]!, data[c * 3 + 2]!) || 1; for (let k = 0; k < 3; k++) out[p * 3 + k] = data[c * 3 + k]! / n; });
		return out;
	};
	const first = frames[0]!, start = smooth(first.points), root = new SceneNode();
	const { geometry, from } = makeFaces({ points: first.points, corners, normals: { data: start, size: 3 }, uvs: [{ data: uvs, size: 2, at: (c) => places[c]! }] })[0]!;
	const less = (a: Float32Array, b: Float32Array): Float32Array => Float32Array.from({ length: from.length * 3 }, (_, i) => { const at = from[Math.floor(i / 3)]! * 3 + (i % 3); return a[at]! - b[at]!; });
	const morphTargets = frames.map(({ name, points }) => ({ name, positions: less(points, first.points), normals: less(smooth(points), start) }));
	const moves = new Map<string, number[]>();
	frames.forEach(({ name }, i) => { const move = name.replace(/_?\d+$/, '') || name; moves.set(move, [...(moves.get(move) ?? []), i]); });
	// 10 frames a second, and round again to the first.
	const animations = [...moves].map(([name, all]): AnimationClip => ({ name, duration: all.length / 10, tracks: [{ target: root, path: 'weights', interpolation: 'LINEAR', times: Float32Array.from({ length: all.length + 1 }, (_, i) => i / 10), values: Float32Array.from([...all, all[0]!].flatMap((f) => frames.map((_, i) => +(i === f)))) }] }));
	return { root, meshes: [{ node: root, geometry: { ...geometry, morphTargets }, morphWeights: new Float32Array(frames.length) }], animations };
};
