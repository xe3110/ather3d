// Which lines of a view are hidden by the faces before them. Loaded on demand; imports nothing.

type V3 = readonly [number, number, number];

/** @internal A piece of a line's length that shows, in shares of it. */
export type Shown = readonly [from: number, to: number];

/** @internal Tells what shows of a line. Depth grows toward who looks; faces nearer than `front` are cut away. Straight things have to be straight here too: with distance, depth is one over how far away. */
export function hider(faces: readonly (readonly [V3, V3, V3])[], front: number, near: (depth: number) => number): (a: V3, b: V3) => Shown[] {
	let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
	const kept = faces.filter(([p, q, s]) => Math.abs((q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0])) > 1e-14);
	for (const f of kept) for (const [x, y] of f) (l = Math.min(l, x)), (r = Math.max(r, x)), (t = Math.min(t, y)), (b = Math.max(b, y));
	// Faces by where they are, so that a line only looks at those around it.
	const n = Math.max(1, Math.min(128, Math.ceil(Math.sqrt(kept.length / 2)))), cells: number[][] = Array.from({ length: n * n }, () => []), slot = (v: number, lo: number, hi: number): number => Math.max(0, Math.min(n - 1, Math.floor(((v - lo) / (hi - lo || 1)) * n)));
	const over = (x: readonly number[], y: readonly number[], see: (cell: number[]) => void): void => { const [x0, x1, y0, y1] = [slot(Math.min(...x), l, r), slot(Math.max(...x), l, r), slot(Math.min(...y), t, b), slot(Math.max(...y), t, b)]; for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) see(cells[j * n + i]!); };
	kept.forEach((f, i) => over(f.map((p) => p[0]), f.map((p) => p[1]), (cell) => cell.push(i)));
	const seen = new Int32Array(kept.length), tiny = Math.max(r - l, b - t) * 1e-9;
	let turn = 0;
	return (p, q) => {
		const gone: [number, number][] = [], room = near((p[2] + q[2]) / 2);
		turn++;
		over([p[0], q[0]], [p[1], q[1]], (cell) => {
			for (const i of cell) {
				if (seen[i] === turn) continue;
				seen[i] = turn;
				const [a, b, c] = kept[i]!, area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), side = Math.sign(area);
				let [from, to] = [0, 1];
				/** Keeps where something that runs evenly from `s` to `e` isn't below 0. */
				const cut = (s: number, e: number): void => { if (s < 0 && e < 0) to = -1; else if (s < 0) from = Math.max(from, s / (s - e)); else if (e < 0) to = Math.min(to, s / (s - e)); };
				for (const [u, v] of [[a, b], [b, c], [c, a]] as const) { const long = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1, off = (w: V3): number => (side * ((v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]))) / long + tiny; cut(off(p), off(q)); }
				if (from >= to) continue;
				const deep = (w: V3): number => { const k = ((w[0] - a[0]) * (c[1] - a[1]) - (w[1] - a[1]) * (c[0] - a[0])) / area, m = ((b[0] - a[0]) * (w[1] - a[1]) - (b[1] - a[1]) * (w[0] - a[0])) / area; return a[2] + k * (b[2] - a[2]) + m * (c[2] - a[2]); }, [s, e] = [deep(p), deep(q)];
				cut(s - p[2] - room, e - q[2] - room), cut(front - s, front - e);
				if (from < to) gone.push([from, to]);
			}
		});
		const out: Shown[] = [];
		let at = 0;
		for (const [from, to] of gone.sort((x, y) => x[0] - y[0])) { if (from > at + 1e-5) out.push([at, from]); at = Math.max(at, to); }
		if (at < 1 - 1e-5) out.push([at, 1]);
		return out;
	};
}
