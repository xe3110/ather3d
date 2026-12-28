// Turning the colors of HDR and wide-gamut AVIF pictures into sRGB, for ./avif.ts, which loads this file only for them.
type Matrix = number[];

const times = (a: Matrix, b: Matrix): Matrix => a.map((_, i) => [0, 1, 2].reduce((sum, k) => sum + a[i - (i % 3) + k]! * b[k * 3 + (i % 3)]!, 0));
const diagonal = (a: number, b: number, c: number): Matrix => [a, 0, 0, 0, b, 0, 0, 0, c];
const inverse = (m: Matrix): Matrix => {
	const part = (i: number): number => {
		const c = i % 3, r = (i - c) / 3, at = (y: number, x: number): number => m[((c + y) % 3) * 3 + ((r + x) % 3)]!;
		return at(1, 1) * at(2, 2) - at(1, 2) * at(2, 1);
	};
	const all = m.map((_, i) => part(i)), whole = m[0]! * all[0]! + m[1]! * all[3]! + m[2]! * all[6]!;
	return all.map((v) => v / whole);
};
const apply = (m: Matrix, v: number[]): number[] => [0, 3, 6].map((i) => m[i]! * v[0]! + m[i + 1]! * v[1]! + m[i + 2]! * v[2]!);
const xyz = (x: number, y: number): number[] => [x / y, 1, (1 - x - y) / y];

/** Red, green, blue and white of ITU-T H.273's color primaries, as x and y. */
const D65 = [0.3127, 0.329], SRGB = [0.64, 0.33, 0.3, 0.6, 0.15, 0.06, ...D65];
const PRIMARIES: Record<number, number[]> = {
	4: [0.67, 0.33, 0.21, 0.71, 0.14, 0.08, 0.31, 0.316],
	5: [0.64, 0.33, 0.29, 0.6, 0.15, 0.06, ...D65],
	6: [0.63, 0.34, 0.31, 0.595, 0.155, 0.07, ...D65],
	7: [0.63, 0.34, 0.31, 0.595, 0.155, 0.07, ...D65],
	8: [0.681, 0.319, 0.243, 0.692, 0.145, 0.049, 0.31, 0.316],
	9: [0.708, 0.292, 0.17, 0.797, 0.131, 0.046, ...D65],
	10: [1, 0, 0, 1, 0, 0, 1 / 3, 1 / 3],
	11: [0.68, 0.32, 0.265, 0.69, 0.15, 0.06, 0.314, 0.351],
	12: [0.68, 0.32, 0.265, 0.69, 0.15, 0.06, ...D65],
	22: [0.63, 0.34, 0.295, 0.605, 0.155, 0.077, ...D65],
};
const BRADFORD = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];
/** Makes one white look like another. */
const adapt = (from: number[], to: number[]): Matrix => {
	const a = apply(BRADFORD, from), b = apply(BRADFORD, to);
	return times(inverse(BRADFORD), times(diagonal(b[0]! / a[0]!, b[1]! / a[1]!, b[2]! / a[2]!), BRADFORD));
};
/** From light in these primaries to XYZ, with D65 as white. */
const toXYZ = (p: number[]): Matrix => {
	const [r, g, b, w] = [0, 2, 4, 6].map((i) => (p[i + 1] ? xyz(p[i]!, p[i + 1]!) : [1, 0, 0])) as [number[], number[], number[], number[]];
	// Primaries on the axis (XYZ itself) have no brightness to divide by.
	if (!p[1]) b.splice(0, 3, 0, 0, 1), g.splice(0, 3, 0, 1, 0);
	const m = [r[0]!, g[0]!, b[0]!, r[1]!, g[1]!, b[1]!, r[2]!, g[2]!, b[2]!], s = apply(inverse(m), w);
	return times(adapt(w, xyz(0.3127, 0.329)), times(m, diagonal(s[0]!, s[1]!, s[2]!)));
};

type Curve = (v: number) => number;
const srgb: Curve = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** How bright HDR's plain white is, in cd/m² (ITU-R BT.2408). Light is relative to it. */
const WHITE = 203;
const PEAK = 1000 / WHITE;
const CURVES: Record<number, Curve> = {
	4: (v) => v ** 2.2,
	5: (v) => v ** 2.8,
	8: (v) => v,
	16: (v) => {
		const p = v ** (32 / 2523);
		return (10000 / WHITE) * (Math.max(0, p - 0.8359375) / (18.8515625 - 18.6875 * p)) ** (8192 / 1305);
	},
	17: (v) => (52.37 / 48) * v ** 2.6,
	18: (v) => (v <= 0.5 ? (v * v) / 3 : (Math.exp((v - 0.55991073) / 0.17883277) + 0.28466892) / 12),
};

/** The colors of an ICC profile that is made of three curves and a matrix. */
function readProfile(b: Uint8Array): [Matrix, Curve[]] | undefined {
	const v = new DataView(b.buffer, b.byteOffset, b.byteLength), tags = new Map<string, number>(), fixed = (p: number): number => v.getInt32(p) / 65536;
	const name = (p: number): string => String.fromCharCode(...b.subarray(p, p + 4));
	for (let i = 0; i < v.getUint32(128); i++) tags.set(name(132 + i * 12), v.getUint32(136 + i * 12));
	const [r, g, c] = ['r', 'g', 'b'].map((k) => tags.get(`${k}XYZ`)), curves = ['r', 'g', 'b'].map((k) => tags.get(`${k}TRC`));
	if (name(16) !== 'RGB ' || !r || !g || !c || curves.some((p) => !p)) return;
	const m = [0, 1, 2].flatMap((i) => [r, g, c].map((p) => fixed(p + 8 + i * 4)));
	return [
		times(adapt([0.9642, 1, 0.8249], xyz(0.3127, 0.329)), m),
		curves.map((at): Curve => {
			const p = at!, n = v.getUint32(p + 8);
			if (name(p) === 'curv') {
				if (n < 2) return (v0) => v0 ** (n ? v.getUint16(p + 12) / 256 : 1);
				const point = (i: number): number => v.getUint16(p + 12 + Math.min(i, n - 1) * 2) / 65535;
				return (v) => {
					const x = v * (n - 1), i = Math.floor(x);
					return point(i) + (point(i + 1) - point(i)) * (x - i);
				};
			}
			const kind = v.getUint16(p + 8), [e, a, d, k, limit, more, less] = Array.from({ length: 7 }, (_, i) => (i < [1, 3, 4, 5, 7][kind]! ? fixed(p + 12 + i * 4) : 0)) as [number, number, number, number, number, number, number];
			if (!kind) return (v) => v ** e;
			if (kind < 3) return (v) => (v >= -d / a ? (a * v + d) ** e + k : k);
			return (v) => (v >= limit ? (a * v + d) ** e + more : k * v + less);
		}),
	];
}

/**
 * Returns what turns a picture's colors (0 to 255, not premultiplied) into sRGB. HDR light is made to fit, as Chrome does
 * it: evenly darker up to plain white, then less and less bright up to 1000 cd/m². Without a result, the colors are sRGB
 * as they are.
 */
export function colorsToSRGB(primaries: number, transfer: number, icc?: Uint8Array): ((from: Float32Array, to: Uint8ClampedArray) => void) | undefined {
	let profile: ReturnType<typeof readProfile>;
	try {
		profile = icc && readProfile(icc);
	} catch {
		// A damaged profile: the colors are taken as they are.
	}
	if (icc && !profile) return;
	const curves = profile?.[1] ?? Array<Curve>(3).fill(CURVES[transfer] ?? srgb), hdr = !profile && (transfer === 16 || transfer === 18);
	const wide = toXYZ(PRIMARIES[9]!), own = profile?.[0] ?? toXYZ(PRIMARIES[primaries] ?? SRGB), m = times(inverse(toXYZ(SRGB)), hdr ? wide : own), first = times(inverse(wide), own);
	if (diagonal(1, 1, 1).every((v, i) => Math.abs(v - m[i]!) < 0.004) && curves.every((f) => [0.1, 0.3, 0.6, 0.9].every((v) => Math.abs(f(v) - srgb(v)) < 0.004))) return;
	const N = 4096, light = curves.map((f) => Float32Array.from({ length: N + 2 }, (_, i) => f(Math.min(1, i / N)))) as [Float32Array, Float32Array, Float32Array];
	// By the light's square root, in which this curve is nearly straight.
	const back = Float32Array.from({ length: N + 2 }, (_, i) => {
		const v = (i / N) ** 2;
		return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
	});
	const look = (t: Float32Array, v: number): number => {
		const x = (v < 0 ? 0 : v > 1 ? 1 : v) * N, i = x | 0;
		return t[i]! + (t[i + 1]! - t[i]!) * (x - i);
	};
	const bright = (v: number): number => {
		if (v <= 1) return 0.5;
		if (v >= PEAK) return 1 / v;
		// A curve from plain white to the peak, which begins as steep as the straight line before it.
		const s = (v - 1) / (0.65 + Math.sqrt(0.4225 + (PEAK - 2.3) * (v - 1)));
		return (0.5 + s * (0.65 - 0.15 * s)) / v;
	};
	return (from, to) => {
		for (let o = 0; o < from.length; o += 4) {
			let r = look(light[0], from[o]! / 255), g = look(light[1], from[o + 1]! / 255), b = look(light[2], from[o + 2]! / 255);
			if (hdr) {
				// How a screen of 1000 cd/m² shows HLG, which is the scene's light.
				const by = transfer > 16 ? PEAK * (0.2627 * r + 0.678 * g + 0.0593 * b) ** 0.2 : 1;
				[r, g, b] = apply(first, [r * by, g * by, b * by]) as [number, number, number];
				const fit = bright(Math.max(r, g, b));
				(r *= fit), (g *= fit), (b *= fit);
			}
			for (let k = 0; k < 9; k += 3) to[o + k / 3] = look(back, Math.sqrt(Math.max(0, m[k]! * r + m[k + 1]! * g + m[k + 2]! * b)));
			to[o + 3] = from[o + 3]!;
		}
	};
}
