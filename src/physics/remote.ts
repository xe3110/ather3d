// The page's side of physics that runs in a worker: it sends what is added and pushed, and puts the nodes where the bodies
// are. The engine itself is only in the worker (`servePhysics()`), so the page neither loads it nor waits for it.
import type { SceneNode } from '../core/index.ts';
import { decomposeTRS, type Quat, type Vec3 } from '../math/index.ts';
import type { BodyOptions, JointOptions, PhysicsOptions } from './index.ts';
import type { RayTouch } from './ray.ts';
import { settle } from './settle.ts';
import type { Shape } from './shapes.ts';

/** @internal What is said between the two. Bodies and joints go by numbers. */
export type Ask =
	| { do: 'add'; id: number; at: Vec3; turn: Quat; o: Omit<BodyOptions, 'shape'> & { shape: Shape | { from: NonNullable<Shape['mesh']>['from'] } } }
	| { do: 'join'; id: number; a: number; b: number; o: JointOptions }
	| { do: 'push' | 'turn' | 'place' | 'wake' | 'remove' | 'part' | 'motor' | 'set'; id: number; v?: unknown[] }
	| { do: 'ray'; id: number; from: Readonly<Vec3>; way: Readonly<Vec3>; far: number };
/** @internal `o`: only in the first. */
export interface Call { dt: number; asks: Ask[]; input: unknown; old?: Float32Array | undefined; o?: PhysicsOptions }
/** @internal `moved`: 14 numbers each: the body's, where it is, how it is turned, how fast it goes and spins. A number less than 0: it fell asleep. */
export interface Answer { moved: Float32Array; count: number; touches: [a: number, b: number, at: Vec3, normal: Vec3, speed: number][]; parts: [number, number][]; rays: [id: number, hit: (Omit<RayTouch, 'body'> & { body: number }) | null][]; ms: number; output: unknown }

/** A body in the worker, as it was at the last `update()`. */
export interface RemoteBody {
	/** What it is known by in the worker: see `servePhysics()`. */
	readonly id: number;
	readonly node: SceneNode;
	readonly velocity: Vec3;
	readonly spin: Vec3;
	readonly asleep: boolean;
	push(impulse: Readonly<Vec3>, at?: Readonly<Vec3>): void;
	turn(impulse: Readonly<Vec3>): void;
	place(position: Readonly<Vec3>, quaternion?: Readonly<Quat>): void;
	wake(): void;
	/** Changes its friction, bounce or share of gravity. */
	set(values: { readonly friction?: number; readonly bounce?: number; readonly gravity?: number }): void;
	remove(): void;
}
export interface RemoteJoint {
	/** A motor's speed (`undefined`: none) and strength. */
	motor(speed: number | undefined, strength?: number): void;
	remove(): void;
}
export interface RemotePhysics {
	add(node: SceneNode, options: BodyOptions): RemoteBody;
	join(a: RemoteBody, b: RemoteBody | null, options?: JointOptions): RemoteJoint;
	/** Puts the nodes where the bodies were last, and has the worker go on: call it once a frame. If it can't keep up, everything goes slower, but the page doesn't. */
	update(dt: number): void;
	onTouch?: ((a: RemoteBody, b: RemoteBody, hit: { readonly at: Vec3; readonly normal: Vec3; readonly speed: number }) => void) | undefined;
	onPart?: ((a: RemoteBody, b: RemoteBody) => void) | undefined;
	/** The nearest body along a ray, a frame or so later. */
	castRay(from: Readonly<Vec3>, direction: Readonly<Vec3>, far?: number): Promise<(Omit<RayTouch, 'body'> & { readonly body: RemoteBody }) | null>;
	/** Handed to the worker's own code with each update, and what that gave back last: keys that are pressed, say, and a car's speed. */
	input: unknown;
	readonly output: unknown;
	/** Milliseconds the worker took for the last update. */
	readonly ms: number;
	/** Ends the worker. */
	dispose(): void;
}

/** Physics in `worker`, whose code calls `servePhysics()`: `createRemotePhysics(new Worker(new URL('./physics.ts', import.meta.url), { type: 'module' }))`. */
export function createRemotePhysics(worker: Worker, options: PhysicsOptions = {}): RemotePhysics {
	/** `since`: the update that puts it elsewhere; where earlier ones have it is no longer so. */
	interface Own extends RemoteBody { asleep: boolean; since: number }
	const bodies = new Map<number, Own>(), driven = new Set<Own>(), rays = new Map<number, (hit: never) => void>(), done: Answer[] = [], free: Float32Array[] = [];
	let asks: Ask[] = [], next = 1, waiting = 0, sent = 0, taken = 0, owed = 0, first: PhysicsOptions | undefined = options, failed: Error | null = null;
	const whereOf = (node: SceneNode): { at: Vec3; turn: Quat } => {
		let top = node;
		while (top.parent) top = top.parent;
		top.updateWorldMatrices();
		const at: Vec3 = [0, 0, 0], turn: Quat = [0, 0, 0, 1];
		decomposeTRS(node.worldMatrix, at, turn, [1, 1, 1]);
		return { at, turn };
	};
	worker.addEventListener('message', ({ data }: MessageEvent<Answer>) => (waiting--, done.push(data)));
	worker.addEventListener('error', (e) => (failed = new Error(`ather3d: the physics worker failed: ${e.message || 'it could not be loaded'}`)));
	const take = ({ moved, count, touches, parts, rays: hits, ms, output }: Answer): void => {
		taken++;
		for (let i = 0; i < count; i++) {
			const o = i * 14, b = bodies.get(Math.abs(moved[o]!));
			if (!b || taken < b.since) continue;
			b.asleep = moved[o]! < 0;
			for (let k = 0; k < 3; k++) (b.velocity[k] = moved[o + 8 + k]!), (b.spin[k] = moved[o + 11 + k]!);
			settle(b.node, [moved[o + 1]!, moved[o + 2]!, moved[o + 3]!], [moved[o + 4]!, moved[o + 5]!, moved[o + 6]!, moved[o + 7]!]);
		}
		free.push(moved);
		remote.ms = ms;
		remote.output = output;
		for (const [a, b, at, normal, speed] of touches) if (bodies.has(a) && bodies.has(b)) remote.onTouch?.(bodies.get(a)!, bodies.get(b)!, { at, normal, speed });
		for (const [a, b] of parts) if (bodies.has(a) && bodies.has(b)) remote.onPart?.(bodies.get(a)!, bodies.get(b)!);
		for (const [id, hit] of hits) rays.get(id)?.((hit && bodies.has(hit.body) ? { ...hit, body: bodies.get(hit.body) } : null) as never), rays.delete(id);
	};
	const remote: { -readonly [K in keyof RemotePhysics]: RemotePhysics[K] } = {
		input: undefined,
		output: undefined,
		ms: 0,
		add(node, o) {
			const id = next++, tell = (what: 'push' | 'turn' | 'place' | 'wake' | 'set', ...v: unknown[]): void => void asks.push({ do: what, id, v });
			const { shape } = o;
			asks.push({ do: 'add', id, ...whereOf(node), o: { ...o, shape: shape.mesh ? { from: shape.mesh.from } : shape } });
			const body: Own = {
				id, node, velocity: [...(o.velocity ?? [0, 0, 0])] as Vec3, spin: [...(o.spin ?? [0, 0, 0])] as Vec3, asleep: false, since: 0,
				push: (...v) => tell('push', ...v),
				turn: (v) => tell('turn', v),
				place(p, q = whereOf(node).turn) {
					tell('place', p, q);
					settle(node, [...p] as Vec3, [...q] as Quat);
					body.since = sent + 1;
				},
				wake: () => tell('wake'),
				set: (v) => tell('set', v),
				remove: () => void (bodies.delete(id) && (driven.delete(body), asks.push({ do: 'remove', id }))),
			};
			bodies.set(id, body);
			if (o.kind === 'driven') driven.add(body);
			return body;
		},
		join(a, b, o = {}) {
			const id = next++;
			asks.push({ do: 'join', id, a: a.id, b: b?.id ?? 0, o });
			return { motor: (...v) => void asks.push({ do: 'motor', id, v }), remove: () => void asks.push({ do: 'part', id }) };
		},
		update(dt) {
			if (failed) throw failed;
			for (const a of done.splice(0)) take(a);
			owed += dt;
			// One more is ready for the worker while it is busy, so that it never waits for the page. What it misses beyond is left out.
			if (waiting > 1) return;
			for (const b of driven) {
				const { at, turn } = whereOf(b.node);
				asks.push({ do: 'place', id: b.id, v: [at, turn] });
			}
			const old = free.pop(), call: Call = { dt: Math.min(owed, 1 / 30), asks, input: remote.input, old };
			if (first) (call.o = first), (first = undefined);
			waiting++, sent++;
			worker.postMessage(call, old ? [old.buffer] : []);
			(asks = []), (owed = 0);
		},
		castRay(from, way, far = 1000) {
			const id = next++;
			asks.push({ do: 'ray', id, from, way, far });
			return new Promise((r) => rays.set(id, r as (hit: never) => void));
		},
		dispose: () => worker.terminate(),
	};
	return remote;
}
