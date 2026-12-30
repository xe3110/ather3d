// Pictures that LightWave throws onto a surface, without UVs. Loaded on demand; imports nothing.

/** @internal How a picture is thrown: 0 flat, 1 round an axis, 2 from a point, 3 on the sides of a box, 4 from the camera (which `lwo-camera.ts` does). */
export interface Placing { how: number; /** 0 X, 1 Y, 2 Z. */ axis: number; center: number[]; size: number[]; /** Heading, pitch and bank. */ turn: number[]; /** How many times it goes round, and up. */ times: number[] }

/** @internal UVs for each corner of the faces, `points` having Z the way it is in the scene. */
export function placeUVs(points: ArrayLike<number>, corners: readonly number[], sizes: readonly number[], { how, axis, center, size, turn, times }: Placing): number[] {
	const out: number[] = [], [h, p, b] = turn.map((a) => [Math.cos(a), Math.sin(a)]) as [number[], number[], number[]];
	const local = (i: number): number[] => {
		let x = points[i * 3]! - center[0]!, y = points[i * 3 + 1]! - center[1]!, z = -points[i * 3 + 2]! - center[2]!;
		[x, z] = [x * h[0]! - z * h[1]!, x * h[1]! + z * h[0]!];
		[y, z] = [y * p[0]! + z * p[1]!, z * p[0]! - y * p[1]!];
		return [x * b[0]! + y * b[1]!, y * b[0]! - x * b[1]!, z];
	};
	let at = 0;
	for (const n of sizes) {
		const face = corners.slice(at, (at += n)).map(local);
		let side = axis;
		if (how === 3) {
			const [nx, ny, nz] = [0, 1, 2].map((k) => Math.abs(face.reduce((sum, a, i) => { const c = face[(i + 1) % n]!, [s, t] = [(k + 1) % 3, (k + 2) % 3] as [number, number]; return sum + a[s]! * c[t]! - a[t]! * c[s]!; }, 0))) as [number, number, number];
			side = nx > ny && nx > nz ? 0 : ny > nz ? 1 : 2;
		}
		if (how === 0 || how === 3) { const s = side ? 0 : 2, t = side === 1 ? 2 : 1; for (const q of face) out.push(q[s]! / size[s]! + 0.5, q[t]! / size[t]! + 0.5); continue; }
		// To the right, and to the middle of the picture, as seen from there.
		const round = face.map(([x, y, z]) => (axis === 0 ? [-z!, y!, x!] : axis === 1 ? [x!, -z!, y!] : [x!, y!, z!]) as [number, number, number]), turns = round.map(([r, c]) => (Math.hypot(r, c) > 1e-6 ? Math.atan2(r, c) / (2 * Math.PI) + 0.5 : NaN)), first = turns.find((u) => u === u) ?? 0.5;
		// A face over the seam goes on past it, and one at a pole has its middle there.
		const whole = turns.map((u) => u - Math.round(u - first)), known = whole.filter((u) => u === u), middle = known.reduce((s, u) => s + u, 0) / (known.length || 1);
		round.forEach(([r, c, up], i) => out.push((whole[i]! === whole[i]! ? whole[i]! : middle) * times[0]!, how === 1 ? up / size[axis]! + 0.5 : (Math.atan2(up, Math.hypot(r, c)) / Math.PI + 0.5) * times[1]!));
	}
	return out;
}
