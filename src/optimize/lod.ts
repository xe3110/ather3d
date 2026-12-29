import type { SceneNode } from '../core/index.ts';
import { viewExtent } from '../controls/pointer-ray.ts';
import { instancedBoundsAABB, invertMat4, createMat4, multiplyMat4, transformAABB, transformPoint, type AABB, type Vec3 } from '../math/index.ts';

export interface LODLevel {
	/** What to show at this level: a mesh, or a group. Only its `visible` is changed. */
	readonly node: SceneNode;
	/**
	 * The least size on screen it is shown at: the object's height as a share of the view's (0.5: half of it).
	 * 0 on the last level keeps the object in sight at any distance; above 0, smaller ones vanish.
	 */
	readonly size: number;
}

export interface LODEntry {
	readonly levels: readonly LODLevel[];
	/** The level shown: an index in `levels`, or `levels.length` when the object is too small to show. */
	level: number;
	/** @internal Its bounding sphere, in its first level's space. */
	readonly center: Vec3;
	readonly radius: number;
}

/**
 * Levels of detail: shows each object at the level that suits its size on screen. Size, not distance, so levels hold
 * for any field of view, canvas and object scale, and for orthographic cameras (Three.js's `LOD` goes by distance).
 * Call `update(camera)` before each render.
 */
export class LODs {
	readonly entries = new Set<LODEntry>();
	/** Multiplies every size: 2 keeps detail twice as far, 0.5 drops it twice as near (a slow device). */
	quality = 1;
	/** How far past a level's size an object must shrink before it leaves it, so that it doesn't flicker between two (default 0.1). */
	hysteresis = 0.1;

	/** Adds an object's levels, most detailed first. They should sit in the same place, such as in one group. */
	add(levels: readonly LODLevel[]): LODEntry {
		const first = levels[0]?.node;
		if (!first || levels.some((l, i) => i > 0 && l.size >= levels[i - 1]!.size)) throw new Error('ather3d: LODs.add() needs levels from the largest size to the smallest');
		// The first level's bounds, in its own space.
		let top = first;
		while (top.parent) top = top.parent;
		top.updateWorldMatrices();
		const inverse = createMat4(), local = createMat4();
		invertMat4(inverse, first.worldMatrix);
		const all: AABB = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }, box: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
		const visit = (n: SceneNode): void => {
			const a = n.attachment;
			if (a?.kind === 'mesh') {
				multiplyMat4(local, inverse, n.worldMatrix);
				if (a.instances) instancedBoundsAABB(box, a.geometry.value.bounds, local, a.instances);
				else transformAABB(box, a.geometry.value.bounds, local);
				for (let k = 0; k < 3; k++) (all.min[k] = Math.min(all.min[k]!, box.min[k]!)), (all.max[k] = Math.max(all.max[k]!, box.max[k]!));
			}
			n.children.forEach(visit);
		};
		visit(first);
		if (all.min[0] === Infinity) throw new Error('ather3d: the first level of detail has no mesh');
		const half = [0, 1, 2].map((k) => (all.max[k]! - all.min[k]!) / 2) as Vec3;
		const entry: LODEntry = { levels, level: 0, center: [all.min[0] + half[0], all.min[1] + half[1], all.min[2] + half[2]], radius: Math.hypot(...half) };
		this.entries.add(entry);
		levels.forEach((l, i) => (l.node.visible = i === 0));
		return entry;
	}

	/** Forgets an object, leaving it at the level it is at. */
	remove(entry: LODEntry): void {
		this.entries.delete(entry);
	}

	/** Shows each object at its level for `camera`. Returns how many changed. */
	update(camera: SceneNode): number {
		const view = viewExtent(camera, 1);
		const done = new Set<SceneNode>(), eye: Vec3 = [0, 0, 0], at: Vec3 = [0, 0, 0];
		const refresh = (n: SceneNode): void => {
			while (n.parent) n = n.parent;
			if (!done.has(n)) done.add(n), n.updateWorldMatrices();
		};
		refresh(camera);
		transformPoint(eye, camera.worldMatrix, [0, 0, 0]);
		let changed = 0;
		for (const e of this.entries) {
			const { levels, level } = e, first = levels[0]!.node, m = first.worldMatrix;
			refresh(first);
			transformPoint(at, m, e.center);
			const scale = Math.max(Math.hypot(m[0]!, m[1]!, m[2]!), Math.hypot(m[4]!, m[5]!, m[6]!), Math.hypot(m[8]!, m[9]!, m[10]!));
			const radius = e.radius * scale, distance = Math.hypot(at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]);
			const size = ((radius / view.halfH) * this.quality) / (view.ortho ? 1 : Math.max(distance, radius, 1e-9));
			let next = 0;
			while (next < levels.length && size < levels[next]!.size * (next === level ? 1 - this.hysteresis : 1)) next++;
			if (next === level) continue;
			if (levels[level]) levels[level]!.node.visible = false;
			if (levels[next]) levels[next]!.node.visible = true;
			e.level = next;
			changed++;
		}
		return changed;
	}
}
