// USD's lights and cameras, as nodes carry them. Loaded on demand; imports nothing at run time.
import type { NodeAttachment } from '../core/index.ts';

/** `get`: a property's value, by its name. The file's own units are kept; `loadModel()` turns them into meters. */
export function attachmentOf(type: string, get: (name: string) => unknown, warn: (message: string) => void): NodeAttachment | undefined {
	const number = (name: string, or: number): number => { const v = get(name); return typeof v === 'number' ? v : or; };
	if (type === 'Camera') {
		// Lenses and films are in tenths of the file's unit.
		const [near, far] = (get('clippingRange') ?? [1, 1e6]) as [number, number], tall = number('verticalAperture', 15.2908);
		return { kind: 'camera', near, far, reverseZ: true, fovRad: 2 * Math.atan(tall / 2 / number('focalLength', 50)), ...(get('projection') === 'orthographic' ? { ortho: { halfHeight: tall / 20 } } : {}) };
	}
	const light = (name: string, or: number): number => number(`inputs:${name}`, number(name, or)), color = Array.from((get('inputs:color') ?? get('color') ?? [1, 1, 1]) as ArrayLike<number>) as [number, number, number], even = !!(get('inputs:normalize') ?? get('normalize'));
	if (get('inputs:enableColorTemperature')) {
		// The color of something that hot, near enough (after Tanner Helland).
		const t = light('colorTemperature', 6500) / 100, cut = (x: number): number => Math.min(1, Math.max(0, x / 255)) ** 2.2;
		[t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332, t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * (t - 60) ** -0.0755, t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04].forEach((c, i) => (color[i]! *= cut(c)));
	}
	// How bright its surface is, which USD tells, times what is seen of it.
	const glow = light('intensity', type === 'DistantLight' ? 50000 : 1) * 2 ** light('exposure', 0), r = light('radius', 0.5), direction: [number, number, number] = [0, 0, -1];
	if (type === 'DistantLight') {
		const spread = Math.PI * Math.sin((light('angle', 0.53) * Math.PI) / 360) ** 2;
		return { kind: 'directional-light', color, direction, castShadow: false, intensity: even || !spread ? glow : glow * spread };
	}
	if (type === 'DomeLight' || type === 'DomeLight_1') {
		if (get('inputs:texture:file') ?? get('texture:file')) warn('the picture around the scene that a USD dome light has is left out: the light comes evenly from all around');
		return { kind: 'ambient-light', color, intensity: glow * Math.PI };
	}
	const cone = light('shaping:cone:angle', 90);
	if (type === 'RectLight' && cone >= 90) {
		const width = light('width', 1), height = light('height', 1);
		return { kind: 'rect-area-light', color, width, height, intensity: even ? glow / (width * height) : glow };
	}
	const long = light('length', 1), w = light('width', 1), h = light('height', 1), [seen, all] = type === 'CylinderLight' ? [2 * r * long, 2 * Math.PI * r * long] : type === 'RectLight' ? [w * h, w * h] : type === 'DiskLight' ? [Math.PI * r * r, Math.PI * r * r] : type === 'SphereLight' ? [Math.PI * r * r, 4 * Math.PI * r * r] : [0, 1];
	if (!seen) return void warn(`USD ${type}s are left out`);
	const intensity = (even ? glow / all : glow) * seen;
	// A disk shines to its front only.
	return cone < 90 || type === 'DiskLight' ? { kind: 'spot-light', color, intensity, direction, castShadow: false, angle: (Math.min(cone, 89) * Math.PI) / 180, penumbra: cone < 90 ? Math.min(1, light('shaping:cone:softness', 0)) : 1 } : { kind: 'point-light', color, intensity };
}
