// Draws a skeleton's bones (Three.js SkeletonHelper): a tapered shape from each joint to each of its child joints.
import { SceneNode, unlitMaterial, type GeometryData, type MeshAttachment, type SceneGraph, type SkeletonData } from '../core/index.ts';
import { computeAABBFromPositions } from '../math/index.ts';
import { registerMaterial, uploadGeometry, type Renderer } from '../renderer/index.ts';

const DISPOSE: typeof Symbol.dispose = typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface SkeletonHelperOptions {
	/** Linear RGB color of the bones (default a light blue). */
	readonly color?: readonly [number, number, number];
	/** Draw the bones over the meshes they sit inside, as Three.js does (default `true`). `false` lets meshes hide them. */
	readonly onTop?: boolean;
}

export interface SkeletonHelper extends Disposable {
	/** One node per bone. Each is a child of its bone's joint, so it moves with the skeleton. */
	readonly bones: readonly SceneNode[];
	/** Shows or hides every bone. */
	visible: boolean;
	/** Removes the bones from the scene and frees their geometry and material. */
	dispose(): void;
}

/** A unit bone along +Y: a four-sided double pyramid, widest a tenth of the way along, its faces flat-shaded. */
function boneGeometry(): GeometryData {
	const w = 0.08, r = 0.1;
	const base: readonly [number, number, number] = [0, 0, 0], tip: readonly [number, number, number] = [0, 1, 0];
	const ring = [[w, r, 0], [0, r, w], [-w, r, 0], [0, r, -w]] as const;
	const positions: number[] = [], normals: number[] = [];
	const tri = (a: readonly number[], b: readonly number[], c: readonly number[]): void => {
		const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], v = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
		const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
		const l = Math.hypot(n[0]!, n[1]!, n[2]!);
		for (const p of [a, b, c]) positions.push(p[0]!, p[1]!, p[2]!), normals.push(n[0]! / l, n[1]! / l, n[2]! / l);
	};
	for (let i = 0; i < 4; i++) {
		const a = ring[i]!, b = ring[(i + 1) % 4]!;
		tri(base, b, a);
		tri(tip, a, b);
	}
	const p = new Float32Array(positions);
	return { positions: p, normals: new Float32Array(normals), indices: Uint16Array.from({ length: p.length / 3 }, (_, i) => i), bounds: computeAABBFromPositions(p) };
}

/** A bone: under its joint, reaching to one child joint, and following that joint if it moves. */
class BoneNode extends SceneNode {
	private readonly _to: SceneNode;
	private _at: readonly [number, number, number] | null = null;

	constructor(to: SceneNode, attachment: MeshAttachment) {
		super({ name: `bone:${to.name}`, attachment });
		this._to = to;
		this._follow();
	}

	override updateWorldMatrices(forceParentDirty = false): number {
		this._follow();
		return super.updateWorldMatrices(forceParentDirty);
	}

	private _follow(): void {
		const p = this._to.position;
		if (this._at && this._at[0] === p[0] && this._at[1] === p[1] && this._at[2] === p[2]) return;
		this._at = [p[0], p[1], p[2]];
		const len = Math.hypot(p[0], p[1], p[2]);
		// The rotation taking +Y to the child's direction (the half-way quaternion; the opposite direction turns about X).
		const [x, y, z] = len > 0 ? [p[0] / len, p[1] / len, p[2] / len] : [0, 1, 0];
		const qw = 1 + y;
		if (qw < 1e-6) this.setQuaternion(1, 0, 0, 0);
		else {
			const l = Math.hypot(z, 0, -x, qw);
			this.setQuaternion(z / l, 0, -x / l, qw / l);
		}
		this.setScale(len, len, len);
	}
}

function jointsOf(source: SkeletonData | SceneNode): Set<SceneNode> {
	if (!(source instanceof SceneNode)) return new Set(source.joints);
	const joints = new Set<SceneNode>();
	const walk = (n: SceneNode): void => {
		if (n.attachment?.kind === 'mesh' && n.attachment.skin) for (const j of n.attachment.skin.joints) joints.add(j);
		for (const c of n.children) walk(c);
	};
	walk(source);
	return joints;
}

/**
 * Draws the bones of `source` (Three.js `SkeletonHelper`): a skin's joints, or every skin of the meshes under
 * a node. Each bone runs from a joint to one of its child joints, so a joint with three children has three. The
 * bones are nodes under the joints themselves, so they follow every pose with no update call, including joints
 * that move away from their parent. By default they draw over the character (a `depthTest: false` unlit
 * material), cast no shadow, and are left out of nothing else: remove them with `dispose()`.
 */
export function createSkeletonHelper(scene: SceneGraph, renderer: Renderer, source: SkeletonData | SceneNode, options: SkeletonHelperOptions = {}): SkeletonHelper {
	const joints = jointsOf(source);
	const geometry = uploadGeometry(scene, renderer, 'ather3d:skeleton-helper', boneGeometry());
	const [r, g, b] = options.color ?? [0.35, 0.65, 1];
	const material = registerMaterial(scene, 'ather3d:skeleton-helper', unlitMaterial({ baseColor: [r, g, b, 1], ...(options.onTop === false ? {} : { depthTest: false }) }));
	const attachment: MeshAttachment = { kind: 'mesh', geometry, material, castShadow: false, receiveShadow: false };
	const bones: BoneNode[] = [];
	for (const joint of joints)
		for (const child of [...joint.children]) {
			if (!joints.has(child)) continue;
			const bone = new BoneNode(child, attachment);
			joint.add(bone);
			bones.push(bone);
		}
	// The bones hold the geometry and material now.
	geometry.release();
	material.release();
	let visible = true;
	const helper: SkeletonHelper = {
		bones,
		get visible() {
			return visible;
		},
		set visible(v: boolean) {
			visible = v;
			for (const bone of bones) bone.visible = v;
		},
		dispose() {
			for (const bone of bones) bone.dispose();
			bones.length = 0;
		},
		[DISPOSE]() {
			helper.dispose();
		},
	};
	return helper;
}
