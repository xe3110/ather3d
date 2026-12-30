// What particles can bump into, and how they come off it.
import { transformAABB, transformPoint, type AABB, type Mat4, type Vec3 } from '../math/index.ts';
import type { MeshAttachment, SceneNode } from '../core/index.ts';
import type { RaycastHit, Raycaster } from '../spatial/index.ts';
import type { Collide, Crowd } from './index.ts';

/** The share of the way at which a ball meets a surface, where its center is then, the surface's normal (length 1), and how fast the surface itself moves (default: not). */
export interface Hit {
	readonly at: number;
	readonly point: Vec3;
	readonly normal: Vec3;
	readonly velocity?: Vec3;
}
/** Where a ball of `radius` going from `from` to `to` first meets something. */
export interface Collider {
	/** `still`: `from` is where the ball is after all else has moved. */
	(from: Vec3, to: Vec3, world: Mat4, radius: number, still?: boolean): Hit | undefined;
	/** The box around it in the world, `world` being the matrix of its own space (default: it has no end). */
	readonly box?: (world: Mat4) => AABB;
	/** Of one that moves: looks where it is now, `dt` seconds after the last time, for the particles of world matrix `world`. */
	readonly tick?: (world: Mat4, dt: number) => void;
	/** Of one that moves: puts those it has met in this step elsewhere. */
	readonly sweep?: (all: Crowd, moved: (i: number) => void, world: Mat4, dt: number, options: BounceOptions) => void;
}

export interface BounceOptions {
	/** Share of its speed into the surface that a particle comes off with (default 0.5; 0: it slides, 1: it loses none). */
	readonly bounce?: number;
	/** How much a hit slows it along the surface (default 0.2; 0: not at all). */
	readonly friction?: number;
	/** How far from its center a particle reaches, as a share of its size (default 0.5; 0: its center alone touches). */
	readonly radius?: number;
}

/** @internal */
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** @internal `a` and `s` times `b`. */
export const along = (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
/** @internal How far off a surface things are put, so as not to start inside. */
export const EPS = 1e-4;
/** @internal The first of `colliders` met. */
export const firstHit = (colliders: readonly Collider[], from: Vec3, to: Vec3, world: Mat4, radius: number, still?: boolean): Hit | undefined => {
	let first: Hit | undefined;
	for (const c of colliders) {
		const hit = c(from, to, world, radius, still);
		if (hit && !(hit.at >= first?.at!)) first = hit;
	}
	return first;
};

/** For `createParticles()`'s `collide`: makes particles bounce, slide and come to rest on `colliders`. */
export function bounceOff(colliders: readonly Collider[], { bounce = 0.5, friction = 0.2, radius = 0.5 }: BounceOptions = {}): Collide {
	const off: Collide = (from, to, velocity, dt, world, size) => {
		let v: Vec3 | undefined, left = 1;
		// A corner takes more than one hit a step.
		for (let k = 0; k < 4; k++) {
			const first = firstHit(colliders, from, to, world, size * radius, k > 0);
			if (!first) break;
			const { at, point, normal: n, velocity: own = [0, 0, 0] } = first;
			left *= 1 - at;
			// All as the surface sees it.
			const before = along(v ?? velocity(at), own, -1), into = Math.max(0, -dot(before, n));
			let after = along(before, n, into * (1 + bounce)), push = into * (1 + bounce);
			if (!v) {
				// What gravity adds in the rest of the step. One that lies on the surface is pressed onto it instead.
				after = along(along(after, velocity(1), 1), velocity(at), -1);
				const press = Math.max(0, -dot(after, n));
				after = along(after, n, press);
				push += press;
			}
			const away = dot(after, n), slide = along(after, n, -away);
			const now = along(slide.map((x) => x * Math.max(0, 1 - (friction * push) / (Math.hypot(...slide) || 1))) as Vec3, n, away);
			v = along(now, own, 1);
			// The rest of the step, from just off the surface.
			from = along(point, n, EPS);
			to = along(from, now, dt * left);
		}
		// Still going into something after all those: it stays where it is.
		return v && { point: firstHit(colliders, from, to, world, size * radius, true) ? from : to, velocity: v };
	};
	return Object.assign(off, { tick: (world: Mat4, dt: number) => colliders.forEach((c) => c.tick?.(world, dt)) });
}

/** A floor or wall: everything on the side `normal` points away from is solid. `offset` is how far along `normal` it lies (default: a floor at height 0). */
export function planeCollider(normal: Vec3 = [0, 1, 0], offset = 0): Collider {
	const len = Math.hypot(...normal), n = normal.map((v) => v / len) as Vec3;
	return (from, to, _, r) => {
		const a = dot(from, n) - offset - r, b = dot(to, n) - offset - r;
		if (b >= 0) return undefined;
		// One that starts inside is put on the surface.
		const at = a > 0 ? a / (a - b) : 0, point = from.map((v, k) => v + (to[k]! - v) * at) as Vec3;
		return { at, point: along(point, n, a > 0 ? 0 : -a), normal: n };
	};
}

/** A solid ball. */
export function sphereCollider(center: Vec3, size = 1): Collider {
	const hit: Collider = (from, to, _, r) => {
		const radius = size + r;
		const o = along(from, center, -1), d = along(to, from, -1), a = dot(d, d), b = dot(o, d), c = dot(o, o) - radius * radius;
		const root = b * b - a * c, at = c <= 0 ? 0 : (-b - Math.sqrt(root)) / a;
		if (c > 0 && !(b < 0 && root >= 0 && at <= 1)) return undefined;
		const out = along(o, d, at), len = Math.hypot(...out) || 1, normal = out.map((v) => v / len) as Vec3;
		// Leaving a ball it was in is no hit.
		if (c <= 0 && dot(along(to, center, -1), along(to, center, -1)) > radius * radius) return undefined;
		return { at, point: along(center, normal, radius), normal };
	};
	const box: AABB = { min: along(center, [1, 1, 1], -size), max: along(center, [1, 1, 1], size) };
	return Object.assign(hit, { box: (world: Mat4) => transformAABB({ min: [0, 0, 0], max: [0, 0, 0] }, box, world) });
}

/**
 * The meshes under `target`, both sides of them, where they are now. Skinned and morphed ones count in their rest shape:
 * give it a `posedCopy()` (`ather3d/animation`) of those. When it moves, wrap it in `movingCollider()`. Costs a few
 * raycasts a particle a step; with `bounceAhead()`, a few a bounce.
 */
export function meshCollider(raycaster: Raycaster, target: SceneNode): Collider {
	const hit: RaycastHit = { node: null, triangleIndex: -1, distance: 0, point: [0, 0, 0], u: 0, v: 0 };
	const collider: Collider = (from, to, world, r) => {
		const a = transformPoint([0, 0, 0], world, from), b = transformPoint([0, 0, 0], world, to), step = along(b, a, -1), len = Math.hypot(...step), scale = Math.hypot(world[0]!, world[1]!, world[2]!), reach = r * scale;
		// What a ray meets: how far off its plane the ray starts, how fast it nears it, and its normal toward there.
		const cast = (origin: Vec3, direction: Vec3, far: number): [off: number, speed: number, n: Vec3] | undefined => {
			if (!raycaster.raycastNodeFirst(target, { origin, direction }, hit, far) || hit.triangleIndex < 0) return undefined;
			const { geometry, instances, placed } = hit.node!.attachment as MeshAttachment, { positions, indices } = geometry.value, at = placed?.() ?? instances;
			const [p, q, s] = [0, 1, 2].map((k) => {
				const i = indices[hit.triangleIndex * 3 + k]! * 3, own: Vec3 = [positions[i]!, positions[i + 1]!, positions[i + 2]!];
				if (at) transformPoint(own, at.subarray(hit.instanceIndex! * 16) as Mat4, [...own]);
				return transformPoint([0, 0, 0], hit.node!.worldMatrix, own);
			}) as [Vec3, Vec3, Vec3];
			const u = along(q, p, -1), v = along(s, p, -1), n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
			const near = dot(n, direction) / Math.hypot(...n), size = -Math.sign(near) * Math.hypot(...n);
			return [hit.distance * Math.abs(near), Math.abs(near), n.map((x) => x / size) as Vec3];
		};
		const found = (at: number, push: number, n: Vec3): Hit => {
			// Back into the particles' own space (normals go by the transpose).
			const own = [0, 4, 8].map((k) => dot([world[k]!, world[k + 1]!, world[k + 2]!], n)) as Vec3, size = Math.hypot(...own), normal = own.map((x) => x / size) as Vec3;
			return { at, point: along(along(from, along(to, from, -1), at), normal, push / scale), normal };
		};
		const ahead = len ? cast(a, step.map((v) => v / len) as Vec3, len + reach) : undefined;
		if (ahead) {
			const [off, speed, n] = ahead, at = (off - reach) / speed / len;
			if (at <= 1) return found(Math.max(0, at), Math.max(0, reach - off), n);
		}
		// Its side may touch what its center passes by. One of these rays is within 55° of straight, whichever way that is.
		let most = 0, touched: Vec3 | undefined;
		for (let k = 0; reach && k < 6; k++) {
			const way: Vec3 = [0, 0, 0];
			way[k >> 1] = k & 1 ? 1 : -1;
			const side = cast(b, way, reach * 1.74);
			if (side && reach - side[0] > most && dot(side[2], step) < 0) (most = reach - side[0]), (touched = side[2]);
		}
		return touched && found(1, most, touched);
	};
	const box = (): AABB => {
		const all: AABB = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
		const add = (node: SceneNode): void => {
			const mesh = node.attachment;
			if (mesh?.kind === 'mesh') {
				const { instances, instanceBounds, geometry } = mesh, own = transformAABB({ min: [0, 0, 0], max: [0, 0, 0] }, instanceBounds ?? geometry.value.bounds, node.worldMatrix);
				// Instances without a box of their own could be anywhere.
				for (let k = 0; k < 3; k++) (all.min[k] = instances && !instanceBounds ? -Infinity : Math.min(all.min[k]!, own.min[k]!)), (all.max[k] = instances && !instanceBounds ? Infinity : Math.max(all.max[k]!, own.max[k]!));
			}
			node.children.forEach(add);
		};
		add(target);
		return all;
	};
	return Object.assign(collider, { box });
}
