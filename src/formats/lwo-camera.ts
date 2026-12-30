// Pictures that LightWave throws onto things from the camera. Loaded on demand; imports nothing.
import type { GeometryData, SceneNode } from '../core/index.ts';

/** @internal A camera, and how wide its view is for its height. */
export interface Thrower { readonly node: SceneNode; readonly aspect: number }

/** @internal The same faces, with UVs that make a picture fill the camera's view. `move`: from their own space to the scene. */
export function throwUVs(g: GeometryData, { node, aspect }: Thrower, move: readonly number[]): GeometryData {
	let top = node;
	while (top.parent) top = top.parent;
	top.updateWorldMatrices();
	const a = node.attachment, m = node.worldMatrix;
	if (a?.kind !== 'camera') throw new Error('ather3d: the camera to throw pictures from is a node without one');
	const o = a.ortho, box = o && 'left' in o ? o : undefined, zoom = box?.zoom ?? 1, high = !o ? Math.tan(a.fovRad / 2) : 'halfHeight' in o ? o.halfHeight : (o.top - o.bottom) / 2 / zoom, wide = box ? (box.right - box.left) / 2 / zoom : high * aspect, [cx, cy] = box ? [(box.left + box.right) / 2, (box.top + box.bottom) / 2] : [0, 0];
	/** Where in the view a point is, and how far away. */
	const see = (x: number, y: number, z: number): [number, number, number] => {
		const [r, u, b] = [0, 4, 8].map((c) => { const [i, j, k] = [m[c]!, m[c + 1]!, m[c + 2]!]; return ((x + move[0]! - m[12]!) * i + (y + move[1]! - m[13]!) * j + (z + move[2]! - m[14]!) * k) / Math.hypot(i, j, k); }) as [number, number, number], far = o ? 1 : -b, by = Math.max(far, 1e-6);
		return [((r - cx) / by / wide + 1) / 2, (1 - (u - cy) / by / high) / 2, far];
	};
	const lists = { positions: 3, normals: 3, colors: 4 } as const, keys = (Object.keys(lists) as (keyof typeof lists)[]).filter((k) => g[k]), data = Object.fromEntries(keys.map((k) => [k, Array.from(g[k]!)])) as Record<keyof typeof lists, number[]>, seen = Array.from({ length: g.positions.length / 3 }, (_, i) => see(g.positions[i * 3]!, g.positions[i * 3 + 1]!, g.positions[i * 3 + 2]!));
	// Pictures get smaller with distance, but run evenly within a face: those where that shows are divided.
	const middles = new Map<string, number>(), middle = (i: number, j: number): number => {
		const key = i < j ? `${i} ${j}` : `${j} ${i}`, known = middles.get(key);
		if (known !== undefined) return known;
		const [p, q] = [seen[i]!, seen[j]!], off = p[2] > 0 && q[2] > 0 ? (Math.hypot(p[0] - q[0], p[1] - q[1]) * Math.abs(p[2] - q[2])) / (p[2] + q[2]) / 2 : 0;
		let id = -1;
		if (off > 1e-3 && seen.length < 1e6) {
			id = seen.length;
			for (const k of keys) { const n = lists[k], l = data[k]; for (let c = 0; c < n; c++) l.push((l[i * n + c]! + l[j * n + c]!) / 2); }
			const x = data.normals.slice(-3), long = Math.hypot(...x) || 1;
			x.forEach((v, c) => (data.normals[id * 3 + c] = v / long));
			seen.push(see(...(data.positions.slice(-3) as [number, number, number])));
		}
		middles.set(key, id);
		return id;
	};
	const indices: number[] = [], todo: [number, number, number][] = [];
	for (let i = 0; i < g.indices.length; i += 3) todo.push([g.indices[i]!, g.indices[i + 1]!, g.indices[i + 2]!]);
	for (let t = todo.pop(); t; t = todo.pop()) {
		const cut = [middle(t[0], t[1]), middle(t[1], t[2]), middle(t[2], t[0])], n = cut.filter((x) => x >= 0).length, turn = n === 2 ? cut.findIndex((x) => x < 0) + 1 : cut.findIndex((x) => x >= 0), [a, b, c] = [0, 1, 2].map((k) => t[(k + turn) % 3]!) as [number, number, number], [p, q, r] = [0, 1, 2].map((k) => cut[(k + turn) % 3]!) as [number, number, number];
		if (!n) indices.push(...t);
		else if (n === 1) todo.push([a, p, c], [p, b, c]);
		else if (n === 2) todo.push([p, b, q], [a, p, q], [a, q, c]);
		else todo.push([a, p, r], [p, b, q], [r, q, c], [p, q, r]);
	}
	return { ...g, ...Object.fromEntries(keys.map((k) => [k, new Float32Array(data[k])])), uvs: new Float32Array(seen.flatMap(([u, v]) => [u, v])), indices: seen.length > 65535 ? new Uint32Array(indices) : new Uint16Array(indices) };
}
