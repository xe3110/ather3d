// OFF: the simplest of meshes, which geometry tools and collections of shapes have.
import { SceneNode } from '../core/index.ts';
import { looseGeometry, makeFaces } from './faces.ts';
import type { Model } from './load.ts';

/** OFF files, for `loadModel()`, with the colors of their points or faces. */
export const off = (file: Uint8Array): Model => {
	const lines = new TextDecoder().decode(file).split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean), [, kind = ''] = /^(\w*?)OFF/.exec(lines[0] ?? '') ?? [undefined, undefined];
	if (kind === undefined || !/OFF/.test(lines[0] ?? '') || /BINARY/.test(lines[0]!)) throw new Error('ather3d: not an OFF file of text');
	const head = lines.shift()!.replace(/^\w*OFF/, '').trim() || lines.shift()!, [count = 0, faces = 0] = head.split(/\s+/).map(Number), row = (i: number): number[] => lines[i]!.split(/\s+/).map(Number);
	const points: number[] = [], normals: number[] = [], colors: number[] = [], corners: number[] = [], sizes: number[] = [], paint: number[] = [];
	const color = (c: number[]): number[] => { const by = c.some((x) => x > 1) ? 255 : 1; return [0, 1, 2, 3].map((k) => (c[k] ?? by) / by).map((x, k) => (k < 3 ? x ** 2.2 : x)); };
	for (let i = 0; i < count; i++) {
		const n = row(i), rest = n.slice(/N/.test(kind) ? 6 : 3);
		points.push(n[0]!, n[1]!, n[2]!);
		if (/N/.test(kind)) normals.push(n[3]!, n[4]!, n[5]!);
		if (/C/.test(kind) || rest.length === 3 || rest.length === 4) colors.push(...color(rest));
	}
	for (let i = 0; i < faces; i++) {
		const [n = 0, ...rest] = row(count + i);
		sizes.push(n), corners.push(...rest.slice(0, n)), paint.push(...(rest.length > n + 2 ? color(rest.slice(n)) : [1, 1, 1, 1]));
	}
	const root = new SceneNode(), byFace = !colors.length && paint.some((x) => x !== 1);
	return { root, meshes: [{ node: root, geometry: faces ? makeFaces({ points, corners, sizes, normals: normals.length ? { data: normals, size: 3 } : undefined, colors: byFace ? { data: paint, size: 4, at: (_, __, face) => face } : colors.length ? { data: colors, size: 4 } : undefined })[0]!.geometry : looseGeometry('points', new Float32Array(points), colors.length ? new Float32Array(colors) : undefined) }] };
};
