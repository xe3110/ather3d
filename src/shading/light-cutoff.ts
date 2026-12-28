// Light cutoff: what useLightCutoff() installs. Lights without a range get one in the frame's light table, where the
// shaders and clustered lighting find it as if the light had it.
import { effects, FRAME_LAYOUT, type RenderEffect } from './index.ts';

let cutoff = 0;

const cutoffEffect: RenderEffect = {
	draw: () => null,
	frame(fu, _scene, _settings, { table: t, lightCount }) {
		// The lights, then the rect lights, whose effect ran before this one.
		const n = lightCount + fu[FRAME_LAYOUT.effects + 33]!;
		for (let i = 0; i < n; i++) {
			const o = i * 16, bright = Math.max(t[o + 8]!, t[o + 9]!, t[o + 10]!) / cutoff / Math.PI;
			if (i >= lightCount) {
				if (t[o + 15]) continue;
				const w = Math.hypot(t[o + 4]!, t[o + 5]!, t[o + 6]!), h = Math.hypot(t[o + 7]!, t[o + 11]!, t[o + 12]!);
				t[o + 15] = Math.sqrt(bright * 4 * w * h);
				t[o + 3] = t[o + 15]! + Math.hypot(w, h);
			} else if (t[o + 3]! >= 0.5 && !t[o + 7] && t[o + 11]! > 0) t[o + 7] = bright ** (1 / t[o + 11]!);
		}
	},
};

/**
 * Gives every point, spot and rect area light without a `range` one: the distance at which it lights a white surface
 * facing it less than `min` (default 0.002), where it fades out to none. With `useClusteredLighting()` such lights then
 * cost only the pixels near them. It dims their far reaches a little, and shiny surfaces no longer mirror a rect light
 * from beyond it. `useLightCutoff(0)` turns it off again. Until this is called, this code is left out of the bundle.
 */
export function useLightCutoff(min = 0.002): void {
	cutoff = min;
	const at = effects.indexOf(cutoffEffect);
	if (at >= 0) effects.splice(at, 1);
	// After the rect lights are in the table, and before clusters list the lights by range.
	if (min > 0) effects.splice(effects.findIndex((e) => e.lut) + 1, 0, cutoffEffect);
}
