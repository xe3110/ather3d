import { SceneNode, type GeometryData, type LightAttachment, type MaterialData, type MeshAttachment, type NodeAttachment, type ResourceHandle, type SceneGraph } from 'ather3d/core';
import { composeInstanceMatrices, createMat4, decomposeTRS, instancedBoundsAABB, invertMat4, multiplyMat4, transformAABB, type AABB, type Mat4 } from 'ather3d/math';
import type { Physics } from 'ather3d/physics';
import { createBoxGeometry, createSphereGeometry, instanceCountOf, registerMaterial, uploadGeometry, type FrameStats, type Renderer } from 'ather3d/renderer';
import { Raycaster, type RaycastHit } from 'ather3d/spatial';
import { useRectAreaLights, useRectAreaLightShadows } from 'ather3d/shading';
import type { TextureDescriptor } from 'ather3d/hal';
import { generateSceneCode, unifiedDiff, type CodegenExtras, type CodegenNode, type CodegenResource } from './codegen.ts';
import { fitBody } from './fit.ts';
import type { LivePhysics, PhysicsScene } from './physics.ts';
import {
	BRIDGE_PROTOCOL_VERSION,
	BridgeRequestError,
	MATERIAL_FIELDS,
	SHAPES,
	type ApplyResult,
	type AttachmentSnapshot,
	type AttachmentSpec,
	type AuditFinding,
	type AuditOptions,
	type AuditReport,
	type BakeParams,
	type BakeResult,
	type BodySpec,
	type BoundsT,
	type DiffExport,
	type Edit,
	type FindParams,
	type FindResult,
	type FrameSample,
	type GeometryPrimitive,
	type HistoryResult,
	type InstanceSpec,
	type JointSpec,
	type LightShadowT,
	type LightSnapshot,
	type LightSpec,
	type MaterialSpec,
	type MaterialT,
	type MemoryReport,
	type Mutation,
	type NodeId,
	type NodeInspection,
	type NodePatch,
	type NodeSnapshot,
	type NodeSpec,
	type QueryResult,
	type RaycastParams,
	type RaycastResult,
	type ResourceId,
	type ResourceSnapshot,
	type SceneQuery,
	type SceneSnapshot,
	type SceneStats,
	type SlimSnapshot,
	type TextureInfo,
	type Vec3T,
	type ViewSpec,
} from './protocol.ts';

export interface DevtoolsSessionOptions {
	readonly scene: SceneGraph;
	/** Enables GPU uploads for created geometry plus frame/shader/texture instrumentation. */
	readonly renderer?: Renderer;
	/** Share the app's raycaster so BVH caches (and the `missing-bvh` audit) reflect the app. */
	readonly raycaster?: Raycaster;
	/** Headless measuring: `scene.measure` renders a frame from this camera instead of awaiting the app's next frame. */
	readonly measure?: { readonly camera: SceneNode; readonly aspect: number };
	/** The app's physics, if it has one: agents' bodies and joints then join it. Without it, they are only simulated on request. */
	readonly physics?: Physics;
	readonly readOnly?: boolean;
	readonly appName?: string;
}

interface Undoable {
	undo(): void;
	redo(): void;
}

interface Transaction {
	readonly id: number;
	readonly label: string;
	readonly mutations: readonly Mutation[];
	readonly steps: readonly Undoable[];
}

type AnyHandle = ResourceHandle<GeometryData> | ResourceHandle<MaterialData>;
type Creation = CodegenResource['creation'];

const DEG = Math.PI / 180;
const MAX_HISTORY = 100;
/** Max wait for the app's next instrumented frame (rAF stops in background tabs). */
const MEASURE_TIMEOUT_MS = 500;

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const vec3 = (v: ArrayLike<number>): Vec3T => [v[0]!, v[1]!, v[2]!];
const bounds = (b: AABB): BoundsT => ({ min: vec3(b.min), max: vec3(b.max) });
const invalid = (message: string): never => {
	throw new BridgeRequestError('invalid', message);
};

function finiteTuple(v: unknown, len: number, what: string): number[] {
	if (!Array.isArray(v) || v.length !== len || !v.every((c) => typeof c === 'number' && Number.isFinite(c))) {
		invalid(`${what} must be an array of ${len} finite numbers`);
	}
	return v as number[];
}

const LIGHT_KINDS: ReadonlySet<string> = new Set(['directional-light', 'point-light', 'spot-light', 'rect-area-light', 'ambient-light', 'hemisphere-light', 'light-probe', 'reflection-probe']);
/** The first SH coefficient of uniform radiance 1 (√(4π) × Y00 = 2√π); a probe's other coefficients are then 0. */
const SH_UNIFORM = 2 * Math.sqrt(Math.PI);
const isLight = (a: NodeAttachment | null): a is LightAttachment => a !== null && LIGHT_KINDS.has(a.kind);

/** Copies a light attachment into its wire form (fresh arrays, nothing shared with the scene). */
function lightSnapshot(a: LightAttachment): LightSnapshot {
	switch (a.kind) {
		case 'hemisphere-light':
			return { kind: a.kind, skyColor: vec3(a.skyColor), groundColor: vec3(a.groundColor), intensity: a.intensity };
		case 'ambient-light':
			return { kind: a.kind, color: vec3(a.color), intensity: a.intensity };
		case 'light-probe':
			return { kind: a.kind, sh: Array.from(a.sh), intensity: a.intensity, ...(a.radius !== undefined ? { radius: a.radius } : {}) };
		case 'reflection-probe':
			return { kind: a.kind, size: vec3(a.size), intensity: a.intensity ?? 1, ...(a.blend !== undefined ? { blend: a.blend } : {}), ...(a.live ? { live: true } : {}) };
		case 'point-light':
			return { ...a, color: vec3(a.color) };
		case 'rect-area-light':
			return {
				kind: a.kind,
				color: vec3(a.color),
				intensity: a.intensity,
				width: a.width,
				height: a.height,
				...(a.target ? { target: vec3(a.target) } : {}),
				...(a.castShadow ? { castShadow: true } : {}),
				...(a.shadow ? { shadow: { ...a.shadow } } : {}),
			};
		case 'directional-light':
		case 'spot-light':
			return { ...a, color: vec3(a.color), ...(a.target ? { target: vec3(a.target) } : {}), ...(a.shadow ? { shadow: { ...a.shadow } } : {}) };
	}
}

/** Validates a light spec and builds the ather3d attachment, filling the documented defaults. */
function lightFromSpec(spec: LightSpec): LightAttachment {
	const color = (v: unknown, what: string): Vec3T => (v === undefined ? [1, 1, 1] : (finiteTuple(v, 3, what) as Vec3T));
	const nonNeg = (v: unknown, what: string): number => {
		if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) invalid(`${what} must be a finite number ≥ 0`);
		return v as number;
	};
	const intensity = spec.intensity === undefined ? 1 : nonNeg(spec.intensity, 'intensity');
	const opt = <K extends string>(key: K, v: unknown, what: string): { [P in K]?: number } =>
		(v === undefined ? {} : { [key]: nonNeg(v, what) }) as { [P in K]?: number };
	const shadow = (v: unknown): { shadow?: LightShadowT } => {
		if (v === undefined) return {};
		if (typeof v !== 'object' || v === null) invalid('shadow must be an object');
		const o = v as Record<string, unknown>;
		const out: Record<string, number> = {};
		for (const k of ['bias', 'normalBias', 'intensity', 'extent', 'near', 'far', 'mapSize']) if (o[k] !== undefined) out[k] = nonNeg(o[k], `shadow.${k}`);
		if (out['mapSize'] !== undefined && !(Number.isInteger(out['mapSize']) && out['mapSize'] >= 16 && out['mapSize'] <= 8192)) invalid('shadow.mapSize must be an integer from 16 to 8192');
		return { shadow: out };
	};
	switch (spec.kind) {
		case 'directional-light':
			return {
				kind: spec.kind,
				color: color(spec.color, 'color'),
				intensity,
				castShadow: spec.castShadow ?? false,
				...(spec.target ? { target: finiteTuple(spec.target, 3, 'target') as Vec3T } : {}),
				...shadow(spec.shadow),
			};
		case 'point-light':
			return { kind: spec.kind, color: color(spec.color, 'color'), intensity, ...opt('range', spec.range, 'range'), ...opt('decay', spec.decay, 'decay') };
		case 'spot-light': {
			if (spec.penumbra !== undefined && !(spec.penumbra >= 0 && spec.penumbra <= 1)) invalid('penumbra must be in [0, 1]');
			if (spec.angle !== undefined && !(spec.angle > 0 && spec.angle < Math.PI / 2)) invalid('angle must be in (0, π/2) radians');
			return {
				kind: spec.kind,
				color: color(spec.color, 'color'),
				intensity,
				castShadow: spec.castShadow ?? false,
				...(spec.target ? { target: finiteTuple(spec.target, 3, 'target') as Vec3T } : {}),
				...opt('angle', spec.angle, 'angle'),
				...opt('penumbra', spec.penumbra, 'penumbra'),
				...opt('range', spec.range, 'range'),
				...opt('decay', spec.decay, 'decay'),
				...shadow(spec.shadow),
			};
		}
		case 'rect-area-light': {
			const size = (v: unknown, what: string): number => {
				if (v === undefined) return 10;
				if (typeof v !== 'number' || !(v > 0) || !Number.isFinite(v)) invalid(`${what} must be a finite number > 0`);
				return v as number;
			};
			// Its code, which the renderer otherwise asks the app for (it loads on demand).
			void useRectAreaLights();
			if (spec.castShadow !== undefined && typeof spec.castShadow !== 'boolean') invalid('castShadow must be a boolean');
			if (spec.castShadow) void useRectAreaLightShadows();
			return {
				kind: spec.kind,
				color: color(spec.color, 'color'),
				intensity,
				width: size(spec.width, 'width'),
				height: size(spec.height, 'height'),
				...(spec.target ? { target: finiteTuple(spec.target, 3, 'target') as Vec3T } : {}),
				...(spec.castShadow ? { castShadow: true } : {}),
				...shadow(spec.shadow),
			};
		}
		case 'ambient-light':
			return { kind: spec.kind, color: color(spec.color, 'color'), intensity };
		case 'hemisphere-light':
			return { kind: spec.kind, skyColor: color(spec.skyColor, 'skyColor'), groundColor: color(spec.groundColor, 'groundColor'), intensity };
		case 'light-probe':
			return { kind: spec.kind, sh: spec.sh === undefined ? [SH_UNIFORM, SH_UNIFORM, SH_UNIFORM, ...new Array<number>(24).fill(0)] : [...finiteTuple(spec.sh, 27, 'sh')], intensity, ...opt('radius', spec.radius, 'radius') };
		case 'reflection-probe': {
			const size = spec.size === undefined ? invalid('reflection-probe.size is required') : (finiteTuple(spec.size, 3, 'size') as Vec3T);
			if (size.some((v) => v <= 0)) invalid('size must be positive');
			if (spec.live !== undefined && typeof spec.live !== 'boolean') invalid('live must be a boolean');
			return { kind: spec.kind, size, intensity, ...opt('blend', spec.blend, 'blend'), ...(spec.live ? { live: true } : {}) };
		}
	}
}

function parseMask(mask: string, what: string): bigint {
	try {
		const value = BigInt(mask);
		if (value < 0n || value >= 1n << 64n) throw new RangeError();
		return value;
	} catch {
		return invalid(`${what} must be a decimal or 0x-hex 64-bit unsigned integer string`);
	}
}

const FIELDS = Object.entries(MATERIAL_FIELDS) as [keyof MaterialSpec, string | readonly (string | number)[]][];

/** The fields that can be set, of those that are. */
function materialOf(m: MaterialData): MaterialT {
	const from = m as unknown as Record<string, unknown>;
	return Object.fromEntries(FIELDS.flatMap(([k]) => (from[k] === undefined ? [] : [[k, Array.isArray(from[k]) ? [...(from[k] as number[])] : from[k]]]))) as unknown as MaterialT;
}

/** Fails on fields that aren't there, or hold what they can't. Colors past 1 pass: the audit points them out. */
function checkMaterial(m: MaterialSpec): MaterialSpec {
	for (const [k, v] of Object.entries(m)) {
		const takes = (MATERIAL_FIELDS as Record<string, string | readonly (string | number)[]>)[k];
		if (takes === undefined) invalid(`unknown material field "${k}"`);
		else if (takes === 'rgba' || takes === 'rgb') finiteTuple(v, takes.length, k);
		else if (takes === 'boolean') typeof v === 'boolean' || invalid(`${k} must be true or false`);
		else if (typeof takes[0] === 'string') (takes as readonly unknown[]).includes(v) || invalid(`${k} must be one of ${(takes as readonly string[]).join(', ')}`);
		else if (typeof v !== 'number' || !(v >= +takes[0]! && v <= +takes[1]!)) invalid(`${k} must be a number from ${takes[0]} to ${takes[1]}`);
	}
	return m;
}

/** Fails on a shape whose numbers can't make one, or make too much. */
function checkShape(g: GeometryPrimitive): void {
	const points = (v: unknown, size: number, least: number, what: string): void => {
		if (!Array.isArray(v) || v.length < least || v.length > 10_000) invalid(`${what} must be ${least} to 10,000 points`);
		(v as unknown[]).forEach((p, i) => finiteTuple(p, size, `${what}[${i}]`));
	};
	let parts = 1;
	const { primitive, ...rest } = g as { primitive: string } & Record<string, unknown>, simple = (SHAPES as Record<string, Record<string, unknown>>)[primitive];
	const lists: Record<string, readonly string[]> = { lathe: ['points', 'segments', 'arc'], tube: ['path', 'radius', 'radialSegments', 'closed'], extrude: ['outline', 'depth', 'holes', 'bevel'] };
	const takes = simple ? Object.keys(simple) : lists[primitive];
	if (!takes) invalid(`unknown primitive "${primitive}"`);
	for (const [k, v] of Object.entries(rest)) {
		if (!takes!.includes(k)) invalid(`${primitive} has no "${k}": it takes ${takes!.join(', ')}`);
		if (k === 'closed' || k === 'openEnded') typeof v === 'boolean' || invalid(`${k} must be true or false`);
		else if (k === 'points' || k === 'outline') points(v, 2, k === 'points' ? 2 : 3, k);
		else if (k === 'path') points(v, 3, 2, k);
		else if (k === 'holes') Array.isArray(v) ? v.forEach((h, i) => points(h, 2, 3, `holes[${i}]`)) : invalid('holes must be a list of outlines');
		else if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) invalid(`${k} must be a number ≥ 0`);
		else if (/egments/.test(k)) Number.isInteger(v) && v >= 1 && v <= 4096 ? (parts *= v) : invalid(`${k} must be a whole number from 1 to 4096`);
	}
	if (parts > 1_000_000) invalid('at most 1,000,000 segments in all');
	if (primitive === 'lathe') points(rest['points'], 2, 2, 'points');
	if (primitive === 'tube') points(rest['path'], 3, 2, 'path');
	if (primitive === 'extrude') points(rest['outline'], 2, 3, 'outline');
}

const BODY: Readonly<Record<string, readonly string[] | 'boolean' | 'vec3' | 'number' | 'least 0'>> = {
	kind: ['moving', 'fixed', 'driven'], shape: ['box', 'ball', 'cylinder', 'capsule', 'hull', 'mesh'], size: 'vec3', mass: 'least 0', density: 'least 0', friction: 'least 0', bounce: 'least 0', drag: 'least 0', spinDrag: 'least 0',
	gravity: 'number', upright: 'boolean', sensor: 'boolean', velocity: 'vec3', spin: 'vec3',
};
const JOINT: typeof BODY = { kind: ['ball', 'hinge', 'slide', 'fixed', 'rope', 'spring'], at: 'vec3', to: 'vec3', axis: 'vec3', min: 'number', max: 'number', length: 'least 0', swings: 'least 0', damping: 'least 0', speed: 'number', strength: 'least 0', collide: 'boolean' };
/** Fails on a field that `table` doesn't know, or whose value it doesn't take. */
function checkFields(what: string, spec: object, table: typeof BODY): void {
	for (const [k, v] of Object.entries(spec)) {
		const takes = table[k];
		if (takes === undefined) invalid(`${what} has no "${k}": it takes ${Object.keys(table).join(', ')}`);
		else if (takes === 'vec3') finiteTuple(v, 3, `${what}.${k}`);
		else if (takes === 'boolean') typeof v === 'boolean' || invalid(`${what}.${k} must be true or false`);
		else if (typeof takes !== 'string') takes.includes(v as string) || invalid(`${what}.${k} must be one of ${takes.join(', ')}`);
		else if (typeof v !== 'number' || !Number.isFinite(v) || (takes === 'least 0' && v < 0)) invalid(`${what}.${k} must be a finite number${takes === 'least 0' ? ' ≥ 0' : ''}`);
	}
	const size = (spec as BodySpec).size;
	if (size?.some((v) => v <= 0)) invalid(`${what}.size must be positive`);
	if ((spec as BodySpec).mass === 0 || (spec as BodySpec).density === 0) invalid(`${what}: mass and density must be positive`);
}
function plainData(v: unknown): Record<string, unknown> {
	let text = '';
	try {
		if (typeof v === 'object' && !Array.isArray(v)) text = JSON.stringify(v);
	} catch {
		// Not plain: told below.
	}
	if (!text || text.length > 65536) invalid('extras must be an object of plain data, at most 64 KiB');
	return JSON.parse(text) as Record<string, unknown>;
}

/** Code that only some requests need, once it is loaded. */
interface Parts {
	shapes?: typeof import('./shapes.ts');
	solids?: typeof import('./solids.ts');
	models?: typeof import('./models.ts');
	physics?: typeof import('./physics.ts');
	nav?: typeof import('./nav.ts');
	ik?: typeof import('./ik.ts');
	view?: typeof import('./view.ts');
	light?: typeof import('./light.ts');
}
const LOAD: { [K in keyof Parts]-?: () => Promise<NonNullable<Parts[K]>> } = {
	shapes: () => import('./shapes.ts'),
	solids: () => import('./solids.ts'),
	models: () => import('./models.ts'),
	physics: () => import('./physics.ts'),
	nav: () => import('./nav.ts'),
	ik: () => import('./ik.ts'),
	view: () => import('./view.ts'),
	light: () => import('./light.ts'),
};
const SOLID = ['join', 'cut', 'common'];
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Scene-side devtools session: stable ids, snapshots, transactional mutations with
 * undo/redo, instrumentation, audits and raycasts over a live `ather3d` scene.
 * Dev-only — never import this from production code paths.
 */
export class DevtoolsSession implements Disposable {
	readonly scene: SceneGraph;
	readonly readOnly: boolean;
	readonly appName: string;

	private readonly _renderer: Renderer | undefined;
	private readonly _raycaster: Raycaster;
	private readonly _measure: DevtoolsSessionOptions['measure'];
	private readonly _nodeIds = new WeakMap<SceneNode, NodeId>();
	private readonly _nodesById = new Map<NodeId, SceneNode>();
	private readonly _resIds = new WeakMap<object, ResourceId>();
	private readonly _resById = new Map<ResourceId, AnyHandle>();
	private readonly _resKind = new WeakMap<object, 'geometry' | 'material'>();
	private readonly _creations = new Map<ResourceId, Creation>();
	/** Extra refs held by devtools so undo history can never resurrect a destroyed handle. */
	private readonly _held = new Set<AnyHandle>();
	private readonly _instanceSpecs = new WeakMap<object, readonly InstanceSpec[]>();
	private readonly _parts: Parts = {};
	private readonly _bodies = new Map<SceneNode, BodySpec>();
	private readonly _joints = new Map<string, JointSpec>();
	private _jointSeq = 1;
	private readonly _physics: Physics | undefined;
	private _livePhysics: LivePhysics | undefined;
	/** Nodes put elsewhere since the app's physics was last told. */
	private readonly _moved = new Set<SceneNode>();
	private _view: ViewSpec = {};
	private _liveLight: { update(): void; refresh(): void; dispose(): void } | null = null;
	/** Materials of the app's that agents changed, and which fields. */
	private readonly _changed = new Map<ResourceId, Set<string>>();
	private _baked: { options: BakeParams; was: Map<SceneNode, [before: MeshAttachment, after: MeshAttachment]>; probes: ReadonlySet<SceneNode> } | null = null;
	private _baking = false;
	private readonly _bakes: (() => void)[] = [];
	/** While edits are only tried out: nothing reaches the GPU, the app's physics or the renderer. */
	private _trying = false;
	private readonly _newHolds: AnyHandle[] = [];
	private _lastFrameAt = -Infinity;
	private _nodeSeq = 1;
	private _resSeq = 1;
	private _txSeq = 1;
	private readonly _undo: Transaction[] = [];
	private readonly _redo: Transaction[] = [];
	private readonly _before: string;

	private readonly _frames: FrameSample[] = [];
	private _framesObserved = 0;
	private _shaderCompilations = 0;
	private readonly _textures = new Map<number, TextureDescriptor>();
	private readonly _bvhTimes: number[] = [];
	private _bvhQueries = 0;
	private _bvhBuilt = 0;
	private _frameWaiters: Array<(s: FrameSample) => void> = [];
	private readonly _restore: Array<() => void> = [];
	private _disposed = false;

	constructor(options: DevtoolsSessionOptions) {
		this.scene = options.scene;
		this._renderer = options.renderer;
		this._raycaster = options.raycaster ?? new Raycaster();
		this._measure = options.measure;
		this._physics = options.physics;
		this.readOnly = options.readOnly ?? false;
		this.appName = options.appName ?? 'ather3d-app';
		this._nodeIds.set(this.scene.root, 'root');
		this._nodesById.set('root', this.scene.root);
		if (this._renderer) this._instrument(this._renderer);
		this._before = this._sceneCode();
	}

	get backendKind(): SceneStats['backend'] {
		return this._renderer?.backend.kind ?? 'unknown';
	}

	// ------------------------------------------------------------------ ids

	private _idOf(node: SceneNode): NodeId {
		let id = this._nodeIds.get(node);
		if (id === undefined) {
			while (this._nodesById.has(`n${this._nodeSeq}`)) this._nodeSeq++;
			id = `n${this._nodeSeq++}`;
			this._nodeIds.set(node, id);
			this._nodesById.set(id, node);
		}
		return id;
	}

	private _resIdOf(handle: AnyHandle, kind: 'geometry' | 'material'): ResourceId {
		let id = this._resIds.get(handle);
		if (id === undefined) {
			id = `r${handle.id}`;
			while (this._resById.has(id)) id = `r${handle.id}_${this._resSeq++}`;
			this._resIds.set(handle, id);
			this._resById.set(id, handle);
			this._resKind.set(handle, kind);
		}
		return id;
	}

	private _node(id: NodeId): SceneNode {
		// Only a node of the app's that nobody asked about yet has no id: then all are given one.
		if (!this._nodesById.has(id)) this._walk(() => {});
		return this._nodesById.get(id) ?? invalid(`unknown node id "${id}"`);
	}

	private _isAttached(node: SceneNode): boolean {
		let cur: SceneNode | null = node;
		while (cur !== null) {
			if (cur === this.scene.root) return true;
			cur = cur.parent;
		}
		return false;
	}

	/** Depth-first pre-order walk that also assigns ids to app-created nodes/resources. */
	private _walk(visit: (node: SceneNode, depth: number) => void): void {
		const rec = (n: SceneNode, depth: number): void => {
			this._idOf(n);
			if (n.attachment?.kind === 'mesh') {
				this._resIdOf(n.attachment.geometry, 'geometry');
				this._resIdOf(n.attachment.material, 'material');
			}
			visit(n, depth);
			for (const c of n.children) rec(c, depth + 1);
		};
		rec(this.scene.root, 0);
	}

	private _meshes(): Array<{ node: SceneNode; attachment: MeshAttachment; visible: boolean }> {
		const out: Array<{ node: SceneNode; attachment: MeshAttachment; visible: boolean }> = [];
		const rec = (n: SceneNode, visible: boolean): void => {
			const v = visible && n.visible;
			if (n.attachment?.kind === 'mesh') out.push({ node: n, attachment: n.attachment, visible: v });
			for (const c of n.children) rec(c, v);
		};
		rec(this.scene.root, true);
		return out;
	}

	// ------------------------------------------------------------------ snapshots

	private _attachmentSnapshot(a: NodeAttachment | null): AttachmentSnapshot | null {
		if (a === null) return null;
		switch (a.kind) {
			case 'mesh':
				return {
					kind: 'mesh',
					geometry: this._resIdOf(a.geometry, 'geometry'),
					material: this._resIdOf(a.material, 'material'),
					castShadow: a.castShadow,
					receiveShadow: a.receiveShadow,
					instanceCount: a.instances ? instanceCountOf(a) : null,
					triangles: a.geometry.isDisposed ? 0 : (a.geometry.value.indices.length / 3) * instanceCountOf(a),
				};
			case 'camera':
				return { kind: 'camera', fovDeg: a.fovRad / DEG, near: a.near, far: a.far, reverseZ: a.reverseZ, ...(a.ortho ? { ortho: a.ortho } : {}) };
			default:
				return lightSnapshot(a);
		}
	}

	private _worldBounds(n: SceneNode): BoundsT | null {
		const a = n.attachment;
		if (a?.kind !== 'mesh' || a.geometry.isDisposed) return null;
		const out: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
		if (a.instances) instancedBoundsAABB(out, a.geometry.value.bounds, n.worldMatrix, a.instances);
		else transformAABB(out, a.geometry.value.bounds, n.worldMatrix);
		return bounds(out);
	}

	private _nodeSnapshot(n: SceneNode): NodeSnapshot {
		return {
			id: this._idOf(n),
			name: n.name,
			parent: n.parent ? this._idOf(n.parent) : null,
			children: n.children.map((c) => this._idOf(c)),
			position: vec3(n.position),
			quaternion: [...n.quaternion],
			scale: vec3(n.scale),
			visible: n.visible,
			layerMask: `0x${n.layerMask.toString(16)}`,
			worldBounds: this._worldBounds(n),
			attachment: this._attachmentSnapshot(n.attachment),
			...this._more(n),
		};
	}

	/** Its body and its extras, if it has any. */
	private _more(n: SceneNode): { body?: BodySpec; extras?: Record<string, unknown> } {
		const live = this._bodies.has(n) ? undefined : this._physics?.bodies.find((b) => b.node === n);
		const body = this._bodies.get(n) ?? (live && { kind: live.kind, mass: live.mass, friction: live.friction, bounce: live.bounce });
		let extras: Record<string, unknown> | undefined;
		if (n.extras && Object.keys(n.extras).length) {
			try {
				extras = plainData(n.extras);
			} catch {
				// The app keeps something there that can't be sent.
			}
		}
		return { ...(body ? { body } : {}), ...(extras ? { extras } : {}) };
	}

	private _tail(): Pick<SceneSnapshot, 'joints' | 'view'> {
		const joints = [...this._joints].filter(([, j]) => this._isAttached(this._node(j.a)) && (!j.b || this._isAttached(this._node(j.b)))).map(([id, j]) => ({ id, ...j }));
		return { ...(joints.length ? { joints } : {}), ...(Object.keys(this._view).length ? { view: this._view } : {}) };
	}

	private _resourceSnapshot(id: ResourceId, h: AnyHandle): ResourceSnapshot {
		const kind = this._resKind.get(h) ?? 'geometry';
		const base = {
			id,
			kind,
			label: h.label,
			byteLength: h.byteLength,
			refCount: h.refCount,
			disposed: h.isDisposed,
			createdBy: this._creations.has(id) ? ('devtools' as const) : ('app' as const),
		};
		if (h.isDisposed) return base;
		if (kind === 'geometry') {
			const g = h.value as GeometryData;
			return { ...base, triangles: g.indices.length / 3, vertexCount: g.positions.length / 3, bounds: bounds(g.bounds) };
		}
		return { ...base, material: materialOf(h.value as MaterialData) };
	}

	snapshot(): SceneSnapshot {
		this.scene.update();
		const nodes: NodeSnapshot[] = [];
		this._walk((n) => nodes.push(this._nodeSnapshot(n)));
		while (this._nodesById.has(`n${this._nodeSeq}`)) this._nodeSeq++;
		return {
			protocol: BRIDGE_PROTOCOL_VERSION,
			rootId: 'root',
			nodes,
			resources: [...this._resById].map(([id, h]) => this._resourceSnapshot(id, h)),
			nextNodeSeq: this._nodeSeq,
			nextResourceSeq: this._resSeq,
			...this._tail(),
		};
	}

	/** What scripts start from: only what differs from the defaults. */
	slim(): SlimSnapshot {
		const nodes: SlimSnapshot['nodes'][number][] = [];
		this._walk((n) => {
			const a = this._attachmentSnapshot(n.attachment), p = n.position, q = n.quaternion, s = n.scale, inst = n.attachment?.kind === 'mesh' && n.attachment.instances && !n.attachment.geometry.isDisposed ? n.attachment : null;
			let box: BoundsT | undefined;
			if (inst) {
				const b: AABB = { min: [0, 0, 0], max: [0, 0, 0] }, one = createMat4();
				one[0] = one[5] = one[10] = one[15] = 1;
				instancedBoundsAABB(b, inst.geometry.value.bounds, one, inst.instances!);
				box = bounds(b);
			}
			nodes.push({
				id: this._idOf(n),
				...(n.name ? { name: n.name } : {}),
				...(n.parent ? { parent: this._idOf(n.parent) } : {}),
				...(p[0] || p[1] || p[2] ? { position: vec3(p) } : {}),
				...(q[0] || q[1] || q[2] || q[3] !== 1 ? { quaternion: [...q] as NodeSnapshot['quaternion'] } : {}),
				...(s[0] !== 1 || s[1] !== 1 || s[2] !== 1 ? { scale: vec3(s) } : {}),
				...(n.visible ? {} : { visible: false }),
				...(a ? { attachment: a } : {}),
				...(box ? { bounds: box } : {}),
				...this._more(n),
			});
		});
		while (this._nodesById.has(`n${this._nodeSeq}`)) this._nodeSeq++;
		return {
			protocol: BRIDGE_PROTOCOL_VERSION,
			rootId: 'root',
			nodes,
			resources: [...this._resById].filter(([, h]) => !h.isDisposed).map(([id, h]) => {
				const { kind, label, byteLength, triangles, material, bounds: box } = this._resourceSnapshot(id, h);
				return { id, kind, label, byteLength, ...(triangles !== undefined ? { triangles } : {}), ...(material ? { material } : {}), ...(box ? { bounds: box } : {}) };
			}),
			nextNodeSeq: this._nodeSeq,
			nextResourceSeq: this._resSeq,
			...this._tail(),
		};
	}

	/** The nodes that match, briefly: for a look at a big scene. */
	find({ name, kind, under, near, limit = 50, skip = 0 }: FindParams = {}): FindResult {
		this.scene.update();
		const within = under === undefined ? null : this._node(under), part = name?.toLowerCase(), found: SceneNode[] = [];
		if (near) finiteTuple(near.at, 3, 'near.at');
		let of = 0;
		const visit = (n: SceneNode, inside: boolean): void => {
			of++;
			this._idOf(n);
			const a = n.attachment, is = kind === undefined || (kind === 'group' ? !a : kind === 'body' ? !!this._more(n).body : kind === 'light' ? isLight(a) : a?.kind === kind);
			let ok = inside && is && (part === undefined || n.name.toLowerCase().includes(part));
			if (ok && near) {
				const w = n.worldMatrix, at: Vec3T = [w[12]!, w[13]!, w[14]!], b = this._worldBounds(n) ?? { min: at, max: at };
				ok = Math.hypot(...near.at.map((v, k) => Math.max(b.min[k]! - v, 0, v - b.max[k]!))) <= near.radius;
			}
			if (ok) found.push(n);
			for (const c of n.children) visit(c, inside || n === within);
		};
		visit(this.scene.root, !within);
		const short = (v: ArrayLike<number>): number[] => Array.from(v, (x) => Math.round(x * 1e4) / 1e4);
		return {
			total: found.length,
			of,
			nodes: found.slice(skip, skip + Math.min(Math.max(limit, 1), 1000)).map((n) => {
				const { worldBounds: b, attachment: a, quaternion: q, scale, visible, children, body, extras } = this._nodeSnapshot(n);
				return {
					id: this._idOf(n), name: n.name, kind: a?.kind ?? 'group', parent: n.parent && this._idOf(n.parent), position: short(n.position) as Vec3T,
					...(q[3] !== 1 ? { quaternion: short(q) } : {}), ...(scale.some((v) => v !== 1) ? { scale: short(scale) } : {}), ...(visible ? {} : { visible }), ...(children.length ? { children: children.length } : {}),
					...(b ? { bounds: [short(b.min), short(b.max)] } : {}), ...(a?.kind === 'mesh' ? { geometry: a.geometry, material: a.material, triangles: a.triangles, ...(a.instanceCount !== null ? { instances: a.instanceCount } : {}) } : {}),
					...(a && isLight(n.attachment) ? { light: a } : {}), ...(body ? { body } : {}), ...(extras ? { extras: Object.keys(extras) } : {}),
				};
			}),
		};
	}

	inspect(id: NodeId): NodeInspection {
		const n = this._node(id);
		this.scene.update();
		const snap = this._nodeSnapshot(n);
		const base: NodeInspection = {
			...snap,
			attachedToScene: this._isAttached(n),
			localMatrix: Array.from(n.localMatrix),
			worldMatrix: Array.from(n.worldMatrix),
		};
		const a = n.attachment;
		if (a?.kind !== 'mesh' || a.geometry.isDisposed || a.material.isDisposed) return base;
		const g = a.geometry.value;
		const m = a.material.value;
		const attrs = [
			{ name: 'position', itemSize: 3, count: g.positions.length / 3, type: 'float32' },
			{ name: 'normal', itemSize: 3, count: g.normals.length / 3, type: 'float32' },
			...(g.uvs ? [{ name: 'uv', itemSize: 2, count: g.uvs.length / 2, type: 'float32' }] : []),
			...(a.instances ? [{ name: 'instanceMatrix', itemSize: 16, count: instanceCountOf(a), type: 'float32' }] : []),
		];
		return {
			...base,
			geometry: {
				id: this._resIdOf(a.geometry, 'geometry'),
				label: a.geometry.label,
				attributes: attrs,
				indexCount: g.indices.length,
				indexType: g.indices instanceof Uint32Array ? 'uint32' : 'uint16',
				localBounds: bounds(g.bounds),
				hasBVH: this._raycaster.hasBVH(g),
			},
			material: {
				id: this._resIdOf(a.material, 'material'),
				label: a.material.label,
				params: materialOf(m),
				graphUniforms: {
					u_baseColor: [...m.baseColor],
					u_metallic: [Math.min(1, Math.max(0, m.metallic))],
					u_roughness: [Math.min(1, Math.max(0.04, m.roughness))],
				},
			},
		};
	}

	// ------------------------------------------------------------------ mutations

	private _assertWritable(): void {
		if (this.readOnly) throw new BridgeRequestError('read_only', 'devtools session is read-only');
	}

	private _hold(h: AnyHandle): void {
		if (!this._held.has(h) && !h.isDisposed) {
			h.retain();
			this._held.add(h);
			if (this._trying) this._newHolds.push(h);
		}
	}

	private _geometry(id: unknown): ResourceHandle<GeometryData> {
		if (typeof id !== 'string') return invalid('mesh.geometry must be an id');
		const h = this._resById.get(id);
		if (!h || this._resKind.get(h) !== 'geometry') return invalid(`unknown geometry id "${id}"`);
		if (h.isDisposed) return invalid(`geometry "${id}" is disposed`);
		return h as ResourceHandle<GeometryData>;
	}

	private _material(id: unknown): ResourceHandle<MaterialData> {
		if (typeof id !== 'string') return invalid('mesh.material must be an id');
		const h = this._resById.get(id);
		if (!h || this._resKind.get(h) !== 'material') return invalid(`unknown material id "${id}"`);
		if (h.isDisposed) return invalid(`material "${id}" is disposed`);
		return h as ResourceHandle<MaterialData>;
	}

	private _buildAttachment(spec: AttachmentSpec): NodeAttachment {
		switch (spec.kind) {
			case 'mesh': {
				const geometry = this._geometry(spec.geometry);
				const material = this._material(spec.material);
				const base = { kind: 'mesh' as const, geometry, material, castShadow: spec.castShadow ?? true, receiveShadow: spec.receiveShadow ?? true };
				if (!spec.instances) return base;
				if (!Array.isArray(spec.instances) || spec.instances.length > 1_000_000) return invalid('mesh.instances must be an array (≤ 1,000,000)');
				spec.instances.forEach((s, i) => {
					finiteTuple(s.position, 3, `instances[${i}].position`);
					if (s.quaternion) finiteTuple(s.quaternion, 4, `instances[${i}].quaternion`);
					if (s.scale) finiteTuple(s.scale, 3, `instances[${i}].scale`);
				});
				const attachment: MeshAttachment = { ...base, instances: composeInstanceMatrices(spec.instances) };
				this._instanceSpecs.set(attachment, spec.instances.map((s) => ({ ...s })));
				return attachment;
			}
			case 'directional-light':
			case 'point-light':
			case 'spot-light':
			case 'rect-area-light':
			case 'ambient-light':
			case 'hemisphere-light':
			case 'light-probe':
			case 'reflection-probe':
				return lightFromSpec(spec);
			case 'camera': {
				const fovDeg = spec.fovDeg ?? 55;
				if (!(fovDeg > 0 && fovDeg < 180)) return invalid('camera.fovDeg must be in (0, 180)');
				const o = spec.ortho;
				if (o && !('halfHeight' in o ? o.halfHeight > 0 : o.right !== o.left && o.top !== o.bottom && (o.zoom ?? 1) > 0)) return invalid('camera.ortho must be a non-empty box (or halfHeight > 0)');
				return { kind: 'camera', fovRad: fovDeg * DEG, near: spec.near ?? 0.1, far: spec.far ?? 1000, reverseZ: spec.reverseZ ?? true, ...(o ? { ortho: o } : {}) };
			}
			default:
				return invalid(`unknown attachment kind "${(spec as { kind: string }).kind}"`);
		}
	}

	/** Swaps a node's attachment while keeping both old and new handles alive for undo. */
	private _setAttachment(n: SceneNode, next: NodeAttachment | null): void {
		const prev = n.attachment;
		if (prev?.kind === 'mesh') {
			this._hold(prev.geometry);
			this._hold(prev.material);
		}
		if (next) {
			n.attach(next);
		} else if (prev) {
			n.attachment = null;
			if (prev.kind === 'mesh') {
				prev.geometry.release();
				prev.material.release();
			}
		}
	}

	private _insert(parent: SceneNode, node: SceneNode, index: number): void {
		parent.add(node);
		const kids = parent.children;
		const at = kids.indexOf(node);
		if (index >= 0 && index < kids.length - 1 && at !== index) {
			kids.splice(at, 1);
			kids.splice(index, 0, node);
		}
	}

	private _applyTransform(n: SceneNode, p: { position?: readonly number[]; quaternion?: readonly number[]; scale?: readonly number[] }): void {
		if (this._physics && !this._trying && (p.position || p.quaternion)) this._moved.add(n);
		if (p.position) {
			const [x, y, z] = finiteTuple(p.position, 3, 'position') as Vec3T;
			n.setPosition(x, y, z);
		}
		if (p.quaternion) {
			const q = finiteTuple(p.quaternion, 4, 'quaternion');
			const len = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!) || 1;
			n.setQuaternion(q[0]! / len, q[1]! / len, q[2]! / len, q[3]! / len);
		}
		if (p.scale) {
			const [x, y, z] = finiteTuple(p.scale, 3, 'scale') as Vec3T;
			n.setScale(x, y, z);
		}
	}

	private _claimNodeId(id: NodeId): void {
		if (typeof id !== 'string' || !/^[A-Za-z][\w:-]{0,63}$/.test(id)) invalid(`invalid node id "${String(id)}"`);
		if (this._nodesById.has(id)) invalid(`node id "${id}" is already in use`);
		const m = /^n(\d+)$/.exec(id);
		if (m) this._nodeSeq = Math.max(this._nodeSeq, Number(m[1]) + 1);
	}

	private _claimResourceId(id: ResourceId): void {
		if (typeof id !== 'string' || !/^[A-Za-z][\w:-]{0,63}$/.test(id)) invalid(`invalid resource id "${String(id)}"`);
		if (this._resById.has(id)) invalid(`resource id "${id}" is already in use`);
		const m = /^dv(\d+)$/.exec(id);
		if (m) this._resSeq = Math.max(this._resSeq, Number(m[1]) + 1);
	}

	private _applyOne(mut: Mutation, created: { nodes: NodeId[]; resources: ResourceId[] }): Undoable {
		switch (mut.op) {
			case 'create_geometry': {
				this._claimResourceId(mut.id);
				const g = mut.geometry as GeometryPrimitive;
				let data: GeometryData;
				let creation: Creation;
				if (g.primitive === 'box') {
					const size = g.size ?? 1;
					if (!(size > 0 && Number.isFinite(size))) invalid('box.size must be a positive number');
					data = createBoxGeometry(size);
					creation = { primitive: 'box', size };
				} else if (g.primitive === 'sphere') {
					const radius = g.radius ?? 1;
					const w = Math.round(g.widthSegments ?? 24);
					const h = Math.round(g.heightSegments ?? 16);
					if (!(radius > 0) || w < 3 || h < 2 || w * h > 1_000_000) invalid('sphere: radius > 0, widthSegments ≥ 3, heightSegments ≥ 2, segments ≤ 1e6');
					data = createSphereGeometry(radius, w, h);
					creation = { primitive: 'sphere', radius, widthSegments: w, heightSegments: h };
				} else if (SOLID.includes(g.primitive)) {
					const parts = this._solidParts(g as Extract<GeometryPrimitive, { of: unknown }>);
					data = this._part('solids').combineSolids(g.primitive as 'join', parts.map(({ geometry, ...at }) => ({ ...at, geometry: this._geometry(geometry) })));
					if (!data.indices.length) invalid(`nothing is left of the solids: do they overlap, and are they closed?`);
					creation = { primitive: g.primitive as 'join', of: parts.map((p) => (p.position ?? p.quaternion ?? p.scale ? p : p.geometry)) };
				} else {
					checkShape(g);
					data = this._part('shapes').makeShape(g as never);
					creation = structuredClone(g);
				}
				const label = String(mut.label || mut.id);
				const bytes = data.positions.byteLength + data.normals.byteLength + data.indices.byteLength;
				const handle = this._renderer && !this._trying ? uploadGeometry(this.scene, this._renderer, label, data) : this.scene.registry.create(label, data, bytes, () => {});
				this._resIds.set(handle, mut.id);
				this._resById.set(mut.id, handle);
				this._resKind.set(handle, 'geometry');
				this._creations.set(mut.id, creation);
				this._held.add(handle); // the creation ref is the devtools hold
				created.resources.push(mut.id);
				// Resources are not destroyed on undo (attached nodes may come back on redo); they are released with the session.
				return { undo: () => {}, redo: () => {} };
			}
			case 'create_material': {
				this._claimResourceId(mut.id);
				const material: MaterialT = { baseColor: [1, 1, 1, 1], metallic: 0.2, roughness: 0.45, castsShadow: true, ...checkMaterial(mut.material ?? {}) };
				if (material.shading && material.shading !== 'pbr') this._part('models').useAllModels();
				const handle = registerMaterial(this.scene, String(mut.label || mut.id), structuredClone(material) as MaterialData);
				this._resIds.set(handle, mut.id);
				this._resById.set(mut.id, handle);
				this._resKind.set(handle, 'material');
				this._creations.set(mut.id, { material: material as MaterialT });
				this._held.add(handle);
				created.resources.push(mut.id);
				return { undo: () => {}, redo: () => {} };
			}
			case 'update_material': {
				const handle = this._material(mut.id);
				const target = handle.value as unknown as Record<string, unknown>, patch = structuredClone(checkMaterial(mut.patch ?? {})) as Record<string, unknown>;
				if (patch['shading'] && patch['shading'] !== 'pbr') this._part('models').useAllModels();
				const keys = Object.keys(patch), prev = Object.fromEntries(keys.map((k) => [k, target[k]])), was = this._changed.get(mut.id);
				const write = (m: Record<string, unknown>, changed: Set<string> | undefined): void => {
					for (const k of keys) if (m[k] === undefined) delete target[k];
					else target[k] = Array.isArray(m[k]) ? [...(m[k] as number[])] : m[k];
					if (changed) this._changed.set(mut.id, changed);
					else this._changed.delete(mut.id);
				};
				const now = new Set([...(was ?? []), ...keys]);
				write(patch, now);
				return { undo: () => write(prev, was), redo: () => write(patch, now) };
			}
			case 'create_node': {
				this._claimNodeId(mut.id);
				const s: NodeSpec = mut.spec ?? {};
				const parent = this._node(s.parent ?? 'root');
				const node = new SceneNode({
					name: String(s.name ?? ''),
					visible: s.visible ?? true,
					layerMask: s.layerMask === undefined ? 1n : parseMask(s.layerMask, 'layerMask'),
				});
				this._applyTransform(node, s);
				if (s.attachment) this._setAttachment(node, this._buildAttachment(s.attachment));
				if (s.extras) node.extras = plainData(s.extras);
				this._nodeIds.set(node, mut.id);
				this._nodesById.set(mut.id, node);
				parent.add(node);
				created.nodes.push(mut.id);
				if (s.body) this._setBody(node, s.body);
				return { undo: () => parent.remove(node), redo: () => parent.add(node) };
			}
			case 'update_node': {
				const n = this._node(mut.id);
				const p: NodePatch = mut.patch ?? {};
				if (n === this.scene.root && (p.parent !== undefined || p.attachment !== undefined || p.body)) invalid('the root node cannot be re-parented or given an attachment or a body');
				const prev = {
					parent: n.parent,
					index: n.parent ? n.parent.children.indexOf(n) : -1,
					position: vec3(n.position),
					quaternion: [...n.quaternion],
					scale: vec3(n.scale),
					visible: n.visible,
					layerMask: n.layerMask,
					attachment: n.attachment,
					extras: n.extras,
					body: this._bodies.get(n),
				};
				let newParent: SceneNode | null = null;
				if (p.parent !== undefined) {
					newParent = this._node(p.parent);
					for (let cur: SceneNode | null = newParent; cur; cur = cur.parent) if (cur === n) invalid('cannot parent a node under itself or its descendant');
				}
				const nextAttachment = p.attachment === undefined ? undefined : p.attachment === null ? null : this._buildAttachment(p.attachment);
				const nextMask = p.layerMask === undefined ? undefined : parseMask(p.layerMask, 'layerMask');
				this._applyTransform(n, p);
				if (p.visible !== undefined) n.visible = Boolean(p.visible);
				if (nextMask !== undefined) n.layerMask = nextMask;
				if (nextAttachment !== undefined) this._setAttachment(n, nextAttachment);
				if (newParent) newParent.add(n);
				if (p.extras !== undefined) {
					const kept = Object.entries(p.extras === null ? {} : { ...n.extras, ...plainData(p.extras) }).filter(([, v]) => v !== null);
					if (kept.length) n.extras = Object.fromEntries(kept);
					else delete n.extras;
				}
				if (p.body !== undefined) this._setBody(n, p.body);
				const after = {
					parent: n.parent,
					position: vec3(n.position),
					quaternion: [...n.quaternion],
					scale: vec3(n.scale),
					visible: n.visible,
					layerMask: n.layerMask,
					attachment: n.attachment,
					extras: n.extras,
					body: this._bodies.get(n),
				};
				const restore = (st: typeof after, index = -1): void => {
					this._applyTransform(n, st);
					n.visible = st.visible;
					n.layerMask = st.layerMask;
					if (st.attachment !== n.attachment) this._setAttachment(n, st.attachment);
					if (st.parent && st.parent !== n.parent) this._insert(st.parent, n, index);
					if (st.extras) n.extras = st.extras;
					else delete n.extras;
					if (st.body) this._bodies.set(n, st.body);
					else this._bodies.delete(n);
				};
				return { undo: () => restore(prev, prev.index), redo: () => restore(after) };
			}
			case 'delete_node': {
				const n = this._node(mut.id);
				if (n === this.scene.root) invalid('the root node cannot be deleted');
				const parent = n.parent;
				if (!parent) invalid(`node "${mut.id}" is not attached`);
				const index = parent!.children.indexOf(n);
				// Detach (not dispose) so undo can restore the exact same object and its GPU handles.
				parent!.remove(n);
				return { undo: () => this._insert(parent!, n, index), redo: () => parent!.remove(n) };
			}
			case 'create_joint': {
				const { a, b = null, ...rest } = mut.joint ?? ({} as JointSpec);
				if (typeof mut.id !== 'string' || !/^[A-Za-z][\w:-]{0,63}$/.test(mut.id) || this._joints.has(mut.id)) invalid(`joint id "${String(mut.id)}" is invalid or already in use`);
				checkFields('joint', rest, JOINT);
				for (const id of b === null ? [a] : [a, b]) if (!this._more(this._node(id)).body) invalid(`"${id}" is not a body: give it one first`);
				const joint: JointSpec = { a, b, ...structuredClone(rest) };
				this._joints.set(mut.id, joint);
				return { undo: () => void this._joints.delete(mut.id), redo: () => void this._joints.set(mut.id, joint) };
			}
			case 'delete_joint': {
				const joint = this._joints.get(mut.id) ?? invalid(`unknown joint id "${mut.id}"`);
				this._joints.delete(mut.id);
				return { undo: () => void this._joints.set(mut.id, joint), redo: () => void this._joints.delete(mut.id) };
			}
			case 'update_view': {
				const prev = this._view, next = { ...prev, ...structuredClone(mut.patch ?? {}) };
				this._setView(next);
				return { undo: () => this._setView(prev), redo: () => this._setView(next) };
			}
			default:
				return invalid(`unknown mutation op "${(mut as { op: string }).op}"`);
		}
	}

	private _setBody(n: SceneNode, body: BodySpec | null): void {
		if (body === null) return void this._bodies.delete(n);
		checkFields('body', body, BODY);
		if (body.shape === 'mesh' && (body.kind ?? 'moving') === 'moving') invalid('body.shape "mesh" is for fixed and driven bodies: a moving one needs a hull, box, ball, cylinder or capsule');
		fitBody(n, body, this._madeOf(n));
		this._bodies.set(n, structuredClone(body));
	}

	private _madeOf(n: SceneNode): string | undefined {
		const made = n.attachment?.kind === 'mesh' ? this._creations.get(this._resIdOf(n.attachment.geometry, 'geometry')) : null;
		return made && 'primitive' in made ? made.primitive : undefined;
	}

	private get _world(): PhysicsScene {
		return { root: this.scene.root, bodies: [...this._bodies].filter(([n]) => this._isAttached(n)), joints: this._joints, live: this._physics, idOf: (n) => this._idOf(n), node: (id) => this._node(id), madeOf: (n) => this._madeOf(n) };
	}

	/** The solids to combine, each with its place in the first one's space. */
	private _solidParts(g: Extract<GeometryPrimitive, { of: unknown }>): { geometry: ResourceId; position?: Vec3T; quaternion?: [number, number, number, number]; scale?: Vec3T }[] {
		if (!Array.isArray(g.of) || g.of.length < 2 || g.of.length > 256) invalid(`${g.primitive}.of must list 2 to 256 solids`);
		this.scene.update();
		let home: Mat4 | null = null, triangles = 0;
		return g.of.map((part, i) => {
			const p = typeof part === 'string' ? { geometry: part } : part;
			let out: ReturnType<DevtoolsSession['_solidParts']>[number];
			if ('node' in p) {
				const n = this._node(p.node), a = n.attachment;
				if (a?.kind !== 'mesh') return invalid(`${g.primitive}: "${p.node}" has no mesh`);
				out = { geometry: this._resIdOf(a.geometry, 'geometry') };
				if (i === 0) {
					if (!invertMat4((home = createMat4()), n.worldMatrix)) invalid(`${g.primitive}: "${p.node}" is flat`);
				} else {
					const position: Vec3T = [0, 0, 0], quaternion: [number, number, number, number] = [0, 0, 0, 1], scale: Vec3T = [1, 1, 1];
					decomposeTRS(home ? multiplyMat4(createMat4(), home, n.worldMatrix) : n.worldMatrix, position, quaternion, scale);
					out = { ...out, position, quaternion, scale };
				}
			} else {
				if (i === 0 && (p.position ?? p.quaternion ?? p.scale)) invalid(`${g.primitive}: the first solid stays where it is; place the others around it`);
				if (p.position) finiteTuple(p.position, 3, 'position');
				if (p.quaternion) finiteTuple(p.quaternion, 4, 'quaternion');
				if (p.scale) finiteTuple(p.scale, 3, 'scale');
				out = structuredClone(p) as typeof out;
			}
			triangles += this._geometry(out.geometry).value.indices.length / 3;
			if (triangles > 200_000) invalid(`${g.primitive}: at most 200,000 triangles in all`);
			return out;
		});
	}

	private _setView(next: ViewSpec): void {
		const prev = this._view;
		if (this._trying) return void (this._view = next);
		const { transparency, occlusion, liveLight } = next;
		if (transparency !== undefined && transparency !== 'sorted' && transparency !== 'any-order') invalid('view.transparency must be sorted or any-order');
		if (typeof occlusion === 'object') finiteTuple([occlusion?.triangles], 1, 'view.occlusion.triangles');
		else if (occlusion !== undefined && typeof occlusion !== 'boolean') invalid('view.occlusion must be true, false or { triangles }');
		for (const k of Object.keys(next)) if (!['transparency', 'occlusion', 'liveLight'].includes(k)) invalid(`view has no "${k}": it takes transparency, occlusion, liveLight`);
		if (!same(liveLight ?? null, prev.liveLight ?? null)) {
			let made: typeof this._liveLight = null;
			if (liveLight) {
				const { min, max, sky, spacing, rays, budget } = liveLight;
				finiteTuple(min, 3, 'liveLight.min'), finiteTuple(max, 3, 'liveLight.max');
				if (sky) finiteTuple(sky, 3, 'liveLight.sky');
				if ([spacing, rays, budget].some((v) => v !== undefined && !(typeof v === 'number' && v > 0)) || min.some((v, k) => v >= max[k]!)) invalid('liveLight needs min below max, and spacing, rays and budget above 0');
				if (!this._renderer) invalid('live light needs the renderer: pass it to connectDevtools()');
				made = this._part('light').createLiveLight(this.scene, this._renderer!, { ...liveLight, moves: (n) => (this._bodies.get(n)?.kind ?? (this._bodies.has(n) ? 'moving' : 'fixed')) !== 'fixed' });
			}
			this._liveLight?.dispose();
			this._liveLight = made;
		}
		if ((transparency ?? 'sorted') !== (prev.transparency ?? 'sorted')) this._part('view').useOIT(transparency === 'any-order');
		if (!same(occlusion ?? false, prev.occlusion ?? false)) this._part('view').useOcclusionCulling(occlusion === true ? {} : occlusion || false);
		this._view = next;
	}

	private _part<K extends keyof Parts>(name: K): NonNullable<Parts[K]> {
		return this._parts[name] ?? invalid(`this needs code that loads on demand: await session.prepare(edits) before session.apply(edits)`);
	}

	/** Loads what `edits` and `queries` need of the engine and isn't there yet. */
	async prepare(edits: readonly Edit[] = [], queries: readonly SceneQuery[] = []): Promise<void> {
		const need = new Set<keyof Parts>();
		const geometry = (g: unknown): void => {
			const p = (g as GeometryPrimitive | undefined)?.primitive;
			if (p && p !== 'box' && p !== 'sphere') need.add(SOLID.includes(p) ? 'solids' : 'shapes');
		}, material = (m: unknown): void => {
			const s = (m as MaterialSpec | undefined)?.shading;
			if (s && s !== 'pbr') need.add('models');
		};
		for (const e of Array.isArray(edits) ? edits : []) {
			if (e?.op === 'create_geometry') geometry(e.geometry);
			if (e?.op === 'create_material') material(e.material);
			if (e?.op === 'update_material') material(e.patch);
			if (e?.op === 'update_view') need.add('view'), e.patch?.liveLight && need.add('light');
			const n = e?.op === 'create_node' ? e.spec : e?.op === 'update_node' ? e.patch : null;
			if (n?.attachment?.kind === 'mesh') geometry(n.attachment.geometry), material(n.attachment.material);
			if (this._physics && (n?.body || this._bodies.size)) need.add('physics');
		}
		for (const q of queries) if (q?.kind === 'simulate') need.add('physics');
		else if (q?.kind === 'path') need.add('nav');
		else if (q?.kind === 'reach' || q?.kind === 'aim') need.add('ik');
		await Promise.all([...need].map(async (k) => {
			if (this._parts[k]) return;
			try {
				(this._parts as Record<string, unknown>)[k] = await LOAD[k]();
			} catch (e) {
				throw new BridgeRequestError('unsupported', `the app could not load the engine's part for this (${k}): is its ather3d as new as @ather3d/devtools-bridge? ${(e as Error).message}`);
			}
		}));
	}

	/** Gives ids to what has none, and makes geometries and materials of those described in place. */
	private _expand(edits: readonly Edit[]): Mutation[] {
		if (!Array.isArray(edits)) invalid('mutations must be an array');
		const out: Mutation[] = [], shapes = new Map<string, ResourceId>(), taken = new Set(edits.map((e) => (e as { id?: string } | null)?.id));
		const next = (prefix: string, from: number, used: (id: string) => boolean): string => {
			let i = from;
			while (used(`${prefix}${i}`) || taken.has(`${prefix}${i}`)) i++;
			taken.add(`${prefix}${i}`);
			return `${prefix}${i}`;
		}, resource = (): string => next('dv', this._resSeq, (id) => this._resById.has(id));
		for (const e of edits as readonly (Edit | null)[]) {
			if (typeof e !== 'object' || e === null) return invalid('each mutation must be an object');
			const spec = e.op === 'create_node' ? e.spec : e.op === 'update_node' ? e.patch : null, a = spec?.attachment;
			let changed: NodeSpec | NodePatch | null = spec;
			if (a?.kind === 'mesh' && (typeof a.geometry === 'object' || typeof a.material === 'object')) {
				let { geometry, material } = a;
				if (typeof geometry === 'object' && geometry) {
					// The same shape is made once: it draws faster. Solids aren't: they hang on where nodes are by then.
					const key = 'of' in geometry ? '' : JSON.stringify(geometry), had = key && shapes.get(key);
					if (had) geometry = had;
					else {
						const { label, ...rest } = geometry, id = resource();
						out.push({ op: 'create_geometry', id, label: label ?? `${rest.primitive}-${id}`, geometry: rest as GeometryPrimitive });
						if (key) shapes.set(key, id);
						geometry = id;
					}
				}
				if (typeof material === 'object' && material) {
					const { label, ...rest } = material, id = resource();
					out.push({ op: 'create_material', id, label: label ?? `material-${id}`, material: rest });
					material = id;
				}
				changed = { ...spec, attachment: { ...a, geometry, material } };
			}
			switch (e.op) {
				case 'create_node': out.push({ op: e.op, id: e.id ?? next('n', this._nodeSeq, (id) => this._nodesById.has(id)), spec: (changed ?? {}) as NodeSpec }); break;
				case 'update_node': out.push({ ...e, patch: (changed ?? {}) as NodePatch }); break;
				case 'create_geometry': case 'create_material': {
					const id = e.id ?? resource();
					out.push({ ...e, id, label: e.label ?? id } as Mutation);
					break;
				}
				case 'create_joint': out.push({ op: e.op, id: e.id ?? next('j', this._jointSeq, (id) => this._joints.has(id)), joint: e.joint }); break;
				default: out.push(e);
			}
		}
		return out;
	}

	/** Makes the changes; if one fails, takes back those before it. */
	private _run(mutations: readonly Mutation[]): { steps: Undoable[]; created: { nodes: NodeId[]; resources: ResourceId[] }; back: () => void } {
		const steps: Undoable[] = [], created = { nodes: [] as NodeId[], resources: [] as ResourceId[] }, seqs = [this._nodeSeq, this._resSeq] as const;
		const back = (): void => {
			for (let i = steps.length - 1; i >= 0; i--) steps[i]!.undo();
			for (const id of created.nodes) {
				const n = this._nodesById.get(id)!;
				this._nodesById.delete(id);
				this._bodies.delete(n);
				this._moved.delete(n);
				// Its children are gone already; the app's own were put back.
				if (n.parent === null && !n.children.length) n.dispose();
			}
			for (const id of created.resources) {
				const h = this._resById.get(id)!;
				this._resById.delete(id), this._creations.delete(id), this._changed.delete(id), this._held.delete(h);
				h.release();
			}
			[this._nodeSeq, this._resSeq] = seqs;
		};
		mutations.forEach((m, i) => {
			try {
				steps.push(this._applyOne(m, created));
			} catch (err) {
				back();
				const msg = err instanceof Error ? err.message : String(err);
				throw new BridgeRequestError(err instanceof BridgeRequestError ? err.code : 'internal', `mutation[${i}] (${(m as { op?: string })?.op ?? '?'}): ${msg}`);
			}
		});
		return { steps, created, back };
	}

	/** Tells the app's physics and the live light about changes. */
	private _changedScene(): void {
		this._liveLight?.refresh();
		const p = this._physics && this._parts.physics;
		if (p) {
			this.scene.update();
			(this._livePhysics ??= new p.LivePhysics()).sync(this._world, this._moved);
		}
		this._moved.clear();
	}

	private _commit(label: string, mutations: readonly Mutation[], steps: readonly Undoable[], created: { nodes: readonly NodeId[]; resources: readonly ResourceId[] }): ApplyResult {
		const tx: Transaction = { id: this._txSeq++, label: String(label), mutations: structuredClone(mutations as Mutation[]), steps };
		if (steps.length) {
			this._undo.push(tx);
			if (this._undo.length > MAX_HISTORY) this._undo.shift();
			this._redo.length = 0;
			// The last frame shows what was before.
			this._lastFrameAt = -Infinity;
		}
		return { transactionId: tx.id, label: tx.label, applied: steps.length, createdNodes: created.nodes, createdResources: created.resources };
	}

	private _free(): void {
		this._assertWritable();
		if (this._baking) invalid('light is being baked: wait until it is done');
	}

	/**
	 * Applies mutations atomically as one undoable transaction; any failure rolls all of them back. Shapes other than
	 * boxes and spheres, solids, bodies, shading models and the view need `await prepare(edits)` first.
	 */
	apply(edits: readonly Edit[], label = 'mutation'): ApplyResult {
		this._free();
		const mutations = this._expand(edits), { steps, created } = this._run(mutations);
		this._changedScene();
		return this._commit(label, mutations, steps, created);
	}

	/** `prepare()` and `apply()`; and, if asked to, what the frame before and after cost and how the nodes are now. */
	async edit(edits: readonly Edit[], label?: string, { measure, inspect }: { measure?: boolean; inspect?: boolean } = {}): Promise<ApplyResult> {
		this._free();
		await this.prepare(edits);
		// A frame just drawn will do; an app that draws none is not waited for twice.
		const before = !measure ? null : now() - this._lastFrameAt < 250 ? this._frames[this._frames.length - 1]! : await this.measure();
		const result = this.apply(edits, label);
		const after = before ? await this.measure() : null;
		const ids = inspect ? [...new Set([...result.createdNodes, ...edits.flatMap((e) => (e.op === 'update_node' ? [e.id] : []))])].slice(0, 20) : [];
		return { ...result, ...(measure ? { measured: before && after ? { before, after } : null } : {}), ...(inspect ? { nodes: ids.map((id) => this.inspect(id)) } : {}) };
	}

	/** Answers about the scene as it would be after `edits`. They are taken back before this returns, and nothing of them is drawn. */
	async query(queries: readonly SceneQuery[], edits: readonly Edit[] = []): Promise<QueryResult[]> {
		if (!Array.isArray(queries) || queries.length > 1000) invalid('queries must be a list of at most 1000');
		await this.prepare(edits, queries);
		if (this._baking && edits.length) invalid('light is being baked: wait until it is done');
		this._trying = true;
		let back = (): void => {};
		try {
			if (edits.length) back = this._run(this._expand(edits)).back;
			this.scene.update();
			return queries.map((q) => {
				try {
					return this._answer(q);
				} catch (e) {
					return { error: e instanceof Error ? e.message : String(e) };
				}
			});
		} finally {
			back();
			for (const h of this._newHolds.splice(0)) if (this._held.delete(h)) h.release();
			this._trying = false;
			if (edits.length) this.scene.update();
		}
	}

	private _answer(q: SceneQuery): QueryResult {
		const point = (v: unknown, what: string): Vec3T => finiteTuple(v, 3, what) as Vec3T, idOf = (n: SceneNode): NodeId => this._idOf(n);
		switch (q.kind) {
			case 'ray': return this.raycast(q);
			case 'path': {
				point(q.from, 'from'), point(q.to, 'to');
				for (const k of ['radius', 'height', 'step', 'slope'] as const) if (q[k] !== undefined && !(q[k] > 0)) invalid(`${k} must be above 0`);
				const world = this._world, bodies = new Map(world.bodies), live = new Set(this._physics?.bodies.filter((b) => b.kind !== 'fixed').map((b) => b.node));
				return this._part('nav').findPath(this.scene.root, q, (n) => {
					for (let m: SceneNode | null = n; m; m = m.parent) if (live.has(m) || (bodies.get(m) && bodies.get(m)!.kind !== 'fixed')) return true;
					return false;
				});
			}
			case 'simulate':
				if (q.seconds !== undefined && !(q.seconds > 0 && q.seconds <= 120)) invalid('seconds must be above 0 and at most 120');
				if (q.gravity) point(q.gravity, 'gravity');
				for (const p of q.push ?? []) point(p.impulse, 'push.impulse'), p.at && point(p.at, 'push.at');
				return this._part('physics').simulate(this._world, q);
			case 'reach':
				point(q.target, 'target'), q.pole && point(q.pole, 'pole');
				if (q.bones !== undefined && !(Number.isInteger(q.bones) && q.bones > 0 && q.bones <= 64)) invalid('bones must be a whole number from 1 to 64');
				return this._part('ik').reach(this._node(q.node), q, idOf);
			case 'aim': return point(q.target, 'target'), q.axis && point(q.axis, 'axis'), this._part('ik').aim(this._node(q.node), q, idOf);
			default: return invalid(`unknown query "${(q as { kind?: string } | null)?.kind}": it is one of ray, path, simulate, reach, aim`);
		}
	}

	/** Bakes bounced light into light maps, as one undoable transaction. */
	async bake(options: BakeParams = {}): Promise<BakeResult> {
		this._free();
		const { texels = 4, samples = 32, bounces = 2, size = 1024, sky, direct = false, probes, maxSeconds = 60 } = options, renderer = this._renderer ?? invalid('baking needs the renderer: pass it to connectDevtools()');
		for (const [k, v, most] of [['texels', texels, 256], ['samples', samples, 4096], ['bounces', bounces, 16], ['size', size, 8192], ['maxSeconds', maxSeconds, 900]] as const) if (!(typeof v === 'number' && v > 0 && v <= most)) invalid(`${k} must be above 0 and at most ${most}`);
		if (sky) finiteTuple(sky, 3, 'sky');
		if (probes) {
			finiteTuple(probes.min, 3, 'probes.min'), finiteTuple(probes.max, 3, 'probes.max');
			if (!(probes.spacing > 0) || probes.min.reduce((n, v, k) => n * (1 + Math.max(0, probes.max[k]! - v) / probes.spacing), 1) > 4096) invalid('probes.spacing must be above 0, and leave at most 4096 probes');
		}
		this._baking = true;
		const start = now();
		try {
			this._parts.light ??= await LOAD.light();
			// Light maps from before would be baked over.
			const before = new Map(this._meshes().map(({ node, attachment }) => [node, attachment])), moves = new Set([...this._bodies].filter(([, b]) => b.kind !== 'fixed').map(([n]) => n));
			for (const a of before.values()) this._hold(a.geometry), this._hold(a.material);
			const bake = await this._parts.light.bakeLight(this.scene, renderer, { texels, samples, bounces, size, direct, ...(sky ? { sky } : {}), filter: (n) => !moves.has(n), signal: AbortSignal.timeout(maxSeconds * 1000) }).catch((e: unknown) => {
				throw (e as Error)?.name === 'TimeoutError' ? new BridgeRequestError('invalid', `not done within ${maxSeconds} s: ask for fewer texels, samples or bounces, or give maxSeconds`) : e;
			});
			const made = probes ? bake.probes(probes.min, probes.max, probes.spacing) : [], was = new Map(bake.nodes.map((n) => [n, [before.get(n)!, n.attachment as MeshAttachment] as [MeshAttachment, MeshAttachment]]));
			const prev = this._baked, now_ = { options, was, probes: new Set(made) };
			let undone = false;
			const put = (after: boolean): void => {
				undone = !after;
				for (const [n, looks] of was) this._setAttachment(n, looks[+after as 0 | 1]);
				for (const p of made) after ? this.scene.root.add(p) : this.scene.root.remove(p);
				this._baked = after ? now_ : prev;
			};
			this._baked = now_;
			this._bakes.push(() => undone && bake.dispose());
			this._changedScene();
			const result = this._commit('bake_light', [], [{ undo: () => put(false), redo: () => put(true) }], { nodes: made.map((n) => this._idOf(n)), resources: [] });
			return { ...result, lit: bake.nodes.map((n) => this._idOf(n)), probes: result.createdNodes, map: { width: bake.texture.width, height: bake.texture.height }, ms: Math.round(now() - start) };
		} finally {
			this._baking = false;
		}
	}

	private _history(tx: Transaction | undefined): HistoryResult {
		return {
			changed: tx !== undefined,
			transaction: tx ? { id: tx.id, label: tx.label } : null,
			undoDepth: this._undo.length,
			redoDepth: this._redo.length,
		};
	}

	undo(): HistoryResult {
		this._free();
		const tx = this._undo.pop();
		if (tx) {
			for (let i = tx.steps.length - 1; i >= 0; i--) tx.steps[i]!.undo();
			this._redo.push(tx);
			this._changedScene();
		}
		return this._history(tx);
	}

	redo(): HistoryResult {
		this._free();
		const tx = this._redo.pop();
		if (tx) {
			for (const s of tx.steps) s.redo();
			this._undo.push(tx);
			this._changedScene();
		}
		return this._history(tx);
	}

	// ------------------------------------------------------------------ code diff

	private _sceneCode(): string {
		this._walk(() => {});
		const resources: CodegenResource[] = [];
		const seen = new Set<ResourceId>();
		const nodes: CodegenNode[] = [], bodies: CodegenExtras['bodies'][number][] = [];
		const use = (id: ResourceId, kind: 'geometry' | 'material'): void => {
			if (seen.has(id)) return;
			seen.add(id);
			const h = this._resById.get(id)!, made = this._creations.get(id) ?? null, changed = made ? undefined : this._changed.get(id);
			// What it is made of comes first.
			if (made && 'primitive' in made && 'of' in made) for (const p of made.of) use(typeof p === 'string' ? p : (p as { geometry: ResourceId }).geometry, 'geometry');
			resources.push({
				key: id, label: h.label, kind,
				creation: made && 'material' in made && !h.isDisposed ? { material: materialOf(h.value as MaterialData) } : made,
				...(changed?.size && !h.isDisposed ? { changes: Object.fromEntries([...changed].map((k) => [k, (h.value as unknown as Record<string, unknown>)[k]])) } : {}),
			});
		};
		const baked = this._baked;
		this._walk((n) => {
			if (n === this.scene.root || baked?.probes.has(n)) return;
			let a = n.attachment;
			// Baked again rather than written out.
			const looks = baked?.was.get(n);
			if (looks && a === looks[1]) a = looks[0];
			let attachment: CodegenNode['attachment'] = null;
			if (a?.kind === 'mesh') {
				const gid = this._resIdOf(a.geometry, 'geometry');
				const mid = this._resIdOf(a.material, 'material');
				use(gid, 'geometry'), use(mid, 'material');
				const specs = this._instanceSpecs.get(a);
				attachment = {
					kind: 'mesh',
					geometry: gid,
					material: mid,
					castShadow: a.castShadow,
					receiveShadow: a.receiveShadow,
					instances: specs ? { specs } : a.instances ? { matrices: a.instances } : null,
				};
			} else if (a) {
				attachment = isLight(a) ? lightSnapshot(a) : { ...a };
			}
			nodes.push({
				key: this._idOf(n),
				name: n.name,
				parent: n.parent === this.scene.root || n.parent === null ? null : this._idOf(n.parent),
				position: vec3(n.position),
				quaternion: [...n.quaternion],
				scale: vec3(n.scale),
				visible: n.visible,
				layerMask: n.layerMask,
				attachment,
				...(n.extras && this._more(n).extras ? { extras: this._more(n).extras! } : {}),
			});
			const body = this._bodies.get(n);
			if (body) bodies.push({ node: this._idOf(n), spec: body, fit: fitBody(n, body, this._madeOf(n)), geometry: a?.kind === 'mesh' ? this._resIdOf(a.geometry, 'geometry') : null });
		});
		const { joints = [] } = this._tail();
		return generateSceneCode(resources, nodes, { bodies, joints, ownPhysics: !this._physics, view: this._view, bake: baked?.options ?? null });
	}

	exportDiff(): DiffExport {
		const after = this._sceneCode();
		return {
			transactions: this._undo.map((t) => ({ id: t.id, label: t.label, mutations: t.mutations })),
			before: this._before,
			after,
			unifiedDiff: unifiedDiff(this._before, after),
		};
	}

	// ------------------------------------------------------------------ instrumentation & reports

	private _instrument(renderer: Renderer): void {
		const backend = renderer.backend;
		const render = renderer.render;
		renderer.render = (scene, camera, aspect): FrameStats => {
			this._liveLight?.update();
			const t0 = now();
			const stats = render.call(renderer, scene, camera, aspect);
			this._recordFrame(stats, now() - t0);
			return stats;
		};
		const createShader = backend.createShader;
		backend.createShader = (desc) => {
			this._shaderCompilations++;
			return createShader.call(backend, desc);
		};
		const createTexture = backend.createTexture;
		const destroyTexture = backend.destroyTexture;
		backend.createTexture = (desc) => {
			const ref = createTexture.call(backend, desc);
			this._textures.set(ref.id, desc);
			return ref;
		};
		backend.destroyTexture = (ref) => {
			this._textures.delete(ref.id);
			destroyTexture.call(backend, ref);
		};
		this._restore.push(() => {
			delete (renderer as { render?: unknown }).render;
			for (const k of ['createShader', 'createTexture', 'destroyTexture'] as const) {
				if (Object.prototype.hasOwnProperty.call(backend, k)) delete (backend as unknown as Record<string, unknown>)[k];
			}
		});
	}

	/** Feed frames manually when the renderer is not instrumented (e.g. a custom render loop). */
	recordFrame(stats: FrameStats, frameMs: number): void {
		this._recordFrame(stats, frameMs);
	}

	private _recordFrame(stats: FrameStats, frameMs: number): void {
		const sample: FrameSample = { frameMs, ...stats };
		this._framesObserved++;
		this._lastFrameAt = now();
		this._frames.push(sample);
		if (this._frames.length > 120) this._frames.shift();
		const waiters = this._frameWaiters;
		this._frameWaiters = [];
		for (const w of waiters) w(sample);
	}

	async measure(): Promise<FrameSample | null> {
		if (this._measure && this._renderer) {
			this._renderer.render(this.scene, this._measure.camera, this._measure.aspect);
			return this._frames[this._frames.length - 1] ?? null;
		}
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				this._frameWaiters = this._frameWaiters.filter((w) => w !== done);
				resolve(null);
			}, MEASURE_TIMEOUT_MS);
			const done = (s: FrameSample): void => {
				clearTimeout(timer);
				resolve(s);
			};
			this._frameWaiters.push(done);
		});
	}

	stats(): SceneStats {
		const frames = this._frames;
		const avg = (xs: number[]): number | null => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
		return {
			backend: this.backendKind,
			lastFrame: frames[frames.length - 1] ?? null,
			framesObserved: this._framesObserved,
			avgFrameMs: avg(frames.map((f) => f.frameMs)),
			shaderCompilations: this._shaderCompilations,
			bvh: {
				queries: this._bvhQueries,
				lastQueryMs: this._bvhTimes[this._bvhTimes.length - 1] ?? null,
				avgQueryMs: avg(this._bvhTimes),
				treesBuilt: this._bvhBuilt,
			},
		};
	}

	private _textureInfo(): TextureInfo[] {
		return [...this._textures.values()].map((d) => ({
			label: d.label,
			width: d.width,
			height: d.height,
			format: d.format,
			bytes: d.width * d.height * (d.format === 'rgba16float' ? 8 : 4),
		}));
	}

	memory(): MemoryReport {
		const reachable = new Map<AnyHandle, ResourceId>();
		for (const { attachment: a } of this._meshes()) {
			reachable.set(a.geometry, this._resIdOf(a.geometry, 'geometry'));
			reachable.set(a.material, this._resIdOf(a.material, 'material'));
		}
		const live = (h: AnyHandle): boolean => !h.isDisposed;
		const reachableLive = [...reachable.keys()].filter(live);
		const heldOnly = [...this._held].filter((h) => live(h) && !reachable.has(h));
		const sum = (hs: AnyHandle[]): number => hs.reduce((s, h) => s + h.byteLength, 0);
		const registry = this.scene.registry;
		const snaps = [...reachable].map(([h, id]) => this._resourceSnapshot(id, h));
		const backend = this._renderer?.backend;
		const textures = this._textureInfo();
		return {
			registry: { allocatedBytes: registry.allocatedBytes, liveHandles: registry.liveCount },
			geometries: snaps.filter((s) => s.kind === 'geometry'),
			materials: snaps.filter((s) => s.kind === 'material'),
			orphaned: {
				handles: Math.max(0, registry.liveCount - reachableLive.length - heldOnly.length),
				bytes: Math.max(0, registry.allocatedBytes - sum(reachableLive) - sum(heldOnly)),
			},
			devtoolsRetained: { handles: heldOnly.length, bytes: sum(heldOnly) },
			backend: backend
				? { allocatedBytes: backend.allocatedBytes, buffers: backend.liveBufferCount, textures: backend.liveTextureCount, pipelines: backend.livePipelineCount }
				: null,
			textures,
			estimatedVramBytes: backend ? backend.allocatedBytes : registry.allocatedBytes + textures.reduce((s, t) => s + t.bytes, 0),
		};
	}

	audit(options: AuditOptions = {}): AuditReport {
		const maxDrawCalls = options.maxDrawCalls ?? 300;
		const maxTextureSize = options.maxTextureSize ?? 4096;
		const duplicateThreshold = options.duplicateThreshold ?? 16;
		const highPoly = options.highPolyTriangles ?? 10_000;
		const findings: AuditFinding[] = [];
		const meshes = this._meshes();
		let nodeCount = 0;
		this._walk(() => nodeCount++);

		// missing-disposal
		const disposedAttached = meshes.filter((m) => m.attachment.geometry.isDisposed || m.attachment.material.isDisposed);
		if (disposedAttached.length) {
			findings.push({
				check: 'missing-disposal',
				severity: 'error',
				message: `${disposedAttached.length} mesh node(s) reference a disposed geometry/material handle (use-after-dispose).`,
				suggestion: 'Retain shared handles (`handle.retain()`) or detach the node before releasing its resources.',
				nodes: disposedAttached.map((m) => this._idOf(m.node)),
			});
		}
		const mem = this.memory();
		if (mem.orphaned.handles > 0) {
			findings.push({
				check: 'missing-disposal',
				severity: 'warning',
				message: `${mem.orphaned.handles} live resource handle(s) (${mem.orphaned.bytes} bytes) are unreachable from the scene graph.`,
				suggestion: 'A `release()` / `using` scope is missing for resources whose nodes were removed; dispose them to free GPU memory.',
			});
		}

		// oversized-texture
		for (const t of mem.textures) {
			if (Math.max(t.width, t.height) > maxTextureSize) {
				findings.push({
					check: 'oversized-texture',
					severity: 'warning',
					message: `Texture "${t.label}" is ${t.width}×${t.height} (${(t.bytes / 1048576).toFixed(1)} MiB), above the ${maxTextureSize}px budget.`,
					suggestion: 'Downscale or use KTX2/Basis compressed textures with mipmaps.',
				});
			}
		}

		// excessive-draw-calls (estimate mirrors Renderer: main pass + shadow pass, frustum culling ignored)
		const visibleMeshes = meshes.filter((m) => m.visible && instanceCountOf(m.attachment) > 0);
		const shadowLight = this._hasShadowLight();
		const estDraws = visibleMeshes.length + (shadowLight ? visibleMeshes.filter((m) => m.attachment.castShadow).length : 0);
		const measured = this._frames[this._frames.length - 1];
		const measuredDrawCalls = measured ? measured.drawCalls + measured.shadowDrawCalls : null;
		const drawCalls = estDraws;
		const triangles = visibleMeshes.reduce((s, m) => s + (m.attachment.geometry.isDisposed ? 0 : (m.attachment.geometry.value.indices.length / 3) * instanceCountOf(m.attachment)), 0);
		if (drawCalls > maxDrawCalls) {
			findings.push({
				check: 'excessive-draw-calls',
				severity: 'warning',
				message: `~${drawCalls} draw calls per frame (budget ${maxDrawCalls}; main + shadow pass, before frustum culling).`,
				suggestion: 'Instance repeated meshes, merge static geometry, or disable castShadow on small props.',
			});
		}

		// uninstanced-duplicates
		const groups = new Map<string, SceneNode[]>();
		for (const m of visibleMeshes) {
			if (m.attachment.instances) continue;
			const key = `${this._resIdOf(m.attachment.geometry, 'geometry')}|${this._resIdOf(m.attachment.material, 'material')}`;
			const g = groups.get(key);
			if (g) g.push(m.node);
			else groups.set(key, [m.node]);
		}
		for (const [key, nodes] of groups) {
			if (nodes.length >= duplicateThreshold) {
				const [geo, mat] = key.split('|') as [string, string];
				findings.push({
					check: 'uninstanced-duplicates',
					severity: 'warning',
					message: `${nodes.length} separate mesh nodes share geometry ${geo} + material ${mat} (${nodes.length} draw calls${shadowLight ? ' ×2 with shadows' : ''}).`,
					suggestion: `Replace them with one instanced mesh (\`attachment.instances\`) to save ${nodes.length - 1} draw call(s) per pass.`,
					nodes: nodes.map((n) => this._idOf(n)),
					resources: [geo, mat],
				});
			}
		}

		// color-space: ather3d materials are linear 0–1; values > 1 usually mean sRGB bytes (0–255) were passed straight in.
		const suspicious = new Map<ResourceId, string>();
		for (const m of meshes) {
			const h = m.attachment.material;
			if (h.isDisposed) continue;
			const c = h.value.baseColor;
			if (c.some((x) => x > 1 || x < 0)) suspicious.set(this._resIdOf(h, 'material'), `${h.label} [${c.join(', ')}]`);
		}
		if (suspicious.size) {
			findings.push({
				check: 'color-space',
				severity: 'error',
				message: `baseColor outside linear [0, 1] on: ${[...suspicious.values()].join('; ')}.`,
				suggestion: 'Convert sRGB bytes to linear floats: c = ((v / 255 + 0.055) / 1.055) ** 2.4.',
				resources: [...suspicious.keys()],
			});
		}

		// missing-bvh
		const noBVH = meshes.filter((m) => !m.attachment.geometry.isDisposed && m.attachment.geometry.value.indices.length / 3 >= highPoly && !this._raycaster.hasBVH(m.attachment.geometry.value));
		if (noBVH.length) {
			findings.push({
				check: 'missing-bvh',
				severity: 'info',
				message: `${noBVH.length} high-poly raycast target(s) (≥ ${highPoly} triangles) have no BVH yet; the first raycast will build one synchronously.`,
				suggestion: 'Prebuild during loading: `raycaster.getOrBuildBVH(geometry.value)` (pass the app raycaster to the devtools session to track it).',
				nodes: noBVH.map((m) => this._idOf(m.node)),
			});
		}

		// hidden-geometry: asking the GPU what is hidden pays where there is much to draw.
		const heavy = visibleMeshes.filter((m) => !m.attachment.geometry.isDisposed && (m.attachment.geometry.value.indices.length / 3) * instanceCountOf(m.attachment) >= 300);
		if (!this._view.occlusion && heavy.length >= 50 && triangles >= 500_000) {
			findings.push({
				check: 'hidden-geometry',
				severity: 'info',
				message: `${heavy.length} meshes of 300 triangles and more are drawn even where others hide them (${triangles} triangles in all).`,
				suggestion: 'If walls, terrain or buildings hide much of it, turn on occlusion culling: update_view { occlusion: true }, or useOcclusionCulling() in the app.',
			});
		}

		// crossing-transparency: sorted by their centers, one of two that cross is drawn wrong.
		if (this._view.transparency !== 'any-order') {
			const clear = visibleMeshes.filter(({ attachment: { material: m } }) => !m.isDisposed && (m.value.alphaMode === 'blend' || (m.value.transmission ?? 0) > 0)).slice(0, 500).map((m) => ({ node: m.node, box: this._worldBounds(m.node) }));
			const crossing = new Set<SceneNode>();
			clear.forEach((a, i) => {
				for (const b of clear.slice(i + 1)) if (a.box && b.box && a.box.min.every((v, k) => v <= b.box!.max[k]! && a.box!.max[k]! >= b.box!.min[k]!)) crossing.add(a.node).add(b.node);
			});
			if (crossing.size) {
				findings.push({
					check: 'crossing-transparency',
					severity: 'info',
					message: `${crossing.size} see-through mesh(es) overlap: sorted by their centers, parts of them can be drawn in the wrong order.`,
					suggestion: 'If it shows, draw them in any order: update_view { transparency: "any-order" }, or useOIT() in the app.',
					nodes: [...crossing].slice(0, 50).map((n) => this._idOf(n)),
				});
			}
		}

		return {
			ok: !findings.some((f) => f.severity !== 'info'),
			findings,
			summary: { nodes: nodeCount, meshes: meshes.length, drawCalls, measuredDrawCalls, triangles },
		};
	}

	private _hasShadowLight(): boolean {
		let found = false;
		const rec = (n: SceneNode): void => {
			if (!n.visible) return;
			const a = n.attachment;
			if ((a?.kind === 'directional-light' || a?.kind === 'spot-light' || a?.kind === 'rect-area-light') && a.castShadow) found = true;
			for (const c of n.children) rec(c);
		};
		rec(this.scene.root);
		return found;
	}

	raycast(params: RaycastParams): RaycastResult {
		const origin = finiteTuple(params.origin, 3, 'origin') as Vec3T;
		const dir = finiteTuple(params.direction, 3, 'direction') as Vec3T;
		const len = Math.hypot(dir[0], dir[1], dir[2]);
		if (len === 0) invalid('direction must be non-zero');
		const direction: Vec3T = [dir[0] / len, dir[1] / len, dir[2] / len];
		this.scene.update();
		for (const m of this._meshes()) {
			if (m.attachment.geometry.isDisposed) continue;
			const g = m.attachment.geometry.value;
			if (!this._raycaster.hasBVH(g)) {
				this._raycaster.getOrBuildBVH(g);
				this._bvhBuilt++;
			}
		}
		const prevMask = this._raycaster.layerMask;
		if (params.layerMask !== undefined) this._raycaster.layerMask = parseMask(params.layerMask, 'layerMask');
		const hit: RaycastHit = { node: null, triangleIndex: -1, distance: Infinity, point: [0, 0, 0], u: 0, v: 0 };
		const t0 = now();
		let ok: boolean;
		try {
			ok = this._raycaster.raycastNodeFirst(this.scene.root, { origin, direction }, hit, params.maxDistance ?? Infinity);
		} finally {
			this._raycaster.layerMask = prevMask;
		}
		const queryMs = now() - t0;
		this._bvhQueries++;
		this._bvhTimes.push(queryMs);
		if (this._bvhTimes.length > 120) this._bvhTimes.shift();
		if (!ok || !hit.node || hit.node.attachment?.kind !== 'mesh') return { hit: false, queryMs };

		const a = hit.node.attachment;
		const g = a.geometry.value;
		const t = hit.triangleIndex;
		const i0 = g.indices[t * 3]!;
		const i1 = g.indices[t * 3 + 1]!;
		const i2 = g.indices[t * 3 + 2]!;
		const w0 = 1 - hit.u - hit.v;
		const lerp = (arr: Float32Array, stride: number, k: number): number => arr[i0 * stride + k]! * w0 + arr[i1 * stride + k]! * hit.u + arr[i2 * stride + k]! * hit.v;
		const instanceIndex = hit.instanceIndex !== undefined && hit.instanceIndex >= 0 ? hit.instanceIndex : null;
		let world: Mat4 = hit.node.worldMatrix;
		if (instanceIndex !== null && a.instances) {
			world = multiplyMat4(createMat4(), hit.node.worldMatrix, a.instances.subarray(instanceIndex * 16, instanceIndex * 16 + 16));
		}
		let normal: Vec3T | null = null;
		const inv = createMat4();
		if (invertMat4(inv, world)) {
			const nl: Vec3T = [lerp(g.normals, 3, 0), lerp(g.normals, 3, 1), lerp(g.normals, 3, 2)];
			// Normal matrix = inverse-transpose of the upper 3×3 (column-major: (M⁻¹)ᵀ[r][c] = inv[r*4 + c]).
			const n: Vec3T = [0, 1, 2].map((r) => inv[r * 4]! * nl[0] + inv[r * 4 + 1]! * nl[1] + inv[r * 4 + 2]! * nl[2]) as Vec3T;
			const nlen = Math.hypot(n[0], n[1], n[2]) || 1;
			normal = [n[0] / nlen, n[1] / nlen, n[2] / nlen];
		}
		return {
			hit: true,
			queryMs,
			nodeId: this._idOf(hit.node),
			name: hit.node.name,
			distance: hit.distance,
			point: vec3(hit.point),
			normal,
			uv: g.uvs ? [lerp(g.uvs, 2, 0), lerp(g.uvs, 2, 1)] : null,
			barycentric: [hit.u, hit.v],
			triangleIndex: t,
			instanceIndex,
		};
	}

	dispose(): void {
		if (this._disposed) return;
		this._disposed = true;
		for (const r of this._restore.splice(0)) r();
		this._liveLight?.dispose();
		for (const b of this._bakes.splice(0)) b();
		for (const w of this._frameWaiters.splice(0)) w({ frameMs: 0, drawCalls: 0, shadowDrawCalls: 0, triangles: 0, visitedNodes: 0, culledNodes: 0, gpuBytes: 0 });
		// Dispose nodes that only devtools history kept alive, then drop devtools-held refs.
		for (const n of new Set(this._nodesById.values())) if (!this._isAttached(n) && n.parent === null) n.dispose();
		for (const h of this._held) h.release();
		this._held.clear();
		this._undo.length = 0;
		this._redo.length = 0;
	}

	[Symbol.dispose](): void {
		this.dispose();
	}
}

