import { SceneNode, type GeometryData, type LightAttachment, type MaterialData, type MeshAttachment, type NodeAttachment, type ResourceHandle, type SceneGraph } from 'ather3d/core';
import { composeInstanceMatrices, createMat4, instancedBoundsAABB, invertMat4, multiplyMat4, transformAABB, type AABB, type Mat4 } from 'ather3d/math';
import { createBoxGeometry, createSphereGeometry, instanceCountOf, registerMaterial, uploadGeometry, type FrameStats, type Renderer } from 'ather3d/renderer';
import { Raycaster, type RaycastHit } from 'ather3d/spatial';
import { useRectAreaLights, useRectAreaLightShadows } from 'ather3d/shading';
import type { TextureDescriptor } from 'ather3d/hal';
import { generateSceneCode, unifiedDiff, type CodegenNode, type CodegenResource } from './codegen.ts';
import {
	BRIDGE_PROTOCOL_VERSION,
	BridgeRequestError,
	type ApplyResult,
	type AttachmentSnapshot,
	type AttachmentSpec,
	type AuditFinding,
	type AuditOptions,
	type AuditReport,
	type BoundsT,
	type DiffExport,
	type FrameSample,
	type GeometryPrimitive,
	type HistoryResult,
	type InstanceSpec,
	type LightShadowT,
	type LightSnapshot,
	type LightSpec,
	type MaterialSpec,
	type MemoryReport,
	type Mutation,
	type NodeId,
	type NodeInspection,
	type NodePatch,
	type NodeSnapshot,
	type NodeSpec,
	type RaycastParams,
	type RaycastResult,
	type ResourceId,
	type ResourceSnapshot,
	type SceneSnapshot,
	type SceneStats,
	type TextureInfo,
	type Vec3T,
} from './protocol.ts';

export interface DevtoolsSessionOptions {
	readonly scene: SceneGraph;
	/** Enables GPU uploads for created geometry plus frame/shader/texture instrumentation. */
	readonly renderer?: Renderer;
	/** Share the app's raycaster so BVH caches (and the `missing-bvh` audit) reflect the app. */
	readonly raycaster?: Raycaster;
	/** Headless measuring: `scene.measure` renders a frame from this camera instead of awaiting the app's next frame. */
	readonly measure?: { readonly camera: SceneNode; readonly aspect: number };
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

function materialOf(m: MaterialData): Required<MaterialSpec> {
	return { baseColor: [...m.baseColor], metallic: m.metallic, roughness: m.roughness, castsShadow: m.castsShadow };
}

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
		this._walk(() => {});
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
		};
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
			return { ...base, triangles: g.indices.length / 3, vertexCount: g.positions.length / 3 };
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
		}
	}

	private _geometry(id: ResourceId): ResourceHandle<GeometryData> {
		const h = this._resById.get(id);
		if (!h || this._resKind.get(h) !== 'geometry') return invalid(`unknown geometry id "${id}"`);
		if (h.isDisposed) return invalid(`geometry "${id}" is disposed`);
		return h as ResourceHandle<GeometryData>;
	}

	private _material(id: ResourceId): ResourceHandle<MaterialData> {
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
		this._walk(() => {});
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
				} else {
					return invalid(`unknown primitive "${(g as { primitive: string }).primitive}"`);
				}
				const label = String(mut.label || mut.id);
				const bytes = data.positions.byteLength + data.normals.byteLength + data.indices.byteLength;
				const handle = this._renderer ? uploadGeometry(this.scene, this._renderer, label, data) : this.scene.registry.create(label, data, bytes, () => {});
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
				const s = mut.material;
				const material: Required<MaterialSpec> = {
					baseColor: s.baseColor ? (finiteTuple(s.baseColor, 4, 'baseColor') as Required<MaterialSpec>['baseColor']) : [1, 1, 1, 1],
					metallic: s.metallic ?? 0.2,
					roughness: s.roughness ?? 0.45,
					castsShadow: s.castsShadow ?? true,
				};
				const handle = registerMaterial(this.scene, String(mut.label || mut.id), { ...material, baseColor: [...material.baseColor] });
				this._resIds.set(handle, mut.id);
				this._resById.set(mut.id, handle);
				this._resKind.set(handle, 'material');
				this._creations.set(mut.id, { material });
				this._held.add(handle);
				created.resources.push(mut.id);
				return { undo: () => {}, redo: () => {} };
			}
			case 'update_material': {
				const handle = this._material(mut.id);
				const target = handle.value as { -readonly [K in keyof MaterialData]: MaterialData[K] };
				const prev = materialOf(target);
				const next = { ...prev, ...mut.patch };
				finiteTuple(next.baseColor, 4, 'baseColor');
				const write = (m: Required<MaterialSpec>): void => {
					target.baseColor = [...m.baseColor];
					target.metallic = m.metallic;
					target.roughness = m.roughness;
					target.castsShadow = m.castsShadow;
				};
				write(next);
				return { undo: () => write(prev), redo: () => write(next) };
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
				this._nodeIds.set(node, mut.id);
				this._nodesById.set(mut.id, node);
				parent.add(node);
				created.nodes.push(mut.id);
				return { undo: () => parent.remove(node), redo: () => parent.add(node) };
			}
			case 'update_node': {
				const n = this._node(mut.id);
				const p: NodePatch = mut.patch ?? {};
				if (n === this.scene.root && (p.parent !== undefined || p.attachment !== undefined)) invalid('the root node cannot be re-parented or given an attachment');
				const prev = {
					parent: n.parent,
					index: n.parent ? n.parent.children.indexOf(n) : -1,
					position: vec3(n.position),
					quaternion: [...n.quaternion],
					scale: vec3(n.scale),
					visible: n.visible,
					layerMask: n.layerMask,
					attachment: n.attachment,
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
				const after = {
					parent: n.parent,
					position: vec3(n.position),
					quaternion: [...n.quaternion],
					scale: vec3(n.scale),
					visible: n.visible,
					layerMask: n.layerMask,
					attachment: n.attachment,
				};
				const restore = (st: typeof after, index = -1): void => {
					this._applyTransform(n, st);
					n.visible = st.visible;
					n.layerMask = st.layerMask;
					if (st.attachment !== n.attachment) this._setAttachment(n, st.attachment);
					if (st.parent && st.parent !== n.parent) this._insert(st.parent, n, index);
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
			default:
				return invalid(`unknown mutation op "${(mut as { op: string }).op}"`);
		}
	}

	/** Applies mutations atomically as one undoable transaction; any failure rolls all of them back. */
	apply(mutations: readonly Mutation[], label = 'mutation'): ApplyResult {
		this._assertWritable();
		if (!Array.isArray(mutations)) invalid('mutations must be an array');
		const steps: Undoable[] = [];
		const created = { nodes: [] as NodeId[], resources: [] as ResourceId[] };
		try {
			mutations.forEach((m, i) => {
				try {
					steps.push(this._applyOne(m, created));
				} catch (err) {
					const msg = err instanceof Error ? err.message : String(err);
					throw new BridgeRequestError(err instanceof BridgeRequestError ? err.code : 'internal', `mutation[${i}] (${(m as { op?: string })?.op ?? '?'}): ${msg}`);
				}
			});
		} catch (err) {
			for (let i = steps.length - 1; i >= 0; i--) steps[i]!.undo();
			for (const id of created.nodes) this._nodesById.delete(id);
			throw err;
		}
		const tx: Transaction = { id: this._txSeq++, label: String(label), mutations: structuredClone(mutations as Mutation[]), steps };
		if (steps.length) {
			this._undo.push(tx);
			if (this._undo.length > MAX_HISTORY) this._undo.shift();
			this._redo.length = 0;
		}
		return { transactionId: tx.id, label: tx.label, applied: steps.length, createdNodes: created.nodes, createdResources: created.resources };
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
		this._assertWritable();
		const tx = this._undo.pop();
		if (tx) {
			for (let i = tx.steps.length - 1; i >= 0; i--) tx.steps[i]!.undo();
			this._redo.push(tx);
		}
		return this._history(tx);
	}

	redo(): HistoryResult {
		this._assertWritable();
		const tx = this._redo.pop();
		if (tx) {
			for (const s of tx.steps) s.redo();
			this._undo.push(tx);
		}
		return this._history(tx);
	}

	// ------------------------------------------------------------------ code diff

	private _sceneCode(): string {
		this._walk(() => {});
		const resources: CodegenResource[] = [];
		const seen = new Set<ResourceId>();
		const nodes: CodegenNode[] = [];
		this._walk((n) => {
			if (n === this.scene.root) return;
			const a = n.attachment;
			let attachment: CodegenNode['attachment'] = null;
			if (a?.kind === 'mesh') {
				const gid = this._resIdOf(a.geometry, 'geometry');
				const mid = this._resIdOf(a.material, 'material');
				for (const [id, h, kind] of [[gid, a.geometry, 'geometry'], [mid, a.material, 'material']] as const) {
					if (!seen.has(id)) {
						seen.add(id);
						resources.push({ key: id, label: h.label, kind, creation: this._creations.get(id) ?? null });
					}
				}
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
			});
		});
		return generateSceneCode(resources, nodes);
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

