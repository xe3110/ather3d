export type Point = readonly [x: number, y: number];

const cross = (a: Point, b: Point, c: Point): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const same = (a: Point, b: Point): boolean => a[0] === b[0] && a[1] === b[1];
/** Whether segments `a`–`b` and `c`–`d` meet anywhere but at a shared end. */
export const meet = (a: Point, b: Point, c: Point, d: Point): boolean =>
	!same(a, c) && !same(a, d) && !same(b, c) && !same(b, d) && cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0;
/** An outline without repeated points, turning left (`ccw`) or right. */
export const wind = (points: readonly Point[], ccw: boolean): Point[] => {
	const out = points.filter((p, i) => !same(p, points[(i + 1) % points.length]!));
	const area = out.reduce((sum, p, i) => sum + p[0] * out[(i + 1) % out.length]![1] - out[(i + 1) % out.length]![0] * p[1], 0);
	return area > 0 === ccw ? out : out.reverse();
};

/** One outline that runs round `outline` and, across a cut there and back, each of the `holes`. */
export function bridge(outline: readonly Point[], holes: readonly Point[][]): readonly Point[] {
	let line = outline;
	const left = [...holes];
	while (left.length) {
		// The shortest cut from the outline so far to any hole that crosses nothing, and leaves the outline inward.
		let best: { hole: number; i: number; j: number } | undefined, least = Infinity;
		left.forEach((h, hole) => h.forEach((to, j) => line.forEach((from, i) => {
			const d = (to[0] - from[0]) ** 2 + (to[1] - from[1]) ** 2;
			if (d >= least) return;
			const before = line[(i || line.length) - 1]!, after = line[(i + 1) % line.length]!;
			const [out, back] = [cross(from, after, to) > 0, cross(before, from, to) > 0];
			if (cross(before, from, after) >= 0 ? !(out && back) : !(out || back)) return;
			for (const loop of [line, ...left]) if (loop.some((p, k) => meet(from, to, p, loop[(k + 1) % loop.length]!))) return;
			(least = d), (best = { hole, i, j });
		})));
		// None: the hole is outside the outline, or crosses it.
		if (!best) break;
		const { hole, i, j } = best, h = left.splice(hole, 1)[0]!;
		line = [...line.slice(0, i + 1), ...h.slice(j), ...h.slice(0, j + 1), ...line.slice(i)];
	}
	return line;
}
