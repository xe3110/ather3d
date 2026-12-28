// Rect area lights and their shadows, as apps install them. Their code is in modules of their own (./rect-lights.ts and its
// ./ltc-table.ts, and ./rect-shadows.ts) that load on demand and at the same time; only these few lines come up front.
import { effects, FRAME_LAYOUT, type RenderEffect } from './index.ts';
import { cullCasters } from './shadow-culling.ts';

const none = { frame() {}, draw: () => null };
const lights: RenderEffect = { ...none, lut: () => null };
const shadows: RenderEffect = { ...none, cull: cullCasters, rectShadows: null };
let lightsLoading: Promise<void> | undefined, shadowsLoading: Promise<void> | undefined;

/**
 * Enables rect area lights (`kind: 'rect-area-light'`). Their code and table load on demand; the promise resolves when
 * they have, and until then the lights don't draw. Until this is called, rect area lights are ignored (with one console
 * warning) and none of it loads. Their shadows are apart: `useRectAreaLightShadows()`.
 */
export function useRectAreaLights(): Promise<void> {
	// First, as clusters list the lights this puts in the table.
	if (!effects.includes(lights)) effects.unshift(lights);
	return (lightsLoading ??= Promise.all([import('./rect-lights.ts'), import('./ltc-table.ts')]).then(([m, t]) => void Object.assign(lights, m.createRectLights(effects, FRAME_LAYOUT.effects + 33, t.LTC_TABLE))));
}

/**
 * Enables soft shadows for rect area lights with `castShadow`, next to `useRectAreaLights()`. Their code loads on
 * demand; the promise resolves when it has, and until then the lights draw unshadowed. Until this is called those
 * lights cast no shadows (with one console warning), take no shadow-map tiles, and none of it loads.
 */
export function useRectAreaLightShadows(): Promise<void> {
	if (!effects.includes(shadows)) effects.push(shadows);
	return (shadowsLoading ??= import('./rect-shadows.ts').then((m) => void Object.assign(shadows, { rectShadows: m.rectShadows })));
}
