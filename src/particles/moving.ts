// What moves, and carries, pushes or strikes particles.
import type { SceneNode } from '../core/index.ts';
import { createMat4, invertMat4, multiplyMat4, transformPoint, type AABB, type Mat4, type Vec3 } from '../math/index.ts';
import { along, bounceOff, dot, type Collider } from './collide.ts';

/** From the particles' space to the node's and back, and the box around it in the world. */
interface Place {
	readonly into: Mat4;
	readonly out: Mat4;
	readonly box: AABB | undefined;
}

/**
 * Makes `collider` move, turn and scale with `node`: it is in the node's own space (`sphereCollider()` around its middle),
 * or a `meshCollider()` of the node. Particles are carried along, pushed aside and struck, however far it goes in a step.
 * For a character, give each of its bones a ball.
 */
export function movingCollider(node: SceneNode, collider: Collider): Collider {
	/** By the particles' world matrix: where it was at the last step, where it is now, and how long that took. */
	const steps = new WeakMap<Mat4, readonly [was: Place, now: Place, dt: number]>();
	const tick = (world: Mat4, dt: number): void => {
		const [into, out, back] = [createMat4(), createMat4(), createMat4()];
		multiplyMat4(into, (invertMat4(back, node.worldMatrix), back), world);
		multiplyMat4(out, (invertMat4(back, world), back), node.worldMatrix);
		const now = { into, out, box: collider.box?.(node.worldMatrix) };
		steps.set(world, [steps.get(world)?.[1] ?? now, now, dt]);
	};
	const self: Collider = Object.assign(
		((from, to, world, r, still) => {
			if (!steps.has(world)) tick(world, 0);
			const [was, now, dt] = steps.get(world)!, m = now.into;
			const hit = collider(transformPoint([0, 0, 0], still ? m : was.into, from), transformPoint([0, 0, 0], m, to), node.worldMatrix, r * Math.hypot(m[0]!, m[1]!, m[2]!));
			if (!hit) return undefined;
			const point = transformPoint([0, 0, 0], now.out, hit.point), way = [0, 4, 8].map((k) => dot([m[k]!, m[k + 1]!, m[k + 2]!], hit.normal)) as Vec3, len = Math.hypot(...way);
			return { at: hit.at, point, normal: way.map((v) => v / len) as Vec3, velocity: along(point, transformPoint([0, 0, 0], was.out, hit.point), -1).map((v) => v / (dt || Infinity)) as Vec3 };
		}) as Collider,
		{
			tick,
			sweep: (({ count, p, v, size }, moved, world, dt, options) => {
				const [was, now] = steps.get(world)!, off = bounceOff([self], options), scale = Math.hypot(world[0]!, world[1]!, world[2]!), radius = options.radius ?? 0.5;
				const least = [0, 1, 2].map((k) => Math.min(was.box?.min[k] ?? -Infinity, now.box?.min[k] ?? -Infinity)), most = [0, 1, 2].map((k) => Math.max(was.box?.max[k] ?? Infinity, now.box?.max[k] ?? Infinity));
				for (let i = 0; i < count; i++) {
					if (!size[i]) continue;
					const o = i * 3, x = p[o]!, y = p[o + 1]!, z = p[o + 2]!, reach = (size[i]! * radius + Math.hypot(v[o]!, v[o + 1]!, v[o + 2]!) * dt) * scale;
					let near = true;
					for (let k = 0; near && k < 3; k++) {
						const at = world[k]! * x + world[k + 4]! * y + world[k + 8]! * z + world[k + 12]!;
						near = at > least[k]! - reach && at < most[k]! + reach;
					}
					const speed: Vec3 = [v[o]!, v[o + 1]!, v[o + 2]!], hit = near && off(along([x, y, z], speed, -dt), [x, y, z], () => speed, dt, world, size[i]!);
					if (!hit) continue;
					p.set(hit.point, o);
					v.set(hit.velocity, o);
					moved(i);
				}
			}) satisfies Collider['sweep'],
		},
	);
	return self;
}
