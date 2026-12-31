// Ways across the scene: loaded when an agent first asks for one.
import type { SceneNode } from 'ather3d/core';
import { buildNavMesh, type NavMesh } from 'ather3d/nav';
import type { QueryResults, SceneQuery, Vec3T } from './protocol.ts';

const kept = new WeakMap<SceneNode, { key: string; nav: NavMesh }>();

/** `moves`: bodies that others push, which are not part of the ground. */
export function findPath(root: SceneNode, { from, to, radius = 0.4, height = 1.8, step = 0.4, slope = Math.PI / 4 }: Extract<SceneQuery, { kind: 'path' }>, moves: (n: SceneNode) => boolean): QueryResults['path'] {
	// The ground is kept for as long as no mesh changes.
	let hash = 17;
	const mix = (v: number): void => void (hash = Math.imul(hash ^ v, 0x01000193) >>> 0);
	const visit = (n: SceneNode): void => {
		if (!n.visible) return mix(1);
		if (n.attachment?.kind === 'mesh' && !moves(n)) mix(n.attachment.geometry.id), mix(n.worldEpoch);
		n.children.forEach(visit);
		mix(2);
	};
	visit(root);
	const key = [hash, radius, height, step, slope].join();
	let k = kept.get(root);
	if (k?.key !== key) kept.set(root, (k = { key, nav: buildNavMesh(root, { radius, height, step, slope, filter: (n) => !moves(n) }) }));
	const points = (k.nav.path(from, to) ?? []).map((p) => p.map((v) => Math.round(v * 1e4) / 1e4) as Vec3T);
	return { found: points.length > 0, points, length: Math.round(points.reduce((s, p, i) => s + (i ? Math.hypot(...p.map((v, j) => v - points[i - 1]![j]!)) : 0), 0) * 1e4) / 1e4 };
}
