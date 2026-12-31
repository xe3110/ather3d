/**
 * Wire contracts shared by `@ather3d/devtools-bridge` (scene side), `@ather3d/mcp`
 * (server side) and `@ather3d/codemode` (sandbox side). Everything here is a type
 * except the version, the tables of shapes and material fields, and the tiny `BridgeRequestError` class.
 */

export const BRIDGE_PROTOCOL_VERSION = 1 as const;
/** What this bridge can do beyond the first version. It says so in its `hello`, so that a newer server still works with an older app. */
export const ABILITIES = ['edit', 'slim', 'find', 'query', 'bake'] as const;
export type Ability = (typeof ABILITIES)[number];

export type Vec3T = [number, number, number];
export type QuatT = [number, number, number, number];
export type RGBA = [number, number, number, number];
/** Stable node id assigned by the bridge (`root`, `n1`, `n2`, ...). */
export type NodeId = string;
/** Stable resource id (geometry or material) assigned by the bridge or chosen by a mutation. */
export type ResourceId = string;

// ---------------------------------------------------------------- mutation specs

/** The material fields that can be set over the wire (all but textures), and what each takes: a [min, max] range, a choice, or a type. */
export const MATERIAL_FIELDS = {
	baseColor: 'rgba',
	metallic: [0, 1],
	roughness: [0, 1],
	castsShadow: 'boolean',
	shading: ['pbr', 'physical', 'lambert', 'phong', 'toon', 'unlit', 'skin'],
	emissiveFactor: 'rgb',
	alphaMode: ['opaque', 'mask', 'blend'],
	alphaCutoff: [0, 1],
	doubleSided: 'boolean',
	receiveShadows: 'boolean',
	depthTest: 'boolean',
	depthWrite: 'boolean',
	fog: 'boolean',
	toneMapped: 'boolean',
	envMapIntensity: [0, 1e4],
	normalScale: [-100, 100],
	specularColor: 'rgb',
	specularFactor: [0, 1],
	shininess: [0, 1e4],
	toonSteps: [1, 64],
	rimStrength: [0, 1],
	clearcoat: [0, 1],
	clearcoatRoughness: [0, 1],
	sheen: [0, 1],
	sheenColor: 'rgb',
	sheenRoughness: [0, 1],
	scatterColor: 'rgb',
	ior: [1, 10],
	transmission: [0, 1],
	thickness: [0, 1e6],
	attenuationDistance: [0, 1e9],
	attenuationColor: 'rgb',
	iridescence: [0, 1],
	iridescenceIOR: [1, 10],
	anisotropy: [0, 1],
	anisotropyRotation: [-100, 100],
	dispersion: [0, 100],
} as const;

export interface MaterialSpec {
	readonly baseColor?: RGBA;
	readonly metallic?: number;
	readonly roughness?: number;
	readonly castsShadow?: boolean;
	/** Default `'pbr'`. Clearcoat, sheen, glass and so on need `'physical'`. The bridge loads the model's code. */
	readonly shading?: 'pbr' | 'physical' | 'lambert' | 'phong' | 'toon' | 'unlit' | 'skin';
	readonly emissiveFactor?: Vec3T;
	readonly alphaMode?: 'opaque' | 'mask' | 'blend';
	readonly alphaCutoff?: number;
	readonly doubleSided?: boolean;
	readonly receiveShadows?: boolean;
	readonly depthTest?: boolean;
	readonly depthWrite?: boolean;
	readonly fog?: boolean;
	readonly toneMapped?: boolean;
	readonly envMapIntensity?: number;
	readonly normalScale?: number;
	readonly specularColor?: Vec3T;
	readonly specularFactor?: number;
	readonly shininess?: number;
	readonly toonSteps?: number;
	readonly rimStrength?: number;
	readonly clearcoat?: number;
	readonly clearcoatRoughness?: number;
	readonly sheen?: number;
	readonly sheenColor?: Vec3T;
	readonly sheenRoughness?: number;
	readonly scatterColor?: Vec3T;
	readonly ior?: number;
	readonly transmission?: number;
	readonly thickness?: number;
	readonly attenuationDistance?: number;
	readonly attenuationColor?: Vec3T;
	readonly iridescence?: number;
	readonly iridescenceIOR?: number;
	readonly anisotropy?: number;
	readonly anisotropyRotation?: number;
	readonly dispersion?: number;
}
/** A material as it is: the four basic fields, and those others that are set. */
export type MaterialT = Required<Pick<MaterialSpec, 'baseColor' | 'metallic' | 'roughness' | 'castsShadow'>> & MaterialSpec;

/** The simple shapes of `ather3d/shapes`: what each takes, in its function's order, and the defaults. */
export const SHAPES = {
	plane: { width: 1, height: 1, widthSegments: 1, heightSegments: 1 },
	disc: { radius: 1, innerRadius: 0, segments: 48 },
	cylinder: { radiusTop: 1, radiusBottom: 1, height: 1, radialSegments: 32, heightSegments: 1, openEnded: false },
	cone: { radius: 1, height: 1, radialSegments: 32, heightSegments: 1, openEnded: false },
	torus: { radius: 1, tube: 0.4, radialSegments: 16, tubularSegments: 64 },
	capsule: { radius: 0.5, height: 1, capSegments: 8, radialSegments: 32 },
} as const;
export type ShapeName = keyof typeof SHAPES;
type ShapeSpec = { readonly [K in ShapeName]: { readonly primitive: K } & { readonly [P in keyof (typeof SHAPES)[K]]?: (typeof SHAPES)[K][P] extends boolean ? boolean : number } }[ShapeName];

/** A solid to combine: a geometry, placed in the first one's space; or a node, whose mesh counts where it is now. */
export type SolidPart = ResourceId | { readonly geometry: ResourceId; readonly position?: Vec3T; readonly quaternion?: QuatT; readonly scale?: Vec3T } | { readonly node: NodeId };

export type GeometryPrimitive =
	| { readonly primitive: 'box'; readonly size?: number }
	| { readonly primitive: 'sphere'; readonly radius?: number; readonly widthSegments?: number; readonly heightSegments?: number }
	| ShapeSpec
	/** `points`: `[radius, height]` pairs, turned round the Y axis. */
	| { readonly primitive: 'lathe'; readonly points: readonly (readonly [number, number])[]; readonly segments?: number; readonly arc?: number }
	| { readonly primitive: 'tube'; readonly path: readonly Vec3T[]; readonly radius?: number; readonly radialSegments?: number; readonly closed?: boolean }
	/** An outline in the XY plane given thickness along Z. `bevel` rounds its edges by so much. */
	| { readonly primitive: 'extrude'; readonly outline: readonly (readonly [number, number])[]; readonly depth?: number; readonly holes?: readonly (readonly (readonly [number, number])[])[]; readonly bevel?: number }
	/** Closed solids put together, cut out of the first, or what they share. */
	| { readonly primitive: 'join' | 'cut' | 'common'; readonly of: readonly SolidPart[] };

/** What makes a node a body in `ather3d/physics`. */
export interface BodySpec {
	/** `'moving'` (default): gravity moves it; `'fixed'`: it stays; `'driven'`: it goes where its node is put. */
	readonly kind?: 'moving' | 'fixed' | 'driven';
	/** Fitted to the node's mesh. Default: a ball for a sphere, a box for a box, its triangles if fixed, else the tightest convex solid. */
	readonly shape?: 'box' | 'ball' | 'cylinder' | 'capsule' | 'hull' | 'mesh';
	/** Full width, height and depth, instead of the mesh's (not for `hull` and `mesh`). */
	readonly size?: Vec3T;
	/** Kilograms (default: `density`, 1000 to a cubic unit, times its volume). */
	readonly mass?: number;
	readonly density?: number;
	readonly friction?: number;
	readonly bounce?: number;
	readonly drag?: number;
	readonly spinDrag?: number;
	readonly gravity?: number;
	readonly upright?: boolean;
	readonly sensor?: boolean;
	readonly velocity?: Vec3T;
	readonly spin?: Vec3T;
}

/** What holds body `a` to body `b`, or to the world (`b: null`). Fields as in ather3d's `JointOptions`. */
export interface JointSpec {
	readonly a: NodeId;
	readonly b?: NodeId | null;
	readonly kind?: 'ball' | 'hinge' | 'slide' | 'fixed' | 'rope' | 'spring';
	readonly at?: Vec3T;
	readonly to?: Vec3T;
	readonly axis?: Vec3T;
	readonly min?: number;
	readonly max?: number;
	readonly length?: number;
	readonly swings?: number;
	readonly damping?: number;
	readonly speed?: number;
	readonly strength?: number;
	readonly collide?: boolean;
}

export interface LiveLightSpec {
	/** The box it lights. */
	readonly min: Vec3T;
	readonly max: Vec3T;
	readonly spacing?: number;
	readonly rays?: number;
	readonly budget?: number;
	readonly sky?: Vec3T;
}

/** How the scene is drawn. Only what agents switched is known: what the app switched on itself doesn't show here. */
export interface ViewSpec {
	/** `'any-order'`: see-through surfaces that cross one another look right (`useOIT()`). */
	readonly transparency?: 'sorted' | 'any-order';
	/** Leaves out meshes that others hide (`useOcclusionCulling()`). `triangles`: the smallest worth asking about. */
	readonly occlusion?: boolean | { readonly triangles: number };
	/** Bounced light that follows the scene (`createLiveLight()`); `null` turns it off. */
	readonly liveLight?: LiveLightSpec | null;
}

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
			/** An id, or a new one described here. */
			readonly geometry: ResourceId | (GeometryPrimitive & { readonly label?: string });
			readonly material: ResourceId | (MaterialSpec & { readonly label?: string });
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
	readonly body?: BodySpec;
	/** Plain data kept with the node: `extras.scripts` are what `ather3d/scripts` runs. */
	readonly extras?: Readonly<Record<string, unknown>>;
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
	/** Replaces the whole body; `null` takes it out of the physics. */
	readonly body?: BodySpec | null;
	/** Merged into what is there; a key set to `null` goes, and `null` alone removes them all. */
	readonly extras?: Readonly<Record<string, unknown>> | null;
}

/** One change. What is made without an `id` is given one, which the result names. */
export type Edit = Mutation | { [M in Extract<Mutation, { op: `create_${string}` }> as M['op']]: Omit<M, 'id' | 'label'> & { readonly id?: string; readonly label?: string } }[Extract<Mutation, { op: `create_${string}` }>['op']];

export type Mutation =
	| { readonly op: 'create_geometry'; readonly id: ResourceId; readonly label: string; readonly geometry: GeometryPrimitive }
	| { readonly op: 'create_material'; readonly id: ResourceId; readonly label: string; readonly material: MaterialSpec }
	| { readonly op: 'update_material'; readonly id: ResourceId; readonly patch: MaterialSpec }
	| { readonly op: 'create_node'; readonly id: NodeId; readonly spec: NodeSpec }
	| { readonly op: 'update_node'; readonly id: NodeId; readonly patch: NodePatch }
	| { readonly op: 'delete_node'; readonly id: NodeId }
	| { readonly op: 'create_joint'; readonly id: string; readonly joint: JointSpec }
	| { readonly op: 'delete_joint'; readonly id: string }
	| { readonly op: 'update_view'; readonly patch: ViewSpec };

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
	readonly body?: BodySpec;
	readonly extras?: Readonly<Record<string, unknown>>;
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
	readonly material?: MaterialT;
	/** A geometry's box in its own space. */
	readonly bounds?: BoundsT;
}

export interface SceneSnapshot {
	readonly protocol: typeof BRIDGE_PROTOCOL_VERSION;
	readonly rootId: NodeId;
	readonly nodes: readonly NodeSnapshot[];
	readonly resources: readonly ResourceSnapshot[];
	/** Next free numeric suffix for `n<k>` node ids / `r<k>` resource ids (lets sandboxes pre-allocate ids). */
	readonly nextNodeSeq: number;
	readonly nextResourceSeq: number;
	readonly joints?: readonly (JointSpec & { readonly id: string })[];
	readonly view?: ViewSpec;
}

/**
 * A snapshot of what differs from the defaults, for scripts: about a quarter of the size. Nodes come parents first,
 * so `children` and `worldBounds` follow from the rest; an instanced mesh has its own space's box.
 */
export type SlimSnapshot = Omit<SceneSnapshot, 'nodes' | 'resources'> & {
	readonly nodes: readonly (Pick<NodeSnapshot, 'id'> & Partial<NodeSnapshot> & { readonly bounds?: BoundsT })[];
	readonly resources: readonly (Pick<ResourceSnapshot, 'id' | 'kind' | 'label' | 'byteLength'> & Partial<ResourceSnapshot>)[];
};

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
	| 'missing-bvh'
	| 'hidden-geometry'
	| 'crossing-transparency';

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
		readonly params: MaterialT;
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

// ---------------------------------------------------------------- questions

/** Where a node ends up, in its parent's space. */
export interface PoseT {
	readonly id: NodeId;
	readonly position: Vec3T;
	readonly quaternion: QuatT;
}

export type SceneQuery =
	| ({ readonly kind: 'ray' } & RaycastParams)
	/** The shortest way someone of this size can walk. */
	| { readonly kind: 'path'; readonly from: Vec3T; readonly to: Vec3T; readonly radius?: number; readonly height?: number; readonly step?: number; readonly slope?: number }
	/** What physics does with the bodies in so many seconds (default 5, or until all rest). `loose` lets bodies pass through meshes that are none. */
	| { readonly kind: 'simulate'; readonly seconds?: number; readonly gravity?: Vec3T; readonly loose?: boolean; readonly push?: readonly { readonly node: NodeId; readonly impulse: Vec3T; readonly at?: Vec3T }[] }
	/** How the `bones` nodes above `node` bend for it to be at `target`. */
	| { readonly kind: 'reach'; readonly node: NodeId; readonly target: Vec3T; readonly bones?: number; readonly pole?: Vec3T }
	/** How `node` turns so that its `axis` (default +Z) points at `target`. */
	| { readonly kind: 'aim'; readonly node: NodeId; readonly target: Vec3T; readonly axis?: Vec3T; readonly max?: number };

export interface SimulateResult {
	/** Simulated time, and whether everything had come to rest by then. */
	readonly seconds: number;
	readonly atRest: boolean;
	/** Those that moved. */
	readonly poses: readonly PoseT[];
	/** The first to touch, in order. */
	readonly touches: readonly { readonly a: NodeId; readonly b: NodeId; readonly at: Vec3T; readonly speed: number; readonly time: number }[];
	readonly ms: number;
}
export interface QueryResults {
	ray: RaycastResult;
	path: { readonly found: boolean; readonly points: readonly Vec3T[]; readonly length: number };
	simulate: SimulateResult;
	/** `off`: how far from the target it still is. */
	reach: { readonly poses: readonly PoseT[]; readonly off: number };
	aim: { readonly poses: readonly PoseT[] };
}
export type QueryResult = QueryResults[keyof QueryResults] | { readonly error: string };

export interface FindParams {
	/** Part of the name, in any case. */
	readonly name?: string;
	readonly kind?: 'group' | 'mesh' | 'light' | 'camera' | 'body';
	/** Only this node's descendants. */
	readonly under?: NodeId;
	/** Only those whose box is within `radius` of `at`. */
	readonly near?: { readonly at: Vec3T; readonly radius: number };
	/** At most so many (default 50), after the first `skip`. */
	readonly limit?: number;
	readonly skip?: number;
}
export interface FindResult {
	/** How many match, and how many nodes there are. */
	readonly total: number;
	readonly of: number;
	readonly nodes: readonly { readonly id: NodeId; readonly name: string; readonly kind: string; readonly parent: NodeId | null; readonly position: Vec3T; readonly [more: string]: unknown }[];
}

export interface BakeParams {
	/** Texels to a unit (default 4), ways looked from each (default 32), and bounces (default 2). */
	readonly texels?: number;
	readonly samples?: number;
	readonly bounces?: number;
	/** The light map's largest side (default 1024). */
	readonly size?: number;
	readonly sky?: Vec3T;
	readonly direct?: boolean;
	/** Fills the box with light probes so far apart, which light what moves. */
	readonly probes?: { readonly min: Vec3T; readonly max: Vec3T; readonly spacing: number };
	/** Gives up after so long (default 60). */
	readonly maxSeconds?: number;
}
export interface BakeResult extends ApplyResult {
	readonly lit: readonly NodeId[];
	readonly probes: readonly NodeId[];
	readonly map: { readonly width: number; readonly height: number };
	readonly ms: number;
}

export interface ApplyResult {
	readonly transactionId: number;
	readonly label: string;
	readonly applied: number;
	readonly createdNodes: readonly NodeId[];
	readonly createdResources: readonly ResourceId[];
	/** With `measure`: the last frame before, and the first one after. */
	readonly measured?: { readonly before: FrameSample; readonly after: FrameSample } | null;
	/** With `inspect`: the nodes made and changed. */
	readonly nodes?: readonly NodeInspection[];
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
	/** What a script starts from. With an older bridge, a full snapshot holds the same. */
	'scene.slim': { params: Record<string, never>; result: SlimSnapshot };
	/** The nodes that match, briefly. */
	'scene.find': { params: FindParams; result: FindResult };
	/** Answers about the scene as it would be after `mutations`, which are taken back before anything is drawn. */
	'scene.query': { params: { readonly queries: readonly SceneQuery[]; readonly mutations?: readonly Edit[] }; result: readonly QueryResult[] };
	'scene.bake': { params: BakeParams; result: BakeResult };
	'scene.stats': { params: Record<string, never>; result: SceneStats };
	'scene.memory': { params: Record<string, never>; result: MemoryReport };
	'scene.inspect': { params: { id: NodeId }; result: NodeInspection };
	'scene.audit': { params: AuditOptions; result: AuditReport };
	'scene.raycast': { params: RaycastParams; result: RaycastResult };
	'scene.apply': { params: { mutations: readonly Edit[]; label: string; measure?: boolean; inspect?: boolean }; result: ApplyResult };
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
	/** Older bridges say nothing. */
	readonly abilities?: readonly string[];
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
	/** What the bridge at the other end can do, of `ABILITIES`. An endpoint without this can do all. */
	abilities?(): Promise<readonly string[]>;
}

export class BridgeRequestError extends Error {
	readonly code: BridgeErrorCode;
	constructor(code: BridgeErrorCode, message: string) {
		super(message);
		this.code = code;
		this.name = 'BridgeRequestError';
	}
}
