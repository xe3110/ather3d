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
export interface Bounds { min: Vec3; max: Vec3 }

/**
 * Makes a node a physics body (ather3d/physics), fitted to its mesh. 'moving' (default) falls, 'fixed' stays, 'driven' goes where its node
 * is put. Shape by default: ball for spheres, box for boxes, the triangles if fixed, else the tightest convex solid. mass in kg.
 */
export interface Body {
	kind?: 'moving' | 'fixed' | 'driven';
	shape?: 'box' | 'ball' | 'cylinder' | 'capsule' | 'hull' | 'mesh';
	size?: Vec3; mass?: number; density?: number; friction?: number; bounce?: number; drag?: number; spinDrag?: number; gravity?: number;
	upright?: boolean; sensor?: boolean; velocity?: Vec3; spin?: Vec3;
}
/** at / to / axis in world space. rope: max; spring: length, swings a second, damping 0..1; hinge / slide: min, max, and a motor's speed and strength. */
export interface JointInit { kind?: 'ball' | 'hinge' | 'slide' | 'fixed' | 'rope' | 'spring'; at?: Vec3; to?: Vec3; axis?: Vec3; min?: number; max?: number; length?: number; swings?: number; damping?: number; speed?: number; strength?: number; collide?: boolean }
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
	readonly body: Body | null;
	/** Plain data kept with the node. `extras.scripts` ([{ name, values }]) are the scripts ather3d/scripts runs on it. */
	readonly extras: Record<string, unknown>;
	/** World box of its mesh, as moved by this script; null without one, or where it isn't known until applied (joined solids). */
	readonly bounds: Bounds | null;
}

export interface Instance { position: Vec3; quaternion?: Quat; scale?: Vec3 }
/** `instances` → ONE instanced draw call for all copies (prefer over many nodes). */
export interface MeshInit { geometry: string; material: string; castShadow?: boolean; receiveShadow?: boolean; instances?: Instance[] }
/** `kind` defaults to the current light's kind, else 'directional'. Past 8 direct lights, the app needs useClusteredLighting(). */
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
	body?: Body;
	extras?: Record<string, unknown>;
}

/** Partial update; mesh/light/camera fields merge into the current values. `mesh: null` detaches, `body: null` too; an extras key set to null goes. */
export interface NodeUpdate {
	parent?: string | NodeRef;
	position?: Vec3;
	quaternion?: Quat;
	scale?: Vec3;
	visible?: boolean;
	mesh?: Partial<MeshInit> | null;
	light?: LightInit;
	camera?: CameraInit;
	body?: Body | null;
	extras?: Record<string, unknown>;
}

/** transparency 'any-order': crossing see-through surfaces look right. occlusion: skip meshes hidden behind others. liveLight: bounced light in a box, null = off. */
export interface View {
	transparency?: 'sorted' | 'any-order';
	occlusion?: boolean | { triangles: number };
	liveLight?: { min: Vec3; max: Vec3; spacing?: number; rays?: number; budget?: number; sky?: Vec3 } | null;
}
export interface RayHit { hit: boolean; nodeId?: string; name?: string; distance?: number; point?: Vec3; normal?: Vec3 | null; instanceIndex?: number | null }
export interface Simulated { seconds: number; atRest: boolean; moved: string[]; touches: { a: string; b: string; at: Vec3; speed: number; time: number }[] }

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
	/** Joins two bodies, or one to the world (b null). Returns the joint's id. */
	join(a: string | NodeRef, b: string | NodeRef | null, joint?: JointInit): string;
	/** Takes a joint away. */
	unjoin(id: string): void;
	view(patch: View): void;
	// Ask the live scene, this script's edits included (also in dry runs). Send many at once with Promise.all.
	/** The nearest mesh along a ray. */
	ray(origin: Vec3, direction: Vec3, maxDistance?: number): Promise<RayHit>;
	/** The shortest walk for someone of this size: its corners, or null. */
	path(from: Vec3, to: Vec3, walker?: { radius?: number; height?: number; step?: number; slope?: number }): Promise<Vec3[] | null>;
	/** Lets the bodies fall and settle (default 5 s, or until all rest) and leaves their nodes where they end. Meshes that are no bodies stand still, unless loose. */
	simulate(options?: { seconds?: number; gravity?: Vec3; loose?: boolean; push?: { node: string | NodeRef; impulse: Vec3; at?: Vec3 }[] }): Promise<Simulated>;
	/** Bends the `bones` nodes above `node` (default 2) so that it is at `target`. Returns how far off it stays. */
	reach(node: string | NodeRef, target: Vec3, options?: { bones?: number; pole?: Vec3 }): Promise<number>;
	/** Turns the node so that its axis (default +Z) points at target. */
	aim(node: string | NodeRef, target: Vec3, options?: { axis?: Vec3; max?: number }): Promise<void>;
}

export interface MaterialParams {
	baseColor: RGBA; metallic: number; roughness: number; castsShadow: boolean;
	/** Default 'pbr'. Clearcoat, sheen, glass (transmission), iridescence and anisotropy need 'physical'. */
	shading?: 'pbr' | 'physical' | 'lambert' | 'phong' | 'toon' | 'unlit' | 'skin';
	/** Linear RGB it glows with. */
	emissiveFactor?: Vec3;
	alphaMode?: 'opaque' | 'mask' | 'blend'; alphaCutoff?: number; doubleSided?: boolean;
	receiveShadows?: boolean; depthTest?: boolean; depthWrite?: boolean; fog?: boolean; toneMapped?: boolean; envMapIntensity?: number; normalScale?: number;
	specularColor?: Vec3; specularFactor?: number; shininess?: number; toonSteps?: number; rimStrength?: number;
	clearcoat?: number; clearcoatRoughness?: number; sheen?: number; sheenColor?: Vec3; sheenRoughness?: number; scatterColor?: Vec3;
	ior?: number; transmission?: number; thickness?: number; attenuationDistance?: number; attenuationColor?: Vec3;
	iridescence?: number; iridescenceIOR?: number; anisotropy?: number; anisotropyRotation?: number; dispersion?: number;
}
/** Sizes in units, angles in radians. Planes and discs face +Z; cylinders, cones, capsules and lathes stand along Y. Capsule height is its straight part. */
export type Shape =
	| { primitive: 'plane'; width?: number; height?: number; widthSegments?: number; heightSegments?: number }
	| { primitive: 'disc'; radius?: number; innerRadius?: number; segments?: number }
	| { primitive: 'cylinder'; radiusTop?: number; radiusBottom?: number; height?: number; radialSegments?: number; heightSegments?: number; openEnded?: boolean }
	| { primitive: 'cone'; radius?: number; height?: number; radialSegments?: number; heightSegments?: number; openEnded?: boolean }
	| { primitive: 'torus'; radius?: number; tube?: number; radialSegments?: number; tubularSegments?: number }
	| { primitive: 'capsule'; radius?: number; height?: number; capSegments?: number; radialSegments?: number }
	| { primitive: 'lathe'; points: [radius: number, height: number][]; segments?: number; arc?: number }
	| { primitive: 'tube'; path: Vec3[]; radius?: number; radialSegments?: number; closed?: boolean }
	| { primitive: 'extrude'; outline: [number, number][]; depth?: number; holes?: [number, number][][]; bevel?: number };
/** A geometry id, placed around the first; or a node, whose mesh counts where it is now. */
export type Solid = string | NodeRef | { geometry: string; position?: Vec3; quaternion?: Quat; scale?: Vec3 };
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
	shape(shape: Shape, label?: string): string;
	/** Closed solids joined, cut out of the first, or what they share: a geometry in the first one's space. */
	join(first: Solid, others: Solid[], label?: string): string;
	cut(first: Solid, others: Solid[], label?: string): string;
	common(first: Solid, others: Solid[], label?: string): string;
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
