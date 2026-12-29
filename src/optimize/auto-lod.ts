import { SceneNode, type GeometryData, type MeshAttachment, type ResourceHandle, type SceneGraph } from '../core/index.ts';
import { uploadGeometry, type Renderer } from '../renderer/index.ts';
import type { LODEntry, LODs } from './lod.ts';
import { simplifyGeometry } from './simplify.ts';

export interface AutoLODOptions {
	/** Each simpler level's share of the mesh's triangles (default `[0.4, 0.15, 0.05]`). */
	readonly ratios?: readonly number[];
	/** How far a level's surface may stray on screen, as a share of the view's height (default 0.001: a pixel in 1,000). Levels change sooner with more. */
	readonly error?: number;
}

/** The levels made of each geometry, so that meshes that share it share them: with how far they stray, over its size. */
const made = new WeakMap<GeometryData, { readonly of: string; readonly levels: { readonly handle: ResourceHandle<GeometryData>; readonly error: number }[] }>();

/**
 * Gives the mesh at `node` simpler levels of detail, made with `simplifyGeometry()`, and adds them to `lods`. Each is
 * shown from the size on screen at which how it strays from the mesh can't be seen. The mesh moves to a child of `node`,
 * next to its levels, so `node` moves and hides them all. Meshes that share geometry share the levels. Making them takes
 * a while for big ones (about a second for 200,000 triangles). Returns `null`, and changes nothing, for a mesh that no level
 * would make much simpler.
 */
export function addAutoLOD(lods: LODs, node: SceneNode, scene: SceneGraph, renderer: Renderer, { ratios = [0.4, 0.15, 0.05], error: allowed = 0.001 }: AutoLODOptions = {}): LODEntry | null {
	const mesh = node.attachment;
	if (mesh?.kind !== 'mesh') throw new Error('ather3d: addAutoLOD() needs a node with a mesh');
	const full = mesh.geometry.value;
	const known = made.get(full);
	let levels = known?.levels ?? [];
	// Not made yet, or freed since, with the last mesh that used them.
	const fresh = known?.of !== `${ratios}` || levels.some((l) => l.handle.isDisposed);
	if (fresh) {
		const { min, max } = full.bounds, size = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
		made.set(full, { of: `${ratios}`, levels: (levels = []) });
		let from = full, strayed = 0;
		for (const ratio of ratios) {
			// Each from the last: faster, and their errors add up.
			const { geometry, error } = simplifyGeometry(from, (ratio * full.indices.length) / from.indices.length);
			// One hardly simpler than the last isn't worth its memory.
			if (geometry.indices.length > from.indices.length * 0.8) continue;
			strayed += error / size;
			from = geometry;
			levels.push({ handle: uploadGeometry(scene, renderer, 'ather3d:lod', geometry), error: strayed });
		}
	}
	if (!levels.length) return null;
	const add = (geometry: ResourceHandle<GeometryData>): SceneNode => {
		const child = new SceneNode({ name: node.name, layerMask: node.layerMask, attachment: { ...(mesh as MeshAttachment), geometry } });
		node.add(child);
		return child;
	};
	const nodes = [mesh.geometry, ...levels.map((l) => l.handle)].map(add);
	// The meshes hold the levels now.
	if (fresh) for (const { handle } of levels) handle.release();
	node.attach(null);
	// A level takes over where the one before it is larger than its own error allows.
	let least = Infinity;
	return lods.add(nodes.map((n, i) => ({ node: n, size: i < levels.length ? (least = Math.min(least * 0.99, allowed / Math.max(levels[i]!.error * 2, 1e-5))) : 0 })));
}
