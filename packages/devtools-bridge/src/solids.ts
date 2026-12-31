// Joining and cutting solids: loaded when an agent first does.
import { SceneNode, type GeometryData, type ResourceHandle } from 'ather3d/core';
import { commonSolid, cutSolid, joinSolids } from 'ather3d/solids';
import type { QuatT, Vec3T } from './protocol.ts';

export interface PlacedSolid { readonly geometry: ResourceHandle<GeometryData>; readonly position?: Vec3T; readonly quaternion?: QuatT; readonly scale?: Vec3T }

export function combineSolids(how: 'join' | 'cut' | 'common', parts: readonly PlacedSolid[]): GeometryData {
	const [first, ...rest] = parts.map(({ geometry, position, quaternion, scale }) => {
		if (!position && !quaternion && !scale) return geometry.value;
		const n = new SceneNode({ ...(position ? { position } : {}), ...(quaternion ? { quaternion } : {}), ...(scale ? { scale } : {}) });
		// Only looked at: it holds nothing.
		n.attachment = { kind: 'mesh', geometry } as SceneNode['attachment'];
		return n;
	});
	return { join: joinSolids, cut: cutSolid, common: commonSolid }[how](first!, ...rest);
}
