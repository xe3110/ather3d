// Shadow culling: what useShadowCulling() installs, and cascaded and rect area light shadows bring with them. Each
// shadow pass draws only the casters in its own view, and a pass with none is left out.
import type { AABB, Frustum, Mat4 } from '../math/index.ts';
import { effects, type RenderEffect, type ShadowCaster } from './index.ts';

/** @internal The casters among `meshes` that a shadow pass's view can hold. */
export function cullCasters<T extends ShadowCaster>(viewProj: Mat4, meshes: readonly T[], frustum: Frustum, bounds: (mesh: T) => AABB): readonly T[] {
	frustum.setFromViewProjection(viewProj, false);
	return meshes.filter((m) => {
		const a = m.attachment;
		// Points and lines are wider than their bounds, and instances and displaced surfaces leave theirs.
		return a.castShadow && ((a.geometry.value.topology ?? 'triangles') !== 'triangles' || a.instances || a.material.value.displacementTexture || frustum.intersectsAABB(bounds(m)));
	});
}

const cullEffect: RenderEffect = { cull: cullCasters, frame() {}, draw: () => null };

/**
 * Makes each shadow pass draw only the casters in its own view, and leaves out the passes without any: fewer draws for
 * point lights (6 views each) and for lights that see a small part of a big scene. The shadows are the same.
 * `useCascadedShadows()` and `useRectAreaLightShadows()` turn it on too. Until one of them is called, every pass draws
 * every caster, and this code is left out of the bundle.
 */
export function useShadowCulling(): void {
	if (!effects.includes(cullEffect)) effects.push(cullEffect);
}
