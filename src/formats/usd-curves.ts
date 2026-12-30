// USD's curves as lines. Loaded on demand; imports nothing.
type Numbers = ArrayLike<number>;
const WEIGH: Readonly<Record<string, (t: number) => number[]>> = {
	bezier: (t) => [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3],
	bspline: (t) => [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6],
	catmullRom: (t) => [(-(t ** 3) + 2 * t * t - t) / 2, (3 * t ** 3 - 5 * t * t + 2) / 2, (-3 * t ** 3 + 4 * t * t + t) / 2, (t ** 3 - t * t) / 2],
};

/** Points along `BasisCurves` or `NurbsCurves`, with the pairs lines join, and the curve and the control point each is of. `along` is `alongCurve()` of `nurbs.ts`, for the latter. */
export function curvesOf(get: (name: string) => unknown, along?: (points: Numbers, degree: number, knots: Numbers) => Float32Array): { points: Float32Array; lines: number[]; from: [curve: number, point: number][] } {
	const points = (get('points') ?? []) as Numbers, counts = Array.from((get('curveVertexCounts') ?? []) as Numbers), linear = get('type') === 'linear', basis = (get('basis') ?? 'bezier') as string, wrap = get('wrap'), weigh = WEIGH[basis] ?? WEIGH['bezier']!;
	const out: number[] = [], lines: number[] = [], from: [number, number][] = [], steps = points.length > 6e4 ? 3 : 8;
	let first = 0, firstKnot = 0;
	counts.forEach((count, c) => {
		const at = (i: number): number[] => [0, 1, 2].map((k) => points[(first + (((i % count) + count) % count)) * 3 + k]!), start = out.length / 3;
		const add = (p: Numbers, near: number): void => { out.push(p[0]!, p[1]!, p[2]!), from.push([c, first + (near % count)]); };
		if (along) {
			const order = ((get('order') ?? []) as Numbers)[c] ?? 4, weights = get('pointWeights') as Numbers | undefined, knots = Array.from((get('knots') ?? []) as Numbers).slice(firstKnot, (firstKnot += count + order));
			const line = along(Array.from({ length: count }, (_, i) => { const w = weights?.[first + i] ?? 1; return [...at(i).map((x) => x * w), w]; }).flat(), order - 1, knots), n = line.length / 3;
			for (let i = 0; i < n; i++) add(line.subarray(i * 3, i * 3 + 3), Math.round((i / Math.max(1, n - 1)) * (count - 1)));
		} else if (linear) for (let i = 0; i < count + +(wrap === 'periodic'); i++) add(at(i), i);
		else {
			const step = basis === 'bezier' ? 3 : 1, loop = wrap === 'periodic', pinned = wrap === 'pinned' && step === 1;
			// A pinned one reaches its ends, by one more point past each.
			const past = (i: number): number[] => { const [a, b] = i < 0 ? [at(0), at(1)] : [at(count - 1), at(count - 2)]; return a.map((x, k) => 2 * x - b[k]!); }, spot = (i: number): number[] => (pinned && (i < 0 || i >= count) ? past(i) : at(i));
			const low = pinned ? -1 : 0, pieces = loop ? Math.floor(count / step) : Math.floor((count - 4 + +pinned * 2) / step) + 1;
			for (let s = 0; s < pieces; s++) {
				const four = [0, 1, 2, 3].map((k) => spot(low + s * step + k));
				for (let k = s ? 1 : 0; k <= steps; k++) { const w = weigh(k / steps); add([0, 1, 2].map((x) => w.reduce((sum, v, q) => sum + v * four[q]![x]!, 0)), Math.max(0, low + s * step + Math.round((k / steps) * step) + +(step === 1))); }
			}
		}
		for (let i = start + 1; i < out.length / 3; i++) lines.push(i - 1, i);
		first += count;
	});
	return { points: new Float32Array(out), lines, from };
}
