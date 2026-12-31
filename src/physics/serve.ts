// The worker's side of physics: see remote.ts.
import { SceneNode } from '../core/index.ts';
import type { Vec3 } from '../math/index.ts';
import { createPhysics, type Body, type Joint, type Physics } from './index.ts';
import { castRay } from './ray.ts';
import type { Answer, Call } from './remote.ts';
import { mesh, type Shape } from './shapes.ts';

/** What the worker's own code works with. */
export interface Served {
	readonly world: Physics;
	/** By `RemoteBody.id`. */
	readonly bodies: ReadonlyMap<number, Body>;
}

/**
 * Call this in the worker's file. `each` runs before every step the page asks for, with its `input`: to drive cars and
 * walkers, or to add bodies of the worker's own. What it returns is the page's `output`.
 */
export function servePhysics(each?: (served: Served, dt: number, input: unknown) => unknown): void {
	const scope = globalThis as unknown as { onmessage: ((e: { data: Call }) => void) | null; postMessage(m: Answer, move: Transferable[]): void };
	const bodies = new Map<number, Body>(), ids = new Map<Body, number>(), joints = new Map<number, Joint>(), slept = new Set<number>();
	let world: Physics | undefined, touches: Answer['touches'] = [], parts: Answer['parts'] = [];
	scope.onmessage = ({ data: { dt, asks, input, old, o } }) => {
		const start = performance.now(), rays: Answer['rays'] = [];
		if (!world) {
			world = createPhysics(o);
			world.onTouch = (a, b, { at, normal, speed }) => ids.has(a) && ids.has(b) && touches.push([ids.get(a)!, ids.get(b)!, at, normal, speed]);
			world.onPart = (a, b) => ids.has(a) && ids.has(b) && parts.push([ids.get(a)!, ids.get(b)!]);
		}
		for (const ask of asks) {
			if (ask.do === 'add') {
				const { shape } = ask.o, node = new SceneNode({ position: ask.at, quaternion: ask.turn }), body = world.add(node, { ...ask.o, shape: 'from' in shape ? mesh(shape.from) : (shape as Shape) });
				bodies.set(ask.id, body), ids.set(body, ask.id);
			} else if (ask.do === 'join') {
				const a = bodies.get(ask.a), b = bodies.get(ask.b);
				if (a && (b || !ask.b)) joints.set(ask.id, world.join(a, b ?? null, ask.o));
			} else if (ask.do === 'ray') {
				const hit = castRay(world, ask.from, ask.way, ask.far, (b) => !ids.has(b));
				rays.push([ask.id, hit && { ...hit, body: ids.get(hit.body)! }]);
			} else if (ask.do === 'part' || ask.do === 'motor') {
				const j = joints.get(ask.id);
				if (ask.do === 'part') j?.remove(), joints.delete(ask.id);
				else if (j) (j.speed = ask.v![0] as number | undefined), (j.strength = (ask.v![1] as number | undefined) ?? j.strength);
			} else {
				const b = bodies.get(ask.id), v = ask.v as [never, never];
				if (!b) continue;
				if (ask.do === 'set') Object.assign(b, v[0]), b.wake();
				else if (ask.do === 'remove') b.remove(), bodies.delete(ask.id), ids.delete(b), slept.delete(ask.id);
				else if (ask.do === 'place' && b.kind === 'driven') b.node.setPosition(...(v[0] as Vec3)).setQuaternion(...(v[1] as [number, number, number, number]));
				else (b[ask.do] as (...v: never[]) => void)(...v), slept.delete(ask.id);
			}
		}
		const output = each?.({ world, bodies }, dt, input);
		world.update(dt);
		const moved = old && old.length >= bodies.size * 14 ? old : new Float32Array(Math.ceil(bodies.size * 1.25 + 16) * 14);
		let count = 0;
		for (const [id, b] of bodies) {
			// What fell asleep is told of once.
			if (b.kind !== 'moving' || (b.asleep && slept.has(id))) continue;
			if (b.asleep) slept.add(id);
			else slept.delete(id);
			moved[count * 14] = b.asleep ? -id : id;
			moved.set(b.node.position, count * 14 + 1), moved.set(b.node.quaternion, count * 14 + 4), moved.set(b.velocity, count * 14 + 8), moved.set(b.spin, count++ * 14 + 11);
		}
		scope.postMessage({ moved, count, touches, parts, rays, ms: performance.now() - start, output }, [moved.buffer]);
		(touches = []), (parts = []);
	};
}
