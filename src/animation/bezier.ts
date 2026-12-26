// Bezier curves with 2D handles (time, value) on each key, as COLLADA, Maya and Three.js r188's InterpolateBezier use.
import { trackStride, type Interpolant, type KeyframeTrack } from './index.ts';

/**
 * An `Interpolant` for curves drawn with Bezier handles, as animation tools export them (Three.js r188
 * `InterpolateBezier`): each key has an in-handle and an out-handle per component, as `[time, value]` pairs, laid
 * out key by key and component by component (`stride * 2` numbers a key), at absolute times and values.
 * `times` and `values` are the keys they belong to. Between two keys, the curve follows the first key's out-handle
 * and the second key's in-handle, as in Three.js.
 *
 * The handles are kept relative to their keys: their times as a share of the gap to the neighboring key, their
 * values as offsets. So cutting the clip (`subclip()`), shifting or scaling its time (`shiftClip()`,
 * `scaleClip()`) or making it additive (`makeClipAdditive()`) keeps the curve's shape.
 */
export function bezierInterpolant(times: ArrayLike<number>, values: ArrayLike<number>, inTangents: ArrayLike<number>, outTangents: ArrayLike<number>): Interpolant {
	const n = times.length;
	const stride = n > 0 ? Math.round(values.length / n) : 0;
	if (inTangents.length !== n * stride * 2 || outTangents.length !== n * stride * 2)
		throw new Error(`ather3d/animation: bezierInterpolant needs ${n * stride * 2} numbers in each handle array (two per key and component)`);
	// side -1: an in-handle (toward the key before), +1: an out-handle (toward the key after).
	const rel = (h: ArrayLike<number>, side: number): Float64Array => {
		const out = new Float64Array(h.length);
		for (let k = 0; k < n; k++) {
			const gap = (times[k + side] ?? times[k]!) - times[k]!;
			for (let c = 0; c < stride; c++) {
				const o = (k * stride + c) * 2;
				out[o] = gap !== 0 ? (h[o]! - times[k]!) / gap : 0;
				out[o + 1] = h[o + 1]! - values[k * stride + c]!;
			}
		}
		return out;
	};
	const inRel = rel(inTangents, -1), outRel = rel(outTangents, 1);
	return {
		name: 'bezier',
		interpolate(track: KeyframeTrack, i: number, time: number, out: Float32Array): void {
			const s = trackStride(track), t = track.times, v = track.values;
			if (i >= t.length - 1) {
				for (let c = 0; c < s; c++) out[c] = v[i * s + c]!;
				return;
			}
			const t0 = t[i]!, t1 = t[i + 1]!;
			for (let c = 0; c < s; c++) {
				const v0 = v[i * s + c]!, v1 = v[(i + 1) * s + c]!;
				const o0 = (i * s + c) * 2, o1 = ((i + 1) * s + c) * 2;
				const u = solve(time, t0, t0 + outRel[o0]! * (t1 - t0), t1 - inRel[o1]! * (t1 - t0), t1);
				out[c] = cubic(u, v0, v0 + outRel[o0 + 1]!, v1 + inRel[o1 + 1]!, v1);
			}
		},
	};
}

function cubic(s: number, p0: number, p1: number, p2: number, p3: number): number {
	const k = 1 - s;
	return k * k * k * p0 + 3 * k * k * s * p1 + 3 * k * s * s * p2 + s * s * s * p3;
}

// The curve parameter where the curve's time is x: Newton's method, as Three.js solves it.
function solve(x: number, x0: number, x1: number, x2: number, x3: number): number {
	let s = (x - x0) / (x3 - x0);
	for (let i = 0; i < 8; i++) {
		const error = cubic(s, x0, x1, x2, x3) - x;
		if (Math.abs(error) < 1e-10) break;
		const k = 1 - s;
		const slope = 3 * k * k * (x1 - x0) + 6 * k * s * (x2 - x1) + 3 * s * s * (x3 - x2);
		if (Math.abs(slope) < 1e-10) break;
		s = Math.max(0, Math.min(1, s - error / slope));
	}
	return s;
}
