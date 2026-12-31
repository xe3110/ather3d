// The first thing in a straight line: for wheels, shots, and whether one sees another.
import type { Vec3 } from '../math/index.ts';
import { apart, type Placed } from './contact.ts';
import type { Body, Physics, Thing } from './index.ts';

export interface RayTouch {
	readonly body: Body;
	readonly at: Vec3;
	/** Out of what it met. */
	readonly normal: Vec3;
	readonly distance: number;
}

/** The nearest body that a ray from `from` along `direction` meets within `far`. It passes out of what it starts in. `skip`: bodies it goes through. */
export function castRay(world: Physics, from: Readonly<Vec3>, direction: Readonly<Vec3>, far = 1000, skip?: (body: Body) => boolean): RayTouch | null {
	const l = Math.hypot(...direction) || 1, d = direction.map((v) => v / l) as Vec3, spot = new Float64Array(3);
	let best: RayTouch | null = null, reach = far;
	for (const b of world.bodies as readonly Thing[]) {
		if (b.o.sensor || skip?.(b)) continue;
		// The part of the ray in its box.
		let near = 0, end = reach;
		for (let k = 0; k < 3; k++) {
			const u = (b.min[k]! - from[k]!) / d[k]!, v = (b.max[k]! - from[k]!) / d[k]!;
			if (d[k]) (near = Math.max(near, Math.min(u, v))), (end = Math.min(end, Math.max(u, v)));
			else if (from[k]! < b.min[k]! || from[k]! > b.max[k]!) end = -1;
		}
		if (near > end) continue;
		const p = from.map((v, k) => v + d[k]! * near) as Vec3, q = from.map((v, k) => v + d[k]! * end) as Vec3;
		b.world._partsOf(b, p.map((v, k) => Math.min(v, q[k]!)) as Vec3, p.map((v, k) => Math.max(v, q[k]!)) as Vec3, ({ hull, p: points }: Placed, middle) => {
			// As far on each time as the shape is away, seen along the ray, until it is there.
			for (let t = Math.max(0, near - 1e-3), i = 0; i < 40 && t <= reach; i++) {
				for (let k = 0; k < 3; k++) spot[k] = from[k]! + d[k]! * t;
				const g = apart(spot, points, middle.map((v, k) => v - spot[k]!), Infinity) as Exclude<ReturnType<typeof apart>, number>, off = g ? g.d - hull.round : -1;
				if (!g || off < 1e-4) {
					// Not from within.
					if (g && (i || off > -1e-4 || near > 0)) (reach = t), (best = { body: b, at: [spot[0]!, spot[1]!, spot[2]!], normal: g.n.map((v) => -v) as Vec3, distance: t });
					return;
				}
				const toward = g.n[0] * d[0] + g.n[1] * d[1] + g.n[2] * d[2];
				if (toward <= 1e-9) return;
				// Just short of it: there, which way out is still clear.
				t += (off - 5e-5) / toward;
			}
		});
	}
	return best;
}
