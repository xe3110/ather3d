// CodeMode SDK — the ONLY globals a CodeMode script can see. Source of truth for the
// generated LLM stub (generated/sdk.d.ts) and for the in-sandbox runtime (prelude.ts).
// @sdk-begin
/** Script body runs as an async function: `return` a JSON value. No fs/network/process/timers. */
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
/** Linear (not sRGB) RGBA in [0, 1]. Use ather.color('#rrggbb') to convert hex. */
export type RGBA = [number, number, number, number];
export type NodeKind = 'group' | 'mesh' | 'instanced-mesh' | 'light' | 'camera';

export interface MeshInfo { geometry: string; material: string; castShadow: boolean; receiveShadow: boolean; instanceCount: number | null; triangles: number }
export type LightKind = 'directional' | 'point' | 'spot' | 'rect' | 'ambient' | 'hemisphere' | 'probe' | 'reflection';
/**
 * `color` is the sky color for hemisphere lights, and a light probe's average color. Directional, spot and rect lights
 * cast shadows. A probe lights from all around, like ambient light that varies with direction.
 */
export interface LightInfo {
	kind: LightKind;
	color: Vec3;
	intensity: number;
	castShadow: boolean;
	/** directional / spot: world point the light aims at (default origin); rect: the point it faces (default: its node's -Z). */
	target?: Vec3;
	/** rect: the glowing rectangle's size, along the node's X and Y axes (default 10 × 10). */
	width?: number;
	height?: number;
	/** point / spot: fade-out distance (0 = none) and falloff exponent (default 2). */
	range?: number;
	decay?: number;
	/** spot: cone half-angle in radians and soft-edge fraction 0..1. */
	angle?: number;
	penumbra?: number;
	/** hemisphere: color for downward-facing surfaces. */
	groundColor?: Vec3;
	/**
	 * probe: 27 numbers, the RGB of 9 spherical-harmonic radiance coefficients (Three.js SphericalHarmonics3 order and scale).
	 * Setting only `color` makes a probe that lights evenly from all around in that color.
	 */
	sh?: number[];
	/** probe: makes it local, lighting meshes within this distance of the node in place of scene-wide probes. */
	radius?: number;
	/** reflection: the box (world units, centered on the node) whose shiny surfaces reflect the app's capture of it (bakeReflectionProbes). */
	size?: Vec3;
	/** reflection: fade-out distance past the box (default 1). */
	blend?: number;
	/** reflection: captured again every frame, so its reflections follow the scene (costly). */
	live?: boolean;
}
export interface CameraInfo { fovDeg: number; near: number; far: number }

/** Read-only snapshot of a node; re-read via scene.get(id) after updates. */
export interface NodeRef {
	readonly id: string;
	readonly name: string;
	readonly kind: NodeKind;
	readonly parent: string | null;
	readonly children: readonly string[];
	readonly position: Vec3;
	readonly quaternion: Quat;
	readonly scale: Vec3;
	readonly visible: boolean;
	readonly mesh: MeshInfo | null;
	readonly light: LightInfo | null;
	readonly camera: CameraInfo | null;
}

export interface Instance { position: Vec3; quaternion?: Quat; scale?: Vec3 }
/** `instances` → ONE instanced draw call for all copies (prefer over many nodes). */
export interface MeshInit { geometry: string; material: string; castShadow?: boolean; receiveShadow?: boolean; instances?: Instance[] }
/** `kind` defaults to the current light's kind, else 'directional'. Max 8 direct lights are shaded. */
export type LightInit = Partial<LightInfo>;
export interface CameraInit { fovDeg?: number; near?: number; far?: number }

/** Set at most one of mesh / light / camera. */
export interface NodeInit {
	name?: string;
	/** Default: scene root. */
	parent?: string | NodeRef;
	position?: Vec3;
	quaternion?: Quat;
	scale?: Vec3;
	visible?: boolean;
	mesh?: MeshInit;
	light?: LightInit;
	camera?: CameraInit;
}

/** Partial update; mesh/light/camera fields merge into the current values. `mesh: null` detaches. */
export interface NodeUpdate {
	parent?: string | NodeRef;
	position?: Vec3;
	quaternion?: Quat;
	scale?: Vec3;
	visible?: boolean;
	mesh?: Partial<MeshInit> | null;
	light?: LightInit;
	camera?: CameraInit;
}

export interface SceneApi {
	readonly root: NodeRef;
	get(id: string): NodeRef | undefined;
	/** Exact name or RegExp. */
	find(name: string | RegExp): NodeRef[];
	/** All nodes attached to the scene (depth-first). */
	nodes(): NodeRef[];
	create(init: NodeInit): NodeRef;
	update(node: string | NodeRef, patch: NodeUpdate): NodeRef;
	/** Detaches node + subtree (undoable). */
	remove(node: string | NodeRef): void;
}

export interface MaterialParams { baseColor: RGBA; metallic: number; roughness: number; castsShadow: boolean }
export interface ResourceInfo {
	readonly id: string;
	readonly kind: 'geometry' | 'material';
	readonly label: string;
	readonly byteLength: number;
	readonly triangles?: number;
	readonly material?: MaterialParams;
}

export interface AssetsApi {
	list(kind?: 'geometry' | 'material'): ResourceInfo[];
	find(label: string): ResourceInfo | undefined;
	/** Returns a geometry id. */
	box(size?: number, label?: string): string;
	sphere(radius?: number, widthSegments?: number, heightSegments?: number, label?: string): string;
	/** Returns a material id. */
	pbr(params?: Partial<MaterialParams> & { label?: string }): string;
	updateMaterial(id: string, patch: Partial<MaterialParams>): void;
}

export interface Estimate { meshes: number; drawCalls: number; shadowDrawCalls: number; triangles: number; resourceBytes: number; instanceBytes: number }
export interface DuplicateGroup { geometry: string; material: string; nodes: string[] }

export interface AuditApi {
	/** Estimate for the scene as modified so far by this script. */
	estimate(): Estimate;
	/** Estimate before this script ran. */
	baseline(): Estimate;
	/** Non-instanced meshes sharing geometry+material (default threshold 2). */
	duplicates(threshold?: number): DuplicateGroup[];
	/** Mutations recorded so far. */
	mutationCount(): number;
}

export interface AtherApi {
	readonly version: string;
	deg(degrees: number): number;
	quatFromAxisAngle(axis: Vec3, radians: number): Quat;
	/** Intrinsic XYZ Euler angles in radians. */
	quatFromEuler(x: number, y: number, z: number): Quat;
	/** countX × countZ points centred on the origin in the XZ plane. */
	grid(countX: number, countZ: number, spacing: number, y?: number): Vec3[];
	/** sRGB '#rrggbb' / 0xrrggbb → linear RGBA. */
	color(hex: string | number, alpha?: number): RGBA;
}

export interface ConsoleApi { log(...args: unknown[]): void; warn(...args: unknown[]): void; error(...args: unknown[]): void }
// @sdk-end

export interface CodeModeGlobals {
	scene: SceneApi;
	assets: AssetsApi;
	audit: AuditApi;
	ather: AtherApi;
	console: ConsoleApi;
}
