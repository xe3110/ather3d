// Inverse kinematics: bends a chain of nodes so that its end reaches a point. It only turns nodes, so it goes on top of
// any clip: call it after the mixer's update and before rendering.
import type { SceneNode } from '../core/index.ts';
import { quatFromAxisAngle, quatFromRotationMatrix, type Quat, type Vec3 } from '../math/index.ts';

/** What a joint can do, in its own space. */
export interface JointLimit {
	/** A hinge: it turns about this axis only, as a knee does. */
	readonly axis?: Readonly<Vec3>;
	/** How far it turns from its rest pose, in radians: a hinge from `min` to `max`, any other joint up to `max` whichever way. */
	readonly min?: number;
	readonly max?: number;
	/** Its rest pose (default: how it was turned when `createIK()` was called). */
	readonly rest?: Readonly<Quat>;
}

export interface IKOptions {
	/** How many nodes bend: the end's parent, its parent, and so on (default 2: an arm or a leg). */
	readonly bones?: number;
	/** Which way the chain's middle points: a knee forward, an elbow back. A point in the world. */
	readonly pole?: Readonly<Vec3>;
	/** What each bending node can do, from the one next to the end up. */
	readonly limits?: readonly (JointLimit | undefined)[];
	/** Rounds at most (default 20). */
	readonly iterations?: number;
	/** Near enough, in world units (default 0.001). */
	readonly tolerance?: number;
}

export interface IK {
	/** From the one next to the end up to the root of the chain. */
	readonly bones: readonly SceneNode[];
	/** Follow it: change it between calls. */
	pole: Readonly<Vec3> | undefined;
	/**
	 * Bends the chain so that its end is at `target` (in the world), or as near as it reaches. `weight` (0 to 1) goes only a
	 * part of the way there, from the pose it finds. Returns how far the end is still off.
	 */
	solve(target: Readonly<Vec3>, weight?: number): number;
}

const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: Readonly<Vec3>): Vec3 => {
	const l = Math.hypot(...v);
	return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
};
const times = (a: Readonly<Quat>, b: Readonly<Quat>): Quat => [
	a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
	a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
	a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
	a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const back = (q: Readonly<Quat>): Quat => [-q[0], -q[1], -q[2], q[3]];
const turned = (q: Readonly<Quat>, v: Readonly<Vec3>): Vec3 => {
	const u: Vec3 = [q[0], q[1], q[2]], t = cross(u, v).map((x) => x * 2) as Vec3, c = cross(u, t);
	return [v[0] + q[3] * t[0] + c[0], v[1] + q[3] * t[1] + c[1], v[2] + q[3] * t[2] + c[2]];
};
/** The shortest turn that brings direction `a` to `b`. */
const between = (a: Readonly<Vec3>, b: Readonly<Vec3>): Quat => {
	const w = 1 + dot(a, b);
	if (w < 1e-9) return [...unit(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), 0];
	const c = cross(a, b), l = Math.hypot(...c, w);
	return [c[0] / l, c[1] / l, c[2] / l, w / l];
};
const mix = (a: Readonly<Quat>, b: Readonly<Quat>, t: number): Quat => {
	const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -t : t, q = a.map((x, k) => x * (1 - t) + b[k]! * s) as Quat, l = Math.hypot(...q) || 1;
	return q.map((x) => x / l) as Quat;
};
const place = (n: SceneNode): Vec3 => [n.worldMatrix[12]!, n.worldMatrix[13]!, n.worldMatrix[14]!];
const worldTurn = (n: SceneNode | null): Quat => {
	if (!n) return [0, 0, 0, 1];
	// Its scale left out.
	const m = n.worldMatrix.slice();
	for (let k = 0; k < 12; k++) m[k]! /= Math.hypot(...n.worldMatrix.subarray(k & ~3, (k & ~3) + 3)) || 1;
	return quatFromRotationMatrix([0, 0, 0, 1], m);
};
const refresh = (n: SceneNode): void => {
	while (n.parent) n = n.parent;
	n.updateWorldMatrices();
};
/** Turns `n` by `q`, which is meant in the world. */
const turn = (n: SceneNode, q: Readonly<Quat>): void => {
	const p = worldTurn(n.parent);
	set(n, times(times(times(back(p), q), p), n.quaternion as unknown as Quat));
};
const set = (n: SceneNode, q: Readonly<Quat>): void => {
	const l = Math.hypot(...q) || 1;
	n.setQuaternion(q[0] / l, q[1] / l, q[2] / l, q[3] / l);
};

/** Turns `q` back to what `limit` allows. */
function held(q: Readonly<Quat>, limit: JointLimit, start: Readonly<Quat>): Quat {
	const rest = limit.rest ?? start;
	let d = times(back(rest), q);
	if (d[3] < 0) d = d.map((x) => -x) as Quat;
	const { min = -Math.PI, max = Math.PI } = limit;
	if (limit.axis) {
		const a = unit(limit.axis);
		return times(rest, quatFromAxisAngle([0, 0, 0, 1], a, Math.min(max, Math.max(min, 2 * Math.atan2(dot(a, [d[0], d[1], d[2]]), d[3])))));
	}
	const angle = 2 * Math.acos(Math.min(1, d[3]));
	return angle > max ? times(rest, quatFromAxisAngle([0, 0, 0, 1], unit([d[0], d[1], d[2]]), max)) : (q as Quat);
}

/** Bends the nodes above `end` so that it reaches where `solve()` says: feet on stairs, a hand on a handle, a tail, a crane. */
export function createIK(end: SceneNode, { bones: count = 2, pole, limits = [], iterations = 20, tolerance = 1e-3 }: IKOptions = {}): IK {
	const bones: SceneNode[] = [];
	for (let n = end.parent; n && bones.length < count; n = n.parent) bones.push(n);
	if (bones.length < count) throw new Error(`ather3d: "${end.name}" has only ${bones.length} nodes above it`);
	const starts = bones.map((b) => [...b.quaternion] as Quat), root = bones[count - 1]!;
	const hold = (b: SceneNode, i: number): void => {
		const limit = limits[i];
		if (limit) set(b, held(b.quaternion as unknown as Quat, limit, starts[i]!));
		b.updateWorldMatrices(true);
	};
	const ik: IK = {
		bones,
		pole,
		solve(target, weight = 1) {
			refresh(end);
			const before = bones.map((b) => [...b.quaternion] as Quat), goal = [...target] as Vec3;
			/** The joints from the root to the end. */
			const line = (): Vec3[] => [...bones.map(place).reverse(), place(end)];
			let p = line();
			const lengths = p.slice(1).map((q, i) => Math.hypot(...sub(q, p[i]!))), from = p[0]!, reach = lengths.reduce((a, b) => a + b, 0), far = Math.hypot(...sub(goal, from));
			// A straight chain has no side to bend to: nudge it to the pole's, or any.
			const way = unit(sub(goal, from)), aside = ik.pole ? sub(ik.pole, from) : [way[1], way[2], way[0]] as Vec3, side = unit(sub(aside, way.map((x) => x * dot(aside, way)) as Vec3));
			const flat = p.every((q) => Math.hypot(...cross(sub(q, from), way)) < reach * 1e-3);
			if (flat && far < reach) for (let i = 1; i < count; i++) p[i] = p[i]!.map((x, k) => x + side[k]! * reach * 0.05) as Vec3;
			const step = (a: Vec3, b: Vec3, len: number): Vec3 => {
				const d = unit(sub(b, a));
				return [a[0] + d[0] * len, a[1] + d[1] * len, a[2] + d[2] * len];
			};
			/** Turns each bone along the line of points, from the root out. */
			const apply = (): void => {
				for (let i = 0; i < count; i++) {
					const b = bones[count - 1 - i]!, at = place(b), next = i + 1 < count ? bones[count - 2 - i]! : end;
					turn(b, between(unit(sub(place(next), at)), unit(sub(p[i + 1]!, p[i]!))));
					hold(b, count - 1 - i);
				}
			};
			let off = Infinity;
			for (let round = 0; round < iterations && off > tolerance; round++) {
				if (count === 2 && far < reach && far > Math.abs(lengths[0]! - lengths[1]!)) {
					// Two bones: the triangle they make is known.
					const [a, b] = lengths as [number, number], x = (a * a - b * b + far * far) / (2 * far), y = Math.sqrt(Math.max(0, a * a - x * x));
					const bend = ik.pole ? side : unit(sub(sub(p[1]!, from), way.map((v) => v * dot(sub(p[1]!, from), way)) as Vec3));
					p[1] = from.map((v, k) => v + way[k]! * x + bend[k]! * y) as Vec3;
					p[2] = goal;
				} else if (far >= reach) for (let i = 0; i < count; i++) p[i + 1] = step(p[i]!, goal, lengths[i]!);
				else {
					// FABRIK: from the end back to the root, then out again, keeping each length.
					for (let k = 0; k < 8; k++) {
						p[count] = goal;
						for (let i = count - 1; i >= 0; i--) p[i] = step(p[i + 1]!, p[i]!, lengths[i]!);
						p[0] = from;
						for (let i = 0; i < count; i++) p[i + 1] = step(p[i]!, p[i + 1]!, lengths[i]!);
						if (ik.pole) {
							// All of it turned about the line to the goal, its middle toward the pole.
							const mid = sub(p[count >> 1]!, from), away = unit(sub(mid, way.map((v) => v * dot(mid, way)) as Vec3));
							if (dot(away, away) > 0.5) {
								const q = Math.abs(dot(away, side) + 1) < 1e-9 ? ([...way, 0] as Quat) : between(away, side);
								for (let i = 1; i < count; i++) p[i] = turned(q, sub(p[i]!, from)).map((v, j) => v + from[j]!) as Vec3;
							}
						}
					}
				}
				apply();
				const was = off;
				off = Math.hypot(...sub(goal, place(end)));
				if (far >= reach || Math.abs(was - off) < tolerance * 1e-3) break;
				p = line();
			}
			// Where limits held it back, each joint in turn does what it can.
			if (limits.length) for (let round = 0; round < iterations && off > tolerance; round++) {
				for (let i = 0; i < count; i++) {
					const b = bones[i]!, at = place(b), axis = limits[i]?.axis;
					let a = sub(place(end), at), g = sub(goal, at);
					if (axis) {
						// A hinge turns only what lies across its axis.
						const n = turned(worldTurn(b), unit(axis)), over = (v: Vec3): Vec3 => sub(v, n.map((x) => x * dot(v, n)) as Vec3);
						(a = over(a)), (g = over(g));
					}
					if (Math.hypot(...a) > 1e-9 && Math.hypot(...g) > 1e-9) turn(b, between(unit(a), unit(g))), hold(b, i);
				}
				off = Math.hypot(...sub(goal, place(end)));
			}
			if (weight < 1) bones.forEach((b, i) => set(b, mix(before[i]!, b.quaternion as unknown as Quat, Math.max(0, weight)))), root.updateWorldMatrices(true);
			return Math.hypot(...sub(goal, place(end)));
		},
	};
	return ik;
}

/**
 * Turns `node` so that its `axis` (default +Z, its front in glTF) points at `target` (in the world): heads, eyes,
 * turrets. `max` is how far it turns at most, in radians, from how it is; `weight` how much of the way.
 */
export function aimAt(node: SceneNode, target: Readonly<Vec3>, { axis = [0, 0, 1], max = Math.PI, weight = 1 }: { readonly axis?: Readonly<Vec3>; readonly max?: number; readonly weight?: number } = {}): void {
	refresh(node);
	const q = between(turned(worldTurn(node), unit(axis)), unit(sub(target, place(node)))), angle = 2 * Math.acos(Math.min(1, q[3]));
	const go = Math.min(max, angle) * weight;
	if (go > 1e-9) turn(node, quatFromAxisAngle([0, 0, 0, 1], unit([q[0], q[1], q[2]]), go)), node.updateWorldMatrices(true);
}
