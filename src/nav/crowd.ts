// Walkers on a navigation mesh who keep out of each other's way: each looks a moment ahead, and picks of a few ways to
// go the one nearest to where it wants to that meets nobody, counting on the other to do half of the dodging.
import type { Vec3 } from '../math/index.ts';
import type { NavMesh } from './index.ts';

export interface CrowdOptions {
	/** Half a walker's width (default 0.4), and its speed in units a second (default 1.5), unless `add()` says otherwise. */
	readonly radius?: number;
	readonly speed?: number;
	/** How far ahead they look, in seconds (default 1.5). */
	readonly ahead?: number;
}
export interface Mover {
	/** Where it stands: read it each frame, and put a node there. */
	readonly position: Vec3;
	readonly velocity: Vec3;
	readonly radius: number;
	speed: number;
	/** Whether it is on its way. */
	readonly going: boolean;
	/** Sends it to the ground nearest to `to`; `false` where there is no way. */
	go(to: Readonly<Vec3>): boolean;
	stop(): void;
	remove(): void;
}
export interface Crowd {
	readonly movers: readonly Mover[];
	add(at: Readonly<Vec3>, options?: { readonly radius?: number; readonly speed?: number }): Mover;
	/** Moves all of them on: call it once a frame. */
	update(dt: number): void;
}

interface One extends Mover { way: Vec3[]; end: Vec3 | null; px: number; pz: number; vx: number; vz: number; stuck: number; again: number }

export function createCrowd(nav: NavMesh, { radius = 0.4, speed = 1.5, ahead = 1.5 }: CrowdOptions = {}): Crowd {
	const movers: One[] = [], ways = [0, 0.5, 1].flatMap((s) => Array.from({ length: s ? 12 : 1 }, (_, i) => [Math.cos((i * Math.PI) / 6) * s, Math.sin((i * Math.PI) / 6) * s] as const));
	/** How soon two meet that are `x`, `z` apart, going `vx`, `vz` toward one another; 0 if they touch. */
	const meets = (x: number, z: number, vx: number, vz: number, r: number): number => {
		const c = x * x + z * z - r * r, b = x * vx + z * vz;
		if (c < 0) return b > 0 ? 0 : Infinity;
		const a = vx * vx + vz * vz, d = b * b - a * c;
		return b <= 0 || d <= 0 ? Infinity : (b - Math.sqrt(d)) / a;
	};
	return {
		movers,
		add(at, own = {}) {
			const m: One = {
				position: nav.nearest(at) ?? ([...at] as Vec3), velocity: [0, 0, 0], radius: own.radius ?? radius, speed: own.speed ?? speed, way: [], end: null, px: 0, pz: 0, vx: 0, vz: 0, stuck: 0, again: 0,
				get going() {
					return m.way.length > 0;
				},
				go(to) {
					const way = nav.path(m.position, to);
					(m.way = way?.slice(1) ?? []), (m.end = way?.at(-1) ?? null), (m.stuck = 0);
					return !!way;
				},
				stop: () => void (m.way = []),
				remove: () => void (movers.includes(m) && movers.splice(movers.indexOf(m), 1)),
			};
			movers.push(m);
			return m;
		},
		update(dt) {
			if (!(dt > 0)) return;
			dt = Math.min(dt, 0.1);
			// Who is near whom, by squares of the ground.
			const cell = Math.max(1, ...movers.map((m) => (m.speed * ahead + m.radius) * 1.5)), cells = new Map<string, One[]>(), key = (x: number, z: number): string => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
			for (const m of movers) {
				const k = key(m.position[0], m.position[2]);
				(cells.get(k) ?? (cells.set(k, []), cells.get(k)!)).push(m);
				// Straight for the next corner.
				let next = m.way[0], x = 0, z = 0, l = 0;
				while (next && ((x = next[0] - m.position[0]), (z = next[2] - m.position[2]), (l = Math.hypot(x, z)), l < (m.way.length > 1 ? m.radius * 0.5 : 0.05))) m.way.shift(), (next = m.way[0]);
				const s = next ? Math.min(m.speed, m.way.length > 1 ? Infinity : l * 4) / (l || 1) : 0;
				(m.px = x * s), (m.pz = z * s);
			}
			for (const m of movers) {
				const [x, y, z] = m.position, far = m.speed * ahead * 2 + m.radius * 2, all: [number, One][] = [];
				for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const o of cells.get(key(x + i * cell, z + j * cell)) ?? []) {
					const d = Math.hypot(o.position[0] - x, o.position[2] - z);
					if (o !== m && d < far && Math.abs(o.position[1] - y) < 2) all.push([d, o]);
				}
				const near = all.sort((a, b) => a[0] - b[0]).slice(0, 8).map((o) => o[1]);
				// Held up, it leans to its right, and more so the longer it lasts: so do those it stands against.
				const lean = Math.min(1.8, m.stuck * 1.5), cl = Math.cos(lean), sl = Math.sin(lean), px = m.px * cl - m.pz * sl, pz = m.px * sl + m.pz * cl;
				let best = Infinity, bx = 0, bz = 0;
				const test = (vx: number, vz: number): void => {
					let cost = Math.hypot(vx - px, vz - pz) + Math.min(2, m.stuck) * (m.speed - Math.hypot(vx, vz)) + 0.3 * Math.hypot(vx - m.velocity[0], vz - m.velocity[2]);
					for (const o of near) {
						// One that stands lets the other do all of it.
						const share = o.way.length ? 0.5 : 1, t = meets(o.position[0] - x, o.position[2] - z, (vx - m.velocity[0]) * (1 / share - 1) + vx - o.velocity[0], (vz - m.velocity[2]) * (1 / share - 1) + vz - o.velocity[2], (m.radius + o.radius) * 1.05);
						if (t < ahead) cost += (m.speed * 1.2) / (t + 0.15);
						// Of two ways past, the right one: so that two who meet don't dance.
						if (t < ahead && (o.position[0] - x) * vz - (o.position[2] - z) * vx < 0) cost += 0.1 * m.speed;
					}
					if (cost >= best) return;
					// Into a wall is no way.
					const to: Vec3 = [x + vx * 0.3, y, z + vz * 0.3], got = (vx || vz) && nav.walk(m.position, to);
					if (got) cost += Math.hypot(got[0] - to[0], got[2] - to[2]) * 6;
					if (cost < best) (best = cost), (bx = vx), (bz = vz);
				};
				if (!m.way.length && !near.some((o) => Math.hypot(o.position[0] - x, o.position[2] - z) < m.radius + o.radius + 0.3)) (bx = 0), (bz = 0);
				else {
					test(px, pz);
					const a = Math.atan2(pz, px), c = Math.cos(a), s = Math.sin(a);
					for (const [u, v] of ways) test((u * c - v * s) * m.speed, (u * s + v * c) * m.speed);
				}
				(m.vx = bx), (m.vz = bz);
				// Those that overlap are eased apart.
				for (const o of near) {
					const dx = x - o.position[0], dz = z - o.position[2], d = Math.hypot(dx, dz), over = m.radius + o.radius - d;
					if (over > 0) (m.vx += ((d ? dx / d : 1) * over * 2.5) / Math.max(dt * 10, 0.2)), (m.vz += ((d ? dz / d : 0) * over * 2.5) / Math.max(dt * 10, 0.2));
				}
			}
			for (const m of movers) {
				const from: Vec3 = [...m.position], ease = Math.min(1, dt * 12);
				m.velocity[0] += (m.vx - m.velocity[0]) * ease;
				m.velocity[2] += (m.vz - m.velocity[2]) * ease;
				let at = from;
				// Along a wall, not into it.
				for (const [x, z] of [[m.velocity[0], m.velocity[2]], [m.velocity[0], 0], [0, m.velocity[2]]] as const) {
					const to: Vec3 = [from[0] + x * dt, from[1], from[2] + z * dt], got = nav.walk(from, to);
					if (!got) continue;
					if (Math.hypot(got[0] - from[0], got[2] - from[2]) > Math.hypot(at[0] - from[0], at[2] - from[2]) + 1e-6) at = got;
					if (Math.hypot(got[0] - to[0], got[2] - to[2]) < 1e-3) break;
				}
				const went = Math.hypot(at[0] - from[0], at[2] - from[2]);
				for (let k = 0; k < 3; k++) (m.position[k] = at[k]!), (m.velocity[k] = (at[k]! - from[k]!) / dt);
				if (!m.way.length) continue;
				// Pushed off its way, or held up: another way; and where others stand on the goal, near is good enough.
				m.stuck = went < m.speed * dt * 0.3 ? Math.min(3, m.stuck + dt) : Math.max(0, m.stuck - dt * 0.7);
				const end = m.end!, d = Math.hypot(end[0] - at[0], end[2] - at[2]);
				if (m.stuck > 0.4 && movers.some((o) => o !== m && !o.way.length && Math.hypot(o.position[0] - at[0], o.position[2] - at[2]) < (m.radius + o.radius) * 1.6 && Math.hypot(o.position[0] - end[0], o.position[2] - end[2]) < d + m.radius)) m.way = [];
				else if ((m.again += dt) > 1 && (m.stuck > 0.5 || m.way.length > 1)) (m.again = 0), m.go(end);
			}
		},
	};
}
