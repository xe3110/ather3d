// Normals for polygons without any: round where faces meet gently, and sharp where they don't.
import type { Layer } from './faces.ts';

/** @internal A normal for each corner: of all the faces around its point that turn no more than `angle` (radians) from its own, big ones more. */
export function creased(points: ArrayLike<number>, corners: ArrayLike<number>, sizes: ArrayLike<number>, angle: number, group: (face: number) => number = () => 0): Layer {
	const flat: number[] = [], of: number[] = [], around: number[][] = [], out = new Float32Array(corners.length * 3), least = Math.cos(Math.min(Math.PI, angle)) - 1e-6;
	for (let f = 0, o = 0; f < sizes.length; o += sizes[f++]!) {
		const n = [0, 0, 0];
		for (let i = 0; i < sizes[f]!; i++) {
			const a = corners[o + i]! * 3, b = corners[o + ((i + 1) % sizes[f]!)]! * 3;
			for (let k = 0; k < 3; k++) n[k]! += (points[a + ((k + 1) % 3)]! - points[b + ((k + 1) % 3)]!) * (points[a + ((k + 2) % 3)]! + points[b + ((k + 2) % 3)]!);
			of.push(f), (around[corners[o + i]!] ??= []).push(f);
		}
		flat.push(...n, Math.hypot(...n) || 1);
	}
	for (let c = 0; c < of.length; c++) {
		const own = of[c]! * 4;
		for (const f of around[corners[c]!]!) {
			const at = f * 4, dot = (flat[at]! * flat[own]! + flat[at + 1]! * flat[own + 1]! + flat[at + 2]! * flat[own + 2]!) / (flat[at + 3]! * flat[own + 3]!);
			if (at === own || (dot >= least && group(f) === group(of[c]!))) for (let k = 0; k < 3; k++) out[c * 3 + k]! += flat[at + k]!;
		}
	}
	return { data: out, size: 3, at: (corner) => corner };
}
