/**
 * Wire contracts shared by `@ather3d/devtools-bridge` (scene side), `@ather3d/mcp`
 * (server side) and `@ather3d/codemode` (sandbox side). Everything here is a type
 * except `BRIDGE_PROTOCOL_VERSION` and the tiny `BridgeRequestError` class.
 */

export const BRIDGE_PROTOCOL_VERSION = 1 as const;

export type Vec3T = [number, number, number];
export type QuatT = [number, number, number, number];
export type RGBA = [number, number, number, number];
/** Stable node id assigned by the bridge (`root`, `n1`, `n2`, ...). */
export type NodeId = string;
/** Stable resource id (geometry or material) assigned by the bridge or chosen by a mutation. */
export type ResourceId = string;

// ---------------------------------------------------------------- mutation specs

export interface MaterialSpec {
	readonly baseColor?: RGBA;
	readonly metallic?: number;
	readonly roughness?: number;
	readonly castsShadow?: boolean;
}

export type GeometryPrimitive =
	| { readonly primitive: 'box'; readonly size?: number }
	| { readonly primitive: 'sphere'; readonly radius?: number; readonly widthSegments?: number; readonly heightSegments?: number };

export interface InstanceSpec {
	readonly position: Vec3T;
	readonly quaternion?: QuatT;
	readonly scale?: Vec3T;
}

/** Shadow-map settings of a directional or spot light (same fields as ather3d's `LightShadowOptions`). */
export interface LightShadowT {
	readonly bias?: number;
	readonly normalBias?: number;
	readonly intensity?: number;
	readonly extent?: number;
	readonly near?: number;
	readonly far?: number;
	/** The shadow map's size in texels, each side (default: the renderer's). */
	readonly mapSize?: number;
}

/** A light as the bridge reports it. Fields match the ather3d light attachments. */
export type LightSnapshot =
	| { readonly kind: 'directional-light'; readonly color: Vec3T; readonly intensity: number; readonly castShadow: boolean; readonly target?: Vec3T; readonly shadow?: LightShadowT }
	| { readonly kind: 'point-light'; readonly color: Vec3T; readonly intensity: number; readonly range?: number; readonly decay?: number }
	| {
			readonly kind: 'spot-light';
			readonly color: Vec3T;
			readonly intensity: number;
			readonly castShadow: boolean;
			readonly target?: Vec3T;
			readonly angle?: number;
			readonly penumbra?: number;
			readonly range?: number;
			readonly decay?: number;
			readonly shadow?: LightShadowT;
	  }
	/**
	 * A glowing `width` × `height` rectangle on the node's X and Y axes, shining from its -Z side (or toward `target`),
	 * with soft shadows when `castShadow` is set. The app needs `useRectAreaLights()`, and for the shadows
	 * `useRectAreaLightShadows()` (ather3d/shading); the bridge calls them when it creates one.
	 */
	| { readonly kind: 'rect-area-light'; readonly color: Vec3T; readonly intensity: number; readonly width: number; readonly height: number; readonly target?: Vec3T; readonly castShadow?: boolean; readonly shadow?: LightShadowT }
	| { readonly kind: 'ambient-light'; readonly color: Vec3T; readonly intensity: number }
	| { readonly kind: 'hemisphere-light'; readonly skyColor: Vec3T; readonly groundColor: Vec3T; readonly intensity: number }
	/**
	 * `sh`: 27 numbers, the RGB of 9 spherical-harmonic radiance coefficients as in Three.js's `SphericalHarmonics3`. A new
	 * probe defaults to uniform white light. `radius` makes it local: it lights meshes near its node, in place of scene-wide probes.
	 */
	| { readonly kind: 'light-probe'; readonly sh: readonly number[]; readonly intensity: number; readonly radius?: number }
	/**
	 * Local reflections in a box of `size` centered on the node (turning with it), fading out over `blend` past it.
	 * The app captures them with `bakeReflectionProbes()`; until then a probe does nothing. `live` ones are captured
	 * again every frame.
	 */
	| { readonly kind: 'reflection-probe'; readonly size: Vec3T; readonly blend?: number; readonly intensity: number; readonly live?: boolean };

export type LightKind = LightSnapshot['kind'];

/** A light to create: like `LightSnapshot`, but colors default to white, intensity to 1 and `castShadow` to false. */
export type LightSpec = {
	readonly [K in LightKind]: { readonly kind: K } & Partial<Omit<Extract<LightSnapshot, { kind: K }>, 'kind'>>;
}[LightKind];

export type AttachmentSpec =
	| {
			readonly kind: 'mesh';
			readonly geometry: ResourceId;
			readonly material: ResourceId;
			readonly castShadow?: boolean;
			readonly receiveShadow?: boolean;
			/** Present → one GPU-instanced draw call for all instances. */
			readonly instances?: readonly InstanceSpec[];
	  }
	| LightSpec
	| { readonly kind: 'camera'; readonly fovDeg?: number; readonly near?: number; readonly far?: number; readonly reverseZ?: boolean; /** Orthographic instead of perspective. */ readonly ortho?: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number; readonly zoom?: number } | { readonly halfHeight: number } };

export interface NodeSpec {
	readonly name?: string;
	/** Defaults to `root`. */
	readonly parent?: NodeId;
	readonly position?: Vec3T;
	readonly quaternion?: QuatT;
	readonly scale?: Vec3T;
	readonly visible?: boolean;
	/** 64-bit layer mask as a decimal or `0x` hex string (JSON has no bigint). */
	readonly layerMask?: string;
	readonly attachment?: AttachmentSpec;
}

export interface NodePatch {
	readonly parent?: NodeId;
	readonly position?: Vec3T;
	readonly quaternion?: QuatT;
	readonly scale?: Vec3T;
	readonly visible?: boolean;
	readonly layerMask?: string;
	/** Replaces the whole attachment; `null` detaches it. */
	readonly attachment?: AttachmentSpec | null;
}

export type Mutation =
	| { readonly op: 'create_geometry'; readonly id: ResourceId; readonly label: string; readonly geometry: GeometryPrimitive }
	| { readonly op: 'create_material'; readonly id: ResourceId; readonly label: string; readonly material: MaterialSpec }
	| { readonly op: 'update_material'; readonly id: ResourceId; readonly patch: MaterialSpec }
	| { readonly op: 'create_node'; readonly id: NodeId; readonly spec: NodeSpec }
	| { readonly op: 'update_node'; readonly id: NodeId; readonly patch: NodePatch }
	| { readonly op: 'delete_node'; readonly id: NodeId };

// ---------------------------------------------------------------- snapshots

export interface BoundsT {
	readonly min: Vec3T;
	readonly max: Vec3T;
}

export type AttachmentSnapshot =
	| {
			readonly kind: 'mesh';
			readonly geometry: ResourceId;
			readonly material: ResourceId;
			readonly castShadow: boolean;
			readonly receiveShadow: boolean;
			/** `null` when not instanced. */
			readonly instanceCount: number | null;
			readonly triangles: number;
	  }
	| LightSnapshot
	| { readonly kind: 'camera'; readonly fovDeg: number; readonly near: number; readonly far: number; readonly reverseZ: boolean; readonly ortho?: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number; readonly zoom?: number } | { readonly halfHeight: number } };

export interface NodeSnapshot {
	readonly id: NodeId;
	readonly name: string;
	readonly parent: NodeId | null;
	readonly children: readonly NodeId[];
	readonly position: Vec3T;
	readonly quaternion: QuatT;
	readonly scale: Vec3T;
	readonly visible: boolean;
	readonly layerMask: string;
	readonly worldBounds: BoundsT | null;
	readonly attachment: AttachmentSnapshot | null;
}

export interface ResourceSnapshot {
	readonly id: ResourceId;
	readonly kind: 'geometry' | 'material';
	readonly label: string;
	readonly byteLength: number;
	readonly refCount: number;
	readonly disposed: boolean;
	readonly createdBy: 'app' | 'devtools';
	readonly triangles?: number;
	readonly vertexCount?: number;
	readonly material?: Required<MaterialSpec>;
}

export interface SceneSnapshot {
	readonly protocol: typeof BRIDGE_PROTOCOL_VERSION;
	readonly rootId: NodeId;
	readonly nodes: readonly NodeSnapshot[];
	readonly resources: readonly ResourceSnapshot[];
	/** Next free numeric suffix for `n<k>` node ids / `r<k>` resource ids (lets sandboxes pre-allocate ids). */
	readonly nextNodeSeq: number;
	readonly nextResourceSeq: number;
}

// ---------------------------------------------------------------- reports

export interface FrameSample {
	readonly frameMs: number;
	readonly drawCalls: number;
	readonly shadowDrawCalls: number;
	readonly triangles: number;
	readonly visitedNodes: number;
	readonly culledNodes: number;
	readonly gpuBytes: number;
}

export interface SceneStats {
	readonly backend: 'webgpu' | 'webgl2' | 'headless' | 'unknown';
	readonly lastFrame: FrameSample | null;
	readonly framesObserved: number;
	readonly avgFrameMs: number | null;
	/** Shader modules created since the devtools session attached (earlier ones are not visible to it). */
	readonly shaderCompilations: number;
	readonly bvh: { readonly queries: number; readonly lastQueryMs: number | null; readonly avgQueryMs: number | null; readonly treesBuilt: number };
}

export interface TextureInfo {
	readonly label: string;
	readonly width: number;
	readonly height: number;
	readonly format: string;
	readonly bytes: number;
}

export interface MemoryReport {
	readonly registry: { readonly allocatedBytes: number; readonly liveHandles: number };
	readonly geometries: readonly ResourceSnapshot[];
	readonly materials: readonly ResourceSnapshot[];
	/** Live registry handles not reachable from the scene and not held by devtools history. */
	readonly orphaned: { readonly handles: number; readonly bytes: number };
	/** Handles kept alive only by devtools (undo history / devtools-created resources). */
	readonly devtoolsRetained: { readonly handles: number; readonly bytes: number };
	readonly backend: { readonly allocatedBytes: number; readonly buffers: number; readonly textures: number; readonly pipelines: number } | null;
	readonly textures: readonly TextureInfo[];
	readonly estimatedVramBytes: number;
}

export type AuditCheck =
	| 'missing-disposal'
	| 'oversized-texture'
	| 'excessive-draw-calls'
	| 'uninstanced-duplicates'
	| 'color-space'
	| 'missing-bvh';

export interface AuditFinding {
	readonly check: AuditCheck;
	readonly severity: 'error' | 'warning' | 'info';
	readonly message: string;
	readonly suggestion: string;
	readonly nodes?: readonly NodeId[];
	readonly resources?: readonly ResourceId[];
}

export interface AuditOptions {
	readonly maxDrawCalls?: number;
	readonly maxTextureSize?: number;
	readonly duplicateThreshold?: number;
	readonly highPolyTriangles?: number;
}

export interface AuditReport {
	readonly ok: boolean;
	readonly findings: readonly AuditFinding[];
	/** `drawCalls` is estimated from the live graph; `measuredDrawCalls` is the last observed frame (may predate later edits). */
	readonly summary: { readonly nodes: number; readonly meshes: number; readonly drawCalls: number; readonly measuredDrawCalls: number | null; readonly triangles: number };
}

export interface NodeInspection extends NodeSnapshot {
	readonly attachedToScene: boolean;
	readonly localMatrix: readonly number[];
	readonly worldMatrix: readonly number[];
	readonly geometry?: {
		readonly id: ResourceId;
		readonly label: string;
		readonly attributes: ReadonlyArray<{ readonly name: string; readonly itemSize: number; readonly count: number; readonly type: string }>;
		readonly indexCount: number;
		readonly indexType: 'uint16' | 'uint32';
		readonly localBounds: BoundsT;
		readonly hasBVH: boolean;
	};
	readonly material?: {
		readonly id: ResourceId;
		readonly label: string;
		readonly params: Required<MaterialSpec>;
		/** Material-graph uniforms the StandardPBR shader binds for these params. */
		readonly graphUniforms: Readonly<Record<string, readonly number[]>>;
	};
}

export interface RaycastParams {
	readonly origin: Vec3T;
	readonly direction: Vec3T;
	readonly maxDistance?: number;
	readonly layerMask?: string;
}

export type RaycastResult =
	| { readonly hit: false; readonly queryMs: number }
	| {
			readonly hit: true;
			readonly queryMs: number;
			readonly nodeId: NodeId;
			readonly name: string;
			readonly distance: number;
			readonly point: Vec3T;
			readonly normal: Vec3T | null;
			readonly uv: [number, number] | null;
			readonly barycentric: [number, number];
			readonly triangleIndex: number;
			readonly instanceIndex: number | null;
	  };

export interface ApplyResult {
	readonly transactionId: number;
	readonly label: string;
	readonly applied: number;
	readonly createdNodes: readonly NodeId[];
	readonly createdResources: readonly ResourceId[];
}

export interface HistoryResult {
	readonly changed: boolean;
	readonly transaction: { readonly id: number; readonly label: string } | null;
	readonly undoDepth: number;
	readonly redoDepth: number;
}

export interface DiffExport {
	readonly transactions: ReadonlyArray<{ readonly id: number; readonly label: string; readonly mutations: readonly Mutation[] }>;
	/** Scene-as-code when the devtools session started. */
	readonly before: string;
	/** Scene-as-code now. */
	readonly after: string;
	/** Unified diff `before` → `after` (paste-ready review of every live edit). */
	readonly unifiedDiff: string;
}

// ---------------------------------------------------------------- bridge RPC

export interface BridgeMethods {
	'scene.snapshot': { params: Record<string, never>; result: SceneSnapshot };
	'scene.stats': { params: Record<string, never>; result: SceneStats };
	'scene.memory': { params: Record<string, never>; result: MemoryReport };
	'scene.inspect': { params: { id: NodeId }; result: NodeInspection };
	'scene.audit': { params: AuditOptions; result: AuditReport };
	'scene.raycast': { params: RaycastParams; result: RaycastResult };
	'scene.apply': { params: { mutations: readonly Mutation[]; label: string }; result: ApplyResult };
	/** Renders (headless) or awaits the next instrumented frame; `null` if none arrives. */
	'scene.measure': { params: Record<string, never>; result: FrameSample | null };
	'history.undo': { params: Record<string, never>; result: HistoryResult };
	'history.redo': { params: Record<string, never>; result: HistoryResult };
	'session.diff': { params: Record<string, never>; result: DiffExport };
}

export type BridgeMethod = keyof BridgeMethods;
export type BridgeParams<M extends BridgeMethod> = BridgeMethods[M]['params'];
export type BridgeResult<M extends BridgeMethod> = BridgeMethods[M]['result'];

export interface BridgeHello {
	readonly type: 'hello';
	readonly protocol: typeof BRIDGE_PROTOCOL_VERSION;
	readonly app: string;
	readonly backend: SceneStats['backend'];
	readonly readOnly: boolean;
}

export type ServerToBridge = {
	readonly [M in BridgeMethod]: { readonly type: 'request'; readonly id: number; readonly method: M; readonly params: BridgeParams<M> };
}[BridgeMethod];

export type BridgeError = { readonly code: BridgeErrorCode; readonly message: string };
export type BridgeErrorCode = 'not_found' | 'invalid' | 'read_only' | 'unsupported' | 'internal';

export type BridgeToServer =
	| BridgeHello
	| { readonly type: 'response'; readonly id: number; readonly ok: true; readonly result: unknown }
	| { readonly type: 'response'; readonly id: number; readonly ok: false; readonly error: BridgeError };

/** Transport-agnostic access to a live scene (in-process session or remote WebSocket bridge). */
export interface SceneEndpoint {
	call<M extends BridgeMethod>(method: M, params: BridgeParams<M>): Promise<BridgeResult<M>>;
	readonly description: string;
}

export class BridgeRequestError extends Error {
	readonly code: BridgeErrorCode;
	constructor(code: BridgeErrorCode, message: string) {
		super(message);
		this.code = code;
		this.name = 'BridgeRequestError';
	}
}
