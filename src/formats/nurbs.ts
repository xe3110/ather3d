// Smooth curves and surfaces told by control points and knots, as points along them. Loaded on demand; imports nothing.
type Numbers = ArrayLike<number>;

/** The span of the knots that `u` is in, and what each of the `degree + 1` control points there weighs, and how that changes with `u`. */
const basis = (knots: Numbers, degree: number, count: number, u: number): [first: number, weigh: number[], turn: number[]] => {
	let span = degree;
	while (span < count - 1 && u >= knots[span + 1]!) span++;
	let all = [1], before = all;
	for (let p = 1; p <= degree; p++) {
		before = all;
		all = Array.from({ length: p + 1 }, (_, i) => {
			const k = span - p + i, left = knots[k + p]! - knots[k]!, right = knots[k + p + 1]! - knots[k + 1]!;
			return (i && left ? ((u - knots[k]!) / left) * before[i - 1]! : 0) + (i < p && right ? ((knots[k + p + 1]! - u) / right) * before[i]! : 0);
		});
	}
	const turn = all.map((_, i) => { const k = span - degree + i, left = knots[k + degree]! - knots[k]!, right = knots[k + degree + 1]! - knots[k + 1]!; return degree * ((i && left ? before[i - 1]! / left : 0) - (i < degree && right ? before[i]! / right : 0)); });
	return [span - degree, all, turn];
};
/** Where to look at it: `steps` between each two knots, from the first that counts to the last. */
const stops = (knots: Numbers, degree: number, count: number, steps: number): number[] => {
	const own = Array.from(knots).slice(degree, count + 1).filter((k, i, all) => !i || k > all[i - 1]!);
	return own.flatMap((k, i) => (i ? Array.from({ length: steps }, (_, s) => own[i - 1]! + ((k - own[i - 1]!) * (s + 1)) / steps) : [k]));
};

type Place = [number, number, number];
/** The point of a curve at `u`. `points` have 4 numbers each: a place, times its weight, and the weight. */
export const curveAt = (points: Numbers, degree: number, knots: Numbers) => (u: number): Place => {
	const [first, weigh] = basis(knots, degree, points.length / 4, u), sum = [0, 0, 0, 0];
	weigh.forEach((w, i) => { for (let k = 0; k < 4; k++) sum[k]! += w * points[(first + i) * 4 + k]!; });
	return [sum[0]! / sum[3]!, sum[1]! / sum[3]!, sum[2]! / sum[3]!];
};
/** The point of a surface at `u`, `v`, its control points in rows of `across` along U. */
export const surfaceAt = (points: Numbers, across: number, [du, dv]: readonly [number, number], [ku, kv]: readonly [Numbers, Numbers]) => (u: number, v: number): Place => {
	const [a, us] = basis(ku, du, across, u), [b, vs] = basis(kv, dv, points.length / 4 / across, v), sum = [0, 0, 0, 0];
	for (let j = 0; j <= dv; j++) for (let i = 0; i <= du; i++) for (let k = 0, o = ((b + j) * across + a + i) * 4, w = us[i]! * vs[j]!; k < 4; k++) sum[k]! += w * points[o + k]!;
	return [sum[0]! / sum[3]!, sum[1]! / sum[3]!, sum[2]! / sum[3]!];
};

/** Points along a curve. `points` have 4 numbers each: a place, times its weight, and the weight. */
export function alongCurve(points: Numbers, degree: number, knots: Numbers, steps = 12): Float32Array {
	const count = points.length / 4, out: number[] = [], at = curveAt(points, degree, knots);
	for (const u of stops(knots, degree, count, degree < 2 ? 1 : steps)) out.push(...at(u));
	return new Float32Array(out);
}

/** A surface as a grid of squares, with normals and UVs. Its control points are in rows of `across`, along U. */
export function overSurface(points: Numbers, across: number, [du, dv]: readonly [number, number], [ku, kv]: readonly [Numbers, Numbers], steps = 8): { points: number[]; normals: number[]; uvs: number[]; corners: number[]; sizes: number[] } {
	const down = points.length / 4 / across, us = stops(ku, du, across, du < 2 ? 1 : steps), vs = stops(kv, dv, down, dv < 2 ? 1 : steps), out = { points: [] as number[], normals: [] as number[], uvs: [] as number[], corners: [] as number[], sizes: [] as number[] };
	const alongU = us.map((u) => basis(ku, du, across, u));
	vs.forEach((v, j) => {
		const [firstV, weighV, turnV] = basis(kv, dv, down, v);
		us.forEach((u, i) => {
			const [firstU, weighU, turnU] = alongU[i]!, at = [0, 0, 0, 0], du4 = [0, 0, 0, 0], dv4 = [0, 0, 0, 0];
			weighV.forEach((b, q) => weighU.forEach((a, p) => {
				for (let k = 0; k < 4; k++) {
					const x = points[((firstV + q) * across + firstU + p) * 4 + k]!;
					at[k]! += a * b * x;
					du4[k]! += turnU[p]! * b * x;
					dv4[k]! += a * turnV[q]! * x;
				}
			}));
			const w = at[3]!, p = at.map((x) => x / w), s = [0, 1, 2].map((k) => (du4[k]! - p[k]! * du4[3]!) / w), t = [0, 1, 2].map((k) => (dv4[k]! - p[k]! * dv4[3]!) / w);
			out.points.push(p[0]!, p[1]!, p[2]!);
			out.normals.push(s[1]! * t[2]! - s[2]! * t[1]!, s[2]! * t[0]! - s[0]! * t[2]!, s[0]! * t[1]! - s[1]! * t[0]!);
			out.uvs.push((u - us[0]!) / (us.at(-1)! - us[0]!), (v - vs[0]!) / (vs.at(-1)! - vs[0]!));
			if (i && j) {
				const o = j * us.length + i;
				out.corners.push(o - us.length - 1, o - us.length, o, o - 1);
				out.sizes.push(4);
			}
		});
	});
	// Where an edge shrinks to a point, as at a ball's poles, its neighbors know which way is out.
	for (let i = 0, n = us.length; i < out.normals.length / 3; i++) if (Math.hypot(...out.normals.slice(i * 3, i * 3 + 3)) < 1e-9) {
		const row = Math.floor(i / n), near = row === 0 ? i + n : row === vs.length - 1 ? i - n : i % n ? i - 1 : i + 1;
		for (let k = 0; k < 3; k++) out.normals[i * 3 + k] = out.normals[near * 3 + k]!;
	}
	return out;
}
