// Puts a node where a body is, whatever it hangs under.
import type { SceneNode } from '../core/index.ts';
import { decomposeTRS, invertMat4, type Mat4, type Quat, type Vec3 } from '../math/index.ts';

/** @internal */
export const quatTimes = (a: ArrayLike<number>, b: ArrayLike<number>): Quat => [
	a[3]! * b[0]! + a[0]! * b[3]! + a[1]! * b[2]! - a[2]! * b[1]!,
	a[3]! * b[1]! - a[0]! * b[2]! + a[1]! * b[3]! + a[2]! * b[0]!,
	a[3]! * b[2]! + a[0]! * b[1]! - a[1]! * b[0]! + a[2]! * b[3]!,
	a[3]! * b[3]! - a[0]! * b[0]! - a[1]! * b[1]! - a[2]! * b[2]!,
];
/** @internal `p` and `q`: in the world. */
export function settle(node: SceneNode, p: Vec3, q: Quat): void {
	const parent = node.parent;
	if (parent?.parent || parent?.worldMatrix.some((v, i) => v !== +!(i % 5))) {
		const inv = new Float32Array(16) as Mat4, at: Vec3 = [0, 0, 0], pq: Quat = [0, 0, 0, 1];
		invertMat4(inv, parent.worldMatrix);
		decomposeTRS(parent.worldMatrix, at, pq, [1, 1, 1]);
		p = [0, 1, 2].map((k) => inv[k]! * p[0] + inv[4 + k]! * p[1] + inv[8 + k]! * p[2] + inv[12 + k]!) as Vec3;
		q = quatTimes([-pq[0], -pq[1], -pq[2], pq[3]], q);
	}
	node.setPosition(p[0], p[1], p[2]).setQuaternion(q[0], q[1], q[2], q[3]);
}
/** @internal A turn (by columns) of `v`, or of the point at `i` in it. */
export const times = (m: ArrayLike<number>, v: ArrayLike<number>, i = 0): Vec3 => [m[0]! * v[i]! + m[3]! * v[i + 1]! + m[6]! * v[i + 2]!, m[1]! * v[i]! + m[4]! * v[i + 1]! + m[7]! * v[i + 2]!, m[2]! * v[i]! + m[5]! * v[i + 1]! + m[8]! * v[i + 2]!];
/** @internal And back. */
export const back = (m: ArrayLike<number>, v: ArrayLike<number>): Vec3 => [m[0]! * v[0]! + m[1]! * v[1]! + m[2]! * v[2]!, m[3]! * v[0]! + m[4]! * v[1]! + m[5]! * v[2]!, m[6]! * v[0]! + m[7]! * v[1]! + m[8]! * v[2]!];
