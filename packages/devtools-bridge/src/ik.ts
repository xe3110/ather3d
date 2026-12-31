// Limbs that reach and heads that turn: loaded when an agent first asks.
import type { SceneNode } from 'ather3d/core';
import { aimAt, createIK } from 'ather3d/ik';
import type { PoseT, QueryResults, SceneQuery } from './protocol.ts';

type Ask<K> = Extract<SceneQuery, { kind: K }>;

/** Runs `bend`, and tells how `nodes` were turned by it. They are put back. */
function posed<T>(nodes: readonly SceneNode[], idOf: (n: SceneNode) => string, bend: () => T): { poses: PoseT[]; result: T } {
	const was = nodes.map((n) => [...n.quaternion] as PoseT['quaternion']);
	try {
		const result = bend();
		return { result, poses: nodes.map((n) => ({ id: idOf(n), position: [...n.position], quaternion: n.quaternion.map((v) => Math.round(v * 1e6) / 1e6) as unknown as PoseT['quaternion'] })) };
	} finally {
		nodes.forEach((n, i) => n.setQuaternion(...was[i]!));
	}
}

export function reach(node: SceneNode, { target, bones, pole }: Ask<'reach'>, idOf: (n: SceneNode) => string): QueryResults['reach'] {
	const ik = createIK(node, { ...(bones ? { bones } : {}), ...(pole ? { pole } : {}) }), { poses, result } = posed(ik.bones, idOf, () => ik.solve(target));
	return { poses, off: Math.round(result * 1e6) / 1e6 };
}
export const aim = (node: SceneNode, { target, axis, max }: Ask<'aim'>, idOf: (n: SceneNode) => string): QueryResults['aim'] => ({
	poses: posed([node], idOf, () => aimAt(node, target, { ...(axis ? { axis } : {}), ...(max !== undefined ? { max } : {}) })).poses,
});
