// Gradients of drawings as pictures. Loaded on demand; imports nothing.
import type { TextureData } from '../core/index.ts';
import type { SVGGradient } from './svg.ts';

/** @internal The color of each spot in a gradient's own space, 0 to 255 as the screen has it. */
export function spotOf({ radial, stops, spread, focus: [fx, fy, fr] }: SVGGradient): (u: number, v: number) => readonly number[] {
	const curve = (c: number): number => Math.max(0, Math.min(1, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)) * 255;
	// Colors mix as the screen has them.
	const own = stops.map(({ at, color }) => ({ at, c: [curve(color[0]), curve(color[1]), curve(color[2]), color[3] * 255] }));
	const spot = (t: number): readonly number[] => {
		if (spread === 'repeat') t -= Math.floor(t);
		else if (spread === 'reflect') t = Math.abs(t - 2 * Math.round(t / 2));
		const i = own.findIndex((s) => s.at > t), b = own[i], a = own[i - 1];
		if (!b) return own.at(-1)!.c;
		return a ? a.c.map((x, k) => x + ((b.c[k]! - x) * (t - a.at)) / (b.at - a.at)) : b.c;
	};
	const dr = 1 - fr, a = fx * fx + fy * fy - dr * dr;
	return (u, v) => {
		let t = u;
		if (radial) {
			// Of the circles that grow from the focus to the whole, the biggest that goes through here.
			const px = u - fx, py = v - fy, b = fr * dr - px * fx - py * fy, c = px * px + py * py - fr * fr;
			t = Math.abs(a) < 1e-9 ? c / (2 * b || 1e-9) : (b - Math.sqrt(Math.max(0, b * b - a * c))) / a;
		}
		return spot(t);
	};
}

/** @internal A picture of a gradient, that covers `box` of its own space: X alone counts in one along a line. One that is mirrored has two turns in it. */
export function paintGradient(gradient: SVGGradient, [x0, y0, x1, y1]: readonly [number, number, number, number]): TextureData {
	const [w, h] = gradient.radial ? [256, 256] : [512, 1], data = new Uint8Array(w * h * 4), at = spotOf(gradient);
	for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) data.set(at(x0 + ((x + 0.5) / w) * (x1 - x0), y0 + ((y + 0.5) / h) * (y1 - y0)).map(Math.round), o);
	return { width: w, height: h, format: 'rgba8unorm-srgb', data };
}
