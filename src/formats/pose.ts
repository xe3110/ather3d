// Moves that files tell by matrices, as nodes and clips have them; and which bones a vertex follows.
import type { AnimationClip, KeyframeTrack } from '../animation/index.ts';
import type { SceneNode } from '../core/index.ts';
import { createMat4, decomposeTRS, type Mat4, type Quat, type Vec3 } from '../math/index.ts';

/** @internal Puts a node where a matrix (columns first) says. */
export const place = (node: SceneNode, matrix: ArrayLike<number>): SceneNode => {
	const p: Vec3 = [0, 0, 0], q: Quat = [0, 0, 0, 1], s: Vec3 = [1, 1, 1];
	decomposeTRS(matrix as Mat4, p, q, s);
	return node.setPosition(...p).setQuaternion(...q).setScale(...s);
};

/** @internal Tracks of a node that is at `matrixAt(t)` at each time, but for what never changes and is so already. */
export const bake = (target: SceneNode, times: ArrayLike<number>, matrixAt: (time: number) => ArrayLike<number>): KeyframeTrack[] => {
	const count = times.length, when = new Float32Array(times), p = new Float32Array(count * 3), q = new Float32Array(count * 4), s = new Float32Array(count * 3);
	const a: Vec3 = [0, 0, 0], b: Quat = [0, 0, 0, 1], c: Vec3 = [1, 1, 1];
	for (let i = 0; i < count; i++) {
		decomposeTRS(matrixAt(times[i]!) as Mat4, a, b, c);
		p.set(a, i * 3), q.set(b, i * 4), s.set(c, i * 3);
	}
	return ([['translation', p, target.position], ['rotation', q, target.quaternion], ['scale', s, target.scale]] as const)
		.filter(([, values, rest]) => values.some((v, i) => Math.abs(v - rest[i % rest.length]!) > 1e-5 * Math.max(1, Math.abs(v))))
		.map(([path, values, rest]) => {
			// One key does for what stays put, though not where it rests.
			const n = rest.length, still = values.every((v, i) => v === values[i % n]);
			return { target, path, times: still ? when.slice(0, 1) : when, values: still ? values.slice(0, n) : values, interpolation: 'LINEAR' };
		});
};

/** @internal */
export const clipOf = (name: string, tracks: readonly KeyframeTrack[]): AnimationClip[] =>
	tracks.length ? [{ name, tracks, duration: tracks.reduce((end, { times }) => Math.max(end, times.at(-1) ?? 0), 0) }] : [];

/** @internal Each vertex's joints and how much it follows them, from pairs for each point: up to 8 of them, the strongest first. One that follows none follows `loose`. */
export const follow = (from: Uint32Array, pairs: readonly (readonly (readonly [joint: number, weight: number])[] | undefined)[], loose = 0): { joints: Uint16Array; weights: Float32Array } => {
	const best = pairs.map((list) => [...(list ?? [])].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]).slice(0, 8)), n = best.some((list) => list.length > 4) ? 8 : 4;
	const joints = new Uint16Array(from.length * n), weights = new Float32Array(from.length * n);
	from.forEach((point, v) => {
		const list = best[point] ?? [], sum = list.reduce((total, [, w]) => total + w, 0);
		if (!sum) (joints[v * n] = loose), (weights[v * n] = 1);
		list.forEach(([joint, w], k) => ((joints[v * n + k] = joint), (weights[v * n + k] = w / sum)));
	});
	return { joints, weights };
};

/** @internal A turn of so many degrees around X (0), Y (1) or Z (2). */
export const turnAxis = (axis: number, degrees: number): Mat4 => {
	const m = createMat4(), s = Math.sin((degrees * Math.PI) / 180), c = Math.cos((degrees * Math.PI) / 180), a = (axis + 1) % 3, b = (axis + 2) % 3;
	m[a * 5] = m[b * 5] = c;
	m[a * 4 + b] = s;
	m[b * 4 + a] = -s;
	return m;
};

/** @internal All those times in order, and enough between them for curves and turns to keep their way. */
export const fill = (times: readonly number[]): number[] => {
	const keys = [...new Set(times)].sort((a, b) => a - b);
	return keys.flatMap((t, i) => {
		const from = keys[i - 1] ?? t, n = Math.max(1, Math.round((t - from) * 30));
		return Array.from({ length: n }, (_, k) => (k === n - 1 ? t : from + ((t - from) * (k + 1)) / n));
	});
};
