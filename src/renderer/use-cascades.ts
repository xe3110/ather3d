// Cascaded shadow maps, as apps install them: ./cascades.ts loads on demand, and only these few lines come up front.
import { createMat4, lookAtMat4, multiplyMat4, orthoZeroToOne } from '../math/index.ts';
import { effects, type RenderEffect } from '../shading/index.ts';
import { cullCasters } from '../shading/shadow-culling.ts';

const cascades: RenderEffect = { cull: cullCasters, cascades: null, frame() {}, draw: () => null };
let loading: Promise<void> | undefined;

/**
 * Enables cascaded shadow maps: a directional light with `shadow.cascades` (2 to 4, usually) gets that many shadow maps
 * that follow the camera, sharp near it and wider farther off, up to `shadow.distance`. They work with every
 * `shadowType`, material and lighting mode, and blend into one another. Each is one more shadow pass, which draws only
 * the casters in reach. Their code loads on demand; the promise resolves when it has, and until then such lights use
 * one shadow map, as they do (with one console warning) in apps that never call this, where none of it loads.
 */
export function useCascadedShadows(): Promise<void> {
	if (!effects.includes(cascades)) effects.push(cascades);
	return (loading ??= import('./cascades.ts').then((m) => void Object.assign(cascades, m.createCascades({ createMat4, lookAtMat4, multiplyMat4, orthoZeroToOne }))));
}
