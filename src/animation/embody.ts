import type { SceneNode } from '../core/index.ts';

/** What a body is like, each from 0 to 1. What isn't given follows from the seed. */
export interface BodyTraits {
	/** Light to heavy: a heavy body starts and stops later, and breathes more. */
	readonly weight?: number;
	/** Young to old: an old one stoops, swings its limbs less and goes slower. */
	readonly age?: number;
	/** Tired to lively: how fast and how far it moves. */
	readonly energy?: number;
}

export interface EmbodyOptions extends BodyTraits {
	/** Which body it is: any whole number, 2³² different ones. The same number always moves the same way. */
	readonly seed?: number;
	/** The joints to move (default: every node under `root` with no attachment). Leave out what other code sets, such as eyes. */
	readonly joints?: readonly SceneNode[];
	/** Each leg's thigh, shin and foot. With them, feet stay where they step, and the body shifts its weight when it stands. */
	readonly legs?: ReadonlyArray<readonly [thigh: SceneNode, shin: SceneNode, foot: SceneNode]>;
}

export interface Embodiment {
	/** This body's own pace now, around 1, never quite even: set it as the `timeScale` of the actions the body plays. */
	readonly tempo: number;
	/** Call once a frame, after `mixer.update()` and once `root` is where it should be. */
	update(deltaSeconds: number): void;
}

type V = number[];
const times = (a: ArrayLike<number>, b: ArrayLike<number>): V => {
	const [x, y, z, w] = a as V as [number, number, number, number], [i, j, k, r] = b as V as [number, number, number, number];
	return [w * i + x * r + y * k - z * j, w * j - x * k + y * r + z * i, w * k + x * j - y * i + z * r, w * r - x * i - y * j - z * k];
};
const back = (q: ArrayLike<number>): V => [-q[0]!, -q[1]!, -q[2]!, q[3]!];
const unit = (v: V): V => {
	const l = Math.hypot(...v) || 1;
	return v.map((x) => x / l);
};
/** From `a` toward `b`, by `f`. */
const toward = (a: V, b: V, f: number): V => {
	const s = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]! < 0 ? -f : f;
	return unit(a.map((v, i) => v * (1 - f) + b[i]! * s));
};
const cross = (a: V, b: V): V => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const dot = (a: V, b: V): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const minus = (a: V, b: V): V => a.map((v, i) => v - b[i]!);
const place = (n: SceneNode): V => [...n.worldMatrix.subarray(12, 15)];
/** World direction `v` as `n` sees it. */
const within = (n: SceneNode, v: V): V => unit([0, 4, 8].map((c) => dot([...n.worldMatrix.subarray(c, c + 3)], v)));
const around = (axis: V, angle: number): V => [...axis.map((v) => v * Math.sin(angle / 2)), Math.cos(angle / 2)];
const facing = (n: SceneNode | null): V => {
	let q: V = [0, 0, 0, 1];
	for (; n; n = n.parent) q = times(n.quaternion, q);
	return q;
};
const set = (n: SceneNode, q: V): void => void n.setQuaternion(q[0]!, q[1]!, q[2]!, q[3]!);
const angleOf = (cos: number): number => Math.acos(Math.max(-1, Math.min(1, cos)));

/**
 * Makes clips look lived rather than played: everything a body does is colored by what the body is like, and never happens
 * the same way twice. Over the pose the mixer set, it gives the body its own posture, limb swing and follow-through, breathing
 * and small restless motion, none of which repeats; with `legs`, feet stay put while they carry weight, each step lands
 * a little elsewhere, and a standing body shifts from one leg to the other. Assumes that `root` stands on its feet along its +Y and faces +Z.
 */
export function embody(root: SceneNode, options: EmbodyOptions = {}): Embodiment {
	const { seed = 0, legs = [] } = options;
	/** From -1 to 1: number `i` of this body's series `k`. */
	const chance = (i: number, k: number): number => {
		let h = Math.imul(i ^ Math.imul(k + 1, 0x9e3779b1), 0x85ebca6b) ^ Math.imul(seed ^ 0x5bd1e995, 0xc2b2ae35);
		h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
		h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
		return ((h ^ (h >>> 15)) >>> 0) / 2147483648 - 1;
	};
	/** Those numbers joined smoothly over time: it wanders, and never comes round again. */
	const wander = (t: number, k: number): number => {
		const i = Math.floor(t), f = t - i, a = chance(i, k);
		return a + (chance(i + 1, k) - a) * f * f * (3 - 2 * f);
	};
	const { weight = chance(1, 0) / 2 + 0.5, age = chance(2, 0) / 2 + 0.5, energy = chance(3, 0) / 2 + 0.5 } = options;
	const swing = 0.86 + 0.3 * energy - 0.16 * age, lag = 0.012 + 0.03 * weight + 0.014 * age, restless = 0.7 + 0.5 * energy + 0.3 * age;

	const held = new Set<SceneNode>(), all: SceneNode[] = [];
	const visit = (n: SceneNode, f: (n: SceneNode) => void): void => void (f(n), n.children.forEach((c) => visit(c, f)));
	if (options.joints) all.push(...options.joints);
	else for (const c of root.children) visit(c, (n) => void (n.attachment || all.push(n)));
	for (const [thigh, , foot] of legs) {
		if (!all.includes(thigh) || !all.includes(foot)) throw new Error('ather3d: embody: the legs must be among the joints');
		visit(thigh, (n) => held.add(n));
	}
	const among = new Set(all);
	const parts = all.map((node, k) => {
		let below = -1;
		visit(node, (n) => void (among.has(n) && below++));
		// Fingers, heads and ears are restless; a trunk hardly stirs. How each is held is the body's own.
		const reach = 0.006 + 0.036 / (1 + below / 4);
		return { node, k: k * 5 + 9, below, reach, legs: held.has(node), base: [...node.quaternion] as V, out: [] as V, mean: [] as V, flow: [] as V, posture: [0, 1, 2].map((i) => chance(i + 4, k * 5 + 9) * reach * 0.9) };
	});
	const hips = legs[0]?.[0].parent ?? null, trunk = parts.filter((p) => p.node !== hips && !p.legs && p.node.children.filter((c) => among.has(c)).length > 2).sort((a, b) => b.below - a.below)[0];
	const steps = legs.map(([thigh, shin, foot], i) => ({ thigh, shin, foot, ball: foot.children.find((c) => among.has(c)) ?? foot, k: 5000 + i, was: null as V | null, planted: false, at: [0, 0, 0] as V, off: [0, 0, 0] as V, land: [0, 0, 0] as V, count: 0, bend: null as V | null, raw: [0, 0, 0] as V, tip: [0, 0, 0] as V, turn: [] as V }));
	let clock = 0, breath = 0, calm = 0, before: V | null = null, stood: V = hips ? [...hips.position] : [], moved: V = [], tall = 0;

	return {
		get tempo() {
			// A long leg swings slowly, as any pendulum does; and nobody keeps time like a clock.
			return (tall ? Math.min(1.12, Math.max(0.88, Math.sqrt(0.92 / tall))) : 1) * (0.97 + 0.1 * energy - 0.07 * age) * (1 + 0.045 * wander(clock * 0.7, 2) + 0.02 * wander(clock * 2.3, 3));
		},
		update(dt) {
			if (!(dt > 0)) return;
			clock += dt;
			// The clip's own pose first: what still holds this function's last answer was not set anew.
			const kept = (q: ArrayLike<number>, out: V): boolean => out.length > 0 && out.every((v, i) => v === q[i]);
			for (const p of parts) {
				if (kept(p.node.quaternion, p.out)) set(p.node, p.base);
				else p.base = [...p.node.quaternion];
			}
			if (hips) {
				if (kept(hips.position, moved)) hips.setPosition(stood[0]!, stood[1]!, stood[2]!);
				else stood = [...hips.position];
			}
			root.updateWorldMatrices();
			const here = place(root), pace = before ? Math.hypot(...minus(here, before)) / dt : 0, side = unit([...root.worldMatrix.subarray(0, 3)]), ahead = unit([...root.worldMatrix.subarray(8, 11)]);
			before = here;
			calm += (Math.max(0, 1 - pace * 3) - calm) * (1 - Math.exp(-dt * 1.5));
			for (const s of steps) {
				s.raw = place(s.foot);
				// A foot rolls over its ball: that is what stays on the ground.
				s.tip = place(s.ball);
				s.turn = facing(s.foot);
			}
			tall ||= steps[0] ? Math.hypot(...minus(place(steps[0].thigh), place(steps[0].shin))) + Math.hypot(...minus(place(steps[0].shin), steps[0].raw)) : 0;

			breath += dt * Math.PI * 2 * (0.19 + 0.09 * energy + 0.04 * weight) * (1 + 0.25 * wander(clock * 0.3, 4));
			// In is quicker than out.
			const air = Math.sin(breath + 0.4 * Math.sin(breath)) * (0.008 + 0.006 * weight), lean = Math.tanh(wander(clock * 0.13, 5) * 3) * calm;
			for (const p of parts) {
				if (p.legs) continue;
				if (!p.mean.length) (p.mean = p.base), (p.flow = p.base);
				p.mean = toward(p.mean, p.base, 1 - Math.exp(-dt / 2.5));
				// How far it goes from where it usually is, then how late it follows.
				const d = times(back(p.mean), p.base), much = p.node === hips ? 1 : swing * (1 + 0.16 * wander(clock * 0.8, p.k) + 0.07 * chance(0, p.k)) * Math.sign(d[3]!), wide = [d[0]! * much, d[1]! * much, d[2]! * much, Math.abs(d[3]!)];
				p.flow = toward(p.flow, times(p.mean, unit(wide)), p.node === hips ? 1 : 1 - Math.exp(-dt / (lag * (1 + 2 / (1 + p.below)))));
				const r = p.posture.map((v, i) => v + restless * p.reach * (0.75 * wander(clock * 0.45 + i * 7, p.k + i) + 0.25 * wander(clock * 1.7, p.k + i + 700)));
				let q = times(p.flow, unit([r[0]! / 2, r[1]! / 2, r[2]! / 2, 1]));
				const nod = p === trunk ? age * 0.07 - air : p.node.parent === trunk?.node && p.below < trunk.below / 4 ? air * 0.6 - age * 0.05 : 0;
				if (nod) q = times(q, around(within(p.node, side), nod));
				if (p === trunk && hips) q = times(q, around(within(p.node, ahead), -lean * 0.03));
				if (p.node === hips) q = times(q, around(within(p.node, ahead), lean * 0.035));
				set(p.node, q);
			}
			if (hips) {
				// Over the leg that carries it, and a little lower.
				const to = within(hips.parent ?? root, side), size = Math.max(...stood.map(Math.abs));
				hips.setPosition(stood[0]! + to[0]! * lean * 0.024 * size, stood[1]! + to[1]! * lean * 0.024 * size - Math.abs(lean) * 0.006 * size, stood[2]! + to[2]! * lean * 0.024 * size);
				moved = [...hips.position];
				root.updateWorldMatrices();
			}
			for (const s of steps) {
				const v = s.was ? Math.hypot(...minus(s.tip, s.was)) / dt : 0;
				s.was = s.tip;
				if (v > 12) (s.planted = false), (s.off = [0, 0, 0]);
				const stay = v < (s.planted ? 0.3 + pace * 0.6 : 0.12 + pace * 0.4);
				if (stay && !s.planted) s.at = s.tip.map((x, i) => x + s.off[i]!);
				if (!stay && s.planted) {
					s.count++;
					const a = chance(s.count, s.k) * 0.022, b = chance(s.count, s.k + 50) * 0.02;
					s.land = side.map((x, i) => (x * a + ahead[i]! * b) * tall);
				}
				s.planted = stay;
				if (stay) {
					const held = minus(s.at, s.tip), far = Math.hypot(held[0]!, held[2]!), most = 0.14 * tall;
					s.off = far > most ? [(held[0]! * most) / far, 0, (held[2]! * most) / far] : [held[0]!, 0, held[2]!];
				} else s.off = s.off.map((x, i) => x + (s.land[i]! - x) * (1 - Math.exp(-dt / 0.13)));
				// Bend the knee until the leg is as long as it should be, then point it at where the foot goes.
				const a = place(s.thigh), b = place(s.shin), c = place(s.foot), goal = minus(s.raw.map((x, i) => x + s.off[i]!), a), up = minus(a, b), down = minus(c, b), l = Math.hypot(...up), m = Math.hypot(...down), far = Math.min((l + m) * 0.9995, Math.max(Math.abs(l - m) + 1e-4, Math.hypot(...goal)));
				const n = cross(up, down);
				if (Math.hypot(...n) > 0.02 * l * m) s.bend = within(root, unit(n));
				let end = down;
				if (s.bend) {
					const axis = unit([0, 1, 2].map((i) => [0, 4, 8].reduce((q, col, j) => q + root.worldMatrix[col + i]! * s.bend![j]!, 0)));
					const more = angleOf((l * l + m * m - far * far) / (2 * l * m)) - angleOf(dot(up, down) / (l * m)), cos = Math.cos(more), sin = Math.sin(more), x = cross(axis, down), along = dot(axis, down) * (1 - cos);
					end = down.map((v, i) => v * cos + x[i]! * sin + axis[i]! * along);
					set(s.shin, times(around(within(s.thigh, axis), more), s.shin.quaternion));
				}
				const now = minus(b.map((v, i) => v + end[i]!), a), turn = cross(now, goal);
				set(s.thigh, times(around(within(s.thigh.parent ?? root, unit(turn)), Math.atan2(Math.hypot(...turn), dot(now, goal))), s.thigh.quaternion));
				set(s.foot, unit(times(back(facing(s.foot.parent)), s.turn)));
			}
			for (const p of parts) p.out = [...p.node.quaternion];
		},
	};
}
