// Someone who walks, jumps, climbs steps and is stopped by walls: an upright body, told where to go.
import type { Vec3 } from '../math/index.ts';
import type { Body, Physics } from './index.ts';

export interface WalkerOptions {
	/** Units a second (default 4). */
	readonly speed?: number;
	/** How high it jumps (default 1). */
	readonly jump?: number;
	/** The steepest slope it stands on, in radians (default π / 4). */
	readonly slope?: number;
	/** How fast it gets to speed, in units a second each second, on the ground (default 40) and in the air (default 8). */
	readonly grip?: number;
	readonly air?: number;
}

export interface Walker {
	readonly body: Body;
	/** Whether it stands on something. */
	readonly grounded: boolean;
	/** Call before each `update()` of the world: `way` is where to, `[x, z]`, up to 1 long; `jump` whether to, now. */
	walk(way: readonly [number, number], dt: number, jump?: boolean): void;
}

/** Drives `body`, made with `upright: true` and a `capsule()`, whose round foot takes low steps by itself. */
export function createWalker(world: Physics, body: Body, { speed = 4, jump = 1, slope = Math.PI / 4, grip = 40, air = 8 }: WalkerOptions = {}): Walker {
	let grounded = false, since = 1;
	const friction = body.friction;
	return {
		body,
		get grounded() {
			return grounded;
		},
		walk([x, z], dt, up = false) {
			const g = world.gravity, down = Math.hypot(...g) || 1, floor = body.touching.find((t) => (t.normal[0] * g[0] + t.normal[1] * g[1] + t.normal[2] * g[2]) / down > Math.cos(slope));
			grounded = !!floor;
			since = grounded ? 0 : since + dt;
			const v = body.velocity, under: Readonly<Vec3> = floor?.other.velocity ?? [0, 0, 0], long = Math.max(1, Math.hypot(x, z)), most = (grounded ? grip : air) * dt;
			let dx = (x / long) * speed + under[0] - v[0], dz = (z / long) * speed + under[2] - v[2];
			const off = Math.hypot(dx, dz);
			if (off > most) (dx *= most / off), (dz *= most / off);
			// Standing, it holds on; walking, its feet carry it and nothing drags.
			body.friction = x || z || !grounded ? 0 : friction;
			let dy = 0;
			// Just after an edge it still counts: people press late.
			if (up && since < 0.1) (dy = Math.sqrt(2 * down * jump) + under[1] - v[1]), (since = 1);
			if (x || z || dy || off > 1e-3) body.push([dx * body.mass, dy * body.mass, dz * body.mass]);
		},
	};
}
