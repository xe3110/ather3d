// Bodies, and what becomes of them: loaded when an agent first makes one.
import type { GeometryData, MeshAttachment, SceneNode } from 'ather3d/core';
import { decomposeTRS, type Quat, type Vec3 } from 'ather3d/math';
import { ball, box, capsule, compound, createPhysics, cylinder, hull, mesh, type Body, type BodyOptions, type Joint, type JointOptions, type Physics, type Shape } from 'ather3d/physics';
import { fitBody } from './fit.ts';
import type { BodySpec, JointSpec, NodeId, PoseT, SceneQuery, SimulateResult, Vec3T } from './protocol.ts';

/** What the session knows of the scene's physics. */
export interface PhysicsScene {
	readonly root: SceneNode;
	/** Those attached now. */
	readonly bodies: readonly (readonly [SceneNode, BodySpec])[];
	readonly joints: ReadonlyMap<string, JointSpec>;
	/** The app's own. */
	readonly live: Physics | undefined;
	idOf(node: SceneNode): NodeId;
	node(id: NodeId): SceneNode;
	madeOf(node: SceneNode): string | undefined;
}

function shapeOf(node: SceneNode, spec: BodySpec, made?: string): Shape {
	const { shape, size: [x, y, z], center, scale: [a, b, c] } = fitBody(node, spec, made), wide = Math.max(x, z) / 2;
	const own = (node.attachment as MeshAttachment | null)?.geometry?.value;
	if (shape === 'mesh') return mesh(own!, new Float32Array([a, 0, 0, 0, 0, b, 0, 0, 0, 0, c, 0, 0, 0, 0, 1]) as never);
	if (shape === 'hull') return hull(own!.positions.map((v, i) => v * [a, b, c][i % 3]!));
	const s = shape === 'ball' ? ball(Math.max(x, y, z) / 2) : shape === 'cylinder' ? cylinder(wide, y) : shape === 'capsule' ? capsule(wide, y) : box([x, y, z]);
	return center.some((v) => Math.abs(v) > 1e-6) ? compound([[s, center]]) : s;
}
export const optionsOf = (node: SceneNode, spec: BodySpec, made?: string): BodyOptions => {
	const { shape: _s, size: _z, ...rest } = spec;
	return { ...rest, shape: shapeOf(node, spec, made) };
};
const jointOf = ({ a: _a, b: _b, ...rest }: JointSpec): JointOptions => rest;

/** All instances' triangles as one mesh. */
function spread({ geometry: { value: g }, instances }: MeshAttachment): Pick<GeometryData, 'positions' | 'indices'> {
	if (!instances) return g;
	const n = g.positions.length / 3, count = instances.length / 16, positions = new Float32Array(n * 3 * count), indices = new Uint32Array(g.indices.length * count);
	for (let c = 0; c < count; c++) {
		const m = instances.subarray(c * 16);
		for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) positions[(c * n + i) * 3 + k] = m[k]! * g.positions[i * 3]! + m[4 + k]! * g.positions[i * 3 + 1]! + m[8 + k]! * g.positions[i * 3 + 2]! + m[12 + k]!;
		for (let i = 0; i < g.indices.length; i++) indices[c * g.indices.length + i] = g.indices[i]! + c * n;
	}
	return { positions, indices };
}

const brief = (v: ArrayLike<number>): number[] => Array.from(v, (x) => Math.round(x * 1e6) / 1e6 + 0);
/** The longest that one simulation may hold up the page, in milliseconds. */
const PATIENCE = 3000;

/** Lets a copy of the scene's physics run, and puts every node back. */
export function simulate(s: PhysicsScene, q: Extract<SceneQuery, { kind: 'simulate' }>): SimulateResult {
	const start = performance.now(), world = createPhysics(q.gravity ? { gravity: q.gravity } : {}), all = new Map<SceneNode, Body>(), was: [SceneNode, number[], number[]][] = [];
	const add = (n: SceneNode, o: BodyOptions): void => {
		if (o.kind !== 'fixed') was.push([n, [...n.position], [...n.quaternion]]);
		all.set(n, world.add(n, o));
	};
	for (const [n, spec] of s.bodies) add(n, optionsOf(n, spec, s.madeOf(n)));
	for (const b of s.live?.bodies ?? []) if (!all.has(b.node)) add(b.node, { shape: b.shape, kind: b.kind, mass: b.mass, friction: b.friction, bounce: b.bounce, gravity: b.gravity, velocity: [...b.velocity], spin: [...b.spin] });
	if (!q.loose) {
		const visit = (n: SceneNode): void => {
			if (!n.visible || all.has(n)) return;
			const a = n.attachment;
			if (a?.kind === 'mesh' && !a.geometry.isDisposed && (a.geometry.value.topology ?? 'triangles') === 'triangles' && a.geometry.value.indices.length) {
				const w = n.worldMatrix, [x, y, z] = [0, 4, 8].map((k) => Math.hypot(w[k]!, w[k + 1]!, w[k + 2]!)) as Vec3T;
				world.add(n, { kind: 'fixed', shape: mesh(spread(a), new Float32Array([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]) as never) });
			}
			n.children.forEach(visit);
		};
		visit(s.root);
	}
	const bodyOf = (id: NodeId): Body => {
		const b = all.get(s.node(id));
		if (!b) throw new Error(`"${id}" is not a body: give it one first`);
		return b;
	};
	for (const j of s.joints.values()) if (all.has(s.node(j.a)) && (!j.b || all.has(s.node(j.b)))) world.join(bodyOf(j.a), j.b ? bodyOf(j.b) : null, jointOf(j));
	for (const p of q.push ?? []) bodyOf(p.node).push(p.impulse, p.at);

	const touches: SimulateResult['touches'][number][] = [], moving = world.bodies.filter((b) => b.kind === 'moving'), steps = Math.max(1, Math.round((q.seconds ?? 5) * 60));
	let step = 0, rest = false;
	world.onTouch = (a, b, hit) => {
		if (touches.length < 40) touches.push({ a: s.idOf(a.node), b: s.idOf(b.node), at: brief(hit.at) as Vec3T, speed: Math.round(hit.speed * 1e3) / 1e3, time: Math.round((step / 60) * 1e3) / 1e3 });
	};
	try {
		while (step < steps && !rest) {
			world.step();
			step++;
			if (step % 10 === 0) {
				rest = moving.every((b) => b.asleep);
				if (performance.now() - start > PATIENCE) break;
			}
		}
		world.update(1 / 60);
		const poses: PoseT[] = [];
		for (const [n, p, r] of was) {
			if (all.get(n)!.kind !== 'moving') continue;
			const off = Math.max(...p.map((v, k) => Math.abs(v - n.position[k]!)), 1 - Math.abs(r.reduce((t, v, k) => t + v * n.quaternion[k]!, 0)));
			if (off > 1e-5) poses.push({ id: s.idOf(n), position: brief(n.position) as Vec3T, quaternion: brief(n.quaternion) as PoseT['quaternion'] });
		}
		return { seconds: Math.round((step / 60) * 1e3) / 1e3, atRest: rest, poses, touches, ms: Math.round(performance.now() - start) };
	} finally {
		for (const [n, p, r] of was) n.setPosition(p[0]!, p[1]!, p[2]!), n.setQuaternion(r[0]!, r[1]!, r[2]!, r[3]!);
		s.root.updateWorldMatrices();
	}
}

/** Keeps the app's own physics as the session has it: bodies and joints come, go and are put where their nodes were put. */
export class LivePhysics {
	private readonly _bodies = new Map<SceneNode, { spec: BodySpec; body: Body }>();
	private readonly _joints = new Map<string, { spec: JointSpec; joint: Joint; a: Body; b: Body | null }>();

	/** `moved`: nodes that an agent put elsewhere. */
	sync(s: PhysicsScene, moved: Iterable<SceneNode>): void {
		const live = s.live!, want = new Map(s.bodies);
		for (const [n, { spec, body }] of this._bodies) if (want.get(n) !== spec) body.remove(), this._bodies.delete(n);
		for (const [n, spec] of want) if (!this._bodies.has(n)) this._bodies.set(n, { spec, body: live.add(n, optionsOf(n, spec, s.madeOf(n))) });
		for (const n of moved) {
			const at: Vec3 = [0, 0, 0], turn: Quat = [0, 0, 0, 1];
			decomposeTRS(n.worldMatrix, at, turn, [1, 1, 1]);
			live.bodies.find((b) => b.node === n)?.place(at, turn);
		}
		const of = (id: NodeId): Body | undefined => live.bodies.find((b) => b.node === s.node(id));
		for (const [id, j] of this._joints) if (s.joints.get(id) !== j.spec || !live.bodies.includes(j.a) || (j.b && !live.bodies.includes(j.b))) j.joint.remove(), this._joints.delete(id);
		for (const [id, spec] of s.joints) {
			if (this._joints.has(id)) continue;
			const a = of(spec.a), b = spec.b ? of(spec.b) : null;
			if (a && b !== undefined) this._joints.set(id, { spec, a, b, joint: live.join(a, b, jointOf(spec)) });
		}
	}
}
